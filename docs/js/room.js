// The people in a game and what they may do. Runs on the host's phone. Like the
// rules, it has no network or screen code and can be copied to another phone.
import { Game, MINUTES } from './rules.js';

export const MAX_PLAYERS = 8;
export const MIN_PLAYERS = 2;
const KEEP_EVENTS = 12;

export const cleanName = (s) =>
  String(s ?? '').replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 12).trim();

// Everyone's phone holds a copy of the room, so it stores a hash of each
// player's secret rather than the secret itself.
export function keyFor(token) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const ch of String(token)) {
    const c = ch.charCodeAt(0);
    a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (b >>> 0).toString(36) + (a >>> 0).toString(36);
}

export class Room {
  constructor(code) {
    this.code = code;
    this.term = 0; // goes up by one each time a phone takes over hosting
    this.hostId = null;
    this.players = []; // {id, key, name, color, on}
    this.nextId = 1;
    this.minutes = 5;
    this.minWord = 2;
    this.game = null;
    this.events = [];
    this.eventId = 0;
    this.dict = null;
    this.dirty = true; // something changed that other phones need to hear about
  }

  get phase() { return !this.game ? 'lobby' : this.game.done ? 'done' : 'game'; }
  player(id) { return this.players.find((p) => p.id === id); }
  online() { return this.players.filter((p) => p.on); }

  event(e) {
    this.events = [...this.events, { ...e, id: ++this.eventId }].slice(-KEEP_EVENTS);
    this.dirty = true;
  }

  // Returns {player} or {error}.
  join({ token, name }) {
    if (typeof token !== 'string' || token.length < 8 || token.length > 100) return { error: 'Reload the page and try again' };
    const key = keyFor(token);
    name = cleanName(name);
    const same = (p) => p.name.toLowerCase() === name.toLowerCase();
    let p = this.players.find((q) => q.key === key);
    // Came back in another browser? The same name takes back an empty seat.
    if (!p && name) { p = this.players.find((q) => !q.on && same(q)); if (p) p.key = key; }
    if (!p) {
      if (!name) return { error: 'Type your name first' };
      if (this.players.some(same)) return { error: 'Someone is already using that name' };
      if (this.players.length >= MAX_PLAYERS && this.phase === 'lobby') this.dropAbsent(1);
      if (this.players.length >= MAX_PLAYERS) return { error: 'This game is full (8 players)' };
      const taken = new Set(this.players.map((q) => q.color));
      p = { id: `p${this.nextId++}`, key, name, color: [0, 1, 2, 3, 4, 5, 6, 7].find((c) => !taken.has(c)), on: false };
      this.players.push(p);
      this.event({ kind: 'joined', who: p.id });
    } else if (!p.on) this.event({ kind: 'back', who: p.id });
    p.on = true;
    if (this.phase === 'game') this.game.addPlayer(p.id);
    this.dirty = true;
    return { player: p };
  }

  // Lost touch with a phone. Its seat, score and letters stay.
  drop(id) {
    const p = this.player(id);
    if (!p?.on) return;
    p.on = false;
    this.event({ kind: 'lost', who: id });
  }

  // Left on purpose.
  leave(id) {
    if (this.phase === 'lobby') { this.players = this.players.filter((p) => p.id !== id); this.dirty = true; } else this.drop(id);
  }

  dropAbsent(most = Infinity) {
    this.players = this.players.filter((p) => p.on || most-- <= 0);
  }

  act(id, m, now) {
    if (!m || typeof m !== 'object') return null;
    const host = id === this.hostId;
    if (m.t === 'minutes' && host && this.phase !== 'game' && MINUTES.includes(m.minutes)) { this.minutes = m.minutes; this.dirty = true; }
    if (m.t === 'minWord' && host && this.phase !== 'game' && [2, 3].includes(m.min)) { this.minWord = m.min; this.dirty = true; }
    if (m.t === 'start' && host && this.phase !== 'game') return this.start(now);
    if (m.t === 'lobby' && host && this.phase === 'done') { this.game = null; this.dirty = true; }
    if (this.phase !== 'game' || (m.t !== 'play' && m.t !== 'swap')) {
      return m.t === 'play' ? { t: 'played', ok: false, reason: "Time's up" } : null;
    }
    const r = m.t === 'play' ? this.game.play(id, m.cells, now) : this.game.swap(id, now);
    if (r.ok) { r.events.forEach((e) => this.event(e)); this.dirty = true; }
    return { t: m.t === 'play' ? 'played' : 'swapped', ok: r.ok, reason: r.reason, word: r.word, gain: r.gain };
  }

  start(now) {
    if (!this.dict || this.online().length < MIN_PLAYERS) return null;
    this.dropAbsent();
    this.game = new Game(this.players.map((p) => p.id), { minutes: this.minutes, minWord: this.minWord, now, dict: this.dict });
    this.event({ kind: 'start' });
    return null;
  }

  tick(now) { if (this.game?.tick(now)) this.dirty = true; }

  snapshot(now) {
    const { code, term, hostId, nextId, minutes, minWord, events, eventId } = this;
    return { code, term, hostId, nextId, minutes, minWord, events, eventId, players: this.players.map((p) => ({ ...p })), game: this.game?.snapshot(now) || null };
  }

  static restore(d, now, dict) {
    const r = new Room(d.code);
    const { game, ...rest } = d;
    Object.assign(r, rest, { players: d.players.map((p) => ({ ...p })), dict, dirty: false });
    r.game = game && Game.restore(game, now, dict);
    return r;
  }
}

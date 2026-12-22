// The rules of Word War. No screens, no network, no timers: callers pass in the
// time. A game can be turned into plain data and back (snapshot / restore), which
// is how another phone takes over when the host disappears.
import { VALUES, WEIGHTS, POWERS, PICKPOCKET, STARTERS } from './letters.js';

const BAG = Object.entries(WEIGHTS).flatMap(([l, n]) => Array(n).fill(l));
const POWER_BAG = Object.entries(POWERS).flatMap(([k, p]) => Array(p.weight).fill(k));
const isVowel = (l) => 'AEIOU'.includes(l);
const rnd = (n) => Math.floor(Math.random() * n);

export const RACK = 7;
export const COUNTDOWN = 3200;
export const FREEZE = 7000;
export const SWAP_COOLDOWN = 6000;
export const CLEAR_ROWS = 5;
export const CLEAR_AT = 0.36; // crosswords get cramped well before the board is full
export const MINUTES = [3, 5, 8];

export const boardSize = (players) => (players <= 3 ? 17 : players <= 5 ? 19 : 21);

export class Game {
  constructor(ids, { minutes = 5, minWord = 2, now = Date.now(), dict } = {}) {
    this.dict = dict;
    this.minWord = minWord; // the shortest word allowed
    this.order = [];
    this.stats = new Map();
    this.tileId = 0;
    this.size = boardSize(ids.length);
    this.board = Array(this.size * this.size).fill(null); // {l, o: playerId|null, lock?: true}
    this.power = new Map(); // index -> a key of POWERS
    ids.forEach((id) => this.addPlayer(id));
    this.startWords();
    this.scatterPower(Math.round(this.size * 1.4));
    this.done = false;
    this.duration = minutes * 60000;
    this.startsAt = now + COUNTDOWN;
    this.deadline = this.startsAt + this.duration;
  }

  addPlayer(id) {
    if (this.stats.has(id)) return;
    this.order.push(id);
    const s = { rack: [], bonus: 0, banked: 0, words: 0, steals: 0, longest: '', frozenUntil: 0, swapAt: 0 };
    this.stats.set(id, s);
    this.refill(s);
  }

  // Between 2 and 4 vowels when drawing a full set, and never 3 of a letter.
  refill(s) {
    while (s.rack.length < RACK) {
      const vowels = s.rack.filter((t) => isVowel(t.l)).length;
      const left = RACK - s.rack.length;
      let l;
      do l = BAG[rnd(BAG.length)];
      while ((vowels >= 4 && isVowel(l)) || (left <= 2 - vowels && !isVowel(l)) || s.rack.filter((t) => t.l === l).length >= 2);
      s.rack.push({ id: ++this.tileId, l });
    }
  }

  at(x, y) {
    return x < 0 || y < 0 || x >= this.size || y >= this.size ? null : this.board[y * this.size + x];
  }

  startWords() {
    // Spread them out so nobody has to queue for the middle.
    const n = this.size;
    const rows = n >= 21 ? [2, 7, 13, 18] : [2, Math.floor(n / 2), n - 3];
    const words = [...STARTERS];
    rows.forEach((y, i) => {
      const [w] = words.splice(rnd(words.length), 1);
      this.putNeutral(w, [Math.floor((n - w.length) / 2), 2, n - w.length - 2][i % 3], y);
    });
  }

  putNeutral(word, x, y) {
    [...word].forEach((l, i) => {
      this.board[y * this.size + x + i] = { l, o: null };
      this.power.delete(y * this.size + x + i);
    });
  }

  scatterPower(count) {
    for (let tries = 0; count > 0 && tries < 500; tries++) {
      const i = rnd(this.board.length);
      if (this.board[i] || this.power.has(i)) continue;
      this.power.set(i, POWER_BAG[rnd(POWER_BAG.length)]);
      count--;
    }
  }

  // Works out what a move would do. Used for the live preview and for the real
  // move, so they always agree. Changes nothing.
  evaluate(pid, cells) {
    const s = this.stats.get(pid);
    const bad = (reason) => ({ ok: false, reason });
    if (!s || !Array.isArray(cells) || !cells.length || cells.length > RACK) return bad('Place some letters');
    const n = this.size;
    const placed = new Map(); // index -> letter
    const used = new Set();
    for (const c of cells) {
      const tile = s.rack.find((t) => t.id === c?.id);
      if (!tile || used.has(tile.id)) return bad("You don't have those letters");
      if (![c.x, c.y].every((v) => Number.isInteger(v) && v >= 0 && v < n)) return bad('Off the board');
      const i = c.y * n + c.x;
      if (this.board[i] || placed.has(i)) return bad('That square is taken');
      used.add(tile.id);
      placed.set(i, tile.l);
    }
    const letter = (x, y) =>
      x < 0 || y < 0 || x >= n || y >= n ? null : placed.get(y * n + x) || this.board[y * n + x]?.l || null;
    const run = (x, y, dx, dy) => {
      while (letter(x - dx, y - dy)) { x -= dx; y -= dy; }
      const idx = [];
      let word = '';
      for (; letter(x, y); x += dx, y += dy) { word += letter(x, y); idx.push(y * n + x); }
      return { word, idx };
    };
    const { x: x0, y: y0 } = cells[0];
    const across = cells.every((c) => c.y === y0);
    if (!across && !cells.every((c) => c.x === x0)) return bad('Keep letters in one line');
    const main = across ? run(x0, y0, 1, 0) : run(x0, y0, 0, 1);
    if (![...placed.keys()].every((i) => main.idx.includes(i))) return bad('No gaps between letters');
    const words = [main, ...cells.map((c) => (across ? run(c.x, c.y, 0, 1) : run(c.x, c.y, 1, 0)))]
      .filter((r) => r.word.length > 1);
    const taken = new Set(words.flatMap((w) => w.idx));
    if (![...taken].some((i) => this.board[i])) return bad('Join onto a word on the board');
    const short = words.find((w) => w.word.length < this.minWord);
    if (short) return bad(`${short.word} is too short. Words need ${this.minWord} letters`);
    const wrong = words.find((w) => !this.dict.has(w.word));
    if (wrong) return bad(`${wrong.word} isn't in the word list`);

    const inWords = new Set(taken); // all a shield covers, even with a bomb
    const powers = [...placed.keys()].filter((i) => this.power.has(i)).map((i) => ({ i, kind: this.power.get(i) }));
    let times = 1;
    for (const { i, kind } of powers) {
      if (kind === 'double') times *= 2;
      if (kind === 'bomb') {
        const px = i % n, py = Math.floor(i / n);
        for (let y = py - 2; y <= py + 2; y++) for (let x = px - 2; x <= px + 2; x++) if (this.at(x, y)) taken.add(y * n + x);
      }
    }
    // Shielded tiles can be built on but never taken.
    for (const i of taken) if (this.board[i]?.lock && this.board[i].o !== pid) { taken.delete(i); inWords.delete(i); }
    const longest = words.reduce((a, w) => (w.word.length > a.length ? w.word : a), '');
    const fresh = [...taken].filter((i) => this.board[i]?.o !== pid);
    const tiles = fresh.reduce((sum, i) => sum + VALUES[placed.get(i) || this.board[i].l], 0);
    const bonus = tiles * (times - 1) + Math.max(0, longest.length - 4) * 3 + (placed.size === RACK ? 20 : 0);

    // The top rival is judged on the scores once this move has landed.
    const rival = this.scores(new Map([...taken].map((i) => [i, pid]))).find((r) => r.id !== pid);
    const pockets = powers.filter((p) => p.kind === 'thief').length;
    const points = rival ? Math.min(PICKPOCKET * pockets, Math.max(0, rival.score)) : 0;
    return {
      ok: true, words: words.map((w) => w.word), longest, bonus, placed, powers,
      gain: tiles + bonus + points,
      taken: [...taken],
      stolen: fresh.filter((i) => this.board[i]?.o),
      shielded: powers.some((p) => p.kind === 'shield') ? [...inWords] : [],
      picked: points ? { id: rival.id, points } : null,
      frozen: powers.some((p) => p.kind === 'freeze') && rival ? rival.id : null,
    };
  }

  // Why this player can't act right now, or ''.
  blocked(pid, now) {
    const s = this.stats.get(pid);
    if (!s) return "You're not in this game";
    if (this.done || now >= this.deadline) return "Time's up";
    if (now < this.startsAt) return 'Not started yet';
    if (now < s.frozenUntil) return "You're frozen";
    return '';
  }

  // Returns {ok:false, reason} or {ok:true, events:[...]} describing what happened.
  play(pid, cells, now) {
    const no = this.blocked(pid, now);
    if (no) return { ok: false, reason: no };
    const r = this.evaluate(pid, cells);
    if (!r.ok) return r;
    const s = this.stats.get(pid);
    const victims = {};
    for (const i of r.stolen) victims[this.board[i].o] = (victims[this.board[i].o] || 0) + 1;
    for (const [i, l] of r.placed) { this.board[i] = { l, o: pid }; this.power.delete(i); }
    for (const i of r.taken) this.board[i].o = pid;
    for (const i of r.shielded) this.board[i].lock = true;
    const used = new Set(cells.map((c) => c.id));
    s.rack = s.rack.filter((t) => !used.has(t.id));
    this.refill(s);
    s.bonus += r.bonus;
    s.words++;
    s.steals += r.stolen.length;
    if (r.longest.length > s.longest.length) s.longest = r.longest;
    if (r.picked) { this.stats.get(r.picked.id).bonus -= r.picked.points; s.bonus += r.picked.points; }
    if (r.frozen) this.stats.get(r.frozen).frozenUntil = now + FREEZE;
    this.scatterPower(r.powers.length); // used squares turn up somewhere else
    const events = [{
      kind: 'word', who: pid, word: r.longest, gain: r.gain, cells: r.taken, placed: [...r.placed.keys()],
      powers: r.powers, stole: r.stolen.length, victims, frozen: r.frozen, picked: r.picked,
    }];
    const cleared = this.maybeClear();
    if (cleared) events.push(cleared);
    return { ok: true, word: r.longest, gain: r.gain, events };
  }

  swap(pid, now) {
    const no = this.blocked(pid, now);
    if (no) return { ok: false, reason: no };
    const s = this.stats.get(pid);
    if (now < s.swapAt) return { ok: false, reason: 'You can swap again in a moment' };
    s.rack = [];
    s.swapAt = now + SWAP_COOLDOWN;
    this.refill(s);
    return { ok: true, events: [] };
  }

  // When it gets crowded, clear the busiest rows. Owned tiles are banked as
  // points first, so nobody's score changes.
  maybeClear() {
    const n = this.size;
    if (this.board.filter(Boolean).length < CLEAR_AT * n * n) return null;
    let best = 0, top = 0;
    for (let y = 0; y + CLEAR_ROWS <= n; y++) {
      const c = this.board.slice(y * n, (y + CLEAR_ROWS) * n).filter(Boolean).length;
      if (c > best) { best = c; top = y; }
    }
    for (let i = top * n; i < (top + CLEAR_ROWS) * n; i++) {
      const o = this.board[i]?.o;
      if (o) this.stats.get(o).banked += VALUES[this.board[i].l];
      this.board[i] = null;
    }
    const w = STARTERS[rnd(STARTERS.length)];
    this.putNeutral(w, Math.floor((n - w.length) / 2), top + Math.floor(CLEAR_ROWS / 2));
    this.scatterPower(4);
    return { kind: 'clear', top, rows: CLEAR_ROWS };
  }

  // Best first. `changed` (index -> new owner) asks "what if".
  scores(changed) {
    const land = {}, tiles = {};
    const own = (i, c) => changed?.get(i) ?? c?.o;
    this.board.forEach((c, i) => {
      const o = c && own(i, c);
      if (o) { land[o] = (land[o] || 0) + VALUES[c.l]; tiles[o] = (tiles[o] || 0) + 1; }
    });
    return this.order.map((id) => {
      const s = this.stats.get(id);
      return { id, score: (land[id] || 0) + s.bonus + s.banked, tiles: tiles[id] || 0, words: s.words, steals: s.steals, longest: s.longest };
    }).sort((a, b) => b.score - a.score);
  }

  tick(now) {
    if (this.done || now < this.deadline) return false;
    this.done = true;
    return true;
  }

  // Gives back time lost while no phone was running the game. Anything already
  // over when the gap began stays over.
  shift(ms, now) {
    const later = (t) => (t > now - ms ? t + ms : t);
    this.startsAt = later(this.startsAt);
    this.deadline = later(this.deadline);
    for (const s of this.stats.values()) { s.frozenUntil = later(s.frozenUntil); s.swapAt = later(s.swapAt); }
  }

  // Phones' clocks disagree, so times travel as "how long from now".
  snapshot(now) {
    return {
      size: this.size, order: [...this.order], tileId: this.tileId, done: this.done, duration: this.duration, minWord: this.minWord,
      letters: this.board.map((c) => c?.l || '.').join(''),
      owners: this.board.map((c) => (c?.o ? this.order.indexOf(c.o) : -1)),
      locks: this.board.flatMap((c, i) => (c?.lock ? [i] : [])),
      power: [...this.power],
      stats: this.order.map((id) => {
        const { frozenUntil, swapAt, ...s } = this.stats.get(id);
        return { ...s, frozenFor: Math.max(0, frozenUntil - now), swapFor: Math.max(0, swapAt - now) };
      }),
      startsIn: this.startsAt - now, endsIn: this.deadline - now,
    };
  }

  static restore(d, now, dict) {
    const g = Object.create(Game.prototype);
    const locks = new Set(d.locks);
    Object.assign(g, {
      dict, size: d.size, order: [...d.order], tileId: d.tileId, done: d.done, duration: d.duration, minWord: d.minWord || 2,
      board: [...d.letters].map((l, i) => (l === '.' ? null : { l, o: d.order[d.owners[i]] ?? null, ...(locks.has(i) && { lock: true }) })),
      power: new Map(d.power),
      startsAt: now + d.startsIn, deadline: now + d.endsIn,
    });
    g.stats = new Map(d.order.map((id, k) => {
      const { frozenFor, swapFor, ...s } = d.stats[k];
      return [id, { ...s, rack: s.rack.map((t) => ({ ...t })), frozenUntil: now + frozenFor, swapAt: now + swapFor }];
    }));
    return g;
  }
}

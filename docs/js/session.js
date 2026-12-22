// Keeps a group of phones in one game.
//
// One phone, the host, runs the room. The others send it their moves and get a
// full copy of the room after every change, so any of them can take over.
//
// Never two hosts: hosting comes in numbered terms. To host term 5 of game BCDF
// a phone must hold the name "...bcdf-5" at the PeerJS broker, which gives each
// name to one phone only. A guest that loses the host, or a host that might have
// been replaced while its phone was asleep, first looks for a host in the terms
// that follow and only then tries to claim the next one. Until it has settled
// that, a phone accepts no moves.
import { Room, cleanName } from './room.js';
import { ICE_SERVERS, routeOf } from './network.js';

const BEAT = 1500; // how often each side says it's still there
const SILENT = 5000; // no word for this long: they're gone
const GAP = 4000; // our own timer stopped for this long: the phone was asleep
const LOOK = 2200; // time to look for an existing host before claiming
const TERMS_AHEAD = 3;

const idFor = (code, term) => `word-war-game-${code.toLowerCase()}-${term}`;
const loadPeer = () => import('../vendor/peerjs.js').then((m) => m.Peer);
const LETTERS = 'BCDFGHJKLMNPRSTVWXZ'; // no vowels, so codes never spell anything
export const newCode = () => Array.from({ length: 4 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
export const cleanCode = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);

const send = (conn, m) => { try { if (conn?.open) conn.send(typeof m === 'string' ? m : JSON.stringify(m)); } catch { /* closing */ } };
const parse = (raw) => {
  if (typeof raw !== 'string' || raw.length > 200000) return null;
  try { const m = JSON.parse(raw); return m && typeof m === 'object' ? m : null; } catch { return null; }
};

export class Session {
  // on: {state(), status(), reply(m), end(reason, text), save(data)}
  constructor({ token, name, on }) {
    this.token = token;
    this.name = cleanName(name);
    this.on = on;
    this.tab = Math.random().toString(36).slice(2);
    this.role = null; // 'host' | 'guest'
    this.settled = false; // true while there is a working host, us or someone else
    this.room = null;
    this.me = null;
    this.term = 0;
    this.dict = null;
    this.log = [];
    this.peers = new Map(); // host: term -> Peer holding that term's name
    this.links = new Map(); // host: connection -> {id, heard}
    this.waiting = new Map(); // host: people who said hello while we were checking
    this.lastTick = this.goodAt = Date.now();
    this.timer = setInterval(() => this.tick(), 250);
    this.wake = () => { if (!document.hidden) this.tick(); };
    this.hide = () => { this.lastTick = 0; if (this.role === 'host') this.toAll({ t: 'bye' }); };
    document.addEventListener('visibilitychange', this.wake);
    addEventListener('pageshow', this.wake);
    addEventListener('pagehide', this.hide);
  }

  setDictionary(d) {
    this.dict = d;
    if (this.room) { this.room.dict = d; if (this.room.game) this.room.game.dict = d; }
  }

  // A phone that has just woken up is not to be trusted until its next tick has
  // had a look around, even if it was the host when it fell asleep.
  get ok() { return this.settled && Date.now() - this.lastTick <= GAP; }

  get isHost() { return this.role === 'host'; }

  /* ---------- ways in ---------- */

  async create() {
    this.beginSeek(null);
    const Peer = await this.peerClass();
    if (!Peer) return;
    const attempt = () => {
      if (this.dead) return;
      const code = newCode(), peer = new Peer(idFor(code, 0), this.options());
      peer.on('open', () => {
        if (this.dead || this.role) return;
        this.code = code;
        this.room = new Room(code);
        this.room.dict = this.dict;
        const r = this.room.join({ token: this.token, name: this.name });
        if (r.error) { this.finish('no', r.error); return; }
        this.me = r.player.id;
        this.goodAt = Date.now();
        this.becomeHost(0, peer);
      });
      peer.on('error', (e) => {
        if (this.role) return;
        peer.destroy();
        setTimeout(attempt, e.type === 'unavailable-id' ? 0 : 2000);
      });
    };
    attempt();
  }

  join(code) { this.code = code; this.beginSeek(null); }

  // After a reload: we know the room as it was, so we may end up hosting it.
  resume({ code, me, term, role, snap, at }) {
    this.code = code; this.me = me; this.term = term;
    this.room = Room.restore(snap, Date.now(), this.dict);
    this.goodAt = Date.now();
    const age = Date.now() - at;
    const fresh = age < (role === 'host' ? 3 * 3600e3 : 10 * 60e3);
    this.beginSeek(!fresh ? null : role === 'host' ? 0 : 3500 + this.rank() * 2000);
    this.on.state();
  }

  options() { // tests can override these
    const o = globalThis.PEER_OPTIONS;
    return { ...o, config: { iceServers: ICE_SERVERS, sdpSemantics: 'unified-plan', ...o?.config } };
  }

  async peerClass() {
    for (;;) {
      if (this.dead) return null;
      if (this.Peer) return this.Peer;
      try { this.Peer = await loadPeer(); } catch { await new Promise((r) => setTimeout(r, 2000)); }
    }
  }

  /* ---------- playing ---------- */

  act(m) {
    if (Date.now() - this.lastTick > GAP) this.tick();
    if (!this.ok) { if (m.t === 'play') this.on.reply({ t: 'played', ok: false, reason: 'Reconnecting, try again in a moment' }); return false; }
    if (this.isHost) {
      const r = this.room.act(this.me, m, Date.now());
      this.flush();
      if (r) this.on.reply(r);
    } else send(this.conn, m);
    return true;
  }

  leave() {
    if (this.isHost && this.ok) { this.room.leave(this.me); this.flush(); this.toAll({ t: 'bye' }); } else send(this.conn, { t: 'leave' });
    this.close(300);
  }

  finish(reason, text) { this.close(0); this.on.end(reason, text); }

  close(delay = 0) {
    this.dead = true; this.settled = false;
    clearInterval(this.timer);
    document.removeEventListener('visibilitychange', this.wake);
    removeEventListener('pageshow', this.wake);
    removeEventListener('pagehide', this.hide);
    setTimeout(() => {
      this.stopSeek(); this.peer?.destroy();
      for (const p of this.peers.values()) p.destroy();
    }, delay);
  }

  // A short history for working out what went wrong: wordWar.session.log
  note(...what) { this.log.push(`${new Date().toISOString().slice(14, 23)} ${what.join(' ')}`); if (this.log.length > 80) this.log.shift(); }

  setOk(ok) { if (this.settled !== ok) { this.settled = ok; this.on.status(); } }

  save(now) {
    if (!this.room || !this.me || !this.ok) return;
    this.savedAt = now;
    this.on.save({ code: this.code, me: this.me, term: this.term, role: this.role, snap: this.room.snapshot(now), at: now });
  }

  tick() {
    if (this.dead) return;
    const now = Date.now(), asleep = now - this.lastTick > GAP;
    if (!asleep && this.ok && this.isHost) this.goodAt = now;
    this.lastTick = now;
    if (this.seeking) this.seekTick(now, asleep);
    else if (this.isHost) { if (asleep) this.doubt(); else this.hostTick(now); } else if (this.role) this.guestTick(now, asleep);
    if (now - (this.savedAt || 0) > 2000) this.save(now);
  }

  /* ---------- host ---------- */

  toAll(m) { const s = JSON.stringify(m); for (const c of this.links.keys()) send(c, s); }

  flush() {
    if (!this.room.dirty) return;
    this.room.dirty = false;
    const now = Date.now();
    this.toAll({ t: 'state', s: this.room.snapshot(now) });
    this.save(now);
    this.on.state();
  }

  holdPeer(term, peer) {
    this.peers.set(term, peer);
    peer.on('connection', (c) => this.accept(c));
    // Guests already connected don't need the broker. Newcomers do.
    peer.on('error', (e) => { if (e.type === 'unavailable-id') peer.destroy(); });
  }

  // Keep our names at the broker. "-0" is the one newcomers try first, so take it
  // over once the first host's claim to it has lapsed.
  keepNames() {
    for (const [t, p] of this.peers) {
      const busy = [...this.links.keys()].some((c) => c.provider === p);
      if (p.destroyed || (t !== 0 && t !== this.term && !busy)) { p.destroy(); this.peers.delete(t); } else if (p.disconnected) { try { p.reconnect(); } catch { p.destroy(); } }
    }
    for (const t of new Set([0, this.term])) {
      if (this.peers.has(t) || this.getting === t || !this.Peer) continue;
      this.getting = t;
      const p = new this.Peer(idFor(this.code, t), this.options());
      const done = () => { if (this.getting === t) this.getting = null; };
      p.on('open', () => {
        done();
        if (this.dead || !this.isHost || !this.ok || this.peers.has(t) || (t && t !== this.term)) p.destroy(); else this.holdPeer(t, p);
      });
      p.on('error', () => { done(); if (this.peers.get(t) !== p) p.destroy(); });
      break;
    }
  }

  hostTick(now) {
    this.room.tick(now);
    let silent = false;
    for (const [c, l] of this.links) if (now - l.heard > SILENT) { silent = true; this.unlink(c); }
    if (this.graceUntil && now > this.graceUntil) { // people who never followed us here
      this.graceUntil = 0;
      for (const p of this.room.players) if (p.moving) { p.moving = false; this.room.event({ kind: 'lost', who: p.id }); }
    }
    this.flush();
    // Everyone went quiet at once. Maybe they left, or maybe it's us.
    if (silent && !this.links.size) { this.doubt(); return; }
    if (now - (this.beatAt || 0) > BEAT) { this.beatAt = now; this.toAll({ t: 'beat' }); }
    if (now - (this.namesAt || 0) > 4000) { this.namesAt = now; this.keepNames(); }
    if (now - (this.probeAt || 0) > 5000 && this.room.players.some((p) => !p.on)) { this.probeAt = now; this.probe(); }
  }

  unlink(conn) {
    const l = this.links.get(conn);
    if (l) this.note('unlink', l.id);
    this.links.delete(conn); this.waiting.delete(conn);
    try { conn.close(); } catch { /* already closed */ }
    if (l && ![...this.links.values()].some((o) => o.id === l.id)) this.room.drop(l.id);
  }

  accept(conn) {
    conn.on('data', (raw) => { const m = parse(raw); if (m && !this.dead) this.fromGuest(conn, m); });
    conn.on('close', () => this.unlink(conn));
    conn.on('error', () => this.unlink(conn));
  }

  fromGuest(conn, m) {
    if (!this.isHost) { conn.close(); return; }
    if (m.t === 'host?') { this.compare(m, () => send(conn, { t: 'host!', ...this.standing() })); return; }
    if (m.t === 'hello') {
      // They have seen a later host than us, so we've been replaced.
      if (this.ok && Number.isInteger(m.term) && m.term > this.term && m.term < this.term + 1000) this.doubt();
      if (!this.ok) this.waiting.set(conn, m); else this.welcome(conn, m);
      return;
    }
    const l = this.links.get(conn);
    if (!l) return;
    l.heard = Date.now();
    if (m.t === 'beat') return;
    if (!this.ok) { if (m.t === 'play') send(conn, { t: 'played', ok: false, reason: 'Reconnecting, try again in a moment' }); return; }
    if (m.t === 'leave') { this.links.delete(conn); this.room.leave(l.id); this.flush(); return; }
    const r = this.room.act(l.id, m, Date.now());
    this.flush();
    if (r) send(conn, r);
  }

  welcome(conn, m) {
    const r = this.room.join(m);
    if (r.error) { send(conn, { t: 'no', error: r.error }); return; }
    for (const [c, l] of this.links) {
      // The same page may reach us by two names at once. It picks one and closes
      // the other, so only step in for a different page.
      if (l.id !== r.player.id || l.tab === m.tab) continue;
      this.links.delete(c);
      send(c, { t: 'replaced' });
      setTimeout(() => c.close(), 500);
    }
    if (r.player.id === this.me) { send(conn, { t: 'no', error: 'This game is already open in another tab' }); return; }
    this.note('welcome', r.player.id);
    this.links.set(conn, { id: r.player.id, heard: Date.now(), tab: m.tab });
    send(conn, { t: 'welcome', me: r.player.id, term: this.term, s: this.room.snapshot(Date.now()) });
    this.flush();
  }

  // We may have been replaced. Stop taking moves until we know.
  doubt() {
    if (this.seeking) return;
    this.note('doubt');
    this.beginSeek(0);
  }

  // Two hosts can only happen if a phone took over while the old host was fine but
  // out of its reach. While anyone is missing, look for such a phone and settle it.
  standing() { return { term: this.term, guests: this.links.size }; }

  probe() {
    const p = [...this.peers.values()].find((q) => q.open && !q.disconnected);
    if (!p) return;
    for (const t of [0, this.term - 1, this.term + 1, this.term + 2]) {
      if (t < 0 || this.peers.has(t)) continue;
      const c = p.connect(idFor(this.code, t), { reliable: true });
      if (!c) continue;
      c.on('open', () => send(c, { t: 'host?', ...this.standing() }));
      c.on('data', (raw) => { const m = parse(raw); if (m?.t === 'host!' && this.isHost) this.compare(m); });
      c.on('error', () => {});
      setTimeout(() => c.close(), 4000);
    }
  }

  // Both sides run this on the same numbers and reach the same answer.
  compare(them, answer) {
    if (!this.ok || !Number.isInteger(them.term)) return;
    answer?.();
    const us = this.standing(), a = us.guests > 0, b = them.guests > 0;
    if (a === b ? them.term > us.term : b) setTimeout(() => this.stepDown(them.term), 200);
  }

  stepDown(term) {
    if (!this.isHost || this.dead || this.seeking) return;
    this.note('step down for', term);
    this.dropHosting();
    this.role = 'guest';
    this.term = term;
    this.beginSeek(12000);
  }

  dropHosting() {
    this.toAll({ t: 'bye' });
    const old = [...this.peers.values()];
    this.links.clear(); this.waiting.clear(); this.peers.clear();
    setTimeout(() => old.forEach((p) => p.destroy()), 200);
  }

  becomeHost(term, peer) {
    this.note('host', term);
    this.stopSeek();
    const now = Date.now(), room = this.room, moved = this.role !== 'host';
    this.role = 'host';
    this.term = room.term = term;
    room.dict = this.dict;
    if (room.phase === 'game') { room.game.dict = this.dict; room.game.shift(Math.max(0, now - this.goodAt), now); }
    this.goodAt = now;
    if (moved) {
      const before = room.hostId;
      room.hostId = this.me;
      for (const p of room.players) if (p.id !== this.me && p.on) { p.on = false; p.moving = true; }
      const mine = room.player(this.me);
      if (mine) mine.on = true;
      this.graceUntil = now + 10000;
      if (before && before !== this.me) room.event({ kind: 'host', who: this.me });
    }
    room.dirty = true;
    this.holdPeer(term, peer);
    for (const l of this.links.values()) l.heard = now;
    this.setOk(true);
    for (const [c, m] of [...this.waiting]) this.welcome(c, m);
    this.waiting.clear();
    this.flush();
  }

  /* ---------- guest ---------- */

  guestTick(now, asleep) {
    if (asleep) { this.heard = now - SILENT + 2500; send(this.conn, { t: 'beat' }); }
    if (now - (this.beatAt || 0) > BEAT) { this.beatAt = now; send(this.conn, { t: 'beat' }); }
    if (now - this.heard > SILENT) this.lost(2000);
  }

  fromHost(conn, m) {
    if (this.seeking) {
      if (m.t === 'welcome' && m.term >= this.term) this.seeking.offers.push({ conn, m, at: Date.now() });
      if (m.t === 'no') this.finish('no', m.error);
      return;
    }
    if (conn !== this.conn) return;
    this.heard = this.goodAt = Date.now();
    if (m.t === 'state') this.takeState(m.s);
    else if (m.t === 'played' || m.t === 'swapped') this.on.reply(m);
    else if (m.t === 'bye') this.lost(500);
    else if (m.t === 'replaced') this.finish('replaced');
  }

  takeState(s) {
    this.room = Room.restore(s, Date.now(), this.dict);
    this.term = s.term;
    this.save(Date.now());
    this.on.state();
  }

  // Our place in the queue to take over.
  rank() { return Math.max(0, this.room.players.filter((p) => p.on && p.id !== this.room.hostId).findIndex((p) => p.id === this.me)); }

  lost(delay) {
    if (this.seeking || this.dead) return;
    this.note('lost host', this.term, Date.now() - this.heard, 'ms quiet');
    const old = this.peer;
    this.conn = this.peer = null;
    setTimeout(() => old?.destroy(), 0);
    this.beginSeek(delay + this.rank() * 2000);
  }

  /* ---------- looking for a host ---------- */

  // claimAfter: ms before we may take over ourselves, or null for never.
  beginSeek(claimAfter) {
    this.stopSeek();
    const s = this.seeking = {
      since: Date.now(), claimAfter, first: Date.now(), tries: new Map(), missing: new Set(), offers: [], kinds: new Set(),
      brokerAt: 0, nextBroker: 0, nextClaim: 0, blocked: new Map(), extra: 0,
    };
    this.setOk(false);
    if (this.code) this.openBroker(s);
  }

  stopSeek(keep) {
    const s = this.seeking;
    this.seeking = null;
    if (!s) return;
    s.claiming?.destroy();
    for (const { conn } of s.tries.values()) if (conn !== keep) conn.close();
    if (!keep) s.peer?.destroy();
  }

  async openBroker(s) {
    s.nextBroker = Date.now() + 8000;
    const Peer = await this.peerClass();
    if (!Peer || this.seeking !== s) return;
    s.peer?.destroy(); s.tries.clear(); s.brokerAt = 0;
    const peer = s.peer = new Peer(this.options());
    peer.on('open', () => { if (s.peer === peer && this.seeking === s) { s.brokerAt = Date.now(); s.heardBroker = true; this.lookAround(s); } });
    peer.on('error', (e) => {
      if (s.peer !== peer || this.seeking !== s) return;
      if (e.type === 'peer-unavailable') {
        const id = String(e.message).split(' ').pop();
        s.missing.add(id); s.tries.get(id)?.conn.close();
      } else if (!s.offers.length) { s.brokerAt = 0; s.heardBroker = false; s.nextBroker = Date.now() + 1500; }
    });
  }

  lookAround(s) {
    const now = Date.now(), ids = [idFor(this.code, 0)];
    for (let t = this.term; t <= this.term + TERMS_AHEAD + s.extra; t++) if (t) ids.push(idFor(this.code, t));
    for (const id of ids) {
      if (this.isHost && [...this.peers.values()].some((p) => p.id === id && p.open)) continue; // that's us
      const old = s.tries.get(id);
      if (old) {
        // Nobody by that name, no reply to our offer, or a connection being made.
        const answered = old.conn.peerConnection?.signalingState === 'stable';
        const wait = s.missing.has(id) ? 1200 : answered ? 9000 : Math.min(6000, 1500 + old.n * 700);
        if (now - old.at < wait) continue;
        old.conn.close();
      }
      const conn = s.peer.connect(id, { reliable: true });
      if (!conn) continue;
      this.watch(s, conn.peerConnection);
      s.tries.set(id, { conn, at: now, n: (old?.n || 0) + 1 });
      conn.on('open', () => { s.missing.delete(id); send(conn, { t: 'hello', token: this.token, name: this.name, term: this.term, tab: this.tab }); });
      conn.on('data', (raw) => { const m = parse(raw); if (m && !this.dead) this.fromHost(conn, m); });
      conn.on('close', () => { if (this.conn === conn) this.lost(2000); });
      conn.on('error', () => {});
    }
  }

  seekTick(now, asleep) {
    const s = this.seeking;
    if (!this.code) return; // still creating
    if (asleep) { this.beginSeek(s.claimAfter); this.seeking.first = s.first; return; }
    s.offers = s.offers.filter((o) => o.conn.open);
    if (s.offers.length && now - s.offers[0].at > 200) {
      this.follow(s.offers.reduce((a, b) => (b.m.term > a.m.term ? b : a)));
      return;
    }
    if (!s.brokerAt) { if (now > s.nextBroker) this.openBroker(s); return; }
    if (s.peer.disconnected && !s.offers.length) { s.brokerAt = 0; s.nextBroker = now + 1000; return; }
    this.lookAround(s);
    // Someone answered and the link is still being made, which can be slow between
    // networks. A phone that's gone doesn't answer.
    if ([...s.tries.values()].some((t) => now - t.at < 6000 && !t.conn.open && t.conn.peerConnection?.signalingState === 'stable' && t.conn.peerConnection.remoteDescription)) return;
    const patience = document.hidden ? 4000 : 0; // prefer a phone someone is looking at
    if (s.claimAfter !== null && !s.offers.length && !s.claiming && this.dict && now > s.nextClaim
      && now - s.brokerAt > LOOK && now - s.since > s.claimAfter + patience) this.claim(s, now);
  }

  claim(s, now) {
    const term = this.term + 1 + s.extra;
    this.note('claim', term);
    const peer = s.claiming = new this.Peer(idFor(this.code, term), this.options());
    const drop = (wait) => { if (s.claiming === peer) s.claiming = null; s.nextClaim = Date.now() + wait; peer.destroy(); };
    peer.on('open', () => {
      // If the phone slept in between, this answer is too old to act on.
      if (this.seeking !== s || Date.now() - now > 4000 || s.offers.length) { drop(1000); return; }
      s.claiming = null;
      this.becomeHost(term, peer);
    });
    peer.on('error', (e) => {
      if (s.claiming !== peer) return;
      if (e.type === 'unavailable-id') {
        // Someone beat us to it. If they never answer, they've gone as well.
        const since = s.blocked.get(term) || now;
        s.blocked.set(term, since);
        if (now - since > 7000) s.extra++;
      }
      drop(1500);
    });
  }

  follow({ conn, m }) {
    const s = this.seeking;
    this.note('follow', m.term);
    if (this.isHost) this.dropHosting();
    this.role = 'guest';
    this.stopSeek(conn);
    this.peer = s.peer; this.conn = conn;
    routeOf(conn.peerConnection).then((r) => this.note('route', r), () => {});
    this.me = m.me;
    this.heard = this.goodAt = Date.now();
    this.resynced = true; // what we missed isn't news any more
    this.takeState(m.s);
    this.setOk(true);
  }

  // Remembers how far connecting got, for the details under an error.
  watch(s, pc) {
    if (!pc) return;
    pc.addEventListener('icecandidate', (e) => { const t = e.candidate?.type || / typ (\w+)/.exec(e.candidate?.candidate || '')?.[1]; if (t) s.kinds.add(t); });
    pc.addEventListener('icecandidateerror', (e) => { if (e.errorCode !== 701) s.iceError = e.errorCode; });
    const note = () => { if (pc.remoteDescription) { s.answered = true; s.ice = pc.iceConnectionState; } };
    pc.addEventListener('signalingstatechange', note);
    pc.addEventListener('iceconnectionstatechange', note);
  }

  details() {
    const s = this.seeking, yes = (v) => (v ? 'yes' : 'no');
    if (!s) return '';
    return [`online ${yes(s.heardBroker)}`, `host replied ${yes(s.answered)}`, `address ${yes(s.kinds.has('srflx'))}`, `relay ${yes(s.kinds.has('relay'))}${s.iceError ? ` (${s.iceError})` : ''}`, `link ${s.ice || 'none'}`].join(' · ');
  }

  // For telling people what to try.
  trouble() {
    const s = this.seeking;
    if (!s) return null;
    return {
      ms: Date.now() - s.first,
      blocked: typeof RTCPeerConnection === 'undefined',
      broker: !!s.heardBroker,
      nobody: s.missing.size > 0 && [...s.tries.keys()].every((id) => s.missing.has(id)),
      known: !!this.room,
    };
  }
}

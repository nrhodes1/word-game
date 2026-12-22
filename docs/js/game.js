// The game screen: board, letters and everything that happens to them.
import { POWERS } from './letters.js';
import { CLEAR_ROWS } from './rules.js';
import { BoardView } from './board.js';
import { Drag } from './drag.js';
import { sfx } from './sound.js';
import { $, ICON, badge, calm, closeSheet, count, esc, openSheet, rankList, tile } from './ui.js';

const CLOSE_UP = 42; // square size to zoom to when someone taps a tiny one
const buzz = (p) => { try { navigator.vibrate?.(p); } catch { /* not allowed */ } };
const clock = (ms) => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

// ctx: {session, muted(), toggleMute(), menu(), trouble()}
export class GameScreen {
  constructor(app, ctx) {
    this.ctx = ctx; this.session = ctx.session;
    const { game, startId } = this.info();
    this.startId = startId;
    this.pend = []; // letters on the board but not played: {id, l, i}
    this.cur = null; this.down = false; // the chosen square and direction
    this.order = []; // how this player likes their letters
    this.sig = []; this.feed = []; this.lastEvent = 0; this.result = null; this.note = null;
    app.className = 'game';
    app.innerHTML = `<header class="bar"><span id="time" class="num" role="timer"></span><span id="mine" class="num"></span><button class="tool" id="zoom"></button><button class="tool" id="mute"></button><button class="tool" id="more" aria-label="Menu">${ICON.more}</button></header>
<button class="strip" aria-label="Scores. Tap for the full ranking"></button><div class="feed" role="status"><span></span></div>
<div class="view"></div><div class="status" role="status"></div><div class="rack"></div>
<div class="acts"><button class="btn" id="mix">Shuffle</button><button class="btn" id="recall" hidden>Recall</button><button class="btn num" id="swap">Swap all</button><button class="btn" id="undo">Undo</button><button class="btn go num" id="play">Play</button></div>`;
    this.view = $('.view', app);
    this.board = new BoardView(this.view, game.size, (i) => this.tapSquare(i));
    this.rackEl = $('.rack', app); this.statusEl = $('.status', app); this.feedEl = $('.feed', app); this.stripEl = $('.strip', app);
    this.rackEl.onpointerdown = (e) => {
      const b = e.target.closest('button');
      if (!b || e.button || this.drag) return;
      try { this.rackEl.setPointerCapture(e.pointerId); } catch { /* already up */ }
      this.press(e, Number(b.dataset.id));
    };
    // Presses are handled above. This is for keyboards and screen readers.
    this.rackEl.onclick = (e) => { const b = e.target.closest('button'); if (b && !e.detail) this.tapLetter(Number(b.dataset.id)); };
    this.board.onGrab = (i, e) => {
      const p = this.pend.find((x) => x.i === i);
      if (!p || this.drag) return null;
      const d = this.press(e, p.id);
      return () => { if (this.drag !== d) return false; this.endDrag(); return true; }; // let go of it for a pinch
    };
    this.stripEl.onclick = () => this.openRanking();
    $('#undo').onclick = () => this.undo();
    $('#mix').onclick = () => { for (let i = this.order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [this.order[i], this.order[j]] = [this.order[j], this.order[i]]; } this.paintRack(); };
    $('#recall').onclick = () => this.recall();
    // There's only one swap a game, so it takes a second tap.
    $('#swap').onclick = () => {
      if (!this.session.ok) return;
      if (Date.now() > (this.sureUntil || 0)) { this.sureUntil = Date.now() + 2500; this.paintButtons(); return; }
      this.sureUntil = 0; this.pend = []; this.session.act({ t: 'swap' }); this.recheck();
    };
    $('#play').onclick = () => this.play();
    $('#more').onclick = () => ctx.menu();
    $('#mute').onclick = () => { ctx.toggleMute(); this.paintTools(); };
    $('#zoom').onclick = () => { if (this.board.fitted) this.board.centre(this.cur ?? Math.floor(game.size ** 2 / 2), CLOSE_UP); else this.board.fit(); this.paintTools(); };
    this.keys = (e) => this.key(e);
    addEventListener('keydown', this.keys);
    this.timer = setInterval(() => this.tick(), 100);
    this.skipEvents();
    this.update();
    this.tick();
  }

  destroy() {
    clearInterval(this.timer); removeEventListener('keydown', this.keys);
    this.endDrag(); this.board.destroy(); this.ranking = false; closeSheet();
  }

  info() {
    const { room, me } = this.session;
    return { room, me, game: room.game, stats: room.game.stats.get(me), startId: room.game.order.join() + room.game.size };
  }

  name(id) { const p = this.session.room.player(id); return p ? p.name : 'Someone'; }
  color(id) { return this.session.room.player(id)?.color ?? 0; }

  /* ---------- placing letters ---------- */

  taken(i) { return !!this.info().game.board[i] || this.pend.some((p) => p.i === i); }

  // The next empty square from i in the current direction, or null.
  free(i) {
    const n = this.board.n;
    while (i !== null && this.taken(i)) i = this.down ? (i + n < n * n ? i + n : null) : i % n < n - 1 ? i + 1 : null;
    return i;
  }

  frozen() { const { stats } = this.info(); return stats ? stats.frozenUntil - Date.now() : 0; }

  tapSquare(i) {
    const { game } = this.info();
    this.note = null;
    const p = this.pend.findIndex((x) => x.i === i);
    if (p >= 0) { this.takeBack(p); return; }
    if (game.board[i]) { // tapping a word goes to the gap after it, tapping again turns
      if (this.lastWord === i) this.down = !this.down;
      this.lastWord = i;
      this.cur = this.free(i);
    } else {
      if (this.cur === i) this.down = !this.down;
      else if (!this.pend.length) this.guessDirection(i);
      this.cur = i; this.lastWord = null;
    }
    this.paint();
    if (this.board.cell < 30) { this.board.centre(i, CLOSE_UP); this.paintTools(); }
  }

  guessDirection(i) {
    const { game } = this.info(), n = this.board.n, x = i % n, y = Math.floor(i / n);
    const beside = game.at(x - 1, y) || game.at(x + 1, y), above = game.at(x, y - 1) || game.at(x, y + 1);
    if (!!beside !== !!above) this.down = !!above;
  }

  tapLetter(id) {
    if (this.frozen() > 0) return;
    const p = this.pend.findIndex((x) => x.id === id);
    if (p >= 0) { this.takeBack(p); return; }
    const t = this.info().stats?.rack.find((x) => x.id === id);
    if (!t) return;
    if (this.cur === null) { this.say('Drag it to the board, or tap a square first', 'bad'); return; }
    const i = this.free(this.cur);
    if (i === null) { this.say('No room there', 'bad'); return; }
    this.pend.push({ id, l: t.l, i });
    this.cur = this.free(i);
    buzz(8); sfx('place');
    this.recheck();
    // Follow the next square, unless that would hide the letter just placed.
    const n = this.board.n, far = this.cur === null ? 0 : (this.cur - i) / (this.down ? n : 1);
    this.board.reveal(far && (far + 2) * this.board.cell < (this.down ? this.board.H : this.board.W) ? this.cur : i);
    this.pop(this.board.sq[i].firstChild, 1.35, 140);
  }

  // A finger went down on a letter, in the rack or on the board.
  press(e, id) {
    const t = this.info().stats?.rack.find((x) => x.id === id);
    if (!t) return null;
    const from = this.pend.find((p) => p.id === id)?.i ?? null;
    const source = () => (from === null ? this.rackEl.querySelector(`[data-id="${id}"] .tile`) : this.board.sq[from].firstChild);
    const d = this.drag = new Drag(e, {
      board: this.board, rackEl: this.rackEl, html: tile(t.l, this.color(this.info().me), 'plain'),
      on: {
        tap: () => { this.endDrag(); if (from === null) this.tapLetter(id); else this.tapSquare(from); },
        lift: () => { if (this.frozen() > 0) { this.endDrag(); return; } const el = source(); if (el) el.style.opacity = 0.25; buzz(8); },
        over: (i) => i === from || !this.taken(i),
        drop: (at) => { this.endDrag(); if (at) this.dropLetter(id, at); },
      },
    });
    return d;
  }

  endDrag() {
    if (!this.drag) return;
    this.drag.cancel(); this.drag = null; this.board.held = null;
    this.sig = []; this.rackKey = ''; this.paint();
  }

  dropLetter(id, { square, rackAt }) {
    const t = this.info().stats?.rack.find((x) => x.id === id), k = this.pend.findIndex((p) => p.id === id);
    if (!t || this.frozen() > 0) return;
    if (square === null) {
      if (rackAt !== null) { this.order = this.order.filter((o) => o !== id); this.order.splice(rackAt, 0, id); }
      if (k >= 0) this.takeBack(k); else this.paintRack();
      return;
    }
    if (k >= 0 && this.pend[k].i === square) return;
    if (this.taken(square)) { this.say('That square is taken', 'bad'); return; }
    if (k >= 0) this.pend.splice(k, 1);
    // Carry on in the direction the letters are going, or guess from the board.
    const n = this.board.n, other = this.pend[0];
    if (other && other.i % n === square % n) this.down = true;
    else if (other && Math.floor(other.i / n) === Math.floor(square / n)) this.down = false;
    else if (!other) this.guessDirection(square);
    this.pend.push({ id, l: t.l, i: square });
    this.cur = this.free(square); this.lastWord = null;
    buzz(8); sfx('place');
    this.recheck();
    this.pop(this.board.sq[square].firstChild, 1.35, 140);
    if (this.board.cell < 30) { this.board.centre(square, CLOSE_UP); this.paintTools(); }
  }

  takeBack(k) {
    const [p] = this.pend.splice(k, 1);
    this.cur = p.i;
    sfx('back');
    this.recheck();
  }

  undo() { if (this.pend.length) this.takeBack(this.pend.length - 1); }

  // Every letter back to the rack at once.
  recall() {
    if (!this.pend.length) return;
    this.cur = this.pend[0].i; this.pend = [];
    sfx('back');
    this.recheck();
  }

  cells() { const n = this.board.n; return this.pend.map((p) => ({ id: p.id, x: p.i % n, y: Math.floor(p.i / n) })); }

  // The same check the host will make, so the score shown is the score you get.
  recheck() {
    const { game, me } = this.info();
    this.note = null;
    this.result = !this.pend.length ? null : game.dict ? game.evaluate(me, this.cells()) : { ok: false, reason: 'Loading the word list' };
    this.paint();
  }

  play() {
    if (!this.result?.ok || this.sending || $('#play').disabled) return;
    if (this.session.act({ t: 'play', cells: this.cells() }) === false) return;
    if (this.session.isHost) return; // already answered
    this.sending = Date.now();
    this.paint();
  }

  key(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || !$('#sheet').hidden) return;
    if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') this.play();
    else if (e.key === 'Backspace') this.undo();
    else if (/^[a-z]$/i.test(e.key)) {
      const t = this.info().stats?.rack.find((x) => x.l === e.key.toUpperCase() && !this.pend.some((p) => p.id === x.id));
      if (t) this.tapLetter(t.id);
    }
  }

  reply(m) {
    if (m.t === 'swapped') { if (m.ok) sfx('back'); else this.say(m.reason, 'bad'); return; }
    if (m.t !== 'played') return;
    this.sending = 0;
    if (m.ok) {
      this.pend = []; this.cur = null; this.result = null;
      this.say(`${m.word} +${m.gain}`, 'good');
      buzz(40); sfx('score');
    } else { this.recheck(); this.say(m.reason, 'bad'); buzz([40, 40, 40]); sfx('no'); }
  }

  /* ---------- news from the host ---------- */

  skipEvents() { this.lastEvent = this.session.room.eventId; this.sending = 0; }

  update() {
    const { room, me, game, stats } = this.info();
    const news = room.events.filter((e) => e.id > this.lastEvent);
    this.lastEvent = Math.max(this.lastEvent, room.eventId);
    // Squares can be taken, or letters swapped, while you're still thinking.
    // Only the letters affected go back. The rest stay where they are.
    const lost = this.pend.filter((p) => game.board[p.i] && stats?.rack.some((t) => t.id === p.id));
    this.pend = this.pend.filter((p) => !game.board[p.i] && stats?.rack.some((t) => t.id === p.id));
    if (this.cur !== null && game.board[this.cur]) this.cur = this.free(this.cur);
    const note = this.note;
    this.recheck();
    this.note = note;
    if (lost.length) {
      const by = news.find((e) => e.kind === 'word' && e.who !== me && lost.some((p) => e.placed.includes(p.i)));
      this.say(`${by ? this.name(by.who) : 'Someone'} took ${lost.length > 1 ? 'squares' : 'a square'} you were using. ${lost.map((p) => p.l).join(', ')} ${lost.length > 1 ? 'are' : 'is'} back with you.`, 'bad', 4000);
      buzz(60);
    } else this.paintStatus();
    this.paintStrip();
    for (const e of news) this.show(e);
    if (this.ranking) this.ranking.innerHTML = rankList(room, me);
  }

  show(e) {
    const { me } = this.info(), mine = e.who === me, who = this.name(e.who), n = this.board.n;
    if (e.kind === 'word') {
      const robbed = e.victims[me], thief = e.picked, at = (i) => [i % n, Math.floor(i / n)];
      const lines = [];
      if (robbed) lines.push([`${who} stole ${robbed} of your tiles`, 2]);
      if (thief?.id === me) lines.push([`${who} took ${thief.points} points from you`, 2]);
      if (e.frozen === me) lines.push([`${who} froze you`, 2]);
      if (mine) {
        if (e.stole) lines.push([`You stole ${count(e.stole, 'tile')}`, 1]);
        if (thief) lines.push([`You took ${thief.points} points from ${this.name(thief.id)}`, 1]);
        if (e.frozen) lines.push([`You froze ${this.name(e.frozen)}`, 1]);
      } else if (!lines.length) lines.push([e.stole ? `${who} stole ${count(e.stole, 'tile')}` : `${who} played ${e.word}, +${e.gain}`, 0]);
      lines.forEach(([t, w]) => this.tell(t, w));

      const placed = new Set(e.placed);
      for (const i of e.cells) this.flash(i, placed.has(i));
      const last = e.placed[e.placed.length - 1], [x, y] = at(last);
      this.float(x, y - 1.05, `<span class="say p p${this.color(e.who)}">+${e.gain}</span>`, 0);
      for (const p of e.powers) this.power(p.kind, ...at(p.i), e);
      if (robbed && !mine) sfx('stolen');
    }
    if (e.kind === 'clear') {
      this.tell('Busiest 5 rows cleared. Points kept.', 1); sfx('clear');
      const el = this.board.overlay('blast', 0, e.top, n, CLEAR_ROWS);
      this.fade(el, [{ opacity: 1 }, { opacity: 0 }], 1100);
    }
    if (e.kind === 'joined' && !mine) this.tell(`${who} joined`, 0);
    if (e.kind === 'lost' && !mine) this.tell(`${who} lost connection`, 0);
    if (e.kind === 'back' && !mine) this.tell(`${who} is back`, 0);
    if (e.kind === 'host') this.tell(mine ? 'Your phone is running the game now' : `${who}'s phone is running the game now`, 1);
  }

  power(kind, x, y, e) {
    const label = { double: 'x2', bomb: 'Bomb', shield: 'Shielded', freeze: `${this.name(e.frozen)} frozen`, thief: e.picked ? `${this.name(e.picked.id)} -${e.picked.points}` : 'Nothing to take' }[kind];
    if (kind === 'freeze' && !e.frozen) return;
    this.float(x, y + 1.05, `<span class="say dark">${kind === 'double' ? '' : ICON[kind]}${esc(label)}</span>`, 250);
    if (kind === 'bomb') {
      const el = this.board.overlay('blast', x - 2, y - 2, 5, 5);
      this.fade(el, calm() ? [{ opacity: 1 }, { opacity: 0 }] : [{ transform: 'scale(.15)', opacity: 1 }, { transform: 'scale(1.05)', opacity: 0.9, offset: 0.4 }, { transform: 'scale(1)', opacity: 0 }], 900);
      sfx('bomb');
    }
    if (kind === 'shield') for (const i of e.cells) this.pop(this.board.sq[i].firstChild, 1.15, 500);
    if (kind === 'freeze') sfx('freeze');
    // Point at whoever it happened to.
    const chip = this.stripEl.querySelector(`[data-id="${kind === 'freeze' ? e.frozen : kind === 'thief' ? e.picked?.id : ''}"]`);
    if (chip && !calm()) chip.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-5px)' }, { transform: 'translateX(5px)' }, { transform: 'translateX(0)' }], { duration: 160, iterations: 3 });
  }

  /* ---------- movement ---------- */

  fade(el, frames, ms, delay = 0) { el.animate(frames, { duration: ms, delay, easing: 'ease-out', fill: 'both' }).finished.then(() => el.remove(), () => el.remove()); }

  float(x, y, html, delay) {
    const n = this.board.n, letters = html.replace(/<[^>]*>/g, '').length;
    const side = Math.max(0, (letters * 9 + (html.includes('<svg') ? 50 : 26)) / 2 / this.board.cell - 0.5); // keep all of it on the board
    const el = this.board.overlay('float', Math.min(n - 1 - side, Math.max(side, x)), Math.min(n - 1, Math.max(0, y)), 1, 1, html);
    this.fade(el, calm() ? [{ opacity: 1 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }]
      : [{ transform: 'translateY(40%) scale(.6)', opacity: 0 }, { transform: 'none', opacity: 1, offset: 0.15 }, { transform: 'none', opacity: 1, offset: 0.7 }, { transform: 'translateY(-60%)', opacity: 0 }], 1500, delay);
  }

  pop(el, size, ms) { if (el && !calm()) el.animate([{ transform: `scale(${size})` }, { transform: 'scale(1)' }], { duration: ms, easing: 'ease-out' }); }

  // Changed tiles turn over, then keep a ring for a moment so you can see what moved.
  flash(i, isNew) {
    const el = this.board.sq[i].firstChild;
    if (!el) return;
    if (!calm()) el.animate(isNew ? [{ transform: 'scale(1.5)', opacity: 0.2 }, { transform: 'scale(1)', opacity: 1 }] : [{ transform: 'rotateY(90deg)' }, { transform: 'none' }], { duration: 260, easing: 'ease-out' });
    const n = this.board.n, ring = this.board.overlay('ring', i % n, Math.floor(i / n), 1, 1);
    ring.style.cssText += ';position:absolute;z-index:3;pointer-events:none;border-radius:14%;box-shadow:0 0 0 max(1px,.04em) var(--bg),0 0 0 max(2px,.09em) var(--ink)';
    this.fade(ring, calm() ? [{ opacity: 1 }, { opacity: 1, offset: 0.9 }, { opacity: 0 }] : [{ opacity: 1 }, { opacity: 0.25 }, { opacity: 1 }, { opacity: 0.25 }, { opacity: 1 }, { opacity: 0 }], 1700);
  }

  /* ---------- messages ---------- */

  // weight: 0 ordinary, 1 worth seeing, 2 happened to you
  tell(text, weight) { this.feed.push({ text, weight, at: Date.now() }); }

  paintFeed(now) {
    const bad = !this.session.ok;
    // With a lot going on, old news is dropped and what happened to you goes first.
    this.feed = this.feed.filter((f) => now - f.at < (f.weight === 2 ? 5000 : 2500));
    if (this.feed.length && now > (this.feedUntil || 0)) {
      const f = this.feed.reduce((a, b) => (b.weight >= a.weight ? b : a));
      this.feed.splice(this.feed.indexOf(f), 1);
      this.feedText = f.text; this.feedUntil = now + (this.feed.length ? 1300 : f.weight ? 2200 : 1500);
    } else if (now > (this.feedUntil || 0) + 1200) this.feedText = '';
    const text = bad ? 'Reconnecting. The clock is stopped.' : this.feedText || '';
    const el = this.feedEl.firstChild;
    this.feedEl.classList.toggle('warn', bad);
    if (el.textContent !== text) { el.textContent = text; if (text && !calm()) el.animate([{ transform: 'translateY(8px)', opacity: 0 }, { transform: 'none', opacity: 1 }], 160); }
  }

  say(text, tone, ms = 2500) { this.note = { text, tone, until: Date.now() + ms }; this.paintStatus(); }

  paintStatus() {
    const { game } = this.info(), el = this.statusEl, now = Date.now(), r = this.result, cold = this.frozen();
    if (this.note && now > this.note.until) this.note = null;
    let html = '', tone = '';
    const trouble = this.ctx.trouble();
    if (trouble) { html = esc(trouble); tone = 'bad'; }
    else if (cold > 0 && !game.done) { html = `You're frozen for ${Math.ceil(cold / 1000)}`; tone = 'ice'; }
    else if (this.note) { html = esc(this.note.text); tone = this.note.tone; }
    else if (r?.ok) { tone = 'good'; html = `<span>✓ <b>${r.words.join(', ')}</b> +${r.gain}${r.powers.length ? ` · ${r.powers.map((p) => POWERS[p.kind].name).join(', ')}` : ''}</span>`; }
    else if (r) html = r.reason.includes("isn't in") ? `<span>✗ ${esc(r.reason)}</span>` : esc(r.reason);
    else if (this.cur === null) html = 'Drag letters to the board, or tap a square first';
    else { const p = game.power.get(this.cur); html = p ? `<span><b>${POWERS[p].name}:</b> ${POWERS[p].does}</span>` : 'Tap your letters. Tap the square again to turn.'; }
    if (this.statusHtml !== html) el.innerHTML = this.statusHtml = html;
    el.className = `status ${tone}`;
  }

  /* ---------- painting ---------- */

  paint() { this.paintBoard(); this.paintRack(); this.paintStatus(); this.paintButtons(); }

  paintBoard() {
    const { game, me } = this.info(), ok = this.result?.ok, mine = this.color(me);
    const pend = new Map(this.pend.map((p) => [p.i, p]));
    const colors = Object.fromEntries(game.order.map((id) => [id, this.color(id)]));
    this.board.sq.forEach((el, i) => {
      const p = pend.get(i), c = game.board[i], pw = !p && !c && game.power.get(i), cur = this.cur === i && !p && !c;
      const k = `${p ? `p${p.l}${ok}` : c ? c.l + colors[c.o] + c.lock : pw || ''}${cur ? (this.down ? 'v' : 'h') : ''}`;
      if (this.sig[i] === k) return;
      this.sig[i] = k;
      el.className = `sq${pw ? ' pw' : ''}${cur ? ' cur' : ''}${cur && this.down ? ' down' : ''}`;
      el.innerHTML = p ? tile(p.l, mine, `pend plain${ok ? ' ok' : ''}`) : c ? tile(c.l, c.o ? colors[c.o] : null, c.lock ? 'lock' : '') : pw ? ICON[pw] : '';
    });
  }

  paintRack() {
    const { stats, me } = this.info(), rack = stats?.rack || [], old = this.order;
    this.order = [...old.filter((id) => rack.some((t) => t.id === id)), ...rack.filter((t) => !old.includes(t.id)).map((t) => t.id)];
    const k = JSON.stringify([this.order, this.pend.map((p) => p.id)]);
    if (this.rackKey === k) return;
    this.rackKey = k;
    this.rackEl.innerHTML = this.order.map((id) => {
      const t = rack.find((x) => x.id === id), used = this.pend.some((p) => p.id === id);
      return `<button data-id="${id}" class="${used ? 'used' : ''}" aria-label="${t.l}${used ? ', on the board' : ''}">${tile(t.l, this.color(me), 'plain')}</button>`;
    }).join('');
    if (old.length) [...this.rackEl.children].forEach((b) => { if (!old.includes(Number(b.dataset.id))) this.pop(b, 0.3, 200); });
  }

  paintButtons() {
    const { game, stats } = this.info(), now = Date.now(), ok = this.session.ok;
    const live = ok && now >= game.startsAt && !game.done && now < game.deadline && this.frozen() <= 0;
    const play = $('#play'), swap = $('#swap'), used = !!stats?.swapped;
    play.disabled = !live || !this.result?.ok || (this.sending && now - this.sending < 4000);
    const text = this.result?.ok ? `Play +${this.result.gain}` : 'Play';
    if (play.textContent !== text) play.textContent = text;
    swap.disabled = !live || used;
    const sure = !swap.disabled && now < (this.sureUntil || 0), st = used ? 'Swapped' : sure ? 'Sure?' : 'Swap all';
    swap.classList.toggle('sure', sure);
    if (swap.textContent !== st) swap.textContent = st;
    // Recall takes Shuffle's place while letters are on the board.
    $('#recall').hidden = !this.pend.length; $('#mix').hidden = !!this.pend.length;
    $('#undo').disabled = !this.pend.length;
    this.rackEl.classList.toggle('frozen', this.frozen() > 0);
  }

  paintTools() {
    const m = $('#mute'), z = $('#zoom'), fit = this.board.fitted;
    if (this.toolKey === `${this.ctx.muted()}${fit}`) return;
    this.toolKey = `${this.ctx.muted()}${fit}`;
    m.innerHTML = ICON[this.ctx.muted() ? 'muted' : 'sound']; m.setAttribute('aria-label', this.ctx.muted() ? 'Turn sound on' : 'Mute');
    z.innerHTML = ICON[fit ? 'zoom' : 'fit']; z.setAttribute('aria-label', fit ? 'Zoom in' : 'Show the whole board');
  }

  paintStrip() {
    const { room, game, me } = this.info(), scores = game.scores(), now = Date.now();
    const cold = (id) => game.stats.get(id).frozenUntil > now;
    const k = JSON.stringify(scores.map((s) => [s.id, s.score, room.player(s.id)?.on, cold(s.id)]));
    if (k === this.stripKey) return;
    this.stripKey = k;
    this.stripEl.innerHTML = scores.map((s) => {
      const p = room.player(s.id) || { name: '?', color: 0 };
      return `<span data-id="${s.id}" class="chip p p${p.color} ${s.id === me ? 'me' : ''} ${p.on ? '' : 'away'} ${cold(s.id) ? 'ice' : ''}"><span class="nm">${esc(p.name)}</span><span class="sc num"><span class="mark"></span>${s.score}</span></span>`;
    }).join('');
    this.stripEl.classList.toggle('many', scores.length > 5);
    const mine = scores.find((s) => s.id === me);
    if (!mine) return;
    const pos = scores.findIndex((s) => s.score === mine.score) + 1, el = $('#mine');
    el.innerHTML = `${badge(this.color(me))}<span>${mine.score} pts · ${pos}${['th', 'st', 'nd', 'rd'][pos] || 'th'}</span>`;
    if (this.myScore !== undefined && this.myScore !== mine.score) this.pop(el, mine.score > this.myScore ? 1.25 : 0.8, 260);
    this.myScore = mine.score;
  }

  // The time, big over the board. It's see-through and touches go past it.
  bigTime(text, minute) {
    this.view.querySelector('.bigtime')?.remove();
    const el = document.createElement('div'), b = document.createElement('b');
    el.className = `bigtime num${minute ? ' minute' : ''}`; el.setAttribute('aria-hidden', 'true');
    b.textContent = text; el.append(b); this.view.append(el);
    const size = (k) => (calm() ? 'none' : `scale(${k})`), on = { opacity: 0.75, transform: size(1) }, dim = { opacity: 0.15, transform: size(0.95) };
    const frames = [{ opacity: 0, transform: size(1.5) }, { ...on, offset: 0.12 }, ...(minute ? [{ ...dim, offset: 0.35 }, { ...on, offset: 0.5 }, { ...dim, offset: 0.68 }, { ...on, offset: 0.82 }] : [{ ...on, offset: 0.5 }]), { opacity: 0, transform: size(0.9) }];
    b.animate(frames, { duration: minute ? 2400 : 900, fill: 'forwards' }).onfinish = () => el.remove();
  }

  tick() {
    const { game } = this.info(), now = this.session.ok ? Date.now() : Math.max(this.session.goodAt, 0);
    const left = Math.min(game.duration, Math.max(0, game.deadline - now)), t = $('#time'), text = clock(left), wait = game.startsAt - now;
    if (t.textContent !== text) { t.textContent = text; 
      const s = Math.ceil(left / 1000);
      if (wait <= 0 && (s === 60 || (s > 0 && s <= 10))) { this.bigTime(s === 60 ? '1:00' : s, s === 60); sfx(s === 60 ? 'minute' : 'tick'); }
    }
    t.classList.toggle('late', left <= 30000);
    const n = wait > 0 ? Math.min(3, Math.ceil(wait / 1000)) : 0;
    if (n !== (this.counting || 0)) {
      this.view.querySelector('.count')?.remove();
      if (n) { const c = document.createElement('div'); c.className = 'count'; c.innerHTML = `<b>${n}</b>`; this.view.append(c); this.pop(c.firstChild, 1.4, 250); sfx('tick'); } else { sfx('go'); this.tell('Go!', 1); }
      this.counting = n;
    }
    if (!left && !game.done) this.say("Time's up", '');
    this.paintFeed(Date.now()); this.paintStatus(); this.paintButtons(); this.paintStrip(); this.paintTools();
  }

  openRanking() {
    const { room, me } = this.info();
    this.ranking = openSheet('Ranking', rankList(room, me), () => { this.ranking = null; });
  }
}

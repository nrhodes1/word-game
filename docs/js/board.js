// The board you can pan with one finger and pinch to zoom. Only this moves,
// never the page. Knows nothing about the rules.
import { calm } from './ui.js';

const MAX = 72, READABLE = 34; // below this, letter values are too small to read

export class BoardView {
  constructor(view, n, onTap) {
    this.view = view; this.n = n; this.onTap = onTap;
    this.el = document.createElement('div');
    this.el.className = 'board';
    this.el.style.setProperty('--n', n);
    this.el.innerHTML = '<div class="sq"></div>'.repeat(n * n);
    this.sq = [...this.el.children];
    view.append(this.el);
    this.x = this.y = 0; this.cell = 0; this.live = 0;
    this.fingers = new Map();
    this.resize = new ResizeObserver(() => { const fitted = !this.cell || this.cell <= this.w0 + 0.5; this.w0 = this.fitCell(); this.set(fitted ? this.w0 : this.cell); this.place(); });
    this.resize.observe(view);
    this.listen();
  }

  destroy() { this.resize.disconnect(); cancelAnimationFrame(this.glide); }
  get W() { return this.view.clientWidth; }
  get H() { return this.view.clientHeight; }
  get fitted() { return this.cell <= this.fitCell() + 0.5; }

  fitCell() {
    const px = devicePixelRatio || 1; // whole device pixels keep the grid lines even
    return Math.max(8, Math.floor((Math.min(this.W, this.H) / this.n) * px) / px);
  }

  set(cell) {
    const px = devicePixelRatio || 1;
    this.cell = this.live = Math.min(MAX, Math.max(this.fitCell(), Math.round(cell * px) / px));
    this.el.style.setProperty('--cell', `${this.cell}px`);
    this.el.classList.toggle('small', this.cell < READABLE);
  }

  // Keep the board in view: centred if it fits, otherwise no big empty edges.
  place() {
    const size = this.live * this.n, edge = 16;
    const hold = (v, room) => (size <= room ? (room - size) / 2 : Math.min(edge, Math.max(room - size - edge, v)));
    this.x = hold(this.x, this.W); this.y = hold(this.y, this.H);
    this.el.style.transform = this.css();
  }

  css() { return `translate(${this.x}px, ${this.y}px) scale(${this.live / this.cell})`; }

  // Pinching only stretches the picture. It's redrawn sharp when the fingers lift.
  stretch(cell, px, py) {
    cell = Math.min(MAX, Math.max(this.fitCell(), cell));
    const k = cell / this.live;
    this.x = px - (px - this.x) * k; this.y = py - (py - this.y) * k;
    this.live = cell;
  }

  settle() {
    if (this.live === this.cell) return;
    const was = this.live;
    this.set(was);
    this.place();
  }

  moveTo(cell, x, y) {
    cancelAnimationFrame(this.glide);
    const from = { x: this.x, y: this.y, cell: this.live };
    this.set(cell);
    this.x = x; this.y = y; this.place();
    if (!calm()) this.el.animate([{ transform: `translate(${from.x}px, ${from.y}px) scale(${from.cell / this.cell})` }, { transform: this.css() }], { duration: 220, easing: 'ease-out' });
  }

  centre(i, cell = this.cell) {
    const c = Math.max(cell, this.fitCell());
    this.moveTo(c, this.W / 2 - (i % this.n + 0.5) * c, this.H / 2 - (Math.floor(i / this.n) + 0.5) * c);
  }

  fit() { this.moveTo(this.fitCell(), 0, 0); }

  // Pan just enough to show a square.
  reveal(i) {
    const c = this.cell, m = c * 0.6, sx = this.x + (i % this.n) * c, sy = this.y + Math.floor(i / this.n) * c;
    const dx = sx < m ? m - sx : Math.min(0, this.W - m - c - sx), dy = sy < m ? m - sy : Math.min(0, this.H - m - c - sy);
    if ((dx || dy) && !this.fitted) this.moveTo(c, this.x + dx, this.y + dy);
  }

  middle() {
    const p = [...this.fingers.values()], r = this.view.getBoundingClientRect();
    return { x: p.reduce((s, q) => s + q.x, 0) / p.length - r.left, y: p.reduce((s, q) => s + q.y, 0) / p.length - r.top, d: p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0 };
  }

  listen() {
    const v = this.view;
    let from, moved = false, vx = 0, vy = 0, stamp = 0;
    const restart = () => { from = this.fingers.size ? { ...this.middle(), cell: this.live } : null; };
    v.addEventListener('pointerdown', (e) => {
      if ((e.pointerType === 'mouse' && e.button) || this.fingers.size >= 2) return;
      cancelAnimationFrame(this.glide);
      // A press on a letter that can be moved drags it. If a second finger
      // follows, it was a pinch after all.
      if (!this.fingers.size && !this.held) {
        const i = this.squareAt(e.clientX, e.clientY), drop = i !== null && this.onGrab?.(i, e);
        if (drop) { this.held = { id: e.pointerId, x: e.clientX, y: e.clientY, drop }; return; }
      } else if (this.held) {
        const h = this.held; this.held = null;
        if (h.drop()) this.fingers.set(h.id, { x: h.x, y: h.y });
      }
      if (!this.fingers.size) { moved = false; vx = vy = 0; } else moved = true;
      this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try { v.setPointerCapture(e.pointerId); } catch { /* already up */ }
      restart();
    });
    v.addEventListener('pointermove', (e) => {
      if (!this.fingers.has(e.pointerId)) return;
      const a = this.middle();
      this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const b = this.middle();
      if (!moved && Math.hypot(b.x - from.x, b.y - from.y) < 9) return;
      moved = true;
      this.x += b.x - a.x; this.y += b.y - a.y;
      if (this.fingers.size === 2 && from.d > 10) this.stretch(from.cell * b.d / from.d, b.x, b.y);
      this.place();
      const t = performance.now(), dt = Math.max(4, t - stamp); stamp = t;
      vx = (b.x - a.x) / dt; vy = (b.y - a.y) / dt;
    });
    const up = (e) => {
      const p = this.fingers.get(e.pointerId);
      if (!p) return;
      this.fingers.delete(e.pointerId);
      restart();
      if (this.fingers.size) return;
      this.settle();
      if (!moved) { if (e.type === 'pointerup') this.tap(p); return; }
      if (performance.now() - stamp > 60 || calm()) return;
      let last = performance.now();
      const step = (t) => { // a flick keeps gliding
        const dt = Math.max(0, t - last); last = t;
        this.x += vx * dt; this.y += vy * dt; this.place();
        vx *= 0.94 ** (dt / 16); vy *= 0.94 ** (dt / 16);
        if (Math.hypot(vx, vy) > 0.03) this.glide = requestAnimationFrame(step);
      };
      this.glide = requestAnimationFrame(step);
    };
    v.addEventListener('pointerup', up);
    v.addEventListener('pointercancel', up);
    v.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = v.getBoundingClientRect();
      if (e.ctrlKey) { this.stretch(this.live * Math.exp(-e.deltaY / 150), e.clientX - r.left, e.clientY - r.top); this.settle(); } else { this.x -= e.deltaX; this.y -= e.deltaY; }
      this.place();
    }, { passive: false });
  }

  // The square at a point on the screen, or null.
  squareAt(px, py) {
    const r = this.view.getBoundingClientRect();
    const x = Math.floor((px - r.left - this.x) / this.live), y = Math.floor((py - r.top - this.y) / this.live);
    return x >= 0 && y >= 0 && x < this.n && y < this.n ? y * this.n + x : null;
  }

  tap(p) { const i = this.squareAt(p.x, p.y); if (i !== null) this.onTap(i); }

  // Something laid over the board that moves with it and never catches taps.
  overlay(cls, x, y, w, h, html = '') {
    const el = document.createElement('div');
    el.className = cls;
    const c = (v) => `calc(var(--cell) * ${v})`;
    Object.assign(el.style, { left: c(x), top: c(y), width: c(w), height: c(h) });
    el.innerHTML = html;
    this.el.append(el);
    return el;
  }
}

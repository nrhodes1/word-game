// Dragging a letter: from the rack to the board, around the board, or back.
// Knows where the letter is. The game screen decides what a drop means.
const START = 8; // px of movement before a press becomes a drag
const EDGE = 40; // this close to the board's edge, the board moves along

export class Drag {
  // on: {tap(), lift(), over(square|null), drop({square, rackAt})}
  constructor(e, { board, rackEl, html, on }) {
    Object.assign(this, { board, rackEl, html, on, id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY });
    this.rise = e.pointerType === 'mouse' ? 0 : 46; // hold it above the finger so it can be seen
    this.move = (ev) => { if (ev.pointerId === this.id) this.moved(ev); };
    this.up = (ev) => { if (ev.pointerId === this.id) this.end(ev.type === 'pointerup'); };
    addEventListener('pointermove', this.move); addEventListener('pointerup', this.up); addEventListener('pointercancel', this.up);
  }

  moved(ev) {
    this.x = ev.clientX; this.y = ev.clientY;
    if (!this.ghost) {
      if (Math.hypot(this.x - this.x0, this.y - this.y0) < START) return;
      const size = Math.max(40, this.board.cell);
      this.ghost = document.createElement('div');
      this.ghost.className = 'ghost';
      this.ghost.style.cssText = `width:${size}px;height:${size}px;font-size:${size}px;margin:${-size / 2}px`;
      this.ghost.innerHTML = this.html;
      document.body.append(this.ghost);
      this.spot = this.board.overlay('spot', 0, 0, 1, 1);
      this.on.lift();
      const loop = () => { this.follow(); this.frame = requestAnimationFrame(loop); };
      loop();
    }
  }

  follow() {
    const x = this.x, y = this.y - this.rise, b = this.board, r = b.view.getBoundingClientRect();
    this.ghost.style.transform = `translate(${x}px, ${y}px)`;
    const inside = x >= r.left && x < r.right && y >= r.top && y < r.bottom;
    if (inside && !b.fitted) {
      const push = (at, from, to) => (at < from + EDGE ? 5 : at > to - EDGE ? -5 : 0);
      const dx = push(x, r.left, r.right), dy = push(y, r.top, r.bottom);
      if (dx || dy) { b.x += dx; b.y += dy; b.place(); }
    }
    const square = inside ? b.squareAt(x, y) : null;
    if (square === this.square) return;
    this.square = square;
    this.spot.hidden = square === null;
    if (square !== null) {
      this.spot.style.left = `calc(var(--cell) * ${square % b.n})`; this.spot.style.top = `calc(var(--cell) * ${Math.floor(square / b.n)})`;
      this.ok = this.on.over(square);
      this.spot.classList.toggle('no', !this.ok);
    }
    // The letter covers the square, so it shows the answer too.
    this.ghost.classList.toggle('yes', square !== null && this.ok);
    this.ghost.classList.toggle('no', square !== null && !this.ok);
  }

  end(dropped) {
    const wasDrag = !!this.ghost;
    if (wasDrag && dropped) this.follow();
    this.cancel();
    if (!dropped) this.on.drop(null);
    else if (!wasDrag) this.on.tap();
    else {
      const r = this.rackEl.getBoundingClientRect(), y = this.y;
      const rackAt = this.square === null && y > r.top - 20 && y < r.bottom + 20 ? Math.min(6, Math.max(0, Math.floor((this.x - r.left) / (r.width / 7)))) : null;
      this.on.drop({ square: this.square, rackAt });
    }
  }

  cancel() {
    cancelAnimationFrame(this.frame);
    removeEventListener('pointermove', this.move); removeEventListener('pointerup', this.up); removeEventListener('pointercancel', this.up);
    this.ghost?.remove(); this.spot?.remove();
  }
}

// Small helpers shared by the screens.
import { VALUES } from './letters.js';

export const $ = (s, el = document) => el.querySelector(s);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const store = {
  get(k, where = localStorage) { try { return JSON.parse(where.getItem(`wordwar.${k}`)); } catch { return null; } },
  set(k, v, where = localStorage) { try { if (v == null) where.removeItem(`wordwar.${k}`); else where.setItem(`wordwar.${k}`, JSON.stringify(v)); } catch { /* storage is off */ } },
};
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const svg = (d) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
export const ICON = {
  double: '<span class="x2">x2</span>',
  bomb: svg('<circle cx="10.5" cy="14" r="7" fill="currentColor"/><path d="M15.5 9l2-2.5M17 4c1.5 0 1 2.5 3.5 2.5"/>'),
  shield: svg('<path d="M12 3l8 3v5.5c0 5-3.5 8-8 9.5-4.5-1.5-8-4.5-8-9.5V6z"/>'),
  freeze: svg('<path d="M12 2v20M3.3 7l17.4 10M20.7 7L3.3 17M9.5 3.5L12 6l2.5-2.5M9.5 20.5L12 18l2.5 2.5"/>'),
  thief: svg('<path d="M18 11V6a2 2 0 00-4 0M14 10V4a2 2 0 00-4 0v2M10 10.5V6a2 2 0 00-4 0v8M18 8a2 2 0 114 0v6a8 8 0 01-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 012.83-2.82L7 15"/>'), // Lucide
  close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  more: svg('<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3.5"/>'),
  sound: svg('<path d="M4 9.5v5h3.5L12 19V5L7.5 9.5zM16 9a4 4 0 010 6M18.5 6.5a8 8 0 010 11"/>'),
  muted: svg('<path d="M4 9.5v5h3.5L12 19V5L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5"/>'),
  fit: svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  zoom: svg('<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21M10.5 8v5M8 10.5h5"/>'),
  share: svg('<path d="M12 15V3M7.5 7L12 3l4.5 4M5 12v8h14v-8"/>'),
};

const mark = '<span class="mark"></span>';
export const badge = (color) => `<span class="badge p p${color}">${mark}</span>`;
export const tile = (l, color, extra = '') =>
  `<span class="tile p ${color == null ? '' : `p${color}`} ${extra}">${color == null || extra.includes('plain') ? '' : mark}<b>${l}</b><i>${VALUES[l]}</i></span>`;

let toastTimer;
export function toast(text) {
  const t = $('#toast'); t.textContent = text; t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 2600);
}

let onClose;
export function closeSheet() { const s = $('#sheet'); if (s.hidden) return; s.hidden = true; s.innerHTML = ''; onClose?.(); onClose = null; }
export function openSheet(title, body, closed) {
  closeSheet();
  const s = $('#sheet');
  s.innerHTML = `<div role="dialog" aria-modal="true" aria-label="${title}"><div class="head"><h2>${title}</h2><button class="tool" data-close aria-label="Close">${ICON.close}</button></div><div class="body">${body}</div></div>`;
  s.hidden = false; onClose = closed;
  s.onclick = (e) => { if (e.target === s || e.target.closest('[data-close]')) closeSheet(); };
  return $('.body', s);
}

export const HOW = `<div class="how">
<p>Everyone plays on one board at the same time. Most points at the end wins.</p>
<p>Drag letters onto the board, or tap a square and then your letters. Tap the square again to turn. They must join a word on the board.</p>
<p>Every tile in the words you make becomes yours, even other people's. Tiles score for whoever owns them now.</p>
<dl><dt>x2</dt><dd>Doubles the word's tile points</dd><dt>${ICON.bomb}</dt><dd>Takes all tiles within 2 squares</dd><dt>${ICON.shield}</dt><dd>The word can't be stolen</dd><dt>${ICON.freeze}</dt><dd>Freezes the top rival for 7 seconds</dd><dt>${ICON.thief}</dt><dd>Takes up to 10 points from the top rival</dd></dl>
<p><b>Bonus:</b> 3 points for each letter past 4, and 20 for using all 7 letters.</p>
<p>Swap all gives you 7 new letters, once a game. When the board fills up, 5 rows are cleared. You keep the points.</p></div>`;

export function rankList(room, me) {
  const scores = room.game.scores();
  return `<ol class="rank">${scores.map((s, i) => {
    const p = room.player(s.id) || { name: 'Left', color: 0, on: false };
    const pos = scores.findIndex((o) => o.score === s.score) + 1;
    return `<li class="${s.id === me ? 'me' : ''} ${room.phase === 'done' && pos === 1 ? `win p${p.color}` : ''} ${p.on || room.phase === 'done' ? '' : 'away'}"><span class="pos num">${pos}</span>${badge(p.color)}<span class="who">${esc(p.name)}${s.id === me ? ' (you)' : ''}<small>${count(s.words, 'word')}, ${s.steals} stolen${p.on || room.phase === 'done' ? '' : ', disconnected'}</small></span><span class="pts num">${s.score}</span></li>`;
  }).join('')}</ol>`;
}

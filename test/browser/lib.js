// Drives real browsers as phones. Uses the real PeerJS broker and real WebRTC.
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { serve } from '../../tools/serve.js';
import { ICE_SERVERS } from '../../docs/js/network.js';

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { ({ chromium } = createRequire(`${execSync('npm root -g').toString().trim()}/`)('playwright')); }

export let URL_ = process.env.GAME_URL;
const all = [];
let browser, server;
export const errors = [];

export async function open() { if (!URL_) { server = await serve(0); URL_ = `http://localhost:${server.address().port}/`; } browser = await chromium.launch(); }
export async function close() { await browser.close(); server?.close(); }
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function phone(name, { w = 390, h = 760, dark = false, scale = 1, calm = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true, deviceScaleFactor: scale, colorScheme: dark ? 'dark' : 'light', reducedMotion: calm ? 'reduce' : 'no-preference' });
  // RELAY=1 forbids direct connections, like two strict mobile networks. Give a
  // turn: address instead of 1 to reach the relay some other way.
  if (process.env.RELAY) {
    const { username, credential } = ICE_SERVERS.find((x) => x.username), via = process.env.RELAY;
    await ctx.addInitScript((config) => { globalThis.PEER_OPTIONS = { config }; }, { iceTransportPolicy: 'relay', ...(via !== '1' && { iceServers: [{ urls: [via], username, credential }] }) });
  }
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.stack}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERROR PeerJS/.test(m.text())) errors.push(`${name}: ${m.text()}`); });
  const p = { name, ctx, page };
  all.push(p);
  return p;
}

export async function create(p) {
  await p.page.goto(URL_);
  await p.page.fill('#name', p.name); await p.page.tap('#new');
  await p.page.waitForSelector('.code', { timeout: 20000 });
  return (await p.page.textContent('.code')).trim();
}
export async function joinLink(p, code) {
  await p.page.goto(`${URL_}?c=${code}`);
  await p.page.fill('#name', p.name); await p.page.tap('#join');
  await p.page.waitForSelector('.people', { timeout: 25000 });
}
export async function joinCode(p, code) {
  await p.page.goto(URL_);
  await p.page.fill('#name', p.name); await p.page.fill('#code', code.toLowerCase()); await p.page.tap('#join');
  await p.page.waitForSelector('.people', { timeout: 25000 });
}

export const state = (p) => p.page.evaluate(() => {
  const s = globalThis.wordWar.session, r = s?.room, g = r?.game;
  return s && { ok: s.ok, role: s.role, term: s.term, me: s.me, hostId: r?.hostId, phase: r?.phase, players: r?.players.map((x) => ({ name: x.name, on: x.on, color: x.color })),
    letters: g?.board.map((c) => c?.l || '.').join(''), scores: g && Object.fromEntries(g.scores().map((x) => [r.player(x.id)?.name, x.score])), rack: g?.stats.get(s.me)?.rack.map((t) => t.l).join(''), left: g && g.deadline - Date.now() };
});
export async function until(what, f, ms = 20000) {
  const end = Date.now() + ms; let last;
  while (Date.now() < end) { try { last = await f(); if (last) return last; } catch (e) { last = e.message; } await sleep(150); }
  throw new Error(`Timed out: ${what} (last: ${JSON.stringify(last)})`);
}

// Looks for a legal move the way a person might: tries short words from the rack.
export const findMove = (p, want = {}) => p.page.evaluate((o) => {
  const s = globalThis.wordWar.session, g = s.room.game, n = g.size, rack = g.stats.get(s.me).rack;
  let best = null;
  const end = performance.now() + (o.ms || 500);
  while (performance.now() < end) {
    const len = 1 + Math.floor(Math.random() * (o.max || 4)), tiles = [...rack].sort(() => Math.random() - 0.5).slice(0, len);
    const x = Math.floor(Math.random() * n), y = Math.floor(Math.random() * n), down = Math.random() < 0.5, cells = [];
    for (let i = 0, k = 0; k < len; i++) {
      const cx = down ? x : x + i, cy = down ? y + i : y;
      if (cx >= n || cy >= n) break;
      if (!g.at(cx, cy)) cells.push({ id: tiles[k++].id, x: cx, y: cy, i: cy * n + cx });
    }
    if (cells.length < len) continue;
    const r = g.evaluate(s.me, cells);
    if (!r.ok || (o.plain && r.powers.some((q) => q.kind === 'freeze' || q.kind === 'thief')) || (o.power && !r.powers.some((q) => q.kind === o.power)) || (o.steal && !r.stolen.length)) continue;
    if (!best || r.gain > best.gain) best = { cells, down, gain: r.gain, word: r.longest };
  }
  return best;
}, want);

// Plays a move without touching the screen. Resolves to the host's answer.
export const send = (p, move) => p.page.evaluate((m) => new Promise((done) => {
  const s = globalThis.wordWar.session, reply = s.on.reply;
  s.on.reply = (r) => { reply(r); s.on.reply = reply; done(r); };
  setTimeout(() => { s.on.reply = reply; done({ ok: false, reason: 'no answer' }); }, 4000);
  s.act({ t: 'play', cells: m.cells });
}), move);

const square = (p, i) => p.page.evaluate((k) => { const r = document.querySelectorAll('.sq')[k].getBoundingClientRect(), v = document.querySelector('.view').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, seen: r.x >= v.x && r.right <= v.right && r.y >= v.y && r.bottom <= v.bottom }; }, i);
export async function tapSquare(p, i) { const s = await square(p, i); await p.page.touchscreen.tap(s.x, s.y); await sleep(260); }
export async function showAll(p) { if (await p.page.evaluate(() => document.querySelector('#zoom').ariaLabel !== 'Zoom in')) { await p.page.tap('#zoom'); await sleep(260); } }
// Places a move with real taps on the board and rack.
export async function place(p, m) {
  await showAll(p);
  await tapSquare(p, m.cells[0].i);
  if (await p.page.evaluate(() => document.querySelector('.sq.cur').classList.contains('down')) !== m.down) await tapSquare(p, m.cells[0].i);
  for (const c of m.cells) await p.page.tap(`.rack button[data-id="${c.id}"]`);
  await sleep(100);
}
export async function playByHand(p, want) {
  for (let k = 0; k < 6; k++) {
    const m = await findMove(p, want);
    if (!m) continue;
    await place(p, m);
    const label = await p.page.textContent('#play');
    if (label !== `Play +${m.gain}`) { while (await p.page.isEnabled('#undo')) await p.page.tap('#undo'); continue; }
    await p.page.tap('#play');
    return m;
  }
  throw new Error(`${p.name} found no move`);
}

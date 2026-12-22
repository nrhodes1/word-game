// Which screen to show, and the ones around the game: start, lobby and end.
import { Session, cleanCode } from './session.js';
import { MAX_PLAYERS, MIN_PLAYERS, cleanName } from './room.js';
import { MINUTES } from './rules.js';
import { loadDictionary } from './dictionary.js';
import { GameScreen } from './game.js';
import { setMuted, sfx, unlock } from './sound.js';
import { $, HOW, ICON, badge, closeSheet, count, esc, openSheet, rankList, store, toast } from './ui.js';

const app = $('#app');
let session = null, screen = null, key = '', dict = null;
let muted = !!store.get('muted'); setMuted(muted);

const linkCode = () => cleanCode(new URLSearchParams(location.search).get('c'));
const linkFor = (code) => { const u = new URL('./', location.href); u.search = `?c=${code}`; return u.href; };
const showCode = (code) => { const u = new URL(location.href); if (code) u.searchParams.set('c', code); else u.searchParams.delete('c'); history.replaceState(null, '', u); };

const ready = loadDictionary(new URL('../words.txt', import.meta.url)).then((d) => { dict = d; session?.setDictionary(d); if (session?.ok && session.room.phase === 'lobby') { key = ''; render(); } });

/* ---------- this phone's seat ---------- */
// Kept per tab, so a reload finds its own seat, and per phone, for when the tab
// itself is gone. A second tab must not take the seat of one that's still open.
const newToken = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
const saveSeat = (s) => { store.set('seat', s, sessionStorage); store.set('seat', s); store.set('live', Date.now()); };
const clearSeat = () => { store.set('seat', null, sessionStorage); store.set('seat', null); };
function findSeat() {
  const own = store.get('seat', sessionStorage);
  if (own) return { ...own, own: true };
  const s = store.get('seat');
  return s && Date.now() - (store.get('live') || 0) > 3000 && Date.now() - s.at < 3 * 3600e3 ? s : null;
}
addEventListener('pagehide', () => { if (session) store.set('live', 0); });

function begin(token, name) {
  session?.close();
  const s = session = new Session({
    token, name,
    on: {
      state() { if (session === s) render(); },
      status() { if (session === s) render(); },
      reply(m) { if (session === s) screen?.reply(m); },
      save(d) { if (session === s) saveSeat({ ...d, token, name: s.name }); },
      end(reason, text) { if (session !== s) return; stop(); showStart(reason === 'replaced' ? 'This game was opened in another tab' : text); },
    },
  });
  if (dict) s.setDictionary(dict);
  stayAwake();
  return s;
}

function stop() {
  screen?.destroy(); screen = null; session = null; key = '';
  clearSeat(); closeSheet(); wake?.release().catch(() => {}); wake = null;
}

/* ---------- start ---------- */
const LOGO = `<h1 class="logo" aria-label="Word War"><b class="p p0">W</b><b class="p p1">O</b><b class="p p2">R</b><b class="p p3">D</b><i></i><b class="p p4">W</b><b class="p p5">A</b><b class="p p7">R</b></h1>`;

function showStart(error = '') {
  const code = linkCode(), seat = findSeat();
  app.className = '';
  app.innerHTML = `<div class="page">${LOGO.replace('logo', 'logo big')}
<p class="soft" style="text-align:center">A word game for 2 to 8 people, each on their own phone.</p>
<p class="err" role="alert">${esc(error)}</p>
<label class="field">Your name<input id="name" maxlength="12" autocomplete="nickname" autocapitalize="words" spellcheck="false" enterkeyhint="done" placeholder="Name" value="${esc(store.get('name') || '')}"></label>
${code ? `<button class="btn go wide" id="join">Join game ${code}</button><div class="or">or</div><button class="btn wide" id="new">New game</button>`
    : `<button class="btn go wide" id="new">New game</button><div class="or">or join with a code</div><form class="codein"><input id="code" maxlength="4" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" enterkeyhint="go" placeholder="4-letter code" aria-label="Game code"><button class="btn" id="join">Join</button></form>`}
${seat && !code ? `<button class="btn wide" id="again">Go back to game ${esc(seat.code)}</button>` : ''}
<button class="link" id="how" style="align-self:center">How to play</button></div>`;
  const err = $('.err'), name = () => { const n = cleanName($('#name').value); if (!n) { err.textContent = 'Type your name first'; $('#name').focus(); } else store.set('name', n); return n; };
  $('#name').oninput = () => { err.textContent = ''; };
  $('#how').onclick = () => openSheet('How to play', HOW);
  $('#new').onclick = () => { const n = name(); if (n) { showCode(''); begin(newToken(), n).create(); render(); } };
  const join = (e) => {
    e?.preventDefault();
    const c = code || cleanCode($('#code').value);
    const n = name();
    if (!n) return;
    if (c.length !== 4) { err.textContent = 'The code is 4 letters'; $('#code').focus(); return; }
    begin(newToken(), n).join(c); render();
  };
  if (code) $('#join').onclick = join; else $('.codein').onsubmit = join;
  if ($('#again')) $('#again').onclick = () => rejoin(seat);
}

function rejoin(seat) { begin(seat.token, seat.name).resume(seat); render(); }

/* ---------- connection trouble ---------- */
function troubleText() {
  const t = session?.trouble();
  if (t?.blocked) return "This browser blocks the connection the game needs. Open the link in Safari or Chrome. On an iPhone in Lockdown Mode, turn it off for this site.";
  if (!t || t.ms < 7000) return '';
  if (!t.broker) return "Can't get online. Check your signal, or switch between wifi and mobile data.";
  if (t.nobody && !t.known) return `No game found with the code ${session.code}. Check the code, and ask the person who started it to open Word War on their phone.`;
  if (t.nobody) return "Can't find the others. Ask someone else to open the game on their phone.";
  return "Can't reach the game. Switch between wifi and mobile data, or turn off any VPN.";
}

function showConnecting() {
  app.className = '';
  app.innerHTML = `<div class="page"><div class="center"><div class="spin"></div><h2>${session.code ? (session.room ? 'Reconnecting' : `Joining ${session.code}`) : 'Starting a game'}</h2><p id="why" class="soft" role="status" style="max-width:300px"></p><p id="details" class="soft" style="font-size:13px;max-width:300px"></p></div></div><div class="foot"><button class="btn wide" id="cancel">Cancel</button></div>`;
  $('#cancel').onclick = () => { session.leave(); stop(); showStart(); };
}

/* ---------- lobby ---------- */
let qr;
async function invite(el, code) {
  const url = linkFor(code);
  el.innerHTML = `<div class="invite"><div class="qr" role="img" aria-label="QR code to join"></div><div><h3>Code</h3><div class="code">${code}</div><p class="soft" style="font-size:14px">Scan, or type the code at<br><span style="overflow-wrap:anywhere">${esc(url.replace(/^https?:\/\//, '').replace(/\/?\?.*/, ''))}</span></p></div></div><button class="btn wide" style="margin-top:12px" data-share>${ICON.share} Share link</button>`;
  $('[data-share]', el).onclick = () => share(url);
  try { qr ??= (await import('../vendor/qrcode.js')).toString; $('.qr', el).innerHTML = await qr(url, { type: 'svg', margin: 1 }); } catch { $('.qr', el)?.remove(); }
}

async function share(url) {
  if (navigator.share) {
    try { await navigator.share({ title: 'Word War', text: 'Join my Word War game', url }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch { openSheet('Share this link', `<p style="user-select:text;-webkit-user-select:text;overflow-wrap:anywhere;font-size:18px">${esc(url)}</p>`); }
}

const settings = (room) => `<div class="seg" role="group" aria-label="Game length">${MINUTES.map((m) => `<button data-min="${m}" aria-pressed="${room.minutes === m}">${m} min</button>`).join('')}</div>
<button class="switch" id="minword" role="switch" aria-checked="${room.minWord === 3}"><span>3-letter minimum</span><i></i></button>`;
function bindSettings() {
  app.querySelectorAll('[data-min]').forEach((b) => { b.onclick = () => session.act({ t: 'minutes', minutes: Number(b.dataset.min) }); });
  $('#minword').onclick = () => session.act({ t: 'minWord', min: session.room.minWord === 3 ? 2 : 3 });
}

function showLobby() {
  const { room, me, isHost } = session, host = room.player(room.hostId), n = room.online().length;
  const top = $('.page')?.scrollTop || 0, old = $('#invite');
  const names = room.players.map((p) => `<li class="${p.on ? '' : 'away'}">${badge(p.color)}<span>${esc(p.name)}${p.id === me ? ' (you)' : ''}${p.on ? (p === host ? '<small>Host</small>' : '') : '<small>Disconnected</small>'}</span></li>`).join('');
  app.className = '';
  app.innerHTML = `<div class="page">${isHost ? '<h1>Invite people</h1><section class="card" id="invite"></section>' : `<h1>You're in game ${room.code}</h1>`}
<h3>${n} of ${MAX_PLAYERS} players</h3><ul class="people">${names}</ul>
${isHost ? '' : `<p>${room.minutes}-minute game${room.minWord === 3 ? ', words of 3 or more letters' : ''}</p>`}</div>
<div class="foot">${isHost ? `${settings(room)}<button class="btn go wide" id="start" ${n < MIN_PLAYERS || !dict ? 'disabled' : ''}>${n < MIN_PLAYERS ? 'Waiting for one more person' : dict ? 'Start game' : 'Loading the word list'}</button>` : `<p style="text-align:center;font-weight:600;padding:10px">${host?.on ? `Waiting for ${esc(host.name)} to start` : 'Waiting for the host'}</p>`}
<div style="display:flex;justify-content:center"><button class="link" id="how">How to play</button><button class="link" id="leave">Leave</button></div></div>`;
  if (isHost) { if (old) $('#invite').replaceWith(old); else invite($('#invite'), room.code); bindSettings(); $('#start').onclick = () => session.act({ t: 'start' }); }
  $('#how').onclick = () => openSheet('How to play', HOW);
  $('#leave').onclick = confirmLeave;
  $('.page').scrollTop = top;
}

/* ---------- end ---------- */
function showDone() {
  const { room, me, isHost } = session, scores = room.game.scores(), host = room.player(room.hostId), n = room.online().length;
  const best = (f) => { const top = Math.max(...scores.map(f)); return { top, who: scores.filter((s) => f(s) === top).map((s) => esc(room.player(s.id)?.name || '')).join(', ') }; };
  const long = best((s) => s.longest.length), stole = best((s) => s.steals);
  const word = scores.find((s) => s.longest.length === long.top).longest;
  const winners = scores.filter((s) => s.score === scores[0].score), title = winners.length > 1 ? "It's a tie" : winners[0].id === me ? 'You won' : `${esc(room.player(winners[0].id)?.name)} won`;
  const top = $('.page')?.scrollTop || 0;
  app.className = '';
  app.innerHTML = `<div class="page"><h1>${title}</h1>${rankList(room, me)}
<div class="facts"><div class="card"><h3>Longest word</h3><b>${word || 'None'}</b>${word ? long.who : ''}</div><div class="card"><h3>Most stolen</h3><b>${stole.top ? count(stole.top, 'tile') : 'None'}</b>${stole.top ? stole.who : ''}</div></div>
${isHost ? `<h3>Next game</h3>${settings(room)}` : ''}</div>
<div class="foot">${isHost ? `<button class="btn go wide" id="again" ${n < MIN_PLAYERS ? 'disabled' : ''}>${n < MIN_PLAYERS ? 'Waiting for one more person' : 'Play again'}</button>` : `<button class="btn go wide" id="again" disabled>${host?.on ? `Waiting for ${esc(host.name)}` : 'Waiting for the host'}</button>`}
<div style="display:flex;justify-content:center">${isHost ? '<button class="link" id="lobby">Invite more people</button>' : ''}<button class="link" id="leave">Leave</button></div></div>`;
  if (isHost) { bindSettings(); $('#again').onclick = () => session.act({ t: 'start' }); $('#lobby').onclick = () => session.act({ t: 'lobby' }); }
  $('#leave').onclick = confirmLeave;
  $('.page').scrollTop = top;
}

/* ---------- menus ---------- */
function confirmLeave() {
  const el = openSheet('Leave the game?', `<p style="margin-bottom:14px">${session.isHost && session.room.online().length > 1 ? 'Another phone will take over running it.' : 'You can come back with the code.'}</p><button class="btn go wide" id="yes">Leave</button>`);
  $('#yes', el).onclick = () => { session.leave(); stop(); showCode(''); showStart(); };
}

function menu() {
  const el = openSheet('Menu', '<section class="card" id="inv"></section><div style="display:grid;gap:8px;margin-top:12px"><button class="btn wide" id="mhow">How to play</button><button class="btn wide" id="mleave">Leave game</button></div>');
  invite($('#inv', el), session.code);
  $('#mhow', el).onclick = () => openSheet('How to play', HOW);
  $('#mleave', el).onclick = confirmLeave;
}

/* ---------- which screen ---------- */
function render() {
  if (!session) return;
  const { room, ok } = session, had = key.split('|')[0];
  if (room && session.code && linkCode() !== session.code) showCode(session.code);
  // A short hiccup shouldn't blank the lobby. During a game the board always stays.
  const phase = !room || !session.me ? 'connecting' : room.phase === 'game' ? 'game' : !ok && !had ? 'connecting' : !ok && had !== 'connecting' ? 'keep' : ok ? room.phase : 'connecting';
  if (phase === 'keep') return;
  const news = session.resynced; session.resynced = false;
  let k = phase;
  if (phase === 'lobby' || phase === 'done') k += `|${JSON.stringify([room.players, room.minutes, room.minWord, room.hostId, session.isHost, !!dict])}`;
  if (phase === 'game') k += `|${room.game.size}|${room.game.order[0]}|${room.game.duration}`;
  if (phase === 'game' && screen && had === 'game' && k === key && !(room.events.at(-1)?.kind === 'start' && room.eventId > screen.lastEvent && !news)) {
    if (news) screen.skipEvents();
    screen.update();
    return;
  }
  if (k === key) return;
  screen?.destroy(); screen = null;
  if (phase !== had) { closeSheet(); if (phase === 'done' && had === 'game') sfx('end'); if (phase === 'lobby') app.innerHTML = ''; }
  key = k;
  if (phase === 'connecting') showConnecting();
  if (phase === 'lobby') showLobby();
  if (phase === 'done') showDone();
  if (phase === 'game') screen = new GameScreen(app, { session, muted: () => muted, toggleMute, menu, trouble: troubleText });
}

function toggleMute() { muted = !muted; store.set('muted', muted); setMuted(muted); }

setInterval(() => {
  if (!session) return;
  const why = $('#why'), t = troubleText();
  if (why) {
    if (why.textContent !== t) why.textContent = t;
    const d = t && session.code ? session.details() : '';
    if ($('#details').textContent !== d) $('#details').textContent = d;
  } else if (t && !screen && $('.foot')) toastTrouble(t);
}, 500);
let told = 0;
function toastTrouble(t) { if (Date.now() - told > 9000) { told = Date.now(); toast(t); } }

/* ---------- phone behaviour ---------- */
// Keep the screen on. The browser drops this whenever the page is hidden.
let wake = null;
async function stayAwake() {
  if (!session || document.hidden || (wake && !wake.released)) return;
  try { wake = await navigator.wakeLock?.request('screen'); } catch { /* not supported, or battery saver is on */ }
}
document.addEventListener('visibilitychange', stayAwake);
document.addEventListener('pointerup', () => { unlock(); stayAwake(); });

// The page must never zoom or scroll. iPhones zoom through gesture events
// whatever the CSS says, and through double taps and two-finger touches.
for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1 || !e.target.closest('.page, #sheet > div')) e.preventDefault(); }, { passive: false });
document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });
document.addEventListener('contextmenu', (e) => { if (!e.target.closest('input')) e.preventDefault(); });
document.addEventListener('focusout', () => setTimeout(() => scrollTo(0, 0), 50)); // the iPhone keyboard shifts the page
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });

/* ---------- go ---------- */
const seat = findSeat();
if (seat && (linkCode() === seat.code || (seat.own && !linkCode()))) rejoin(seat); else showStart();
Object.assign(globalThis, { wordWar: { get session() { return session; }, ready } }); // for tests and debugging

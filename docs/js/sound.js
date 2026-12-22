// Short sound effects, made on the spot so there's nothing to download.
let ctx, out, muted = false;
const N = (n) => 440 * 2 ** ((n - 69) / 12);

export function unlock() {
  try {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      out = ctx.createGain(); out.gain.value = 0.35; out.connect(ctx.destination);
    }
    if (ctx.state !== 'running') ctx.resume();
  } catch { /* no sound on this phone */ }
}
export const setMuted = (m) => { muted = m; };

function tone(f, at, len, { type = 'triangle', vol = 0.3, to } = {}) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(f, at);
  if (to) o.frequency.exponentialRampToValueAtTime(to, at + len);
  g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(vol, at + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, at + len);
  o.connect(g).connect(out); o.start(at); o.stop(at + len + 0.02);
}
function noise(at, len, freq, to, vol) {
  const b = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * len), ctx.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = b; f.type = 'bandpass'; f.frequency.setValueAtTime(freq, at); f.frequency.exponentialRampToValueAtTime(to, at + len);
  g.gain.value = vol; s.connect(f).connect(g).connect(out); s.start(at);
}
const FX = {
  place: (t) => tone(420, t, 0.07, { to: 620, type: 'sine' }),
  back: (t) => tone(420, t, 0.07, { to: 280, type: 'sine' }),
  score: (t) => [72, 76, 79].forEach((n, i) => tone(N(n), t + i * 0.06, 0.25)),
  no: (t) => tone(180, t, 0.18, { to: 130, type: 'square', vol: 0.1 }),
  stolen: (t) => [67, 62].forEach((n, i) => tone(N(n), t + i * 0.1, 0.18, { type: 'square', vol: 0.09 })),
  bomb: (t) => { noise(t, 0.5, 300, 60, 1.2); tone(120, t, 0.4, { to: 40, type: 'sine', vol: 0.6 }); },
  freeze: (t) => [96, 93, 98, 91].forEach((n, i) => tone(N(n), t + i * 0.06, 0.35, { type: 'sine', vol: 0.15 })),
  clear: (t) => noise(t, 0.7, 300, 2500, 0.5),
  tick: (t) => tone(880, t, 0.06, { type: 'sine', vol: 0.25 }),
  minute: (t) => [0, 0.18].forEach((d) => tone(988, t + d, 0.14, { type: 'sine', vol: 0.3 })),
  go: (t) => tone(1320, t, 0.3, { type: 'sine', vol: 0.3 }),
  end: (t) => [79, 76, 72].forEach((n, i) => tone(N(n), t + i * 0.14, 0.35)),
};
export function sfx(name) { if (ctx?.state === 'running' && !muted) FX[name]?.(ctx.currentTime + 0.01); }

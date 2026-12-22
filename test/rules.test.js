import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Dictionary } from '../docs/js/dictionary.js';
import { Game, boardSize, FREEZE } from '../docs/js/rules.js';
import { VALUES, STARTERS } from '../docs/js/letters.js';

const file = readFileSync(new URL('../docs/words.txt', import.meta.url));
const dict = new Dictionary(new Uint8Array(file));
const NOW = 1_000_000;

// An otherwise empty 17x17 board with CAT across at (5,5), and the clock running.
function setup(ids = ['a', 'b']) {
  const g = new Game(ids, { now: 0, minutes: 5, dict });
  g.startsAt = 0; g.deadline = NOW * 10;
  g.board.fill(null); g.power.clear();
  g.putNeutral('CAT', 5, 5);
  return g;
}
const rack = (g, id, s) => { g.stats.get(id).rack = [...s].map((l, i) => ({ id: i + 1, l })); };
const score = (g, id) => g.scores().find((s) => s.id === id).score;
const own = (g, x, y, l, o) => { g.board[y * g.size + x] = { l, o }; };
// Plays S on the end of CAT: 6 points before any bonus.
const cats = (g, id = 'a') => { rack(g, id, 'SEEEAAT'); return g.play(id, [{ id: 1, x: 8, y: 5 }], NOW); };

test('word list: finds every word and nothing else', () => {
  const words = file.toString().trim().split('\n'), set = new Set(words);
  for (const w of words) if (!dict.has(w)) assert.fail(w);
  for (const w of ['', 'a', 'zzzz', 'catx', 'aaa', 'ca', 'moons ', '\n']) assert.equal(dict.has(w), set.has(w), JSON.stringify(w));
  assert.ok(dict.has('MOON'));
  for (const w of STARTERS) assert.ok(dict.has(w), w);
});

test('board size follows the number of players, with neutral words on it', () => {
  assert.deepEqual([2, 3, 4, 5, 6, 8].map(boardSize), [17, 17, 19, 19, 21, 21]);
  for (const n of [2, 4, 8]) for (let k = 0; k < 30; k++) {
    const g = new Game([...Array(n).keys()].map(String), { dict });
    const rows = g.board.map((c) => c?.l || ' ').join('').match(new RegExp(`.{${g.size}}`, 'g'));
    const words = rows.join(' ').split(/\s+/).filter(Boolean);
    assert.equal(words.length, n >= 6 ? 4 : 3);
    assert.equal(new Set(words).size, words.length);
    words.forEach((w) => assert.ok(STARTERS.includes(w), w));
    assert.ok(g.board.every((c) => !c || c.o === null));
  }
});

test('letters stay playable: 2 to 4 vowels, at most 2 of a letter, no Q', () => {
  const g = setup(), s = g.stats.get('a');
  for (let i = 0; i < 2000; i++) {
    s.rack = []; g.refill(s);
    const l = s.rack.map((t) => t.l), v = l.filter((x) => 'AEIOU'.includes(x)).length;
    assert.ok(l.length === 7 && v >= 2 && v <= 4 && !l.includes('Q'), l.join(''));
    assert.ok(l.every((x) => l.filter((y) => y === x).length <= 2), l.join(''));
  }
});

test('scoring: a word turns your colour, and refills your letters', () => {
  const g = setup(), r = cats(g);
  assert.equal(r.gain, 6); assert.equal(score(g, 'a'), 6);
  assert.equal(g.stats.get('a').rack.length, 7);
  assert.equal(g.stats.get('a').steals, 0); // neutral tiles aren't stolen from anyone
});

test('scoring: 3 points for each letter past 4, 20 for using all 7', () => {
  const g = setup();
  g.board.fill(null); g.putNeutral('GARDEN', 3, 5); rack(g, 'a', 'SEEEAAT');
  assert.equal(g.evaluate('a', [{ id: 1, x: 9, y: 5 }]).gain, 9 + 3 * 3); // GARDENS
  g.board.fill(null); g.putNeutral('S', 5, 10); rack(g, 'a', 'TRAINER');
  const all = g.evaluate('a', [...'TRAINER'].map((_, i) => ({ id: i + 1, x: 5, y: 3 + i })));
  assert.ok(all.ok, all.reason); assert.equal(all.longest, 'TRAINERS'); assert.equal(all.gain, 8 + 4 * 3 + 20);
});

test('stealing: tiles you build on change hands and so do their points', () => {
  const g = setup(); cats(g);
  rack(g, 'b', 'SOXXXXX');
  const r = g.play('b', [{ id: 2, x: 8, y: 6 }], NOW); // SO, down from the S
  assert.equal(g.at(8, 5).o, 'b'); assert.equal(g.at(7, 5).o, 'a');
  assert.equal(score(g, 'a'), 5); assert.equal(score(g, 'b'), 2);
  assert.equal(g.stats.get('b').steals, 1);
  assert.deepEqual(r.events[0].victims, { a: 1 });
});

test('tiles you already own are not paid for twice', () => {
  const g = setup(); cats(g);
  rack(g, 'a', 'OXXXXXX');
  assert.equal(g.play('a', [{ id: 1, x: 8, y: 6 }], NOW).gain, 1);
  assert.equal(score(g, 'a'), 7);
});

test('invalid moves are refused and change nothing', () => {
  const g = setup(); rack(g, 'a', 'SXTOAEI');
  const before = JSON.stringify(g.snapshot(NOW));
  const no = (cells, re) => { const r = g.play('a', cells, NOW); assert.equal(r.ok, false); assert.match(r.reason, re); };
  no([], /Place/); no(undefined, /Place/); no('abc', /Place/); no(Array(8).fill({ id: 1, x: 1, y: 1 }), /Place/);
  no([{ id: 1, x: 5, y: 5 }], /taken/);
  no([{ id: 2, x: 8, y: 5 }], /CATX/);
  no([{ id: 3, x: 0, y: 0 }, { id: 4, x: 1, y: 0 }], /Join onto/);
  no([{ id: 1, x: 8, y: 5 }, { id: 4, x: 10, y: 5 }], /gaps/);
  no([{ id: 1, x: 8, y: 5 }, { id: 4, x: 9, y: 6 }], /one line/);
  no([{ id: 1, x: 6, y: 4 }], /SA isn't/); // the word it makes sideways counts too
  no([{ id: 99, x: 8, y: 5 }], /don't have/); no([null], /don't have/);
  no([{ id: 1, x: 8, y: 5 }, { id: 1, x: 9, y: 5 }], /don't have/);
  no([{ id: 1, x: 8, y: 5 }, { id: 3, x: 8, y: 5 }], /taken/);
  no([{ id: 1, x: 8.5, y: 5 }], /Off/); no([{ id: 1, x: 17, y: 5 }], /Off/); no([{ id: 1, x: '8', y: 5 }], /Off/);
  assert.equal(JSON.stringify(g.snapshot(NOW)), before);
  assert.equal(g.play('nobody', [{ id: 1, x: 8, y: 5 }], NOW).ok, false);
});

test('nothing counts before the start or after the end', () => {
  const g = setup(); rack(g, 'a', 'SEEEAAT');
  const cells = [{ id: 1, x: 8, y: 5 }];
  g.startsAt = NOW + 1; assert.match(g.play('a', cells, NOW).reason, /Not started/);
  g.startsAt = 0; g.deadline = NOW; assert.match(g.play('a', cells, NOW).reason, /Time/);
  assert.equal(g.tick(NOW - 1), false); assert.equal(g.tick(NOW), true); assert.ok(g.done);
});

function withPower(kind, before) {
  const g = setup();
  own(g, 0, 16, 'Z', 'b'); // b has 10 points, far away
  g.power.set(5 * g.size + 8, kind);
  before?.(g);
  rack(g, 'a', 'SEEEAAT');
  const preview = g.evaluate('a', [{ id: 1, x: 8, y: 5 }]);
  g.scatterPower = () => {};
  const r = g.play('a', [{ id: 1, x: 8, y: 5 }], NOW);
  assert.ok(r.ok); assert.equal(preview.gain, r.gain); assert.equal(score(g, 'a'), r.gain);
  return { g, r };
}

test('x2 doubles the tile points', () => assert.equal(withPower('double').r.gain, 12));

test('two x2 squares in one word multiply', () => {
  const g = setup(); g.power.set(5 * g.size + 8, 'double'); g.power.set(5 * g.size + 4, 'double');
  rack(g, 'a', 'SSXXXXX');
  assert.equal(g.evaluate('a', [{ id: 1, x: 8, y: 5 }, { id: 2, x: 4, y: 5 }]).gain, 31); // SCATS: 7 tile points x 4, plus 3 for a 5-letter word
});

test('bomb takes every tile within 2 squares, but not shielded ones', () => {
  const { g, r } = withPower('bomb', (h) => {
    own(h, 10, 7, 'Z', 'b'); own(h, 11, 7, 'J', 'b'); own(h, 9, 3, 'K', 'b');
    h.board[3 * h.size + 9].lock = true; own(h, 6, 3, 'D', null);
  });
  assert.equal(g.at(10, 7).o, 'a'); // corner of the 5x5
  assert.equal(g.at(11, 7).o, 'b'); // 3 away
  assert.equal(g.at(9, 3).o, 'b'); // shielded
  assert.equal(g.at(6, 3).o, 'a'); // neutral ones too
  assert.equal(r.gain, 6 + 10 + 2); assert.equal(r.events[0].stole, 1);
});

test('shield: tiles can be built on but never stolen', () => {
  const { g } = withPower('shield');
  assert.equal(g.board.filter((c) => c?.lock).length, 4);
  rack(g, 'b', 'OXXXXXX');
  assert.equal(g.play('b', [{ id: 1, x: 8, y: 6 }], NOW).gain, 1);
  assert.equal(g.at(8, 6).o, 'b'); assert.equal(g.at(8, 5).o, 'a');
});

test('snowflake freezes the top rival for 7 seconds', () => {
  const g = setup(['a', 'b', 'c']);
  own(g, 0, 16, 'Z', 'c'); own(g, 1, 14, 'K', 'b');
  g.power.set(5 * g.size + 8, 'freeze');
  assert.equal(cats(g).events[0].frozen, 'c');
  rack(g, 'c', 'OXXXXXX');
  const cells = [{ id: 1, x: 8, y: 6 }];
  assert.match(g.play('c', cells, NOW + FREEZE - 1).reason, /frozen/);
  assert.match(g.swap('c', NOW + 10).reason, /frozen/);
  assert.ok(g.play('c', cells, NOW + FREEZE).ok);
});

test('pickpocket takes up to 10 points from the top rival', () => {
  const rich = withPower('thief', (g) => own(g, 1, 16, 'Z', 'b'));
  assert.equal(score(rich.g, 'a'), 16); assert.equal(score(rich.g, 'b'), 10);
  const poor = withPower('thief', (g) => own(g, 0, 16, 'K', 'b'));
  assert.equal(score(poor.g, 'a'), 11); assert.equal(score(poor.g, 'b'), 0);
  const broke = withPower('thief', (g) => { g.board[16 * g.size] = null; });
  assert.equal(score(broke.g, 'a'), 6); assert.equal(broke.r.events[0].picked, null);
});

test('a used power square turns up somewhere else', () => {
  const g = setup(); g.power.set(5 * g.size + 8, 'double');
  cats(g);
  assert.equal(g.power.size, 1); assert.ok(!g.power.has(5 * g.size + 8));
});

test('crowded board: the busiest 5 rows go and scores stay the same', () => {
  const g = setup();
  for (let y = 9; y < 14; y++) for (let x = 0; x < 17; x++) own(g, x, y, 'E', x % 2 ? 'a' : 'b');
  assert.equal(g.maybeClear(), null); // 88 tiles, under 36%
  for (let x = 0; x < 17; x++) own(g, x, 0, 'Z', 'b');
  const before = [score(g, 'a'), score(g, 'b')];
  assert.deepEqual(g.maybeClear(), { kind: 'clear', top: 9, rows: 5 });
  assert.deepEqual([score(g, 'a'), score(g, 'b')], before);
  const left = g.board.slice(9 * 17, 14 * 17).filter(Boolean);
  assert.ok(STARTERS.includes(left.map((c) => c.l).join('')) && left.every((c) => !c.o));
  assert.equal(g.at(0, 0).o, 'b');
});

test('swapping changes all 7 letters, once a game, even after a copy', () => {
  const g = setup(), ids = () => g.stats.get('a').rack.map((t) => t.id), before = ids();
  assert.ok(g.swap('a', NOW).ok);
  assert.ok(ids().length === 7 && ids().every((id) => !before.includes(id)));
  assert.match(g.swap('a', NOW + 60000).reason, /once a game/);
  const h = Game.restore(JSON.parse(JSON.stringify(g.snapshot(NOW))), NOW, dict);
  assert.equal(h.swap('a', NOW + 60000).ok, false);
  assert.ok(h.swap('b', NOW).ok);
});

test('a copy carries on exactly where the original was, on a phone with another clock', () => {
  const g = setup(); g.power.set(5 * g.size + 8, 'shield'); cats(g); g.stats.get('b').frozenUntil = NOW + 3000;
  const wire = JSON.parse(JSON.stringify(g.snapshot(NOW)));
  const h = Game.restore(wire, 55, dict);
  assert.deepEqual(h.snapshot(55), wire);
  assert.deepEqual(h.scores(), g.scores());
  assert.equal(h.stats.get('b').frozenUntil, 3055);
});

test('lost time is given back, but nothing that was over starts again', () => {
  const g = setup(); g.startsAt = NOW - 5000; g.deadline = NOW + 9000;
  g.stats.get('a').frozenUntil = NOW - 4500; g.stats.get('b').frozenUntil = NOW - 1000;
  g.shift(4000, NOW); // the gap began at NOW - 4000
  assert.equal(g.startsAt, NOW - 5000); assert.equal(g.deadline, NOW + 13000);
  assert.equal(g.blocked('a', NOW), ''); assert.match(g.blocked('b', NOW), /frozen/);
});

test('bots playing random legal moves never break the scores', () => {
  // Every point on the scoreboard comes from a tile, a bonus or a clear.
  const g = new Game(['a', 'b', 'c', 'd'], { now: 0, dict }); g.startsAt = 0; g.deadline = Infinity;
  let played = 0, cleared = 0;
  for (let turn = 0; turn < 6000 && cleared < 2; turn++) {
    const id = g.order[turn % 4], s = g.stats.get(id);
    s.frozenUntil = 0;
    const n = g.size, x = Math.floor(Math.random() * n), y = Math.floor(Math.random() * n), down = turn % 8 > 3;
    const tiles = [...s.rack].sort(() => Math.random() - 0.5).slice(0, 1 + turn % 3), cells = [];
    for (let i = 0, k = 0; k < tiles.length && i < n; i++) {
      const cx = down ? x : x + i, cy = down ? y + i : y;
      if (cx >= n || cy >= n) break;
      if (!g.at(cx, cy)) cells.push({ id: tiles[k++].id, x: cx, y: cy });
    }
    const was = score(g, id), r = g.play(id, cells, turn);
    if (r.ok) {
      played++; assert.equal(score(g, id), was + r.gain);
      if (r.events[1]) cleared++;
    }
    assert.ok(g.scores().every((p) => p.score >= 0));
  }
  assert.ok(played > 50, `${played} moves`);
  assert.ok(Object.keys(VALUES).length === 26);
});

test('3-letter minimum: refuses 2-letter words, sideways ones too, and survives a copy', () => {
  const g = Game.restore(setup().snapshot(NOW), NOW, dict); g.minWord = 3;
  const h = Game.restore(JSON.parse(JSON.stringify(g.snapshot(NOW))), NOW, dict);
  rack(h, 'a', 'STHEAAO');
  assert.match(h.evaluate('a', [{ id: 2, x: 6, y: 6 }]).reason, /AT is too short/);
  // CATS is fine, but not with SO hanging off it.
  assert.ok(h.evaluate('a', [{ id: 1, x: 8, y: 5 }]).ok);
  own(h, 8, 6, 'O', null);
  assert.match(h.evaluate('a', [{ id: 1, x: 8, y: 5 }]).reason, /SO is too short/);
  h.minWord = 2; assert.ok(h.evaluate('a', [{ id: 1, x: 8, y: 5 }]).ok);
});

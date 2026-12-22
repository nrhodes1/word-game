import test from 'node:test';
import assert from 'node:assert/strict';
import { Room, keyFor, cleanName } from '../docs/js/room.js';

const dict = { has: () => true };
const token = (n) => `secret-token-${n}`;
function party(n) {
  const r = new Room('BCDF'); r.dict = dict;
  for (let i = 0; i < n; i++) r.join({ token: token(i), name: `P${i}` });
  r.hostId = r.players[0].id;
  return r;
}

test('up to 8 players, each with their own colour', () => {
  const r = party(8);
  assert.equal(new Set(r.players.map((p) => p.color)).size, 8);
  assert.match(r.join({ token: token(9), name: 'Late' }).error, /full/);
  r.drop(r.players[3].id);
  assert.ok(r.join({ token: token(9), name: 'Late' }).player); // an empty lobby seat is given away
  assert.equal(r.players.length, 8);
});

test('names: needed, cleaned and not shared', () => {
  const r = party(2);
  assert.match(r.join({ token: token(5), name: '  ' }).error, /name/);
  assert.match(r.join({ token: token(5), name: 'p1' }).error, /already/);
  assert.match(r.join({ token: 5, name: 'x' }).error, /Reload/);
  assert.equal(cleanName('  A\n\tvery   long name here '), 'A very long');
});

test('needs 2 people, and only the host can start or change the length', () => {
  const one = party(1); one.act('p1', { t: 'start' }, 0); assert.equal(one.phase, 'lobby');
  const r = party(2);
  r.act('p2', { t: 'start' }, 0); r.act('p2', { t: 'minutes', minutes: 8 }, 0);
  assert.equal(r.phase, 'lobby'); assert.equal(r.minutes, 5);
  r.act('p1', { t: 'minutes', minutes: 99 }, 0); assert.equal(r.minutes, 5);
  r.act('p1', { t: 'minutes', minutes: 3 }, 0); r.act('p1', { t: 'start' }, 0);
  assert.equal(r.phase, 'game'); assert.equal(r.game.duration, 180000);
});

test('dropping out and coming back keeps score and letters', () => {
  const r = party(3); r.act('p1', { t: 'start' }, 0);
  r.game.stats.get('p2').bonus = 42;
  const rack = JSON.stringify(r.game.stats.get('p2').rack);
  r.drop('p2'); assert.equal(r.online().length, 2);
  assert.equal(r.join({ token: token(1), name: '' }).player.id, 'p2');
  assert.equal(r.game.stats.get('p2').bonus, 42); assert.equal(JSON.stringify(r.game.stats.get('p2').rack), rack);
  r.drop('p2'); // same name from another browser takes the empty seat
  assert.equal(r.join({ token: token(77), name: 'P1' }).player.id, 'p2');
});

test('someone new can join a game that has started', () => {
  const r = party(2); r.act('p1', { t: 'start' }, 0);
  const { player } = r.join({ token: token(8), name: 'New' });
  assert.equal(r.game.stats.get(player.id).rack.length, 7);
});

test('a copied room carries on, and does not contain anyone\'s secret', () => {
  const r = party(3); r.act('p1', { t: 'start' }, 0);
  const text = JSON.stringify(r.snapshot(10));
  assert.ok(!text.includes('secret-token'));
  const c = Room.restore(JSON.parse(text), 99, dict);
  assert.deepEqual(c.snapshot(99), JSON.parse(text));
  assert.equal(c.join({ token: token(2) }).player.id, 'p3');
  assert.notEqual(keyFor(token(1)), keyFor(token(2)));
});

test('junk from another phone is ignored', () => {
  const r = party(2); r.act('p1', { t: 'start' }, 0);
  for (const m of [null, 5, 'x', [], {}, { t: 'play' }, { t: 'play', cells: { length: 3 } }, { t: 'constructor' }]) r.act('p2', m, 9000);
  assert.deepEqual(r.game.scores().map((s) => s.score), [0, 0]);
});

test('play again keeps everyone together', () => {
  const r = party(3); r.act('p1', { t: 'start' }, 0); r.drop('p3');
  r.tick(1e9); assert.equal(r.phase, 'done');
  r.act('p1', { t: 'start' }, 1e9);
  assert.equal(r.phase, 'game'); assert.deepEqual(r.players.map((p) => p.id), ['p1', 'p2']);
});

test('only the host can set the shortest word, and it stays set for the next game', () => {
  const r = party(2);
  r.act('p2', { t: 'minWord', min: 3 }, 0); assert.equal(r.minWord, 2);
  r.act('p1', { t: 'minWord', min: 9 }, 0); assert.equal(r.minWord, 2);
  r.act('p1', { t: 'minWord', min: 3 }, 0); r.act('p1', { t: 'start' }, 0);
  assert.equal(r.game.minWord, 3);
  r.act('p1', { t: 'minWord', min: 2 }, 0); assert.equal(r.minWord, 3); // not mid-game
  r.tick(1e9); r.act('p1', { t: 'start' }, 1e9); assert.equal(r.game.minWord, 3);
});

// Phones that reload, sleep, vanish and come back. The host included.
import assert from 'node:assert/strict';
import * as L from './lib.js';

const NAMES = ['Alex', 'Sam', 'Priya'];
async function game(n = 3) {
  const all = await Promise.all(NAMES.slice(0, n).map((x) => L.phone(x)));
  const code = await L.create(all[0]);
  for (const p of all.slice(1)) await L.joinLink(p, code);
  await L.until('all in', async () => (await L.state(all[0])).players.length === n);
  await all[0].page.tap('#start');
  await Promise.all(all.map((p) => p.page.waitForSelector('.rack button')));
  await L.sleep(3300);
  for (const p of all) { const m = await L.findMove(p, { ms: 200, plain: true }); await L.send(p, m); await L.sleep(120); }
  return { all, code };
}
const hosts = async (ps) => (await Promise.all(ps.map(L.state))).filter((s) => s.role === 'host' && s.ok).length;
const settled = (ps, ms = 30000) => L.until('one host, all together', async () => {
  const s = await Promise.all(ps.map(L.state));
  return s.every((x) => x.ok && x.hostId === s[0].hostId && x.term === s[0].term && x.letters === s[0].letters) && s.filter((x) => x.role === 'host').length === 1 && s;
}, ms);
const playable = async (ps) => {
  for (const p of ps) {
    let r;
    await L.until(`${p.name} can play`, async () => { const m = await L.findMove(p, { ms: 300, plain: true }); r = m ? await L.send(p, m) : { reason: 'no move found' }; return r.ok; }, 5000).catch(async (e) => {
      for (const q of ps) console.log(q.name, r?.reason, JSON.stringify(await q.page.evaluate(() => globalThis.wordWar.session.log), null, 1));
      throw e;
    });
  }
};
// Stops a page dead, like a locked phone. Its connections stay open but say nothing.
const freeze = async (p) => { p.cdp ??= await p.ctx.newCDPSession(p.page); await p.cdp.send('Debugger.enable'); await p.cdp.send('Debugger.pause'); p.page.evaluate('1').catch(() => {}); };
const thaw = (p) => p.cdp.send('Debugger.disable');

export const parts = {
  async guest(step) {
    const { all: [a, b, c] } = await game();
    await step('guest reloads and gets score and letters back', async () => {
      const was = await L.state(b), t = Date.now();
      await b.page.reload(); await b.page.waitForSelector('.rack button');
      await settled([a, b, c]);
      const now = await L.state(b);
      assert.equal(now.rack, was.rack); assert.deepEqual(now.scores, was.scores); assert.equal(now.me, was.me); assert.equal(now.role, 'guest');
      await L.until('route noted', () => b.page.evaluate(() => globalThis.wordWar.session.log.some((x) => /route (direct|relay)/.test(x))), 3000);
      console.log(`      back in ${Date.now() - t} ms`);
      await playable([b]);
    });
    await step('guest closes the tab and opens the link again', async () => {
      const was = await L.state(b), url = b.page.url();
      await b.page.close(); b.page = await b.ctx.newPage(); b.cdp = null;
      await L.until('others see it', async () => !(await L.state(a)).players.find((p) => p.name === 'Sam').on);
      assert.ok((await c.page.locator('.chip.away').count()) === 1);
      await b.page.goto(url); await b.page.waitForSelector('.rack button', { timeout: 15000 });
      const now = await L.until('back', async () => { const s = await L.state(b); return s.ok && s; });
      assert.equal(now.rack, was.rack); assert.equal(now.me, was.me);
    });
    await step('guest phone sleeps for 9 seconds and catches up', async () => {
      await freeze(c); await L.sleep(3000); await playable([a, b]); await L.sleep(5500);
      assert.equal(await hosts([a, b]), 1);
      await thaw(c); await settled([a, b, c]); await playable([c]);
      assert.equal((await L.state(a)).role, 'host');
    });
  },

  async hostCloses(step) {
    const { all: [a, b, c], code } = await game();
    await step('host closes its tab: another phone takes over with nothing lost', async () => {
      const was = await L.state(b), cw = await L.state(c), t = Date.now();
      await a.page.close();
      const s = await settled([b, c]);
      console.log(`      took over in ${Date.now() - t} ms`);
      assert.deepEqual(s[0].scores, was.scores); assert.equal(s[0].letters, was.letters);
      assert.equal(s[0].rack, was.rack); assert.equal(s[1].rack, cw.rack);
      assert.ok(Math.abs(was.left - s[0].left) < 6000, `clock ${was.left} to ${s[0].left}`);
      await playable([b, c]);
    });
    await step('the old host comes back as a normal player with its own seat', async () => {
      a.page = await a.ctx.newPage(); await a.page.goto(`${L.URL_}?c=${code}`);
      const s = await settled([a, b, c]);
      assert.equal(s[0].role, 'guest'); assert.equal(s[0].players.length, 3); assert.ok(s[0].players.every((p) => p.on));
      await playable([a, b, c]);
    });
    await step('someone new can still join with the same code, and Play again works', async () => {
      const d = await L.phone('Kim'); await d.page.goto(L.URL_); await d.page.fill('#name', 'Kim'); await d.page.fill('#code', code); await d.page.tap('#join');
      await d.page.waitForSelector('.rack button', { timeout: 20000 });
      const all = [a, b, c, d]; await settled(all);
      const host = (await L.state(b)).role === 'host' ? b : c;
      await host.page.evaluate(() => { const s = globalThis.wordWar.session; s.room.game.deadline = Date.now() + 500; s.room.dirty = true; });
      await Promise.all(all.map((p) => p.page.waitForSelector('.facts')));
      await host.page.tap('#again'); await L.sleep(4000);
      assert.equal(Object.keys((await settled(all))[0].scores).length, 4); await playable(all);
    });
  },

  async hostSleeps(step) {
    const { all: [a, b, c] } = await game();
    await step('host phone locks: another takes over, and it wakes up as a normal player', async () => {
      const t = Date.now();
      await freeze(a);
      const s = await settled([b, c]); console.log(`      took over in ${Date.now() - t} ms`);
      await playable([b, c]); await L.sleep(2000);
      const board = (await L.state(b)).letters;
      await thaw(a);
      let most = 0; const end = Date.now() + 5000;
      while (Date.now() < end) { most = Math.max(most, await hosts([a, b, c])); await L.sleep(40); }
      const after = await settled([a, b, c]);
      assert.equal(after[0].role, 'guest'); assert.equal(after[0].hostId, s[0].hostId); assert.equal(after[0].letters, board);
      assert.equal(most, 1, `${most} hosts at once`);
      await playable([a, b, c]);
    });
    await step('two hosts lost in a row', async () => {
      const first = (await L.state(b)).role === 'host' ? b : c, rest = [a, b, c].filter((p) => p !== first);
      await first.page.close(); const s = await settled(rest);
      const second = s[0].role === 'host' ? rest[0] : rest[1], last = rest.find((p) => p !== second);
      await second.page.close(); await settled([last]); await playable([last]);
    });
  },

  async hostReloads(step) {
    const { all: [a, b] } = await game(2);
    await step('two players: host reloads, one host remains and nothing is lost', async () => {
      const was = await L.state(a);
      await a.page.reload(); const s = await settled([a, b]);
      assert.deepEqual(s[0].scores, was.scores); assert.equal(s[0].rack, was.rack); await playable([a, b]);
    });
    await step('two players: a short nap by the host is settled without losing anyone', async () => {
      const host = (await L.state(a)).role === 'host' ? a : b;
      await freeze(host); await L.sleep(4600); await thaw(host);
      await L.sleep(3000); await settled([a, b]); await playable([a, b]);
    });
    await step('a phone that wrongly took over gives way to one with players', async () => {
      const c = await L.phone('Priya'); await c.page.goto(`${L.URL_}?c=${new URL(a.page.url()).searchParams.get('c')}`);
      await c.page.fill('#name', 'Priya'); await c.page.tap('#join'); await c.page.waitForSelector('.rack button', { timeout: 20000 });
      const host = (await L.state(a)).role === 'host' ? a : b;
      // Cut one guest off and stop it seeing the host, so it claims the next term.
      await c.page.evaluate(() => { const s = globalThis.wordWar.session, look = s.lookAround; s.lookAround = () => {}; s.lost(0); setTimeout(() => { s.lookAround = look; }, 9000); });
      await L.until('wrong takeover', async () => (await L.state(c)).role === 'host', 15000);
      const s = await settled([a, b, c]);
      assert.equal(s.find((x) => x.role === 'host').me, (await L.state(host)).me);
      await playable([a, b, c]);
    });
  },

  async lobby(step) {
    const a = await L.phone('Alex'), b = await L.phone('Sam');
    const code = await L.create(a);
    await step('host switches apps to share the link: a friend can join when it returns', async () => {
      await freeze(a); const joining = L.joinLink(b, code); joining.catch(() => {}); await L.sleep(8500);
      assert.match(await b.page.innerText('#app'), /Can't reach|No game found/);
      await thaw(a); await joining; await settled([a, b]);
    });
    await step('host leaves the lobby: the other phone gets the host controls', async () => {
      await a.page.tap('#leave'); await a.page.tap('#yes');
      await b.page.waitForSelector('#start', { timeout: 15000 });
      const s = await L.state(b); assert.equal(s.players.length, 1); assert.equal(s.role, 'host');
      await L.joinCode(a, code); await settled([a, b]);
      await b.page.tap('#start'); await a.page.waitForSelector('.rack button');
    });
  },
};

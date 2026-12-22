// Joining by link and code, playing by touch, a full game, and Play again.
import assert from 'node:assert/strict';
import * as L from './lib.js';

export async function run(step) {
  const a = await L.phone('Alex'), b = await L.phone('Sam', { w: 320, h: 568 }), c = await L.phone('Priya', { dark: true });
  const all = [a, b, c], states = () => Promise.all(all.map(L.state));
  const agree = () => L.until('phones agree', async () => { const s = await states(); return s.every((x) => x.letters === s[0].letters && JSON.stringify(x.scores) === JSON.stringify(s[0].scores)) && s; });

  await step('a wrong code says so and keeps trying', async () => {
    await c.page.goto(L.URL_); await c.page.fill('#name', 'Priya'); await c.page.fill('#code', 'BBBB'); await c.page.tap('#join');
    await c.page.waitForFunction(() => /No game found with the code BBBB/.test(document.body.innerText), null, { timeout: 15000 });
  });
  const code = await L.create(a);
  await step('join by link and by code', async () => {
    assert.ok(await a.page.isDisabled('#start'));
    await Promise.all([L.joinLink(b, code), L.joinCode(c, code)]);
    await L.until('three people', async () => (await L.state(a)).players.length === 3);
    assert.equal(new Set((await L.state(a)).players.map((p) => p.color)).size, 3);
    assert.equal(await a.page.locator('.qr svg').count(), 1);
    assert.equal(await b.page.locator('#start').count(), 0);
  });
  await step('the host can set a 3-letter minimum and everyone sees it', async () => {
    await a.page.tap('#minword');
    await b.page.waitForFunction(() => /words of 3 or more letters/.test(document.body.innerText));
    assert.equal(await a.page.getAttribute('#minword', 'aria-checked'), 'true');
    assert.equal(await b.page.locator('#minword').count(), 0);
  });
  await step('a taken name is refused', async () => {
    const d = await L.phone('sam');
    await d.page.goto(`${L.URL_}?c=${code}`); await d.page.fill('#name', 'sam'); await d.page.tap('#join');
    await d.page.waitForFunction(() => /already using that name/.test(document.body.innerText), null, { timeout: 15000 });
    await d.ctx.close();
  });
  await step('everyone plays by touch and sees the same board and scores', async () => {
    await a.page.tap('[data-min="3"]'); await a.page.tap('#start');
    await Promise.all(all.map((p) => p.page.waitForSelector('.rack button')));
    await L.sleep(3500);
    for (let k = 0; k < 3; k++) for (const p of all) {
      const before = (await L.state(p)).scores[p.name], m = await L.playByHand(p, { ms: 250, plain: true });
      assert.ok(m.word.length >= 3);
      await L.until('move counted', async () => (await L.state(p)).scores[p.name] === before + m.gain, 4000);
    }
    await agree();
  });
  await step('everyone plays at once without falling out of step', async () => {
    await Promise.all(all.map(async (p) => { for (let k = 0; k < 6; k++) { const m = await L.findMove(p, { ms: 200, max: 3 }); if (m) await L.send(p, m); await L.sleep(60); } }));
    await L.sleep(300); await agree();
  });
  await step('a square taken by someone else gives the letter back and leaves the rest', async () => {
    // Alex takes the exact square Sam is using.
    await L.until('clash', async () => {
      while (await b.page.isEnabled('#undo')) await b.page.tap('#undo');
      await L.showAll(b);
      const m = await a.page.evaluate(() => { // any one-letter move, or new letters if there isn't one
        const s = globalThis.wordWar.session, g = s.room.game, n = g.size;
        for (let i = 0; i < n * n; i++) for (const t of g.board[i] ? [] : g.stats.get(s.me).rack) {
          const cells = [{ id: t.id, x: i % n, y: Math.floor(i / n), i }], r = g.evaluate(s.me, cells);
          if (r.ok && !r.powers.length) return { cells };
        }
        g.stats.get(s.me).swapped = false; s.act({ t: 'swap' }); // Alex is the host
        return null;
      });
      if (!m) return false;
      await L.tapSquare(b, m.cells[0].i); await L.sleep(200);
      const other = m.cells[0].i;
      const id = await b.page.evaluate(() => Number(document.querySelector('.rack button:not(.used)').dataset.id));
      await b.page.tap(`.rack button[data-id="${id}"]`);
      if (await b.page.evaluate((i) => !document.querySelectorAll('.sq')[i].querySelector('.pend'), other)) return false;
      await b.page.evaluate(() => { const r = document.querySelectorAll('.rack button:not(.used)'); r[0].click(); });
      await L.send(a, m);
      await b.page.waitForFunction(() => /Alex took a square you were using/.test(document.querySelector('.status').innerText), null, { timeout: 3000 });
      assert.equal(await b.page.locator('.sq .pend').count(), 1);
      return true;
    }, 30000);
  });
  await step('letters can be dragged on, moved, taken off and reordered', async () => {
    const cdp = await c.ctx.newCDPSession(c.page), RISE = 46;
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
    const drag = async (from, to, look) => { await touch('touchStart', from.x, from.y); for (let k = 1; k <= 8; k++) { await touch('touchMove', from.x + (to.x - from.x) * k / 8, from.y + (to.y - from.y) * k / 8); await L.sleep(16); } await L.sleep(40); await look?.(); await touch('touchEnd'); await L.sleep(300); };
    const mid = (q, k = 0) => c.page.evaluate(([s, n]) => { const r = document.querySelectorAll(s)[n].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, [q, k]);
    const spot = async (i) => { const p = await mid('.sq', i); return { x: p.x, y: p.y + RISE }; };
    const pend = () => c.page.evaluate(() => [...document.querySelectorAll('.sq')].flatMap((e, i) => (e.querySelector('.pend') ? [i] : [])));
    const ids = () => c.page.evaluate(() => [...document.querySelectorAll('.rack button')].map((e) => e.dataset.id));
    while (await c.page.isEnabled('#undo')) await c.page.tap('#undo');
    await L.until('not frozen', () => c.page.evaluate(() => { const s = globalThis.wordWar.session; return s.room.game.stats.get(s.me).frozenUntil < Date.now(); }));
    const m = await L.until('a move', () => L.findMove(c, { ms: 400, max: 2, plain: true }));
    for (const x of m.cells) { // the first from the whole board, the rest zoomed in
      await L.showAll(c); await drag(await mid(`.rack button[data-id="${x.id}"]`), await spot(x.i), async () => assert.equal(await c.page.locator('.ghost').count(), 1));
    }
    assert.deepEqual((await pend()).sort(), m.cells.map((x) => x.i).sort()); assert.equal(await c.page.locator('.ghost, .spot').count(), 0);
    assert.equal(await c.page.textContent('#play'), `Play +${m.gain}`);
    // Move one to an empty square, try a taken one, then drag it off.
    await L.showAll(c); await L.sleep(250);
    const { empty, full } = await c.page.evaluate(() => { const b = globalThis.wordWar.session.room.game.board, n = Math.sqrt(b.length), used = [...document.querySelectorAll('.sq')].map((e) => !!e.querySelector('.tile')); return { empty: b.findIndex((q, i) => !q && !used[i] && i > n * 3), full: b.findIndex((q, i) => q && i > n) }; });
    const first = m.cells[0].i;
    await drag(await mid('.sq', first), await spot(full)); assert.ok((await pend()).includes(first));
    await L.showAll(c); await L.sleep(250);
    await drag(await mid('.sq', first), await spot(empty)); assert.ok((await pend()).includes(empty) && !(await pend()).includes(first));
    await L.showAll(c); await L.sleep(250);
    await drag(await mid('.sq', empty), await mid('.rack button', 3)); assert.ok(!(await pend()).includes(empty));
    while (await c.page.isEnabled('#undo')) await c.page.tap('#undo');
    const before = await ids(); await drag(await mid('.rack button', 0), await mid('.rack button', 5));
    const after = await ids(); assert.equal(after[5], before[0]); assert.deepEqual([...after].sort(), [...before].sort());
  });
  await step('Recall takes every letter back, and Swap all works once', async () => {
    const racked = () => c.page.locator('.rack button:not(.used)').count(), letters = () => c.page.evaluate(() => { const s = globalThis.wordWar.session; return s.room.game.stats.get(s.me).rack.map((t) => t.id).join(); });
    await L.until('not frozen', () => c.page.evaluate(() => { const s = globalThis.wordWar.session; return s.room.game.stats.get(s.me).frozenUntil < Date.now(); }));
    while (await c.page.isEnabled('#undo')) await c.page.tap('#undo');
    assert.ok(!(await c.page.isVisible('#recall')));
    await L.showAll(c); await L.sleep(250);
    await L.tapSquare(c, await c.page.evaluate(() => { const b = globalThis.wordWar.session.room.game.board, n = Math.sqrt(b.length); return b.findIndex((q, i) => i % n < n - 3 && i > n * 3 && !q && !b[i + 1] && !b[i + 2]); }));
    for (let k = 0; k < 3; k++) await c.page.tap('.rack button:not(.used)');
    assert.equal(await racked(), 4); assert.ok(!(await c.page.isVisible('#mix')));
    await c.page.tap('#recall'); assert.equal(await racked(), 7); assert.equal(await c.page.locator('.sq .pend').count(), 0);
    const before = await letters();
    await c.page.tap('#swap'); assert.equal(await c.page.textContent('#swap'), 'Sure?'); await L.sleep(200); assert.equal(await letters(), before);
    await c.page.tap('#swap'); await L.until('new letters', async () => (await letters()) !== before);
    await L.until('used up', async () => (await c.page.textContent('#swap')) === 'Swapped'); assert.ok(await c.page.isDisabled('#swap'));
  });
  await step('the host refuses cheating', async () => {
    const before = await agree();
    await b.page.evaluate(() => {
      const s = globalThis.wordWar.session;
      for (const cells of [[{ id: 999999, x: 1, y: 1 }], [{ id: s.room.game.stats.get(s.me).rack[0].id, x: 0, y: 0 }], 'x', null]) s.act({ t: 'play', cells });
      s.act({ t: 'start' }); s.act({ t: 'minutes', minutes: 8 }); s.conn.send('{{{'); s.conn.send(JSON.stringify({ t: 'state', s: {} }));
    });
    await L.sleep(500);
    assert.deepEqual((await agree())[0].scores, before[0].scores);
  });
  await step('only the board moves: pinch, pan and the page itself', async () => {
    const cdp = await b.ctx.newCDPSession(b.page);
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
    const board = () => b.page.evaluate(() => ({ cell: parseFloat(document.querySelector('.board').style.getPropertyValue('--cell')), tf: document.querySelector('.board').style.transform, zoom: visualViewport.scale, sy: scrollY, sx: scrollX, top: document.querySelector('.rack').getBoundingClientRect().top }));
    if (await b.page.evaluate(() => document.querySelector('#zoom').ariaLabel !== 'Zoom in')) await b.page.tap('#zoom');
    await L.sleep(300);
    const p0 = await board();
    await touch('touchStart', [[140, 250], [180, 250]]);
    for (let d = 0; d <= 60; d += 10) await touch('touchMove', [[140 - d, 250], [180 + d, 250]]);
    await touch('touchEnd', []);
    const p1 = await board(); assert.ok(p1.cell > p0.cell * 2, `${p0.cell} to ${p1.cell}`);
    await touch('touchStart', [[160, 250]]); for (let d = 0; d <= 80; d += 10) await touch('touchMove', [[160 - d, 250 - d]]); await touch('touchEnd', []);
    const p2 = await board(); assert.notEqual(p1.tf, p2.tf);
    // The same gestures over the letters do nothing.
    await touch('touchStart', [[100, 500], [200, 500]]); await touch('touchMove', [[40, 450], [280, 540]]); await touch('touchEnd', []);
    const p3 = await board();
    assert.deepEqual([p3.zoom, p3.sx, p3.sy, p3.top], [1, 0, 0, p0.top]);
    assert.ok(await b.page.evaluate(() => { const e = new Event('gesturestart', { cancelable: true, bubbles: true }); document.querySelector('.rack').dispatchEvent(e); return e.defaultPrevented; }));
  });
  await step('the time flashes big at 1 minute and for the last 10 seconds, without blocking the board', async () => {
    const leave = (ms) => a.page.evaluate((left) => { const s = globalThis.wordWar.session; s.room.game.deadline = Date.now() + left; s.room.dirty = true; }, ms);
    const big = (p) => p.page.evaluate(() => document.querySelector('.bigtime')?.innerText || '');
    await leave(63000); await L.sleep(700); assert.equal(await big(c), '');
    await Promise.all(all.map((p) => L.until('1:00', async () => (await big(p)) === '1:00')));
    assert.ok(await c.page.evaluate(() => { const r = document.querySelector('.view').getBoundingClientRect(); return !document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2).closest('.bigtime'); }));
    await L.sleep(3200); assert.equal(await big(c), '');
    await leave(12000);
    await Promise.all(all.map((p) => L.until('10', async () => (await big(p)) === '10')));
    await L.until('8', async () => (await big(c)) === '8');
  });
  await step('the game ends for everyone, then Play again keeps them together', async () => {
    // Runs the last stretch rather than all 3 minutes. test:browser full waits it out.
    if (!process.env.FULL) await a.page.evaluate(() => { const s = globalThis.wordWar.session; s.room.game.deadline = Date.now() + 4000; s.room.dirty = true; });
    await Promise.all(all.map((p) => p.page.waitForSelector('.facts', { timeout: 200000 })));
    const texts = await Promise.all(all.map((p) => p.page.locator('.rank .pts').allInnerTexts()));
    assert.deepEqual(texts[0], texts[1]); assert.deepEqual(texts[0], texts[2]);
    assert.match(await b.page.innerText('#again'), /Waiting for Alex/);
    await a.page.tap('#again');
    await Promise.all(all.map((p) => p.page.waitForSelector('.rack button')));
    const s = await agree();
    assert.deepEqual(s[0].scores, { Alex: 0, Sam: 0, Priya: 0 });
    await L.sleep(3500);
    await L.playByHand(c, { ms: 250, plain: true }); await L.sleep(400); await agree();
  });
}

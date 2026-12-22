// npm run test:browser [play guest hostCloses hostSleeps hostReloads lobby]
import * as L from './lib.js';
import { run as play } from './play.js';
import { parts } from './drop.js';

const suites = { play, ...parts };
const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(suites);
let failed = 0;
await L.open();
// Suites are separate games, so they can run side by side.
await Promise.all(names.map(async (n) => {
  const step = async (name, f) => { const t = Date.now(); await f(); console.log(`ok    [${n}] ${name} (${Date.now() - t} ms)`); };
  try { await suites[n](step); } catch (e) { failed++; console.log(`FAIL  [${n}] ${e.stack}`); }
}));
if (L.errors.length) { failed++; console.log('Page errors:\n', L.errors.join('\n')); }
await L.close();
process.exit(failed ? 1 : 0);

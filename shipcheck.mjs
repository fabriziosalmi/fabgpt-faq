/* Gate T18: the engine and the data the browser loads pass the batteries.
 *
 * qa.py and bench.py measure the Python mirror on faq.json; the browser loads
 * faq-index.json, where the build adds the English keywords, and runs engine.js.
 * Every known question has to reach its entry there too.
 * Usage: node shipcheck.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.FABGPT_ROOT || path.dirname(fileURLToPath(import.meta.url));
const J = f => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const guard = J('guard.json'), ground = J('ground.json');

// One module per engine: the corpus statistics live in the module, so two
// engines with different data in one module would overwrite each other's.
function engineWith(commands) {
  const require = createRequire(path.join(ROOT, 'x.js'));
  const file = path.join(ROOT, 'engine.js');
  delete require.cache[require.resolve(file)];
  const e = require(file).create();
  e.setData({
    db: J('faq-index.json'), commands, dialog: J('dialog.json'), ports: J('ports.json').ports,
    ground: ground.entries || ground,
    guard: { id: 'guard/rifiuto', question: 'rifiuto', keywords: guard.phrases, answers: [guard.refusal], suggest: [], kind: 'guard' },
  });
  return e;
}

// Same adjudicated equivalences as bench.py.
const ACCEPT = { 'proxmox-vm-autoscale': ['proxmox-autoscale'], 'proxmox-lxc-autoscale': ['proxmox-autoscale'] };

const kb = engineWith([]), full = engineWith(J('commands.json').cards);
const batteries = [
  ['tests.json', kb, J('tests.json').map(t => [t.q, t.expect])],
  ['tests_en.json', kb, J('tests_en.json').map(t => [t.q, t.expect])],
  ['entry titles', kb, J('faq.json').entries.map(e => [e.question, e.id])],
  ['tests_commands.json', full, J('tests_commands.json').map(t => [t.q, t.expect])],
];
let ok = true;
const timings = [];
for (const [name, engine, cases] of batteries) {
  const bad = [];
  for (const [q, want] of cases) {
    engine.resetCtx();
    const t0 = performance.now();
    const e = engine.match(q), got = e ? e.id : null;
    timings.push(performance.now() - t0);
    if (got !== want && !(ACCEPT[want] || []).includes(got)) bad.push(`  ${JSON.stringify(q)}: want ${want}, got ${got}`);
  }
  if (bad.length) ok = false;
  console.log(`${bad.length ? 'FAIL' : 'PASS'}  ${name}: ${cases.length - bad.length}/${cases.length}`);
  for (const b of bad) console.log(b);
}
timings.sort((a, b) => a - b);
const p50 = timings[Math.floor(timings.length * 0.5)] || 0;
const p95 = timings[Math.floor(timings.length * 0.95)] || 0;
console.log(`PERF  match latency: median ${p50.toFixed(2)}ms, p95 ${p95.toFixed(2)}ms (${timings.length} queries)`);
console.log('SHIPCHECK:', ok ? 'PASS' : 'FAIL');
process.exit(ok ? 0 : 1);

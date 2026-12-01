/* Gate T16: routing on questions nobody tuned for (blind.json).
 *
 * Runs the real engine.js on the data the browser loads (faq-index.json), one
 * cold conversation per question, and compares with floors that may only be
 * raised. Served = the chat would answer; proposed = it lists candidates
 * instead (engine.isConfident). Usage: node blindcheck.mjs [-v]
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.FABGPT_ROOT || path.dirname(fileURLToPath(import.meta.url));
const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(ROOT, 'x.js'));
const J = f => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const V = process.argv.includes('-v');

// Small talk whose job is to say "this is not my subject": a correct outcome off-domain.
const DEFLECT = new Set(['st-cultura-generale', 'st-matematica', 'st-meteo-ora', 'st-creativo']);

const engine = require(path.join(ROOT, 'engine.js')).create();
const guard = J('guard.json'), ground = J('ground.json');
engine.setData({
  db: J('faq-index.json'), commands: J('commands.json').cards, dialog: J('dialog.json'), ports: J('ports.json').ports,
  ground: ground.entries || ground,
  guard: { id: 'guard/rifiuto', question: 'rifiuto', keywords: guard.phrases, answers: [guard.refusal], suggest: [], kind: 'guard' },
});

function ask(q) {
  engine.resetCtx();
  const entry = engine.match(q);
  if (!entry) return { kind: 'none' };
  if (engine.isConfident && !engine.isConfident(entry, q)) {
    const c = (entry.slug || entry.kind === 'command') ? engine.candidates(entry, q, 3) : [];
    return c.length ? { kind: 'proposed', ids: c.map(e => e.id) } : { kind: 'none' };
  }
  return { kind: 'served', id: entry.id };
}

const { sets, floors } = JSON.parse(fs.readFileSync(path.join(HERE, 'blind.json'), 'utf8'));
const m = {};
for (const [name, list] of Object.entries(sets)) {
  let correct = 0, wrong = 0, helped = 0, answerable = 0;
  for (const { q, ok } of list) {
    const r = ask(q);
    if (ok.length) answerable++;
    if (r.kind === 'served') {
      if (ok.includes(r.id)) correct++;
      else if (!(name.startsWith('out') && DEFLECT.has(r.id))) wrong++;
    } else if (r.kind === 'proposed' && r.ids.some(i => ok.includes(i))) helped++;
    if (V) console.log(name, '|', q, '|', r.kind, r.id || (r.ids || []).join(','), '| ok:', ok.join(','));
  }
  m[name] = { n: list.length, answerable, correct, wrong, helped };
}

const rows = [
  ['in_correct', m.in.correct, '>=', `IT served correct (of ${m.in.answerable} answerable)`],
  ['in_helped', m.in.helped, '>=', 'IT proposed, right entry among the candidates'],
  ['in_wrong', m.in.wrong, '<=', `IT served wrong (of ${m.in.n})`],
  ['out_wrong', m.out.wrong, '<=', `off-domain answered (of ${m.out.n})`],
  ['en_correct', m.en.correct, '>=', `EN served correct (of ${m.en.answerable} answerable)`],
  ['en_wrong', m.en.wrong, '<=', `EN served wrong (of ${m.en.n})`],
  ['in2_correct', m.in2.correct, '>=', `second set, IT served correct (of ${m.in2.answerable} answerable)`],
  ['in2_helped', m.in2.helped, '>=', 'second set, IT proposed, right entry among the candidates'],
  ['in2_wrong', m.in2.wrong, '<=', `second set, IT served wrong (of ${m.in2.n})`],
  ['out2_wrong', m.out2.wrong, '<=', `second set, off-domain answered (of ${m.out2.n})`],
  ['en2_correct', m.en2.correct, '>=', `second set, EN served correct (of ${m.en2.answerable} answerable)`],
  ['en2_wrong', m.en2.wrong, '<=', `second set, EN served wrong (of ${m.en2.n})`],
];
let ok = true;
for (const [key, val, op, label] of rows) {
  const f = floors[key];
  const pass = f === undefined ? false : (op === '>=' ? val >= f : val <= f);
  ok = ok && pass;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}: ${val} (need ${op} ${f})`);
}
console.log('BLINDCHECK:', ok ? 'PASS' : 'FAIL');
process.exit(ok ? 0 : 1);

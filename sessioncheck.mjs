/* Gate T20: real conversations (sessions.json), replayed turn by turn in the order
 * app.js uses: dialogue act, tool, match, confidence, second reading. 100% required.
 * Usage: node sessioncheck.mjs [-v]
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

const TOOLS = require(path.join(ROOT, 'tools.js'));
const engine = require(path.join(ROOT, 'engine.js')).create();
const guard = J('guard.json'), ground = J('ground.json'), ports = J('ports.json').ports;
engine.setData({
  db: J('faq-index.json'), commands: J('commands.json').cards, dialog: J('dialog.json'), ports,
  ground: ground.entries || ground, tools: TOOLS,
  guard: { id: 'guard/rifiuto', question: 'rifiuto', keywords: guard.phrases, answers: [guard.refusal], suggest: [], kind: 'guard' },
});

let lastService = null;

function once(q) {
  const synth = TOOLS.serviceFollowUp(q, lastService);
  const t = TOOLS.detect(q, { ports }) || (synth && TOOLS.detect(synth, { ports }));
  if (t) {
    lastService = t.kind === 'service_op' ? { service: t.service, op: t.op } : null;
    return t.kind === 'service_op' ? `service_op/${t.op}/${t.service}` : t.kind;
  }
  const e = engine.match(q);
  if (!e || !engine.isConfident(e, q)) return null;
  if (e.slug || e.kind === 'command' || e.kind === 'ground') engine.setCtx(e);
  return e.id;
}

function turn(q) {
  const act = engine.getCtx() && engine.detectAct(q);
  if (act) return 'act/' + act;
  const first = once(q);
  if (first) return first;
  const again = engine.respell(q);
  return again ? once(again) : null;
}

const { sessions, offtopic, proposals, readings } = JSON.parse(fs.readFileSync(path.join(HERE, 'sessions.json'), 'utf8'));
let n = 0, bad = 0;
for (const s of sessions) {
  engine.resetCtx();
  lastService = null;
  for (const [q, want] of s) {
    const got = turn(q);
    n++;
    if (got !== want) { bad++; console.log(`  ${JSON.stringify(q)}: want ${want}, got ${got}`); } else if (V) console.log('  ok', q, '->', got);
  }
}
// Everyday questions the site knows nothing about: no answer is the right answer.
for (const q of offtopic) {
  engine.resetCtx();
  lastService = null;
  const got = turn(q);
  n++;
  if (got) { bad++; console.log(`  ${JSON.stringify(q)}: want no answer, got ${got}`); } else if (V) console.log('  ok', q, '-> no answer');
}
for (const [q, never] of proposals) {
  engine.resetCtx();
  const e = engine.match(q);
  const ids = e && !engine.isConfident(e, q) ? engine.candidates(e, q, 6).map(c => c.id) : [];
  n++;
  const hit = never.filter(id => ids.includes(id) || (e && e.id === id && engine.isConfident(e, q)));
  if (hit.length) { bad++; console.log(`  ${JSON.stringify(q)}: proposes ${hit.join(', ')}`); } else if (V) console.log('  ok', q, '->', ids.join(', '));
}
// How an unanswered question is read again: words typed together come apart, ordinary words stay whole.
for (const [q, want] of readings) {
  const got = engine.respell(q);
  n++;
  if (got !== want) { bad++; console.log(`  ${JSON.stringify(q)}: read as ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); } else if (V) console.log('  ok', q, '->', got);
}
console.log(`${bad ? 'FAIL' : 'PASS'}  T20 sessions: ${n - bad}/${n}`);
console.log('SESSIONCHECK:', bad ? 'FAIL' : 'PASS');
process.exit(bad ? 1 : 0);

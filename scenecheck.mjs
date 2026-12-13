#!/usr/bin/env node
/* Gate T13, second half: the geometry of every diagram, wide and compact, without a browser.
 *
 *   S3 readable: a text stays inside its box and the canvas, meets no other text, no other box and
 *      no arrow, and is never smaller than the floor of its kind
 *   S4 one drawing: scene_svg.py (static pages, OG cards) places everything where scenes.js does
 *
 * Text widths are the ones of scenes.js, which are wider than Arial and the Apple system font.
 * Run: node scenecheck.mjs
 */
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

const ROOT = new URL('.', import.meta.url).pathname;
const window = {};
runInNewContext(readFileSync(join(ROOT, 'scenes.js'), 'utf8'), { window });
const { layout, textW } = window.FabScenes;
const scenes = JSON.parse(readFileSync(join(ROOT, 'scenes.json'), 'utf8'));

const MIN = { badge: 9.5, label: 9.5, sub: 9, edge: 10, cap: 10.5, vs: 12, foot: 10 };
const BOLD = new Set(['badge', 'label', 'cap', 'vs']);
const box = (t) => {
  const w = textW(t.t, t.size, BOLD.has(t.cls)) + (t.cls === 'badge' ? t.t.length * t.size * 0.04 : 0);
  const x = t.anchor === 'start' ? t.x : t.anchor === 'end' ? t.x - w : t.x - w / 2;
  return { x, r: x + w, y: t.y - t.size * 0.74, b: t.y + t.size * 0.22 };
};
const meet = (a, b) => Math.min(a.r, b.r) - Math.max(a.x, b.x) > 0.5 && Math.min(a.b, b.b) - Math.max(a.y, b.y) > 0.5;
const rect = (n) => ({ x: n.x, r: n.x + n.w, y: n.y, b: n.y + n.h });

function defects(L, scene) {
  const bad = [];
  const nodes = L.items.filter((i) => i.k === 'node'), edges = L.items.filter((i) => i.k === 'edge');
  const texts = L.items.flatMap((i) => i.texts.map((t) => ({ t: t.t, cls: t.cls, size: t.size, own: i, ...box(t) })));
  if (nodes.length !== scene.nodes.length) bad.push(`${nodes.length} boxes drawn for ${scene.nodes.length} nodes`);
  nodes.forEach((n, i) => {
    const q = rect(n);
    if (q.x < 0 || q.r > L.W || q.b > L.H) bad.push(`box out of the canvas: ${scene.nodes[n.i].label}`);
    for (const m of nodes.slice(i + 1)) if (meet(q, rect(m))) bad.push(`boxes overlap: ${scene.nodes[n.i].label} / ${scene.nodes[m.i].label}`);
  });
  texts.forEach((a, i) => {
    if (a.x < 0 || a.r > L.W || a.y < 0 || a.b > L.H) bad.push(`text out of the canvas: ${a.t}`);
    if (a.size < MIN[a.cls]) bad.push(`text too small (${a.size}): ${a.t}`);
    for (const n of nodes) {
      const q = rect(n);
      if (n === a.own) { if (a.x < q.x + 4 || a.r > q.r - 4 || a.y < q.y + 2 || a.b > q.b - 2) bad.push(`text leaves its box: ${a.t}`); }
      else if (meet(a, q)) bad.push(`text on another box: ${a.t}`);
    }
    for (const b of texts.slice(i + 1)) if (meet(a, b)) bad.push(`texts overlap: ${a.t} / ${b.t}`);
    for (const e of edges) {
      for (let k = 0; k <= 40; k++) {
        const x = e.x1 + (e.x2 - e.x1) * k / 40, y = e.y1 + (e.y2 - e.y1) * k / 40;
        if (x > a.x && x < a.r && y > a.y && y < a.b) { bad.push(`text on an arrow: ${a.t}`); break; }
      }
    }
  });
  return bad;
}

const keys = Object.keys(scenes);
let fails = 0;
function gate(name, bad, total) {
  for (const b of bad.slice(0, 12)) console.log('  FAIL:', b);
  console.log(`${bad.length ? 'FAIL' : 'PASS'}  ${name}: ${total - new Set(bad.map((b) => b.split(' | ')[0])).size}/${total} (need 100%)`);
  if (bad.length) fails++;
}

const all = keys.flatMap((k) => [false, true].map((compact) => ({ name: `${k} ${compact ? 'compact' : 'wide'}`, k, compact, L: layout(scenes[k], compact) })));
gate('S3 diagrams: every text readable and clear of the rest', all.flatMap((a) => defects(a.L, scenes[a.k]).map((d) => `${a.name} | ${d}`)), all.length);

const py = JSON.parse(execFileSync('python3', ['-c',
  'import json,scene_svg\ns=json.load(open("scenes.json",encoding="utf-8"))\nprint(json.dumps([scene_svg.layout(v,c) for v in s.values() for c in (False,True)]))'],
{ cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }));
// Same keys, same order of keys: compare the values, whatever the order they were written in.
const canon = (v) => Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v;
const diff = all.filter((a, i) => JSON.stringify(canon(a.L)) !== JSON.stringify(canon(py[i]))).map((a) => `${a.name} | scenes.js and scene_svg.py differ`);
gate('S4 diagrams: static pages and chat draw the same thing', diff, all.length);
console.log(fails ? 'SCENECHECK GEOMETRY: FAIL' : 'SCENECHECK GEOMETRY: PASS');
process.exit(fails ? 1 : 0);

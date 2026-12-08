#!/usr/bin/env node
// Regenerates tools_src/10-pki-roots.js, the data the Chrome P-256 check
// (tools_src/10-pki.js, chromeP256) follows a chain through:
//
//   roots  the Chrome Root Store trust anchors       [keyId, key, name]
//   cas    CA certificates that are not anchors      [keyId, key, name, [issuerKeyId, ...], from]
//          one key can be certified by several issuers (cross-certificates): all are kept
//          from 'c': Chrome's additional.certs (intermediates Chrome knows)
//          from 'm': CA certificates in chains servers sent, read on --cas-date
//
// keyId is the first 8 bytes of the Subject Key Identifier (or, without one, of
// the SHA-1 of the public key, RFC 5280 method 1). Certificates are parsed with
// the same parser the site ships (tools.js), so build it first:
//
//   python3 -c "import build; build.assemble_tools_js()"
//   B=https://chromium.googlesource.com/chromium/src/+/main/net/data/ssl/chrome_root_store
//   for f in root_store.certs root_store.textproto additional.certs; do
//     curl -fsS "$B/$f?format=TEXT" | base64 -d > "$DIR/$f"; done
//   node gen_chrome_roots.mjs --store "$DIR" --date YYYY-MM-DD [--chains CHAINS_DIR --cas-date YYYY-MM-DD]
//
// Every certificate taken from the store files must be listed, by SHA-256, in
// root_store.textproto (trust_anchors or additional_certs), or nothing is written.
import { createRequire } from 'module';
import { createHash } from 'crypto';
import { readFileSync, readdirSync, writeFileSync } from 'fs';
import { join } from 'path';

const require = createRequire(import.meta.url);
const T = require('./tools.js');

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
  if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1]]);
  return acc;
}, []));
if (!args.store || !/^\d{4}-\d{2}-\d{2}$/.test(args.date || '')) {
  console.error('usage: node gen_chrome_roots.mjs --store DIR --date YYYY-MM-DD [--chains DIR --cas-date YYYY-MM-DD]');
  process.exit(2);
}
if (args.chains && !/^\d{4}-\d{2}-\d{2}$/.test(args['cas-date'] || '')) {
  console.error('--chains needs --cas-date YYYY-MM-DD');
  process.exit(2);
}

const KEYID = 16;
const sha256 = (b) => createHash('sha256').update(b).digest('hex');

function certsIn(text) {
  const res = T.validatePem(text);
  if (!res || !res.ok) return [];
  return res.blocks.filter((b) => b.label === 'CERTIFICATE').map((b) => {
    const c = T.parseX509(b.der);
    let id = c.ski;
    if (!id) {  // RFC 5280 method 1: SHA-1 of the subjectPublicKey bits
      id = createHash('sha1').update(b.der.subarray(c.key.spkStart, c.key.spkEnd)).digest('hex');
    }
    return { c, id: id.slice(0, KEYID), aki: (c.aki || '').slice(0, KEYID), fp: sha256(b.der) };
  });
}

const proto = readFileSync(join(args.store, 'root_store.textproto'), 'utf8');
const listed = (kind) => new Set([...proto.matchAll(new RegExp(kind + ' \\{\\s*sha256_hex: "([0-9a-f]{64})"', 'g'))].map((m) => m[1]));
const anchorFps = listed('trust_anchors');
const additionalFps = listed('additional_certs');

const rootsRaw = certsIn(readFileSync(join(args.store, 'root_store.certs'), 'utf8'));
const addRaw = certsIn(readFileSync(join(args.store, 'additional.certs'), 'utf8'));
const notListed = [
  ...rootsRaw.filter((r) => !anchorFps.has(r.fp)).map((r) => 'root ' + r.c.name),
  ...addRaw.filter((r) => !additionalFps.has(r.fp)).map((r) => 'additional ' + r.c.name),
];
if (notListed.length || rootsRaw.length !== anchorFps.size || addRaw.length !== additionalFps.size) {
  console.error('the store files do not match root_store.textproto:', notListed.join('; ') || `${rootsRaw.length}/${anchorFps.size} roots, ${addRaw.length}/${additionalFps.size} additional`);
  process.exit(1);
}

const roots = new Map();
for (const r of rootsRaw) roots.set(r.id, [r.id, T.keyLabel(r.c.key), r.c.name]);

const cas = new Map();
function addCa(r, from) {
  if (r.c.isCA !== true || roots.has(r.id)) return;
  const have = cas.get(r.id);
  if (!have) cas.set(r.id, [r.id, T.keyLabel(r.c.key), r.c.name, r.aki ? [r.aki] : [], from]);
  else if (r.aki && !have[3].includes(r.aki)) have[3].push(r.aki);
}
addRaw.forEach((r) => addCa(r, 'c'));
let measuredFiles = 0;
if (args.chains) {
  for (const f of readdirSync(args.chains).sort()) {
    const got = certsIn(readFileSync(join(args.chains, f), 'utf8'));
    if (got.length) measuredFiles++;
    got.forEach((r) => addCa(r, 'm'));
  }
}

const byName = (a, b) => (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : a[0] < b[0] ? -1 : 1);
const rootList = [...roots.values()].sort(byName);
const caList = [...cas.values()].map((c) => (c[3].sort(), c)).sort(byName);
const meta = {
  date: args.date,
  count: rootList.length,
  p256: rootList.filter((r) => r[1] === 'ECDSA P-256').length,
  version: Number((proto.match(/^version_major: (\d+)/m) || [])[1]) || null,
  storeSha256: sha256(readFileSync(join(args.store, 'root_store.certs'))),
  chromeCas: caList.filter((c) => c[4] === 'c').length,
  measuredCas: caList.filter((c) => c[4] === 'm').length,
  casDate: args['cas-date'] || null,
};

const out = `/* FabGPT-FAQ: Chrome Root Store data for the P-256 CA check (tools_src/10-pki-roots.js).
 * Generated by gen_chrome_roots.mjs: do not edit by hand.
 * roots: Chrome Root Store trust anchors (chromium/src net/data/ssl/chrome_root_store,
 *   root_store.textproto version ${meta.version}, read on ${meta.date}): ${meta.count} roots, ${meta.p256} with a P-256 key.
 * cas: ${meta.chromeCas} intermediates from Chrome's additional.certs ('c') and ${meta.measuredCas} CA certificates
 *   read from chains servers sent${meta.casDate ? ' on ' + meta.casDate : ''} ('m', ${measuredFiles} chains).
 */
(function (root) {
  'use strict';
  var FT = (typeof module === 'object' && module.exports) ? module.exports : root.FabTools;
  if (!FT) return;
  FT.CHROME_ROOTS = {
    meta: ${JSON.stringify(meta)},
    roots: [
${rootList.map((r) => '      ' + JSON.stringify(r)).join(',\n')}
    ],
    cas: [
${caList.map((c) => '      ' + JSON.stringify(c)).join(',\n')}
    ],
  };
})(typeof self !== 'undefined' ? self : this);
`;
writeFileSync(new URL('./tools_src/10-pki-roots.js', import.meta.url), out);
console.log(`roots ${meta.count} (${meta.p256} P-256), cas ${caList.length} (${meta.chromeCas} chrome, ${meta.measuredCas} measured from ${measuredFiles} chains), ${out.length} bytes`);

#!/usr/bin/env node
// Regenerates tools_src/12-llm-catalog.js, the models the LLM memory calculator
// (tools_src/12-llm.js) knows. Two steps, so the site never depends on the network:
//
//   node gen_llm_catalog.mjs --fetch --date YYYY-MM-DD
//     Reads Hugging Face for every model in fixtures/llm/models.json: the commit, license and
//     safetensors parameter count of the model, its config.json at that commit, and for every
//     variant the weight files and the byte size of each tensor, read from the file headers
//     (GGUF and safetensors) with HTTP range requests: nothing is estimated from a name.
//     Writes fixtures/llm/data/<org>__<name>.json.
//
//   node gen_llm_catalog.mjs
//     Offline: fixtures/llm/data/*.json -> tools_src/12-llm-catalog.js.
//
// A GGUF variant is picked by its quantization label as it appears in the file names; the
// lmget command the calculator prints must select exactly those files (lmget matches a glob
// against the path and the base name, as Go's path.Match), or nothing is written.
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'fs';
import { join, resolve } from 'path';
import { fileURLToPath } from 'url';

const ROOT = new URL('.', import.meta.url).pathname;
const FIX = join(ROOT, 'fixtures', 'llm');
const DATA = join(FIX, 'data');
const OUT = join(ROOT, 'tools_src', '12-llm-catalog.js');
const HF = 'https://huggingface.co';
const UA = { 'User-Agent': 'fabgpt-faq-catalog-generator' };

const argv = process.argv.slice(2);
const flag = (n) => argv.includes('--' + n);
const opt = (n) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : undefined; };
const die = (m) => { console.error('gen_llm_catalog: ' + m); process.exit(1); };

// The config.json fields the calculator reads (tools_src/12-llm.js, llmArch): kept, the rest dropped.
const CFG_KEYS = ['model_type', 'architectures', 'num_hidden_layers', 'hidden_size', 'num_attention_heads',
  'num_key_value_heads', 'head_dim', 'max_position_embeddings', 'sliding_window', 'use_sliding_window', 'layer_types',
  'full_attention_interval', 'linear_num_key_heads', 'linear_num_value_heads', 'linear_key_head_dim',
  'linear_value_head_dim', 'linear_conv_kernel_dim', 'mamba_ssm_dtype', 'kv_lora_rank', 'qk_rope_head_dim',
  'qk_nope_head_dim', 'v_head_dim', 'num_experts', 'n_routed_experts', 'num_local_experts',
  'num_experts_per_tok', 'moe_intermediate_size', 'first_k_dense_replace', 'n_shared_experts',
  'shared_expert_intermediate_size', 'mtp_num_hidden_layers', 'num_nextn_predict_layers', 'index_topk',
  'index_head_dim', 'indexer_head_dim', 'ngram_size', 'attention_chunk_size', 'sliding_window_pattern',
  'intermediate_size', 'vocab_size', 'experts_per_token',
  // Gemma 4: the full-attention layers have their own KV heads and head size
  'num_global_key_value_heads', 'global_head_dim', 'top_k_experts', 'num_kv_shared_layers',
  // Qwen4: sparse attention through an indexer, an n-gram embedding table
  'indexer_kv_heads', 'indexer_budget', 'indexer_compress_ratio', 'ngram_vocab_size_base', 'ple_embed_dim',
  'ple_layer_ids', 'ple_conv_kernel_size', 'hc_count',
  // Inkling 2: windowed layers by index, a block of layers run several times
  'local_layer_ids', 'sliding_window_size', 'swa_head_dim', 'swa_num_key_value_heads', 'sconv_kernel_size',
  'loop_config', 'model_max_length'];

function pickCfg(cfg) {
  const t = cfg.text_config && typeof cfg.text_config === 'object' ? cfg.text_config : cfg;
  const o = {};
  for (const k of CFG_KEYS) {
    const v = t[k] !== undefined ? t[k] : cfg[k];
    if (v !== undefined && v !== null) o[k] = v;
  }
  return o;
}

// Go path.Match for the subset lmget users type: '*' and '?', never across '/'.
export function globMatch(glob, s) {
  if (/[[\\]/.test(glob)) throw new Error('unsupported glob ' + glob);
  const re = new RegExp('^' + glob.replace(/[.+^${}()|]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]') + '$');
  return re.test(s);
}
const lmgetSelects = (glob, path) => globMatch(glob, path) || globMatch(glob, path.split('/').pop());

async function get(url, headers = {}) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch(url, { headers: { ...UA, ...headers }, redirect: 'follow' });
    if (r.status === 429 || r.status >= 500) { await new Promise((ok) => setTimeout(ok, 2000 * (attempt + 1))); continue; }
    if (!r.ok && r.status !== 206) throw new Error(`HTTP ${r.status} ${url}`);
    return r;
  }
  throw new Error('gave up after retries: ' + url);
}
const getJson = async (url) => (await get(url)).json();
const getRange = async (url, start, end) => new Uint8Array(await (await get(url, { Range: `bytes=${start}-${end}` })).arrayBuffer());

// ---- GGUF header: tensor names and their byte sizes (from the offsets, so no type table is needed)
class Reader {
  constructor(buf) { this.b = buf; this.dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength); this.p = 0; }
  need(n) { if (this.p + n > this.b.length) throw new RangeError('short'); }
  u8() { this.need(1); return this.b[this.p++]; }
  u32() { this.need(4); const v = this.dv.getUint32(this.p, true); this.p += 4; return v; }
  u64() { this.need(8); const v = this.dv.getBigUint64(this.p, true); this.p += 8; if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('u64 too large'); return Number(v); }
  str() { const n = this.u64(); this.need(n); const s = new TextDecoder().decode(this.b.subarray(this.p, this.p + n)); this.p += n; return s; }
  skip(n) { this.need(n); this.p += n; }
}
const GGUF_SCALAR = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };
function ggufValue(r, type) {
  if (type === 8) return r.str();
  if (type === 9) {
    const it = r.u32(), n = r.u64();
    if (it === 8) { for (let i = 0; i < n; i++) r.str(); return null; }
    if (!(it in GGUF_SCALAR)) throw new Error('gguf array of type ' + it);
    r.skip(GGUF_SCALAR[it] * n); return null;
  }
  if (!(type in GGUF_SCALAR)) throw new Error('gguf value type ' + type);
  if (type === 4) return r.u32();
  r.skip(GGUF_SCALAR[type]); return null;
}
function parseGguf(buf, fileSize) {
  const r = new Reader(buf);
  if (r.u32() !== 0x46554747) throw new Error('not GGUF');
  const version = r.u32();
  if (version !== 2 && version !== 3) throw new Error('GGUF version ' + version);
  const nT = r.u64(), nKV = r.u64();
  let align = 32;
  for (let i = 0; i < nKV; i++) {
    const key = r.str(), type = r.u32(), v = ggufValue(r, type);
    if (key === 'general.alignment' && typeof v === 'number') align = v;
  }
  const tensors = [];
  for (let i = 0; i < nT; i++) {
    const name = r.str(), nd = r.u32();
    for (let d = 0; d < nd; d++) r.u64();
    r.u32();
    tensors.push({ name, off: r.u64() });
  }
  const dataStart = Math.ceil(r.p / align) * align;
  const sorted = tensors.slice().sort((a, b) => a.off - b.off);
  const end = fileSize - dataStart;
  return sorted.map((t, i) => ({ name: t.name, bytes: (i + 1 < sorted.length ? sorted[i + 1].off : end) - t.off }));
}
async function ggufTensors(url, size) {
  for (let n = 4 << 20; ; n *= 2) {
    const buf = await getRange(url, 0, Math.min(n, size) - 1);
    try { return parseGguf(buf, size); } catch (e) {
      if (!(e instanceof RangeError) || n >= size || n >= 256 << 20) throw e;
    }
  }
}
async function safetensorsTensors(url) {
  const head = await getRange(url, 0, 7);
  const len = Number(new DataView(head.buffer).getBigUint64(0, true));
  if (len > 100 << 20) throw new Error('safetensors header too large');
  const j = JSON.parse(new TextDecoder().decode(await getRange(url, 8, 8 + len - 1)));
  return Object.entries(j).filter(([k]) => k !== '__metadata__').map(([name, t]) => ({ name, bytes: t.data_offsets[1] - t.data_offsets[0] }));
}

// Tensor classes: routed experts (streamable), multi-token-prediction layers (loaded only when used), the rest.
const isExpert = (n) => /_exps\b/.test(n) || /(^|\.)(switch_mlp|experts)\./.test(n);
const isVision = (n) => /(^|\.)(vision|visual|audio|mm)[._a-z]*\./i.test(n);
const layerOf = (n) => { const m = !isVision(n) && (/^blk\.(\d+)\./.exec(n) || /\.layers\.(\d+)\./.exec(n)); return m ? +m[1] : -1; };
const isMtp = (n, layers) => /(^|\.)(mtp|nextn)[._]/i.test(n) || layerOf(n) >= layers;
// An n-gram embedding table: a token reads a few rows of it, never the whole.
export const isLookup = (n) => /(^|\.)(per_layer_token_embd|ngram_embedding)\./.test(n);

// A file is in the variant when its name, without .gguf and the shard suffix, ends with -<pick>;
// a pick without UD- never takes Unsloth's UD- files of the same label. The vision projector and the
// draft models published next to the weights (mtp-, dflash-, dspark-) are other files.
export function ggufPick(files, pick) {
  const p = pick.toLowerCase();
  return files.filter((f) => {
    const base = f.path.split('/').pop();
    if (!/\.gguf$/i.test(base) || /mmproj|^(mtp|dflash|dspark)-/i.test(base)) return false;
    const stem = base.replace(/\.gguf$/i, '').replace(/-\d{5}-of-\d{5}$/, '').toLowerCase();
    if (!stem.endsWith('-' + p)) return false;
    return p.startsWith('ud-') || !stem.endsWith('-ud-' + p);
  });
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}
function includeGlob(sel, pick) {
  const dirs = [...new Set(sel.map((f) => f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : ''))];
  if (dirs.length === 1 && dirs[0] && !dirs[0].includes('/')) return dirs[0] + '/*';
  if (sel.length === 1) return sel[0].path.split('/').pop();
  const names = sel.map((f) => f.path.split('/').pop());
  const m = /^(.*-)\d{5}-of-(\d{5})\.gguf$/.exec(names[0]);
  if (m && names.every((n) => n.startsWith(m[1]))) return m[1] + '*-of-' + m[2] + '.gguf';
  throw new Error('no single glob for ' + pick);
}

async function fetchVariant(v, cfg, short) {
  const layers = cfg.num_hidden_layers, loop = cfg.loop_config;
  const info = await getJson(`${HF}/api/models/${v.repo}`);
  const sha = info.sha;
  const tree = await getJson(`${HF}/api/models/${v.repo}/tree/${sha}?recursive=true`);
  const files = tree.filter((f) => f.type === 'file').map((f) => ({ path: f.path, size: f.size }));
  let sel, fmt, include = null;
  if (v.pick) {
    fmt = 'gguf';
    sel = ggufPick(files, v.pick);
    if (!sel.length) throw new Error(`${v.repo}: no GGUF file for ${v.pick}`);
    include = includeGlob(sel, v.pick);
    const byGlob = files.filter((f) => lmgetSelects(include, f.path)).map((f) => f.path).sort();
    if (JSON.stringify(byGlob) !== JSON.stringify(sel.map((f) => f.path).sort())) {
      throw new Error(`${v.repo}: --include '${include}' selects ${byGlob.length} files, the variant has ${sel.length}`);
    }
  } else {
    fmt = 'mlx';
    sel = files.filter((f) => /\.safetensors$/.test(f.path));
    if (!sel.length) throw new Error(`${v.repo}: no safetensors`);
  }
  let total = 0, experts = 0, mtp = 0, tensorBytes = 0, lookup = 0, loopDense = 0, loopExperts = 0;
  const lists = await pool(sel, 4, (f) => {
    const url = `${HF}/${v.repo}/resolve/${sha}/${f.path.split('/').map(encodeURIComponent).join('/')}`;
    return fmt === 'gguf' ? ggufTensors(url, f.size) : safetensorsTensors(url);
  });
  for (let i = 0; i < sel.length; i++) {
    for (const t of lists[i]) {
      tensorBytes += t.bytes;
      if (isExpert(t.name)) experts += t.bytes;
      else if (isMtp(t.name, layers)) mtp += t.bytes;
      else if (isLookup(t.name)) lookup += t.bytes;
      const il = layerOf(t.name);
      if (loop && il >= loop.core_start && il < loop.core_end) { if (isExpert(t.name)) loopExperts += t.bytes; else loopDense += t.bytes; }
    }
    total += sel[i].size;
  }
  // An MLX variant is named by its repository: mlx-community/<model>-<label>.
  const name = v.repo.split('/')[1];
  const label = v.pick || (name.toLowerCase().startsWith(short.toLowerCase() + '-') ? name.slice(short.length + 1) : name);
  return { repo: v.repo, sha, fmt, quant: label, include, files: sel.length,
    bytes: total, tensorBytes, expertBytes: experts, mtpBytes: mtp,
    ...(lookup ? { lookupBytes: lookup } : {}), ...(loop ? { loopBytes: loopDense, loopExpertBytes: loopExperts } : {}) };
}

async function fetchAll(date) {
  const spec = JSON.parse(readFileSync(join(FIX, 'models.json'), 'utf8'));
  const only = opt('only');
  mkdirSync(DATA, { recursive: true });
  for (const m of spec.models) {
    if (only && !only.split(',').includes(m.id)) continue;
    const info = await getJson(`${HF}/api/models/${m.id}`);
    if (info.gated) die(`${m.id} is gated`);
    const cfgRaw = await getJson(`${HF}/${m.id}/resolve/${info.sha}/config.json`);
    const cfg = pickCfg(cfgRaw);
    const variants = [];
    for (const v of m.variants) {
      const r = await fetchVariant(v, cfg, m.id.split('/')[1]);
      console.log(`  ${m.id} <- ${r.repo} ${r.quant}: ${r.files} files, ${(r.bytes / 1e9).toFixed(2)} GB, experts ${(r.expertBytes / 1e9).toFixed(2)} GB, mtp ${(r.mtpBytes / 1e9).toFixed(2)} GB, lookup ${((r.lookupBytes || 0) / 1e9).toFixed(2)} GB, loop ${((r.loopBytes || 0) / 1e9).toFixed(2)} + ${((r.loopExpertBytes || 0) / 1e9).toFixed(2)} GB`);
      variants.push(r);
    }
    const rec = { id: m.id, sha: info.sha, read: date, license: (info.cardData || {}).license || null,
      params: (info.safetensors || {}).total || null, config: cfg, variants };
    writeFileSync(join(DATA, m.id.replace('/', '__') + '.json'), JSON.stringify(rec, null, 1) + '\n');
  }
}

// The catalog source for the records in fixtures/llm/data, as a string. tools_test.mjs compares
// it with the committed file, so a record changed without regenerating fails the gate.
export function catalogSource() {
  const spec = JSON.parse(readFileSync(join(FIX, 'models.json'), 'utf8'));
  const recs = spec.models.map((m) => {
    const f = join(DATA, m.id.replace('/', '__') + '.json');
    let r;
    try { r = JSON.parse(readFileSync(f, 'utf8')); } catch (_) { die('missing ' + f + ': run --fetch first'); }
    return r;
  });
  const dates = [...new Set(recs.map((r) => r.read))].sort();
  const body = recs.map((r) => '    ' + JSON.stringify({ id: r.id, sha: r.sha, read: r.read, license: r.license,
    params: r.params, config: r.config,
    variants: r.variants.map((v) => ({ repo: v.repo, sha: v.sha, fmt: v.fmt, quant: v.quant, include: v.include,
      files: v.files, bytes: v.bytes, expertBytes: v.expertBytes, mtpBytes: v.mtpBytes,
      lookupBytes: v.lookupBytes, loopBytes: v.loopBytes, loopExpertBytes: v.loopExpertBytes })) })).join(',\n');
  const refused = spec.refused.map((x) => '    ' + JSON.stringify(x)).join(',\n');
  const out = `/* FabGPT-FAQ: models the LLM memory calculator knows (tools_src/12-llm-catalog.js).
 * Generated by gen_llm_catalog.mjs from fixtures/llm: do not edit by hand.
 * ${recs.length} models read from Hugging Face on ${dates.join(', ')}: config.json at the commit named, and for every
 * variant the byte size of each tensor from the file headers (GGUF, safetensors).
 */
(function (root) {
  'use strict';
  var FT = (typeof module === 'object' && module.exports) ? module.exports : root.FabTools;
  if (!FT) return;
  FT.LLM_CATALOG = [
${body}
  ];
  FT.LLM_REFUSED = [
${refused}
  ];
})(typeof self !== 'undefined' ? self : this);
`;
  return { out, models: recs.length, variants: recs.reduce((n, r) => n + r.variants.length, 0) };
}

function writeCatalog() {
  const c = catalogSource();
  writeFileSync(OUT, c.out);
  console.log(`wrote ${OUT}: ${c.models} models, ${c.variants} variants, ${c.out.length} bytes`);
}

// Run only as a command: tools_test.mjs imports the helpers above.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (flag('fetch')) {
    const date = opt('date');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) die('--fetch needs --date YYYY-MM-DD');
    await fetchAll(date);
  } else {
    writeCatalog();
  }
}

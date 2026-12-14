/* FabGPT-FAQ – LLM memory and speed calculator (tools_src/12-llm.js).
 * The KV cache comes from config.json: full and sliding-window GQA, MLA latent, linear-attention
 * state, the sparse-attention indexer of Qwen4, the repeated layers of Inkling 2. The weights are the bytes measured per variant (tools_src/12-llm-catalog.js, read from
 * the GGUF and safetensors headers). Five ways to place a model (all in GPU or unified memory,
 * layers split with RAM, experts in RAM, experts read from the SSD, mmap) and the engines that
 * implement each, with their sources. The speed is a ceiling: a token reads every active weight
 * and the KV cache once, so it can be no faster than memory bandwidth allows. Nothing here is
 * fitted to benchmarks; tools_test.mjs checks the ceiling against published measurements.
 */
(function (root) {
  'use strict';
  var FT = (typeof module === 'object' && module.exports) ? module.exports : root.FabTools;
  if (!FT || typeof FT.register !== 'function') return;

  var GB = 1e9, GIB = 1073741824;

  // Bytes per KV element. q8_0 stores 32 values in 34 bytes, q4_0 in 18; mlx-lm --kv-bits 8/4 with
  // its default group of 64 and a 16-bit scale and bias per group comes to the same 34/32 and 18/32.
  var KV_TYPES = { f16: 2, q8: 34 / 32, q4: 18 / 32 };

  // Architectures whose cache is counted exactly. Every layer is plain GQA attention in these:
  var GQA = { llama: 1, mistral: 1, mixtral: 1, qwen2: 1, qwen2_moe: 1, qwen3: 1, qwen3_moe: 1, minicpm5_moe: 1 };
  var SW_ALL = { mistral: 1, mixtral: 1 };   // a sliding_window here applies to every layer
  var HYBRID = { qwen3_next: 1 };             // one full-attention layer every full_attention_interval
  var MLA = { deepseek_v2: 1, deepseek_v3: 1, kimi_k2: 1, glm4_moe_lite: 1 };
  var LAYER_KINDS = { full_attention: 'full', sliding_attention: 'sliding', linear_attention: 'linear' };
  // Fields of caches not counted in general: DSA indexers, n-gram tables, chunked attention, shared
  // layers, patterns without layer_types. A config with one is refused, never approximated, unless
  // COUNTED names it for that architecture.
  var UNCOUNTED = ['index_topk', 'index_head_dim', 'indexer_head_dim', 'ngram_size', 'attention_chunk_size', 'sliding_window_pattern', 'num_kv_shared_layers'];
  var COUNTED = { qwen4_moe_text: { indexer_head_dim: 1, ngram_size: 1 } };
  // Full-attention layers with KV heads and a head size of their own, next to sliding ones.
  var GLOBAL_KV = { gemma4_text: 1 };
  // Windowed layers listed by index, and a block of layers run several times per token.
  var LOOPED = { inkling2_loop_text: 1 };

  function int(v) { var n = Number(v); return isFinite(n) && n > 0 ? Math.floor(n) : 0; }

  function textCfg(cfg) {
    if (cfg && cfg.text_config && typeof cfg.text_config === 'object') {
      var o = {}, k;
      for (k in cfg) if (k !== 'text_config' && k !== 'vision_config') o[k] = cfg[k];
      for (k in cfg.text_config) o[k] = cfg.text_config[k];
      return o;
    }
    return cfg;
  }

  // The architecture as the cache sees it, from a transformers config.json (or its text_config).
  function llmArch(cfg) {
    if (!cfg || typeof cfg !== 'object') return { error: 'config' };
    var c = textCfg(cfg);
    var type = String(c.model_type || '');
    var L = int(c.num_hidden_layers), hidden = int(c.hidden_size), heads = int(c.num_attention_heads);
    if (!L || !hidden || !heads) return { error: 'fields', type: type };
    for (var u = 0; u < UNCOUNTED.length; u++) {
      if (c[UNCOUNTED[u]] && !(COUNTED[type] && COUNTED[type][UNCOUNTED[u]])) return { error: 'uncounted', type: type, field: UNCOUNTED[u] };
    }
    var a = {
      type: type, layers: L, hidden: hidden, heads: heads,
      kvHeads: int(c.num_key_value_heads) || heads, headDim: int(c.head_dim) || Math.floor(hidden / heads),
      full: 0, sliding: 0, window: 0, linear: 0, linState: 0, mla: null, moe: null, idx: null, loop: null, tableParams: 0,
      maxCtx: int(c.max_position_embeddings) || int(c.model_max_length),
    };
    // KV heads and head size of the sliding layers; the same as the full ones unless stated.
    a.swaKvHeads = a.kvHeads; a.swaHeadDim = a.headDim;
    if (c.kv_lora_rank) {
      if (!MLA[type]) return { error: 'uncounted', type: type, field: 'kv_lora_rank' };
      a.full = L;
      a.mla = { rank: int(c.kv_lora_rank), rope: int(c.qk_rope_head_dim), nope: int(c.qk_nope_head_dim), v: int(c.v_head_dim) };
      if (!a.mla.rank || !a.mla.rope) return { error: 'fields', type: type };
    } else if (LOOPED[type]) {
      var lc = c.loop_config || {}, cs = Number(lc.core_start), ce = int(lc.core_end), np = int(lc.num_passes), conv = int(c.sconv_kernel_size);
      a.window = int(c.sliding_window_size); a.swaKvHeads = int(c.swa_num_key_value_heads); a.swaHeadDim = int(c.swa_head_dim);
      if (!Array.isArray(c.local_layer_ids) || !a.window || !a.swaKvHeads || !a.swaHeadDim || !conv || !(cs >= 0) || ce <= cs || ce > L || !np) return { error: 'fields', type: type };
      if (lc.is_varloop) return { error: 'uncounted', type: type, field: 'is_varloop' };
      // every pass over the repeated layers keeps its own KV cache and convolution state
      for (var li = 0; li < L; li++) {
        var slots = li >= cs && li < ce ? np : 1;
        if (c.local_layer_ids.indexOf(li) === -1) a.full += slots; else a.sliding += slots;
      }
      a.loop = { start: cs, end: ce, passes: np };
      // per slot: the last kernel-1 values of k, v and the two residual streams (32-bit in llama.cpp)
      a.linState = (a.full * 2 * a.kvHeads * a.headDim + a.sliding * 2 * a.swaKvHeads * a.swaHeadDim + (a.full + a.sliding) * 2 * hidden) * (conv - 1) * 4;
    } else if (Array.isArray(c.layer_types)) {
      if (c.layer_types.length !== L) return { error: 'fields', type: type };
      for (var i = 0; i < L; i++) {
        var kind = LAYER_KINDS[c.layer_types[i]];
        if (!kind) return { error: 'uncounted', type: type, field: 'layer_types: ' + c.layer_types[i] };
        a[kind]++;
      }
      if (a.sliding) { a.window = int(c.sliding_window); if (!a.window) return { error: 'fields', type: type }; }
    } else if (HYBRID[type] && int(c.full_attention_interval)) {
      a.full = Math.floor(L / int(c.full_attention_interval));
      a.linear = L - a.full;
    } else if (GQA[type]) {
      var sw = int(c.sliding_window);
      var on = sw && (c.use_sliding_window === true || (SW_ALL[type] && c.use_sliding_window !== false));
      if (on) { a.sliding = L; a.window = sw; } else a.full = L;
    } else {
      return { error: 'uncounted', type: type || '?' };
    }
    if (a.linear) {
      var nk = int(c.linear_num_key_heads), nv = int(c.linear_num_value_heads), dk = int(c.linear_key_head_dim);
      var dv = int(c.linear_value_head_dim), ck = int(c.linear_conv_kernel_dim);
      if (!(nk && nv && dk && dv && ck)) return { error: 'fields', type: type };
      var ssm = c.mamba_ssm_dtype === 'bfloat16' || c.mamba_ssm_dtype === 'float16' ? 2 : 4;
      // per sequence, fixed: the recurrent state (value heads x key dim x value dim) and the
      // convolution window over q, k and v (16-bit)
      a.linState = a.linear * (nv * dk * dv * ssm + (2 * nk * dk + nv * dv) * ck * 2);
    }
    if (GLOBAL_KV[type]) {
      a.kvHeads = int(c.num_global_key_value_heads) || a.kvHeads;
      a.headDim = int(c.global_head_dim) || a.headDim;
    }
    if (COUNTED[type]) {
      // Qwen sparse attention: every full layer also keeps an indexer key per token and its pooled
      // copy, and a token attends to at most `budget` positions chosen through the pooled keys.
      a.idx = { heads: int(c.indexer_kv_heads), dim: int(c.indexer_head_dim), budget: int(c.indexer_budget), ratio: int(c.indexer_compress_ratio) };
      var ng = int(c.ngram_size), pk = int(c.ple_conv_kernel_size), hc = int(c.hc_count), pl = Array.isArray(c.ple_layer_ids) ? c.ple_layer_ids.length : 0;
      if (!a.full || !a.linear || !a.idx.heads || !a.idx.dim || !a.idx.budget || !a.idx.ratio || !ng || !pk || !hc || !pl) return { error: 'fields', type: type };
      // the convolution over the n-gram embedding keeps (kernel - 1) x n-gram size steps (32-bit)
      a.linState += pl * (pk - 1) * ng * hc * hidden * 4;
      a.tableParams = int(c.ngram_vocab_size_base) * int(c.ple_embed_dim) * pl;
    }
    var ne = int(c.num_experts || c.n_routed_experts || c.num_local_experts);
    var act = int(c.num_experts_per_tok || c.experts_per_token || c.top_k_experts);
    if (ne > 1 && act) a.moe = { experts: ne, active: act };
    return a;
  }

  // KV bytes per token of context for the layers that keep every token.
  function kvPerToken(a, kvb) {
    if (a.mla) return a.full * (a.mla.rank + a.mla.rope) * kvb;
    return a.full * (2 * a.kvHeads * a.headDim + (a.idx ? 2 * a.idx.heads * a.idx.dim : 0)) * kvb;
  }
  // The whole cache for one sequence of ctx tokens: full layers, sliding layers up to their window,
  // and the fixed linear-attention state.
  function kvBytes(a, ctx, kvb) {
    var b = kvPerToken(a, kvb) * ctx;
    if (a.sliding) b += a.sliding * 2 * a.swaKvHeads * a.swaHeadDim * kvb * Math.min(ctx, a.window);
    return b + a.linState;
  }
  // What a new token reads of it: all of it, except behind an indexer, where it reads the pooled
  // keys (one every `ratio` tokens) and the KV of the positions chosen.
  function kvRead(a, ctx, kvb) {
    if (!a.idx) return kvBytes(a, ctx, kvb);
    return Math.min(kvBytes(a, ctx, kvb),
      a.full * (2 * a.kvHeads * a.headDim * Math.min(ctx, a.idx.budget) + a.idx.heads * a.idx.dim * ctx / a.idx.ratio) * kvb + a.linState);
  }
  // MLA held per head instead of as the shared latent, as an engine without MLA support does.
  function kvExpanded(a, ctx, kvb) {
    if (!a.mla) return 0;
    return a.full * a.heads * (a.mla.nope + a.mla.rope + a.mla.v) * kvb * ctx;
  }

  /* ---------- machines: memory and bandwidth as the vendor states them ---------- */

  var APPLE_M4 = 'https://support.apple.com/en-us/121552', APPLE_M4P = 'https://support.apple.com/en-us/121553';
  var APPLE_MS25 = 'https://support.apple.com/en-us/122211', APPLE_MBP = 'https://www.apple.com/macbook-pro/specs/';
  var NV_CMP = 'https://www.nvidia.com/en-us/geforce/graphics-cards/compare/';
  var MACHINES = [
    { id: 'm4', name: 'Apple M4', unified: true, mem: [16, 24, 32], bw: 120, src: APPLE_M4 },
    { id: 'm4pro', name: 'Apple M4 Pro', unified: true, mem: [24, 48, 64], bw: 273, src: APPLE_M4P },
    { id: 'm4max14', name: 'Apple M4 Max (CPU 14 core)', unified: true, mem: [36], bw: 410, src: APPLE_M4P },
    { id: 'm4max16', name: 'Apple M4 Max (CPU 16 core)', unified: true, mem: [48, 64, 128], bw: 546, src: APPLE_M4P },
    { id: 'm3ultra', name: 'Apple M3 Ultra', unified: true, mem: [96, 256], bw: 819, src: APPLE_MS25 },
    { id: 'm5pro', name: 'Apple M5 Pro', unified: true, mem: [24, 48, 64], bw: 307, src: APPLE_MBP },
    { id: 'm5max32', name: 'Apple M5 Max (GPU 32 core)', unified: true, mem: [36], bw: 460, src: APPLE_MBP },
    { id: 'm5max40', name: 'Apple M5 Max (GPU 40 core)', unified: true, mem: [48, 64, 128], bw: 614, src: APPLE_MBP },
    { id: 'm5ultra', name: 'Apple M5 Ultra', unified: true, mem: [96, 256, 512], bw: 1200, src: 'https://www.apple.com/mac-studio/specs/' },
    { id: 'm6-16', name: 'Apple M6 (16 GB)', unified: true, mem: [16], bw: 153, src: APPLE_MBP },
    { id: 'm6', name: 'Apple M6 (24-32 GB)', unified: true, mem: [24, 32], bw: 170, src: APPLE_MBP },
    { id: 'spark', name: 'NVIDIA DGX Spark', unified: true, mem: [64, 128], bw: 273, src: 'https://www.nvidia.com/en-us/products/workstations/dgx-spark/' },
    { id: 'rtx5060ti', name: 'NVIDIA RTX 5060 Ti 16 GB', unified: false, mem: [16], bw: 448, src: NV_CMP },
    { id: 'rtx5070ti', name: 'NVIDIA RTX 5070 Ti', unified: false, mem: [16], bw: 896, src: NV_CMP },
    { id: 'rtx5080', name: 'NVIDIA RTX 5080', unified: false, mem: [16], bw: 960, src: NV_CMP },
    { id: 'rtx5090', name: 'NVIDIA RTX 5090', unified: false, mem: [32], bw: 1792, src: NV_CMP },
  ];
  // What a model may take of the memory. Unified: Metal's recommendedMaxWorkingSetSize, measured
  // at 74.0% of 16 GB on an Apple M4. A discrete GPU: 85% of its memory, the budget lmget uses.
  // System RAM next to a discrete GPU: 75%, leaving the rest to the system.
  var USE = { unified: 0.74, gpu: 0.85, ram: 0.75 };
  // Starting points for the fields a vendor does not state. RAM: DDR5-5600 on two channels,
  // 5600 MT/s x 8 bytes x 2 = 89.6 GB/s (theoretical). SSD: 2.97 GB/s, measured sequential read
  // on an M1 with 16 GB (llama.cpp discussion #27149); measure yours.
  var DEFAULTS = { ramGB: 64, ramBw: 89.6, ssdBw: 2.97 };

  function machine(id, memGB, extra) {
    var m = null;
    for (var i = 0; i < MACHINES.length; i++) if (MACHINES[i].id === id) m = MACHINES[i];
    extra = extra || {};
    if (!m && !extra.custom) return null;
    var unified = m ? m.unified : !!extra.unified;
    var mem = memGB || (m ? m.mem[0] : 16);
    return {
      id: m ? m.id : 'custom', name: m ? m.name : (extra.name || 'custom'), unified: unified,
      os: m ? (unified && /^Apple/.test(m.name) ? 'mac' : 'pc') : (extra.os || (unified ? 'mac' : 'pc')),
      gpuGB: mem, gpuBw: m ? m.bw : extra.bw, src: m ? m.src : null,
      ramGB: unified ? 0 : (extra.ramGB || DEFAULTS.ramGB), ramBw: unified ? 0 : (extra.ramBw || DEFAULTS.ramBw),
      ssdBw: extra.ssdBw || DEFAULTS.ssdBw,
      gpuUse: extra.gpuUse || (unified ? USE.unified : USE.gpu), ramUse: USE.ram,
    };
  }

  /* ---------- engines and the modes they implement ---------- */

  // An engine with `models` is listed for those only: the ones its documentation names (0: any variant).
  var QWEN4 = 'Qwen/Qwen4-35B-A3B', INKLING = 'thinkingmachines/Inkling-2-Mini';
  var ENGINES = [
    { id: 'llamacpp', name: 'llama.cpp', fmt: ['gguf'], os: ['mac', 'pc'],
      modes: { resident: '-ngl all', layers: '-ngl N', 'experts-ram': '--n-cpu-moe N', mmap: '--load-mode mmap' },
      kv: { f16: '', q8: '-ctk q8_0 -ctv q8_0', q4: '-ctk q4_0 -ctv q4_0' },
      src: 'https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md' },
    { id: 'mlx', name: 'mlx-lm / oMLX', fmt: ['mlx'], os: ['mac'], modes: { resident: '' },
      not: [INKLING], kv16: [QWEN4],
      kv: { f16: '', q8: '--kv-bits 8', q4: '--kv-bits 4' }, src: 'https://github.com/ml-explore/mlx-lm' },
    // Splash: the model families of its README table, each with a trained draft; INT8 KV by default.
    // It streams the experts of one Qwen4 file from the SSD on Macs from 24 GB (docs/performance.md).
    { id: 'splash', name: 'Splash', fmt: ['gguf', 'mlx'], os: ['mac'], modes: { resident: '', 'experts-ssd': '' }, spec: true,
      only: { 'experts-ssd': { model: QWEN4, quant: 'UD-Q4_K_M', minGB: 24 } },
      models: { 'Qwen/Qwen4-35B-A3B': ['UD-Q4_K_M', '4bit'], 'thinkingmachines/Inkling-2-Mini': ['UD-Q4_K_M', 'UD-IQ3_XXS', '4bit'], 'Qwen/Qwen3.8-27B': 0, 'Qwen/Qwen3.6-35B-A3B': 0, 'Qwen/Qwen3.5-122B-A10B': 0 },
      kv: { f16: '--kv-format bf16', q8: '' }, src: 'https://github.com/incoai/splash' },
    // Strata: all experts in RAM and the busiest on the GPU; on a Mac the two are one memory. Only
    // the packs its README documents for the model.
    { id: 'strata', name: 'Strata', fmt: ['gguf'], os: ['mac', 'pc'], modes: { resident: '', 'experts-ram': '' },
      osModes: { mac: ['resident'], pc: ['experts-ram'] },
      models: { 'Qwen/Qwen3.6-35B-A3B': ['UD-Q4_K_XL', 'UD-Q6_K_XL', 'Q8_0'], 'Qwen/Qwen4-35B-A3B': ['UD-Q4_K_XL', 'UD-IQ4_XS', 'UD-IQ3_XXS'],
        'thinkingmachines/Inkling-2-Mini': ['UD-Q4_K_XL'] },
      src: 'https://github.com/Niko1221/Strata/blob/main/docs/HOW_IT_WORKS.md' },
    // colibri: the GGUF architectures of its docs/gguf.md; its import refuses the others.
    { id: 'colibri', name: 'colibri', fmt: ['gguf'], os: ['mac', 'pc'], modes: { 'experts-ssd': '' },
      models: { 'Qwen/Qwen3-30B-A3B-Instruct-2507': 0, 'Qwen/Qwen3.5-122B-A10B': 0, 'Qwen/Qwen3.6-35B-A3B': 0, 'Qwen/Qwen4-35B-A3B': 0, 'thinkingmachines/Inkling-2-Mini': 0 },
      src: 'https://github.com/JustVugg/colibri/blob/main/docs/gguf.md' },
    // SGLang: the two models its development branch runs; neither is in the catalog yet.
    { id: 'sglang', name: 'SGLang Expert Pack', fmt: ['gguf'], os: ['pc'], modes: { 'experts-ssd': '--load-format expert_pack' },
      models: { 'deepseek-ai/DeepSeek-V4-Flash-0731': 0, 'moonshotai/Kimi-K3': 0 }, dev: true, src: 'https://www.lmsys.org/blog/2026-08-29-sglang-ssd-expert-pack/' },
  ];

  // The engines that run this variant in this mode on this machine with this KV precision. An
  // engine whose documentation names no KV option is listed for 16-bit KV only.
  function enginesFor(mode, variant, m, modelId, kvType) {
    var out = [], kv = kvType || 'f16';
    for (var i = 0; i < ENGINES.length; i++) {
      var e = ENGINES[i];
      if (!(mode in e.modes) || e.os.indexOf(m.os) === -1 || e.fmt.indexOf(variant.fmt) === -1) continue;
      if (e.osModes && e.osModes[m.os].indexOf(mode) === -1) continue;
      if (e.not && e.not.indexOf(modelId) !== -1) continue;
      var o = e.only && e.only[mode];
      if (o && (o.model !== modelId || o.quant !== variant.quant || m.gpuGB < o.minGB)) continue;
      if (kv !== 'f16' && e.kv16 && e.kv16.indexOf(modelId) !== -1) continue;
      if (e.models) {
        var q = e.models[modelId];
        if (q === undefined || (q && q.indexOf(variant.quant) === -1)) continue;
      }
      if (e.kv ? !(kv in e.kv) : kv !== 'f16') continue;
      var flag = [e.modes[mode], e.kv ? e.kv[kv] : ''].filter(Boolean).join(' ');
      out.push({ id: e.id, name: e.name, flag: flag, spec: !!e.spec, dev: !!e.dev, src: e.src });
    }
    return out;
  }

  /* ---------- placement and the decode ceiling ---------- */

  function clamp(x) { return x < 0 ? 0 : (x > 1 ? 1 : x); }

  // llama.cpp leaves an n-gram table over 4 GiB on the disk and reads the rows it needs (--lazy-mode
  // auto); mlx-lm loads it with the rest.
  var LAZY = 4 * GIB;

  // For a catalog model, one of its variants, a machine, a context and a KV precision: where every
  // byte lives in each mode and the decode ceiling. Fractions assume uniform use: the share of
  // the active weights a token reads from a tier is the share of the weights stored there.
  function llmPlan(model, variant, m, ctx, kvType) {
    var a = model.arch || llmArch(model.config);
    if (!a || a.error) return { error: a ? a.error : 'config', arch: a };
    var kvb = KV_TYPES[kvType] || KV_TYPES.f16;
    var W = variant.bytes, E = variant.expertBytes || 0, M = variant.mtpBytes || 0;
    // T: the n-gram table, stored but not read whole; its few rows per token are not counted. S: the
    // part of it on the disk in every mode; the rest of the plan places W, the weights without S.
    var T = variant.lookupBytes || 0, S = variant.fmt === 'gguf' && T > LAZY ? T : 0;
    W -= S;
    // Repeated layers are stored once and read once per pass.
    var again = a.loop ? a.loop.passes - 1 : 0;
    var D = W - E, Dr = D - M - (T - S) + again * (variant.loopBytes || 0);
    var A = a.moe && E ? (E + again * (variant.loopExpertBytes || 0)) * a.moe.active / a.moe.experts : 0;
    var R = Dr + A;
    var KV = kvBytes(a, ctx, kvb), KVr = kvRead(a, ctx, kvb);
    var gpu = m.gpuGB * GIB * m.gpuUse, ram = m.unified ? 0 : m.ramGB * GIB * m.ramUse;
    var bg = m.gpuBw * GB, br = (m.ramBw || 0) * GB, bs = m.ssdBw * GB;
    var rows = [];
    function add(mode, fits, g, r, s, t) {
      rows.push({ mode: mode, fits: !!fits, gpu: g, ram: r, ssd: s + S, tps: t > 0 ? 1 / t : 0, engines: enginesFor(mode, variant, m, model.id, kvType) });
    }
    // A mode is listed only when it moves something out of GPU memory: when the model fits there,
    // every other mode would place it the same way. The SSD modes appear when the SSD is read.
    var whole = W + KV <= gpu;
    add('resident', whole, W + KV, 0, 0, (R + KVr) / bg);
    if (!m.unified && !whole) {
      var f = clamp((gpu - KV) / W);
      add('layers', KV < gpu && (1 - f) * W <= ram, f * W + KV, (1 - f) * W, 0, (f * R + KVr) / bg + (1 - f) * R / br);
      if (A) {
        var g = clamp((gpu - D - KV) / E);
        add('experts-ram', D + KV <= gpu && (1 - g) * E <= ram, D + KV + g * E, (1 - g) * E, 0, (Dr + KVr + g * A) / bg + (1 - g) * A / br);
      }
    }
    if (A && !whole) {
      var hg = clamp((gpu - D - KV) / E), hr = m.unified ? 0 : Math.min(clamp(ram / E), 1 - hg), hs = 1 - hg - hr;
      if (hs > 0) add('experts-ssd', D + KV <= gpu, D + KV + hg * E, hr * E, hs * E, (Dr + KVr + hg * A) / bg + (hr ? hr * A / br : 0) + hs * A / bs);
    }
    var mg = clamp((gpu - KV) / W), mr = m.unified ? 0 : Math.min(clamp(ram / W), 1 - mg), ms = 1 - mg - mr;
    if (!whole && ms > 0) add('mmap', KV < gpu, mg * W + KV, mr * W, ms * W, (mg * R + KVr) / bg + (mr ? mr * R / br : 0) + ms * R / bs);
    // The best way to run it: all in memory when it fits and an engine does it, else the fastest
    // mode that fits and that some engine implements.
    var best = null;
    if (rows[0].fits && rows[0].engines.length) best = rows[0];
    else rows.slice(1).forEach(function (r) { if (r.fits && r.engines.length && (!best || r.tps > best.tps)) best = r; });
    return { arch: a, weights: W + S, experts: E, dense: D, table: T, tableOnDisk: S, readPerToken: R, kv: KV, kvRead: KVr, kvPerToken: kvPerToken(a, kvb),
      kvExpanded: kvExpanded(a, ctx, kvb), usable: gpu, rows: rows, best: best };
  }

  function lmgetCmd(v, to) {
    return 'lmget ' + v.repo + (v.include ? " --include '" + v.include + "'" : '') + (to ? ' --to ' + to : '');
  }

  function catalog() { return FT.LLM_CATALOG || []; }
  function model(id) {
    var c = catalog();
    for (var i = 0; i < c.length; i++) if (c[i].id === id) return c[i];
    return null;
  }
  function shortName(id) { return String(id).split('/').pop(); }

  /* ---------- text ---------- */

  var TXT = {
    it: {
      mode: { resident: 'Tutto in memoria GPU', resident_u: 'Tutto in memoria unificata', layers: 'Layer divisi tra GPU e RAM',
        'experts-ram': 'Esperti in RAM, il resto in GPU', 'experts-ssd': "Esperti letti dall'SSD", mmap: "mmap: quello che non entra lo legge dall'SSD" },
      attn: { gqa: 'GQA' }, latent: 'latente condiviso',
      kind: { gqa: 'GQA', mla: 'MLA', hybrid: 'ibrida', sliding: 'finestra scorrevole', dense: 'densa', moe: 'MoE' },
      weights: 'Pesi', kv: 'KV cache', total: 'Totale', ctx: 'contesto', perTok: 'per token', state: 'stato fisso', loopL: 'layer {s}-{e} ripetuti {n} volte', tbl: 'n-gram',
      measured: 'misurati sui file', est: 'stima da', bpw: 'bit per peso', machine: 'Macchina', how: 'Come gira',
      mem: 'Memoria', ceiling: 'tetto teorico', none: 'non entra', fixed: 'fisso', kvByCtx: 'KV cache per contesto',
      moe: '{n} esperti, {k} attivi per token', layers: 'layer', fullL: 'con attenzione piena', slidL: 'a finestra di', linL: 'lineari',
      download: 'Scarica', ceilNote: 'Tetto teorico di decodifica: banda di memoria divisa per i byte che un token legge (pesi attivi e KV cache). Non conta il calcolo né la decodifica speculativa, che può superarlo.',
      floorNote: 'I totali non contano i buffer di calcolo del motore.',
      nTblDisk: 'Tabella n-gram: {g} dei pesi. Un token ne legge poche righe, quindi occupa spazio ma non entra nel tetto. llama.cpp la lascia su disco (`--lazy-mode auto`, oltre 4 GiB): qui è contata sull\'SSD, non in memoria.',
      nTblMem: 'Tabella n-gram: {g} dei pesi. Un token ne legge poche righe, quindi occupa spazio ma non entra nel tetto. mlx-lm la carica in memoria con il resto: qui è contata lì. Splash la legge dall\'SSD e usa meno memoria.',
      nIdx: 'Attenzione sparsa: la KV cache occupa {k}, ma un token ne legge {r}, cioè le chiavi dell\'indice e al massimo {b} posizioni.',
      nLoop: 'I layer {s}-{e} girano {n} volte per token con gli stessi pesi: occupano memoria una volta, il tetto li conta {n} volte e ogni passaggio ha la sua KV cache.',
      tool: 'Calcolatore completo, con le macchine e i motori: [/tools/calcolatore-vram-llm/](/tools/calcolatore-vram-llm/)',
      genericKv: "KV cache: dipende dall'architettura. Allo stesso contesto, nel catalogo:",
      genericAsk: 'Incolla il `config.json` del modello per la KV esatta, o scegli un modello del catalogo nel calcolatore.',
      cfgTitle: 'config.json', cfgNoWeights: 'I pesi non sono nel config: scegli una variante nel calcolatore per vedere dove sta il modello e quanto va veloce.',
      uncounted: "Questa architettura ha una cache che il calcolatore non conta ancora",
      fieldsMissing: 'Il config non ha i campi che servono (num_hidden_layers, hidden_size, num_attention_heads).',
      expanded: 'Un motore che espande MLA per testa userebbe', at: 'a', vram: 'VRAM LLM',
      page: {
        fit: 'Entra tutto in memoria', alt: 'Non entra tutto in memoria. Il modo più veloce che gira:', none: 'Con questi parametri non gira su questa macchina',
        usable: 'Memoria usabile dal modello', of: 'di', mode: 'Modo', fits: 'Entra', gpu: 'GPU / unificata', ram: 'RAM', ssd: 'SSD',
        tps: 'Tetto tok/s', engines: 'Motori', yes: 'sì', no: 'no', noEngine: 'nessun motore nel catalogo',
        dev: 'ramo di sviluppo', spec: 'decodifica speculativa: può superare il tetto', expanded: 'Un motore che espande MLA per testa: KV',
        cmds: 'Scarica la variante con lmget', cmdHf: 'llama.cpp e mlx-lm (cache di Hugging Face)', cmdLms: 'LM Studio', cmdOmlx: 'oMLX',
        assumptions: 'Ipotesi', sources: 'Fonti', read: 'letto da Hugging Face il', commit: 'commit',
        a1: 'Memoria usabile: 74% della memoria unificata (il limite di Metal misurato su un Apple M4 da 16 GB, usato anche per le altre macchine a memoria unificata), 85% della VRAM di una GPU (come lmget), 75% della RAM di sistema.',
        a2: 'Tetto di velocità: un token legge una volta i pesi attivi e la KV cache. La quota letta da RAM o SSD è la quota dei pesi che sta lì (routing uniforme); una cache di esperti che impara fa meglio, SGLang ha misurato il 46-54% di esperti già in cache.',
        a3: 'Non conta il calcolo, i trasferimenti PCIe, i buffer del motore né la decodifica speculativa (Splash, MTP), che può superare il tetto.',
        a4: 'Banda RAM: DDR5-5600 su due canali sono 89,6 GB/s teorici. SSD: 2,97 GB/s misurati in lettura sequenziale su un M1 da 16 GB; misura il tuo.',
        refused: 'Non ancora nel catalogo', custom: 'Altra macchina (inserisci)', copy: 'Copia risultato', share: 'Condividi link',
        cfgEmpty: 'Incolla un config.json per vedere architettura e KV cache esatta.', cfgBad: 'Non è un config.json valido.',
        machine: 'Macchina', weights: 'Pesi', kvAt: 'KV cache a', total: 'Totale',
        fmtNo: 'Entra in memoria, ma nessun motore del catalogo esegue questa variante su questa macchina: scegli una variante GGUF.',
        ramUse: 'RAM usabile', ceilAt: 'tetto', variant: 'Variante', engineSrc: 'Motori', modelSrc: 'Modello', machSrc: 'Banda e memoria',
        maxCtx: 'Contesto massimo del modello',
      },
    },
    en: {
      mode: { resident: 'All in GPU memory', resident_u: 'All in unified memory', layers: 'Layers split between GPU and RAM',
        'experts-ram': 'Experts in RAM, the rest on the GPU', 'experts-ssd': 'Experts read from the SSD', mmap: 'mmap: what does not fit is read from the SSD' },
      attn: { gqa: 'GQA' }, latent: 'shared latent',
      kind: { gqa: 'GQA', mla: 'MLA', hybrid: 'hybrid', sliding: 'sliding window', dense: 'dense', moe: 'MoE' },
      weights: 'Weights', kv: 'KV cache', total: 'Total', ctx: 'context', perTok: 'per token', state: 'fixed state', loopL: 'layers {s}-{e} run {n} times', tbl: 'n-gram',
      measured: 'measured on the files', est: 'estimated from', bpw: 'bits per weight', machine: 'Machine', how: 'How it runs',
      mem: 'Memory', ceiling: 'theoretical ceiling', none: 'does not fit', fixed: 'fixed', kvByCtx: 'KV cache by context',
      moe: '{n} experts, {k} active per token', layers: 'layers', fullL: 'with full attention', slidL: 'with a window of', linL: 'linear',
      download: 'Download', ceilNote: 'Theoretical decode ceiling: memory bandwidth divided by the bytes a token reads (active weights and KV cache). It counts no compute and no speculative decoding, which can exceed it.',
      floorNote: "The totals do not count the engine's compute buffers.",
      nTblDisk: 'N-gram table: {g} of the weights. A token reads a few rows of it, so it takes space but is not in the ceiling. llama.cpp leaves it on the disk (`--lazy-mode auto`, over 4 GiB): here it is counted on the SSD, not in memory.',
      nTblMem: 'N-gram table: {g} of the weights. A token reads a few rows of it, so it takes space but is not in the ceiling. mlx-lm loads it in memory with the rest: here it is counted there. Splash reads it from the SSD and uses less memory.',
      nIdx: 'Sparse attention: the KV cache takes {k}, but a token reads {r} of it, the index keys and at most {b} positions.',
      nLoop: 'Layers {s}-{e} run {n} times per token with the same weights: they take memory once, the ceiling counts them {n} times and every pass has its own KV cache.',
      tool: 'Full calculator, with machines and engines: [/en/tools/calcolatore-vram-llm/](/en/tools/calcolatore-vram-llm/)',
      genericKv: 'KV cache: it depends on the architecture. At the same context, in the catalog:',
      genericAsk: "Paste the model's `config.json` for the exact KV cache, or pick a catalog model in the calculator.",
      cfgTitle: 'config.json', cfgNoWeights: 'The weights are not in the config: pick a variant in the calculator to see where the model fits and how fast it runs.',
      uncounted: 'This architecture keeps a cache the calculator does not count yet',
      fieldsMissing: 'The config lacks the fields needed (num_hidden_layers, hidden_size, num_attention_heads).',
      expanded: 'An engine that expands MLA per head would use', at: 'at', vram: 'LLM VRAM',
      page: {
        fit: 'It all fits in memory', alt: 'It does not all fit in memory. The fastest mode that runs:', none: 'With these settings it does not run on this machine',
        usable: 'Memory the model may use', of: 'of', mode: 'Mode', fits: 'Fits', gpu: 'GPU / unified', ram: 'RAM', ssd: 'SSD',
        tps: 'Ceiling tok/s', engines: 'Engines', yes: 'yes', no: 'no', noEngine: 'no engine in the catalog',
        dev: 'development branch', spec: 'speculative decoding: can exceed the ceiling', expanded: 'An engine that expands MLA per head: KV',
        cmds: 'Download the variant with lmget', cmdHf: 'llama.cpp and mlx-lm (Hugging Face cache)', cmdLms: 'LM Studio', cmdOmlx: 'oMLX',
        assumptions: 'Assumptions', sources: 'Sources', read: 'read from Hugging Face on', commit: 'commit',
        a1: 'Usable memory: 74% of unified memory (the Metal limit measured on a 16 GB Apple M4, also used for the other unified-memory machines), 85% of a GPU\'s VRAM (as lmget), 75% of system RAM.',
        a2: 'Speed ceiling: a token reads the active weights and the KV cache once. The share read from RAM or SSD is the share of the weights stored there (uniform routing); an expert cache that learns does better, SGLang measured 46-54% of experts already cached.',
        a3: 'It counts no compute, no PCIe transfers, no engine buffers and no speculative decoding (Splash, MTP), which can exceed the ceiling.',
        a4: 'RAM bandwidth: DDR5-5600 on two channels is 89.6 GB/s theoretical. SSD: 2.97 GB/s measured in sequential reads on a 16 GB M1; measure yours.',
        refused: 'Not in the catalog yet', custom: 'Other machine (enter it)', copy: 'Copy result', share: 'Share link',
        cfgEmpty: 'Paste a config.json to see the architecture and the exact KV cache.', cfgBad: 'This is not a valid config.json.',
        machine: 'Machine', weights: 'Weights', kvAt: 'KV cache at', total: 'Total',
        fmtNo: 'It fits in memory, but no engine in the catalog runs this variant on this machine: pick a GGUF variant.',
        ramUse: 'Usable RAM', ceilAt: 'ceiling', variant: 'Variant', engineSrc: 'Engines', modelSrc: 'Model', machSrc: 'Bandwidth and memory',
        maxCtx: "The model's maximum context",
      },
    },
  };

  function fmtGB(b) { var g = b / GB; return (g >= 100 ? g.toFixed(0) : g.toFixed(1)) + ' GB'; }
  function fmtBytes(b) { return b >= GB ? fmtGB(b) : (b >= 1e6 ? (b / 1e6).toFixed(b >= 1e8 ? 0 : 1) + ' MB' : (b / 1e3).toFixed(1) + ' KB'); }
  function fmtTps(t) { return t >= 10 ? String(Math.round(t)) : t.toFixed(1); }
  function fmtCtx(n) { return n >= 1024 ? Math.round(n / 1024) + 'k' : String(n); }

  function fill(t, o) { return t.replace(/\{(\w+)\}/g, function (_, k) { return o[k]; }); }

  // What a plan does not show by itself: an n-gram table, an indexer, repeated layers.
  function planNotes(p, lang) {
    var L = TXT[lang === 'en' ? 'en' : 'it'], a = p.arch, out = [];
    if (p.table) out.push(fill(p.tableOnDisk ? L.nTblDisk : L.nTblMem, { g: fmtGB(p.table) }));
    if (p.kvRead < p.kv) out.push(fill(L.nIdx, { k: fmtBytes(p.kv), r: fmtBytes(p.kvRead), b: a.idx.budget }));
    if (a.loop) out.push(fill(L.nLoop, { s: a.loop.start + 1, e: a.loop.end, n: a.loop.passes }));
    return out;
  }

  function archLine(a, L) {
    var parts = [];
    if (a.mla) parts.push(a.full + ' ' + L.layers + ' ' + L.kind.mla + ' (' + L.latent + ' ' + a.mla.rank + '+' + a.mla.rope + ')');
    else {
      if (a.full) parts.push(a.full + ' ' + L.layers + ' ' + L.fullL + ' (' + L.attn.gqa + ' ' + a.kvHeads + '×' + a.headDim + ')');
      if (a.sliding) parts.push(a.sliding + ' ' + L.slidL + ' ' + a.window);
      if (a.linear) parts.push(a.linear + ' ' + L.linL);
    }
    if (a.loop) parts.push(fill(L.loopL, { s: a.loop.start + 1, e: a.loop.end, n: a.loop.passes }));
    if (a.moe) parts.push(L.moe.replace('{n}', a.moe.experts).replace('{k}', a.moe.active));
    return parts.join(' · ');
  }

  function attnKind(a, L) { return a.mla ? L.kind.mla : a.linear ? L.kind.hybrid : a.sliding ? L.kind.sliding : L.kind.gqa; }

  // One line for a model menu: name, parameters, dense or MoE, attention.
  function describe(mdl, lang) {
    var L = TXT[lang === 'en' ? 'en' : 'it'];
    var a = llmArch(mdl.config);
    function bn(n) { return (n / 1e9 >= 100 ? Math.round(n / 1e9) : (n / 1e9).toFixed(1)) + 'B'; }
    var p = mdl.params ? ' · ' + bn(mdl.params - (a.tableParams || 0)) + (a.tableParams ? ' + ' + bn(a.tableParams) + ' ' + L.tbl : '') : '';
    return shortName(mdl.id) + p + ' · ' + (a.moe ? L.kind.moe + ' ' + a.moe.active + '/' + a.moe.experts : L.kind.dense) + ', ' + attnKind(a, L);
  }

  // Reference machines for the chat: the measured Mac in this project and common points above it.
  var REF = [['m4', 16], ['m4pro', 24], ['m4pro', 48], ['m4max16', 128], ['rtx5090', 32], ['spark', 128]];

  function planMd(mdl, v, ctx, kvType, lang) {
    var L = TXT[lang === 'en' ? 'en' : 'it'];
    var a = llmArch(mdl.config);
    var md = '**' + L.vram + ': `' + shortName(mdl.id) + '` · `' + v.quant + '` (' + v.repo + ') · ' + L.ctx + ' `' + fmtCtx(ctx) + '` · KV ' + (kvType === 'f16' ? '16 bit' : kvType === 'q8' ? '8 bit' : '4 bit') + '**\n\n';
    var p0 = llmPlan(mdl, v, machine('m4', 16), ctx, kvType);
    md += '- **' + L.weights + ':** `' + fmtGB(v.bytes) + '` (' + L.measured + ')\n';
    md += '- **' + L.kv + ' ' + fmtCtx(ctx) + ':** `' + fmtBytes(p0.kv) + '` · ' + archLine(a, L) + '\n';
    md += '- **' + L.total + ':** **`' + fmtGB(v.bytes + p0.kv) + '`**. ' + L.floorNote + '\n\n';
    // A list, not a table: the chat renders paragraphs, lists and code, not markdown tables.
    md += '**' + L.how + '** (' + L.ceiling + '):\n\n';
    for (var i = 0; i < REF.length; i++) {
      var m = machine(REF[i][0], REF[i][1]);
      var p = llmPlan(mdl, v, m, ctx, kvType);
      var label = m.name + ' ' + m.gpuGB + ' GB' + (m.unified ? '' : ' + RAM ' + m.ramGB + ' GB');
      if (!p.best) { md += '- ' + label + ': ' + L.none + '\n'; continue; }
      var mode = p.best.mode === 'resident' && m.unified ? L.mode.resident_u : L.mode[p.best.mode];
      md += '- ' + label + ': ' + mode + ', ~' + fmtTps(p.best.tps) + ' tok/s\n';
    }
    var notes = planNotes(p0, lang);
    if (notes.length) md += '\n- ' + notes.join('\n- ') + '\n';
    md += '\n' + L.download + ': `' + lmgetCmd(v) + '`\n\n' + L.ceilNote + '\n\n' + L.tool;
    return md;
  }

  // Variant for a quantization the user typed: 4-bit picks Q4_K_M / UD-Q4_K_M / MLX 4bit, 8-bit Q8_0;
  // another width picks its own variant when the catalog has one.
  function pickVariant(mdl, q) {
    var want = /8/.test(q) ? 8 : /16|f16|bf16/.test(q) ? 16 : 4;
    var vs = mdl.variants, i, w = /^q?([2356])/.exec(q);
    if (w) for (i = 0; i < vs.length; i++) if (new RegExp('Q' + w[1] + '_|^' + w[1] + 'bit').test(vs[i].quant)) return vs[i];
    for (i = 0; i < vs.length; i++) if (vs[i].fmt === 'gguf' && (want === 8 ? /Q8/i.test(vs[i].quant) : want === 4 ? /Q4/i.test(vs[i].quant) : /F16|BF16/i.test(vs[i].quant))) return vs[i];
    for (i = 0; i < vs.length; i++) if (vs[i].fmt === 'mlx' && new RegExp(want + 'bit').test(vs[i].quant)) return vs[i];
    return vs[0];
  }

  // A catalog model the text names: its family word and its size ("qwen 32b", "gpt-oss 120b").
  // A version typed after the family ("qwen3.6 35b", "gemma 4 31b") must be the model's. Without one,
  // the newest of the same family and size; two matches are none.
  function findModel(t, params) {
    var s = String(t).toLowerCase();
    var hits = catalog().filter(function (mdl) {
      var n = shortName(mdl.id).toLowerCase();
      var fam = n.split(/[-.\d]/)[0];
      if (!fam || s.indexOf(fam) === -1) return false;
      var size = /(\d+(?:\.\d+)?)b(?![a-z])/.exec(n.replace(/-a\d+(?:\.\d+)?b/, ''));
      if (!size || parseFloat(size[1]) !== params) return false;
      var typed = new RegExp(fam + '[ -]?(\\d+(?:\\.\\d+)?)(?![\\d.b]|\\s*b\\b)').exec(s);
      return !typed || typed[1] === ownVersion(n, fam);
    });
    if (hits.length > 1) {
      var top = Math.max.apply(null, hits.map(function (m) { return version(m); }));
      hits = hits.filter(function (m) { return version(m) === top; });
    }
    return hits.length === 1 ? hits[0] : null;
  }
  // The version in a lower-case model name: "qwen3.6-35b-a3b" 3.6, "gemma-4-31b-it" 4, "llama-70b" none.
  function ownVersion(n, fam) { var m = /^-?(\d+(?:\.\d+)?)(?![\d.]*b)/.exec(n.slice(fam.length)); return m ? m[1] : null; }
  function version(mdl) { var n = shortName(mdl.id).toLowerCase(); return parseFloat(ownVersion(n, n.split(/[-.\d]/)[0])) || 0; }

  // A request that is only a model, a quantization and maybe a context, with no size: the name must
  // be a catalog name without its size ("inkling 2 mini q4", "qwen4 q4 32k") and fit one model only.
  function findNamed(t) {
    var m = /^(?:vram |ram |llm )*([a-z][a-z0-9. -]*?) ((?:ud-)?i?q\d\S*|\d+ ?-?bit|int[48]|b?f16)(?: \d+k)?$/.exec(String(t).toLowerCase().trim().replace(/\s+/g, ' '));
    if (!m) return null;
    function key(n) { return n.replace(/[\s-]+/g, ''); }
    var want = key(m[1]);
    var hits = catalog().filter(function (mdl) { return key(shortName(mdl.id).toLowerCase().replace(/-a?\d+(?:\.\d+)?b(?=-|$)/g, '').replace(/-(?:it|instruct)(?:-\d+)?$/, '')) === want; });
    return hits.length === 1 ? hits[0] : null;
  }

  var BPW = {
    q2: 2.6, q2_k: 2.6, q2_k_s: 2.5, q2_k_l: 2.8, q3: 3.4, q3_k: 3.4, q3_k_s: 3.4, q3_k_m: 3.5, q3_k_l: 3.9,
    q4: 4.5, q4_0: 4.5, q4_k: 4.8, q4_k_m: 4.8, q4_k_s: 4.6, q4_k_l: 5.0, int4: 4.5, '4bit': 4.5,
    q5: 5.5, q5_0: 5.5, q5_k: 5.7, q5_k_m: 5.7, q5_k_s: 5.5, q5_k_l: 5.9, q6: 6.6, q6_k: 6.6, '6bit': 6.6, q7: 7.5,
    q8: 8.5, q8_0: 8.5, int8: 8.5, '8bit': 8.5, fp16: 16.0, bf16: 16.0, '16bit': 16.0, fp32: 32.0,
  };

  // Free text such as "qwen 32b q4 16k": the catalog model when one is named, else the weights
  // from parameters x bits per weight and the KV cache left to the config.
  function calcLlmVram(raw) {
    var s = String(raw).trim();
    var pm = s.match(/\b(\d+(?:[.,]\d+)?)\s*b\b/i);
    var qm = s.match(/\b(q[2-8](?:_k(?:_[sml])?|_0)?|fp16|bf16|fp32|int4|int8|4\s*-?\s*bit|6\s*-?\s*bit|8\s*-?\s*bit|16\s*-?\s*bit)\b/i);
    var named = pm ? null : findNamed(s);
    if (!qm || !(pm || named)) return null;
    var params = named ? Math.round(named.params / 1e8) / 10 : parseFloat(pm[1].replace(',', '.'));
    if (!(params >= 0.5 && params <= 2000)) return null;
    var qRaw = qm[1].toLowerCase().replace(/[\s-]+/g, '');
    var bpw = BPW[qRaw] || 4.8;
    var cm = s.match(/\b(2|4|8|16|32|64|128|256)k\b/i);
    var ctxK = cm ? parseInt(cm[1], 10) : 8;
    var mdl = named || findModel(s, params);
    var r = { params: params, quant: qm[1].toUpperCase().replace(/\s+/g, ''), bpw: bpw, ctxK: ctxK, model: mdl ? mdl.id : null, named: !!named,
      weightsGb: params * bpw / 8, kvGb: null, totalGb: null };
    if (mdl) {
      var v = pickVariant(mdl, qRaw);
      var p = llmPlan(mdl, v, machine('m4', 16), ctxK * 1024, 'f16');
      r.variant = v; r.weightsGb = v.bytes / GB; r.kvGb = p.kv / GB; r.totalGb = r.weightsGb + r.kvGb;
    }
    return r;
  }

  function llmVramMd(r, lang) {
    var L = TXT[lang === 'en' ? 'en' : 'it'];
    if (r.model) return planMd(model(r.model), r.variant, r.ctxK * 1024, 'f16', lang);
    var md = '**' + L.vram + ': `' + r.params + 'B` · `' + r.quant + '` · ' + L.ctx + ' `' + r.ctxK + 'k`**\n\n';
    md += '- **' + L.weights + ':** `~' + r.weightsGb.toFixed(1) + ' GB` (' + L.est + ' ' + r.bpw + ' ' + L.bpw + ')\n';
    md += '- ' + L.genericKv + '\n';
    var ctx = r.ctxK * 1024;
    ['Qwen/Qwen4-35B-A3B', 'Qwen/Qwen3-32B', 'Qwen/Qwen3.8-27B', 'openai/gpt-oss-120b', 'deepseek-ai/DeepSeek-V3.1'].forEach(function (id) {
      var mdl = model(id);
      if (!mdl) return;
      var a = llmArch(mdl.config);
      md += '  - ' + shortName(id) + ' (' + attnKind(a, L) + '): `' + fmtBytes(kvBytes(a, ctx, 2)) + '`\n';
    });
    md += '\n' + L.genericAsk + '\n\n' + L.tool;
    return md;
  }

  // A pasted config.json: the architecture and the exact cache at common contexts.
  function llmConfigMd(cfg, lang) {
    var L = TXT[lang === 'en' ? 'en' : 'it'];
    var a = llmArch(cfg);
    if (a.error === 'fields') return '**' + L.cfgTitle + '**\n\n' + L.fieldsMissing;
    if (a.error) return '**' + L.cfgTitle + ': `' + (a.type || '?') + '`**\n\n' + L.uncounted + (a.field ? ' (`' + a.field + '`)' : '') + '.';
    var md = '**' + L.cfgTitle + ': `' + a.type + '` · ' + a.layers + ' ' + L.layers + '**\n\n';
    md += '- ' + archLine(a, L) + '\n';
    md += '- **' + L.kv + ' ' + L.perTok + ':** `' + fmtBytes(kvPerToken(a, 2)) + '` (16 bit)';
    if (a.linState) md += ' · ' + L.state + ' `' + fmtBytes(a.linState) + '`';
    md += '\n\n**' + L.kvByCtx + '** (16 bit · 8 bit · 4 bit):\n\n';
    var ctxs = [8192, 32768, 131072];
    if (a.maxCtx > 131072) ctxs.push(a.maxCtx);
    ctxs.forEach(function (n) {
      if (a.maxCtx && n > a.maxCtx) return;
      md += '- ' + fmtCtx(n) + ': `' + fmtBytes(kvBytes(a, n, KV_TYPES.f16)) + '` · `' + fmtBytes(kvBytes(a, n, KV_TYPES.q8)) + '` · `' + fmtBytes(kvBytes(a, n, KV_TYPES.q4)) + '`\n';
    });
    if (a.mla) md += '\n' + L.expanded + ' `' + fmtBytes(kvExpanded(a, 32768, 2)) + '` ' + L.at + ' 32k.\n';
    md += '\n' + L.cfgNoWeights + '\n\n' + L.tool;
    return md;
  }

  function parseConfigText(t) {
    if (t.charAt(0) !== '{' || t.length > 200000) return null;
    if (!/"num_hidden_layers"\s*:/.test(t)) return null;
    try { var j = JSON.parse(t); return j && typeof j === 'object' ? j : null; } catch (_) { return null; }
  }

  FT.register({
    id: 'llm-config', category: 'ai', mode: 'airgap', priority: 90,
    detect: function (t, opts) {
      var cfg = parseConfigText(t);
      if (!cfg) return null;
      var lang = opts && opts.lang === 'en' ? 'en' : 'it';
      var a = llmArch(cfg);
      return { kind: 'llmcfg', lang: lang, answer: llmConfigMd(cfg, lang), suggest: ['quanta-ram-vram-serve-per-un-llm'],
        label: 'config.json ' + (a.type || '') + (a.error ? '' : ' · KV ' + fmtBytes(kvPerToken(a, 2)) + (lang === 'en' ? '/token' : '/token')) };
    },
  });

  FT.register({
    id: 'llm-vram', category: 'ai', mode: 'airgap', priority: 85,
    detect: function (t, opts) {
      if (t.length > 90 || !(/\b\d+(?:[.,]\d+)?\s*b\b/i.test(t) || findNamed(t))) return null;
      if (!/\b(?:q[2-8](?:_k(?:_[sml])?|_0)?|fp16|bf16|fp32|int4|int8|(?:4|6|8|16)\s*-?\s*bit)\b/i.test(t)) return null;
      var r = calcLlmVram(t);
      if (!r) return null;
      var lang = opts && opts.lang === 'en' ? 'en' : 'it';
      var L = TXT[lang];
      return { kind: 'vram', lang: lang, answer: llmVramMd(r, lang), suggest: ['quanta-ram-vram-serve-per-un-llm', 'gguf-vs-mlx-vs-awq-quantizzazione-llm'],
        label: L.vram + ' ' + (r.named ? shortName(r.model) : r.params + 'B') + ' ' + r.quant + (r.totalGb ? ' (~' + r.totalGb.toFixed(1) + ' GB)' : ' (' + L.weights.toLowerCase() + ' ~' + r.weightsGb.toFixed(1) + ' GB)') };
    },
  });

  FT.LLM_KV_TYPES = KV_TYPES;
  FT.LLM_MACHINES = MACHINES;
  FT.LLM_ENGINES = ENGINES;
  FT.LLM_USE = USE;
  FT.LLM_DEFAULTS = DEFAULTS;
  FT.LLM_TXT = TXT;
  FT.llmArch = llmArch;
  FT.llmKvPerToken = kvPerToken;
  FT.llmKvBytes = kvBytes;
  FT.llmKvRead = kvRead;
  FT.llmKvExpanded = kvExpanded;
  FT.llmPlanNotes = planNotes;
  FT.llmMachine = machine;
  FT.llmPlan = llmPlan;
  FT.llmModel = model;
  FT.llmFindModel = findModel;
  FT.llmLmgetCmd = lmgetCmd;
  FT.llmConfigMd = llmConfigMd;
  FT.llmVramMd = llmVramMd;
  FT.calcLlmVram = calcLlmVram;
  FT.llmFmt = { gb: fmtGB, bytes: fmtBytes, tps: fmtTps, ctx: fmtCtx };
  FT.llmDescribe = describe;
  FT.llmArchLine = function (a, lang) { return archLine(a, TXT[lang === 'en' ? 'en' : 'it']); };
  FT.llmShortName = shortName;
})(typeof self !== 'undefined' ? self : this);

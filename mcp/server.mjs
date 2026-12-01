#!/usr/bin/env node
/* FabGPT-FAQ MCP server: the same engine and data as the chat, over stdio.
 *
 * No dependencies, no network, no model. A question the engine is not sure about
 * returns candidates, never an answer, and every answer says whether its
 * references were looked up and when (facts.json).
 *
 *   claude mcp add fabgpt-faq -- node /path/to/fabgpt-faq/mcp/server.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const J = f => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));

// tools.js probes localStorage at load, and Node warns about it on stderr.
process.removeAllListeners('warning');
const TOOLS = require(path.join(ROOT, 'tools.js'));
const index = J('faq-index.json'), guard = J('guard.json'), ground = J('ground.json'), facts = J('facts.json');
const ports = J('ports.json').ports;
const answers = new Map(J('faq.json').entries.map(e => [e.id, e.answers]));
const site = index.config.siteUrl;
const engine = require(path.join(ROOT, 'engine.js')).create();
engine.setData({
  db: index, commands: J('commands.json').cards, dialog: J('dialog.json'), ports,
  ground: ground.entries || ground, tools: TOOLS,
  guard: { id: 'guard/rifiuto', question: 'rifiuto', keywords: guard.phrases, answers: [guard.refusal], suggest: [], kind: 'guard' },
});
const bySlug = new Map(index.entries.map(e => [e.slug, e]));
const byId = new Map(index.entries.map(e => [e.id, e]));

const ref = e => ({ id: e.id, question: e.question, url: `${site}/q/${e.slug}/` });
function full(e) {
  return {
    ...ref(e), answers: answers.get(e.id),
    references: e.fc ? `every checkable reference looked up on ${facts.checked}` : 'nothing in this entry was checked automatically',
    related: (e.suggest || []).map(s => bySlug.get(s)).filter(Boolean).map(ref),
  };
}

const TOOL_DEFS = [
  {
    name: 'ask', description: 'Ask a technical question (security, AI/LLM, Proxmox, self-hosting, Cloudflare, sysadmin). Returns an authored answer, or status "unsure" with candidates to open with get_entry, or "none". Italian works best.',
    inputSchema: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'], additionalProperties: false },
    run: ({ question }) => {
      engine.resetCtx();   // each call stands alone
      let e = engine.match(question);
      if (!e || !engine.isConfident(e, question)) {
        const again = engine.respell(question);
        const e2 = again && engine.match(again);
        if (e2 && engine.isConfident(e2, again)) { e = e2; question = again; }
      }
      if (!e) return { status: 'none' };
      if (e.kind === 'guard') return { status: 'refused', answer: e.answers[0] };
      if (!engine.isConfident(e, question)) {
        const c = (e.slug || e.kind === 'command') ? engine.candidates(e, question, 3) : [];
        return c.length ? { status: 'unsure', candidates: c.map(ref) } : { status: 'none' };
      }
      if (e.slug) return { status: 'answered', ...full(e) };
      if (e.kind === 'command' || e.kind === 'ground') return { status: 'answered', id: e.id, question: e.question, answers: e.answers };
      return { status: 'none' };   // small talk has no use for an agent
    },
  },
  {
    name: 'search', description: 'List entries close to a query, best first, without their text.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 20 } }, required: ['query'], additionalProperties: false },
    run: ({ query, limit }) => {
      const n = Math.min(20, Math.max(1, Math.trunc(Number(limit)) || 8));
      const out = [];
      for (const e of engine.suggest(query, n).concat(engine.rankRRF(query, n).map(h => h.entry))) {
        if (e && e.slug && !out.some(x => x.id === e.id)) out.push(ref(e));
      }
      return { results: out.slice(0, n) };
    },
  },
  {
    name: 'get_entry', description: 'Full text of one entry, by id or slug.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false },
    run: ({ id }) => {
      const e = byId.get(id) || bySlug.get(id);
      if (!e) throw new Error(`no entry with id or slug "${id}"`);
      return full(e);
    },
  },
  {
    name: 'compute', description: 'Deterministic calculators on a pasted value: CIDR, cron, chmod, JWT, Unix timestamp, port, PEM, CSP, SPF/DMARC, compose, systemd unit. Computed locally. Returns status "none" when the input is not recognized.',
    inputSchema: { type: 'object', properties: { input: { type: 'string' } }, required: ['input'], additionalProperties: false },
    run: ({ input }) => {
      const r = TOOLS.detect(input, { ports });
      return r ? { status: 'computed', kind: r.kind, result: r.answer } : { status: 'none' };
    },
  },
];

function handle(msg) {
  const { id, method, params } = msg;
  if (id === undefined) return null;   // notification
  const ok = result => ({ jsonrpc: '2.0', id, result });
  if (method === 'initialize') {
    return ok({
      protocolVersion: (params && params.protocolVersion) || '2025-06-18', capabilities: { tools: {} },
      serverInfo: { name: 'fabgpt-faq', version: '1.0.0' },
    });
  }
  if (method === 'ping') return ok({});
  if (method === 'tools/list') return ok({ tools: TOOL_DEFS.map(({ run, ...t }) => t) });
  if (method === 'tools/call') {
    const t = TOOL_DEFS.find(x => x.name === (params && params.name));
    if (!t) return { jsonrpc: '2.0', id, error: { code: -32602, message: `unknown tool ${params && params.name}` } };
    const args = params.arguments || {};
    try {
      for (const k of t.inputSchema.required) {
        if (typeof args[k] !== 'string' || !args[k].trim()) throw new Error(`"${k}" must be a non-empty string`);
        if (args[k].length > 20000) throw new Error(`"${k}" is longer than 20000 characters`);
      }
      return ok({ content: [{ type: 'text', text: JSON.stringify(t.run(args), null, 1) }] });
    } catch (e) {
      return ok({ isError: true, content: [{ type: 'text', text: e.message }] });
    }
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `method not found: ${method}` } };
}

readline.createInterface({ input: process.stdin }).on('line', line => {
  if (!line.trim()) return;
  let out;
  try { out = handle(JSON.parse(line)); } catch (e) { out = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }; }
  if (out) process.stdout.write(JSON.stringify(out) + '\n');
});

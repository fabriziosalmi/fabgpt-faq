/* Gate T17: the MCP server speaks the protocol and never answers what the engine is unsure about. */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const call = (id, name, args) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
const msgs = [
  { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
  { jsonrpc: '2.0', method: 'notifications/initialized' },
  { jsonrpc: '2.0', id: 2, method: 'tools/list' },
  call(3, 'ask', { question: 'cos è zion' }),
  call(4, 'ask', { question: 'permesso di soggiorno rinnovo' }),
  call(5, 'compute', { input: '10.0.0.0/22' }),
  call(6, 'get_entry', { id: 'nanocode' }),
  call(7, 'search', { query: 'terraform state', limit: 'x' }),
  call(8, 'ask', {}),
  call(9, 'nope', {}),
  { jsonrpc: '2.0', id: 10, method: 'nope' },
];
const p = spawnSync(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'server.mjs')],
  { input: msgs.map(m => JSON.stringify(m)).join('\n') + '\nnot json\n', encoding: 'utf8', timeout: 20000 });
const lines = p.stdout.trim().split('\n').map(l => JSON.parse(l));
const by = new Map(lines.map(l => [l.id, l]));
const res = id => JSON.parse(by.get(id).result.content[0].text);
const checks = [
  ['initialize', by.get(1).result.serverInfo.name === 'fabgpt-faq'],
  ['a notification gets no reply', lines.length === msgs.length],   // 10 requests + 1 parse error
  ['four tools listed', by.get(2).result.tools.map(t => t.name).join() === 'ask,search,get_entry,compute'],
  ['a known question is answered, with its reference status', res(3).status === 'answered' && res(3).id === 'zion' && /looked up on/.test(res(3).references)],
  ['an unsure match returns candidates and no text', res(4).status === 'unsure' && !('answers' in res(4)) && res(4).candidates.length > 0],
  ['compute is exact', res(5).status === 'computed' && res(5).result.includes('10.0.3.255')],
  ['an unknown entry is an error', by.get(6).result.isError === true],
  ['a bad limit falls back to the default', res(7).results.length > 0 && res(7).results.length <= 8],
  ['a missing argument is an error', by.get(8).result.isError === true],
  ['an unknown tool is a protocol error', by.get(9).error.code === -32602],
  ['an unknown method is a protocol error', by.get(10).error.code === -32601],
  ['invalid JSON is a parse error', by.get(null).error.code === -32700],
  ['nothing on stderr', p.stderr === ''],
];
let bad = 0;
for (const [name, ok] of checks) if (!ok) { bad++; console.log('  FAIL', name); }
console.log(`${bad ? 'FAIL' : 'PASS'}  T17 MCP server: ${checks.length - bad}/${checks.length}`);
process.exit(bad ? 1 : 0);

import './isolate.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createClaudeAgent, signAgentTurn, validateAgentInput } from '../src/claudeAgent.js';
import { CLAUDE_DEFAULT_MODEL, createClaudeChat } from '../src/claudeChat.js';
import { withServer, post } from './helpers.js';
import { installNetguard } from '../src/netguard.js';

const guard = installNetguard(); // nothing in this file may leave the machine, whatever the test fakes

const env = { STANDALONE_ENV: '/nonexistent/none.env', ANTHROPIC_API_KEY: ['test', 'only', 'not', 'a', 'credential'].join('-') };
const workspace = [{ path: 'sandbox:/retry.js', content: 'x' }];
const use = (id, name = 'read_file', input = { path: 'sandbox:/retry.js' }) => ({ type: 'tool_use', id, name, input });
const turns = (first, content = 'x') => [{ role: 'user', content: first }, { role: 'assistant', content: [use('toolu_a')] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_a', content }] }];
// Every model turn a browser hands back carries the tag this server gave that reply. The tests stand in for the browser: they tag the turns they build.
const seal = (messages) => messages.map((m) => { try { return m?.role === 'assistant' && Array.isArray(m.content) && !('tag' in m) ? { ...m, tag: signAgentTurn(m.content) } : m; } catch { return m; } });
const body = (messages) => ({ messages: seal(messages), workspace, confirmExternal: true });
const reply = (content, stop) => new Response(JSON.stringify({ type: 'message', role: 'assistant', model: CLAUDE_DEFAULT_MODEL, stop_reason: stop, content }), { status: 200 });

test('review 49.2: the first prompt is checked on every turn, not only the first one', () => {
  assert.ok(validateAgentInput(body(turns('read it'))));
  for (const first of [[{ type: 'image', source: { type: 'url', url: 'https://x.example/a.png' } }], 'x'.repeat(40000), '   ', 7, null]) {
    assert.equal(validateAgentInput(body(turns(first))), null, JSON.stringify(first).slice(0, 60));
  }
});

test('review 49.4: reading a virtual file at the size limit gives a result the server accepts', () => {
  const name = `sandbox:/${'n'.repeat(117)}.js`;
  const result = `Virtual file: ${name}\n${'x'.repeat(6000)}`;
  assert.ok(validateAgentInput(body(turns('read it', result))));
  assert.equal(validateAgentInput(body(turns('read it', 'x'.repeat(7000)))), null);
});

test('review 49.5: there is room to rewrite a whole file, and a reply cut off during a tool request says so', async () => {
  let sent = null;
  const agent = createClaudeAgent({ env, fetchFn: async (_url, init) => { sent = JSON.parse(init.body); return reply([use('toolu_w', 'write_file', { path: 'sandbox:/retry.js' })], 'max_tokens'); } });
  const out = await agent.send('w1', body([{ role: 'user', content: 'rewrite it' }]));
  assert.equal(sent.max_tokens, 4096);
  assert.equal(out.status, 502);
  assert.equal(out.body.error, 'claude_truncated');
  assert.match(out.body.message, /cut off/);
});

test('review 49.9: the text chat and the tool loop share one in-flight request', async () => {
  let release; let calls = 0;
  const held = new Promise((r) => { release = r; });
  const lock = { active: false };
  const chat = createClaudeChat({ env, lock, fetchFn: async () => { calls += 1; await held; throw new Error('held'); } });
  const agent = createClaudeAgent({ env, lock, fetchFn: async () => { calls += 1; throw new Error('should not run'); } });
  const first = chat.send('w1', { messages: [{ role: 'user', content: 'hello' }], confirmExternal: true });
  const second = await agent.send('w2', body([{ role: 'user', content: 'rewrite it' }]));
  assert.equal(second.body.error, 'claude_busy');
  release(); await first;
  assert.equal(calls, 1);
});

test('review 49.9: the app itself wires one lock into both routes', async () => {
  let release; const held = new Promise((r) => { release = r; });
  let reached; const inFlight = new Promise((r) => { reached = r; });
  const real = globalThis.fetch; let upstream = 0;
  globalThis.fetch = async (url, init) => { if (!String(url).startsWith('https://api.anthropic.com')) return real(url, init); upstream += 1; reached(); await held; throw new Error('held'); };
  try {
    await withServer(async (url) => {
      const first = post(url, '/api/claude-chat', { messages: [{ role: 'user', content: 'hello' }], confirmExternal: true });
      await inFlight; // the first request is at the API: only now is the lock certainly taken
      const second = await post(url, '/api/claude-agent', body([{ role: 'user', content: 'rewrite it' }]));
      assert.equal(second.status, 429);
      assert.equal((await second.json()).error, 'claude_busy');
      release(); await first;
    }, { env });
    assert.equal(upstream, 1);
    assert.deepEqual(guard.attempts, []);
  } finally { globalThis.fetch = real; }
});

const ask = async (content, stop) => createClaudeAgent({ env, fetchFn: async () => reply(content, stop) }).send('w-long', body([{ role: 'user', content: 'read it' }]));

test('review 49b.1: a long reply that was paid for is shown, cut with a note, and a too-large write says why', async () => {
  const long = await ask([{ type: 'text', text: 'word '.repeat(1500) }], 'max_tokens');
  assert.equal(long.status, 200);
  assert.equal(long.body.content[0].text.length, 6000);
  assert.match(long.body.content[0].text, /\[cut here by the lab/);
  const big = await ask([use('toolu_big', 'write_file', { path: 'sandbox:/retry.js', content: 'x'.repeat(6500) })], 'tool_use');
  assert.equal(big.status, 502);
  assert.equal(big.body.error, 'claude_too_large');
  assert.match(big.body.message, /Reset/);
});

test('review 49b.2: the cut-off message gives advice the page can act on', async () => {
  const out = await ask([use('toolu_w', 'write_file', { path: 'sandbox:/retry.js' })], 'max_tokens');
  assert.match(out.body.message, /Reset this task/);
});

test('review 49b.3: a blank text block beside a tool request does not throw the request away', async () => {
  const out = await ask([{ type: 'text', text: '\n\n' }, use('toolu_r')], 'tool_use');
  assert.equal(out.status, 200);
  assert.deepEqual(out.body.content, [use('toolu_r')]);
  assert.equal((await ask([{ type: 'text', text: '  ' }], 'end_turn')).status, 502);
});

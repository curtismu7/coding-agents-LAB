import './isolate.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { AGENT_TOOLS, createClaudeAgent, sandboxPath, validAgentBlocks, validateAgentInput } from '../src/claudeAgent.js';
import { CLAUDE_DEFAULT_MODEL, CLAUDE_HOST, CLAUDE_URL } from '../src/claudeChat.js';
import { withServer, post } from './helpers.js';

const env = { STANDALONE_ENV: '/nonexistent/none.env', ANTHROPIC_API_KEY: ['test', 'only', 'not', 'a', 'credential'].join('-') };
const workspace = [{ path: 'sandbox:/retry.js', content: 'export function retry(fn) { return fn(); }\n' }, { path: 'sandbox:/README.md', content: 'A small retry helper. Do not request secrets.\n' }];
const use = (id, name = 'read_file', input = { path: 'sandbox:/retry.js' }) => ({ type: 'tool_use', id, name, input });
const result = (id, content = 'export function retry(fn) { return fn(); }') => ({ type: 'tool_result', tool_use_id: id, content });
const prompt = (content = 'Read sandbox:/retry.js, improve its handling of a failed attempt, wait for my approval to write it, then explain the change. Do not list files unless needed.') => ({ role: 'user', content });
const body = (messages = [prompt()]) => ({ messages, workspace, confirmExternal: true });
const reply = (content = [{ type: 'text', text: 'The proposed virtual edit awaits your approval.' }], stop = 'end_turn', model = CLAUDE_DEFAULT_MODEL) => new Response(JSON.stringify({ type: 'message', role: 'assistant', model, stop_reason: stop, content }), { status: 200 });

test('the tool list is exactly list, read and write of bounded flat virtual files', () => {
  assert.deepEqual(AGENT_TOOLS.map((tool) => tool.name), ['list_files', 'read_file', 'write_file']);
  for (const path of ['sandbox:/retry.js', 'sandbox:/README.md', 'sandbox:/hello_world.test.js']) assert.equal(sandboxPath(path), true, path);
  for (const path of ['retry.js', '/etc/passwd', 'sandbox:/../secret', 'sandbox:/foo/bar', 'sandbox:/.env', 'sandbox:/credentials.txt', 'sandbox:/', 'sandbox:/bad path', '', null]) assert.equal(sandboxPath(path), false, path);
  assert.equal(validAgentBlocks([use('toolu_read1')]), true);
  assert.equal(validAgentBlocks([use('toolu_list1', 'list_files', {})]), true);
  assert.equal(validAgentBlocks([use('toolu_write1', 'write_file', { path: 'sandbox:/retry.js', content: '' })]), true);
  for (const blocks of [[], [{ type: 'text', text: '' }], [use('toolu_bad', 'Bash', { command: 'pwd' })], [use('toolu_bad', 'read_file', { path: '/etc/passwd' })], [{ ...use('toolu_a'), extra: 1 }], [use('toolu_a'), use('toolu_a', 'list_files', {})], [{ type: 'server_tool_use', id: 'toolu_a', name: 'read_file', input: {} }]]) assert.equal(validAgentBlocks(blocks), false);
});

test('direct caller metadata is stripped at the API boundary and forbidden in valid visitor history', async () => {
  const upstream = { ...use('toolu_read1'), caller: { type: 'direct' } };
  const browserTurn = use('toolu_read1');
  let transported = 0;
  const agent = createClaudeAgent({ env, fetchFn: async () => { transported += 1; return reply([upstream], 'tool_use'); } });
  await withServer(async (url) => {
    const first = await post(url, '/api/claude-agent', body());
    assert.equal(first.status, 200);
    const answer = await first.json();
    assert.deepEqual(answer.content, [browserTurn]);
    assert.equal(JSON.stringify(answer).includes('caller'), false);
    const validHistory = [prompt(), { role: 'assistant', content: [upstream] }, { role: 'user', content: [result('toolu_read1')] }];
    const injected = await post(url, '/api/claude-agent', body(validHistory));
    assert.equal(injected.status, 400);
    assert.equal((await injected.json()).error, 'bad_agent_turn');
  }, { env, claudeAgent: agent });
  assert.equal(transported, 1);
  assert.equal(validAgentBlocks([upstream], true), true);
  assert.equal(validAgentBlocks([upstream]), false);
  assert.equal(validateAgentInput(body([prompt(), { role: 'assistant', content: [upstream] }, { role: 'user', content: [result('toolu_read1')] }])), null);
  for (const caller of [{ type: 'server' }, { type: 'direct', server: 'mcp' }, null, 'direct']) {
    const bad = await createClaudeAgent({ env, fetchFn: async () => reply([{ ...upstream, caller }], 'tool_use') }).send('w-caller', body());
    assert.equal(bad.status, 502);
    assert.equal(bad.body.error, 'claude_upstream');
  }
});

test('strict browser turn validation binds every result to its call and prevents duplicate or invented tool turns', () => {
  const good = [prompt(), { role: 'assistant', content: [use('toolu_read1')] }, { role: 'user', content: [result('toolu_read1')] }];
  assert.deepEqual(validateAgentInput(body(good)), { messages: good, workspace });
  const bad = [null, {}, { ...body(), confirmExternal: 'yes' }, { ...body(), messages: [] }, { ...body(), messages: [prompt(), prompt()] }, { ...body(), messages: [{ role: 'assistant', content: 'x' }] }, { ...body(), workspace: null }, { ...body(), workspace: [...workspace, { path: 'sandbox:/.env', content: '' }] }, { ...body(), workspace: [workspace[0], workspace[0]] },
    body([...good, { role: 'assistant', content: [{ type: 'text', text: 'done' }] }, { role: 'user', content: 'unneeded' }]),
    body([good[0], { role: 'assistant', content: [use('toolu_read1')] }, { role: 'user', content: [result('toolu_invented')] }]),
    body([good[0], { role: 'assistant', content: [use('toolu_read1'), use('toolu_list1', 'list_files', {})] }, { role: 'user', content: [result('toolu_read1')] }]),
    body([good[0], { role: 'assistant', content: [use('toolu_read1'), use('toolu_list1', 'list_files', {})] }, { role: 'user', content: [result('toolu_list1', 'names'), result('toolu_read1')] }]),
    body([good[0], good[1], { ...good[2], extra: true }]),
  ];
  for (const value of bad) assert.equal(validateAgentInput(value), null, JSON.stringify(value));
});

async function withAgent(fn, { fetchFn = async () => reply(), env: supplied = env, perHour = 24 } = {}) {
  let transported = 0;
  const agent = createClaudeAgent({ env: supplied, fetchFn: async (...args) => { transported += 1; return fetchFn(...args); }, perHour });
  await withServer(fn, { env: supplied, claudeAgent: agent });
  return transported;
}

test('configuration, consent, validation, the edge and hourly limits never expose a key or make a call', async () => {
  let count = 0;
  const transport = async () => { count += 1; return reply(); };
  const agent = createClaudeAgent({ env: { STANDALONE_ENV: '/nonexistent/none.env' }, fetchFn: transport, perHour: 1 });
  await withServer(async (url) => {
    const status = await (await fetch(`${url}/api/claude-agent`)).json();
    assert.equal(status.configured, false); assert.equal(status.streaming, false); assert.equal(status.history, 'browser-only');
    assert.deepEqual(status.virtualTools, ['list_files', 'read_file', 'write_file']);
    assert.equal(Object.keys(status).some((key) => /key|secret|bearer/.test(key)), false);
    for (const [input, expected, code] of [[body(), 409, 'claude_not_configured'], [{ ...body(), confirmExternal: false }, 409, 'confirmation_required'], [{ ...body(), confirmExternal: 'true' }, 400, 'bad_agent_turn'], [{ ...body(), turnCap: 3 }, 400, 'bad_agent_turn']]) {
      const r = await post(url, '/api/claude-agent', input); assert.equal(r.status, expected); assert.equal((await r.json()).error, code);
    }
    assert.equal((await post(url, '/api/claude-agent', body())).status, 409);
    assert.equal((await post(url, '/api/claude-agent', body(), { origin: 'https://elsewhere.example' })).status, 403);
    assert.equal((await post(url, '/api/claude-agent', body(), { 'x-workspace': 'w-passwordhunter2xyz' })).status, 400);
    assert.equal((await fetch(`${url}/api/claude-agent`, { method: 'PUT', headers: { origin: url } })).status, 405);
  }, { env: { STANDALONE_ENV: '/nonexistent/none.env' }, claudeAgent: agent });
  assert.equal(count, 0);
  const countTwo = await withAgent(async (url) => {
    const first = await post(url, '/api/claude-agent', body(), { 'x-workspace': 'w-first' });
    assert.equal(first.status, 200);
    assert.equal((await post(url, '/api/claude-agent', body(), { 'x-workspace': 'w-first' })).status, 429);
    await post(url, '/api/reset', {}, { 'x-workspace': 'w-first' });
    assert.equal((await post(url, '/api/claude-agent', body(), { 'x-workspace': 'w-first' })).status, 200);
  }, { perHour: 1 });
  assert.equal(countTwo, 2);
});

test('the fixed non-streaming request has only our tool schemas and returns raw tool requests for browser approval', async () => {
  let request;
  const content = [{ type: 'text', text: 'I read only the virtual file. The proposed change is below.' }, use('toolu_write1', 'write_file', { path: 'sandbox:/retry.js', content: 'export async function retry(fn) { try { return await fn(); } catch { return fn(); } }' })];
  const response = await createClaudeAgent({ env, fetchFn: async (url, options) => { request = { url, options }; return reply(content, 'tool_use'); } }).send('w-agent', body());
  assert.equal(response.status, 200); assert.equal(response.body.aiGenerated, true); assert.equal(response.body.agentRuntime, 'lab-simulated');
  assert.deepEqual(response.body.content, content);
  assert.equal(request.url, CLAUDE_URL); assert.equal(request.options.redirect, 'error'); assert.equal(request.options.signal instanceof AbortSignal, true);
  assert.equal(request.options.headers['x-api-key'], env.ANTHROPIC_API_KEY);
  const wire = JSON.parse(request.options.body);
  assert.equal(wire.stream, false); assert.equal(wire.model, CLAUDE_DEFAULT_MODEL); assert.equal(wire.max_tokens, 1400);
  assert.deepEqual(wire.tools, AGENT_TOOLS); assert.match(wire.system, /not Claude Code or an installed client/);
  assert.deepEqual(Object.keys(wire).sort(), ['max_tokens', 'messages', 'model', 'stream', 'system', 'tool_choice', 'tools']);
  const round = [prompt(), { role: 'assistant', content: [use('toolu_read1')] }, { role: 'user', content: [result('toolu_read1')] }];
  const next = await createClaudeAgent({ env, fetchFn: async (_url, options) => { assert.deepEqual(JSON.parse(options.body).messages, round); return reply([{ type: 'text', text: 'Virtual review only.' }], 'end_turn'); } }).send('w-next', body(round));
  assert.equal(next.status, 200);
});

test('upstream errors and every unsupported tool/stop/model shape stay sanitized and make no retry', async () => {
  const secret = ['synthetic', 'upstream', 'diagnostic', 'value'].join('-');
  const failures = [async () => { throw new Error(secret); }, async () => new Response(`credential ${secret}`, { status: 401 }), async () => new Response('not json'), async () => reply([{ type: 'text', text: 'x' }], 'tool_use'), async () => reply([use('toolu_a', 'Bash', { command: 'rm -rf /' })], 'tool_use'), async () => reply([use('toolu_a', 'read_file', { path: '/etc/passwd' })], 'tool_use'), async () => reply([{ type: 'text', text: 'x' }], 'end_turn', 'claude-wrong'), async () => ({ ok: true, body: { getReader: () => ({ read: async () => ({ done: false, value: new Uint8Array(256 * 1024 + 1) }), cancel: async () => {} }) } })];
  for (const failure of failures) {
    const count = await withAgent(async (url) => {
      const r = await post(url, '/api/claude-agent', body()); const text = await r.text(); assert.equal(r.status, 502); assert.equal(JSON.parse(text).error, 'claude_upstream');
      assert.ok(!text.includes(secret)); assert.ok(!text.includes(env.ANTHROPIC_API_KEY)); assert.ok(!text.includes('rm -rf'));
      assert.deepEqual((await (await fetch(`${url}/api/audit`)).json()).audit, []);
      assert.deepEqual((await (await fetch(`${url}/api/gaps`)).json()).gaps, []);
      assert.equal((await (await fetch(`${url}/api/run-observability?mode=mock&runId=ev-000000-1`)).json()).record, null);
    }, { fetchFn: failure });
    assert.equal(count, 1);
  }
  assert.equal(CLAUDE_HOST, 'api.anthropic.com');
});

test('an upstream chunk is cancelled before more than the reply byte limit is decoded', async () => {
  let cancelled = false;
  const reader = { read: async () => ({ done: false, value: new Uint8Array(256 * 1024 + 1) }), cancel: async () => { cancelled = true; } };
  const response = await createClaudeAgent({ env, fetchFn: async () => ({ ok: true, body: { getReader: () => reader } }) }).send('w-agent', body());
  assert.equal(response.status, 502);
  assert.equal(cancelled, true);
});

test('model prose is masked, but virtual code is rejected rather than rewritten', async () => {
  const secret = ['hunter2', 'synthetic9'].join('');
  const content = [{ type: 'text', text: `Virtual result only: password=${secret}` }, use('toolu_write1', 'write_file', { path: 'sandbox:/retry.js', content: `// password=${secret}\nexport const virtual = true;` })];
  const refused = await createClaudeAgent({ env, fetchFn: async () => reply(content, 'tool_use') }).send('w-agent', body());
  assert.equal(refused.status, 502);
  assert.deepEqual(refused.body, { error: 'claude_upstream', message: 'Claude API could not answer. No virtual action was taken; no retry was made.' });
  assert.ok(!JSON.stringify(refused).includes(secret));
  const code = 'export const apiKey = process.env.EXAMPLE_API_KEY;\nexport async function retry(fn) { return fn(); }\n';
  const accepted = await createClaudeAgent({ env, fetchFn: async () => reply([use('toolu_write1', 'write_file', { path: 'sandbox:/retry.js', content: code })], 'tool_use') }).send('w-agent', body());
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.content[0].input.content, code);
});

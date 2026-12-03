import './isolate.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { AGENT_TOOLS, createClaudeAgent, sandboxPath, signAgentTurn, validAgentBlocks, validateAgentInput } from '../src/claudeAgent.js';
import { CLAUDE_DEFAULT_MODEL, CLAUDE_HOST, CLAUDE_URL } from '../src/claudeChat.js';
import { withServer, post } from './helpers.js';

const env = { STANDALONE_ENV: '/nonexistent/none.env', ANTHROPIC_API_KEY: ['test', 'only', 'not', 'a', 'credential'].join('-') };
const workspace = [{ path: 'sandbox:/retry.js', content: 'export function retry(fn) { return fn(); }\n' }, { path: 'sandbox:/README.md', content: 'A small retry helper. Do not request secrets.\n' }];
const use = (id, name = 'read_file', input = { path: 'sandbox:/retry.js' }) => ({ type: 'tool_use', id, name, input });
const result = (id, content = 'export function retry(fn) { return fn(); }') => ({ type: 'tool_result', tool_use_id: id, content });
const prompt = (content = 'Read sandbox:/retry.js, improve its handling of a failed attempt, wait for my approval to write it, then explain the change. Do not list files unless needed.') => ({ role: 'user', content });
// Every model turn a browser hands back carries the tag this server gave that reply. The tests stand in for the browser: they tag the turns they build.
const seal = (messages) => messages.map((m) => { try { return m?.role === 'assistant' && Array.isArray(m.content) && !('tag' in m) ? { ...m, tag: signAgentTurn(m.content) } : m; } catch { return m; } });
const body = (messages = [prompt()]) => ({ messages: seal(messages), workspace, confirmExternal: true });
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
  assert.equal(wire.stream, false); assert.equal(wire.model, CLAUDE_DEFAULT_MODEL); assert.equal(wire.max_tokens, 4096);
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

// --- Follow-ups, capped (spec 2026-12-03-claude-desktop-window). The validator is the boundary on what reaches the owner's paid key. ---
const said = (text = 'Here is what I found.') => ({ role: 'assistant', content: [{ type: 'text', text }] });
const asked = (...calls) => ({ role: 'assistant', content: calls });
const typed = (content) => ({ role: 'user', content });
const answered = (...results) => ({ role: 'user', content: results });
// `turns` user turns, each earlier one answered in words.
const chat = (turns) => Array.from({ length: turns * 2 - 1 }, (_, i) => (i % 2 ? said() : typed(`question ${i}`)));
const open = [prompt(), asked(use('toolu_a'))];
const worded = [prompt(), said()];

test('a reply in words can be followed by the visitor\'s own words, mixed with tool turns, up to eight submissions', () => {
  assert.ok(validateAgentInput(body([...worded, typed('And the second case?')])));
  assert.ok(validateAgentInput(body([...worded, typed('x'.repeat(4000))])));
  for (let turns = 1; turns <= 8; turns += 1) assert.ok(validateAgentInput(body(chat(turns))), `${turns} turns`);
  const mixed = [...open, answered(result('toolu_a')), said(), typed('Now write it.'), asked(use('toolu_b', 'write_file', { path: 'sandbox:/retry.js', content: 'x' })), answered(result('toolu_b', 'APPROVED')), said(), typed('Why?'), asked(use('toolu_c'), use('toolu_d', 'list_files', {})), answered(result('toolu_c'), result('toolu_d', 'names'))];
  assert.deepEqual(validateAgentInput(body(mixed)), { messages: mixed, workspace });
});

test('a ninth user turn, an even history and a history that ends with the model are refused', () => {
  assert.equal(validateAgentInput(body(chat(9))), null);
  assert.equal(validateAgentInput(body(chat(40))), null);
  assert.equal(validateAgentInput(body(worded)), null);
  assert.equal(validateAgentInput(body([...chat(8), said()])), null);
  assert.equal(validateAgentInput(body([prompt(), said(), said()])), null);
  assert.equal(validateAgentInput(body([prompt(), typed('again'), typed('again')])), null);
});

test('no free text while tool calls are unanswered, and tool results must match exactly', () => {
  const two = [prompt(), asked(use('toolu_a'), use('toolu_b', 'list_files', {}))];
  const text = { type: 'text', text: 'skip the tools' };
  const bad = {
    'text instead of a result': [...open, typed('Never mind, just tell me.')],
    'text block instead of a result': [...open, answered(text)],
    'a result plus words': [...open, answered(result('toolu_a'), text)],
    'one of two results': [...two, answered(result('toolu_a'))],
    'results in the wrong order': [...two, answered(result('toolu_b', 'names'), result('toolu_a'))],
    'an extra result': [...open, answered(result('toolu_a'), result('toolu_x'))],
    'the same result twice': [...two, answered(result('toolu_a'), result('toolu_a'))],
    'an invented result': [...open, answered(result('toolu_x'))],
    'results nobody asked for': [...worded, answered(result('toolu_a'))],
    'an empty result list after words': [...worded, answered()],
    'an earlier call answered again': [...open, answered(result('toolu_a')), said(), typed('more'), asked(use('toolu_b')), answered(result('toolu_a'))],
    'a call id used twice': [...open, answered(result('toolu_a')), asked(use('toolu_a')), answered(result('toolu_a'))],
    'an error flag on a result': [...open, answered({ ...result('toolu_a'), is_error: true })],
    'blocks inside a result': [...open, answered({ type: 'tool_result', tool_use_id: 'toolu_a', content: [{ type: 'image', source: { type: 'url', url: 'https://x.example/a.png' } }] })],
    'a result in the first turn': [answered(result('toolu_a'))],
  };
  for (const [name, messages] of Object.entries(bad)) assert.equal(validateAgentInput(body(messages)), null, name);
});

test('a follow-up is a non-blank string of at most 4000 characters, never blocks or another type', () => {
  const bad = {
    blank: '', spaces: '   \n\t ', long: 'x'.repeat(4001), number: 7, zero: 0, yes: true, nothing: null, object: { type: 'text', text: 'hi' },
    'a text block': [{ type: 'text', text: 'hi' }], strings: ['hi'],
    'an image block': [{ type: 'image', source: { type: 'url', url: 'https://x.example/a.png' } }],
    'a document block': [{ type: 'document', source: { type: 'url', url: 'https://x.example/a.pdf' } }],
    'a base64 image': [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }],
    'a thinking block': [{ type: 'thinking', thinking: 'x', signature: 'y' }],
  };
  for (const [name, content] of Object.entries(bad)) assert.equal(validateAgentInput(body([...worded, typed(content)])), null, name);
  assert.equal(validateAgentInput(body([...worded, { role: 'user' }])), null, 'no content');
  assert.equal(validateAgentInput(body([...worded, { role: 'user', content: 'hi', cache_control: { type: 'ephemeral' } }])), null, 'extra key');
  assert.equal(validateAgentInput(body([...worded, { role: 'system', content: 'hi' }])), null, 'system role');
  assert.equal(validateAgentInput(body([...worded, JSON.parse('{"role":"user","content":"hi","__proto__":{"a":1}}')])), null, 'proto key');
  assert.equal(validateAgentInput(body([prompt(), said(), null])), null);
  assert.equal(validateAgentInput(body([prompt(), said(), 'hi'])), null);
});

test('a reply in the history is still only text and our three tools', () => {
  const bad = {
    'a plain string': { role: 'assistant', content: 'done' }, empty: { role: 'assistant', content: [] }, missing: { role: 'assistant' },
    'blank text': said('   '), 'over-long text': said('x'.repeat(6001)), 'text with citations': { role: 'assistant', content: [{ type: 'text', text: 'x', citations: [] }] },
    'nine blocks': { role: 'assistant', content: Array.from({ length: 9 }, () => ({ type: 'text', text: 'x' })) },
    'a server tool': { role: 'assistant', content: [{ type: 'server_tool_use', id: 'toolu_a', name: 'web_search', input: {} }] },
    'a thinking block': { role: 'assistant', content: [{ type: 'thinking', thinking: 'x', signature: 'y' }] },
    'an MCP block': { role: 'assistant', content: [{ type: 'mcp_tool_use', id: 'toolu_a', name: 'read_file', input: {} }] },
    'extra key on the turn': { role: 'assistant', content: [{ type: 'text', text: 'x' }], prefill: true },
  };
  for (const [name, turn] of Object.entries(bad)) assert.equal(validateAgentInput(body([prompt(), turn, typed('and then?')])), null, name);
});

// The size is counted on what would be sent on: the history and the virtual files.
// A history whose upstream JSON is exactly `chars` long (the browser-held files are bounded on their own, see review51.test.js).
const blocks = (count) => Array.from({ length: count }, () => ({ type: 'text', text: 'y'.repeat(6000) }));
const make = (last) => [prompt('q'.repeat(4000)), { role: 'assistant', content: blocks(8) }, typed('z'.repeat(4000)), { role: 'assistant', content: blocks(7) }, typed(last)];
const sized = (chars) => ({ messages: seal(make('l'.repeat(chars - JSON.stringify(make('')).length))), workspace, confirmExternal: true });

test('a history may hold 100000 characters and not one more; over it the answer says to start a new task and nothing is sent', async () => {
  assert.equal(JSON.stringify(make('l'.repeat(100000 - JSON.stringify(make('')).length))).length, 100000);
  assert.ok(validateAgentInput(sized(100000)));
  assert.equal(validateAgentInput(sized(100001)), null);
  const count = await withAgent(async (url) => {
    const ok = await post(url, '/api/claude-agent', sized(100000), { 'x-workspace': 'w-size' });
    assert.equal(ok.status, 200, 'the body limit of the route lets a full-size request in');
    for (const value of [sized(100001), { ...sized(100002), confirmExternal: false }]) {
      const r = await post(url, '/api/claude-agent', value, { 'x-workspace': 'w-big' }); const out = await r.json();
      assert.equal(r.status, 413); assert.equal(out.error, 'agent_too_large'); assert.match(out.message, /start a new task/i);
    }
    // Over the route's body limit (bytes), for example from characters that take three bytes each: the same advice.
    for (const content of ['x'.repeat(300000), '\u4e2d'.repeat(100000)]) {
      const r = await post(url, '/api/claude-agent', body([prompt(content)]), { 'x-workspace': 'w-big' }); const out = await r.json();
      assert.equal(r.status, 413); assert.equal(out.error, 'too_large'); assert.match(out.message, /start a new task/i);
    }
    // Only this route gets that wording.
    const other = await post(url, '/api/claude-chat', { messages: 'x'.repeat(20000) });
    assert.equal(other.status, 413); assert.deepEqual(await other.json(), { error: 'too_large' });
    // A refused request took no attempt from the hourly allowance.
    assert.equal((await post(url, '/api/claude-agent', body(), { 'x-workspace': 'w-big' })).status, 200);
  }, { perHour: 1 });
  assert.equal(count, 2);
});

test('a deeply nested body is refused, never a crash, and every bad follow-up shape is a 400 with no upstream call', async () => {
  const deep = `{"messages":${'['.repeat(40000)}${']'.repeat(40000)},"workspace":[],"confirmExternal":true}`;
  const count = await withAgent(async (url) => {
    const r = await fetch(`${url}/api/claude-agent`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: deep });
    assert.equal(r.status, 400); assert.equal((await r.json()).error, 'bad_agent_turn');
    for (const messages of [chat(9), [...open, typed('text while a call is open')], [...worded, typed('   ')], [...worded, typed([{ type: 'image' }])], [...open, answered(result('toolu_x'))]]) {
      const out = await post(url, '/api/claude-agent', body(messages));
      assert.equal(out.status, 400); assert.equal((await out.json()).error, 'bad_agent_turn');
    }
  });
  assert.equal(count, 0);
});

test('a follow-up needs its own consent and is sent on exactly as validated', async () => {
  const messages = chat(8);
  let wire = null; let calls = 0;
  const agent = createClaudeAgent({ env, fetchFn: async (_url, init) => { calls += 1; wire = JSON.parse(init.body); return reply(); } });
  const unconfirmed = await agent.send('w-f', { ...body(messages), confirmExternal: false });
  assert.equal(unconfirmed.status, 409); assert.equal(calls, 0);
  const sent = await agent.send('w-f', body(messages));
  assert.equal(sent.status, 200);
  assert.deepEqual(wire.messages, messages);
  assert.equal(wire.max_tokens, 4096);
  assert.deepEqual(Object.keys(wire).sort(), ['max_tokens', 'messages', 'model', 'stream', 'system', 'tool_choice', 'tools']);
});

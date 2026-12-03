import './isolate.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { sealChatHistory, CLAUDE_DEFAULT_MODEL, CLAUDE_HOST, CLAUDE_MODEL_KEY, CLAUDE_URL, claudeChatConfig, claudeNetguardAllowlist, createClaudeChat, validateClaudeHistory } from '../src/claudeChat.js';
import { post, withServer } from './helpers.js';

const key = ['test', 'only', 'not', 'a', 'credential'].join('-');
const env = { STANDALONE_ENV: '/nonexistent/none.env', ANTHROPIC_API_KEY: key };
const user = (content = 'Explain a small JavaScript retry helper.') => ({ role: 'user', content });
// A browser hands back each model turn with the tag this server gave that reply: the tests tag the turns they build, in order.
const input = (messages = [user()], confirmExternal = true) => ({ messages: sealChatHistory(messages), confirmExternal });
const response = (body = 'Here is a bounded retry helper.', status = 200, model = CLAUDE_DEFAULT_MODEL) => new Response(JSON.stringify({ type: 'message', role: 'assistant', model, stop_reason: 'end_turn', content: [{ type: 'text', text: body }] }), { status, headers: { 'content-type': 'application/json' } });

async function withChat(fn, { fetchFn = async () => response(), env: passed = env, timeoutMs = 150, perHour = 40, now } = {}) {
  let transported = 0;
  const transport = async (...args) => { transported += 1; return fetchFn(...args); };
  await withServer(fn, { env: passed, claudeChat: createClaudeChat({ env: passed, fetchFn: transport, timeoutMs, perHour, ...(now ? { now } : {}) }) });
  return transported;
}
const okBody = () => input();

test('history is plain alternating text, bounded and ending at the user', () => {
  assert.deepEqual(validateClaudeHistory([user('hello')]), [user('hello')]);
  assert.deepEqual(validateClaudeHistory([user('one'), { role: 'assistant', content: 'two' }, user('three')]).length, 3);
  for (const bad of [undefined, [], [user(), user()], [{ role: 'assistant', content: 'x' }], [user('')], [user(' ')], [{ role: 'user', content: 'x'.repeat(4001) }], [{ ...user(), extra: false }], [{ role: 'user', content: { text: 'x' } }], [user(), { role: 'assistant', content: 'done' }], Array(17).fill(null).map((_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'x' })), Array(16).fill(null).map((_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'x' }))]) assert.equal(validateClaudeHistory(bad), null);
  // eight user turns are the most one conversation may hold (the same as a tool task); the size is checked in send, as JSON
  assert.equal(validateClaudeHistory(Array(15).fill(null).map((_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'x'.repeat(4000) }))).length, 15);
});

test('the fixed endpoint, credential header, timeout, no tools and bounded stateless messages are the entire upstream request', async () => {
  let call; let timedOut = false;
  const chat = createClaudeChat({ env, timeoutMs: 10, fetchFn: async (url, opts) => { call = { url, opts }; return response(); } });
  const result = await chat.send('w-test', input([user('first'), { role: 'assistant', content: 'second' }, user('third')]));
  const timeout = createClaudeChat({ env, timeoutMs: 10, fetchFn: (_url, { signal }) => new Promise((resolve, reject) => { signal.addEventListener('abort', () => { timedOut = true; reject(signal.reason); }); setTimeout(resolve, 100); }) });
  assert.equal((await timeout.send('w-timeout', input())).body.error, 'claude_upstream');
  assert.equal(timedOut, true);
  assert.equal(result.status, 200);
  assert.equal(call.url, CLAUDE_URL);
  assert.equal(call.opts.method, 'POST'); assert.equal(call.opts.redirect, 'error');
  assert.equal(call.opts.signal instanceof AbortSignal, true);
  assert.equal(call.opts.headers['x-api-key'], key);
  assert.equal(call.opts.headers['anthropic-version'], '2023-06-01');
  assert.equal(call.opts.headers.authorization, undefined);
  const body = JSON.parse(call.opts.body);
  assert.deepEqual(Object.keys(body).sort(), ['max_tokens', 'messages', 'model', 'stream', 'system']);
  assert.equal(body.max_tokens, 600); assert.equal(body.stream, false);
  assert.equal(body.tools, undefined); assert.equal(body.tool_choice, undefined);
  assert.deepEqual(body.messages, [user('first'), { role: 'assistant', content: 'second' }, user('third')]);
  assert.equal(body.model, CLAUDE_DEFAULT_MODEL);
  assert.match(body.system, /no file, shell, MCP or other tool access/);
  assert.equal(result.body.aiGenerated, true); assert.equal(result.body.toolsUsed, false);
});

test('credential absence adds no exception to the network allowlist; a supplied key adds only Anthropic', () => {
  assert.deepEqual(claudeNetguardAllowlist({ STANDALONE_ENV: '/nonexistent/none.env' }), []);
  assert.deepEqual(claudeNetguardAllowlist(env), [CLAUDE_HOST]);
  assert.equal(claudeChatConfig(env).configured, true);
  assert.equal(claudeChatConfig({ ...env, [CLAUDE_MODEL_KEY]: 'claude-sonnet-4-5-20250929' }).model, 'claude-sonnet-4-5-20250929');
  assert.equal(claudeChatConfig({ ...env, [CLAUDE_MODEL_KEY]: 'not-a-model' }).modelValid, false);
});

test('GET configuration and unconfigured/missing consent never touch upstream', async () => {
  const count = await withChat(async (url) => {
    const status = await (await fetch(`${url}/api/claude-chat`)).json();
    assert.deepEqual(status, { source: 'claude-api', configured: false, model: CLAUDE_DEFAULT_MODEL, history: 'browser-only', tools: false, streaming: false });
    assert.ok(!Object.keys(status).some((k) => /key|secret|bearer/i.test(k)));
    for (const [body, expected, code] of [[input(), 409, 'claude_not_configured'], [{ messages: [user()], confirmExternal: true }, 409, 'claude_not_configured'], [{ messages: [user()] }, 409, 'confirmation_required'], [{ messages: [user()], confirmExternal: true, model: 'other' }, 400, 'bad_messages']]) {
      const r = await post(url, '/api/claude-chat', body);
      assert.equal(r.status, expected); assert.equal((await r.json()).error, code);
    }
  }, { env: { STANDALONE_ENV: '/nonexistent/none.env' } });
  assert.equal(count, 0);
});

test('defaults are 409 before upstream; validation, malformed JSON, origin and workspace are still the shared edge', async () => {
  const count = await withChat(async (url) => {
    for (const [body, status] of [[{ messages: [user()] }, 409], [{ messages: [], confirmExternal: true }, 400], [{ messages: [user('x'), user('y')], confirmExternal: true }, 400], [{ ...okBody(), extra: true }, 400], [{ ...okBody(), confirmExternal: 'true' }, 409]]) assert.equal((await post(url, '/api/claude-chat', body)).status, status);
    assert.equal((await post(url, '/api/claude-chat', { ...okBody(), confirmExternal: false })).status, 409);
    const cross = await post(url, '/api/claude-chat', okBody(), { origin: 'https://other.example' }); assert.equal(cross.status, 403);
    const ws = await post(url, '/api/claude-chat', okBody(), { 'x-workspace': ['test', 'credential', 'identifier', 'value'].join('-') }); assert.equal(ws.status, 400); assert.deepEqual(await ws.json(), { error: 'bad_workspace' });
    assert.equal((await fetch(`${url}/api/claude-chat`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: '{' })).status, 400);
    assert.equal((await fetch(`${url}/api/claude-chat`, { method: 'POST', headers: { 'content-type': 'application/json; charset=latin1', origin: url }, body: '{}' })).status, 415);
    const wrong = await fetch(`${url}/api/claude-chat`, { method: 'PUT', headers: { origin: url } }); assert.equal(wrong.status, 405); assert.equal(wrong.headers.get('allow'), 'GET, HEAD, POST');
    const large = await post(url, '/api/claude-chat', { messages: [{ role: 'user', content: 'x'.repeat(400_000) }], confirmExternal: true });
    assert.equal(large.status, 413); assert.equal((await large.json()).error, 'too_large');
    // 18000 characters is over the 4000 a turn but inside the body limit, which counts bytes: a plain refusal
    assert.equal((await post(url, '/api/claude-chat', { messages: [{ role: 'user', content: 'x'.repeat(18_000) }], confirmExternal: true })).status, 400);
  });
  assert.equal(count, 0);
});

test('the last reply alone becomes the next assistant turn; arbitrary annotations and upstream headers do not reach the browser', async () => {
  let call;
  const count = await withChat(async (url) => {
    const r = await post(url, '/api/claude-chat', okBody()); assert.equal(r.status, 200);
    const body = await r.json();
    const { tag, ...rest } = body; assert.match(tag, /^[A-Za-z0-9_-]{43}$/);
    assert.deepEqual(rest, { text: 'Here is a bounded retry helper.', model: CLAUDE_DEFAULT_MODEL, stopReason: 'end_turn', source: 'claude-api', aiGenerated: true, toolsUsed: false, history: 'browser-only' });
    assert.equal(r.headers.get('x-request-id'), null);
  }, { fetchFn: async (url, opts) => { call = { url, opts }; const r = response(); r.headers.set('x-request-id', 'not-copied'); return r; } });
  assert.equal(count, 1); assert.ok(call);
});

test('upstream auth rejection, redirects, timeout, refusal, non-JSON and unexpected shape share a sanitized fixed failure', async () => {
  const secret = ['upstream', 'diagnostic', 'value', 'never', "echo", 'this'].join('-');
  const failures = [
    () => new Response(`credential ${secret}`, { status: 401 }),
    () => { throw new Error(`connection ${secret}`); },
    () => response('x', 302),
    () => new Response('not JSON', { status: 200 }),
    () => new Response(JSON.stringify({ type: 'message', role: 'assistant', model: CLAUDE_DEFAULT_MODEL, content: [{ type: 'tool_use', name: 'Bash', input: {} }] }), { status: 200 }),
    () => response('wrong model', 200, 'claude-other'),
    () => new Response(JSON.stringify({ type: 'message', role: 'assistant', model: CLAUDE_DEFAULT_MODEL, stop_reason: 'tool_use', content: [{ type: 'text', text: 'x' }] }), { status: 200 }),
  ];
  for (const failure of failures) {
    assert.equal(await withChat(async (url) => {
      const r = await post(url, '/api/claude-chat', okBody()); const text = await r.text();
      assert.equal(r.status, 502); assert.equal(JSON.parse(text).error, 'claude_upstream');
      assert.ok(!text.includes(secret)); assert.ok(!text.includes(key)); assert.ok(!JSON.stringify(JSON.parse(text)).match(/authorization|headers|body.*credential/));
      const audit = await (await fetch(`${url}/api/audit`)).json(); const gaps = await (await fetch(`${url}/api/gaps`)).json();
      assert.deepEqual(audit.audit, []); assert.deepEqual(gaps.gaps, []);
      const record = await (await fetch(`${url}/api/run-observability?mode=mock&runId=ev-000000-1`)).json();
      assert.equal(record.record, null);
    }, { fetchFn: failure }), 1);
  }
  const result = await createClaudeChat({ env, timeoutMs: 10, fetchFn: (_u, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))) }).send('w-test', okBody());
  assert.equal(result.status, 502); assert.equal(result.body.error, 'claude_upstream');
  for (const failure of [() => response('', 401), () => new Response('not JSON'), () => response('wrong', 200, 'claude-other')]) {
    let calls = 0;
    const chat = createClaudeChat({ env, fetchFn: async () => { calls += 1; return calls === 1 ? failure() : response(); } });
    assert.equal((await chat.send('w-test', okBody())).status, 502);
    assert.equal((await chat.send('w-test', okBody())).status, 200, 'a rejected or unreadable response must release the flight lock');
  }
});

test('one app-wide flight, bounded hourly use per workspace, no retries and no run-record state are reset safely', async (t) => {
  const pending = [];
  let calls = 0;
  const blocking = () => { calls += 1; return new Promise((resolve) => pending.push(() => resolve(response()))); };
  t.after(() => { pending.forEach((release) => release()); }); // do not leave a test hanging if its assertion fails
  const chat = createClaudeChat({ env, fetchFn: blocking });
  const firstFlight = chat.send('w-first', okBody());
  assert.equal((await chat.send('w-second', okBody())).status, 429);
  chat.reset('w-first'); // rate history only: Reset cannot unlock another call while this one is outstanding
  assert.equal((await chat.send('w-first', okBody())).status, 429); assert.equal(calls, 1);
  pending.shift()(); assert.equal((await firstFlight).status, 200);
  assert.equal(calls, 1);
  assert.equal((await chat.send('w-third', okBody(), { limit: 0 })).status, 429); assert.equal(calls, 1);
  const once = createClaudeChat({ env, fetchFn: async () => { calls += 1; return response(); }, perHour: 1 });
  assert.equal((await once.send('w-first', okBody())).status, 200);
  assert.equal((await once.send('w-second', okBody())).status, 200);
  assert.equal(calls, 3);
  assert.equal((await once.send('w-first', okBody())).status, 429);
  assert.equal(calls, 3);
  chat.reset('w-first');
  const afterReset = chat.send('w-first', okBody());
  pending.shift()(); assert.equal((await afterReset).status, 200); // only this visitor's rate history is cleared
  assert.equal(calls, 4); // first flight + two on the independent chat + after-Reset flight
  const count = await withChat(async (url) => {
    await post(url, '/api/claude-chat', okBody(), { 'x-workspace': 'w-alpha' });
    await post(url, '/api/claude-chat', okBody(), { 'x-workspace': 'w-beta' });
    const secondBeta = await post(url, '/api/claude-chat', okBody(), { 'x-workspace': 'w-beta' });
    assert.equal(secondBeta.status, 200);
    await post(url, '/api/reset', {}, { 'x-workspace': 'w-alpha' });
    const a = await post(url, '/api/claude-chat', okBody(), { 'x-workspace': 'w-alpha' });
    assert.equal(a.status, 200); // Reset clears alpha's history, not beta's
    const b = await post(url, '/api/claude-chat', okBody(), { 'x-workspace': 'w-beta' });
    assert.equal(b.status, 429); // beta's third attempt is refused before the mocked transport
  }, { perHour: 2 });
  assert.equal(count, 4); // alpha before and after Reset plus beta's two successes; beta's third is refused before transport
});

test('an upstream response is cancelled before it can decode more than the byte limit', async () => {
  let cancelled = false;
  const reader = { reads: 0, async read() { this.reads += 1; return this.reads === 1 ? { done: false, value: new Uint8Array(256 * 1024 + 1) } : { done: true }; }, async cancel() { cancelled = true; } };
  const result = await createClaudeChat({ env, fetchFn: async () => ({ ok: true, body: { getReader: () => reader } }) }).send('w-test', okBody());
  assert.equal(result.status, 502); assert.equal(result.body.error, 'claude_upstream'); assert.equal(reader.reads, 1); assert.equal(cancelled, true);
});

test('model text is plain, bounded and goes through the shared credential masker', async () => {
  const secret = ['hunter2', 'synthetic'].join('');
  const text = `keep this code, not password=${secret}. ${'x'.repeat(30)}`;
  const answer = await createClaudeChat({ env, fetchFn: async () => response(text) }).send('w-test', okBody());
  assert.equal(answer.status, 200);
  assert.ok(!answer.body.text.includes(secret)); assert.match(answer.body.text, /\[masked\]/); assert.ok(!JSON.stringify(answer.body).includes('<script>'));
});

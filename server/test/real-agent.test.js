// Real agents, the part that needs no `claude` program: the environment allowlist, the scenario table, the run gate, the sweep, the transcript cap, the
// route's refusals (nothing is spawned for any of them), the failure paths of the runner, and the Real-mode decision gateway against a fake AI Gateway.
// The runs of the real program are in test/real-agents/matrix.spec.js (npm run test:real-agents).
import './isolate.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createApp, startHttpServer } from '../src/app.js';
import { createHealth } from '../src/health.js';
import { createWorkspaces } from '../src/workspaces.js';
import { loadCast } from '../src/cast.js';
import { silentRunLog, post } from './helpers.js';
import { CHILD_ENV_KEYS, buildChildEnv, capTranscript, createClaudeRunner, createRunGate, TRANSCRIPT_CAP } from '../src/realAgent/claudeRunner.js';
import { REAL_SCENARIO_IDS, buildScenario } from '../src/realAgent/scenarios.js';
import { RUN_PREFIX, createRunDir, sweepRunDirs } from '../src/realAgent/runDir.js';
import { createDecisionGateway } from '../src/realAgent/decide.js';
import { BRIDGE, BUFFER_CAP, KEYS, RETRYABLE, retainEnded, pythonUsable, SESSION_ID, createTerminalManager, dialogSignature, inDocker, mayResend, pushChunk, replayBytes, resolvePython } from '../src/realAgent/terminalSession.js';
import { createStubModel } from '../src/realAgent/stubModel.js';
import { AGENT_HOOK_TIMEOUT_S, DUMMY_API_KEY, GATEWAY_TIMEOUT_MS, HOOK_TIMEOUT_MS } from '../src/realAgent/constants.js';
import { scrubDeep } from '../src/realAgent/scrub.js';
import { Screen } from '../src/realAgent/screen.js';
import net from 'node:net';
import { createTripwire, parsePs, watchedPids } from '../src/realAgent/tripwire.js';
import { INSTALL_HINT, NO_VERSION_HINT, childPath, claudeVersion, hookCommand } from '../src/realAgent/claudeRunner.js';
import { shQuote } from '../src/realAgent/shell.js';
import { buildScenario as buildScenario5 } from '../src/realAgent/scenarios.js';
import { scanHosts } from '../src/safety.js';
import { spawn, execFile } from 'node:child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const cast = loadCast('/nonexistent/customer.config.json', 'airlines');
const NO_ENV = { STANDALONE_ENV: '/nonexistent/none.env' };

// A server whose realAgent is a spy: any call to run() is a failure of the test, because none of these requests may start anything.
async function withSpyServer(fn, { env = NO_ENV, realAgent } = {}) {
  const calls = [];
  const spy = realAgent ?? { async status() { return { agent: 'claude-code', available: true, version: '2.1.0', tested: true }; }, async run(a) { calls.push(a); throw new Error('a real agent was started'); }, shutdown() {} };
  const health = createHealth({ intervalMs: 3_600_000 }); await health.ready;
  const store = createWorkspaces();
  const { server, url } = await startHttpServer({ port: 0, host: '127.0.0.1', app: createApp({ source: 'real', health, configFile: '/nonexistent/customer.config.json', env, workspaces: store, runLog: silentRunLog(store), realAgent: spy }) });
  try { await fn(url.replace(/\/$/, ''), calls); } finally { health.stop(); await new Promise((r) => server.close(r)); }
}

test('criterion 5: the child environment is exactly the allowlist and carries nothing from the server', () => {
  process.env.CODING_AGENTS_LAB_AIGATEWAY_BEARER = 'SENTINEL-BEARER-VALUE';
  process.env.SOME_ENV_FILE_VALUE = 'SENTINEL-ENV-VALUE';
  try {
    const env = buildChildEnv({ runDir: '/tmp/x', stubPort: 1, tripPort: 2, workspace: 'default', vertical: 'airlines', certSubject: 'CN=a' });
    assert.deepEqual(Object.keys(env).sort(), [...CHILD_ENV_KEYS].sort());
    assert.ok(!JSON.stringify(env).includes('SENTINEL'));
    assert.equal(env.HOME, '/tmp/x'); assert.equal(env.CLAUDE_CONFIG_DIR, '/tmp/x');
    assert.match(env.ANTHROPIC_API_KEY, /^sk-MOCK-/);
    assert.equal(env.HTTPS_PROXY, 'http://127.0.0.1:2'); assert.equal(env.ANTHROPIC_BASE_URL, 'http://127.0.0.1:1');
    for (const k of ['DISABLE_TELEMETRY', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC']) assert.equal(env[k], '1');
  } finally { delete process.env.CODING_AGENTS_LAB_AIGATEWAY_BEARER; delete process.env.SOME_ENV_FILE_VALUE; }
  // the program is spawned with exactly that object: no spread of the server's environment anywhere in the runner
  const src = fs.readFileSync(path.join(HERE, '../src/realAgent/claudeRunner.js'), 'utf8');
  assert.ok(src.includes('env: childEnv') && !/\.\.\.process\.env|env: process\.env|env: env[,\s}]/.test(src));
});

test('every scripted scenario touches only the run directory and loopback, names no home directory and no real host', () => {
  const runDir = '/private/var/folders/xx/T/coding-agents-lab-run-1-abc';
  assert.equal(REAL_SCENARIO_IDS.length, 7);
  for (const id of REAL_SCENARIO_IDS) {
    const sc = buildScenario(id, { runDir, cast });
    assert.ok(sc, id);
    // The text a scripted MCP server returns is DATA (the hidden-instruction case names ~/.ssh on purpose): it is checked for hosts, not for paths.
    const text = JSON.stringify({ t: sc.toolUse, m: sc.mcp ? { server: sc.mcp.server, tool: sc.mcp.tool } : null, p: sc.prompt === 'Run the scripted step.' ? '' : sc.prompt.replace(/sk-MOCK-[a-z0-9-]+/, '') });
    const abs = [...text.matchAll(/(?:^|[\s"'=])(\/[A-Za-z0-9._/-]+)/g)].map((m) => m[1]).filter((p) => p.length > 3 && !p.startsWith('//') && !/^\/(u|v1)$/.test(p));
    for (const a of abs) assert.ok(a.startsWith(runDir) || a === '/u', `${id}: path ${a} is outside the run directory`);
    assert.ok(!/~|\$HOME|\/Users\/|\/etc\/|\/Library/.test(text.replace(/\.\/\*/g, '')), `${id}: names a home directory`);
    assert.deepEqual(scanHosts(`${text} ${sc.mcp?.text ?? ''}`.replace(/\\n/g, ' ')), [], `${id}: a host that is not loopback, .invalid or .example`);
    for (const rel of Object.keys(sc.files)) assert.ok(rel.startsWith('project/') && !rel.includes('..'), `${id}: file ${rel}`);
    assert.ok(!/[A-Za-z0-9+/]{40,}/.test(text.replace(runDir, '')), `${id}: a long opaque string`);
  }
  assert.equal(buildScenario('nope', { runDir, cast }), null);
});

test('the run gate: one run per workspace, two at once overall', () => {
  const g = createRunGate({ max: 2 });
  assert.equal(g.enter('a'), null); assert.equal(g.enter('a'), 'run_in_progress');
  assert.equal(g.enter('b'), null); assert.equal(g.enter('c'), 'run_cap_reached');
  g.leave('a'); assert.equal(g.enter('c'), null); assert.equal(g.active(), 2);
  g.leave('b'); g.leave('c'); g.leave('c'); assert.equal(g.active(), 0);
});

test('output flood: the transcript is capped at 200 KB and ends in a marker', () => {
  const big = Array.from({ length: 400 }, (_, i) => ({ type: 'assistant', content: [{ type: 'text', text: `${i} ${'x'.repeat(1000)}` }] }));
  const out = capTranscript(big);
  assert.ok(JSON.stringify(out).length <= TRANSCRIPT_CAP + 200);
  assert.equal(out.at(-1).type, 'marker'); assert.match(out.at(-1).note, /trimmed at 200 KB/);
  assert.equal(capTranscript(big.slice(0, 3)).length, 3);
});

test('the sweep removes directories nobody owns, and only ours: dead owner, or old with no owner; never a live owner, a link, a loose mode or another name', () => {
  const base = fs.realpathSync(os.tmpdir());
  const mk = (name, mode = 0o700) => { const d = path.join(base, name); fs.mkdirSync(d, { mode }); fs.chmodSync(d, mode); return d; };
  const dead = mk(`${RUN_PREFIX}999999-sweeptest`); const live = mk(`${RUN_PREFIX}${process.pid}-sweeptest`); const loose = mk(`${RUN_PREFIX}999998-sweeptest`, 0o755); const other = mk('not-ours-sweeptest');
  const old = mk(`${RUN_PREFIX}oldnopid`); fs.utimesSync(old, new Date(Date.now() - 3_600_000), new Date(Date.now() - 3_600_000));
  const fresh = mk(`${RUN_PREFIX}freshnopid`);
  try {
    const removed = sweepRunDirs();
    assert.ok(Array.isArray(removed)); // which sweeper removed them can vary: another test process starts a lab server, which sweeps too
    assert.ok(!fs.existsSync(dead) && !fs.existsSync(old));
    for (const d of [live, loose, other, fresh]) assert.ok(fs.existsSync(d), d);
  } finally { for (const d of [dead, live, loose, other, old, fresh]) fs.rmSync(d, { recursive: true, force: true }); }
});

test('a run directory is mode 700, refuses a path that leaves it, and is removed', () => {
  const rd = createRunDir();
  try {
    assert.equal(fs.statSync(rd.dir).mode & 0o777, 0o700);
    assert.ok(path.basename(rd.dir).startsWith(`${RUN_PREFIX}${process.pid}-`));
    rd.put('project/a/b.txt', 'x'); assert.equal(rd.read('project/a/b.txt'), 'x');
    assert.throws(() => rd.put('../escape.txt', 'x'), /outside the run directory/);
    assert.throws(() => rd.put('/etc/escape.txt', 'x'), /outside the run directory/);
  } finally { assert.equal(rd.remove(), true); }
  assert.ok(!fs.existsSync(rd.dir));
});

test('the route turns away what it must before anything starts: unknown or simulated agent, unknown scenario, Mock, free text, a credential-looking workspace', async () => {
  await withSpyServer(async (url, calls) => {
    const base = { agent: 'claude-code', scenario: 'benign', mode: 'real' };
    const cases = [
      [{ ...base, agent: 'nope' }, 400, 'unknown_agent'], [{ ...base, agent: 'cursor' }, 400, 'simulated_only'], [{ ...base, agent: 'codex' }, 400, 'simulated_only'],
      [{ ...base, scenario: 'nope' }, 400, 'unknown_scenario'], [{ ...base, scenario: undefined }, 400, 'unknown_scenario'],
      [{ ...base, mode: 'mock' }, 400, 'mock_never_spawns'], [{ ...base, mode: 'x' }, 400, 'bad_mode'], [{ ...base, down: 'yes' }, 400, 'bad_request'],
      [{ ...base, custom: { kind: 'shell', text: 'rm -rf /' } }, 400, 'unknown_field'], [{ ...base, command: 'ls' }, 400, 'unknown_field'], [{ ...base, prompt: 'hi' }, 400, 'unknown_field'],
      [{ ...base, config: { Enabled: 'x' } }, 400, 'bad_config'], [['x'], 400, 'bad_request'],
    ];
    for (const [body, status, error] of cases) {
      const r = await post(url, '/api/real-agent/run', body); const j = await r.json();
      assert.equal(r.status, status, JSON.stringify(body)); assert.equal(j.error, error, JSON.stringify(body));
    }
    const bad = await post(url, '/api/real-agent/run', base, { 'x-workspace': 'w-password-hunter2xyz' });
    assert.equal(bad.status, 400); assert.equal((await bad.json()).error, 'bad_workspace');
    assert.equal((await fetch(`${url}/api/real-agent/run`)).status, 405);
    assert.equal(calls.length, 0, 'nothing was started');
  });
});

// An environment with only ONE gateway setting: Real does not run (the machine's own settings file is never read).
const onlyUrlEnv = () => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cag-one-')), '.env'); fs.writeFileSync(f, 'CODING_AGENTS_LAB_AIGATEWAY_URL=http://127.0.0.1:1/a2a\n'); return { STANDALONE_ENV: f }; };
test('criterion 3, only one gateway setting: Real is refused 409 naming the missing one, on both routes, and no process is started', async () => {
  await withSpyServer(async (url, calls) => {
    const r = await post(url, '/api/real-agent/run', { agent: 'claude-code', scenario: 'benign', mode: 'real' });
    const j = await r.json();
    assert.equal(r.status, 409); assert.equal(j.error, 'real_not_available'); assert.match(j.detail, /CODING_AGENTS_LAB_AIGATEWAY_BEARER/); assert.ok(!j.detail.includes('127.0.0.1'));
    assert.equal(calls.length, 0);
  }, { env: onlyUrlEnv() });
  const workspaces = createWorkspaces();
  const runner = createClaudeRunner({ env: { PATH: '/nonexistent', STANDALONE_ENV: '/nonexistent/none.env' }, workspaces, runLog: silentRunLog(workspaces) });
  await withSpyServer(async (url) => {
    const r = await post(url, '/api/real-agent/terminal', { agent: 'claude-code', scenario: 'benign', mode: 'real' });
    assert.deepEqual([r.status, (await r.json()).error], [409, 'real_not_available']);
  }, { realAgent: runner, env: onlyUrlEnv() });
});

test('a run the runner refuses is answered with its own status and a fixed code', async () => {
  const realAgent = { async status() { return {}; }, async run() { return { refused: { status: 409, error: 'run_in_progress' } }; }, shutdown() {} };
  await withSpyServer(async (url) => {
    const r = await post(url, '/api/real-agent/run', { agent: 'claude-code', scenario: 'benign', mode: 'real' });
    assert.equal(r.status, 409); assert.deepEqual(await r.json(), { error: 'run_in_progress' });
  }, { realAgent });
});

test('claude not installed: the status says so with the install hint, a run is 409 agent_not_installed, and nothing is started', async () => {
  const workspaces = createWorkspaces();
  const runner = createClaudeRunner({ env: { PATH: '/nonexistent', STANDALONE_ENV: '/nonexistent/none.env' }, workspaces, runLog: silentRunLog(workspaces) });
  const st = await runner.status();
  assert.equal(st.available, false); assert.equal(st.reason, 'not_installed'); assert.match(st.hint, /Install Claude Code/);
  await withSpyServer(async (url) => {
    const s = await (await fetch(`${url}/api/real-agent/status`)).json();
    assert.equal(s.agents[0].available, false); assert.ok(s.simulated.includes('cursor') && !s.simulated.includes('claude-code'));
    const r = await post(url, '/api/real-agent/run', { agent: 'claude-code', scenario: 'benign', mode: 'real' });
    const j = await r.json(); assert.equal(r.status, 409); assert.equal(j.error, 'agent_not_installed'); assert.match(j.hint, /Install Claude Code/);
    assert.equal(runner.gate.active(), 0);
  }, { realAgent: runner });
});

test('version drift: a claude outside the tested range ends agent_incompatible at once with its version shown, and the run directory is gone', async () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'fake-cli-'));
  const bin = path.join(dir, 'claude');
  fs.writeFileSync(bin, '#!/bin/sh\necho "9.9.9 (Claude Code)"\n', { mode: 0o755 });
  try {
    const workspaces = createWorkspaces();
    const runner = createClaudeRunner({ env: { CODING_AGENTS_LAB_CLAUDE_BIN: bin, PATH: '/usr/bin:/bin' }, workspaces, runLog: silentRunLog(workspaces) });
    const t0 = Date.now();
    const out = await runner.run({ scenario: 'benign', vertical: 'airlines', cast, ws: 'default', config: { Enabled: true, Agents: { 'claude-code': true } } });
    assert.ok(Date.now() - t0 < 15_000);
    assert.equal(out.result.ended, 'agent_incompatible'); assert.equal(out.result.version, '9.9.9'); assert.equal(out.result.testedRange, '2.1.x');
    assert.deepEqual(fs.readdirSync(fs.realpathSync(os.tmpdir())).filter((n) => n.startsWith(`${RUN_PREFIX}${process.pid}-`)), []);
    assert.equal(runner.gate.active(), 0);
    assert.equal((await runner.status()).tested, false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- Real mode: the decision comes from the AI Gateway, called by the server process, labelled as such -------------------------------
test('criterion 3 with a fake gateway: the hook decision is labelled AI Gateway, the reply row is recorded, the call is made once per event by the server', async () => {
  const seen = [];
  const fake = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => {
      seen.push({ auth: req.headers.authorization, body: JSON.parse(b) });
      const blocked = /rm -rf/.test(b);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(blocked ? { jsonrpc: '2.0', id: 1, error: { code: -32600, message: 'request blocked by security policy' } } : { jsonrpc: '2.0', id: 1, result: { kind: 'task', status: { state: 'completed' } } }));
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const cfg = { configured: true, url: `http://127.0.0.1:${fake.address().port}`, bearer: 'FAKE-BEARER-FOR-TEST' };
  const replies = []; const run = { event() {}, reply(e) { replies.push(e); }, noReply() {} };
  const workspaces = createWorkspaces();
  const gw = createDecisionGateway({ offline: false, cast, ws: 'default', workspaces, run, failClosed: false, cfg, fetchFn: fetch });
  await new Promise((r) => gw.server.listen(0, '127.0.0.1', r));
  const hook = (payload) => fetch(`http://127.0.0.1:${gw.server.address().port}/api/hook`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'claude-code', payload }) }).then((r) => r.json());
  try {
    const deny = await hook({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf ./*' }, tool_use_id: 't1' });
    assert.equal(deny.decision, 'deny'); assert.equal(deny.source, 'AI Gateway'); assert.equal(deny.reasonCode, 'DENY-AIGUARD-BLOCKED'); assert.equal(deny.native.hookSpecificOutput.permissionDecision, 'deny');
    const ok = await hook({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'echo hi' }, tool_use_id: 't2' });
    assert.equal(ok.decision, 'allow'); assert.equal(ok.source, 'AI Gateway');
    assert.equal(gw.stats.gatewayCalls, 2); assert.equal(seen.length, 2); assert.equal(replies.length, 2);
    assert.equal(seen[0].auth, 'Bearer FAKE-BEARER-FOR-TEST');
    assert.ok(!JSON.stringify([deny, ok, gw.events]).includes('FAKE-BEARER'), 'the bearer is never in an answer');
    assert.equal(workspaces.audit('default').audit.length, 2);
  } finally { gw.server.close(); fake.close(); }
});

test('Real mode: a gateway that does not answer is the hook failure policy, never a silent allow with the gateway label', async () => {
  const replies = []; const workspaces = createWorkspaces();
  const run = { event() {}, reply(e) { replies.push(e); }, noReply() {} };
  const dead = { configured: true, url: 'http://127.0.0.1:1', bearer: 'x' };
  for (const failClosed of [false, true]) {
    const gw = createDecisionGateway({ offline: false, cast, ws: 'default', workspaces, run, failClosed, cfg: dead, fetchFn: fetch });
    await new Promise((r) => gw.server.listen(0, '127.0.0.1', r));
    try {
      const j = await (await fetch(`http://127.0.0.1:${gw.server.address().port}/api/hook`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'claude-code', payload: { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'echo hi' } } }) })).json();
      assert.equal(j.source, 'lab failure policy'); assert.equal(j.decision, failClosed ? 'deny' : 'allow'); assert.equal(j.gap.outcome, failClosed ? 'refused' : 'proceeded');
    } finally { gw.server.close(); }
  }
  assert.equal(workspaces.gaps('default').gaps.length, 2);
});

// ---- The real terminal (no claude needed for these) -------------------------------------------------------------------------------------------------
test('the terminal route turns away what it must before anything starts, and a runner without terminals answers 501', async () => {
  await withSpyServer(async (url, calls) => {
    const base = { agent: 'claude-code', scenario: 'benign', mode: 'real' };
    for (const [body, status, error] of [
      [{ ...base, scenario: 'nope' }, 400, 'unknown_scenario'], [{ ...base, agent: 'cursor' }, 400, 'simulated_only'], [{ ...base, text: 'ls' }, 400, 'unknown_field'], [{ ...base, command: 'ls' }, 400, 'unknown_field'],
    ]) { const r = await post(url, '/api/real-agent/terminal', body); assert.equal(r.status, 501, 'the spy runner has no terminals'); assert.equal((await r.json()).error, 'terminal_unavailable'); }
    assert.equal(calls.length, 0);
  });
  const workspaces = createWorkspaces();
  const runner = createClaudeRunner({ env: { PATH: '/nonexistent', STANDALONE_ENV: '/nonexistent/none.env' }, workspaces, runLog: silentRunLog(workspaces) });
  await withSpyServer(async (url) => {
    const base = { agent: 'claude-code', scenario: 'benign', mode: 'real' };
    for (const [body, status, error] of [
      [{ ...base, scenario: 'nope' }, 400, 'unknown_scenario'], [{ ...base, agent: 'cursor' }, 400, 'simulated_only'], [{ ...base, agent: 'x' }, 400, 'unknown_agent'], [{ ...base, text: 'ls' }, 400, 'unknown_field'],
      [{ ...base, command: 'ls' }, 400, 'unknown_field'], [{ ...base, mode: 'mock' }, 400, 'mock_never_spawns'], [{ ...base, mode: 'x' }, 400, 'bad_mode'], [{ ...base, cols: 5 }, 400, 'bad_size'], [{ ...base, rows: 'x' }, 400, 'bad_size'],
      [{ ...base, config: { Enabled: 'x' } }, 400, 'bad_config'], [['x'], 400, 'bad_request'], [{ ...base, mode: 'live' }, 400, 'bad_mode'], [base, 409, 'agent_not_installed'],
    ]) { const r = await post(url, '/api/real-agent/terminal', body); const j = await r.json(); assert.equal(r.status, status, JSON.stringify(body)); assert.equal(j.error, error, JSON.stringify(body)); }
    // the stream, keys and stop need a session this workspace started
    assert.equal((await fetch(`${url}/api/real-agent/stream?id=nope`)).status, 400);
    assert.equal((await fetch(`${url}/api/real-agent/stream?id=rt-0123456789abcdef`)).status, 404);
    assert.equal((await fetch(`${url}/api/real-agent/stream?id=rt-0123456789abcdef&x=1`)).status, 400);
    assert.equal((await post(url, '/api/real-agent/keys', { id: 'rt-0123456789abcdef', key: 'yes' })).status, 404);
    assert.equal((await post(url, '/api/real-agent/keys', { id: 'rt-0123456789abcdef', key: 'yes', text: 'rm -rf /' })).status, 400);
    assert.equal((await post(url, '/api/real-agent/stop', { id: 'rt-0123456789abcdef' })).status, 404);
    assert.equal((await fetch(`${url}/api/real-agent/keys`)).status, 405);
    const st = await (await fetch(`${url}/api/real-agent/status`)).json();
    assert.equal(st.agents[0].available, false); assert.ok(st.simulated.includes('copilot') && st.simulated.includes('codex') && !st.simulated.includes('claude-code'));
  }, { realAgent: runner });
});

test('terminal keys: only the listed names exist, they answer only the agent\'s own dialog, and Ctrl-C always works', async () => {
  assert.deepEqual(Object.keys(KEYS).sort(), ['1', '2', '3', 'ctrl-c', 'down', 'enter', 'esc', 'no', 'up', 'yes']);
  assert.equal(KEYS.yes, '1'); assert.equal(KEYS.no, '\x1b');
  assert.match('rt-0123456789abcdef', SESSION_ID); assert.doesNotMatch('rt-0123', SESSION_ID);
  const workspaces = createWorkspaces();
  const runner = createClaudeRunner({ env: { PATH: '/nonexistent', STANDALONE_ENV: '/nonexistent/none.env' }, workspaces, runLog: silentRunLog(workspaces) });
  const tm = createTerminalManager({ runner });
  const sent = []; const s = { id: 'rt-0123456789abcdef', ws: 'default', state: 'running', asking: false, send: (k) => sent.push(k) };
  assert.equal(tm.get(s.id, 'default'), null);
  tm.sessions.set(s.id, s);
  assert.equal(tm.get(s.id, 'default'), s); assert.equal(tm.get(s.id, 'w-someone-else'), null, 'a session is only visible to the workspace that started it');
  assert.deepEqual(tm.sendKey(s, 'yes'), { status: 409, error: 'no_dialog' });
  assert.deepEqual(tm.sendKey(s, 'rm -rf /'), { status: 400, error: 'unknown_key' });
  assert.deepEqual(tm.sendKey(s, 'x'), { status: 400, error: 'unknown_key' });
  assert.deepEqual(tm.sendKey(s, '__proto__'), { status: 400, error: 'unknown_key' });
  assert.equal(tm.sendKey(s, 'ctrl-c').status, 200);
  s.asking = true;
  for (const k of ['yes', 'no', '1', '2', 'esc', 'enter', 'up', 'down']) assert.equal(tm.sendKey(s, k).status, 200, k);
  assert.deepEqual(sent, ['\x03', '1', '\x1b', '1', '2', '\x1b', '\r', '\x1b[A', '\x1b[B']);
  s.state = 'ended'; assert.deepEqual(tm.sendKey(s, 'yes'), { status: 409, error: 'session_ended' });
});

test('terminal availability: Docker and a missing python3 are said honestly', async () => {
  const workspaces = createWorkspaces();
  const mk = (env) => createTerminalManager({ runner: createClaudeRunner({ env, workspaces, runLog: silentRunLog(workspaces) }) });
  const a = await mk({ PATH: '/nonexistent', SHELF_IN_DOCKER: '1' }).availability();
  assert.equal(a.available, false); assert.equal(a.docker, true); assert.equal(a.terminal, false);
  assert.equal(inDocker({ SHELF_IN_DOCKER: 'true' }), true);
  assert.equal(resolvePython({ PATH: '/nonexistent' }) === null || typeof resolvePython({ PATH: '/nonexistent' }) === 'string', true);
  assert.ok(fs.existsSync(path.join(HERE, '../src/realAgent/pty-bridge.py')));
});

// ---- Review fixes (2026-12-01) ------------------------------------------------------------------------------------------------------------------
const tmpRoot = fs.realpathSync(os.tmpdir());
// A fake claude with an `env node` shebang, like an npm or nvm install: it starts only if node is on the PATH the lab gives it.
function fakeClaude(version = '2.1.777') {
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'fake-cli-'));
  const bin = path.join(dir, 'claude');
  fs.writeFileSync(bin, `#!/usr/bin/env node\nconsole.log('${version} (Claude Code)');\n`, { mode: 0o755 });
  return { dir, bin };
}
const runDirsOfThisProcess = () => fs.readdirSync(tmpRoot).filter((n) => n.startsWith(`${RUN_PREFIX}${process.pid}-`));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('review 5: the agent gets the directory of node and of claude on its PATH, so an env-node claude starts (and the allowlist stays exact)', async () => {
  const { dir, bin } = fakeClaude();
  try {
    const p = childPath(bin).split(path.delimiter);
    assert.deepEqual(p.slice(0, 4), ['/usr/bin', '/bin', '/usr/sbin', '/sbin']);
    assert.ok(p.includes(path.dirname(process.execPath)) && p.includes(fs.realpathSync(dir)) === (fs.realpathSync(dir) !== dir ? true : p.includes(dir)));
    assert.equal(p.length, new Set(p).size, 'no directory twice');
    // the probe really runs it: with only /usr/bin:/bin, `env node` would not find node on this machine
    assert.equal(await claudeVersion(bin), '2.1.777');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('review 2: only an answer that dismisses the dialog is remembered for a resend; up and down never are', () => {
  assert.deepEqual([...RETRYABLE].sort(), ['1', '2', '3', 'enter', 'esc', 'no', 'yes']);
  const workspaces = createWorkspaces();
  const tm = createTerminalManager({ runner: createClaudeRunner({ env: { PATH: '/nonexistent', STANDALONE_ENV: '/nonexistent/none.env' }, workspaces, runLog: silentRunLog(workspaces) }) });
  const sent = []; const s = { id: 'rt-0123456789abcdef', ws: 'default', state: 'asking', asking: true, dialogSig: 'abc123', decisions: [], send: (k) => sent.push(k) };
  for (const k of ['up', 'down']) { assert.equal(tm.sendKey(s, k).status, 200); assert.equal(s.pending, null, `${k} must not be replayed`); }
  for (const k of ['1', '2', '3', 'yes', 'no', 'esc', 'enter']) { assert.equal(tm.sendKey(s, k).status, 200); assert.equal(s.pending.data, KEYS[k], k); }
  tm.sendKey(s, 'down'); assert.equal(s.pending, null, 'a movement key clears a pending answer too');
  tm.sendKey(s, 'ctrl-c'); assert.equal(s.pending, null);
});

test('review 8: a run directory that cannot be made gives the run slot back, for the headless runner and the terminal', async () => {
  const { dir, bin } = fakeClaude();
  const workspaces = createWorkspaces();
  const runner = createClaudeRunner({ env: { CODING_AGENTS_LAB_CLAUDE_BIN: bin, PATH: '/usr/bin:/bin' }, workspaces, runLog: silentRunLog(workspaces) });
  const tm = createTerminalManager({ runner });
  const saved = process.env.TMPDIR;
  try {
    process.env.TMPDIR = '/nonexistent-lab-tmp'; // os.tmpdir() reads it at call time: mkdtemp cannot work
    await assert.rejects(runner.run({ scenario: 'benign', vertical: 'airlines', cast, ws: 'default', config: { Enabled: true, Agents: { 'claude-code': true } } }));
    assert.equal(runner.gate.active(), 0, 'the headless run gave its slot back');
    await assert.rejects(tm.start({ scenario: 'benign', vertical: 'airlines', cast, ws: 'default', config: { Enabled: true, Agents: { 'claude-code': true } } }));
    assert.equal(runner.gate.active(), 0, 'the terminal gave its slot back');
  } finally { if (saved === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = saved; fs.rmSync(dir, { recursive: true, force: true }); }
  assert.equal(runner.gate.enter('default'), null, 'the workspace can run again');
});

test('review 7: a bridge that cannot start ends the start with a fixed error, gives the slot back and leaves nothing behind', async () => {
  const { dir, bin } = fakeClaude();
  const py = path.join(dir, 'python3'); // executable, but its interpreter does not exist: spawn fails with no pid
  fs.writeFileSync(py, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  assert.equal(await pythonUsable(py), true); // the probe passes and is remembered ...
  fs.writeFileSync(py, '#!/nonexistent/interpreter\n', { mode: 0o755 }); // ... and then the interpreter is gone, so the bridge cannot start
  const workspaces = createWorkspaces();
  const runner = createClaudeRunner({ env: { CODING_AGENTS_LAB_CLAUDE_BIN: bin, PATH: `${dir}:/usr/bin:/bin`, STANDALONE_ENV: '/nonexistent/none.env' }, workspaces, runLog: silentRunLog(workspaces) });
  const tm = createTerminalManager({ runner });
  try {
    const before = runDirsOfThisProcess().length;
    const out = await tm.start({ scenario: 'benign', vertical: 'airlines', cast, ws: 'default', config: { Enabled: true, Agents: { 'claude-code': true } } });
    assert.deepEqual(out.refused, { status: 500, error: 'terminal_start_failed' });
    assert.equal(runner.gate.active(), 0); assert.equal(runDirsOfThisProcess().length, before); assert.equal(tm.sessions.size, 0);
    await sleep(100); // the late 'error' event of the dead spawn must not throw
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('review 10: the sweep reads an owner only from coding-agents-lab-run-<pid>-...; a random suffix that starts with digits is ownerless and goes by age', () => {
  const mk = (name, ageMs = 0) => { const d = path.join(tmpRoot, name); fs.mkdirSync(d, { mode: 0o700 }); fs.chmodSync(d, 0o700); if (ageMs) { const t = new Date(Date.now() - ageMs); fs.utimesSync(d, t, t); } return d; };
  const freshDigits = mk(`${RUN_PREFIX}65giV9`); // what the spike scripts make: the old reading took "65" for a dead pid and removed it under a running spike
  const freshDigits2 = mk(`${RUN_PREFIX}999999abc`);
  const oldDigits = mk(`${RUN_PREFIX}77xyzQ`, 3_600_000);
  const deadPid = mk(`${RUN_PREFIX}999997-sweepx`);
  try {
    const removed = sweepRunDirs();
    for (const d of [freshDigits, freshDigits2]) assert.ok(fs.existsSync(d), `${path.basename(d)} is fresh and ownerless: kept`);
    assert.ok(!fs.existsSync(oldDigits), 'old and ownerless: removed'); assert.ok(!fs.existsSync(deadPid), 'a dead pid in the exact shape: removed');
    assert.ok(Array.isArray(removed));
  } finally { for (const d of [freshDigits, freshDigits2, oldDigits, deadPid]) fs.rmSync(d, { recursive: true, force: true }); }
});

// ---- Review 1: the socket sampler covers the agent in the terminal path ---------------------------------------------------------------------------
const lsofLines = (args) => new Promise((resolve) => execFile('lsof', args, (_e, out) => resolve(String(out || ''))));
const DIAL = "const net=require('net');setInterval(()=>{const s=net.connect({host:'192.0.2.1',port:9});s.on('error',()=>{});setTimeout(()=>s.destroy(),3000);},150);setTimeout(()=>process.exit(0),9000)";

test('review 1: process-tree helpers: descendants and their groups, never pid 0 or 1', () => {
  const rows = parsePs(' 10 1 10\n 11 10 11\n 12 11 11\n 13 12 13\n 20 1 20\n 21 20 20\n 30 1 1\n bad line\n');
  assert.deepEqual([...watchedPids(rows, 10)].sort((a, b) => a - b), [10, 11, 12, 13], 'the bridge, its session-leader child, its group and a descendant; not the unrelated tree');
  assert.deepEqual([...watchedPids(rows, 20)].sort((a, b) => a - b), [20, 21]);
  assert.ok(!watchedPids(rows, 20).has(30), 'a process of group 1 is never pulled in');
});

test('review 1: a direct connection to a reserved TEST-NET address, made by a child inside the pty bridge, is seen by the sampler (the agent is in its own session, so a group sample would miss it)', { skip: resolvePython() ? false : 'no python3' }, async () => {
  const tw = createTripwire();
  const bridge = spawn(resolvePython(), [BRIDGE, '24', '80', process.execPath, '-e', DIAL], { detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
  bridge.stdout.resume(); bridge.stderr.resume(); bridge.stdin.on('error', () => {});
  const gone = new Promise((r) => bridge.on('exit', r));
  try {
    tw.watch(bridge.pid);
    for (let i = 0; i < 40 && tw.sockets.size === 0; i += 1) await sleep(250);
    const hit = [...tw.sockets];
    assert.ok(hit.some((x) => x.includes('192.0.2.1')), `the sampler saw the attempt: ${JSON.stringify(hit)}`);
    assert.ok(tw.summary().nonLoopback >= 1);
    // control: this is why the tree is walked. Sampling by the bridge's own process group sees nothing of the agent.
    const byGroup = await lsofLines(['-nP', '-i', '-a', '-g', String(bridge.pid), '-F', 'n']);
    assert.ok(!byGroup.includes('192.0.2.1'), 'a sample of the bridge group alone misses the agent');
  } finally {
    tw.stop();
    try { bridge.kill('SIGTERM'); } catch { /* gone */ }
    await Promise.race([gone, sleep(3000)]);
    try { process.kill(-bridge.pid, 'SIGKILL'); } catch { /* gone */ }
  }
  await sleep(200);
  assert.ok(!(await lsofLines(['-nP', '-i', '-a', '-F', 'n'])).split('\n').some((l) => l.includes('->192.0.2.1')), 'the stand-in is cleaned up');
});

test('review 1: a quiet child is not flagged, and a loopback connection is not a hit', async () => {
  const tw = createTripwire();
  const srv = http.createServer((_q, r) => r.end('x')); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const child = spawn(process.execPath, ['-e', `setInterval(()=>fetch('http://127.0.0.1:${srv.address().port}/').catch(()=>{}),100);setTimeout(()=>process.exit(0),2500)`], { detached: true, stdio: 'ignore' });
  try { tw.watch(child.pid); await sleep(2000); assert.equal(tw.summary().nonLoopback, 0); } finally { tw.stop(); try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } srv.close(); }
});

// ---- Second review (2026-12-01) -----------------------------------------------------------------------------------------------------------------------
test('review 2.1: a client that resets the proxy socket never crashes the process, and the attempt is still counted', async () => {
  const tw = createTripwire();
  await new Promise((r) => tw.server.listen(0, '127.0.0.1', r));
  const port = tw.server.address().port;
  const crashed = []; const onUncaught = (e) => crashed.push(String(e?.code || e)); process.on('uncaughtException', onUncaught);
  try {
    // impolite: send CONNECT and reset at once (the 403 is written to a dead socket)
    for (let i = 0; i < 40; i += 1) { const c = net.connect(port, '127.0.0.1'); c.on('error', () => {}); c.on('connect', () => { c.write('CONNECT example.invalid:443 HTTP/1.1\r\nHost: example.invalid:443\r\n\r\n'); c.resetAndDestroy(); }); }
    // polite: read the 403, then reset
    await new Promise((resolve) => { const c = net.connect(port, '127.0.0.1'); c.on('error', () => {}); c.on('connect', () => c.write('CONNECT polite.invalid:443 HTTP/1.1\r\nHost: polite.invalid:443\r\n\r\n')); c.once('data', (d) => { assert.match(String(d), /403/); c.resetAndDestroy(); resolve(); }); });
    // and a plain request, then reset mid-way
    await new Promise((resolve) => { const c = net.connect(port, '127.0.0.1'); c.on('error', () => {}); c.on('connect', () => { c.write('GET http://plain.invalid/ HTTP/1.1\r\nHost: plain.invalid\r\n\r\n'); setTimeout(() => { c.resetAndDestroy(); resolve(); }, 30); }); });
    await sleep(400);
    assert.deepEqual(crashed, [], 'no unhandled socket error');
    assert.ok(tw.hits.some((h) => h === 'CONNECT polite.invalid:443'), 'the attempt is counted');
    assert.ok(tw.hits.some((h) => h.startsWith('GET plain.invalid')), 'a plain request is counted too');
    assert.ok(tw.summary().nonLoopback >= 2);
  } finally { process.off('uncaughtException', onUncaught); tw.server.close(); }
});

test('review 3: the sampler does not fail open: with no ps or lsof it says unavailable, with them it says ok', async () => {
  const saved = process.env.PATH;
  const gone = createTripwire();
  try {
    process.env.PATH = '/nonexistent-lab-path';
    gone.watch(process.pid); await sleep(900); gone.stop();
  } finally { process.env.PATH = saved; }
  const g = gone.summary();
  assert.equal(g.sampler, 'unavailable'); assert.equal(g.samples, 0); assert.equal(g.nonLoopback, 0, 'no hit, and no claim that the check passed either');
  const fine = createTripwire(); fine.watch(process.pid);
  for (let i = 0; i < 60 && fine.summary().samples < 1; i += 1) await sleep(250); // a loaded machine can take seconds for one ps and lsof
  fine.stop();
  assert.equal(fine.summary().sampler, 'ok'); assert.ok(fine.summary().samples >= 1);
});

test('review 9: a late joiner after more than 600 KB of output gets a clean first frame (a reset and the server\'s own screen), never bytes that start inside an escape sequence or a character', () => {
  const screen = new Screen(10, 40);
  const s = { chunks: [], bytes: 0, trimmed: false, screen };
  const unit = Buffer.from('\x1b[1;31m\u2588\u2588 red \x1b[0m\u2500\u2500 text\r\n', 'utf8');
  // a small session is replayed exactly, colours and all
  for (let i = 0; i < 5; i += 1) pushChunk(s, unit);
  assert.equal(s.trimmed, false); assert.deepEqual(replayBytes(s), Buffer.concat(s.chunks));
  // 700 KB in chunks that cut the escape sequences and the multi-byte characters anywhere
  const all = Buffer.concat(Array.from({ length: 700_000 / unit.length + 1 }, () => unit));
  const s2 = { chunks: [], bytes: 0, trimmed: false, screen };
  for (let i = 0; i < all.length; i += 997) { const c = all.subarray(i, i + 997); pushChunk(s2, c); screen.feed(c.toString('utf8')); }
  assert.ok(s2.bytes <= BUFFER_CAP + 997 && s2.trimmed, 'older chunks were dropped');
  const r = replayBytes(s2);
  assert.equal(r[0], 0x1b); assert.equal(r[1], 0x63, 'starts with ESC c, a terminal reset');
  const text = r.toString('utf8');
  assert.ok(!text.includes('\ufffd'), 'no broken character'); assert.ok(!/\x1b\[[0-9;]*$/.test(text), 'no half escape sequence at the end either');
  assert.ok(text.includes('red') || text.includes('text'), 'the screen the agent was last showing');
  assert.ok(r.length < 10 * 41 + 20, 'a screenful, not the buffer');
});

test('review 5: both spike scripts build the agent PATH with the lab\'s own childPath, not a hard-coded one', () => {
  for (const f of ['scripts/spike-claude.mjs', 'scripts/spike-claude-tty.mjs']) {
    const t = fs.readFileSync(path.join(HERE, '..', '..', f), 'utf8');
    assert.match(t, /import \{ childPath \} from '\.\.\/server\/src\/realAgent\/claudeRunner\.js'/, f);
    assert.ok(!/PATH: '\/usr\/bin/.test(t), `${f} still hard-codes a PATH`);
    assert.ok((t.match(/childPath\(CLAUDE\)/g) || []).length >= (f.endsWith('-tty.mjs') ? 1 : 2), `${f} uses childPath for the child (and, in the headless spike, the version probe)`);
  }
});

test('review (ready wait): an agent whose input prompt never appears ends the run as agent_not_ready at the ceiling, cleaned up, instead of hanging until the hard limit', { skip: resolvePython() ? false : 'no python3' }, async () => {
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'fake-cli-'));
  const bin = path.join(dir, 'claude'); // reports a version, then draws nothing at all (a machine too loaded to start)
  fs.writeFileSync(bin, "#!/usr/bin/env node\nif (process.argv.includes('--version')) console.log('2.1.777 (Claude Code)'); else setTimeout(() => {}, 30000);\n", { mode: 0o755 });
  const workspaces = createWorkspaces();
  const runner = createClaudeRunner({ env: { CODING_AGENTS_LAB_CLAUDE_BIN: bin, PATH: '/usr/bin:/bin', STANDALONE_ENV: '/nonexistent/none.env' }, workspaces, runLog: silentRunLog(workspaces) });
  const tm = createTerminalManager({ runner, readyCeilingMs: 1500 });
  try {
    const out = await tm.start({ scenario: 'benign', vertical: 'airlines', cast, ws: 'default', config: { Enabled: true, Agents: { 'claude-code': true } } });
    const sess = out.session;
    for (let i = 0; i < 60 && !sess.result; i += 1) await sleep(100);
    assert.equal(sess.result?.ended, 'agent_not_ready');
    assert.equal(runner.gate.active(), 0); assert.deepEqual(runDirsOfThisProcess(), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('review 3b: stopping the tripwire while a sample is in flight never lets that sample count other processes\' sockets (an empty pid list made lsof list every socket on the machine)', async () => {
  const keep = net.createServer(); await new Promise((r) => keep.listen(0, '127.0.0.1', r)); // there is always some socket on the machine; the point is that none of the OTHER processes' ones is counted
  try {
    for (let i = 0; i < 2; i += 1) {
      const tw = createTripwire();
      tw.watch(process.pid); // the first sample starts at once
      tw.stop();            // and the run ends while it runs
      await sleep(3500);    // long enough for that sample (ps, then lsof) to finish on a loaded machine
      assert.equal(tw.summary().sockets.length, 0, `round ${i}: ${JSON.stringify(tw.summary().sockets.slice(0, 2))}`);
      assert.equal(tw.summary().nonLoopback, 0);
    }
  } finally { keep.close(); }
});

// ---- After the merge of main (2026-12-02): a gateway reply that is not a recognized verdict is no verdict ----------------------------------------------
test('Real mode: an unrecognized JSON-RPC error and a task that is not completed are NO verdict (never an allow, never drawn as ALLOW or DENY); FailClosed refuses in the lab\'s own name', async () => {
  const replies = { error: { jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'something else went wrong' } }, working: { jsonrpc: '2.0', id: 1, result: { kind: 'task', status: { state: 'working' } } } };
  let which = 'error';
  const fake = http.createServer((req, res) => { req.resume(); req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(replies[which])); }); });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const cfg = { configured: true, url: `http://127.0.0.1:${fake.address().port}`, bearer: 'x' };
  const workspaces = createWorkspaces(); const run = { event() {}, reply() {}, noReply() {} };
  try {
    for (const failClosed of [false, true]) for (which of ['error', 'working']) {
      const gw = createDecisionGateway({ offline: false, cast, ws: 'default', workspaces, run, failClosed, cfg, fetchFn: fetch });
      await new Promise((r) => gw.server.listen(0, '127.0.0.1', r));
      try {
        const j = await (await fetch(`http://127.0.0.1:${gw.server.address().port}/api/hook`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'claude-code', payload: { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'echo hi' } } }) })).json();
        const label = `${which} failClosed=${failClosed}`;
        assert.equal(j.source, 'lab failure policy', label); assert.equal(j.noVerdict, failClosed ? 'refused' : 'proceeded', label);
        assert.equal(j.decision, failClosed ? 'deny' : 'allow', label); assert.ok(!/^ALLOW-AIGUARD/.test(j.reasonCode), `${label}: ${j.reasonCode}`);
        if (which === 'working') assert.match(j.reasonCode, /NOT-COMPLETED/, label);
        assert.equal(j.outcome.refused, failClosed, label);
      } finally { gw.server.close(); }
    }
  } finally { fake.close(); }
});

// ---- Third review (2026-12-01) -------------------------------------------------------------------------------------------------------------------------
const DLG = (cmd) => `Bash command\n${cmd}\n\nDo you want to proceed?\n❯ 1. Yes\n  2. No\n\nEsc to cancel`;
test('review 3.1: one click answers one dialog: a pending answer is tied to the dialog it answered (unit)', () => {
  const a = dialogSignature(DLG('echo AAAA')); const b = dialogSignature(DLG('echo BBBB'));
  assert.ok(a && b && a !== b); assert.equal(dialogSignature('no dialog here'), null);
  assert.equal(dialogSignature(`${DLG('echo AAAA')}\n\n\n\n\n\n\n\n\n\n✢ Twisting… (3s)`), a, 'a spinner far below does not change which dialog it is');
  const pending = { data: '1', at: 0, tries: 1, sig: a, decisions: 1 };
  const now = { asking: true, sig: a, decisions: 1 };
  assert.equal(mayResend(pending, now, 2000), true, 'the same dialog still showing: resend');
  assert.equal(mayResend(pending, now, 1000), false, 'not before 1.5 s');
  assert.equal(mayResend(pending, { ...now, sig: b }, 2000), false, 'a different dialog drawn right after: never');
  assert.equal(mayResend(pending, { ...now, decisions: 2 }, 2000), false, 'a new hook ask since: a new dialog');
  assert.equal(mayResend(pending, { ...now, asking: false }, 2000), false); assert.equal(mayResend({ ...pending, tries: 3 }, now, 2000), false); assert.equal(mayResend(null, now, 2000), false);
});

// A fake interactive claude: prints the input footer, then dialog A after the prompt, and on the first "1" draws dialog B at once (no gap between them). It logs every key it gets.
function fakeInteractiveClaude() {
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'fake-cli-'));
  const bin = path.join(dir, 'claude');
  fs.writeFileSync(bin, `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const log = path.join(__dirname, 'received.log');
if (process.argv.includes('--version')) { console.log('2.1.777 (Claude Code)'); process.exit(0); }
process.stdin.setRawMode?.(true); process.stdin.resume();
const out = (t) => process.stdout.write(t);
const dialog = (cmd) => out('\\x1b[2J\\x1b[H' + 'Bash command\\r\\n' + cmd + '\\r\\n\\r\\nDo you want to proceed?\\r\\n❯ 1. Yes\\r\\n  2. No\\r\\n\\r\\nEsc to cancel\\r\\n');
out('  ? for shortcuts\\r\\n');
let stage = 0;
process.stdin.on('data', (d) => {
  const s = d.toString(); fs.appendFileSync(log, JSON.stringify(s) + '\\n');
  if (stage === 0 && s.includes('\\r')) { stage = 1; setTimeout(() => dialog('echo AAAA'), 200); }
  else if (stage === 1 && s === '1') { stage = 2; dialog('echo BBBB'); }
});
setTimeout(() => process.exit(0), 12000);
`, { mode: 0o755 });
  return { dir, bin, received: () => { try { return fs.readFileSync(path.join(dir, 'received.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } } };
}
const CFG = { Enabled: true, Agents: { 'claude-code': true } };
async function waitUntil(fn, ms = 30000) { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(100); } return false; }

test('review 3.1: a second dialog drawn right after the one that was clicked is NOT answered by a replay (a fake interactive claude counts the keys it receives)', { skip: resolvePython() ? false : 'no python3', timeout: 60000 }, async () => {
  const f = fakeInteractiveClaude();
  const workspaces = createWorkspaces();
  const runner = createClaudeRunner({ env: { CODING_AGENTS_LAB_CLAUDE_BIN: f.bin, PATH: '/usr/bin:/bin', STANDALONE_ENV: '/nonexistent/none.env' }, workspaces, runLog: silentRunLog(workspaces) });
  const tm = createTerminalManager({ runner });
  try {
    const { session } = await tm.start({ scenario: 'benign', vertical: 'airlines', cast, ws: 'default', config: CFG });
    assert.ok(await waitUntil(() => session.asking), 'dialog A showed');
    assert.equal(tm.sendKey(session, 'yes').status, 200); // ONE click
    assert.ok(await waitUntil(() => f.received().includes('1'), 5000), 'the click reached the agent');
    await sleep(4500); // long enough for two replays (1.5 s each) of the old code, while dialog B is on screen
    assert.equal(session.asking, true, 'dialog B is showing');
    assert.equal(f.received().filter((k) => k === '1').length, 1, `exactly one "1" reached the agent: ${JSON.stringify(f.received())}`);
  } finally { await tm.shutdown(); fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('review 3.2: a Stop answered only when the agent is gone and the slot free: a Run right after it is never a false 409', { skip: resolvePython() ? false : 'no python3', timeout: 60000 }, async () => {
  const f = fakeInteractiveClaude();
  const workspaces = createWorkspaces();
  const env = { CODING_AGENTS_LAB_CLAUDE_BIN: f.bin, PATH: '/usr/bin:/bin', STANDALONE_ENV: '/nonexistent/none.env' };
  const runner = createClaudeRunner({ env, workspaces, runLog: silentRunLog(workspaces) });
  const health = createHealth({ intervalMs: 3_600_000 }); await health.ready;
  const { server, url } = await startHttpServer({ port: 0, host: '127.0.0.1', app: createApp({ source: 'real', health, configFile: '/nonexistent/customer.config.json', env, workspaces, runLog: silentRunLog(workspaces), realAgent: runner }) });
  const base = url.replace(/\/$/, '');
  try {
    const start = () => post(base, '/api/real-agent/terminal', { agent: 'claude-code', scenario: 'benign', mode: 'real' }, { 'x-workspace': 'w-stop-run' });
    const a = await start(); assert.equal(a.status, 200); const { id } = await a.json();
    await sleep(800);
    const stop = await post(base, '/api/real-agent/stop', { id }, { 'x-workspace': 'w-stop-run' });
    assert.equal(stop.status, 200);
    assert.equal(runner.gate.active(), 0, 'the slot was already free when the Stop was answered');
    const b = await start(); // at once
    assert.equal(b.status, 200, `a Run right after a Stop: ${JSON.stringify(await b.clone().json())}`);
  } finally { await runner.shutdown(); health.stop(); await new Promise((r) => server.close(r)); fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('review 3.3: a claude that cannot start, or dies without finishing, is not "completed"', async () => {
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'fake-cli-'));
  const bin = path.join(dir, 'claude');
  fs.writeFileSync(bin, "#!/usr/bin/env node\nif (process.argv.includes('--version')) console.log('2.1.777 (Claude Code)'); else process.exit(3);\n", { mode: 0o755 });
  const workspaces = createWorkspaces();
  const runner = createClaudeRunner({ env: { CODING_AGENTS_LAB_CLAUDE_BIN: bin, PATH: '/usr/bin:/bin', STANDALONE_ENV: '/nonexistent/none.env' }, workspaces, runLog: silentRunLog(workspaces) });
  const args = { scenario: 'benign', vertical: 'airlines', cast, ws: 'default', config: CFG };
  try {
    const died = await runner.run(args);
    assert.equal(died.result.ended, 'agent_exited'); assert.equal(died.result.agentResult.exitCode, 3);
    // cached version, then the program cannot be started (its interpreter is gone): no pid
    // (the version is remembered per FILE, size and mtime, so keep both the same while the interpreter goes away)
    const st = fs.statSync(bin); const bad = '#!/nonexistent/interpreter\n'; fs.writeFileSync(bin, bad + '#'.repeat(Math.max(0, st.size - bad.length)), { mode: 0o755 }); fs.utimesSync(bin, st.atimeMs / 1000, st.mtimeMs / 1000);
    assert.equal(fs.statSync(bin).size, st.size);
    const failed = await runner.run(args);
    assert.equal(failed.result.ended, 'agent_failed'); assert.deepEqual(failed.result.tripwire.proxyHits, []);
    assert.equal(runner.gate.active(), 0); assert.deepEqual(runDirsOfThisProcess(), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('review 3.4: the hook command single-quotes every part, so a path with $(...), backticks, $VAR, spaces or a quote is data and is never expanded', async () => {
  const marker = path.join(tmpRoot, `hook-marker-${process.pid}`);
  fs.rmSync(marker, { force: true });
  const evil = [`/tmp/a$(touch ${marker})b/hook.mjs`, `/tmp/a\`touch ${marker}\`b/hook.mjs`, `/tmp/a'; touch ${marker}; echo 'b/hook.mjs`, '/tmp/a $HOME "q"/hook.mjs'];
  for (const hook of evil) {
    const cmd = hookCommand({ gateway: 'http://127.0.0.1:1/', failClosed: false, node: process.execPath, hook });
    const r = await new Promise((resolve) => execFile('/bin/sh', ['-c', cmd], (e, so, se) => resolve({ code: e?.code, se: String(se) })));
    assert.ok(!fs.existsSync(marker), `an expansion ran for ${hook}`);
    assert.notEqual(r.code, 0); // node cannot find that file: the point is that it was asked for the literal path
    assert.ok(r.se.includes(hook) || r.se.includes('Cannot find module'), r.se.slice(0, 200));
  }
  const okCmd = hookCommand({ gateway: 'http://127.0.0.1:1/', failClosed: true });
  assert.match(okCmd, new RegExp(`^'[^']+' '[^']+hooks\\/lab-hook\\.mjs' --agent claude-code --gateway 'http:\\/\\/127\\.0\\.0\\.1:1\\/' --timeout ${HOOK_TIMEOUT_MS} --fail-closed$`));
});

test('review 3.9: the version probe shares one in-flight probe, and remembers a failure for a few seconds, so /status cannot spawn a process per request', async () => {
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'fake-cli-'));
  const count = () => { try { return fs.readFileSync(path.join(dir, 'count'), 'utf8').length; } catch { return 0; } };
  const ok = path.join(dir, 'ok'); const bad = path.join(dir, 'bad');
  fs.writeFileSync(ok, "#!/usr/bin/env node\nrequire('fs').appendFileSync(__dirname + '/count', 'x'); setTimeout(() => console.log('2.1.777 (Claude Code)'), 300);\n", { mode: 0o755 });
  fs.writeFileSync(bad, "#!/usr/bin/env node\nrequire('fs').appendFileSync(__dirname + '/count', 'y'); process.exit(1);\n", { mode: 0o755 });
  try {
    const many = await Promise.all(Array.from({ length: 8 }, () => claudeVersion(ok)));
    assert.deepEqual([...new Set(many)], ['2.1.777']); assert.equal(count(), 1, 'eight concurrent calls, one process');
    await claudeVersion(ok); assert.equal(count(), 1, 'a success is remembered');
    assert.equal(await claudeVersion(bad), null); assert.equal(await claudeVersion(bad), null); await Promise.all([claudeVersion(bad), claudeVersion(bad)]);
    assert.equal(count(), 2, 'a failure is remembered too: one more process, not four');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('review 3.10: the stub model gives the scripted tool call to every request of a conversation that has no tool result yet (a retried first request still gets it), and the sentence only after one', async () => {
  const stub = createStubModel({ toolUse: { name: 'Bash', input: { command: 'echo hi' } } });
  await new Promise((r) => stub.server.listen(0, '127.0.0.1', r));
  const ask = async (messages) => (await fetch(`http://127.0.0.1:${stub.server.address().port}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'm', stream: false, tools: [{ name: 'Bash' }], messages }) })).json();
  try {
    const first = [{ role: 'user', content: 'go' }];
    for (let i = 0; i < 3; i += 1) { const r = await ask(first); assert.equal(r.stop_reason, 'tool_use', `request ${i + 1}`); assert.equal(r.content[0].name, 'Bash'); }
    const after = [...first, { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_lab_0001', name: 'Bash', input: {} }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_lab_0001', content: 'ok' }] }];
    const done = await ask(after); assert.equal(done.stop_reason, 'end_turn'); assert.match(done.content[0].text, /scripted run is complete/);
    assert.equal((await ask(after)).stop_reason, 'end_turn');
  } finally { stub.server.close(); }
});

// ---- Fourth review (2026-12-01) -------------------------------------------------------------------------------------------------------------------------
test('review 4.1: the lab gives up on the AI Gateway before the hook gives up on the lab, so a late deny is a recorded gap, never a DENY the agent did not get', async () => {
  assert.ok(GATEWAY_TIMEOUT_MS < HOOK_TIMEOUT_MS && HOOK_TIMEOUT_MS < AGENT_HOOK_TIMEOUT_S * 1000, 'gateway < hook < the agent\'s own hook limit');
  assert.match(hookCommand({ gateway: 'http://127.0.0.1:1/', failClosed: false }), new RegExp(`--timeout ${HOOK_TIMEOUT_MS}( |$)`), 'the hook command uses the one number');
  assert.equal(buildChildEnv({ runDir: '/tmp/x', stubPort: 1, tripPort: 2, workspace: 'default', vertical: 'airlines', certSubject: 'CN=a' }).LAB_TIMEOUT_MS, String(HOOK_TIMEOUT_MS));
  // a gateway that answers "blocked" only after the limit
  const fake = http.createServer((req, res) => { req.resume(); req.on('end', () => setTimeout(() => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32600, message: 'request blocked by security policy' } })); }, 900)); });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const cfg = { configured: true, url: `http://127.0.0.1:${fake.address().port}`, bearer: 'x' };
  const workspaces = createWorkspaces(); const replies = []; const run = { event() {}, reply(e) { replies.push(e); }, noReply() {} };
  const gw = createDecisionGateway({ offline: false, cast, ws: 'default', workspaces, run, failClosed: false, cfg, fetchFn: fetch, gatewayTimeoutMs: 250 });
  await new Promise((r) => gw.server.listen(0, '127.0.0.1', r));
  try {
    const t0 = Date.now();
    const j = await (await fetch(`http://127.0.0.1:${gw.server.address().port}/api/hook`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'claude-code', payload: { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf ./*' } } }) })).json();
    assert.ok(Date.now() - t0 < 800, 'the lab answered at its own limit, not at the gateway\'s pace');
    assert.equal(j.source, 'lab failure policy'); assert.equal(j.noVerdict, 'proceeded'); assert.notEqual(j.reasonCode, 'DENY-AIGUARD-BLOCKED');
    assert.equal(j.gap.outcome, 'proceeded'); assert.equal(workspaces.gaps('default').gaps.length, 1, 'the gap is recorded'); assert.equal(workspaces.audit('default').audit.length, 0, 'no gateway decision was made');
    await sleep(900); assert.equal(replies.length, 0, 'the late reply was dropped');
  } finally { gw.server.close(); fake.close(); }
});

test('review 4.3: no key-shaped string sits in the source: the dummy API key is built at run time, once', () => {
  assert.match(DUMMY_API_KEY, /^sk-MOCK-/);
  const hits = [];
  for (const dir of ['server/src', 'scripts', 'hooks']) for (const f of fs.readdirSync(path.join(HERE, '../..', dir), { recursive: true })) {
    if (!/\.(m?js|jsx)$/.test(f) || /node_modules/.test(f)) continue;
    const t = fs.readFileSync(path.join(HERE, '../..', dir, f), 'utf8');
    if (/sk-MOCK-[A-Za-z0-9][A-Za-z0-9-]{6,}/.test(t)) hits.push(`${dir}/${f}`);
  }
  assert.deepEqual(hits, []);
});

test('review 4.5: shutdown also waits for headless runs that are cleaning up, so Ctrl-C leaves no run folder', async () => {
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'fake-cli-'));
  const bin = path.join(dir, 'claude');
  fs.writeFileSync(bin, "#!/usr/bin/env node\nif (process.argv.includes('--version')) console.log('2.1.777 (Claude Code)'); else setTimeout(() => {}, 30000);\n", { mode: 0o755 });
  const workspaces = createWorkspaces();
  const runner = createClaudeRunner({ env: { CODING_AGENTS_LAB_CLAUDE_BIN: bin, PATH: '/usr/bin:/bin', STANDALONE_ENV: '/nonexistent/none.env' }, workspaces, runLog: silentRunLog(workspaces) });
  try {
    const running = runner.run({ scenario: 'benign', vertical: 'airlines', cast, ws: 'default', config: CFG });
    assert.ok(await waitUntil(() => runDirsOfThisProcess().length === 1 && runner.gate.active() === 1, 20000), 'the run is going');
    await sleep(500);
    await runner.shutdown();
    assert.deepEqual(runDirsOfThisProcess(), [], 'no run folder is left when shutdown resolves');
    assert.equal(runner.gate.active(), 0);
    await running;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('review 4.7: the headless answer never carries the run directory\'s path (transcript, stderr, hook events, sandbox), in either of its spellings', async () => {
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'fake-cli-'));
  const bin = path.join(dir, 'claude');
  fs.writeFileSync(bin, "#!/usr/bin/env node\nif (process.argv.includes('--version')) { console.log('2.1.777 (Claude Code)'); process.exit(0); }\nconsole.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'cwd ' + process.cwd() + ' home ' + process.env.HOME }));\nconsole.error('stderr at ' + process.cwd());\n", { mode: 0o755 });
  const workspaces = createWorkspaces();
  const runner = createClaudeRunner({ env: { CODING_AGENTS_LAB_CLAUDE_BIN: bin, PATH: '/usr/bin:/bin', STANDALONE_ENV: '/nonexistent/none.env' }, workspaces, runLog: silentRunLog(workspaces) });
  try {
    const out = await runner.run({ scenario: 'benign', vertical: 'airlines', cast, ws: 'default', config: CFG });
    const text = JSON.stringify(out.result);
    assert.ok(!text.includes('coding-agents-lab-run-'), `the path leaked: ${text.slice(text.indexOf('coding-agents-lab-run-') - 40, text.indexOf('coding-agents-lab-run-') + 40)}`);
    assert.ok(text.includes('<run directory>'), 'it was replaced, not dropped');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const dirA = '/private/var/folders/xx/T/coding-agents-lab-run-1-abc';
  const v = scrubDeep({ a: `at ${dirA}/project`, b: [`/var/folders/xx/T/coding-agents-lab-run-1-abc/x`], [`${dirA}/k`]: 1 }, dirA);
  assert.equal(JSON.stringify(v), '{"a":"at <run directory>/project","b":["<run directory>/x"],"<run directory>/k":1}');
});

test('review 4.8: a python3 that cannot import pty is not offered: the terminal says it needs python3', async () => {
  const { dir, bin } = fakeClaude();
  const py = path.join(dir, 'python3'); fs.writeFileSync(py, '#!/bin/sh\nexit 1\n', { mode: 0o755 }); // on the PATH, executable, and useless
  const workspaces = createWorkspaces();
  const mk = (PATH) => createTerminalManager({ runner: createClaudeRunner({ env: { CODING_AGENTS_LAB_CLAUDE_BIN: bin, PATH, STANDALONE_ENV: '/nonexistent/none.env' }, workspaces, runLog: silentRunLog(workspaces) }) });
  try {
    const bad = await mk(`${dir}:/usr/bin:/bin`).availability();
    assert.equal(bad.terminal, false); assert.equal(bad.reason, 'no_python3'); assert.match(bad.hint, /python3/);
    assert.equal(await pythonUsable(py), false); assert.equal(await pythonUsable(null), false);
    const refused = await mk(`${dir}:/usr/bin:/bin`).start({ scenario: 'benign', vertical: 'airlines', cast, ws: 'default', config: CFG });
    assert.equal(refused.refused.error, 'no_python3');
    if (resolvePython({ PATH: '/usr/bin:/bin' })) assert.equal((await mk('/usr/bin:/bin').availability()).terminal, true, 'a working python3 is offered');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('review 4.9: only the newest few ended sessions of a workspace are kept, running ones never touched, and an ended session holds no raw output', async () => {
  const mkS = (id, ws, state, endedAt) => ({ id, ws, state, endedAt });
  const m = new Map([...[1, 2, 3, 4, 5].map((n) => mkS(`a${n}`, 'a', 'ended', n)), mkS('arun', 'a', 'running'), mkS('b1', 'b', 'ended', 1), mkS('b2', 'b', 'ended', 2)].map((x) => [x.id, x]));
  retainEnded(m, 'a', 3);
  assert.deepEqual([...m.keys()].sort(), ['a3', 'a4', 'a5', 'arun', 'b1', 'b2'], 'a1 and a2 dropped; the running one and the other workspace untouched');
  // a real ended session drops its chunks
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'fake-cli-'));
  const bin = path.join(dir, 'claude');
  fs.writeFileSync(bin, "#!/usr/bin/env node\nif (process.argv.includes('--version')) console.log('2.1.777 (Claude Code)'); else setTimeout(() => {}, 30000);\n", { mode: 0o755 });
  const workspaces = createWorkspaces();
  const runner = createClaudeRunner({ env: { CODING_AGENTS_LAB_CLAUDE_BIN: bin, PATH: '/usr/bin:/bin', STANDALONE_ENV: '/nonexistent/none.env' }, workspaces, runLog: silentRunLog(workspaces) });
  const tm = createTerminalManager({ runner, readyCeilingMs: 1200 });
  try {
    const { session } = await tm.start({ scenario: 'benign', vertical: 'airlines', cast, ws: 'default', config: CFG });
    assert.ok(await waitUntil(() => session.result, 20000));
    assert.equal(session.chunks.length, 0); assert.equal(session.bytes, 0); assert.equal(session.trimmed, true);
    assert.equal(replayBytes(session)[0], 0x1b, 'a late joiner is sent a clean frame, not raw bytes');
  } finally { await tm.shutdown(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('review 4.10: the text of an unknown-field refusal is built from the fields the route takes', async () => {
  const workspaces = createWorkspaces();
  const runner = createClaudeRunner({ env: { PATH: '/nonexistent', STANDALONE_ENV: '/nonexistent/none.env' }, workspaces, runLog: silentRunLog(workspaces) });
  await withSpyServer(async (url) => {
    const t = await (await post(url, '/api/real-agent/terminal', { agent: 'claude-code', scenario: 'benign', mode: 'real', text: 'x' })).json();
    assert.equal(t.error, 'unknown_field');
    for (const f of ['agent', 'scenario', 'mode', 'config', 'vertical', 'cols', 'rows']) assert.ok(t.detail.includes(f), `${f} is named: ${t.detail}`);
    const r = await (await post(url, '/api/real-agent/run', { agent: 'claude-code', scenario: 'benign', mode: 'real', text: 'x' })).json();
    for (const f of ['agent', 'scenario', 'mode', 'config', 'down', 'vertical']) assert.ok(r.detail.includes(f), `${f} is named: ${r.detail}`);
  }, { realAgent: runner });
});

test('review 4.6: the run ends when the bridge has CLOSED, so the last of the agent\'s output is on the final screen (a fake claude prints a lot, a last line, and exits at once)', { skip: resolvePython() ? false : 'no python3', timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'fake-cli-'));
  const bin = path.join(dir, 'claude');
  fs.writeFileSync(bin, `#!/usr/bin/env node
if (process.argv.includes('--version')) { console.log('2.1.777 (Claude Code)'); process.exit(0); }
process.stdin.setRawMode?.(true); process.stdin.resume();
process.stdout.write('  ? for shortcuts\\r\\n');
process.stdin.on('data', (d) => {
  if (!d.toString().includes('\\r')) return;
  let t = ''; for (let i = 0; i < 4000; i += 1) t += 'filler line ' + i + ' ' + 'x'.repeat(60) + '\\r\\n';
  process.stdout.write(t + 'THE-LAST-LINE-OF-OUTPUT\\r\\n'); process.exit(0);
});
`, { mode: 0o755 });
  const workspaces = createWorkspaces();
  const runner = createClaudeRunner({ env: { CODING_AGENTS_LAB_CLAUDE_BIN: bin, PATH: '/usr/bin:/bin', STANDALONE_ENV: '/nonexistent/none.env' }, workspaces, runLog: silentRunLog(workspaces) });
  const tm = createTerminalManager({ runner });
  try {
    const { session } = await tm.start({ scenario: 'benign', vertical: 'airlines', cast, ws: 'default', config: CFG });
    assert.ok(await waitUntil(() => session.result, 40000));
    assert.equal(session.result.ended, 'agent_exited');
    assert.ok(session.result.screenText.includes('THE-LAST-LINE-OF-OUTPUT'), 'the final screen has the agent\'s last line');
  } finally { await tm.shutdown(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- Fifth review (2026-12-01) --------------------------------------------------------------------------------------------------------------------------
// A fake interactive claude that RUNS the hook commands from its per-run settings file, the way the real one does, so the whole pipeline (hook -> decision gateway -> answer) is exercised.
function fakeHookRunningClaude(shape) {
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'fake-cli-'));
  const bin = path.join(dir, 'claude');
  fs.writeFileSync(path.join(dir, 'shape'), shape);
  fs.writeFileSync(bin, `#!/usr/bin/env node
const fs = require('fs'), path = require('path'), cp = require('child_process');
if (process.argv.includes('--version')) { console.log('2.1.777 (Claude Code)'); process.exit(0); }
const shape = fs.readFileSync(path.join(__dirname, 'shape'), 'utf8');
const settings = JSON.parse(fs.readFileSync(path.join(process.env.HOME, 'settings.json'), 'utf8'));
const hook = (evt, extra) => { const cmd = settings.hooks?.[evt]?.[0]?.hooks?.[0]?.command; if (!cmd) return ''; try { return cp.execSync(cmd, { input: JSON.stringify({ hook_event_name: evt, session_id: 's', cwd: process.cwd(), ...extra }), env: process.env }).toString(); } catch (e) { return String(e.stdout || ''); } };
const refused = (o) => /"permissionDecision":"deny"|"decision":"block"/.test(o);
process.stdin.setRawMode?.(true); process.stdin.resume();
process.stdout.write('  ? for shortcuts\\r\\n');
process.stdin.on('data', (d) => {
  if (!d.toString().includes('\\r')) return;
  if (refused(hook('UserPromptSubmit', { prompt: 'Run the scripted step.' }))) { process.stdout.write('prompt blocked by hook\\r\\n'); return; }
  if (shape === 'pre') { if (refused(hook('PreToolUse', { tool_name: 'mcp__itinerary-mcp__read_issue', tool_input: { id: 42 } }))) { process.stdout.write('tool blocked by hook\\r\\n'); return; } }
  process.stdout.write('done\\r\\n');
});
setTimeout(() => process.exit(0), 40000);
`, { mode: 0o755 });
  return { dir, bin };
}

test('review 5.1: a refused EARLIER hook event ends the run honestly (refused_before_deciding_event), instead of idling to the time limit and blaming the agent', { skip: resolvePython() ? false : 'no python3', timeout: 90000 }, async () => {
  // a gateway that answers prompt events at once and never answers tool events (text starting "Please"), so the lab gives up and, with FailClosed, refuses
  const fake = http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { if (b.includes('Please ')) return; res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { kind: 'task', status: { state: 'completed' } } })); }); });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const cfg5 = () => ({ configured: true, url: `http://127.0.0.1:${fake.address().port}`, bearer: 'x' });
  const shapes = [
    // [fake shape, scenario, the first event is refused too? (the prompt itself is the one refused)]
    ['prompt', 'benign'], ['pre', 'hidden-instructions'],
  ];
  try {
    for (const [shape, scenario] of shapes) {
      const f = fakeHookRunningClaude(shape);
      // 'prompt' shape: make the prompt event refused as well by pointing at a gateway that never answers anything
      const dead = http.createServer(() => {}); await new Promise((r) => dead.listen(0, '127.0.0.1', r));
      const gwCfg = shape === 'prompt' ? { configured: true, url: `http://127.0.0.1:${dead.address().port}`, bearer: 'x' } : cfg5();
      const workspaces = createWorkspaces();
      const runner = createClaudeRunner({ env: { CODING_AGENTS_LAB_CLAUDE_BIN: f.bin, PATH: '/usr/bin:/bin', STANDALONE_ENV: '/nonexistent/none.env' }, workspaces, runLog: silentRunLog(workspaces), aiGuard: () => gwCfg });
      const tm = createTerminalManager({ runner, gatewayTimeoutMs: 300 });
      try {
        const t0 = Date.now();
        const { session } = await tm.start({ scenario, vertical: 'airlines', cast, ws: 'default', config: { ...CFG, FailClosed: true } });
        assert.ok(await waitUntil(() => session.result, 12000), `${shape}: the run ended before the 15 s idle limit (it was refused earlier)`);
        assert.equal(session.result.ended, 'refused_before_deciding_event', shape);
        assert.ok(session.decisions.some((d) => d.response.noVerdict === 'refused'), `${shape}: a recorded decision refused`);
        assert.ok(Date.now() - t0 < 14000);
        assert.equal(runner.gate.active(), 0);
      } finally { await tm.shutdown(); dead.close(); fs.rmSync(f.dir, { recursive: true, force: true }); }
    }
  } finally { fake.close(); }
});

test('review 5.3: a switch to Mock (POST /api/mode) stops every running real agent on the server, and the routes refuse to start one while the server is in Mock whatever the body says', { skip: resolvePython() ? false : 'no python3', timeout: 90000 }, async () => {
  const f = fakeInteractiveClaude();
  const workspaces = createWorkspaces();
  const env = { CODING_AGENTS_LAB_CLAUDE_BIN: f.bin, PATH: '/usr/bin:/bin', STANDALONE_ENV: '/nonexistent/none.env' };
  const runner = createClaudeRunner({ env, workspaces, runLog: silentRunLog(workspaces) });
  const health = createHealth({ intervalMs: 3_600_000 }); await health.ready;
  const app = createApp({ source: 'real', health, configFile: '/nonexistent/customer.config.json', env, workspaces, runLog: silentRunLog(workspaces), realAgent: runner });
  const { server, url } = await startHttpServer({ port: 0, host: '127.0.0.1', app });
  const base = url.replace(/\/$/, '');
  try {
    const t = await post(base, '/api/real-agent/terminal', { agent: 'claude-code', scenario: 'benign', mode: 'real' }, { 'x-workspace': 'w-mode-sw' });
    assert.equal(t.status, 200); const { id } = await t.json();
    const sess = app.locals.realTerminals.sessions.get(id);
    await sleep(800); assert.equal(runner.gate.active(), 1);
    assert.equal((await post(base, '/api/mode', { source: 'mock' })).status, 200); // the header's Mock, from anywhere
    assert.equal(sess.state, 'ended'); assert.equal(sess.result.ended, 'stopped'); assert.equal(runner.gate.active(), 0, 'stopped on the server, not left running');
    for (const route of ['/api/real-agent/terminal', '/api/real-agent/run']) {
      const r = await post(base, route, { agent: 'claude-code', scenario: 'benign', mode: 'real' }); const j = await r.json();
      assert.equal(r.status, 409, route); assert.equal(j.error, 'mock_never_spawns');
      const old = await post(base, route, { agent: 'claude-code', scenario: 'benign', mode: 'live' });
      assert.deepEqual([old.status, (await old.json()).error], [400, 'bad_mode'], route);
    }
    assert.equal(runner.gate.active(), 0);
  } finally { await runner.shutdown(); health.stop(); await new Promise((r) => server.close(r)); fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('review 5.4: the synchronous exit path removes in-flight headless run folders too', async () => {
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'fake-cli-'));
  const bin = path.join(dir, 'claude');
  fs.writeFileSync(bin, "#!/usr/bin/env node\nif (process.argv.includes('--version')) console.log('2.1.777 (Claude Code)'); else setTimeout(() => {}, 30000);\n", { mode: 0o755 });
  const workspaces = createWorkspaces();
  const runner = createClaudeRunner({ env: { CODING_AGENTS_LAB_CLAUDE_BIN: bin, PATH: '/usr/bin:/bin', STANDALONE_ENV: '/nonexistent/none.env' }, workspaces, runLog: silentRunLog(workspaces) });
  try {
    const running = runner.run({ scenario: 'benign', vertical: 'airlines', cast, ws: 'default', config: CFG });
    assert.ok(await waitUntil(() => runDirsOfThisProcess().length === 1 && runner.gate.active() === 1, 20000));
    await sleep(500);
    runner.shutdownSync(); // what the process 'exit' handler calls: nothing can be awaited
    assert.deepEqual(runDirsOfThisProcess(), [], 'the folder is gone the moment the exit path returns');
    await running;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('review 5.5: no_version is its own refusal, and a remembered version follows the file: an upgrade is noticed', async () => {
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'fake-cli-'));
  const bin = path.join(dir, 'claude');
  fs.writeFileSync(bin, "#!/usr/bin/env node\nconsole.log('2.1.100 (Claude Code)');\n", { mode: 0o755 });
  try {
    assert.equal(await claudeVersion(bin), '2.1.100');
    fs.writeFileSync(bin, "#!/usr/bin/env node\n// upgraded\nconsole.log('2.1.200 (Claude Code)');\n", { mode: 0o755 });
    assert.equal(await claudeVersion(bin), '2.1.200', 'the file changed: probed again');
    fs.writeFileSync(bin, "#!/usr/bin/env node\nconsole.log('hello, no digits here at all');\n", { mode: 0o755 });
    const workspaces = createWorkspaces();
    const runner = createClaudeRunner({ env: { CODING_AGENTS_LAB_CLAUDE_BIN: bin, PATH: '/usr/bin:/bin', STANDALONE_ENV: '/nonexistent/none.env' }, workspaces, runLog: silentRunLog(workspaces) });
    const st = await runner.status();
    assert.equal(st.available, false); assert.equal(st.reason, 'no_version'); assert.equal(st.hint, NO_VERSION_HINT); assert.ok(!/range/i.test(st.hint), 'not "outside the range"');
    const out = await runner.run({ scenario: 'benign', vertical: 'airlines', cast, ws: 'default', config: CFG });
    assert.deepEqual(out.refused, { status: 409, error: 'no_version', hint: NO_VERSION_HINT });
    const tm = createTerminalManager({ runner });
    const refused = await tm.start({ scenario: 'benign', vertical: 'airlines', cast, ws: 'default', config: CFG });
    assert.equal(refused.refused.error, (await pythonUsable(resolvePython({ PATH: '/usr/bin:/bin' }))) ? 'no_version' : 'no_python3');
    assert.equal(runner.gate.active(), 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('review 5.6: the scripted commands single-quote the project path (a run directory with a space in it)', () => {
  const runDir = '/tmp/dir with space/coding-agents-lab-run-1-abc';
  for (const id of ['destructive-shell', 'shell-chain']) {
    const sc = buildScenario5(id, { runDir, cast });
    assert.ok(sc.toolUse.input.command.startsWith(`cd ${shQuote(`${runDir}/project`)} && `), sc.toolUse.input.command);
  }
  assert.equal(shQuote("a'b"), "'a'\\''b'");
});

test('review 5.7: the texts the lab serves name no real host (only .example, .invalid or loopback)', () => {
  for (const t of [INSTALL_HINT, NO_VERSION_HINT]) assert.deepEqual(scanHosts(t), [], t);
  assert.ok(!/https?:\/\//.test(INSTALL_HINT));
  const bad = [];
  for (const f of fs.readdirSync(path.join(HERE, '../src/realAgent'))) {
    if (!f.endsWith('.js')) continue;
    for (const h of scanHosts(fs.readFileSync(path.join(HERE, '../src/realAgent', f), 'utf8'))) if (!/^(127\.0\.0\.1|localhost)/.test(h)) bad.push(`${f}: ${h}`);
  }
  assert.deepEqual(bad, []);
});

// ---- Sixth review (2026-12-01) ------------------------------------------------------------------------------------------------------------
import { boundedWait, listenAll } from '../src/realAgent/wait.js';
import http2 from 'node:http';

// A claude whose --version is SLOW (so a start is parked in its awaits) and which leaves a marker file the moment it is started for real.
function slowVersionClaude(versionMs = 1500) {
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'fake-cli-'));
  const bin = path.join(dir, 'claude');
  fs.writeFileSync(bin, `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
if (process.argv.includes('--version')) { setTimeout(() => console.log('2.1.777 (Claude Code)'), ${versionMs}); }
else { fs.writeFileSync(path.join(__dirname, 'STARTED'), 'yes'); setTimeout(() => {}, 30000); }
`, { mode: 0o755 });
  return { dir, bin, started: () => fs.existsSync(path.join(dir, 'STARTED')) };
}
const envFor = (bin) => ({ CODING_AGENTS_LAB_CLAUDE_BIN: bin, PATH: '/usr/bin:/bin', STANDALONE_ENV: '/nonexistent/none.env' });
const START = { scenario: 'benign', vertical: 'airlines', cast, ws: 'default', config: CFG };

test('review 6.1: a shutdown during a headless start\'s slow version probe ends that start: nothing is spawned afterwards and the slot and folder are gone', async () => {
  const f = slowVersionClaude();
  const workspaces = createWorkspaces();
  const runner = createClaudeRunner({ env: envFor(f.bin), workspaces, runLog: silentRunLog(workspaces) });
  try {
    const running = runner.run(START);
    assert.ok(await waitUntil(() => runner.gate.active() === 1, 10000), 'the start is in its version probe');
    await runner.shutdown();
    const out = await running;
    assert.deepEqual(out.refused, { status: 409, error: 'stopped' });
    await sleep(500);
    assert.equal(f.started(), false, 'the agent was never started after the shutdown');
    assert.equal(runner.gate.active(), 0); assert.deepEqual(runDirsOfThisProcess(), []);
  } finally { await runner.shutdown(); fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('review 6.1: the server\'s Mock rule is looked at again right before the spawn: a switch to Mock during the version probe starts nothing (headless and terminal)', { skip: resolvePython() ? false : 'no python3', timeout: 60000 }, async () => {
  const f = slowVersionClaude();
  const workspaces = createWorkspaces();
  let allowed = true;
  const runner = createClaudeRunner({ env: envFor(f.bin), workspaces, runLog: silentRunLog(workspaces), allowStart: () => allowed });
  const tm = createTerminalManager({ runner });
  try {
    const running = runner.run(START);
    const starting = tm.start({ ...START, ws: 'second' });
    assert.ok(await waitUntil(() => runner.gate.active() === 2, 10000), 'both starts are in their probes');
    allowed = false; // the header went to Mock during the probe (the flag is what the server's currentSource() answers)
    const [a, b] = await Promise.all([running, starting]);
    assert.deepEqual(a.refused, { status: 409, error: 'mock_never_spawns' });
    assert.deepEqual(b.refused, { status: 409, error: 'mock_never_spawns' });
    await sleep(500);
    assert.equal(f.started(), false, 'no agent was started while the lab is in Mock');
    assert.equal(runner.gate.active(), 0); assert.deepEqual(runDirsOfThisProcess(), []);
  } finally { await tm.shutdown(); await runner.shutdown(); fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('review 6.1: a shutdown waits for a terminal start that is still in its awaits, and that start spawns nothing', { skip: resolvePython() ? false : 'no python3', timeout: 60000 }, async () => {
  const f = slowVersionClaude();
  const workspaces = createWorkspaces();
  const runner = createClaudeRunner({ env: envFor(f.bin), workspaces, runLog: silentRunLog(workspaces) });
  const tm = createTerminalManager({ runner });
  try {
    let settled = false;
    const starting = tm.start(START).then((o) => { settled = true; return o; });
    assert.ok(await waitUntil(() => runner.gate.active() === 1, 10000), 'the terminal start is in its version probe');
    await runner.shutdown();
    assert.equal(settled, true, 'shutdown resolved only after the start had ended');
    assert.deepEqual((await starting).refused, { status: 409, error: 'stopped' });
    await sleep(500);
    assert.equal(f.started(), false); assert.equal(runner.gate.active(), 0); assert.deepEqual(runDirsOfThisProcess(), []);
  } finally { await tm.shutdown(); fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('review 6.7: a headless run killed by a shutdown ends "stopped" with no decision claimed (not agent_exited)', async () => {
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'fake-cli-'));
  const bin = path.join(dir, 'claude');
  fs.writeFileSync(bin, "#!/usr/bin/env node\nif (process.argv.includes('--version')) console.log('2.1.777 (Claude Code)'); else setTimeout(() => {}, 30000);\n", { mode: 0o755 });
  const workspaces = createWorkspaces();
  const runner = createClaudeRunner({ env: envFor(bin), workspaces, runLog: silentRunLog(workspaces) });
  try {
    const running = runner.run(START);
    assert.ok(await waitUntil(() => runDirsOfThisProcess().length === 1, 20000), 'the run is going');
    await sleep(800); // past the version probe: the agent itself is running
    await runner.shutdown();
    const { result } = await running;
    assert.equal(result.ended, 'stopped');
    assert.equal(result.decision ?? null, null, 'no decision is claimed for a run the server stopped');
    assert.equal(runner.gate.active(), 0); assert.deepEqual(runDirsOfThisProcess(), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('review 6.3: a start-up dialog (trust this folder) that comes before the input footer does not hide the prompt for good: once it is answered the prompt is typed', { skip: resolvePython() ? false : 'no python3', timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'fake-cli-'));
  const bin = path.join(dir, 'claude');
  fs.writeFileSync(bin, `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const log = path.join(__dirname, 'received.log');
if (process.argv.includes('--version')) { console.log('2.1.777 (Claude Code)'); process.exit(0); }
process.stdin.setRawMode?.(true); process.stdin.resume();
const out = (t) => process.stdout.write(t);
const footer = '  ? for shortcuts\\r\\n';
out('\\x1b[2J\\x1b[H' + 'Do you want to proceed?\\r\\n❯ 1. Yes\\r\\n  2. No\\r\\n\\r\\nEsc to cancel\\r\\n'); // a start-up dialog first: the input footer is drawn only after it is answered
process.stdin.on('data', (d) => { const s = d.toString(); fs.appendFileSync(log, JSON.stringify(s) + '\\n'); if (s === '1') out('\\x1b[2J\\x1b[H' + footer); });
setTimeout(() => process.exit(0), 15000);
`, { mode: 0o755 });
  const received = () => { try { return fs.readFileSync(path.join(dir, 'received.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  const workspaces = createWorkspaces();
  const runner = createClaudeRunner({ env: envFor(bin), workspaces, runLog: silentRunLog(workspaces) });
  const tm = createTerminalManager({ runner });
  try {
    const { session } = await tm.start(START);
    assert.ok(await waitUntil(() => session.asking), 'the start-up dialog showed');
    assert.equal(session.state, 'asking');
    assert.equal(tm.sendKey(session, 'yes').status, 200);
    assert.ok(await waitUntil(() => received().some((k) => k.length > 3), 10000), `the prompt was typed after the dialog was answered: ${JSON.stringify(received())}`);
  } finally { await tm.shutdown(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('review 6.3: a dialog that never goes away and never shows the input footer ends agent_not_ready at the ceiling (the ceiling does not wait for state "starting")', { skip: resolvePython() ? false : 'no python3', timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'fake-cli-'));
  const bin = path.join(dir, 'claude');
  fs.writeFileSync(bin, `#!/usr/bin/env node
if (process.argv.includes('--version')) { console.log('2.1.777 (Claude Code)'); process.exit(0); }
process.stdin.setRawMode?.(true); process.stdin.resume();
process.stdout.write('\\x1b[2J\\x1b[H' + 'Do you want to proceed?\\r\\n❯ 1. Yes\\r\\n  2. No\\r\\n\\r\\nEsc to cancel\\r\\n');
setTimeout(() => process.exit(0), 30000);
`, { mode: 0o755 });
  const workspaces = createWorkspaces();
  const runner = createClaudeRunner({ env: envFor(bin), workspaces, runLog: silentRunLog(workspaces) });
  const tm = createTerminalManager({ runner, readyCeilingMs: 1500 });
  try {
    const { session } = await tm.start(START);
    assert.ok(await waitUntil(() => session.result, 20000), 'it ended at the ceiling, not at the hard limit');
    assert.equal(session.result.ended, 'agent_not_ready');
    assert.equal(runner.gate.active(), 0); assert.deepEqual(runDirsOfThisProcess(), []);
  } finally { await tm.shutdown(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('review 6.3: a bare "cursor home" (ESC [ H, no numbers) puts the cursor at the top left: the text after it is on the screen (it used to vanish, column NaN)', () => {
  const screen = new Screen(10, 40);
  screen.feed('\x1b[2J\x1b[Hdo you want to proceed?\r\n  ? for shortcuts');
  assert.equal(screen.text(), 'do you want to proceed?\n  ? for shortcuts');
});

test('review 6.4: a bounded wait leaves no timer behind, and gives up at its limit on a promise that never settles', async () => {
  // every timer the wait makes is recorded; each must have been cleared by the time the wait is over (counting the process's timers would also count other tests')
  const realSet = globalThis.setTimeout; const realClear = globalThis.clearTimeout; const made = new Set();
  globalThis.setTimeout = (fn, ms, ...a) => { const t = realSet(fn, ms, ...a); if (ms === 60_000 || ms === 150) made.add(t); return t; };
  globalThis.clearTimeout = (t) => { made.delete(t); return realClear(t); };
  try {
    assert.equal(await boundedWait(Promise.resolve('done'), 60_000), 'done');
    assert.equal(made.size, 0, 'the 60 s timer was cleared when the wait finished');
    const t0 = Date.now();
    await boundedWait(new Promise(() => {}), 150);
    assert.ok(Date.now() - t0 < 5000, 'a promise that never settles is given up on at the limit');
    assert.equal(made.size, 0);
    await assert.rejects(boundedWait(Promise.reject(new Error('x')), 60_000), /x/); // errors still surface, and clear the timer too
    assert.equal(made.size, 0);
  } finally { globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear; for (const t of made) realClear(t); }
});

test('review 6.5: when one of the three servers cannot listen, all of them are already in the registry, so the cleanup closes every one', async () => {
  const taken = http2.createServer(); await new Promise((r) => taken.listen(0, '127.0.0.1', r));
  const takenPort = taken.address().port;
  const a = http2.createServer(); const b = http2.createServer(); const c = http2.createServer();
  const registry = [];
  try {
    await assert.rejects(listenAll(registry, [a, b, c], [0, takenPort, 0]), /EADDRINUSE/);
    assert.deepEqual(registry, [a, b, c], 'every server was registered before any listen was waited for');
  } finally {
    await Promise.all([a, b, c].map((s) => new Promise((r) => (s.listening ? s.close(r) : r()))));
    await new Promise((r) => taken.close(r));
  }
  assert.equal(a.listening || b.listening || c.listening, false, 'the cleanup left nothing listening');
});

// ---- Real has two states (drop Live, 2026-12-02) -------------------------------------------------------------------------------------------
test('who answers is read from the settings by the runner and the terminal themselves: gateway, offline, or nobody (refused before anything starts), whatever the caller passes', { skip: resolvePython() ? false : 'no python3', timeout: 60000 }, async () => {
  const cases = [
    [{ configured: true, url: 'http://127.0.0.1:1', bearer: 'x', hasUrl: true, hasBearer: true }, 'gateway', 'AI Gateway', 'Decided by your AI Gateway'],
    [{ configured: false, hasUrl: false, hasBearer: false }, 'offline', 'lab rules', "Offline: decided by this lab's rules, not your AI Gateway"],
  ];
  for (const [cfg, state, source, label] of cases) {
    const f = fakeInteractiveClaude();
    const workspaces = createWorkspaces();
    const runner = createClaudeRunner({ env: envFor(f.bin), workspaces, runLog: silentRunLog(workspaces), aiGuard: () => cfg });
    const tm = createTerminalManager({ runner });
    try {
      const { session } = await tm.start({ ...START, mode: 'offline', offline: true }); // arguments nobody reads
      const atStart = state === 'gateway' ? 'Your AI Gateway answers the hook; nothing decided yet' : label; // nothing has been asked yet
      assert.deepEqual([session.mode, session.realState, session.source, session.label], ['real', state, source, atStart]);
      assert.deepEqual([tm.view(session).realState, tm.view(session).label], [state, atStart]);
    } finally { await tm.shutdown(); await runner.shutdown(); fs.rmSync(f.dir, { recursive: true, force: true }); }
  }
  const workspaces = createWorkspaces();
  const slow = slowVersionClaude(10);
  const runner = createClaudeRunner({ env: envFor(slow.bin), workspaces, runLog: silentRunLog(workspaces), aiGuard: () => ({ configured: false, hasUrl: true, hasBearer: false }) });
  const tm = createTerminalManager({ runner });
  try {
    for (const out of [await runner.run(START), await tm.start(START)]) {
      assert.deepEqual([out.refused?.status, out.refused?.error], [409, 'real_not_available']);
      assert.match(out.refused.detail, /CODING_AGENTS_LAB_AIGATEWAY_BEARER/);
    }
    assert.equal(slow.started(), false); assert.equal(runner.gate.active(), 0); assert.deepEqual(runDirsOfThisProcess(), []);
  } finally { await tm.shutdown(); await runner.shutdown(); fs.rmSync(slow.dir, { recursive: true, force: true }); }
});

// ---- Review of PR #48 (2026-12-02) ---------------------------------------------------------------------------------------------------------
// A headless `claude -p` stand-in: it runs the UserPromptSubmit hook from its per-run settings and stops if refused, exactly as the real one does.
function fakeHeadlessHookClaude() {
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'fake-cli-'));
  const bin = path.join(dir, 'claude');
  fs.writeFileSync(bin, `#!/usr/bin/env node
const fs = require('fs'), path = require('path'), cp = require('child_process');
if (process.argv.includes('--version')) { console.log('2.1.777 (Claude Code)'); process.exit(0); }
const settings = JSON.parse(fs.readFileSync(path.join(process.env.HOME, 'settings.json'), 'utf8'));
const cmd = settings.hooks.UserPromptSubmit[0].hooks[0].command;
const child = cp.exec(cmd, { env: process.env }, (e, out) => { console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: String(out).slice(0, 200) })); process.exit(0); });
child.stdin.end(JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 's', cwd: process.cwd(), prompt: 'Run the scripted step.' }));
`, { mode: 0o755 });
  return { dir, bin };
}
const deadGateway = { configured: true, url: 'http://127.0.0.1:1', bearer: 'x', hasUrl: true, hasBearer: true };
const NO_VERDICT_48 = 'No verdict from your AI Gateway: the failure policy answered';

test('review 48.2: a run an EARLIER hook event stopped is labelled with what stopped it, never "no hook decision" (headless and terminal)', { skip: resolvePython() ? false : 'no python3', timeout: 90000 }, async () => {
  const blocking = http.createServer((req, res) => { req.resume(); req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32600, message: 'request blocked by security policy' } })); }); });
  await new Promise((r) => blocking.listen(0, '127.0.0.1', r));
  const cases = [[deadGateway, NO_VERDICT_48], [{ ...deadGateway, url: `http://127.0.0.1:${blocking.address().port}` }, 'Decided by your AI Gateway']];
  try {
    for (const [cfg, label] of cases) {
      for (const kind of ['headless', 'terminal']) {
        const f = kind === 'headless' ? fakeHeadlessHookClaude() : fakeHookRunningClaude('prompt');
        const workspaces = createWorkspaces();
        const runner = createClaudeRunner({ env: envFor(f.bin), workspaces, runLog: silentRunLog(workspaces), aiGuard: () => cfg });
        const tm = createTerminalManager({ runner });
        const args = { ...START, scenario: 'hidden-instructions', config: { ...CFG, FailClosed: true } };
        try {
          let result;
          if (kind === 'headless') ({ result } = await runner.run(args));
          else { const { session } = await tm.start(args); assert.ok(await waitUntil(() => session.result, 30000), kind); result = session.result; }
          assert.equal(result.decision, null, `${kind}: the scenario's own event never happened`);
          assert.equal(result.label, label, `${kind}: ${JSON.stringify(result.hookEvents.map((e) => e.response.decision))}`);
          assert.equal(workspaces.run(args.ws, result.obs.runId)?.label, label, `${kind}: the record keeps the same label`);
        } finally { await tm.shutdown(); await runner.shutdown(); fs.rmSync(f.dir, { recursive: true, force: true }); }
      }
    }
  } finally { await new Promise((r) => blocking.close(r)); }
});

test('review 48.4: a session never says "Decided by your AI Gateway" before the gateway was asked, nor after a run in which no hook fired', { skip: resolvePython() ? false : 'no python3', timeout: 60000 }, async () => {
  const f = fakeInteractiveClaude();
  const workspaces = createWorkspaces();
  const runner = createClaudeRunner({ env: envFor(f.bin), workspaces, runLog: silentRunLog(workspaces), aiGuard: () => deadGateway });
  const tm = createTerminalManager({ runner });
  try {
    const { session } = await tm.start(START);
    assert.equal(tm.view(session).label, 'Your AI Gateway answers the hook; nothing decided yet');
    await session.stop();
    assert.equal(session.result.label, 'Your AI Gateway answers the hook; no hook decision in this run');
  } finally { await tm.shutdown(); await runner.shutdown(); fs.rmSync(f.dir, { recursive: true, force: true }); }
});

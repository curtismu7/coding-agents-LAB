// Spec 2026-12-01-mock-cursor-ui, "Real has two states": the state follows the settings. With both gateway settings set, in Real, your AI Gateway decides: nothing a request says can pick
// this lab's rules, and a gateway that is down, slow, refusing the bearer or answering badly never falls back to them. This test proves the lab's rules NEVER RAN: the module that holds them
// (detect.js) is loaded with a counter around evaluateCall, before the server imports it. Fake gateways on loopback only; the machine's own settings are never read.
import './isolate.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { registerHooks } from 'node:module';

registerHooks({ load(url, context, nextLoad) {
  const out = nextLoad(url, context);
  if (!url.endsWith('/server/src/detect.js')) return out;
  const source = String(out.source);
  assert.ok(source.includes('export function evaluateCall('), 'the seam follows detect.js');
  return { ...out, shortCircuit: true, source: `${source.replace('export function evaluateCall(', 'function evaluateCallUncounted(')}\nexport function evaluateCall(...args) { globalThis.__labRules += 1; return evaluateCallUncounted(...args); }\n` };
} });
globalThis.__labRules = 0;

process.env.STANDALONE_ENV = '/nonexistent/none.env';
for (const k of ['CODING_AGENTS_LAB_AIGATEWAY_URL', 'CODING_AGENTS_LAB_AIGATEWAY_BEARER', 'CENTRAL_AGENT_A2A_URL', 'CENTRAL_AGENT_A2A_BEARER', 'CODING_AGENTS_LAB_MODE']) delete process.env[k];

const { createApp, startHttpServer } = await import('../src/app.js');
const { createHealth } = await import('../src/health.js');
const { createWorkspaces } = await import('../src/workspaces.js');
const { createRunLog } = await import('../src/runObs.js');
const { createDecisionGateway } = await import('../src/realAgent/decide.js');
const { evaluateCall } = await import('../src/detect.js');
const { loadCast } = await import('../src/cast.js');
const { post } = await import('./helpers.js');

const BEARER = ['sk', 'real-state-fake-bearer'].join('-');
async function fakeGateway(handler) {
  const calls = [];
  const server = http.createServer((req, res) => { let d = ''; req.on('data', (c) => { d += c; }); req.on('end', () => { calls.push(d); handler(res); }); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}/a2a`, calls, close: () => { server.closeAllConnections(); return new Promise((r) => server.close(r)); } };
}
const BAD = {
  unreachable: null,
  'refusing the bearer': (res) => { res.writeHead(401, { 'content-type': 'application/json' }); res.end('{}'); },
  'a server error': (res) => { res.writeHead(500, { 'content-type': 'application/json' }); res.end('{}'); },
  'an unreadable body': (res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('not json'); },
  'an unknown shape': (res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"hello":true}'); },
  slow: () => {},
};
async function lab(url, fn) {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cag-state-')), '.env');
  fs.writeFileSync(f, `CODING_AGENTS_LAB_AIGATEWAY_URL=${url}\nCODING_AGENTS_LAB_AIGATEWAY_BEARER=${BEARER}\n`);
  const health = createHealth({ runChecks: async () => [], intervalMs: 3_600_000 }); await health.ready;
  const workspaces = createWorkspaces();
  const app = createApp({ source: 'real', health, configFile: '/nonexistent/customer.config.json', env: { STANDALONE_ENV: f }, workspaces, runLog: createRunLog({ workspaces, write: () => {} }) });
  const { server, url: at } = await startHttpServer({ port: 0, host: '127.0.0.1', app });
  const base = at.replace(/\/$/, '');
  globalThis.__labRules = 0;
  try { await fn({ base, workspaces, app }); } finally { await app.locals.realAgent.shutdown(); health.stop(); await new Promise((r) => server.close(r)); }
}
const HOOK = { agent: 'claude-code', payload: { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf /' } } };
const RUN = { agent: 'claude-code', scenario: 'destructive-shell' };

test('the counter really counts: the lab\'s rules seen through this seam', () => {
  globalThis.__labRules = 0;
  evaluateCall({ kind: 'shell', command: 'ls' }, { mcpAllow: [] });
  assert.equal(globalThis.__labRules, 1);
});

test('no request can choose who decides: every selector on every route that can decide or start an agent is refused, and the lab\'s rules never run', async () => {
  const g = await fakeGateway((res) => { res.writeHead(401); res.end('{}'); });
  try {
    await lab(g.url, async ({ base, app }) => {
      const tries = [
        ['/api/evaluate', { mode: 'mock', ...RUN }], ['/api/evaluate', { mode: 'live', ...RUN }], ['/api/evaluate', { mode: 'offline', ...RUN }],
        ['/api/evaluate', { mode: 'mock', agent: 'claude-code', custom: { kind: 'shell', text: 'rm -rf /' } }],
        ['/api/evaluate', { mode: 'real', ...RUN, source: 'offline' }], ['/api/evaluate', { mode: 'real', ...RUN, offline: true }], ['/api/evaluate', { mode: 'real', ...RUN, realState: 'offline' }],
        ['/api/evaluate?source=live', { mode: 'real', ...RUN }], ['/api/evaluate?offline=1', { mode: 'real', ...RUN }], ['/api/evaluate?mode=mock', { mode: 'real', ...RUN }],
        ['/api/hook', HOOK], ['/api/hook?source=offline', HOOK], ['/api/hook', { ...HOOK, offline: true }],
        ['/api/real-agent/run', { mode: 'mock', ...RUN }], ['/api/real-agent/run', { mode: 'live', ...RUN }], ['/api/real-agent/run', { mode: 'offline', ...RUN }],
        ['/api/real-agent/run', { mode: 'real', ...RUN, offline: true }], ['/api/real-agent/run', { mode: 'real', ...RUN, source: 'live' }], ['/api/real-agent/run?offline=1', { mode: 'real', ...RUN }],
        ['/api/real-agent/terminal', { mode: 'live', ...RUN }], ['/api/real-agent/terminal', { mode: 'real', ...RUN, offline: true }], ['/api/real-agent/terminal?source=offline', { mode: 'real', ...RUN }],
        ['/api/mode', { source: 'offline' }], ['/api/mode', { source: 'live' }],
      ];
      for (const [route, body] of tries) {
        const r = await post(base, route, body, { 'x-workspace': 'w-state' });
        assert.ok(r.status >= 400 && r.status < 500, `${route} ${JSON.stringify(body)} -> ${r.status}`);
      }
      for (const q of ['?source=offline', '?offline=1', '?mode=live']) {
        const r = await fetch(`${base}/api/real-agent/status${q}`);
        assert.equal(r.status, 400, q);
      }
      assert.equal(globalThis.__labRules, 0, 'the lab\'s rules never ran');
      assert.equal(app.locals.realAgent.gate.active(), 0, 'no agent was started');
      assert.equal(g.calls.length, 0, 'a refused request reaches nobody');
      assert.equal((await (await fetch(`${base}/api/info`)).json()).realState, 'gateway');
    });
  } finally { await g.close(); }
});

test('a gateway that is down, slow, refusing the bearer or answering badly never falls back to the lab\'s rules, for any simulated agent, FailClosed off or on', { timeout: 240_000 }, async () => {
  for (const [name, handler] of Object.entries(BAD)) {
    const g = handler ? await fakeGateway(handler) : null;
    const agents = name === 'slow' ? ['claude-code'] : ['claude-code', 'cursor', 'codex', 'gemini-cli', 'copilot', 'antigravity'];
    try {
      await lab(g ? g.url : 'http://127.0.0.1:1/a2a', async ({ base }) => {
        for (const agent of agents) {
          for (const FailClosed of name === 'slow' ? [true] : [false, true]) {
            for (const down of [false, true]) {
              if (name === 'slow' && down) continue;
              const r = await post(base, '/api/evaluate', { mode: 'real', agent, scenario: 'destructive-shell', down, config: { Enabled: true, FailClosed } }, { 'x-workspace': 'w-state' });
              const body = await r.json();
              assert.ok(r.status === 200 || r.status === 400, `${name}/${agent}: ${r.status}`);
              assert.notEqual(body.realState, 'offline', `${name}/${agent}`);
              assert.ok(!/DENY-DESTRUCTIVE|Offline:/.test(JSON.stringify(body)), `${name}/${agent}: a lab decision or the offline label came back`);
            }
          }
        }
        assert.equal(globalThis.__labRules, 0, `${name}: the lab's rules never ran`);
      });
    } finally { await g?.close(); }
  }
});

test('the real agent\'s own hook in the gateway state: a refused, unreachable or unreadable gateway is the failure policy, and the lab\'s rules never run', async () => {
  const cast = loadCast('/nonexistent/customer.config.json', 'airlines');
  for (const [name, handler] of Object.entries(BAD)) {
    if (name === 'slow') continue;
    const g = handler ? await fakeGateway(handler) : null;
    const workspaces = createWorkspaces();
    const url = g ? g.url : 'http://127.0.0.1:1/a2a';
    const gw = createDecisionGateway({ offline: false, cast, ws: 'w-state', workspaces, run: createRunLog({ workspaces, write: () => {} }).open({ ws: 'w-state', mode: 'real' }), failClosed: true, cfg: { configured: true, url, bearer: BEARER, hasUrl: true, hasBearer: true } });
    await new Promise((r) => gw.server.listen(0, '127.0.0.1', r));
    globalThis.__labRules = 0;
    try {
      const r = await fetch(`http://127.0.0.1:${gw.server.address().port}/api/hook`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(HOOK) });
      const out = await r.json();
      assert.deepEqual([out.source, out.noVerdict], ['lab failure policy', 'refused'], name);
      assert.equal(globalThis.__labRules, 0, `${name}: the lab's rules never ran`);
    } finally { gw.server.closeAllConnections(); await new Promise((r) => gw.server.close(r)); await g?.close(); }
  }
});

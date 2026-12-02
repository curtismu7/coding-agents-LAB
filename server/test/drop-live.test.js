// Drop Live (spec docs/specs/2026-12-01-mock-cursor-ui.md, "Live is dropped" and "Real has two states"): the lab has two modes, Mock and Real; Real is "your AI Gateway" when both
// gateway settings are set, "offline" (this lab's rules, labelled) when neither is, and does not run when only one is. Every server here reads its settings from a temp file (never the
// machine's own), writes no run line to the test log, and reaches at most a fake gateway on loopback.
import './isolate.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createApp, startHttpServer } from '../src/app.js';
import { createHealth } from '../src/health.js';
import { createWorkspaces } from '../src/workspaces.js';
import { createRunLog } from '../src/runObs.js';
import { modeFrom } from '../src/config.js';
import { assertRunObservability } from '../src/runObservability.js';
import { post } from './helpers.js';

process.env.STANDALONE_ENV = '/nonexistent/none.env';
for (const k of ['CODING_AGENTS_LAB_AIGATEWAY_URL', 'CODING_AGENTS_LAB_AIGATEWAY_BEARER', 'CENTRAL_AGENT_A2A_URL', 'CENTRAL_AGENT_A2A_BEARER', 'CODING_AGENTS_LAB_MODE']) delete process.env[k];

const OFFLINE = "Offline: decided by this lab's rules, not your AI Gateway";
const GATEWAY = 'Decided by your AI Gateway';
const URL_KEY = 'CODING_AGENTS_LAB_AIGATEWAY_URL';
const BEARER_KEY = 'CODING_AGENTS_LAB_AIGATEWAY_BEARER';
const BEARER = ['sk', 'drop-live-fake-bearer'].join('-');
const COMPLETED = { jsonrpc: '2.0', id: 'x', result: { kind: 'task', id: 't', status: { state: 'completed' }, artifacts: [{ parts: [{ kind: 'text', text: 'Done.' }] }] } };

function envFile(text) {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cag-drop-')), '.env');
  fs.writeFileSync(f, text);
  return f;
}
const BOTH = (url) => ({ STANDALONE_ENV: envFile(`${URL_KEY}=${url}\n${BEARER_KEY}=${BEARER}\n`) });
const NEITHER = () => ({ STANDALONE_ENV: envFile('') });
const URL_ONLY = () => ({ STANDALONE_ENV: envFile(`${URL_KEY}=http://127.0.0.1:1/a2a\n`) });
const BEARER_ONLY = () => ({ STANDALONE_ENV: envFile(`${BEARER_KEY}=${BEARER}\n`) });

async function gateway(handler) {
  const calls = [];
  const server = http.createServer((req, res) => { let d = ''; req.on('data', (c) => { d += c; }); req.on('end', () => { calls.push(d); handler(res); }); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}/a2a`, calls, close: () => new Promise((r) => server.close(r)) };
}
const answers = (status, body) => (res) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };

async function lab(fn, { env = NEITHER(), source = 'mock', retired = false } = {}) {
  const health = createHealth({ runChecks: async () => [], intervalMs: 3_600_000 }); await health.ready;
  const workspaces = createWorkspaces(); const lines = [];
  const runLog = createRunLog({ workspaces, write: (l) => lines.push(l) });
  const app = createApp({ source, retired, health, configFile: '/nonexistent/customer.config.json', env, workspaces, runLog });
  const { server, url } = await startHttpServer({ port: 0, host: '127.0.0.1', app });
  const base = url.replace(/\/$/, '');
  const get = async (p, ws = 'w-drop') => (await fetch(`${base}${p}`, { headers: { 'x-workspace': ws } })).json();
  const send = async (p, body, ws = 'w-drop') => { const r = await post(base, p, body, { 'x-workspace': ws }); return { status: r.status, body: await r.json() }; };
  try { await fn({ base, get, send, lines, workspaces }); } finally { health.stop(); await new Promise((r) => server.close(r)); }
}
const evaluate = (l, extra, ws) => l.send('/api/evaluate', { agent: 'claude-code', scenario: 'destructive-shell', ...extra }, ws);

test('two modes: /api/info and /api/mode say mock and real, and which state Real is in, for each row of the settings table', async () => {
  for (const [env, state, available] of [[NEITHER(), 'offline', true], [BOTH('http://127.0.0.1:1/a2a'), 'gateway', true], [URL_ONLY(), 'blocked', false], [BEARER_ONLY(), 'blocked', false]]) {
    await lab(async (l) => {
      const info = await l.get('/api/info');
      assert.deepEqual([info.modes, info.realState, info.realAvailable, info.source, info.mode], [['mock', 'real'], state, available, 'mock', 'mock']);
      const view = await l.get('/api/mode');
      assert.deepEqual([view.source, view.realState, view.realAvailable], ['mock', state, available]);
      assert.ok(!JSON.stringify([info, view]).includes(BEARER), 'no setting value is ever served');
    }, { env });
  }
});

test('POST /api/mode real: accepted with both settings and with neither; 409 only when one is set, naming the MISSING setting and never a value', async () => {
  for (const [env, state] of [[NEITHER(), 'offline'], [BOTH('http://127.0.0.1:1/a2a'), 'gateway']]) {
    await lab(async (l) => {
      const r = await l.send('/api/mode', { source: 'real' });
      assert.deepEqual([r.status, r.body.source, r.body.realState], [200, 'real', state]);
    }, { env });
  }
  for (const [env, missing, present] of [[URL_ONLY(), BEARER_KEY, 'http://127.0.0.1:1'], [BEARER_ONLY(), URL_KEY, BEARER]]) {
    await lab(async (l) => {
      const r = await l.send('/api/mode', { source: 'real' });
      assert.deepEqual([r.status, r.body.error], [409, 'real_not_available']);
      assert.ok(r.body.message.includes(`${missing}`), r.body.message);
      assert.ok(!r.body.message.includes(present), 'the value of the setting that IS there is not shown');
      assert.equal((await l.get('/api/mode')).source, 'mock');
      const e = await evaluate(l, { mode: 'real' });
      assert.deepEqual([e.status, e.body.error], [400, 'real_not_configured']);
      assert.ok(e.body.detail.includes(missing));
      assert.equal((await l.get('/api/audit')).audit.length, 0, 'nobody decided anything');
    }, { env });
  }
});

test('Live is gone from the API: mode=live is 400 bad_mode on every route that takes a mode, and nothing is decided or started', async () => {
  await lab(async (l) => {
    for (const [route, body] of [
      ['/api/evaluate', { mode: 'live', agent: 'claude-code', scenario: 'benign' }],
      ['/api/evaluate', { mode: 'offline', agent: 'claude-code', scenario: 'benign' }],
      ['/api/evaluate', { mode: 'live', agent: 'claude-code', custom: { kind: 'prompt', text: 'hello' } }],
      ['/api/real-agent/run', { mode: 'live', agent: 'claude-code', scenario: 'benign' }],
      ['/api/real-agent/terminal', { mode: 'live', agent: 'claude-code', scenario: 'benign' }],
    ]) {
      const r = await l.send(route, body);
      assert.deepEqual([r.status, r.body.error], [400, 'bad_mode'], `${route} ${body.mode}`);
    }
    for (const source of ['live', 'offline']) {
      const r = await l.send('/api/mode', { source });
      assert.deepEqual([r.status, r.body.error], [400, 'bad_mode'], source);
    }
    const q = await fetch(`${l.base}/api/run-observability?mode=live&runId=ev-aaaaaa-1`);
    assert.deepEqual([q.status, (await q.json()).error], [400, 'bad_mode']);
    assert.equal((await l.get('/api/audit')).audit.length, 0);
  });
});

test('CODING_AGENTS_LAB_MODE=live opens Mock with one plain line saying Live is gone; any other unknown value is still refused', async () => {
  assert.equal(modeFrom({ CODING_AGENTS_LAB_MODE: 'live' }), 'mock');
  assert.throws(() => modeFrom({ CODING_AGENTS_LAB_MODE: 'offline' }), /use mock or real/);
  await lab(async (l) => {
    const info = await l.get('/api/info');
    assert.deepEqual([info.mode, info.source], ['mock', 'mock']);
    assert.match(info.note, /^The Live mode is gone, so this opened in Mock\.$/);
  }, { retired: true });
  await lab(async (l) => { assert.equal((await l.get('/api/info')).note, ''); });
});

test('Real, offline: this lab\'s rules answer in the server\'s own process, labelled; the record is simulated with the gateway "not called: offline" and is never a gateway answer', async () => {
  await lab(async (l) => {
    const r = await evaluate(l, { mode: 'real' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.mode, r.body.realState, r.body.label], ['real', 'offline', OFFLINE]);
    assert.deepEqual([r.body.evaluation.decision, r.body.evaluation.reasonCode], ['deny', 'DENY-DESTRUCTIVE-COMMAND']);
    assert.ok(!r.body.hops.some((h) => h.to === 'aiguard'), 'no gateway hop');
    assert.deepEqual([r.body.obs.mode, r.body.obs.offline], ['real', true]);
    const { record } = await l.get(`/api/run-observability?mode=real&runId=${r.body.obs.runId}`);
    assert.equal(record.source, 'mock', 'never counted as source: real');
    assert.equal(record.label, OFFLINE);
    assert.deepEqual(assertRunObservability(record), []);
    assert.ok(record.rows.filter((x) => x.origin !== 'not-logged').every((x) => x.origin === 'simulated'), 'the lab\'s own computations, none a gateway response');
    const gw = record.rows.find((x) => x.layer === 'gateway');
    assert.match(gw.message ?? gw.reason ?? JSON.stringify(gw), /not called: offline/);
    assert.ok(l.lines.length > 0 && l.lines.every((line) => / mode=offline /.test(line)), l.lines.join('\n'));
    assert.deepEqual((await l.get('/api/audit')).audit.map((a) => a.mode), ['offline']);
  }, { env: NEITHER(), source: 'real' });
});

test('Real with both settings: your AI Gateway decides, labelled, and the record is the reply the lab received', async () => {
  const g = await gateway(answers(200, COMPLETED));
  try {
    await lab(async (l) => {
      const r = await evaluate(l, { mode: 'real', scenario: 'benign' });
      assert.deepEqual([r.status, r.body.realState, r.body.label, r.body.evaluation.decision], [200, 'gateway', GATEWAY, 'allow']);
      assert.equal(g.calls.length, 1);
      assert.equal(r.body.obs.offline, undefined);
      const { record } = await l.get(`/api/run-observability?mode=real&runId=${r.body.obs.runId}`);
      assert.deepEqual([record.source, record.label], ['real', GATEWAY]);
    }, { env: BOTH(g.url), source: 'real' });
  } finally { await g.close(); }
});

test('both set and the gateway unreachable, or refusing the bearer: FailClosed off and on, never a lab decision and never the offline label', async () => {
  const refusing = await gateway(answers(401, { error: 'unauthorized' }));
  try {
    for (const url of ['http://127.0.0.1:1/a2a', refusing.url]) {
      for (const failClosed of [false, true]) {
        await lab(async (l) => {
          const r = await evaluate(l, { mode: 'real', config: { Enabled: true, FailClosed: failClosed } });
          assert.equal(r.status, 200, JSON.stringify(r.body));
          assert.equal(r.body.realState, 'gateway');
          assert.equal(r.body.label, 'No verdict from your AI Gateway: the failure policy answered');
          assert.equal(r.body.evaluation.noVerdict, failClosed ? 'refused' : 'proceeded');
          assert.ok(!/DESTRUCTIVE/.test(JSON.stringify(r.body.evaluation)), 'the lab\'s rule for this command is nowhere in the answer');
          assert.equal(r.body.evaluation.findings.length, 0);
          assert.deepEqual(r.body.gap.outcome, failClosed ? 'refused' : 'proceeded');
          assert.equal((await l.get('/api/audit')).audit.length, 0, 'no decision is audited');
          const { record } = await l.get(`/api/run-observability?mode=real&runId=${r.body.obs.runId}`);
          assert.equal(record.source, 'real');
          assert.ok(record.label !== OFFLINE);
        }, { env: BOTH(url), source: 'real' });
      }
    }
  } finally { await refusing.close(); }
});

test('Gateway down tab with both settings: nothing is called, the failure policy answers, and the label says the gateway was not called', async () => {
  const g = await gateway(answers(200, COMPLETED));
  try {
    await lab(async (l) => {
      const r = await evaluate(l, { mode: 'real', down: true });
      assert.deepEqual([r.body.label, r.body.realState], ['Your AI Gateway was not called: the failure policy answered', 'gateway']);
      assert.equal(g.calls.length, 0);
    }, { env: BOTH(g.url), source: 'real' });
  } finally { await g.close(); }
});

test('the server\'s mode decides: a request in the other mode is refused (a Mock lab never calls the gateway; a Real lab with a gateway never answers from the lab\'s table or rules)', async () => {
  const g = await gateway(answers(200, COMPLETED));
  try {
    await lab(async (l) => {
      const r = await evaluate(l, { mode: 'real' });
      assert.deepEqual([r.status, r.body.error], [409, 'lab_in_mock']);
      assert.equal(g.calls.length, 0, 'a Mock lab never calls the gateway');
    }, { env: BOTH(g.url) });
    await lab(async (l) => {
      for (const extra of [{ mode: 'mock' }, { mode: 'mock', scenario: undefined, custom: { kind: 'prompt', text: 'x' } }]) {
        const r = await evaluate(l, extra);
        assert.deepEqual([r.status, r.body.error], [409, 'gateway_decides']);
      }
      assert.equal((await l.get('/api/audit')).audit.length, 0);
    }, { env: BOTH(g.url), source: 'real' });
  } finally { await g.close(); }
});

test('your own action is kept, in Mock: judged by this lab\'s rules in the server\'s own process, labelled, and refused in Real', async () => {
  const secret = ['AKIA', 'ABCDEFGHIJKLMNOP'].join('');
  await lab(async (l) => {
    const r = await l.send('/api/evaluate', { mode: 'mock', agent: 'claude-code', custom: { kind: 'prompt', text: `here is my key ${secret}` } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.evaluation.decision, r.body.evaluation.reasonCode], ['deny', 'DENY-SECRET-IN-PROMPT']);
    assert.equal(r.body.label, "judged by this lab's rules, not from the table");
    assert.ok(!JSON.stringify(r.body).includes(secret));
    const { record } = await l.get(`/api/run-observability?mode=mock&runId=${r.body.obs.runId}`);
    assert.equal(record.source, 'mock');
    await l.send('/api/mode', { source: 'real' });
    const real = await l.send('/api/evaluate', { mode: 'real', agent: 'claude-code', custom: { kind: 'prompt', text: 'x' } });
    assert.deepEqual([real.status, real.body.error], [400, 'mock_required']);
  });
});

test('a run stored as live (an older record) is never answered as a Real one', async () => {
  await lab(async (l) => {
    l.workspaces.addRun('w-drop', { id: 'ev-aaaaaa-1', ws: 'w-drop', mode: 'live', startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), events: [], notes: [] });
    const asked = await l.get('/api/run-observability?mode=real&runId=ev-aaaaaa-1');
    assert.equal(asked.record, null);
    assert.match(asked.message, /not shown/);
  }, { source: 'real' });
});

test('the hook route in Real: refused while a gateway is configured (nothing is judged by the lab), the lab\'s rules (labelled offline) when none is', async () => {
  const payload = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf /' } };
  await lab(async (l) => {
    const r = await l.send('/api/hook', { agent: 'claude-code', payload });
    assert.deepEqual([r.status, r.body.error], [409, 'gateway_decides']);
    assert.equal((await l.get('/api/audit')).audit.length, 0);
  }, { env: BOTH('http://127.0.0.1:1/a2a'), source: 'real' });
  await lab(async (l) => {
    const r = await l.send('/api/hook', { agent: 'claude-code', payload });
    assert.equal(r.body.decision, 'deny');
    assert.deepEqual((await l.get('/api/audit')).audit.map((a) => a.mode), ['offline']);
  }, { source: 'real' });
});

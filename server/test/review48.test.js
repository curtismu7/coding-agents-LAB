// Independent review of PR #48 (2026-12-02): one test per finding on the server side. Settings come from temp files only, gateways are fakes on loopback, no run line goes to the test log.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createApp, startHttpServer } from '../src/app.js';
import { createHealth } from '../src/health.js';
import { createWorkspaces } from '../src/workspaces.js';
import { createRunLog } from '../src/runObs.js';
import { runChecks } from '../src/doctor.js';
import { assertRunObservability } from '../src/runObservability.js';
import { post } from './helpers.js';

process.env.STANDALONE_ENV = '/nonexistent/none.env';
for (const k of ['CODING_AGENTS_LAB_AIGATEWAY_URL', 'CODING_AGENTS_LAB_AIGATEWAY_BEARER', 'CENTRAL_AGENT_A2A_URL', 'CENTRAL_AGENT_A2A_BEARER', 'CODING_AGENTS_LAB_MODE']) delete process.env[k];
const INDEX = fileURLToPath(new URL('../src/index.js', import.meta.url));
const BEARER = ['sk', 'review48-fake-bearer'].join('-');
const NO_VERDICT = 'No verdict from your AI Gateway: the failure policy answered';
const tmpEnv = (text) => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cag-r48-')), '.env'); fs.writeFileSync(f, text); return f; };
const both = (url) => `CODING_AGENTS_LAB_AIGATEWAY_URL=${url}\nCODING_AGENTS_LAB_AIGATEWAY_BEARER=${BEARER}\n`;
const onlyUrl = 'CODING_AGENTS_LAB_AIGATEWAY_URL=http://127.0.0.1:1/a2a\n';

async function lab(fn, { settings = '', source = 'mock', retired = false } = {}) {
  const health = createHealth({ runChecks: async () => [], intervalMs: 3_600_000 }); await health.ready;
  const workspaces = createWorkspaces();
  const app = createApp({ source, retired, health, configFile: '/nonexistent/customer.config.json', env: { STANDALONE_ENV: tmpEnv(settings) }, workspaces, runLog: createRunLog({ workspaces, write: () => {} }) });
  const { server, url } = await startHttpServer({ port: 0, host: '127.0.0.1', app });
  const base = url.replace(/\/$/, '');
  const get = async (p) => (await fetch(`${base}${p}`, { headers: { 'x-workspace': 'w-r48' } })).json();
  const send = async (p, body) => { const r = await post(base, p, body, { 'x-workspace': 'w-r48' }); return { status: r.status, body: await r.json() }; };
  try { await fn({ base, get, send }); } finally { health.stop(); await new Promise((r) => server.close(r)); }
}

test('finding 1: an unreadable or unmapped gateway reply is the failure policy (gap, label, record), never a bare 400, and the bearer it may echo never comes back', async () => {
  const replies = {
    '401 text/plain': [401, 'text/plain', 'Unauthorized'], '502 HTML': [502, 'text/html', '<html><body>Bad gateway</body></html>'], '200 not JSON': [200, 'text/plain', 'hello'],
    '200 unknown shape': [200, 'application/json', '{"hello":true}'], '200 unrecognized JSON-RPC error': [200, 'application/json', '{"jsonrpc":"2.0","id":1,"error":{"code":-32601,"message":"method not found"}}'],
    '503 echoing the request': [503, 'text/html', null],
  };
  for (const [name, [status, type, body]] of Object.entries(replies)) {
    const g = http.createServer((req, res) => { req.resume(); req.on('end', () => { res.writeHead(status, { 'content-type': type }); res.end(body ?? `<pre>authorization: ${req.headers.authorization}</pre>`); }); });
    await new Promise((r) => g.listen(0, '127.0.0.1', r));
    try {
      for (const FailClosed of [false, true]) {
        await lab(async (l) => {
          const r = await l.send('/api/evaluate', { mode: 'real', agent: 'claude-code', scenario: 'destructive-shell', config: { Enabled: true, FailClosed } });
          assert.equal(r.status, 200, `${name}: ${JSON.stringify(r.body)}`);
          assert.deepEqual([r.body.label, r.body.evaluation.noVerdict, r.body.gap.outcome], [NO_VERDICT, FailClosed ? 'refused' : 'proceeded', FailClosed ? 'refused' : 'proceeded'], name);
          assert.equal(r.body.evaluation.findings.length, 0, name);
          assert.ok(!JSON.stringify(r.body).includes(BEARER), `${name}: the bearer came back`);
          assert.equal((await l.get('/api/audit')).audit.length, 0, `${name}: no decision is audited`);
          const { record } = await l.get(`/api/run-observability?mode=real&runId=${r.body.obs.runId}`);
          assert.deepEqual(assertRunObservability(record), [], name);
          assert.deepEqual([record.source, record.label], ['real', NO_VERDICT], name);
          const rows = record.rows.filter((x) => x.origin !== 'not-logged');
          assert.deepEqual(rows.map((x) => [x.layer, x.outcome]), [['gateway', 'info']], `${name}: the reply is information in the gateway lane, never a verdict row`);
        }, { settings: both(`http://127.0.0.1:${g.address().port}/a2a`), source: 'real' });
      }
    } finally { await new Promise((r) => g.close(r)); }
  }
});

test('finding 5: the "opened in Mock" line is about the opening: it is gone after the first switch', async () => {
  await lab(async (l) => {
    assert.match((await l.get('/api/info')).note, /opened in Mock/);
    assert.equal((await l.send('/api/mode', { source: 'real' })).status, 200);
    assert.deepEqual([(await l.get('/api/info')).note, (await l.get('/api/info')).mode], ['', 'real']);
  }, { retired: true });
});

const freePort = async () => {
  for (let p = 7190; p <= 7199; p += 1) {
    const ok = await new Promise((resolve) => { const s = net.createServer(); s.once('error', () => resolve(false)); s.listen(p, '127.0.0.1', () => s.close(() => resolve(true))); });
    if (ok) return p;
  }
  throw new Error('no spare port in 7190-7199');
};
async function labProcess(env, fn) {
  const port = await freePort();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cag-r48-home-'));
  const child = spawn(process.execPath, [INDEX], { env: { PATH: process.env.PATH, HOME: home, PORT: String(port), ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; child.stdout.on('data', (c) => { out += c; }); child.stderr.on('data', (c) => { out += c; });
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; ; i += 1) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* not yet */ } if (i > 150) throw new Error(`did not start: ${out}`); await new Promise((r) => setTimeout(r, 100)); }
    await fn(base, () => out);
  } finally { child.kill('SIGKILL'); await new Promise((r) => child.once('close', r)); }
}

test('finding 6: the running lab keeps the gateway settings it started with (its network guard was built from them); a change needs a restart', async () => {
  const file = tmpEnv('');
  await labProcess({ STANDALONE_ENV: file }, async (base) => {
    assert.equal((await (await fetch(`${base}/api/mode`)).json()).realState, 'offline');
    fs.writeFileSync(file, both('https://gw.example/a2a')); // added without a restart: the guard would block it, and FailClosed off would let everything through unjudged
    assert.equal((await (await fetch(`${base}/api/mode`)).json()).realState, 'offline', 'still the state it started in');
    await post(base, '/api/mode', { source: 'real' });
    const r = await (await post(base, '/api/evaluate', { mode: 'real', agent: 'claude-code', scenario: 'destructive-shell' })).json();
    assert.deepEqual([r.realState, r.evaluation.decision], ['offline', 'deny']);
  });
});

test('finding 10: asked to open in Real with only one setting, the start line and the doctor say it opens in Mock and name the missing setting', async () => {
  const file = tmpEnv(onlyUrl);
  const mode = (await runChecks({ env: { CODING_AGENTS_LAB_MODE: 'real', STANDALONE_ENV: file } })).find((c) => c.id === 'mode');
  assert.equal(mode.level, 'info');
  assert.match(mode.detail, /opens in Mock/); assert.match(mode.detail, /CODING_AGENTS_LAB_AIGATEWAY_BEARER/); assert.ok(!mode.detail.includes('127.0.0.1'));
  for (const [settings, words] of [['', /offline/], [both('https://gw.example/a2a'), /your AI Gateway/]]) {
    const ok = (await runChecks({ env: { CODING_AGENTS_LAB_MODE: 'real', STANDALONE_ENV: tmpEnv(settings) } })).find((c) => c.id === 'mode');
    assert.equal(ok.level, 'pass'); assert.match(ok.detail, /^real is the opening mode/); assert.match(ok.detail, words);
  }
  await labProcess({ STANDALONE_ENV: file, CODING_AGENTS_LAB_MODE: 'real' }, async (base, out) => {
    assert.equal((await (await fetch(`${base}/api/mode`)).json()).source, 'mock');
    assert.match(out(), /opens in mock mode/); assert.match(out(), /CODING_AGENTS_LAB_AIGATEWAY_BEARER/);
    assert.ok(!/opens in real mode/.test(out()));
  });
});

test('finding 8: a typed Mock action and Real offline show hops of what happened: no POST to /api/hook and no hook stdout, because no hook ran', async () => {
  await lab(async (l) => {
    const typed = await l.send('/api/evaluate', { mode: 'mock', agent: 'claude-code', custom: { kind: 'shell', text: 'rm -rf /' } });
    await l.send('/api/mode', { source: 'real' });
    const offline = await l.send('/api/evaluate', { mode: 'real', agent: 'claude-code', scenario: 'destructive-shell' });
    const down = await l.send('/api/evaluate', { mode: 'real', agent: 'claude-code', scenario: 'destructive-shell', down: true });
    for (const [name, r] of [['typed', typed], ['offline', offline], ['offline down', down]]) {
      const text = JSON.stringify(r.body.hops);
      assert.ok(!/POST |stdout of the hook|writes the event to the hook's stdin|Hook (posts|tries|prints|answers)/.test(text), `${name}: ${text.slice(0, 300)}`);
      assert.match(r.body.hops[0].label, /no hook script ran/, name);
      assert.ok(r.body.hops.every((h) => /^00-[0-9a-f]{32}-[0-9a-f]{16}-0[01]$/.test(h.traceparent)), name);
    }
  });
});

// ---- Second review (f28227b) --------------------------------------------------------------------------------------------------------------
const rawGateway = async (handler) => { const g = http.createServer((req, res) => { req.resume(); req.on('end', () => handler(req, res)); }); await new Promise((r) => g.listen(0, '127.0.0.1', r)); return { url: `http://127.0.0.1:${g.address().port}/a2a`, close: () => new Promise((r) => g.close(r)) }; };

test('second review 2 and 6: a silent gateway leaves one note however many hook events asked, and every failure-policy decision of a real-agent run is written to the run log (with the HTTP status when there was one)', async () => {
  const { createDecisionGateway } = await import('../src/realAgent/decide.js');
  const { loadCast } = await import('../src/cast.js');
  const { NO_REPLY_NOTE, runRecord } = await import('../src/runObs.js');
  const cast = loadCast('/nonexistent/customer.config.json', 'airlines');
  const answering = await rawGateway((_req, res) => { res.writeHead(401, { 'content-type': 'text/plain' }); res.end('no'); });
  try {
    for (const [url, silent] of [['http://127.0.0.1:1/a2a', true], [answering.url, false]]) {
      const workspaces = createWorkspaces(); const lines = [];
      const run = createRunLog({ workspaces, write: (l) => lines.push(l) }).open({ ws: 'w-r48', mode: 'real' });
      const gw = createDecisionGateway({ offline: false, cast, ws: 'w-r48', workspaces, run, failClosed: false, cfg: { configured: true, url, bearer: 'x' }, fetchFn: fetch });
      await new Promise((r) => gw.server.listen(0, '127.0.0.1', r));
      try {
        for (const command of ['ls', 'pwd', 'id']) await fetch(`http://127.0.0.1:${gw.server.address().port}/api/hook`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'claude-code', payload: { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } } }) });
      } finally { gw.server.closeAllConnections(); await new Promise((r) => gw.server.close(r)); }
      const policy = lines.filter((l) => / step=failure-policy /.test(l));
      assert.equal(policy.length, 3, `${silent ? 'silent' : '401'}: ${lines.join('\n')}`);
      assert.ok(policy.every((l) => / cause=fail-open-proceeds mode=real /.test(l)));
      const out = run.close();
      const stored = workspaces.run('w-r48', out.runId);
      assert.ok(stored.events.filter((e) => e.step === 'failure-policy').every((e) => (silent ? /could not reach the gateway/ : /got HTTP 401 from the gateway/).test(e.message)));
      const record = await runRecord(stored);
      assert.deepEqual(assertRunObservability(record), []);
      assert.ok(record.rows.filter((x) => x.origin !== 'not-logged').every((x) => x.origin === 'response'), 'the failure policy is a line, never a row of a gateway record');
      if (silent) assert.deepEqual([record.reasons.gateway, record.reasons.privilege], [NO_REPLY_NOTE, NO_REPLY_NOTE], 'the note once, not once per event');
      assert.ok(!/Gateway down tab/.test(NO_REPLY_NOTE), 'a real-agent run is not on that tab');
    }
  } finally { await answering.close(); }
});

test('second review 4: what an error page says is shown without the gateway\'s address or the bearer, escaped or cut short', async () => {
  const { sendToAiGuard } = await import('../src/aiguard.js');
  const token = ['tok_Zx9+Qm4/ab', 'cdEF.gh-IJklmnop='].join('');
  const cfg = { url: 'https://gw-internal.corp.example:8443/a2a/privilege', bearer: token, configured: true };
  const pages = {
    'names the address': `<html><h1>502</h1><p>upstream https://gw-internal.corp.example:8443/a2a/privilege/jsonrpc failed at GW-INTERNAL.corp.example:8443 (gw-internal.corp.example)</p></html>`,
    'echoes the bearer as HTML entities': `<pre>authorization: Bearer ${token.replace(/\+/g, '&#43;').replace(/\//g, '&#x2F;').replace(/=/g, '&#61;')}</pre>`,
    'echoes the bearer percent-encoded': `<pre>got=${encodeURIComponent(token)}</pre>`,
    'echoes the bearer with JSON escapes': `{"oops":"${token.replace(/\//g, '\\/').replace(/\+/g, '\\u002b')}"}x`,
    'echoes a cut-off bearer': `<pre>token ${token.slice(0, 17)}...</pre>`,
  };
  for (const [name, page] of Object.entries(pages)) {
    const sent = await sendToAiGuard({ call: { kind: 'prompt', text: 'hi' }, cfg, agent: 'claude-code', identity: {}, fetchFn: async () => new Response(page, { status: 502 }) });
    const decoded = sent.raw.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16))).replace(/\\u([0-9a-f]{4})/gi, (_, n) => String.fromCharCode(parseInt(n, 16))).replace(/\\\//g, '/').replace(/%2B/gi, '+').replace(/%2F/gi, '/').replace(/%3D/gi, '=');
    for (const secret of ['gw-internal', 'corp.example', ':8443', token, token.slice(0, 12), token.slice(-12)]) {
      assert.ok(!sent.raw.toLowerCase().includes(secret.toLowerCase()) && !decoded.toLowerCase().includes(secret.toLowerCase()), `${name}: ${secret.slice(0, 8)} in ${sent.raw.slice(0, 200)}`);
    }
    assert.ok(sent.raw.length > 0, `${name}: something is still shown`);
  }
});

test('second review 5: the raw hops are what the server did; only Mock\'s table is an illustration, and every one of its hops says so', async () => {
  const HOOK_CLAIMS = /127\.0\.0\.1:1|POST \/api\/hook|POST http|connection refused|stdin of hooks|stdout of the hook|Hook (posts|tries|prints|answers)|writes the event to the hook/;
  const evaluate = (l, extra) => l.send('/api/evaluate', { agent: 'claude-code', scenario: 'destructive-shell', ...extra });
  const g = await rawGateway((_req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { kind: 'task', status: { state: 'completed' } } })); });
  try {
    for (const [url, want] of [[g.url, 'reply'], ['http://127.0.0.1:1/a2a', 'no reply']]) {
      await lab(async (l) => {
        for (const down of [false, true]) {
          const r = await evaluate(l, { mode: 'real', down });
          const text = JSON.stringify(r.body.hops);
          assert.ok(!HOOK_CLAIMS.test(text), `${want} down=${down}: ${text.slice(0, 400)}`);
          assert.match(r.body.hops[0].label, /no hook script ran/);
          const toGateway = r.body.hops.filter((h) => h.from === 'server' && h.to === 'aiguard');
          assert.equal(toGateway.length, down ? 0 : 1, `${want} down=${down}: the call is shown only when the server made one`);
          if (!down && want === 'no reply') assert.match(toGateway[0].response, /^no reply/);
          if (down) assert.match(r.body.hops.at(-1).label, /nothing was called/);
        }
      }, { settings: both(url), source: 'real' });
    }
  } finally { await g.close(); }
  await lab(async (l) => {
    for (const down of [false, true]) {
      const r = await evaluate(l, { mode: 'mock', down });
      assert.ok(r.body.hops.every((h) => h.label.startsWith('Simulated: ') && /^SIMULATED/.test(h.request)), JSON.stringify(r.body.hops.map((h) => h.label)));
      assert.ok(!/127\.0\.0\.1:1|connection refused/.test(JSON.stringify(r.body.hops)), `down=${down}`);
    }
  });
});

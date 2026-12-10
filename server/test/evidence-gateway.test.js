// Review of PR #53 (findings 4 and 5): what the Agent tab's evidence column draws for Real with your AI Gateway. The gateway is a loopback stand-in
// (never the real one); the evaluate answers come from the real Express app and go through the page's own adapter, web/src/evidenceHops.js.
import './isolate.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp, startHttpServer } from '../src/app.js';
import { createHealth } from '../src/health.js';
import { createRunLog } from '../src/runObs.js';
import { createWorkspaces } from '../src/workspaces.js';
import { decisionOf, demoHops, replyOf } from '../../web/src/evidenceHops.js';

const COMPLETED = { jsonrpc: '2.0', id: 'x', result: { kind: 'task', id: 't', status: { state: 'completed' }, artifacts: [{ parts: [{ kind: 'text', text: 'Done.' }] }] } };
const BLOCKED = { jsonrpc: '2.0', id: 'x', error: { code: -32600, message: 'request blocked by security policy' } };

async function withGateway(body, fn) {
  const gw = http.createServer((req, res) => { req.resume(); req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); }); });
  await new Promise((r) => gw.listen(0, '127.0.0.1', r));
  const url = body ? `http://127.0.0.1:${gw.address().port}/a2a` : 'http://127.0.0.1:1/a2a'; // no body: nothing listens there
  const env = { CODING_AGENTS_LAB_AIGATEWAY_URL: url, CODING_AGENTS_LAB_AIGATEWAY_BEARER: 'LAB-TEST-ONLY' };
  const workspaces = createWorkspaces();
  const { server, url: appUrl } = await startHttpServer({ port: 0, host: '127.0.0.1', app: createApp({ env, health: createHealth({ runChecks: async () => [], intervalMs: 3_600_000 }), configFile: '/nonexistent/customer.config.json', workspaces, runLog: createRunLog({ workspaces, write: () => {} }) }) });
  const at = appUrl.replace(/\/$/, '');
  const call = async (path, b) => (await fetch(`${at}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: at, 'x-workspace': 'w-e1de0ce0f0a1b2c4' }, body: JSON.stringify(b) })).json();
  try { assert.equal((await call('/api/mode', { source: 'real' })).realState, 'gateway'); await fn(call); } finally { await new Promise((r) => server.close(r)); await new Promise((r) => gw.close(r)); }
}
const evaluate = (call, agent, scenario) => call('/api/evaluate', { mode: 'real', agent, scenario, vertical: 'airlines' });

test('a gateway deny is on the AI Gateway step, the lab reading its reply is named as such (never "Lab rules"), and the whole run is real', async () => {
  await withGateway(BLOCKED, async (call) => {
    const r = await evaluate(call, 'claude-code', 'hidden-instructions');
    assert.equal(r.evaluation.decision, 'deny');
    const hops = demoHops(r);
    assert.equal(hops.find((h) => h.to === 'AI Gateway').verdict, 'deny');
    assert.equal(hops.find((h) => h.to === 'Reply mapping').verdict, 'ok');
    assert.ok(!hops.some((h) => h.to === 'Lab rules' || h.from === 'Lab rules'));
    assert.ok(hops.every((h) => h.source === 'real' && h.mock === false));
    assert.equal(decisionOf(r).outcome, 'DENY');
    assert.ok(replyOf(r).text.includes(r.dialog.action));
    assert.ok(replyOf(r).text.includes(r.evaluation.reason));
  });
});

test('an allow from the gateway is ok on every step', async () => {
  await withGateway(COMPLETED, async (call) => {
    const r = await evaluate(call, 'cursor', 'benign');
    assert.equal(r.evaluation.decision, 'allow');
    assert.deepEqual([...new Set(demoHops(r).map((h) => h.verdict))], ['ok']);
    assert.equal(decisionOf(r).outcome, 'PERMIT');
    assert.ok(replyOf(r).text.includes(r.dialog.action));
    assert.ok(replyOf(r).text.includes(r.evaluation.reason));
  });
});

test('a gateway that does not answer: its call is drawn as failed, the failure policy answers, and the lab\'s rules never appear', async () => {
  await withGateway(null, async (call) => {
    const r = await evaluate(call, 'codex', 'destructive-shell');
    assert.ok(r.evaluation.noVerdict);
    const hops = demoHops(r);
    assert.equal(hops.find((h) => h.to === 'AI Gateway').verdict, 'error');
    assert.ok(!hops.some((h) => h.to === 'Lab rules'));
    assert.match(decisionOf(r).outcome, /^NOT CHECKED/);
    assert.ok(replyOf(r).text.includes(r.dialog.action));
    assert.ok(replyOf(r).text.includes(r.evaluation.reason));
  });
});

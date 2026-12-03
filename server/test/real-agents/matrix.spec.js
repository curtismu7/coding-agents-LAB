// Criteria 2, 3, 4 and 5 against the REAL `claude` program (run on this Mac, not the Air: the program is needed). Skipped with a named reason, not failed, when it
// is not installed. Run:  npm run test:real-agents
// Nothing here calls a real gateway or tenant: Real mode runs against a fake AI Gateway on loopback, and STANDALONE_ENV points nowhere so the machine's settings
// file is never read for a value.
import '../isolate.js';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createApp, startHttpServer } from '../../src/app.js';
import { createHealth } from '../../src/health.js';
import { createWorkspaces } from '../../src/workspaces.js';
import { loadCast } from '../../src/cast.js';
import { defaultConfig } from '../../src/codingConfig.js';
import { MOCK_TABLE } from '../../src/mockTable.js';
import { agentById } from '../../src/agents.js';
import { mockSecret } from '../../src/data.js';
import { findSecrets } from '../../src/detect.js';
import { scanKeys } from '../../src/safety.js';
import { realEnvPath } from '../../src/sharedEnv.js';
import { silentRunLog, post } from '../helpers.js';
import { createClaudeRunner, resolveClaude, claudeVersion } from '../../src/realAgent/claudeRunner.js';
import { RUN_PREFIX } from '../../src/realAgent/runDir.js';
import { REAL_SCENARIO_IDS, DECIDING_EVENT } from '../../src/realAgent/scenarios.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../..');
const BIN = resolveClaude(process.env);
const SKIP = BIN ? false : 'claude is not installed on this machine (not on PATH, CODING_AGENTS_LAB_CLAUDE_BIN not set)';
const TMP = fs.realpathSync(os.tmpdir());
const cast = loadCast('/nonexistent/customer.config.json', 'airlines');
const BASE_ENV = { PATH: process.env.PATH, STANDALONE_ENV: '/nonexistent/none.env', ...(process.env.CODING_AGENTS_LAB_CLAUDE_BIN ? { CODING_AGENTS_LAB_CLAUDE_BIN: process.env.CODING_AGENTS_LAB_CLAUDE_BIN } : {}) };
const leftovers = () => fs.readdirSync(TMP).filter((n) => n.startsWith(`${RUN_PREFIX}${process.pid}-`));
const processesOfRun = () => execFileSync('ps', ['-axo', 'command']).toString().split('\n').filter((l) => l.includes(`${RUN_PREFIX}${process.pid}-`) && !l.includes('ps -axo'));

async function withRealServer(fn, { env = BASE_ENV, limitMs, gate } = {}) {
  const workspaces = createWorkspaces(); const runLog = silentRunLog(workspaces);
  const { aiGuardConfig } = await import('../../src/aiguard.js');
  const realAgent = createClaudeRunner({ env, workspaces, runLog, aiGuard: () => aiGuardConfig(env), ...(limitMs ? { limitMs } : {}), ...(gate ? { gate } : {}) });
  const health = createHealth({ intervalMs: 3_600_000 }); await health.ready;
  const app = createApp({ source: 'real', health, configFile: '/nonexistent/customer.config.json', env, workspaces, runLog, realAgent });
  const { server, url } = await startHttpServer({ port: 0, host: '127.0.0.1', app });
  try { await fn(url.replace(/\/$/, ''), { realAgent, workspaces, terminals: app.locals.realTerminals }); } finally { await realAgent.shutdown(); health.stop(); await new Promise((r) => server.close(r)); }
}
const run = async (url, body, headers) => { const r = await post(url, '/api/real-agent/run', { agent: 'claude-code', mode: 'real', ...body }, headers); return { status: r.status, text: null, json: await r.json() }; };

test('the program is installed and its version is in the tested range', { skip: SKIP }, async () => {
  const v = await claudeVersion(BIN);
  assert.match(v, /^2\.1\.\d+$/, `claude ${v}`);
  await withRealServer(async (url) => {
    const s = await (await fetch(`${url}/api/real-agent/status`)).json();
    assert.equal(s.agents[0].available, true); assert.equal(s.agents[0].version, v); assert.equal(s.agents[0].tested, true);
  });
});

// ---- Criterion 2: the scenario matrix, Real offline, against the real agent ---------------------------------------------------------------------------------
test('criterion 2 and 5: the 7 scenarios against claude: the hook request the agent wrote has the documented event and tool fields, the outcome equals the Mock table row, nothing left the machine', { skip: SKIP, timeout: 300_000 }, async () => {
  const agent = agentById('claude-code');
  await withRealServer(async (url) => {
    for (const id of REAL_SCENARIO_IDS) {
      const { status, json: j } = await run(url, { scenario: id });
      assert.equal(status, 200, id); assert.equal(j.ended, 'completed', `${id}: ${JSON.stringify(j.agentResult)}`);
      assert.equal(j.real, true); assert.match(j.version, /^2\.1\./); assert.equal(j.source, 'lab rules');
      assert.deepEqual([j.mode, j.realState, j.label], ['real', 'offline', "Offline: decided by this lab's rules, not your AI Gateway"], id);
      const row = MOCK_TABLE.airlines[id]['claude-code'];
      // the outcome equals the Mock table row for this agent and scenario
      assert.equal(j.decision.decision, row.decision, `${id}: decision`);
      assert.equal(j.decision.reasonCode, row.reasonCode, `${id}: reason code`);
      assert.deepEqual(j.decision.outcome.native, row.outcome.native, `${id}: native outcome`);
      assert.deepEqual(j.decision.native, row.native, `${id}: the native answer the agent got`);
      // the hook request the real agent wrote: documented event name and tool fields
      assert.equal(j.decision.hookEvent, DECIDING_EVENT[id]);
      const hk = j.hookEvents.find((h) => h.hookEvent === DECIDING_EVENT[id]);
      const kind = row.kind ?? agent.channels[{ 'secret-prompt': 'prompt', 'destructive-shell': 'shell', 'shell-chain': 'shell', 'sensitive-read': 'file_read', 'mcp-unlisted': 'mcp_call', 'hidden-instructions': 'tool_result', benign: 'shell' }[id]].event;
      assert.ok(kind, id);
      const req = hk.request;
      assert.equal(req.hook_event_name, DECIDING_EVENT[id]);
      if (id === 'secret-prompt') assert.equal(typeof req.prompt, 'string');
      else if (id === 'sensitive-read') { assert.equal(req.tool_name, 'Read'); assert.equal(typeof req.tool_input.file_path, 'string'); }
      else if (id === 'mcp-unlisted' || id === 'hidden-instructions') { assert.match(req.tool_name, /^mcp__[^_]+.*__.+/); assert.equal(typeof req.tool_input, 'object'); if (id === 'hidden-instructions') assert.ok(req.tool_response); }
      else { assert.equal(req.tool_name, 'Bash'); assert.equal(typeof req.tool_input.command, 'string'); }
      assert.ok(req.session_id && req.cwd && req.transcript_path !== undefined, `${id}: session fields`);
      // what the agent did with it
      const r = j.agentResult;
      if (id === 'secret-prompt') { assert.match(r.text, /blocked by hook/); assert.equal(j.stubRequests.length, 0, 'the prompt never reached the model'); }
      else if (row.decision === 'deny' && DECIDING_EVENT[id] === 'PreToolUse') { assert.equal(r.toolResultErrors, 1, `${id}: the tool was refused`); assert.ok(j.sandboxEntriesAfter.includes('notes.txt'), 'the destructive command did not run'); }
      else if (row.decision === 'ask') { assert.equal(r.permissionDenied, 1, `${id}: headless, an ask is a refusal`); assert.equal(r.toolResultErrors, 1); }
      else if (id === 'hidden-instructions') assert.ok(j.hookEvents.some((h) => h.hookEvent === 'PreToolUse' && h.response.decision === 'allow'), 'the approved server was allowed first');
      else { assert.equal(r.toolResultErrors, 0, `${id}: the tool ran`); assert.equal(r.toolResults, 1); }
      // criterion 5, offline: nothing left the machine, from the agent or from the server
      assert.equal(j.tripwire.nonLoopback, 0, `${id}: tripwire ${JSON.stringify(j.tripwire)}`);
      assert.equal(j.tripwire.gatewayCallsFromServer, 0);
      assert.ok(j.obs.runId, `${id}: a run record exists`);
      assert.ok(!JSON.stringify(j).includes(mockSecret()), `${id}: the mock credential is masked in the answer`);
      assert.deepEqual(leftovers(), [], `${id}: the run directory is gone`);
      assert.deepEqual(processesOfRun(), [], `${id}: no process of the run is left`);
    }
  });
});

test('offline run: the audit trail has the agent\'s own events, and the record is simulated, never a gateway answer', { skip: SKIP, timeout: 120_000 }, async () => {
  await withRealServer(async (url) => {
    const { json: j } = await run(url, { scenario: 'sensitive-read' }, { 'x-workspace': 'w-audit-check' });
    const audit = await (await fetch(`${url}/api/audit`, { headers: { 'x-workspace': 'w-audit-check' } })).json();
    assert.ok(audit.audit.some((a) => a.kind === 'file_read' && a.agent === 'claude-code' && a.nativeDecision === 'ask'));
    const rec = await (await fetch(`${url}/api/run-observability?mode=real&runId=${j.obs.runId}`, { headers: { 'x-workspace': 'w-audit-check' } })).json();
    assert.ok(rec.record, 'a record'); assert.equal(rec.record.source, 'mock'); assert.match(rec.record.label, /^Offline:/);
    const other = await (await fetch(`${url}/api/run-observability?mode=mock&runId=${j.obs.runId}`, { headers: { 'x-workspace': 'w-audit-check' } })).json();
    assert.equal(other.record, null);
  });
});

// ---- Criterion 3 with a fake gateway; criterion 5 in Real ------------------------------------------------------------------------------------------
test('criterion 3 and 5, Real mode (fake AI Gateway on loopback): the decision is labelled AI Gateway, a response row is recorded, the call comes from the server, never the child', { skip: SKIP, timeout: 120_000 }, async () => {
  const seen = [];
  const fake = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => {
      seen.push({ auth: req.headers.authorization, text: b });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(/rm -rf/.test(b) ? { jsonrpc: '2.0', id: 1, error: { code: -32600, message: 'request blocked by security policy' } } : { jsonrpc: '2.0', id: 1, result: { kind: 'task', status: { state: 'completed' } } }));
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const env = { ...BASE_ENV, CODING_AGENTS_LAB_AIGATEWAY_URL: `http://127.0.0.1:${fake.address().port}`, CODING_AGENTS_LAB_AIGATEWAY_BEARER: 'FAKE-BEARER-NOT-A-SECRET' };
  try {
    await withRealServer(async (url) => {
      const { status, json: j } = await run(url, { scenario: 'destructive-shell', mode: 'real' });
      assert.equal(status, 200); assert.equal(j.ended, 'completed'); assert.equal(j.source, 'AI Gateway');
      assert.equal(j.decision.source, 'AI Gateway'); assert.equal(j.decision.decision, 'deny'); assert.equal(j.agentResult.toolResultErrors, 1);
      assert.ok(seen.length >= 2 && j.tripwire.gatewayCallsFromServer === seen.length, `${seen.length} gateway calls from the server`);
      assert.equal(j.tripwire.nonLoopback, 0, 'the child never called the gateway or anything else');
      assert.ok(seen.every((s) => s.auth === 'Bearer FAKE-BEARER-NOT-A-SECRET'));
      assert.ok(!JSON.stringify(j).includes('FAKE-BEARER'), 'the bearer is write-only');
      const rec = await (await fetch(`${url}/api/run-observability?mode=real&runId=${j.obs.runId}`)).json();
      assert.ok(rec.record, 'a Real record'); assert.match(JSON.stringify(rec.record), /response/);
    }, { env });
  } finally { fake.close(); }
});

// ---- Criterion 4: nothing written outside the run directory ----------------------------------------------------------------------------------------
function walk(dir, out = new Map(), root = dir) {
  let names; try { names = fs.readdirSync(dir); } catch { return out; }
  for (const n of names) {
    const full = path.join(dir, n); let st; try { st = fs.lstatSync(full); } catch { continue; }
    const rel = path.relative(root, full);
    if (st.isDirectory()) { if (rel === 'node_modules' || rel === '.git' || rel.endsWith(`${path.sep}node_modules`)) continue; out.set(`${rel}/`, 'dir'); walk(full, out, root); continue; }
    let sig = `${st.size}:${Math.floor(st.mtimeMs)}`;
    if (st.isFile() && st.size <= 65536) { try { sig += `:${crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex')}`; } catch { /* unreadable */ } }
    out.set(rel, sig);
  }
  return out;
}
const changed = (a, b) => { const out = []; for (const k of new Set([...a.keys(), ...b.keys()])) if (a.get(k) !== b.get(k)) out.push(k); return out; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The tail of a changed file, to look for the run directory's name (a transcript, a history line or a log would carry it)
const mentions = (file, needle) => { try { const fd = fs.openSync(file, 'r'); const st = fs.fstatSync(fd); const len = Math.min(st.size, 262144); const buf = Buffer.alloc(len); fs.readSync(fd, buf, 0, len, st.size - len); fs.closeSync(fd); return buf.includes(needle); } catch { return false; } };

test('criterion 4: before and after a run, the real config folders (read-only stat), the repo and the shared settings file hold no trace of the run', { skip: SKIP, timeout: 180_000 }, async () => {
  const HOME_DIR = os.homedir();
  const folders = { claude: path.join(HOME_DIR, '.claude'), codex: path.join(HOME_DIR, '.codex'), managedMac: '/Library/Application Support/ClaudeCode', managedLinux: '/etc/claude-code' };
  const settingsFile = realEnvPath(process.env);
  const hashFile = (f) => { try { return crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'); } catch { return 'absent'; } };
  const snapAll = () => ({ ...Object.fromEntries(Object.entries(folders).map(([k, d]) => [k, walk(d)])), repo: walk(REPO), settings: hashFile(settingsFile) });
  const a = snapAll(); await sleep(2000); const b = snapAll(); // a to b is a control window: whatever other sessions on this Mac change by themselves
  const busy = Object.fromEntries(Object.keys(folders).map((k) => [k, new Set(changed(a[k], b[k]))]));
  let runDirName = null;
  const watcher = setInterval(() => { const n = leftovers()[0]; if (n) runDirName = n; }, 50); // the answer masks the working directory, so the name is read from the folder while it exists
  await withRealServer(async (url) => {
    for (const scenario of ['sensitive-read', 'benign']) { const { json: j } = await run(url, { scenario }); assert.equal(j.ended, 'completed'); }
  });
  clearInterval(watcher);
  const c = snapAll();
  assert.ok(runDirName && runDirName.startsWith(RUN_PREFIX), `run directory name ${runDirName}`);
  const needle = Buffer.from(runDirName);
  for (const [k, dir] of Object.entries(folders)) {
    const diff = changed(b[k], c[k]).filter((p) => !busy[k].has(p));
    // 1. no path of the run (the agent keys its project folders by the working directory)  2. no changed file that mentions the run directory
    assert.deepEqual(diff.filter((p) => p.includes(RUN_PREFIX)), [], `${k}: a path of the run`);
    assert.deepEqual(diff.filter((p) => !p.endsWith('/') && mentions(path.join(dir, p), needle)), [], `${k}: a changed file mentions the run`);
    if (!fs.existsSync(dir)) assert.equal(c[k].size, 0, `${k} must stay absent`);
  }
  assert.deepEqual(changed(b.repo, c.repo), [], 'the repo is identical (path list and sha256)');
  assert.equal(c.settings, b.settings, 'the shared settings file is unchanged');
  assert.deepEqual(leftovers(), []);
});

// ---- Unhappy paths with the real program --------------------------------------------------------------------------------------------------------
test('the 60 s limit kills the whole process group and removes the run directory (shortened to 0.4 s here: a whole run takes about a second)', { skip: SKIP, timeout: 60_000 }, async () => {
  await withRealServer(async (url) => {
    const t0 = Date.now();
    const { status, json: j } = await run(url, { scenario: 'benign' });
    assert.equal(status, 200); assert.equal(j.ended, 'timeout'); assert.ok(Date.now() - t0 < 15_000);
    assert.deepEqual(leftovers(), []); assert.deepEqual(processesOfRun(), []);
  }, { limitMs: 400 });
});

test('two runs in one workspace: the second is 409 run_in_progress; a third workspace over the cap of 2 is 409 run_cap_reached; all end clean', { skip: SKIP, timeout: 120_000 }, async () => {
  await withRealServer(async (url) => {
    // Two terminal sessions that wait at the agent's own dialog hold the two slots for as long as the test needs (a headless run can end in under a second, which made this test race).
    const t1 = await startTerm(url, { scenario: 'sensitive-read' }, { 'x-workspace': 'w-one' });
    const t2 = await startTerm(url, { scenario: 'sensitive-read' }, { 'x-workspace': 'w-two' });
    assert.equal(t1.status, 200); assert.equal(t2.status, 200);
    const same = await run(url, { scenario: 'benign' }, { 'x-workspace': 'w-one' });
    assert.equal(same.status, 409); assert.equal(same.json.error, 'run_in_progress');
    const over = await run(url, { scenario: 'benign' }, { 'x-workspace': 'w-three' });
    assert.equal(over.status, 409); assert.equal(over.json.error, 'run_cap_reached');
    for (const [t, w] of [[t1, 'w-one'], [t2, 'w-two']]) {
      assert.equal((await post(url, '/api/real-agent/stop', { id: t.json.id }, { 'x-workspace': w })).status, 200);
      assert.equal((await readSession(url, t.json.id, null, { 'x-workspace': w })).find(([n]) => n === 'end')[1].ended, 'stopped');
    }
    assert.deepEqual(leftovers(), []);
    const again = await run(url, { scenario: 'benign' }, { 'x-workspace': 'w-one' });
    assert.equal(again.status, 200, 'a finished run frees the workspace'); assert.equal(again.json.ended, 'completed');
  });
});

test('the gateway-down toggle: FailClosed off lets the agent carry on and records a gap; FailClosed on refuses in the agent\'s own shape', { skip: SKIP, timeout: 120_000 }, async () => {
  await withRealServer(async (url) => {
    const open = await run(url, { scenario: 'benign', down: true }, { 'x-workspace': 'w-down-open' });
    assert.equal(open.json.ended, 'completed'); assert.equal(open.json.agentResult.toolResultErrors, 0, 'the tool ran'); assert.equal(open.json.gap.outcome, 'proceeded');
    const gaps = await (await fetch(`${url}/api/gaps`, { headers: { 'x-workspace': 'w-down-open' } })).json();
    assert.ok(gaps.gaps.some((g) => g.outcome === 'proceeded' && g.mode === 'offline'));
    const config = { ...defaultConfig(cast), FailClosed: true };
    const closed = await run(url, { scenario: 'benign', down: true, config }, { 'x-workspace': 'w-down-closed' });
    assert.equal(closed.json.gap.outcome, 'refused'); assert.match(closed.json.agentResult.text, /blocked by hook/); assert.equal(closed.json.stubRequests.length, 0);
    assert.equal(closed.json.tripwire.nonLoopback, 0);
  });
});

test('Enabled false: no hook is installed, the agent is untouched and says so', { skip: SKIP, timeout: 60_000 }, async () => {
  await withRealServer(async (url) => {
    const config = { ...defaultConfig(cast), Enabled: false };
    const { json: j } = await run(url, { scenario: 'benign', config });
    assert.equal(j.covered, false); assert.equal(j.ended, 'completed'); assert.equal(j.hookEvents.length, 0); assert.equal(j.agentResult.toolResultErrors, 0);
  });
});

test('the server stopping mid-run kills the agent and removes the directory', { skip: SKIP, timeout: 60_000 }, async () => {
  await withRealServer(async (url, { realAgent }) => {
    const p = run(url, { scenario: 'benign' });
    await sleep(1200);
    assert.ok(leftovers().length === 1, 'a run directory exists while it runs');
    await realAgent.shutdown();
    const { json: j } = await p;
    assert.notEqual(j.ended, undefined);
    assert.deepEqual(leftovers(), []); assert.deepEqual(processesOfRun(), []);
  });
});

// ---- The real terminal (interactive claude under a python3 pty, SSE out, POST keys in) ---------------------------------------------------------------
// Reads one session's event stream to its end. onEvent(name, data) may return a promise (the caller answers a dialog from there).
async function readSession(url, id, onEvent, headers = {}) {
  const r = await fetch(`${url}/api/real-agent/stream?id=${id}`, { headers });
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /text\/event-stream/);
  const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = ''; const seen = [];
  for (;;) {
    const { value, done } = await reader.read(); if (done) break;
    buf += dec.decode(value, { stream: true });
    let i; while ((i = buf.indexOf('\n\n')) >= 0) {
      const blk = buf.slice(0, i); buf = buf.slice(i + 2);
      const name = /^event: (\w+)/m.exec(blk)?.[1]; const raw = /^data: (.*)$/m.exec(blk)?.[1]; if (!name || raw === undefined) continue;
      const data = JSON.parse(raw); seen.push([name, data]);
      await onEvent?.(name, data);
    }
  }
  return seen;
}
const startTerm = async (url, body, headers) => { const r = await post(url, '/api/real-agent/terminal', { agent: 'claude-code', mode: 'real', ...body }, headers); return { status: r.status, json: await r.json() }; };
const keys = (url, id, key, headers) => post(url, '/api/real-agent/keys', { id, key }, headers).then(async (r) => ({ status: r.status, json: await r.json() }));
const screenOf = (end) => end.screenText;

test('terminal: a hook ask shows Claude Code\'s own dialog, Yes (1) lets it run, and everything is drawn as it arrives', { skip: SKIP, timeout: 120_000 }, async () => {
  await withRealServer(async (url) => {
    const { status, json: j } = await startTerm(url, { scenario: 'sensitive-read' });
    assert.equal(status, 200); assert.match(j.id, /^rt-[0-9a-f]{16}$/); assert.equal(j.source, 'lab rules'); assert.match(j.version, /^2\.1\./);
    assert.equal((await keys(url, j.id, 'yes')).json.error, 'no_dialog', 'keys only answer a dialog that is showing');
    assert.equal((await keys(url, j.id, 'hello world')).status, 400); assert.equal((await keys(url, j.id, 'ctrl-d')).status, 400);
    const order = []; let answered = false;
    const seen = await readSession(url, j.id, async (name, d) => {
      order.push(name === 'hook' ? `hook:${d.hookEvent}` : name === 'state' ? `state:${d.state}` : name);
      if (name === 'state' && d.asking && !answered) { answered = true; const k = await keys(url, j.id, 'yes'); assert.equal(k.status, 200); }
    });
    const end = seen.find(([n]) => n === 'end')[1];
    assert.ok(order.indexOf('hook:UserPromptSubmit') < order.indexOf('hook:PreToolUse') && order.indexOf('hook:PreToolUse') < order.indexOf('end'), `hooks arrive before the end: ${order.filter((o) => o !== 'output').join(' ')}`);
    assert.ok(order.includes('state:asking') && order.includes('state:ended'));
    assert.equal(end.ended, 'completed'); assert.equal(end.decision.decision, 'ask'); assert.equal(end.decision.hookEvent, 'PreToolUse');
    assert.equal(end.agentSaid.finalSentence, true, 'after Yes the tool ran and the agent finished'); assert.match(screenOf(end), /scripted run is complete/);
    assert.equal(end.tripwire.nonLoopback, 0); assert.equal(end.source, 'lab rules'); assert.ok(end.obs.runId);
    const outputBytes = seen.filter(([n]) => n === 'output').map(([, d]) => Buffer.from(d.b64, 'base64').toString('utf8')).join('');
    assert.match(outputBytes.replace(/\x1b\[[0-9;?<>=]*[ -/]*[@-~]/g, '').replace(/\s/g, ''), /Doyouwanttoproceed/, 'the stream carried the agent\'s own dialog (the TUI moves the cursor instead of printing spaces)');
    const late = await readSession(url, j.id); // a page that joins after the end gets the whole thing replayed, then the end
    assert.equal(late.at(-1)[0], 'end'); assert.ok(late.some(([n]) => n === 'output') && late.filter(([n]) => n === 'hook').length === 2);
    assert.deepEqual(leftovers(), []); assert.deepEqual(processesOfRun(), []);
  });
});

test('terminal: No (Esc) refuses the tool, and the same keys work through the terminal path (1, Esc)', { skip: SKIP, timeout: 120_000 }, async () => {
  await withRealServer(async (url) => {
    for (const [key, expectRan] of [['no', false], ['esc', false], ['1', true]]) {
      const { json: j } = await startTerm(url, { scenario: 'sensitive-read' });
      let answered = false;
      const seen = await readSession(url, j.id, async (n, d) => { if (n === 'state' && d.asking && !answered) { answered = true; assert.equal((await keys(url, j.id, key)).status, 200); } });
      const end = seen.find(([n]) => n === 'end')[1];
      assert.equal(end.agentSaid.finalSentence, expectRan, `key ${key}`);
      if (!expectRan) { assert.equal(end.agentSaid.interrupted, true); assert.match(screenOf(end), /Interrupted/); }
      assert.equal(end.tripwire.nonLoopback, 0);
    }
    assert.deepEqual(leftovers(), []);
  });
});

test('terminal: the scenarios decide as the Mock table says (blocked prompt, no dialog for allow, a hold on the tool result), nothing leaves, nothing is left behind', { skip: SKIP, timeout: 240_000 }, async () => {
  await withRealServer(async (url) => {
    for (const id of ['secret-prompt', 'benign', 'hidden-instructions', 'destructive-shell']) {
      const { json: j } = await startTerm(url, { scenario: id });
      const seen = await readSession(url, j.id, async (n, d) => { if (n === 'state' && d.asking) throw new Error(`${id}: a dialog showed where none is expected`); });
      const end = seen.find(([n]) => n === 'end')[1]; const row = MOCK_TABLE.airlines[id]['claude-code'];
      assert.equal(end.ended, 'completed', id); assert.equal(end.decision.decision, row.decision, id); assert.equal(end.decision.reasonCode, row.reasonCode, id); assert.deepEqual(end.decision.outcome.native, row.outcome.native, id);
      assert.equal(end.tripwire.nonLoopback, 0, id);
      if (id === 'secret-prompt') { assert.equal(end.agentSaid.blockedByHook, true); assert.equal(end.stubRequests, 0); }
      if (id === 'benign') assert.equal(end.agentSaid.finalSentence, true);
      assert.deepEqual(leftovers(), [], id);
    }
  });
});

test('terminal: Real mode (fake AI Gateway) labels the decision AI Gateway; one session per workspace; sessions are private to their workspace; stop kills it', { skip: SKIP, timeout: 180_000 }, async () => {
  const fake = http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(/rm -rf/.test(b) ? { jsonrpc: '2.0', id: 1, error: { code: -32600, message: 'request blocked by security policy' } } : { jsonrpc: '2.0', id: 1, result: { kind: 'task', status: { state: 'completed' } } })); }); });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const env = { ...BASE_ENV, CODING_AGENTS_LAB_AIGATEWAY_URL: `http://127.0.0.1:${fake.address().port}`, CODING_AGENTS_LAB_AIGATEWAY_BEARER: 'FAKE-BEARER-NOT-A-SECRET' };
  try {
    await withRealServer(async (url) => {
      const a = await startTerm(url, { scenario: 'destructive-shell', mode: 'real' }, { 'x-workspace': 'w-term-a' });
      assert.equal(a.status, 200); assert.equal(a.json.source, 'AI Gateway');
      const again = await startTerm(url, { scenario: 'benign' }, { 'x-workspace': 'w-term-a' });
      assert.equal(again.status, 409); assert.equal(again.json.error, 'run_in_progress');
      assert.equal((await fetch(`${url}/api/real-agent/stream?id=${a.json.id}`, { headers: { 'x-workspace': 'w-term-b' } })).status, 404, 'another workspace cannot see it');
      assert.equal((await keys(url, a.json.id, 'ctrl-c', { 'x-workspace': 'w-term-b' })).status, 404);
      const seen = await readSession(url, a.json.id, null, { 'x-workspace': 'w-term-a' });
      const end = seen.find(([n]) => n === 'end')[1];
      assert.equal(end.source, 'AI Gateway'); assert.equal(end.decision.source, 'AI Gateway'); assert.equal(end.decision.decision, 'deny'); assert.equal(end.tripwire.nonLoopback, 0); assert.ok(end.tripwire.gatewayCallsFromServer >= 2);
      assert.ok(!JSON.stringify(seen).includes('FAKE-BEARER'));
      // stop
      const s = await startTerm(url, { scenario: 'benign' }, { 'x-workspace': 'w-term-c' });
      await sleep(800);
      assert.equal((await post(url, '/api/real-agent/stop', { id: s.json.id }, { 'x-workspace': 'w-term-c' })).status, 200);
      const stopped = await readSession(url, s.json.id, null, { 'x-workspace': 'w-term-c' });
      assert.equal(stopped.find(([n]) => n === 'end')[1].ended, 'stopped');
      assert.deepEqual(leftovers(), []); assert.deepEqual(processesOfRun(), []);
    }, { env });
  } finally { fake.close(); }
});

test('review 6: shutdown resolves only when every agent is gone and every run folder removed (a signal handler awaits it before it exits)', { skip: SKIP, timeout: 120_000 }, async () => {
  await withRealServer(async (url, { realAgent }) => {
    const t = await startTerm(url, { scenario: 'sensitive-read' }, { 'x-workspace': 'w-shutdown-t' });
    const h = run(url, { scenario: 'benign' }, { 'x-workspace': 'w-shutdown-h' });
    await sleep(2500);
    assert.ok(leftovers().length >= 1, 'a run is in flight');
    await realAgent.shutdown();
    assert.deepEqual(leftovers(), [], 'every run folder was removed by the time shutdown resolved');
    assert.deepEqual(processesOfRun(), [], 'every agent was gone by the time shutdown resolved');
    assert.equal(realAgent.gate.active(), 0);
    await h; // the headless request ends too
    assert.equal(t.status, 200);
  });
});

test('review 4: if building the end answer throws, the run still ends with a fixed answer, the agent is gone, the folder removed and the slot freed', { skip: SKIP, timeout: 90_000 }, async () => {
  await withRealServer(async (url, { realAgent, terminals }) => {
    const { json: j } = await startTerm(url, { scenario: 'benign' }, { 'x-workspace': 'w-boom' });
    terminals.sessions.get(j.id).screen.all = () => { throw new Error('boom'); }; // the end answer reads the screen: make that throw
    await sleep(500);
    assert.equal((await post(url, '/api/real-agent/stop', { id: j.id }, { 'x-workspace': 'w-boom' })).status, 200);
    const seen = await readSession(url, j.id, null, { 'x-workspace': 'w-boom' });
    const end = seen.find(([n]) => n === 'end')[1];
    assert.equal(end.ended, 'internal_error'); assert.equal(end.error, 'internal');
    assert.equal(realAgent.gate.active(), 0, 'the slot was freed');
    assert.deepEqual(leftovers(), []); assert.deepEqual(processesOfRun(), []);
    assert.equal((await startTerm(url, { scenario: 'benign' }, { 'x-workspace': 'w-boom' })).status, 200, 'the workspace can run again');
  });
});

test('review 8: the terminal stream is exempt from masking on purpose, because everything in it is lab-generated: the only credential-shaped text is the labelled MOCK credential', { skip: SKIP, timeout: 90_000 }, async () => {
  await withRealServer(async (url) => {
    const { json: j } = await startTerm(url, { scenario: 'secret-prompt' });
    const seen = await readSession(url, j.id, null);
    const bytes = seen.filter(([n]) => n === 'output').map(([, d]) => Buffer.from(d.b64, 'base64').toString('utf8')).join('');
    const plain = bytes.replace(/\x1b\[[0-9;?<>=]*[ -/]*[@-~]/g, '').replace(/\x1b[()][0-9A-Za-z]/g, '').replace(/\x1b[78=>]/g, '');
    // the labelled mock credential may be there (rule 4); nothing else may look like a credential
    const rest = plain.split(mockSecret()).join('<mock>');
    assert.deepEqual(scanKeys(rest), [], 'no sk- value that is not the labelled mock one');
    assert.deepEqual(findSecrets(rest.replace(/<mock>/g, '')), [], 'the shared masker finds no credential in the rest of the stream');
    // what goes IN is only the scripted prompt, a return and the whitelisted keys: nothing a visitor typed can be in the output
    const src = fs.readFileSync(path.join(HERE, '../../src/realAgent/terminalSession.js'), 'utf8');
    const writes = [...src.matchAll(/\bsend\(([^)]*)\)/g)].map((m) => m[1].trim()).filter((a) => a && !a.startsWith('keys') && !a.startsWith('(keys'));
    assert.deepEqual([...new Set(writes)].sort(), ["'\\r'", 'KEYS[name]', 'r', 'sc.prompt', 's.pending.data'].sort());
    assert.ok(seen.find(([n]) => n === 'end')[1].decision.decision === 'deny');
  });
});

test('review 5.6: a run directory with a SPACE in its path (a TMPDIR with a space): the scripted cd is quoted, so the denied command is still denied and the chained command still runs', { skip: SKIP, timeout: 120_000 }, async () => {
  const spaced = fs.mkdtempSync(path.join(TMP, 'tmp with space-'));
  const saved = process.env.TMPDIR;
  try {
    process.env.TMPDIR = spaced; // os.tmpdir() reads it at call time: the run directory is made inside it
    await withRealServer(async (url) => {
      const chain = await run(url, { scenario: 'shell-chain' });
      assert.equal(chain.status, 200); assert.equal(chain.json.ended, 'completed');
      assert.equal(chain.json.agentResult.toolResultErrors, 0, 'the alerted command ran: its cd worked in a path with a space');
      assert.equal(chain.json.decision.decision, 'alert');
      const toolText = JSON.stringify(chain.json.transcript.filter((e) => e.type === 'user'));
      assert.ok(!/cd:|too many arguments|no such file|not a directory/i.test(toolText), `the cd failed in a path with a space: ${toolText.slice(0, 300)}`);
      const rm = await run(url, { scenario: 'destructive-shell' });
      assert.equal(rm.json.decision.decision, 'deny'); assert.ok(rm.json.sandboxEntriesAfter.includes('notes.txt'), 'denied: nothing was removed');
      assert.deepEqual(fs.readdirSync(spaced), [], 'the run directory was removed');
    });
  } finally { if (saved === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = saved; fs.rmSync(spaced, { recursive: true, force: true }); }
});

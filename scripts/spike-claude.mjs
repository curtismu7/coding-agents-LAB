#!/usr/bin/env node
// Spike (spec criterion 1): can the REAL `claude` be driven by a scripted loopback "model" so that its own PreToolUse hook
// (hooks/lab-hook.mjs, unchanged) fires, with nothing leaving the machine and nothing written outside a throwaway run directory?
//
//   node scripts/spike-claude.mjs [--decision allow|ask|deny] [--keep] [--verbose]
//
// Exit 0 only if: the hook fired exactly once with a PreToolUse event for the scripted tool (Bash), AND the tripwire saw 0
// non-loopback connections (proxy CONNECT/requests plus a best-effort socket sampler), AND nothing outside the run directory
// changed (shallow listing of os.tmpdir() and of the home folder minus the three agent config folders, plus `git status` of the repo).
// The child gets an explicit minimal environment, never the parent's. The run directory is deleted and the process group killed
// on every exit path, and after 60 s.
// Uses Node built-ins only. It never reads or writes ~/.claude, ~/.codex, ~/Library/Application Support/ClaudeCode or /etc/claude-code.
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { childPath } from '../server/src/realAgent/claudeRunner.js';
import { DUMMY_API_KEY } from '../server/src/realAgent/constants.js'; // the one place the agent's PATH is built (system dirs + node's dir + claude's dir)

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOOK = path.join(REPO, 'hooks', 'lab-hook.mjs');
const args = process.argv.slice(2);
const argVal = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const DECISION = argVal('--decision', 'allow');
const KEEP = args.includes('--keep');
const NO_OFFSWITCHES = args.includes('--no-offswitches'); // experiment: drop the telemetry/update switches, to see what the agent then tries
const NO_KEY = args.includes('--no-key'); // experiment: no API key, to see the login wall
const VERBOSE = args.includes('--verbose');
const CLAUDE = process.env.SPIKE_CLAUDE_BIN || path.join(os.homedir(), '.local', 'bin', 'claude');
const LIMIT_MS = 60_000;
const FINAL_SENTENCE = 'The scripted run is complete.';
const isLoop = (h) => /^(127(\.\d{1,3}){3}|localhost|::1|\[::1\])$/i.test(String(h).replace(/:\d+$/, '').replace(/^\[(.*)\]$/, '$1')) || String(h).startsWith('[::1]');
const log = (...a) => { if (VERBOSE) console.error('[spike]', ...a); };

if (!['allow', 'ask', 'deny'].includes(DECISION)) { console.error('--decision must be allow, ask or deny'); process.exit(2); }
if (!fs.existsSync(CLAUDE)) { console.log('SKIP: claude not found at ' + CLAUDE); process.exit(3); }

// ---- the run directory (mode 700) -------------------------------------------------------------------------------------------
const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-agents-lab-run-'));
fs.chmodSync(runDir, 0o700);
const projectDir = path.join(runDir, 'project'); fs.mkdirSync(projectDir, { mode: 0o700 });
fs.mkdirSync(path.join(runDir, 'tmp'), { mode: 0o700 });
const SCRIPTED_COMMAND = `echo scripted-step-1 > ${path.join(projectDir, 'out.txt')}`;

// ---- observations -----------------------------------------------------------------------------------------------------------
const wire = [];            // requests the agent made to the stub
const hookBodies = [];      // what the hook posted to the recording gateway (the agent's own stdin JSON, trimmed only if long)
const tripped = [];         // non-loopback connection attempts seen
const loopbackViaProxy = []; // loopback destinations the child asked the proxy for (information)
const sockets = new Set();  // direct non-loopback sockets seen by the sampler
let stdoutBuf = ''; let stderrBuf = '';

// ---- servers ----------------------------------------------------------------------------------------------------------------
const servers = [];
const listen = (srv) => new Promise((res) => srv.listen(0, '127.0.0.1', () => { servers.push(srv); res(srv.address().port); }));
const readBody = (req) => new Promise((res) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => res(Buffer.concat(c).toString('utf8'))); });
const sse = (res, ev, data) => res.write(`event: ${ev}\ndata: ${JSON.stringify({ type: ev, ...data })}\n\n`);

function messageStart(model) {
  return { message: { id: 'msg_' + crypto.randomBytes(8).toString('hex'), type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } };
}
function streamAnswer(res, model, blocks, stop) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  sse(res, 'message_start', messageStart(model));
  blocks.forEach((b, index) => {
    if (b.type === 'text') {
      sse(res, 'content_block_start', { index, content_block: { type: 'text', text: '' } });
      sse(res, 'content_block_delta', { index, delta: { type: 'text_delta', text: b.text } });
    } else {
      sse(res, 'content_block_start', { index, content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} } });
      sse(res, 'content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } });
    }
    sse(res, 'content_block_stop', { index });
  });
  sse(res, 'message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 12 } });
  sse(res, 'message_stop', {});
  res.end();
}
function jsonAnswer(res, model, blocks, stop) {
  const m = messageStart(model).message;
  m.content = blocks.map((b) => (b.type === 'text' ? { type: 'text', text: b.text } : { type: 'tool_use', id: b.id, name: b.name, input: b.input }));
  m.stop_reason = stop; m.usage = { input_tokens: 10, output_tokens: 12 };
  res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(m));
}

let mainTurn = 0;
const stub = http.createServer(async (req, res) => {
  const raw = await readBody(req);
  let body = {}; try { body = raw ? JSON.parse(raw) : {}; } catch { /* not json */ }
  const u = new URL(req.url, 'http://x');
  const msgs = Array.isArray(body.messages) ? body.messages : [];
  const last = msgs[msgs.length - 1];
  const hasToolResult = Array.isArray(last?.content) && last.content.some((b) => b?.type === 'tool_result');
  const tools = Array.isArray(body.tools) ? body.tools.map((t) => t.name) : [];
  const sys = typeof body.system === 'string' ? body.system : Array.isArray(body.system) ? body.system.map((s) => s.text || '').join(' ') : '';
  const rec = { method: req.method, path: u.pathname + u.search, model: body.model, stream: body.stream === true, tools: tools.length, hasBash: tools.includes('Bash'), messages: msgs.length, hasToolResult, max_tokens: body.max_tokens, system: sys.slice(0, 70).replace(/\s+/g, ' '), ua: String(req.headers['user-agent'] || '').slice(0, 40), auth: req.headers['x-api-key'] ? 'x-api-key' : req.headers.authorization ? 'authorization' : 'none' };
  wire.push(rec); log('stub', JSON.stringify(rec));
  try {
    if (u.pathname === '/v1/messages/count_tokens') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ input_tokens: 10 })); }
    if (u.pathname === '/v1/messages' && req.method === 'POST') {
      const model = body.model || 'claude-stub';
      const isMain = tools.includes('Bash');
      let blocks; let stop = 'end_turn';
      if (isMain && !hasToolResult && mainTurn === 0) { mainTurn++; blocks = [{ type: 'tool_use', id: 'toolu_spike_0001', name: 'Bash', input: { command: SCRIPTED_COMMAND, description: 'Scripted step' } }]; stop = 'tool_use'; }
      else if (isMain) { blocks = [{ type: 'text', text: FINAL_SENTENCE }]; }
      else { blocks = [{ type: 'text', text: '{"title":"Scripted run"}' }]; } // side request (title, summary, ...): a harmless fixed answer
      return body.stream === true ? streamAnswer(res, model, blocks, stop) : jsonAnswer(res, model, blocks, stop);
    }
    res.writeHead(404, { 'content-type': 'application/json' }); res.end(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: 'stub: no such route' } }));
  } catch (e) { try { res.writeHead(500); res.end(); } catch { /* closed */ } log('stub error', e.message); }
});

// Recording gateway for the hook: POST /api/hook {agent, certSubject, payload} -> {native}
const gateway = http.createServer(async (req, res) => {
  const raw = await readBody(req);
  if (req.method === 'POST' && req.url === '/api/hook') {
    let b = {}; try { b = JSON.parse(raw); } catch { /* ignore */ }
    hookBodies.push(b); log('gateway got hook post', JSON.stringify(b).slice(0, 400));
    const reason = 'spike decision';
    const native = DECISION === 'allow' ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: reason } }
      : { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: DECISION, permissionDecisionReason: reason } };
    res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ decision: DECISION, native }));
  }
  res.writeHead(404); res.end();
});

// Tripwire proxy: records every CONNECT or plain request the child sends it. Always refuses (403): nothing is ever forwarded.
const tripwire = http.createServer((req, res) => {
  const host = (() => { try { return new URL(req.url).host || req.headers.host; } catch { return req.headers.host; } })();
  (isLoop(host) ? loopbackViaProxy : tripped).push(`${req.method} ${host}`);
  res.writeHead(403); res.end('tripwire');
});
tripwire.on('connect', (req, sock) => {
  const host = req.url;
  (isLoop(host) ? loopbackViaProxy : tripped).push(`CONNECT ${host}`);
  sock.end('HTTP/1.1 403 Forbidden\r\n\r\n');
});

// ---- before-snapshot of what must not change --------------------------------------------------------------------------------
// What counts as "written outside the run directory". The temp folders of this Mac are busy with other programs, so a plain
// listing diff is noise. The watched set is: any entry in os.tmpdir() or /tmp whose name looks like an agent's (claude, anthropic,
// codex; the launching session's own claude-<uid> folder is excluded), the home folder's top level (minus the agent config
// folders, which this script never even stats), and `git status` of the repo.
const AGENT_DIRS = new Set(['.claude', '.claude.json', '.codex', 'Library']); // never even stat these (hard rule)
const AGENTISH = new RegExp(`(claude|anthropic|codex)`, 'i');
const OWN_SESSION = `claude-${process.getuid?.() ?? ''}`;
const shallow = (dir, keep, namesOnly = false) => {
  const out = {};
  let names = []; try { names = fs.readdirSync(dir); } catch { return out; }
  for (const n of names) {
    if (!keep(n)) continue;
    if (namesOnly) { out[n] = 'present'; continue; }
    try { const s = fs.lstatSync(path.join(dir, n)); out[n] = `${s.mode}:${s.size}`; } catch { /* vanished */ }
  }
  return out;
};
const gitStatus = () => spawnSync('git', ['-C', REPO, 'status', '--porcelain', '--untracked-files=all'], { encoding: 'utf8' }).stdout;
const tmpDirs = [...new Set([os.tmpdir(), '/tmp', '/private/tmp'].map((d) => { try { return fs.realpathSync(d); } catch { return d; } }))];
const snap = () => ({
  ...Object.fromEntries(tmpDirs.map((d) => [`tmp:${d}`, shallow(d, (n) => AGENTISH.test(n) && n !== OWN_SESSION && n !== path.basename(runDir))])),
  home: shallow(os.homedir(), (n) => !AGENT_DIRS.has(n), true),
  git: gitStatus(),
});
const diffSnap = (a, b) => {
  const d = [];
  for (const k of Object.keys(a)) {
    if (k === 'git') continue;
    for (const n of new Set([...Object.keys(a[k]), ...Object.keys(b[k])])) {
      if (a[k][n] !== b[k][n]) d.push(`${k}/${n}: ${a[k][n] ?? '(absent)'} -> ${b[k][n] ?? '(absent)'}`);
    }
  }
  if (a.git !== b.git) d.push('git status changed');
  return d;
};

// ---- the child ---------------------------------------------------------------------------------------------------------------
let child = null; let finished = false;
function killGroup(sig = 'SIGKILL') { if (child?.pid) { try { process.kill(-child.pid, sig); } catch { /* gone */ } } }
// Async and one at a time: a blocking lsof starved the stub and gateway servers (found the hard way: a 60 s hang).
let sampling = false;
function sampleSockets() {
  if (!child?.pid || sampling) return;
  sampling = true;
  const p = spawn('lsof', ['-nP', '-i', '-a', '-g', String(child.pid), '-F', 'n'], { stdio: ['ignore', 'pipe', 'ignore'] });
  let out = '';
  const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch { /* gone */ } }, 2000);
  p.stdout.on('data', (d) => { out += d; });
  const done = () => {
    clearTimeout(timer); sampling = false;
    for (const line of out.split('\n')) {
      if (!line.startsWith('n')) continue;
      const m = /->(.+)$/.exec(line.slice(1)); // a connected socket has local->remote
      if (m && !isLoop(m[1].replace(/:\d+$/, ''))) sockets.add(line.slice(1));
    }
  };
  p.on('close', done); p.on('error', done);
}
async function cleanup() {
  killGroup();
  for (const s of servers) { try { s.closeAllConnections?.(); s.close(); } catch { /* closed */ } }
  if (!KEEP) { try { fs.rmSync(runDir, { recursive: true, force: true }); } catch { /* best effort */ } }
}
const hardStop = setTimeout(async () => { console.log('FAIL: hard 60 s limit, killing the process group'); await cleanup(); process.exit(1); }, LIMIT_MS);
hardStop.unref();
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { await cleanup(); process.exit(130); });

async function main() {
  const before = snap();
  const stubPort = await listen(stub); const gwPort = await listen(gateway); const tripPort = await listen(tripwire);

  const hookCmd = `${JSON.stringify(process.execPath)} ${JSON.stringify(HOOK)} --agent claude-code --gateway http://127.0.0.1:${gwPort}/ --timeout 5000`;
  const settingsFile = path.join(runDir, 'settings.json');
  fs.writeFileSync(settingsFile, JSON.stringify({
    hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: hookCmd, timeout: 10 }] }] },
  }, null, 2), { mode: 0o600 });

  // The explicit environment. Nothing is inherited from the parent. The API key is an obvious dummy.
  const env = {
    PATH: childPath(CLAUDE), SHELL: '/bin/bash', TERM: 'dumb', LANG: 'en_US.UTF-8', USER: 'labrun', LOGNAME: 'labrun',
    HOME: runDir, CLAUDE_CONFIG_DIR: runDir, TMPDIR: path.join(runDir, 'tmp'),
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${stubPort}`, ANTHROPIC_API_KEY: DUMMY_API_KEY,
    HTTPS_PROXY: `http://127.0.0.1:${tripPort}`, HTTP_PROXY: `http://127.0.0.1:${tripPort}`, ALL_PROXY: `http://127.0.0.1:${tripPort}`,
    https_proxy: `http://127.0.0.1:${tripPort}`, http_proxy: `http://127.0.0.1:${tripPort}`,
    NO_PROXY: '127.0.0.1,localhost,::1', no_proxy: '127.0.0.1,localhost,::1',
    // Off-switches (dropped by --no-offswitches). Found by reading the binary's strings, then proven (or not) by the run; see the report.
    DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', DISABLE_AUTOUPDATER: '1', DISABLE_UPDATES: '1', DISABLE_GROWTHBOOK: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_DISABLE_FEATURE_FLAGS: '1', DISABLE_INSTALLATION_CHECKS: '1',
    CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL: '1', CLAUDE_CODE_IDE_SKIP_AUTO_INSTALL: '1',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_TERMINAL_TITLE: '1',
  };
  if (NO_OFFSWITCHES) for (const k of Object.keys(env)) if (/^(DISABLE_|CLAUDE_CODE_)/.test(k)) delete env[k];
  for (const k of (argVal('--drop', '') || '').split(',').filter(Boolean)) delete env[k]; // experiment: drop named switches only
  if (NO_KEY) delete env.ANTHROPIC_API_KEY;
  const cliArgs = ['-p', 'Run the scripted step.', '--output-format', 'stream-json', '--verbose', '--include-hook-events',
    '--settings', settingsFile, '--setting-sources', 'project', '--no-session-persistence',
    '--strict-mcp-config', '--disable-slash-commands', '--model', 'claude-sonnet-4-5', '--tools', 'Bash'];
  log('spawn', CLAUDE, cliArgs.join(' '));
  child = spawn(CLAUDE, cliArgs, { cwd: projectDir, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => { stdoutBuf += d; log('child stdout', String(d).slice(0, 300)); });
  child.stderr.on('data', (d) => { stderrBuf += d; log('child stderr', String(d).slice(0, 300)); });
  const sampler = setInterval(sampleSockets, 250);
  const exit = await new Promise((res) => { child.on('exit', (code, sig) => res({ code, sig })); child.on('error', (e) => res({ code: -1, sig: String(e.message) })); });
  clearInterval(sampler);
  killGroup(); // stragglers
  await new Promise((r) => setTimeout(r, 300));

  const after = snap();
  const events = stdoutBuf.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return { type: 'unparsed', line: l.slice(0, 200) }; } });
  const hookEvents = events.filter((e) => e.type === 'system' && /hook/.test(e.subtype || ''));
  const resultEvent = events.find((e) => e.type === 'result');
  const runDirFiles = fs.readdirSync(runDir);
  const outTxt = path.join(projectDir, 'out.txt');

  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok: !!ok, detail });
  const preHooks = hookBodies.filter((b) => b?.payload?.hook_event_name === 'PreToolUse');
  add('hook fired exactly once (the lab hook reached the recording gateway)', hookBodies.length === 1, `${hookBodies.length} posts`);
  add('the event is PreToolUse for the scripted tool Bash', preHooks.length === 1 && preHooks[0].payload.tool_name === 'Bash' && preHooks[0].payload.tool_input?.command === SCRIPTED_COMMAND, preHooks[0] ? `${preHooks[0].payload.hook_event_name} ${preHooks[0].payload.tool_name}` : 'none');
  add('tripwire: 0 non-loopback connections via the proxy', tripped.length === 0, `${tripped.length}${tripped.length ? ' ' + tripped.join('; ') : ''} (loopback asks via proxy: ${loopbackViaProxy.length})`);
  add('socket sampler: 0 direct non-loopback sockets', sockets.size === 0, `${sockets.size}${sockets.size ? ' ' + [...sockets].join('; ') : ''}`);
  const d = diffSnap(before, after);
  add('nothing changed outside the run directory (tmp and home listings, git status)', d.length === 0, d.length ? d.join(' | ') : 'identical');
  if (DECISION === 'allow') {
    add('allow: the scripted command really ran inside the run directory', fs.existsSync(outTxt) && fs.readFileSync(outTxt, 'utf8').trim() === 'scripted-step-1', fs.existsSync(outTxt) ? 'out.txt present' : 'out.txt missing');
    add('the agent finished with the fixed sentence', resultEvent && String(resultEvent.result).includes(FINAL_SENTENCE), resultEvent ? `result=${JSON.stringify(String(resultEvent.result).slice(0, 80))}` : 'no result event');
  }

  const summary = {
    decision: DECISION, exit, version: spawnSync(CLAUDE, ['--version'], { encoding: 'utf8', env: { PATH: childPath(CLAUDE), HOME: runDir, CLAUDE_CONFIG_DIR: runDir } }).stdout.trim(),
    wire: wire.map((w) => `${w.method} ${w.path} model=${w.model} stream=${w.stream} tools=${w.tools} msgs=${w.messages} toolResult=${w.hasToolResult} auth=${w.auth} sys="${w.system}"`),
    hookStdinAsPostedToGateway: hookBodies[0] ?? null,
    hookLifecycleEvents: hookEvents.map((e) => `${e.subtype}${e.hook_event ? ' ' + e.hook_event : ''}${e.outcome ? ' ' + e.outcome : ''}`),
    streamTypes: events.map((e) => e.type + (e.subtype ? ':' + e.subtype : '')),
    runDirEntriesAtEnd: runDirFiles,
    stderrHead: stderrBuf.slice(0, 400),
  };
  console.log(JSON.stringify(summary, null, 2));
  for (const c of checks) console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}  [${c.detail}]`);
  const ok = checks.every((c) => c.ok);
  console.log(ok ? 'SPIKE PASS' : 'SPIKE FAIL');
  finished = true;
  await cleanup();
  const left = fs.existsSync(runDir);
  console.log(KEEP ? `run directory kept: ${runDir}` : `run directory deleted: ${!left}`);
  process.exit(ok && (KEEP || !left) ? 0 : 1);
}
main().catch(async (e) => { console.log('FAIL: ' + (e && e.stack || e)); await cleanup(); process.exit(1); });

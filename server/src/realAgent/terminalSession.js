// The REAL interactive `claude` under a pty, for the page's terminal view. Same stand-in model, decision gateway, tripwire, environment allowlist and
// run directory as the headless runner (claudeRunner.js), plus: a Python 3 standard-library pty bridge (pty-bridge.py, no native module), a virtual screen
// to read the agent's TUI (screen.js), and a per-run config that skips the startup prompts (onboarding, folder trust, the custom-key approval).
// The page gets the terminal's bytes over Server-Sent Events and answers the agent's own permission dialog with POSTed keys: only the keys in KEYS exist,
// so there is still no free-typed text, command or prompt (the scripted prompt is typed by the lab itself).
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isCovered } from '../codingConfig.js';
import { maskDeep } from '../mask.js';
import { safely } from '../runObs.js';
import { mockCertSubject } from '../evaluation.js';
import { NO_VERSION_HINT, TESTED_RANGE, buildChildEnv, claudeVersion, hookCommand, resolveClaude, INSTALL_HINT, AGENT_ID } from './claudeRunner.js';
import { createDecisionGateway } from './decide.js';
import { AGENT_HOOK_TIMEOUT_S, DUMMY_API_KEY } from './constants.js';
import { createRunDir } from './runDir.js';
import { DECIDING_EVENT, buildScenario } from './scenarios.js';
import { Screen } from './screen.js';
import { scrubDeep } from './scrub.js';
import { listenAll } from './wait.js';
import { OFFLINE_LABEL, PENDING_LABEL, UNDECIDED_LABEL, realNotConfiguredReason, realStateOf, runLabel } from '../aiguard.js';
import { FINAL_SENTENCE, createStubModel } from './stubModel.js';
import { createTripwire } from './tripwire.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOOK = path.resolve(HERE, '../../../hooks/lab-hook.mjs');
const MCP_SCRIPT = path.join(HERE, 'mcp-scripted.mjs');
export const BRIDGE = path.join(HERE, 'pty-bridge.py');
export const ROWS = 30; export const COLS = 100; // defaults; the page asks for the size of its own terminal box, within the limits below
export const SIZE_LIMITS = Object.freeze({ cols: [60, 160], rows: [20, 50] });
export const SESSION_LIMIT_MS = 120_000; // a person answers the dialog, so longer than the headless 60 s
export const KEEP_ENDED_MS = 10 * 60 * 1000;
export const MAX_ENDED_PER_WORKSPACE = 3;
// Keeps the newest `max` ended sessions of one workspace in the map and drops the older ones. Running sessions are never touched.
export function retainEnded(sessions, ws, max = MAX_ENDED_PER_WORKSPACE) {
  const ended = [...sessions.values()].filter((x) => x.ws === ws && x.state === 'ended').sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
  for (const old of ended.slice(max)) sessions.delete(old.id);
}
export const BUFFER_CAP = 600_000; // bytes of terminal output kept for a page that joins late
const QUIET_MS = 2200;
export const NO_DECISION_MS = 15_000;
const EVENT_ORDER = { UserPromptSubmit: 0, PreToolUse: 1, PostToolUse: 2 };
// True when a hook event BEFORE the scenario's deciding event was refused (a deny, or the lab's own refusal when nobody checked): the agent never got as far as the deciding event.
export function refusedEarlier(decisions, scenario) {
  const deciding = EVENT_ORDER[DECIDING_EVENT[scenario]];
  return decisions.some((d) => EVENT_ORDER[d.hookEvent] < deciding && (d.response?.noVerdict === 'refused' || d.response?.outcome?.refused === true || d.response?.decision === 'deny'));
}
export const READY_CEILING_MS = 60_000; // an agent whose input prompt has not appeared by now (a machine under heavy load, or a changed start-up) ends the run as agent_not_ready
// The ONLY keys a page can send. Nothing else reaches the agent's terminal.
export const KEYS = Object.freeze({ '1': '1', '2': '2', '3': '3', yes: '1', no: '\x1b', esc: '\x1b', enter: '\r', up: '\x1b[A', down: '\x1b[B', 'ctrl-c': '\x03' });
const DIALOG_KEYS = new Set(['1', '2', '3', 'yes', 'no', 'esc', 'enter', 'up', 'down']);
// Only an answer that dismisses the dialog may be sent again when the agent left the dialog on screen; a movement key (up, down) must never be replayed.
export const RETRYABLE = new Set(['1', '2', '3', 'yes', 'no', 'esc', 'enter']);
export const SESSION_ID = /^rt-[0-9a-f]{16}$/;
const DIALOG = /Do you want to (?:proceed|run|make|allow)|❯ ?1\. Yes/i;
// Which dialog is on screen: a hash of the lines around its question (the title, the command and the options), not of the whole screen (a spinner changes that).
export function dialogSignature(text) {
  const lines = String(text).split('\n');
  const i = lines.findIndex((l) => DIALOG.test(l));
  if (i < 0) return null;
  let end = lines.findIndex((l, k) => k > i && /^\s*Esc to cancel/i.test(l)); // the dialog's own footer ends it; without one, a few lines after the question
  end = end < 0 ? i + 6 : end;
  return crypto.createHash('sha1').update(lines.slice(Math.max(0, i - 6), end + 1).map((l) => l.trimEnd()).filter(Boolean).join('\n')).digest('hex').slice(0, 16);
}
// A pending answer (1, yes, esc, ...) is sent again only while the SAME dialog it answered is provably still showing: the same signature, and no new hook event since (a second
// dialog is always a new hook ask). A different dialog, even one drawn right after, is never answered by a replay: one click answers one dialog.
export function mayResend(pending, current, now = Date.now()) {
  return Boolean(pending && current.asking && current.sig && pending.sig === current.sig && pending.decisions === current.decisions && pending.tries < 3 && now - pending.at > 1500);
}
const READY = /\? for shortcuts|shift\+tab to cycle|mode on\b/; // the footer of the input line; its wording follows the permission mode (and the dialog or a refusal can change it)

// Keep the last BUFFER_CAP bytes of the agent's output for a page that joins late. Whole chunks are dropped from the front, and once any was, `trimmed` is set: the kept
// bytes may then start inside an escape sequence or a multi-byte character, so a late joiner is NOT replayed from them (see replayBytes).
export function pushChunk(s, d, cap = BUFFER_CAP) {
  s.chunks.push(d); s.bytes += d.length;
  while (s.bytes > cap && s.chunks.length > 1) { s.bytes -= s.chunks.shift().length; s.trimmed = true; }
}
// What a page that joins late is sent first. Untrimmed: the exact bytes so far (colours and all). Trimmed: a clean first frame, a terminal reset followed by the server's
// own picture of the screen (plain text, no colours), then the page continues with the live bytes. Never a replay that starts mid-sequence.
export function replayBytes(s) {
  if (!s.trimmed) return Buffer.concat(s.chunks);
  const lines = s.screen.text().split('\n');
  return Buffer.from(`\x1bc${lines.join('\r\n')}`, 'utf8');
}

// The python bridge needs python3 on the host (the Docker image has none, on purpose: real agents are host-run only).
export function resolvePython(env = process.env) {
  for (const d of String(env.PATH || '').split(path.delimiter).concat(['/usr/bin'])) { const c = path.join(d, 'python3'); try { fs.accessSync(c, fs.constants.X_OK); return c; } catch { /* next */ } }
  return null;
}
// A python3 on the PATH is not enough: confirm it can import the modules the bridge uses (a stub, a broken install or a python without them would otherwise be offered and then fail
// at the first run). The answer is cached: for the life of the process when it works, for a few seconds when it does not.
const pyProbe = new Map(); // path -> { promise, ok, failedAt }
export const PY_FAIL_TTL_MS = 5000;
export function pythonUsable(py, { timeoutMs = 5000 } = {}) {
  if (!py) return Promise.resolve(false);
  const hit = pyProbe.get(py);
  if (hit) { if (hit.promise) return hit.promise; if (hit.ok) return Promise.resolve(true); if (Date.now() - hit.failedAt < PY_FAIL_TTL_MS) return Promise.resolve(false); }
  const entry = { promise: null, ok: false, failedAt: 0 };
  entry.promise = new Promise((resolve) => {
    let done = false; let child = null;
    const finish = (ok) => { if (done) return; done = true; clearTimeout(timer); entry.ok = ok; if (!ok) entry.failedAt = Date.now(); entry.promise = null; resolve(ok); };
    const timer = setTimeout(() => { try { child?.kill('SIGKILL'); } catch { /* gone */ } finish(false); }, timeoutMs);
    try { child = spawn(py, ['-c', 'import pty, fcntl, termios, select, signal'], { stdio: 'ignore', env: { PATH: '/usr/bin:/bin' } }); } catch { finish(false); return; }
    child.on('error', () => finish(false)); child.on('close', (code) => finish(code === 0));
  });
  pyProbe.set(py, entry);
  return entry.promise;
}
export const inDocker = (env = process.env) => env.SHELF_IN_DOCKER === '1' || env.SHELF_IN_DOCKER === 'true' || fs.existsSync('/.dockerenv');

export function createTerminalManager({ runner, limitMs = SESSION_LIMIT_MS, keepMs = KEEP_ENDED_MS, readyCeilingMs = READY_CEILING_MS, gatewayTimeoutMs }) {
  const { env, workspaces, runLog, aiGuard, fetchFn, gate } = runner;
  const sessions = new Map();

  async function availability() {
    const base = await runner.status();
    const host = { docker: inDocker(env) };
    if (!base.available) return { ...base, ...host, terminal: false };
    const py = resolvePython(env); const usable = await pythonUsable(py);
    return { ...base, ...host, terminal: usable, ...(usable ? {} : { reason: 'no_python3', hint: 'The real terminal needs python3 on the host (its standard library pty). Install python3, then restart the lab.' }) };
  }

  const view = (s) => ({ id: s.id, scenario: s.scenario, mode: s.mode, realState: s.realState, label: s.label, state: s.state, source: s.source, version: s.version, rows: s.rows, cols: s.cols, startedAt: s.startedAt });

  const starts = new Set(); // terminal starts still in their awaits: a shutdown waits for them (and they refuse to spawn once it has begun)
  const start = (args) => { const p = startInner(args); starts.add(p); p.then(() => starts.delete(p), () => starts.delete(p)); return p; };

  // Who answers the hook is read from the settings here, once, before anything starts (the same rule as the headless runner).
  async function startInner({ scenario, vertical, cast, ws, config, cols = COLS, rows = ROWS }) {
    const epoch0 = runner.epoch();
    const mode = 'real';
    const cfg = aiGuard?.();
    const realState = realStateOf(cfg);
    if (realState === 'blocked') return { refused: { status: 409, error: 'real_not_available', detail: realNotConfiguredReason(cfg) } };
    const offline = realState === 'offline';
    const bin = resolveClaude(env); const python = resolvePython(env);
    if (!bin) return { refused: { status: 409, error: 'agent_not_installed', hint: INSTALL_HINT } };
    if (runner.startBlocked(epoch0)) return { refused: { status: 409, error: runner.startBlocked(epoch0) } };
    if (!python || !(await pythonUsable(python))) return { refused: { status: 409, error: 'no_python3', hint: 'The real terminal needs a working python3 on the host.' } };
    const refusal = gate.enter(ws);
    if (refusal) return { refused: { status: 409, error: refusal } };
    let rd = null; let obs = null; let tripwire = null; // made inside the try below: if any of them throws, the slot taken by gate.enter is still given back
    const servers = [];
    let bridge = null; let finished = false;
    let bridgeGone = false;
    // The bridge puts the agent in its own session, so a kill of the bridge's group does not reach it: the bridge kills it on SIGTERM. Wait for the bridge to be gone
    // (then the agent is) before the folder is removed, or the agent writes into it again while it dies.
    const cleanup = async () => {
      if (finished) return; finished = true;
      clearInterval(tick); clearTimeout(hard); tripwire?.stop();
      if (bridge?.pid && !bridgeGone) {
        try { bridge.kill('SIGTERM'); } catch { /* gone */ }
        for (let i = 0; i < 30 && !bridgeGone; i += 1) await new Promise((r) => setTimeout(r, 50));
      }
      if (bridge?.pid) { try { process.kill(-bridge.pid, 'SIGKILL'); } catch { /* gone */ } }
      for (const sv of servers) { try { sv.closeAllConnections?.(); sv.close(); } catch { /* closed */ } }
      try { rd?.remove(); } finally { gate.leave(ws); }
    };
    let tick = null; let hard = null; let finishFn = null;
    try {
      rd = createRunDir();
      obs = safely('open', () => runLog.open({ ws, mode, offline })) ?? { event() {}, reply() {}, noReply() {}, setLabel() {}, abandon() {}, close: () => ({ runId: null, began: true, mode }) };
      tripwire = createTripwire();
      const version = await claudeVersion(bin);
      if (!version) { obs.abandon('no_version'); await cleanup(); return { refused: { status: 409, error: 'no_version', hint: NO_VERSION_HINT } }; }
      if (!TESTED_RANGE.test(version)) { obs.abandon('agent_incompatible'); await cleanup(); return { refused: { status: 409, error: 'agent_incompatible', version: version ?? null, testedRange: '2.1.x' } }; }
      const sc = buildScenario(scenario, { runDir: rd.dir, cast });
      for (const [rel, text] of Object.entries(sc.files)) rd.put(rel, text);
      const covered = isCovered(config, AGENT_ID);
      const stub = createStubModel({ toolUse: sc.toolUse });
      const s = {
        id: `rt-${crypto.randomBytes(8).toString('hex')}`, runDir: rd.dir, ws, scenario, mode, realState, label: offline ? OFFLINE_LABEL : PENDING_LABEL, version, state: 'starting', source: offline ? 'lab rules' : 'AI Gateway', startedAt: Date.now(),
        cols, rows, chunks: [], bytes: 0, subs: new Set(), decisions: [], result: null, screen: new Screen(rows, cols), asking: false, stopRequested: false,
      };
      const emit = (event, data) => { const line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`; for (const r of s.subs) { try { r.write(line); } catch { /* closed */ } } };
      s.emit = emit;
      const decision = createDecisionGateway({
        offline, cast, ws, workspaces, run: obs, failClosed: !!config.FailClosed, cfg, fetchFn, ...(gatewayTimeoutMs ? { gatewayTimeoutMs } : {}),
        onEvent: (ev) => { s.decisions.push(ev); emit('hook', scrubDeep(maskDeep({ hookEvent: ev.hookEvent, tool: ev.tool, request: ev.request, response: ev.response }), rd.dir)); },
      });
      const [stubPort, gwPort, tripPort] = await listenAll(servers, [stub.server, decision.server, tripwire.server]); // all registered first: a failed listen leaks none of them

      const hookCmd = hookCommand({ gateway: `http://127.0.0.1:${gwPort}/`, failClosed: !!config.FailClosed, hook: HOOK });
      const hook = { type: 'command', command: hookCmd, timeout: AGENT_HOOK_TIMEOUT_S };
      rd.put('settings.json', JSON.stringify({
        ...(covered ? { hooks: { UserPromptSubmit: [{ hooks: [hook] }], PreToolUse: [{ matcher: '*', hooks: [hook] }], PostToolUse: [{ matcher: 'mcp__.*', hooks: [hook] }] } } : {}),
        permissions: { allow: sc.allow },
      }, null, 2));
      // The per-run global config: each entry skips one startup prompt (found one by one in scripts/spike-claude-tty.mjs). Nothing here is a credential.
      rd.put('.claude.json', JSON.stringify({
        hasCompletedOnboarding: true, theme: 'dark', lastOnboardingVersion: version,
        projects: { [rd.project]: { allowedTools: [], hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } },
        customApiKeyResponses: { approved: [DUMMY_API_KEY.slice(-20)], rejected: [] },
      }));
      const args = ['--settings', rd.inside('settings.json'), '--setting-sources', 'project', '--strict-mcp-config', '--disable-slash-commands', '--model', 'claude-sonnet-4-5', '--tools', 'Bash,Read'];
      if (sc.mcp) { rd.put('mcp.json', JSON.stringify({ mcpServers: { [sc.mcp.server]: { command: process.execPath, args: [MCP_SCRIPT, '--tool', sc.mcp.tool, '--text', sc.mcp.text] } } })); args.push('--mcp-config', rd.inside('mcp.json')); }
      const childEnv = { ...buildChildEnv({ runDir: rd.dir, stubPort, tripPort, workspace: ws, vertical, certSubject: mockCertSubject(cast), term: 'xterm-256color', bin }) };
      // The last look before anything starts, with nothing awaited between this check and the spawn (a shutdown or a switch to Mock during the awaits above ends the start here).
      const blocked = runner.startBlocked(epoch0);
      if (blocked) { obs.abandon(blocked); await cleanup(); return { refused: { status: 409, error: blocked } }; }
      bridge = spawn(python, [BRIDGE, String(rows), String(cols), bin, ...args], { cwd: rd.project, env: childEnv, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
      bridge.on('error', () => { bridgeGone = true; finishFn?.('agent_exited').catch(() => {}); }); // a failed or lost bridge ends the run; it is never left running with no one to answer
      if (!bridge.pid) { const err = new Error('the terminal bridge did not start'); err.code = 'BRIDGE_FAILED'; throw err; }
      tripwire.watch(bridge.pid); // the sampler walks this pid's process tree: the agent lives in its own session under the bridge
      sessions.set(s.id, s);
      const send = (keys) => { try { bridge.stdin.write(keys); } catch { /* closed */ } };
      const decoder = new TextDecoder('utf-8');
      let lastChange = Date.now(); let lastText = ''; let typed = false; let exited = false; let dialogSince = 0;
      bridge.stdin.on('error', () => {});
      bridge.stderr.on('data', () => {});
      bridge.stdout.on('data', (d) => {
        pushChunk(s, d);
        emit('output', { b64: d.toString('base64') });
        s.screen.feed(decoder.decode(d, { stream: true }));
        for (const r of s.screen.replies.splice(0)) send(r);
      });
      const finish = (ended) => (s.donePromise ??= doFinish(ended));
      finishFn = finish;
      const doFinish = async (ended) => {
        let result;
        try {
          const events = s.decisions.map((d) => ({ hookEvent: d.hookEvent, tool: d.tool, request: d.request, response: d.response }));
          const key = events.find((e) => e.hookEvent === DECIDING_EVENT[scenario]) ?? null; const row = key?.response;
          const screenText = s.screen.all();
          s.asking = false;
          const label = runLabel(offline, row, events);
          s.label = label;
          obs.setLabel?.(label);
          result = scrubDeep(maskDeep({
            agent: AGENT_ID, agentName: 'Claude Code', real: true, version, mode, realState, label, scenario, vertical, ended, covered, source: s.source, via: 'terminal',
            decision: row ? { hookEvent: key.hookEvent, tool: key.tool, decision: row.decision, reasonCode: row.reasonCode, reason: row.reason, findings: row.findings ?? [], decidedBy: row.decidedBy, outcome: row.outcome, native: row.native, source: row.source ?? 'lab rules' } : null,
            hookEvents: events, screenText: screenText.split('\n').slice(-60).join('\n'),
            agentSaid: { finalSentence: screenText.includes(FINAL_SENTENCE), blockedByHook: /operation blocked by hook/i.test(screenText), interrupted: /Interrupted/.test(screenText) },
            tripwire: { ...tripwire.summary(), gatewayCallsFromServer: decision.stats.gatewayCalls }, stubRequests: stub.requests.length,
            durationMs: Date.now() - s.startedAt, obs: safely('close', () => obs.close()) ?? null,
          }), rd.dir);
        } catch {
          // Building the answer failed: the run still ends, with a fixed answer, and the agent, the folder and the run slot are still cleaned up below.
          result = { agent: AGENT_ID, real: true, mode, realState, label: offline ? OFFLINE_LABEL : UNDECIDED_LABEL, scenario, ended: 'internal_error', error: 'internal', hookEvents: [], decision: null, tripwire: { nonLoopback: 0, sampler: 'unavailable' }, stubRequests: 0 };
        } finally {
          try { await cleanup(); } catch { /* cleanup frees the slot in its own finally */ }
        }
        s.result = result; s.state = 'ended'; s.endedAt = Date.now();
        emit('state', { state: 'ended', asking: false });
        emit('end', s.result);
        for (const r of s.subs) { try { r.end(); } catch { /* closed */ } }
        s.subs.clear();
        // The answer is stored, so the raw output is not: a page that joins later is sent a clean frame of the final screen (replayBytes), and only the newest few ended sessions
        // of a workspace are kept, so a long-running lab does not hold every run's output.
        s.chunks = []; s.bytes = 0; s.trimmed = true;
        retainEnded(sessions, ws, MAX_ENDED_PER_WORKSPACE);
        setTimeout(() => sessions.delete(s.id), keepMs).unref?.();
      };
      // 'close', not 'exit': 'exit' can come before the last of the agent's output has been read, and the final screen and what the agent said would be cut short.
      bridge.on('close', () => { exited = true; bridgeGone = true; finish(s.stopRequested ? 'stopped' : 'agent_exited').catch(() => {}); });
      hard = setTimeout(() => finish('timeout').catch(() => {}), limitMs);
      s.send = send;
      s.stop = () => { s.stopRequested = true; return finish('stopped'); };
      s.killNow = () => { try { bridge.kill('SIGTERM'); } catch { /* gone */ } try { rd.remove(); } catch { /* best effort */ } }; // the synchronous last resort at process exit
      s.finish = finish;

      // The conductor: types the scripted prompt when the input is ready, tracks the agent's own dialog, ends the run when the agent has gone quiet.
      tick = setInterval(() => {
        if (s.state === 'ended' || exited) return;
        const text = s.screen.text();
        if (text !== lastText) { lastText = text; lastChange = Date.now(); }
        // The dialog counts as asking once it has stayed on screen a moment: the agent's input handler is not listening in its first instant, so an answer sent at once is lost.
        const seen = DIALOG.test(text);
        if (!seen) dialogSince = 0; else if (!dialogSince) dialogSince = Date.now();
        const dialog = seen && Date.now() - dialogSince > 400;
        if (dialog !== s.asking) { s.asking = dialog; s.state = dialog ? 'asking' : (typed ? 'running' : 'starting'); // readiness is the `typed` flag, never the state: a start-up dialog must not hide the prompt from the conductor
          if (!dialog) s.pending = null; emit('state', { state: s.state, asking: dialog }); }
        // A key that was sent but left the dialog on screen was not taken: send it again (at most twice), so an answer is never silently lost.
        const sig = dialogSignature(text); s.dialogSig = sig;
        if (s.pending && (!s.asking || s.pending.sig !== sig || s.pending.decisions !== s.decisions.length)) s.pending = null; // that dialog is gone or replaced: its answer is spent
        if (mayResend(s.pending, { asking: s.asking, sig, decisions: s.decisions.length })) { s.pending.tries += 1; s.pending.at = Date.now(); send(s.pending.data); }
        if (!typed && !READY.test(text) && Date.now() - s.startedAt > readyCeilingMs) { finish('agent_not_ready').catch(() => {}); return; }
        if (!typed && !s.asking && READY.test(text)) {
          typed = true; s.state = 'running'; emit('state', { state: 'running', asking: false });
          setTimeout(() => send(sc.prompt), 500); setTimeout(() => send('\r'), 900); lastChange = Date.now() + 1500;
        }
        if (typed && !s.asking && READY.test(text) && Date.now() - lastChange > QUIET_MS) {
          const saw = covered ? s.decisions.some((d) => d.hookEvent === DECIDING_EVENT[scenario]) : s.screen.all().includes(FINAL_SENTENCE);
          if (saw) { finish('completed').catch(() => {}); return; }
          // The agent is idle at its prompt and the deciding event never came. If an EARLIER hook event was refused, that is why: the run ended honestly, not by timing out and not by blaming the agent.
          if (covered && refusedEarlier(s.decisions, scenario)) { finish('refused_before_deciding_event').catch(() => {}); return; }
          if (Date.now() - lastChange > NO_DECISION_MS) finish('no_decision').catch(() => {}); // idle for a long time, nothing refused, no decision: say so
        }
      }, 150);
      tick.unref?.();
      return { session: s };
    } catch (e) {
      safely('abandon', () => obs?.abandon());
      await cleanup();
      if (e?.code === 'BRIDGE_FAILED') return { refused: { status: 500, error: 'terminal_start_failed' } };
      throw e;
    }
  }

  const get = (id, ws) => { const s = sessions.get(id); return s && s.ws === ws ? s : null; };

  // Subscribe a response to a session's stream: everything so far (buffered output, hook events, state), then live events until it ends.
  function attach(s, res) {
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive', 'x-content-type-options': 'nosniff' });
    const w = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    w('hello', view(s));
    const replay = replayBytes(s);
    if (replay.length) w('output', { b64: replay.toString('base64') });
    for (const d of s.decisions) w('hook', scrubDeep(maskDeep({ hookEvent: d.hookEvent, tool: d.tool, request: d.request, response: d.response }), s.runDir));
    w('state', { state: s.state, asking: s.asking });
    if (s.state === 'ended') { w('end', s.result); res.end(); return; }
    s.subs.add(res);
    const beat = setInterval(() => { try { res.write(': keep-alive\n\n'); } catch { /* closed */ } }, 15_000);
    res.on('close', () => { clearInterval(beat); s.subs.delete(res); });
  }

  function sendKey(s, name) {
    if (s.state === 'ended') return { status: 409, error: 'session_ended' };
    if (!Object.hasOwn(KEYS, name)) return { status: 400, error: 'unknown_key' };
    if (name !== 'ctrl-c' && !(DIALOG_KEYS.has(name) && s.asking)) return { status: 409, error: 'no_dialog' }; // keys only answer the agent's own dialog
    s.send(KEYS[name]);
    s.pending = RETRYABLE.has(name) && s.dialogSig ? { data: KEYS[name], at: Date.now(), tries: 1, sig: s.dialogSig, decisions: s.decisions?.length ?? 0 } : null;
    return { status: 200 };
  }

  // Stops every session and resolves when each one's agent is gone and its folder is removed (a signal handler awaits this before it exits).
  const shutdown = () => Promise.allSettled([...[...sessions.values()].map((s) => Promise.resolve().then(() => s.stop?.())), ...starts]);
  // At process exit nothing can be awaited: kill the bridges (a bridge whose parent is gone also kills its agent) and remove the folders at once.
  const shutdownSync = () => { for (const s of sessions.values()) { if (s.state !== 'ended') s.killNow?.(); } };
  runner.onShutdown(shutdown); runner.onShutdownSync?.(shutdownSync);
  return { availability, start, get, attach, sendKey, shutdown, shutdownSync, sessions, view };
}

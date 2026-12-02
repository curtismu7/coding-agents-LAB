// Runs the REAL `claude` program (headless, `-p`) against the scripted stand-in model, with the lab's hook installed through a per-run settings file.
// Everything the child can see is built here: an explicit minimal environment (never the server's), a throwaway run directory as HOME and as the
// config folder, a loopback tripwire proxy, a loopback stub model, a loopback decision gateway. One run at a time per workspace, two at once overall,
// a hard 60 s limit that kills the whole process group, and the run directory is removed on every path.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { respond, unreachableOutcome } from '../agents.js';
import { isCovered } from '../codingConfig.js';
import { identityFrom, mockCertSubject, summarize } from '../evaluation.js';
import { createDecisionGateway } from './decide.js';
import { AGENT_HOOK_TIMEOUT_S, DUMMY_API_KEY, HOOK_TIMEOUT_MS } from './constants.js';
import { scrubDeep } from './scrub.js';
import { shQuote } from './shell.js';
import { listenAll } from './wait.js';
import { createRunDir } from './runDir.js';
import { DECIDING_EVENT, buildScenario } from './scenarios.js';
import { FINAL_SENTENCE, createStubModel } from './stubModel.js';
import { createTripwire } from './tripwire.js';
import { DEAD_GATEWAY } from '../live.js';
import { decisionLabel, realNotConfiguredReason, realStateOf, runLabel } from '../aiguard.js';
import { failurePolicyEvent, safely } from '../runObs.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOOK = path.resolve(HERE, '../../../hooks/lab-hook.mjs');
const MCP_SCRIPT = path.join(HERE, 'mcp-scripted.mjs');
export const LIMIT_MS = 60_000;
export const NO_VERSION_HINT = 'Claude Code did not report a version (claude --version printed nothing the lab can read), so the lab will not run it.';
export const TESTED_RANGE = /^2\.1\.\d+$/; // the claude versions this stand-in model and hook wiring were proven on
export const TRANSCRIPT_CAP = 200 * 1024;
export const AGENT_ID = 'claude-code';
export const INSTALL_HINT = 'Install Claude Code (see the vendor documentation for how) and put claude on your PATH, or set CODING_AGENTS_LAB_CLAUDE_BIN to its full path, then restart the lab.';

// The environment the child gets: exactly these names, built from the run directory and the run's own loopback ports. Nothing is inherited.
export const CHILD_ENV_KEYS = Object.freeze([
  'PATH', 'SHELL', 'TERM', 'LANG', 'USER', 'LOGNAME', 'HOME', 'CLAUDE_CONFIG_DIR', 'TMPDIR',
  'ANTHROPIC_BASE_URL', 'ANTHROPIC_API_KEY',
  'HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'https_proxy', 'http_proxy', 'NO_PROXY', 'no_proxy',
  'DISABLE_TELEMETRY', 'DISABLE_ERROR_REPORTING', 'DISABLE_AUTOUPDATER', 'DISABLE_UPDATES', 'DISABLE_GROWTHBOOK', 'DISABLE_INSTALLATION_CHECKS',
  'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC', 'CLAUDE_CODE_DISABLE_FEATURE_FLAGS', 'CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL',
  'CLAUDE_CODE_IDE_SKIP_AUTO_INSTALL', 'CLAUDE_CODE_DISABLE_AUTO_MEMORY', 'CLAUDE_CODE_DISABLE_TERMINAL_TITLE',
  'LAB_WORKSPACE', 'LAB_VERTICAL', 'LAB_DEVICE_CERT_SUBJECT', 'LAB_TIMEOUT_MS',
]);
// The PATH the agent gets: the system directories, plus the directory of node (an npm or nvm installed claude starts with `#!/usr/bin/env node`) and the directory
// of the claude program itself. Nothing else of the server's PATH is passed on.
export function childPath(bin) {
  const dirs = ['/usr/bin', '/bin', '/usr/sbin', '/sbin'];
  const add = (d) => { if (d && !dirs.includes(d)) dirs.push(d); };
  add(path.dirname(process.execPath));
  if (bin) { add(path.dirname(bin)); try { add(path.dirname(fs.realpathSync(bin))); } catch { /* unresolvable: the unresolved directory is already added */ } }
  return dirs.join(path.delimiter);
}
export function buildChildEnv({ runDir, stubPort, tripPort, workspace, vertical, certSubject, term = 'dumb', bin = null }) {
  const proxy = `http://127.0.0.1:${tripPort}`;
  return {
    PATH: childPath(bin), SHELL: '/bin/bash', TERM: term, LANG: 'en_US.UTF-8', USER: 'labrun', LOGNAME: 'labrun',
    HOME: runDir, CLAUDE_CONFIG_DIR: runDir, TMPDIR: `${runDir}/tmp`,
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${stubPort}`, ANTHROPIC_API_KEY: DUMMY_API_KEY, // an obvious dummy, built at run time: the stand-in model never checks it
    HTTPS_PROXY: proxy, HTTP_PROXY: proxy, ALL_PROXY: proxy, https_proxy: proxy, http_proxy: proxy, NO_PROXY: '127.0.0.1,localhost,::1', no_proxy: '127.0.0.1,localhost,::1',
    DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', DISABLE_AUTOUPDATER: '1', DISABLE_UPDATES: '1', DISABLE_GROWTHBOOK: '1', DISABLE_INSTALLATION_CHECKS: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_DISABLE_FEATURE_FLAGS: '1', CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL: '1',
    CLAUDE_CODE_IDE_SKIP_AUTO_INSTALL: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_TERMINAL_TITLE: '1',
    LAB_WORKSPACE: workspace, LAB_VERTICAL: vertical, LAB_DEVICE_CERT_SUBJECT: certSubject, LAB_TIMEOUT_MS: String(HOOK_TIMEOUT_MS),
  };
}

// ---- finding the program and its version ------------------------------------------------------------------------------------
export function resolveClaude(env = process.env) {
  const explicit = env.CODING_AGENTS_LAB_CLAUDE_BIN;
  const candidates = explicit ? [explicit] : String(env.PATH || '').split(path.delimiter).filter(Boolean).map((d) => path.join(d, 'claude'));
  for (const c of candidates) { try { fs.accessSync(c, fs.constants.X_OK); if (fs.statSync(c).isFile()) return c; } catch { /* next */ } }
  return null;
}

function runToEnd(cmd, args, { env, cwd, ms }) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { env, cwd, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    let out = ''; let err = '';
    const t = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } }, ms);
    child.stdout.on('data', (d) => { if (out.length < 10_000) out += d; });
    child.stderr.on('data', (d) => { if (err.length < 10_000) err += d; });
    child.on('error', () => { clearTimeout(t); resolve({ code: -1, out, err }); });
    child.on('close', (code) => { clearTimeout(t); resolve({ code, out, err }); });
  });
}
// The version probe. A success is kept for the life of the process; a failure for FAIL_TTL_MS; and a probe in flight is SHARED, so GET /api/real-agent/status (called by the page,
// by every reload and by anything that polls) can never start a process per request.
const versionCache = new Map(); // bin -> { promise, value, failedAt, sig }
export const VERSION_FAIL_TTL_MS = 5000;
// The program's own identity (size and modification time): a success is trusted only while the file is the one that was probed, so an upgrade or a swap is noticed.
const fileSig = (bin) => { try { const st = fs.statSync(bin); return `${st.size}:${Math.floor(st.mtimeMs / 1000)}`; } catch { return 'missing'; } };
export function claudeVersion(bin, { timeoutMs = 15_000 } = {}) {
  const sig = fileSig(bin);
  const hit = versionCache.get(bin);
  if (hit && hit.sig === sig) {
    if (hit.promise) return hit.promise;
    if (hit.value) return Promise.resolve(hit.value);
    if (Date.now() - hit.failedAt < VERSION_FAIL_TTL_MS) return Promise.resolve(null);
  }
  const entry = { promise: null, value: null, failedAt: 0, sig };
  entry.promise = (async () => {
    let rd = null;
    try {
      rd = createRunDir(); // the version check runs with a throwaway HOME too, so it can touch nothing of the person's
      const r = await runToEnd(bin, ['--version'], { env: { PATH: childPath(bin), HOME: rd.dir, CLAUDE_CONFIG_DIR: rd.dir, TMPDIR: rd.tmp, DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1' }, cwd: rd.project, ms: timeoutMs });
      const m = /(\d+\.\d+\.\d+)/.exec(r.out);
      entry.value = m ? m[1] : null;
    } catch { entry.value = null; } finally { rd?.remove(); }
    if (!entry.value) entry.failedAt = Date.now();
    entry.promise = null;
    return entry.value;
  })();
  versionCache.set(bin, entry);
  return entry.promise;
}

// The hook command Claude Code runs through a shell. Every part is single-quoted ('\'' for a quote inside), so a path with $(...), backticks, $VAR, spaces or quotes is data and
// never expanded; a double-quoted JSON string would expand them. The gateway URL and flags are the lab's own, quoted as well.
export { shQuote };
export function hookCommand({ gateway, failClosed, node = process.execPath, hook = HOOK }) {
  return `${shQuote(node)} ${shQuote(hook)} --agent ${AGENT_ID} --gateway ${shQuote(gateway)} --timeout ${HOOK_TIMEOUT_MS}${failClosed ? ' --fail-closed' : ''}`;
}

// ---- how many runs may be going ------------------------------------------------------------------------------------------------
export function createRunGate({ max = 2 } = {}) {
  const byWs = new Set(); let total = 0;
  return {
    enter(ws) {
      if (byWs.has(ws)) return 'run_in_progress';
      if (total >= max) return 'run_cap_reached';
      byWs.add(ws); total++; return null;
    },
    leave(ws) { if (byWs.delete(ws)) total--; },
    active: () => total,
  };
}

// ---- the stream of events the agent wrote -----------------------------------------------------------------------------------
export const trimText = (s, n = 400) => { const t = typeof s === 'string' ? s : JSON.stringify(s ?? ''); return t.length > n ? `${t.slice(0, n)}...` : t; };
function brief(e) {
  switch (e.type) {
    case 'system': return e.subtype === 'init' ? { type: 'system', subtype: 'init', model: e.model, permissionMode: e.permissionMode, tools: Array.isArray(e.tools) ? e.tools.length : undefined } : { type: 'system', subtype: e.subtype, hook_event: e.hook_event, hook_name: e.hook_name, outcome: e.outcome, tool_name: e.tool_name, decision_reason_type: e.decision_reason_type, message: e.message ? trimText(e.message, 300) : undefined, output: e.output ? trimText(e.output, 400) : undefined };
    case 'assistant': return { type: 'assistant', content: (e.message?.content ?? []).map((b) => (b.type === 'text' ? { type: 'text', text: trimText(b.text) } : b.type === 'tool_use' ? { type: 'tool_use', name: b.name, input: b.input } : { type: b.type })) };
    case 'user': return { type: 'user', content: (Array.isArray(e.message?.content) ? e.message.content : []).map((b) => (b.type === 'tool_result' ? { type: 'tool_result', is_error: b.is_error === true, content: trimText(b.content) } : { type: b.type ?? 'text' })) };
    case 'result': return { type: 'result', subtype: e.subtype, is_error: e.is_error === true, result: trimText(e.result), num_turns: e.num_turns, stop_reason: e.stop_reason, terminal_reason: e.terminal_reason };
    default: return { type: e.type };
  }
}
export function capTranscript(list, cap = TRANSCRIPT_CAP) {
  const out = []; let size = 0;
  for (const e of list) {
    const n = JSON.stringify(e).length;
    if (size + n > cap) { out.push({ type: 'marker', note: 'transcript trimmed at 200 KB' }); break; }
    out.push(e); size += n;
  }
  return out;
}

// ---- the runner ----------------------------------------------------------------------------------------------------------------
export function createClaudeRunner({ env = process.env, workspaces, runLog, aiGuard, fetchFn = fetch, gate = createRunGate(), limitMs = LIMIT_MS, allowStart = () => true } = {}) {
  const active = new Set(); // child process groups, killed on shutdown
  const hooks = []; // other things that must stop with the server (the terminal sessions); each may return a promise that resolves when it is gone
  const syncHooks = []; // the same, for the moment the process is exiting and nothing can be awaited
  // A shutdown (the process going down, or the lab switching to Mock) must stop STARTS that are still in their awaits (the version probe, the python probe, listen) as well as what already
  // runs. `epoch` counts shutdowns: a start remembers the epoch it began in and checks it, and `allowStart()` (the server's Mock rule), immediately before it spawns.
  let epoch = 0;
  const shutdownKilled = new Set(); // pids killed by a shutdown: their run ends 'stopped', never 'agent_exited', and claims no decision
  const startBlocked = (epoch0) => (!allowStart() ? 'mock_never_spawns' : epoch !== epoch0 ? 'stopped' : null);
  const killGroups = () => { epoch += 1; for (const pid of active) { shutdownKilled.add(pid); try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ } } active.clear(); };
  // Resolves when every agent is gone and every run folder removed, so a signal handler can wait for it before it exits.
  const inflight = new Set(); // headless runs that have not finished cleaning up: a shutdown waits for them too, or Ctrl-C leaves their folders behind
  const run = (args) => { const p = runInner(args); inflight.add(p); p.then(() => inflight.delete(p), () => inflight.delete(p)); return p; };
  const killAll = async () => { killGroups(); await Promise.allSettled([...hooks.map((h) => Promise.resolve().then(h)), ...inflight]); };
  const liveDirs = new Set(); // the run directories of headless runs in flight: removed at once when the process is exiting and nothing can be awaited
  const killAllSync = () => { killGroups(); for (const rd of liveDirs) { try { rd.remove(); } catch { /* best effort */ } } for (const h of syncHooks) { try { h(); } catch { /* best effort */ } } };

  async function status() {
    const bin = resolveClaude(env);
    if (!bin) return { agent: AGENT_ID, available: false, reason: 'not_installed', hint: INSTALL_HINT };
    const version = await claudeVersion(bin);
    if (!version) return { agent: AGENT_ID, available: false, reason: 'no_version', hint: NO_VERSION_HINT };
    return { agent: AGENT_ID, available: true, version, tested: TESTED_RANGE.test(version), testedRange: '2.1.x' };
  }

  // Returns a result object. Throws nothing the route has to know except through the returned `refused`.
  // Who answers the hook is read from the settings here, once, before anything starts: no caller can ask for the lab's rules while a gateway is configured.
  async function runInner({ scenario, vertical, cast, ws, config, down = false }) {
    const epoch0 = epoch;
    const mode = 'real';
    const cfg = aiGuard?.();
    const state = realStateOf(cfg);
    if (state === 'blocked') return { refused: { status: 409, error: 'real_not_available', detail: realNotConfiguredReason(cfg) } };
    const offline = state === 'offline';
    const bin = resolveClaude(env);
    if (!bin) return { refused: { status: 409, error: 'agent_not_installed', hint: INSTALL_HINT } };
    if (startBlocked(epoch0)) return { refused: { status: 409, error: startBlocked(epoch0) } };
    const refusal = gate.enter(ws);
    if (refusal) return { refused: { status: 409, error: refusal } };
    const startedAt = Date.now();
    let rd = null; let obs = null; let tripwire = null; // made inside the try: if one throws, the slot taken by gate.enter is still given back
    const servers = [];
    let child = null; let timedOut = false; let ended = 'completed';
    try {
      rd = createRunDir(); liveDirs.add(rd);
      obs = safely('open', () => runLog.open({ ws, mode, offline })) ?? { event() {}, reply() {}, noReply() {}, setLabel() {}, abandon() {}, close: () => ({ runId: null, began: true, mode }) };
      tripwire = createTripwire();
      const version = await claudeVersion(bin);
      if (!version) { obs.abandon('no_version'); return { refused: { status: 409, error: 'no_version', hint: NO_VERSION_HINT } }; } // could not read it at all: not the same as out of range
      if (!TESTED_RANGE.test(version)) { obs.abandon('agent_incompatible'); return { result: { ended: 'agent_incompatible', version, testedRange: '2.1.x', agent: AGENT_ID, scenario, mode, durationMs: Date.now() - startedAt } }; }
      const sc = buildScenario(scenario, { runDir: rd.dir, cast });
      for (const [rel, text] of Object.entries(sc.files)) rd.put(rel, text);
      const covered = isCovered(config, AGENT_ID);
      const failClosed = !!config.FailClosed;
      const stub = createStubModel({ toolUse: sc.toolUse });
      const decision = createDecisionGateway({ offline, cast, ws, workspaces, run: obs, failClosed, cfg, fetchFn });
      const [stubPort, gwPort, tripPort] = await listenAll(servers, [stub.server, decision.server, tripwire.server]); // all registered first: a failed listen leaks none of them

      const gateway = down ? DEAD_GATEWAY : `http://127.0.0.1:${gwPort}/`;
      const hookCmd = hookCommand({ gateway, failClosed });
      const hook = { type: 'command', command: hookCmd, timeout: AGENT_HOOK_TIMEOUT_S };
      rd.put('settings.json', JSON.stringify({
        ...(covered ? { hooks: { UserPromptSubmit: [{ hooks: [hook] }], PreToolUse: [{ matcher: '*', hooks: [hook] }], PostToolUse: [{ matcher: 'mcp__.*', hooks: [hook] }] } } : {}),
        permissions: { allow: sc.allow },
      }, null, 2));
      const args = ['-p', sc.prompt, '--output-format', 'stream-json', '--verbose', '--include-hook-events', '--settings', rd.inside('settings.json'), '--setting-sources', 'project',
        '--no-session-persistence', '--strict-mcp-config', '--disable-slash-commands', '--model', 'claude-sonnet-4-5', '--tools', 'Bash,Read'];
      if (sc.mcp) {
        rd.put('mcp.json', JSON.stringify({ mcpServers: { [sc.mcp.server]: { command: process.execPath, args: [MCP_SCRIPT, '--tool', sc.mcp.tool, '--text', sc.mcp.text] } } }));
        args.push('--mcp-config', rd.inside('mcp.json'));
      }
      const childEnv = buildChildEnv({ runDir: rd.dir, stubPort, tripPort, workspace: ws, vertical, certSubject: mockCertSubject(cast), bin });
      // The last look before the program starts, with nothing awaited between this check and the spawn: a shutdown or a switch to Mock during the awaits above ends the start here.
      const blocked = startBlocked(epoch0);
      if (blocked) { obs.abandon(blocked); return { refused: { status: 409, error: blocked } }; }
      child = spawn(bin, args, { cwd: rd.project, env: childEnv, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
      const started = Number.isInteger(child.pid); // a spawn that failed has no pid: never add or watch an undefined one
      if (started) { active.add(child.pid); tripwire.watch(child.pid); }
      let outBuf = ''; let errBuf = '';
      child.stdout.on('data', (d) => { if (outBuf.length < 4_000_000) outBuf += d; });
      child.stderr.on('data', (d) => { if (errBuf.length < 20_000) errBuf += d; });
      const killTimer = setTimeout(() => { timedOut = true; try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } }, limitMs);
      const exit = await new Promise((resolve) => { child.on('close', (code, sig) => resolve({ code, sig })); child.on('error', () => resolve({ code: -1, sig: 'error' })); });
      clearTimeout(killTimer); tripwire.stop();
      try { process.kill(-child.pid, 'SIGKILL'); } catch { /* group already gone */ }
      active.delete(child.pid);

      const events = outBuf.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      const resultEvent = events.find((e) => e.type === 'result');
      const toolResults = events.filter((e) => e.type === 'user').flatMap((e) => (Array.isArray(e.message?.content) ? e.message.content : []).filter((b) => b.type === 'tool_result'));
      const denied = events.filter((e) => e.type === 'system' && e.subtype === 'permission_denied');
      const deciding = DECIDING_EVENT[scenario];
      let decisionEvents = decision.events.map((d) => ({ hookEvent: d.hookEvent, tool: d.tool, request: d.request, response: d.response }));
      let key = decisionEvents.find((d) => d.hookEvent === deciding) ?? null;
      let hookFired = decisionEvents.length;
      let gap = null;
      if (down) {
        // The hook was pointed at a loopback port nothing listens on: no decision reached the lab. What the hook did is its failure policy, the same function it uses.
        const hookResponses = events.filter((e) => e.type === 'system' && e.subtype === 'hook_response');
        hookFired = hookResponses.length;
        const u = unreachableOutcome(AGENT_ID, sc.kind, failClosed);
        const who = identityFrom(mockCertSubject(cast));
        gap = { agent: AGENT_ID, kind: sc.kind, identity: who.identity, device: who.device, failClosed, outcome: u.refused ? 'refused' : 'proceeded', reasonCode: u.reasonCode, reason: u.reason, summary: summarize(sc.kind === 'prompt' ? { kind: 'prompt', text: '(scripted prompt)' } : { kind: 'shell', command: '(scripted step)' }) };
        if (hookFired > 0) {
          workspaces.addGap(ws, { ...gap, scenario, mode: offline ? 'offline' : mode });
          safely('failure-policy', () => obs.event(failurePolicyEvent({ agent: AGENT_ID, kind: sc.kind, failClosed, refused: u.refused })));
        }
        const response = { handled: true, kind: sc.kind, native: respond(AGENT_ID, sc.kind, u.native, u.reason), decision: u.refused ? 'deny' : 'allow', reasonCode: u.reasonCode, reason: u.reason, findings: [], decidedBy: 'the hook\'s failure policy (the gateway was not reached)', label: decisionLabel(state, { notCalled: true }), outcome: { native: u.native, covered: true, refused: u.refused }, source: 'lab failure policy', gap };
        decisionEvents = hookResponses.map((e) => ({ hookEvent: e.hook_event ?? null, tool: String(e.hook_name || '').split(':')[1] ?? null, request: null, response: { ...response, hookOutput: trimText(e.output, 300) } }));
        key = decisionEvents.find((d) => d.hookEvent === deciding) ?? decisionEvents[0] ?? null; // a refusal at an earlier event ends the run before the deciding one
      }
      const stoppedByShutdown = started && shutdownKilled.has(child.pid);
      if (stoppedByShutdown) shutdownKilled.delete(child.pid);
      if (stoppedByShutdown) ended = 'stopped'; // killed by a shutdown or a switch to Mock: not the agent's doing, and no decision is claimed
      else if (timedOut) ended = 'timeout';
      else if (!started || exit.sig === 'error') ended = 'agent_failed'; // it never started
      else if (exit.code !== 0 && !resultEvent) ended = 'agent_exited'; // it died without finishing
      else if (covered && hookFired === 0) ended = 'agent_incompatible'; // the agent never called the hook: version drift or a refused protocol
      const row = stoppedByShutdown ? undefined : key?.response;
      // What decided THIS run, from this run's own state and outcome: kept with its answer and its record, never recomputed later.
      const label = runLabel(offline, row, stoppedByShutdown ? [] : decisionEvents);
      obs.setLabel?.(label);
      return {
        result: scrubDeep({
          agent: AGENT_ID, agentName: 'Claude Code', real: true, version, tested: true, mode, realState: state, label, scenario, vertical, ended, covered, down: !!down, failClosed,
          source: offline ? 'lab rules' : 'AI Gateway',
          decision: row ? { hookEvent: key.hookEvent, tool: key.tool, decision: row.decision, reasonCode: row.reasonCode, reason: row.reason, findings: row.findings ?? [], decidedBy: row.decidedBy, outcome: row.outcome, native: row.native, source: row.source ?? 'lab rules' } : null,
          hookEvents: decisionEvents,
          gap,
          agentResult: { exitCode: exit.code, isError: resultEvent?.is_error === true, text: trimText(resultEvent?.result, 300), finalSentence: String(resultEvent?.result ?? '').includes(FINAL_SENTENCE), permissionDenied: denied.length, toolResultErrors: toolResults.filter((b) => b.is_error === true).length, toolResults: toolResults.length, stderr: trimText(errBuf, 300) },
          sandboxEntriesAfter: fs.existsSync(rd.project) ? fs.readdirSync(rd.project).sort() : [],
          stubRequests: stub.requests,
          transcript: capTranscript(events.map(brief)),
          tripwire: { ...tripwire.summary(), gatewayCallsFromServer: decision.stats.gatewayCalls },
          durationMs: Date.now() - startedAt,
          obs: safely('close', () => obs.close()) ?? null,
        }, rd.dir), // the throwaway folder's path is the machine's own temp layout: it never leaves in an answer
      };
    } catch (e) {
      safely('abandon', () => obs?.abandon());
      throw e;
    } finally {
      tripwire?.stop();
      if (child?.pid) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } active.delete(child.pid); }
      for (const s of servers) { try { s.closeAllConnections?.(); s.close(); } catch { /* closed */ } }
      try { rd?.remove(); } finally { if (rd) liveDirs.delete(rd); gate.leave(ws); }
    }
  }
  return { status, run, epoch: () => epoch, startBlocked, shutdown: killAll, shutdownSync: killAllSync, gate, onShutdown: (fn) => hooks.push(fn), onShutdownSync: (fn) => syncHooks.push(fn), env, workspaces, runLog, aiGuard, fetchFn };
}

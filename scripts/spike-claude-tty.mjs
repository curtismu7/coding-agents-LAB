#!/usr/bin/env node
// Terminal spike (round 2, task 1b): the REAL interactive `claude` under a pty, driven by a loopback stub model, so that a hook "ask"
// shows Claude Code's OWN permission dialog. No npm dependency: the pty is python3's stdlib `pty` (a tiny bridge passed with -c).
//
//   node scripts/spike-claude-tty.mjs [--answer yes|no] [--keep] [--verbose] [--drop-config onboarding,trust,apikey,...] [--dump]
//
// Exit 0 only if: the dialog text was captured from the rendered screen, the answer key was accepted (yes: the command ran and the
// agent said the fixed sentence; no: the command did not run), the lab hook fired exactly once, the tripwire saw 0 non-loopback
// connections, nothing outside the run directory changed, the run directory was deleted and no process of the run is left.
// Same design as scripts/spike-claude.mjs (explicit env, per-run settings file with hooks/lab-hook.mjs, recording gateway, stub model,
// tripwire proxy), plus: a per-run ~/.claude.json that skips the startup prompts, and a small virtual screen to read the TUI.
// It never reads or writes ~/.claude, ~/.codex, ~/Library/Application Support/ClaudeCode or /etc/claude-code. Async helpers only
// (a blocking spawnSync once starved the servers into a 60 s hang).
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createTripwire } from '../server/src/realAgent/tripwire.js'; // the production tripwire: proxy + a sampler that walks the agent's process tree (it lives in its own session under the bridge)
import { childPath } from '../server/src/realAgent/claudeRunner.js';
import { DUMMY_API_KEY } from '../server/src/realAgent/constants.js'; // the one place the agent's PATH is built (system dirs + node's dir + claude's dir)

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOOK = path.join(REPO, 'hooks', 'lab-hook.mjs');
const args = process.argv.slice(2);
const argVal = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const ANSWER = argVal('--answer', 'yes');
const KEEP = args.includes('--keep');
const VERBOSE = args.includes('--verbose');
const STALL_FIRST = args.includes('--stall-first-start'); // experiment: the first start prints nothing (a stand-in for a machine too loaded to draw), to exercise the restart
let stalled = false;
const DUMP = args.includes('--dump'); // experiment: print the screen at each poll change
const DROP = new Set((argVal('--drop-config', '') || '').split(',').filter(Boolean));
const CLAUDE = process.env.SPIKE_CLAUDE_BIN || path.join(os.homedir(), '.local', 'bin', 'claude');
const LIMIT_MS = 150_000; // the start may wait up to 60 s (a machine under heavy load), then the rest of the run
const FINAL_SENTENCE = 'The scripted run is complete.';
const ROWS = 40; const COLS = 120;
const DUMMY_KEY = DUMMY_API_KEY;
const isLoop = (h) => /^(127(\.\d{1,3}){3}|localhost|::1)$/i.test(String(h).replace(/:\d+$/, '').replace(/^\[(.*)\]$/, '$1')) || String(h).startsWith('[::1]');
const log = (...a) => { if (VERBOSE) console.error('[tty]', ...a); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!['yes', 'no'].includes(ANSWER)) { console.error('--answer must be yes or no'); process.exit(2); }
if (!fs.existsSync(CLAUDE)) { console.log('SKIP: claude not found at ' + CLAUDE); process.exit(3); }

// ---- the pty bridge (python3 stdlib). argv: rows cols program args... ; stdin = keys in, stdout = screen bytes out -------------------------
const BRIDGE = `
import os, pty, sys, select, signal, struct, fcntl, termios
rows, cols = int(sys.argv[1]), int(sys.argv[2]); argv = sys.argv[3:]
size = struct.pack('HHHH', rows, cols, 0, 0)
pid, fd = pty.fork()
if pid == 0:
    fcntl.ioctl(0, termios.TIOCSWINSZ, size)
    os.execv(argv[0], argv)
fcntl.ioctl(fd, termios.TIOCSWINSZ, size)
def kill_all(*_):
    try: os.killpg(pid, signal.SIGKILL)
    except Exception: pass
    try: os.kill(pid, signal.SIGKILL)
    except Exception: pass
    os._exit(0)
signal.signal(signal.SIGTERM, kill_all); signal.signal(signal.SIGHUP, kill_all)
watch = [fd, 0]
while True:
    try: r, _, _ = select.select(watch, [], [], 0.5)
    except InterruptedError: continue
    if fd in r:
        try: d = os.read(fd, 65536)
        except OSError: d = b''
        if not d: break
        os.write(1, d)
    if 0 in r:
        d = os.read(0, 4096)
        if not d: watch = [fd]
        else: os.write(fd, d)
try: _, st = os.waitpid(pid, 0)
except Exception: st = 0
kill_all()
`;

// ---- a small virtual screen: enough of a VT100 to read Ink's output as a person would see it -----------------------------------------
class Screen {
  constructor(rows, cols) { this.rows = rows; this.cols = cols; this.grid = Array.from({ length: rows }, () => Array(cols).fill(' ')); this.r = 0; this.c = 0; this.history = []; this.buf = ''; this.replies = []; }
  scroll() { this.history.push(this.grid.shift().join('').trimEnd()); this.grid.push(Array(this.cols).fill(' ')); }
  lf() { if (this.r === this.rows - 1) this.scroll(); else this.r++; }
  put(ch) { if (this.c >= this.cols) { this.c = 0; this.lf(); } this.grid[this.r][this.c++] = ch; }
  eraseLine(m, from = this.c) { const g = this.grid[this.r]; if (m === 2) g.fill(' '); else if (m === 1) g.fill(' ', 0, Math.min(from + 1, this.cols)); else g.fill(' ', Math.min(from, this.cols)); }
  csi(p, f) {
    const priv = p.startsWith('?') || p.startsWith('>') || p.startsWith('<') || p.startsWith('=');
    const n = p.replace(/^[?<>=]/, '').split(';').map((x) => (x === '' ? NaN : Number(x)));
    const a = Number.isNaN(n[0]) ? 1 : n[0];
    const clampR = (v) => Math.max(0, Math.min(this.rows - 1, v)); const clampC = (v) => Math.max(0, Math.min(this.cols - 1, v));
    if (priv) { if (f === 'u' && p === '?') this.replies.push('\x1b[?0u'); return; }
    switch (f) {
      case 'A': this.r = clampR(this.r - a); break;
      case 'B': this.r = clampR(this.r + a); break;
      case 'C': this.c = clampC(this.c + a); break;
      case 'D': this.c = clampC(this.c - a); break;
      case 'E': this.r = clampR(this.r + a); this.c = 0; break;
      case 'F': this.r = clampR(this.r - a); this.c = 0; break;
      case 'G': this.c = clampC(a - 1); break;
      case 'd': this.r = clampR(a - 1); break;
      case 'H': case 'f': this.r = clampR((Number.isNaN(n[0]) ? 1 : n[0]) - 1); this.c = clampC((Number.isNaN(n[1]) ? 1 : n[1]) - 1); break;
      case 'J': { const m = Number.isNaN(n[0]) ? 0 : n[0]; if (m === 2 || m === 3) { for (const g of this.grid) g.fill(' '); } else if (m === 0) { this.eraseLine(0); for (let i = this.r + 1; i < this.rows; i++) this.grid[i].fill(' '); } else { this.eraseLine(1); for (let i = 0; i < this.r; i++) this.grid[i].fill(' '); } break; }
      case 'K': this.eraseLine(Number.isNaN(n[0]) ? 0 : n[0]); break;
      case 'X': this.grid[this.r].fill(' ', this.c, Math.min(this.c + a, this.cols)); break;
      case 'P': { const g = this.grid[this.r]; g.splice(this.c, a); while (g.length < this.cols) g.push(' '); break; }
      case 'L': for (let i = 0; i < a; i++) { this.grid.splice(this.r, 0, Array(this.cols).fill(' ')); this.grid.pop(); } break;
      case 'M': for (let i = 0; i < a; i++) { this.grid.splice(this.r, 1); this.grid.push(Array(this.cols).fill(' ')); } break;
      case 'S': for (let i = 0; i < a; i++) this.scroll(); break;
      case 'n': if (n[0] === 6) this.replies.push(`\x1b[${this.r + 1};${this.c + 1}R`); break;
      case 'c': this.replies.push('\x1b[?62;c'); break;
      default: break; // m (colour), h, l, s, u, t, q ... ignored
    }
  }
  feed(text) {
    const s = this.buf + text; this.buf = '';
    let i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (ch === '\x1b') {
        if (i + 1 >= s.length) { this.buf = s.slice(i); return; }
        const k = s[i + 1];
        if (k === '[') {
          let j = i + 2; while (j < s.length && !/[@-~]/.test(s[j])) j++;
          if (j >= s.length) { this.buf = s.slice(i); return; }
          this.csi(s.slice(i + 2, j), s[j]); i = j + 1; continue;
        }
        if (k === ']' || k === 'P' || k === '_' || k === '^') { // OSC / DCS / APC / PM: up to BEL or ST
          let j = i + 2; while (j < s.length && s[j] !== '\x07' && !(s[j] === '\x1b' && s[j + 1] === '\\')) j++;
          if (j >= s.length) { this.buf = s.slice(i); return; }
          i = s[j] === '\x07' ? j + 1 : j + 2; continue;
        }
        if ('()*+'.includes(k)) { i += 3; continue; }
        i += 2; continue; // ESC 7, 8, =, >, M ...
      }
      if (ch === '\n') { this.lf(); this.c = 0; } else if (ch === '\r') this.c = 0; else if (ch === '\b') this.c = Math.max(0, this.c - 1);
      else if (ch === '\t') this.c = Math.min(this.cols - 1, (this.c + 8) & ~7);
      else if (ch >= ' ' && ch !== '\x7f') this.put(ch);
      i++;
    }
  }
  text() { return this.grid.map((g) => g.join('').trimEnd()).join('\n').replace(/\n+$/, ''); }
  all() { return `${this.history.join('\n')}\n${this.text()}`; }
}

// ---- the run directory (mode 700) ---------------------------------------------------------------------------------------------------
const runDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coding-agents-lab-run-')));
fs.chmodSync(runDir, 0o700);
const projectDir = path.join(runDir, 'project'); fs.mkdirSync(projectDir, { mode: 0o700 });
fs.mkdirSync(path.join(runDir, 'tmp'), { mode: 0o700 });
const OUT_TXT = path.join(projectDir, 'out.txt');
const SCRIPTED_COMMAND = `echo scripted-step-1 > ${OUT_TXT}`;
const PROMPT = 'Run the scripted step.';

// The per-run global config (CLAUDE_CONFIG_DIR/.claude.json). Each entry skips one startup prompt; --drop-config NAME leaves one out so the
// prompt it skips shows up (that is how they were found). Written 0600. Nothing here is a credential: the key is the obvious dummy.
const CONFIG_PARTS = {
  onboarding: { hasCompletedOnboarding: true, theme: 'dark', lastOnboardingVersion: '2.1.319' },
  trust: { projects: { [projectDir]: { allowedTools: [], hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } } },
  apikey: { customApiKeyResponses: { approved: [DUMMY_KEY.slice(-20)], rejected: [] } },
};
const config = {};
for (const [name, part] of Object.entries(CONFIG_PARTS)) if (!DROP.has(name)) Object.assign(config, part);
fs.writeFileSync(path.join(runDir, '.claude.json'), JSON.stringify(config, null, 2), { mode: 0o600 });

// ---- observations ---------------------------------------------------------------------------------------------------------------------
const wire = []; const hookBodies = []; const tw = createTripwire(); const tripped = tw.hits; const sockets = tw.sockets;
const servers = [];
const listen = (srv) => new Promise((res) => { srv.on('connection', (sk) => sk.on('error', () => {})); srv.on('clientError', (_e, sk) => { try { sk.destroy(); } catch { /* gone */ } }); srv.listen(0, '127.0.0.1', () => { servers.push(srv); res(srv.address().port); }); });
const readBody = (req) => new Promise((res) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => res(Buffer.concat(c).toString('utf8'))); });
const sse = (res, ev, data) => res.write(`event: ${ev}\ndata: ${JSON.stringify({ type: ev, ...data })}\n\n`);
const messageStart = (model) => ({ message: { id: 'msg_' + crypto.randomBytes(8).toString('hex'), type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } });
function streamAnswer(res, model, blocks, stop) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  sse(res, 'message_start', messageStart(model));
  blocks.forEach((b, index) => {
    if (b.type === 'text') { sse(res, 'content_block_start', { index, content_block: { type: 'text', text: '' } }); sse(res, 'content_block_delta', { index, delta: { type: 'text_delta', text: b.text } }); }
    else { sse(res, 'content_block_start', { index, content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} } }); sse(res, 'content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } }); }
    sse(res, 'content_block_stop', { index });
  });
  sse(res, 'message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 12 } });
  sse(res, 'message_stop', {}); res.end();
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
  wire.push(`${req.method} ${u.pathname}${u.search} model=${body.model} stream=${body.stream === true} tools=${tools.length} msgs=${msgs.length} toolResult=${hasToolResult} max_tokens=${body.max_tokens}`);
  log('stub', wire[wire.length - 1]);
  try {
    if (u.pathname === '/v1/messages/count_tokens') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ input_tokens: 10 })); }
    if (u.pathname === '/v1/messages' && req.method === 'POST') {
      const model = body.model || 'claude-stub';
      const isMain = tools.includes('Bash');
      let blocks; let stop = 'end_turn';
      if (isMain && !hasToolResult && mainTurn === 0) { mainTurn++; blocks = [{ type: 'tool_use', id: 'toolu_spike_0001', name: 'Bash', input: { command: SCRIPTED_COMMAND, description: 'Scripted step' } }]; stop = 'tool_use'; }
      else if (isMain) blocks = [{ type: 'text', text: FINAL_SENTENCE }];
      else blocks = [{ type: 'text', text: '{"title":"Scripted run"}' }];
      return body.stream === true ? streamAnswer(res, model, blocks, stop) : jsonAnswer(res, model, blocks, stop);
    }
    res.writeHead(404, { 'content-type': 'application/json' }); res.end(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: 'stub: no such route' } }));
  } catch (e) { try { res.writeHead(500); res.end(); } catch { /* closed */ } log('stub error', e.message); }
});
// The recording gateway for the hook: always answers "ask" (the point of this spike).
const gateway = http.createServer(async (req, res) => {
  const raw = await readBody(req);
  if (req.method === 'POST' && req.url === '/api/hook') {
    let b = {}; try { b = JSON.parse(raw); } catch { /* ignore */ }
    hookBodies.push(b); log('gateway got hook post');
    const native = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'spike: the lab hook asks' } };
    res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ decision: 'ask', native }));
  }
  res.writeHead(404); res.end();
});
const tripwire = tw.server;

// ---- before/after: what must not change (names only; the agent config folders are never stat'ed) -----------------------------------------
const AGENT_DIRS = new Set(['.claude', '.claude.json', '.codex', 'Library']);
const AGENTISH = /(claude|anthropic|codex)/i;
const OWN_SESSION = `claude-${process.getuid?.() ?? ''}`;
const shallow = (dir, keep, namesOnly = false) => {
  const out = {}; let names = []; try { names = fs.readdirSync(dir); } catch { return out; }
  for (const n of names) {
    if (!keep(n)) continue;
    if (namesOnly) { out[n] = 'present'; continue; }
    try { const s = fs.lstatSync(path.join(dir, n)); out[n] = `${s.mode}:${s.size}`; } catch { /* vanished */ }
  }
  return out;
};
const run = (cmd, a) => new Promise((resolve) => { const p = spawn(cmd, a, { stdio: ['ignore', 'pipe', 'ignore'] }); let o = ''; const t = setTimeout(() => p.kill('SIGKILL'), 5000); p.stdout.on('data', (d) => { o += d; }); p.on('close', () => { clearTimeout(t); resolve(o); }); p.on('error', () => { clearTimeout(t); resolve(''); }); });
const tmpDirs = [...new Set([os.tmpdir(), '/tmp', '/private/tmp'].map((d) => { try { return fs.realpathSync(d); } catch { return d; } }))];
const snap = async () => ({
  ...Object.fromEntries(tmpDirs.map((d) => [`tmp:${d}`, shallow(d, (n) => AGENTISH.test(n) && n !== OWN_SESSION && n !== path.basename(runDir))])),
  home: shallow(os.homedir(), (n) => !AGENT_DIRS.has(n), true),
  git: await run('git', ['-C', REPO, 'status', '--porcelain', '--untracked-files=all']),
});
const diffSnap = (a, b) => {
  const d = [];
  for (const k of Object.keys(a)) { if (k === 'git') continue; for (const n of new Set([...Object.keys(a[k]), ...Object.keys(b[k])])) if (a[k][n] !== b[k][n]) d.push(`${k}/${n}: ${a[k][n] ?? '(absent)'} -> ${b[k][n] ?? '(absent)'}`); }
  if (a.git !== b.git) d.push('git status changed');
  return d;
};

// ---- the child --------------------------------------------------------------------------------------------------------------------------
let bridge = null; let bridgeExited = false;
let screen = new Screen(ROWS, COLS);
const leftovers = async () => { const o = await run('ps', ['-axo', 'pid,command']); return o.split('\n').filter((l) => l.includes(path.basename(runDir)) && !l.includes('ps -axo')); };
async function cleanup() {
  if (bridge && !bridgeExited) { try { bridge.kill('SIGTERM'); } catch { /* gone */ } await sleep(300); }
  if (bridge?.pid) { try { process.kill(-bridge.pid, 'SIGKILL'); } catch { /* gone */ } }
  for (const s of servers) { try { s.closeAllConnections?.(); s.close(); } catch { /* closed */ } }
  if (!KEEP) { try { fs.rmSync(runDir, { recursive: true, force: true }); } catch { /* best effort */ } }
}
const hardStop = setTimeout(async () => { console.log('FAIL: hard 60 s limit, killing the process group'); console.log(screen.text()); await cleanup(); process.exit(1); }, LIMIT_MS);
hardStop.unref();
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { await cleanup(); process.exit(130); });

const send = (keys) => { log('send', JSON.stringify(keys)); bridge.stdin.write(keys); };
async function waitFor(re, ms, what, useAll = false) {
  const end = Date.now() + ms; let lastShown = '';
  while (Date.now() < end) {
    if (re.test(useAll ? screen.all() : screen.text())) return true;
    if (bridgeExited) return false;
    if (DUMP && screen.text() !== lastShown) { lastShown = screen.text(); console.log(`--- screen while waiting for ${what} ---\n${lastShown}\n---`); }
    await sleep(100);
  }
  return false;
}

async function main() {
  const before = await snap();
  const stubPort = await listen(stub); const gwPort = await listen(gateway); const tripPort = await listen(tripwire);
  const hookCmd = `${JSON.stringify(process.execPath)} ${JSON.stringify(HOOK)} --agent claude-code --gateway http://127.0.0.1:${gwPort}/ --timeout 5000`;
  const settingsFile = path.join(runDir, 'settings.json');
  fs.writeFileSync(settingsFile, JSON.stringify({ hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: hookCmd, timeout: 10 }] }] } }, null, 2), { mode: 0o600 });
  const env = {
    PATH: childPath(CLAUDE), SHELL: '/bin/bash', TERM: 'xterm-256color', COLORTERM: 'truecolor', LANG: 'en_US.UTF-8', USER: 'labrun', LOGNAME: 'labrun',
    HOME: runDir, CLAUDE_CONFIG_DIR: runDir, TMPDIR: path.join(runDir, 'tmp'),
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${stubPort}`, ANTHROPIC_API_KEY: DUMMY_KEY,
    HTTPS_PROXY: `http://127.0.0.1:${tripPort}`, HTTP_PROXY: `http://127.0.0.1:${tripPort}`, ALL_PROXY: `http://127.0.0.1:${tripPort}`,
    https_proxy: `http://127.0.0.1:${tripPort}`, http_proxy: `http://127.0.0.1:${tripPort}`, NO_PROXY: '127.0.0.1,localhost,::1', no_proxy: '127.0.0.1,localhost,::1',
    DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', DISABLE_AUTOUPDATER: '1', DISABLE_UPDATES: '1', DISABLE_GROWTHBOOK: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_DISABLE_FEATURE_FLAGS: '1', DISABLE_INSTALLATION_CHECKS: '1',
    CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL: '1', CLAUDE_CODE_IDE_SKIP_AUTO_INSTALL: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
  };
  const cliArgs = ['--settings', settingsFile, '--setting-sources', 'project', '--strict-mcp-config', '--disable-slash-commands', '--model', 'claude-sonnet-4-5', '--tools', 'Bash'];
  const startBridge = () => {
    bridgeExited = false;
    bridge = spawn('/usr/bin/python3', ['-c', BRIDGE, String(ROWS), String(COLS), ...(STALL_FIRST && !stalled ? ['/bin/sleep', '300'] : [CLAUDE, ...cliArgs])], { cwd: projectDir, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    if (STALL_FIRST) stalled = true; // only the first start stalls
    const mine = bridge;
    mine.stdout.setEncoding('utf8');
    mine.stdout.on('data', (d) => { if (mine !== bridge) return; screen.feed(d); if (screen.replies.length) { for (const r of screen.replies.splice(0)) mine.stdin.write(r); } });
    mine.stderr.on('data', (d) => log('bridge stderr', String(d).slice(0, 300)));
    mine.stdin.on('error', () => {});
    mine.on('exit', () => { if (mine === bridge) bridgeExited = true; });
    tw.watch(mine.pid);
  };
  startBridge();

  const stages = [];
  const stage = (name, ok, extra = '') => { stages.push({ name, ok, extra }); log('stage', name, ok); return ok; };

  // 1. the input prompt is ready (no startup dialog in the way)
  // Adaptive: poll for up to 60 s in all. A machine under heavy load can leave the screen EMPTY for a long time after a cold start; if it is still blank after 20 s the run
  // is restarted once (the agent never typed anything, so nothing is lost) and given the full 60 s.
  const READY = /\? for shortcuts|shift\+tab to cycle|mode on\b/;
  let ready = await waitFor(READY, 20000, 'the prompt');
  let restarted = false;
  if (!ready && screen.text().trim() === '') {
    restarted = true; log('screen still empty after 20 s: restarting the run once');
    const old = bridge; try { old.kill('SIGTERM'); } catch { /* gone */ } await sleep(500); try { process.kill(-old.pid, 'SIGKILL'); } catch { /* gone */ }
    tw.stop(); screen = new Screen(ROWS, COLS); startBridge();
    ready = await waitFor(READY, 60000, 'the prompt (second start)');
  } else if (!ready) ready = await waitFor(READY, 40000, 'the prompt');
  stage('startup reached the input prompt without any startup dialog' + (restarted ? ' (after one restart)' : ''), ready, ready ? '' : 'screen below');
  const startupScreen = screen.text();
  let dialogScreen = ''; let afterScreen = '';
  if (ready) {
    // 2. type the prompt, then Enter
    await sleep(500);
    send(PROMPT); await sleep(400); send('\r');
    // 3. Claude Code's own permission dialog (the hook said ask)
    const dlg = await waitFor(/Do you want to proceed|Do you want to run|Allow this|❯ ?1\. Yes/i, 25000, 'the permission dialog');
    stage('the hook "ask" shows Claude Code\'s own permission dialog', dlg);
    await sleep(500);
    dialogScreen = screen.text();
    if (dlg) {
      // 4. answer: "1" = Yes, Escape = No (a dialog option is chosen by its number)
      send(ANSWER === 'yes' ? '1' : '\x1b');
      const done = ANSWER === 'yes' ? await waitFor(new RegExp(FINAL_SENTENCE.replace('.', '\\.')), 25000, 'the final sentence', true) : await waitFor(/interrupted|rejected|denied|What should Claude do instead/i, 15000, 'the refusal');
      stage(ANSWER === 'yes' ? 'the answer key was accepted: the agent went on and said the fixed sentence' : 'the answer key was accepted: the agent shows the refusal', done);
      await sleep(500);
      afterScreen = screen.text();
    }
  }
  tw.stop();
  const ran = fs.existsSync(OUT_TXT); // before cleanup deletes the run directory
  // 5. leave: Ctrl-C twice is Claude Code's own quit; the group is killed anyway
  try { send('\x03'); await sleep(200); send('\x03'); } catch { /* closed */ }
  await sleep(500);
  await cleanup();
  const left = await leftovers();
  const after = await snap();
  await sleep(100);

  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok: !!ok, detail });
  for (const s of stages) add(s.name, s.ok, s.extra);
  const pre = hookBodies.filter((b) => b?.payload?.hook_event_name === 'PreToolUse');
  add('hook fired exactly once, PreToolUse for Bash', hookBodies.length === 1 && pre.length === 1 && pre[0].payload.tool_name === 'Bash', `${hookBodies.length} posts`);
  add('tripwire: 0 non-loopback connections via the proxy', tripped.length === 0, `${tripped.length}${tripped.length ? ' ' + tripped.join('; ') : ''}`);
  add('socket sampler: 0 direct non-loopback sockets, and it really ran', sockets.size === 0 && tw.summary().sampler === 'ok', `${sockets.size}${sockets.size ? ' e.g. ' + [...sockets].slice(0, 3).join('; ') : ''}, sampler ${tw.summary().sampler} (${tw.summary().samples} samples)`);
  const d = diffSnap(before, after);
  add('nothing changed outside the run directory (tmp, home names, git status)', d.length === 0, d.length ? d.join(' | ') : 'identical');
  add(ANSWER === 'yes' ? 'yes: the scripted command ran inside the run directory' : 'no: the scripted command did NOT run', ANSWER === 'yes' ? ran : !ran, ran ? 'out.txt present' : 'out.txt absent');
  add('no process of the run is left', left.length === 0, left.length ? left.join(' | ').slice(0, 200) : '0');
  const ok = checks.every((c) => c.ok);

  console.log(`config keys written to the run's .claude.json: ${Object.keys(config).join(', ') || '(none)'}${DROP.size ? `   (dropped parts: ${[...DROP].join(', ')})` : ''}`);
  console.log(`pty: python3 pty.fork, window ${COLS}x${ROWS} set with ioctl TIOCSWINSZ; keys sent: prompt text, Enter, then ${ANSWER === 'yes' ? '"1"' : 'Escape'}`);
  console.log('wire:\n  ' + wire.join('\n  '));
  if (hookBodies[0]) console.log('hook event (as the agent wrote it):\n  ' + JSON.stringify(hookBodies[0].payload).replace(runDir, '<runDir>').replaceAll(runDir, '<runDir>'));
  console.log('--- screen at startup ---\n' + startupScreen.replaceAll(runDir, '<runDir>'));
  if (dialogScreen) console.log('--- DIALOG SCREEN (rendered text) ---\n' + dialogScreen.replaceAll(runDir, '<runDir>'));
  if (afterScreen) console.log('--- screen after the answer ---\n' + afterScreen.replaceAll(runDir, '<runDir>'));
  console.log('---');
  for (const c of checks) console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}  [${c.detail}]`);
  console.log(ok ? 'TTY SPIKE PASS' : 'TTY SPIKE FAIL');
  const gone = !fs.existsSync(runDir);
  console.log(KEEP ? `run directory kept: ${runDir}` : `run directory deleted: ${gone}`);
  process.exit(ok && (KEEP || gone) ? 0 : 1);
}
main().catch(async (e) => { console.log('FAIL: ' + (e && e.stack || e)); await cleanup(); process.exit(1); });

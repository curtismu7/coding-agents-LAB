// Preflight: the same checks GET /api/health reports from, plus whether the port is free.
// Prints only pass/fail lines, never the value of a setting. Exit 1 on any failure. Needs no network.
import net from 'node:net';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Optional settings: the one shared file (STANDALONE_ENV, default ~/Development/.env). Only this lab's own key is taken. Read only, never printed.
const { applySharedSettings } = await import(pathToFileURL(path.join(root, 'server/src/settings.js')));
applySharedSettings();

const { runChecks } = await import(pathToFileURL(path.join(root, 'server/src/doctor.js')));
let failed = 0;
const report = (level, name, detail) => { if (level === 'fail') failed++; console.log(`${level.toUpperCase().padEnd(4)}  ${name}: ${detail}`); };
for (const c of await runChecks()) report(c.level, c.id, c.detail);

// Real agents. The default doctor stays CHEAP, because scripts/run.sh runs it before every start: the socket sampler, claude's version and python3's pty (each a short probe,
// cached by the server code). The whole chain (stand-in model, the real claude, the lab hook, the tripwire, the leave-no-trace check) is the SPIKE: it takes up to a minute and a half,
// so it runs only on request:  npm run doctor:real-agent  (node scripts/doctor.mjs --real-agent-spike).
// claude is the person's own program, not the lab's: an out-of-range version, a missing python3 or a failed spike is a loud WARNING (INFO level, exit code unchanged), and only the
// lab-owned checks above can FAIL the doctor.
const wantSpike = process.argv.includes('--real-agent-spike');
const { resolveClaude, claudeVersion, TESTED_RANGE } = await import(pathToFileURL(path.join(root, 'server/src/realAgent/claudeRunner.js')));
const { pythonUsable, resolvePython } = await import(pathToFileURL(path.join(root, 'server/src/realAgent/terminalSession.js')));
// The socket sampler the tripwire relies on (ps + lsof). Without it a real-agent run can only say "only the proxy was checked": a warning, not a failure.
const { createTripwire } = await import(pathToFileURL(path.join(root, 'server/src/realAgent/tripwire.js')));
{
  const tw = createTripwire(); tw.watch(process.pid);
  for (let i = 0; i < 12 && tw.summary().samples < 1; i += 1) await new Promise((r) => setTimeout(r, 250));
  tw.stop();
  const sm = tw.summary();
  if (sm.sampler === 'ok') report('pass', 'socket-sampler', `ps and lsof work here (${sm.samples} samples): a real-agent run can prove that no socket left this machine`);
  else report('info', 'socket-sampler', 'WARNING: ps or lsof did not run here, so a real-agent run will say "socket check unavailable: only the proxy was checked" instead of claiming 0 connections');
}
const claude = resolveClaude(process.env);
if (!claude) report('info', 'real-agent', 'skipped: claude is not installed (not on PATH, CODING_AGENTS_LAB_CLAUDE_BIN not set). Real agents are host-run only; the simulated agents and Mock need none.');
else {
  // The doctor gives each probe its own SHORT limit: a hung claude or python3 must not hold up every start (run.sh runs this). A probe that does not answer in time is a note, not a failure.
  const PROBE_MS = 3000;
  const version = await claudeVersion(claude, { timeoutMs: PROBE_MS });
  const py = resolvePython(process.env);
  const pyOk = await pythonUsable(py, { timeoutMs: PROBE_MS });
  if (!version) report('info', 'real-agent', `claude --version gave no answer within ${PROBE_MS / 1000} s (slow, hung or unreadable): skipped. "Claude Code (real program)" on the Agent tab probes again when you use it`);
  else if (!TESTED_RANGE.test(version)) report('info', 'real-agent', `WARNING: claude ${version} is outside the tested range 2.1.x: the stand-in model and hook wiring were proven on 2.1.x only, so "Claude Code (real program)" on the Agent tab will refuse it (everything else is unaffected)`);
  else if (!py) report('info', 'real-agent', `WARNING: claude ${version} is fine, but python3 is not on the PATH, so the real terminal is off (the headless runner and the tests still work)`);
  else if (!pyOk) report('info', 'real-agent', `WARNING: claude ${version} is fine, but python3 could not import pty within ${PROBE_MS / 1000} s (missing, slow or hung), so the real terminal is off (the headless runner and the tests still work)`);
  else report('pass', 'real-agent', `claude ${version} is in the tested range and python3 pty works; the full spike is opt-in: npm run doctor:real-agent`);
  if (wantSpike && version && TESTED_RANGE.test(version)) {
    const out = await new Promise((resolve) => {
      const child = spawn(process.execPath, [path.join(root, 'scripts/spike-claude.mjs')], { env: { PATH: process.env.PATH, SPIKE_CLAUDE_BIN: claude }, stdio: ['ignore', 'pipe', 'pipe'] });
      let text = ''; const t = setTimeout(() => child.kill('SIGKILL'), 90_000);
      child.stdout.on('data', (d) => { text += d; }); child.stderr.on('data', (d) => { text += d; });
      child.on('close', (code) => { clearTimeout(t); resolve({ code, text }); });
    });
    const failedLines = out.text.split('\n').filter((l) => l.startsWith('FAIL')).map((l) => l.slice(0, 120));
    if (out.code === 0) report('pass', 'real-agent-spike', `claude ${version}: the stand-in model, the real agent, the lab hook (fired once, PreToolUse), the tripwire (0 outbound) and the leave-no-trace check all passed`);
    else if (out.code === 3) report('info', 'real-agent-spike', 'skipped: the spike found no claude');
    else report('info', 'real-agent-spike', `WARNING: claude ${version}: the spike failed (exit ${out.code}), so real agents will not run here. ${failedLines.join(' | ') || out.text.slice(-200)}`);
  } else report('info', 'real-agent-spike', 'not run (opt-in: npm run doctor:real-agent)');
}

const port = Number(process.env.PORT) || 7150;
await new Promise((resolve) => {
  const s = net.createServer();
  s.once('error', (e) => { report('fail', 'port-free', `${port} is not free (${e.code}). Set PORT in .env to a free port in 7150-7199`); resolve(); });
  s.listen(port, '127.0.0.1', () => s.close(() => { report('pass', 'port-free', `${port} is free`); resolve(); }));
});
process.exit(failed ? 1 : 0);

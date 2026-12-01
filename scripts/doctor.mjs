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

// Real agents (Live and Real): run the headless spike, the whole chain once (stand-in model, the real claude, the lab hook, the tripwire, the leave-no-trace check).
// Skipped, with the reason, when claude is not installed here. claude is the person's own program, not the lab's: an out-of-range version or a failed spike is a loud WARNING
// (INFO level, exit code unchanged), and only the lab-owned checks above can FAIL the doctor.
const { resolveClaude, claudeVersion, TESTED_RANGE } = await import(pathToFileURL(path.join(root, 'server/src/realAgent/claudeRunner.js')));
// The socket sampler the tripwire relies on (ps + lsof). Without it a real-agent run can only say "only the proxy was checked": a warning, not a failure.
const { createTripwire } = await import(pathToFileURL(path.join(root, 'server/src/realAgent/tripwire.js')));
{
  const tw = createTripwire(); tw.watch(process.pid);
  await new Promise((r) => setTimeout(r, 1200)); tw.stop();
  const sm = tw.summary();
  if (sm.sampler === 'ok') report('pass', 'socket-sampler', `ps and lsof work here (${sm.samples} samples): a real-agent run can prove that no socket left this machine`);
  else report('info', 'socket-sampler', 'WARNING: ps or lsof did not run here, so a real-agent run will say "socket check unavailable: only the proxy was checked" instead of claiming 0 connections');
}
const claude = resolveClaude(process.env);
if (!claude) report('info', 'real-agent-spike', 'skipped: claude is not installed (not on PATH, CODING_AGENTS_LAB_CLAUDE_BIN not set). Real agents are host-run only; the simulated agents and Mock need none.');
else {
  const version = await claudeVersion(claude);
  if (!version || !TESTED_RANGE.test(version)) report('info', 'real-agent-spike', `WARNING: claude ${version ?? '(no version)'} is outside the tested range 2.1.x: the stand-in model and hook wiring were proven on 2.1.x only, so the Real agent tab will refuse it (everything else is unaffected)`);
  else {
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
  }
}

const port = Number(process.env.PORT) || 7150;
await new Promise((resolve) => {
  const s = net.createServer();
  s.once('error', (e) => { report('fail', 'port-free', `${port} is not free (${e.code}). Set PORT in .env to a free port in 7150-7199`); resolve(); });
  s.listen(port, '127.0.0.1', () => s.close(() => { report('pass', 'port-free', `${port} is free`); resolve(); }));
});
process.exit(failed ? 1 : 0);

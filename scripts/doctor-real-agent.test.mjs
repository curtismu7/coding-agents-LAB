// The default doctor is a preflight that scripts/run.sh runs before EVERY start, so it must stay cheap: the real-agent part is a few short probes. The whole spike (up to 90 s) is opt-in.
import '../server/test/isolate.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const run = (env, args = []) => new Promise((resolve) => { const t0 = Date.now(); execFile(process.execPath, [path.join(root, 'scripts/doctor.mjs'), ...args], { env, timeout: 60000 }, (e, out) => resolve({ out: String(out), ms: Date.now() - t0 })); });

test('the default doctor does not run the spike: it prints the cheap real-agent checks and says the spike is opt-in, quickly', async () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'doctor-fake-'));
  // a claude whose spike would hang for a minute: if the default doctor ran it, this test would take that long
  fs.writeFileSync(path.join(dir, 'claude'), "#!/usr/bin/env node\nif (process.argv.includes('--version')) console.log('2.1.777 (Claude Code)'); else setTimeout(() => {}, 60000);\n", { mode: 0o755 });
  try {
    const r = await run({ PATH: process.env.PATH, CODING_AGENTS_LAB_CLAUDE_BIN: path.join(dir, 'claude'), STANDALONE_ENV: '/nonexistent/none.env', PORT: '7193' });
    assert.ok(r.ms < 30000, `${r.ms} ms`);
    assert.match(r.out, /real-agent: claude 2\.1\.777 is in the tested range/);
    assert.match(r.out, /real-agent-spike: not run \(opt-in: npm run doctor:real-agent\)/);
    assert.doesNotMatch(r.out, /PASS\s+real-agent-spike|SPIKE/);
    assert.match(r.out, /socket-sampler/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the spike has its own script, the doctor header says so, and run.sh still runs the cheap doctor', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['doctor:real-agent'], 'node scripts/doctor.mjs --real-agent-spike');
  assert.equal(pkg.scripts.doctor, 'node scripts/doctor.mjs');
  const doc = fs.readFileSync(path.join(root, 'scripts/doctor.mjs'), 'utf8');
  assert.match(doc, /stays CHEAP, because scripts\/run\.sh runs it before every start/);
  assert.match(doc, /wantSpike = process\.argv\.includes\('--real-agent-spike'\)/);
  assert.match(fs.readFileSync(path.join(root, 'scripts/run.sh'), 'utf8'), /npm run doctor\n/);
});

test('review 6.6: a claude whose --version hangs makes the default doctor say "no answer, skipped" as INFO within seconds, never FAIL and never a 15 s wait', async () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'doctor-fake-'));
  fs.writeFileSync(path.join(dir, 'claude'), "#!/usr/bin/env node\nsetTimeout(() => {}, 60000);\n", { mode: 0o755 }); // hangs on every call, --version included
  try {
    const r = await run({ PATH: process.env.PATH, CODING_AGENTS_LAB_CLAUDE_BIN: path.join(dir, 'claude'), STANDALONE_ENV: '/nonexistent/none.env', PORT: '7194' });
    assert.ok(r.ms < 12000, `${r.ms} ms: the probe's own short limit was not used`);
    assert.match(r.out, /INFO\s+real-agent: claude --version gave no answer within 3 s .*skipped/);
    assert.doesNotMatch(r.out, /FAIL\s+real-agent/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

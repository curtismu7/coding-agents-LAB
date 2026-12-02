// The lab NEVER writes a person's own agent configuration or settings (home folder, /Library, /etc). The only thing it writes is a real-agent run's own per-run
// configuration, inside the throwaway os.tmpdir()/coding-agents-lab-run-* folder, through server/src/realAgent/runDir.js. Generated configuration is displayed and
// downloadable text only. This pins all of that in the source.
import './isolate.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const files = (dir) => fs.readdirSync(path.join(root, dir), { recursive: true }).filter((f) => /\.(m?js|jsx)$/.test(f) && !/node_modules|dist|\.test\./.test(f)).map((f) => path.join(dir, f));
const WRITE = /\b(writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream|mkdir|mkdirSync|rm|rmSync|unlink|unlinkSync|rename|renameSync|copyFile|copyFileSync|cp|cpSync|chmod|chmodSync|symlink|truncate|writeSync|openSync)\s*\(/;

// Real agents (spec 2026-11-30) need ONE place that writes: a throwaway run directory under os.tmpdir(). Everything else stays write-free.
const RUN_DIR_MODULE = 'server/src/realAgent/runDir.js';

test('no write outside the run directory: only runDir.js writes, and the hook writes nothing', () => {
  const hits = [];
  for (const f of [...files('server/src'), ...files('hooks')]) {
    if (f === RUN_DIR_MODULE) continue;
    const m = WRITE.exec(fs.readFileSync(path.join(root, f), 'utf8')); if (m) hits.push(`${f}: ${m[0]}`);
  }
  assert.deepEqual(hits, []);
});

test('runDir.js writes only inside os.tmpdir()/coding-agents-lab-run-*: every write goes through inside() or is the mkdtemp/rm of the directory itself', () => {
  const t = fs.readFileSync(path.join(root, RUN_DIR_MODULE), 'utf8');
  assert.ok(t.includes("RUN_PREFIX = 'coding-agents-lab-run-'") && t.includes('os.tmpdir()'));
  assert.ok(!/homedir|process\.env\.HOME|\/Library|\/etc\//.test(t));
  const bad = t.split('\n').filter((l) => !l.trim().startsWith('//') && WRITE.test(l) && !/inside\(|mkdtemp|chmodSync\(dir|rmSync\((dir|full)|api\.mkdir\(/.test(l));
  assert.deepEqual(bad, []);
  // the sweep only removes our own prefix, real directories, mode 700
  assert.ok(t.includes('n.startsWith(RUN_PREFIX)') && t.includes('0o700') && t.includes('isSymbolicLink()'));
});

test('the repo scripts that write files write only inside the repo: they name no home directory, /Library or /etc', () => {
  const hits = [];
  for (const f of files('scripts')) {
    // The two spike scripts write only into a mkdtemp directory under os.tmpdir() (their own run directory, deleted at the end). They name the home
    // folder only to find the claude program and to list its top-level names for the leave-no-trace check; they never write there.
    if (/scripts\/spike-claude(-tty)?\.mjs$/.test(f)) { const t = fs.readFileSync(path.join(root, f), 'utf8'); assert.match(t, /mkdtempSync\(path\.join\(os\.tmpdir\(\), 'coding-agents-lab-run-'/); continue; }
    const t = fs.readFileSync(path.join(root, f), 'utf8');
    if (!WRITE.test(t)) continue; // a script that cannot write may read the shared settings file (doctor.mjs)
    for (const bad of ['homedir', 'process.env.HOME', "'/Library", '"/Library', "'/etc/", '"/etc/', '~/']) if (t.includes(bad)) hits.push(`${f}: ${bad}`);
  }
  assert.deepEqual(hits, []);
});

test('the only home-directory touch in the server is reading the optional shared settings file', () => {
  const t = fs.readFileSync(path.join(root, 'server/src/settings.js'), 'utf8');
  assert.equal((t.match(/homedir\(\)/g) || []).length, 1);
  assert.ok(t.includes('readFileSync(') && t.includes('parseEnv('));
  // sharedEnv.js reads the same shared file for the Real-mode keys (same rule: values never returned or logged).
  const s = fs.readFileSync(path.join(root, 'server/src/sharedEnv.js'), 'utf8');
  assert.equal((s.match(/homedir\(\)/g) || []).length, 1);
  assert.ok(s.includes('readFileSync(') && s.includes('parseEnv('));
  for (const f of files('server/src')) if (!f.endsWith('settings.js') && !f.endsWith('sharedEnv.js')) assert.ok(!/homedir|process\.env\.HOME/.test(fs.readFileSync(path.join(root, f), 'utf8')), f);
});

test('the Web UI offers the generated text as a download of text, and posts nothing that could install it', () => {
  const t = fs.readdirSync(path.join(root, 'web/src/components')).map((f) => fs.readFileSync(path.join(root, 'web/src/components', f), 'utf8')).join('\n');
  assert.ok(t.includes('download='));
  assert.ok(!/showSaveFilePicker|showDirectoryPicker|navigator\.storage\.getDirectory/.test(t));
});

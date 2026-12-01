// The ONE module of the server that writes to disk, and only inside a throwaway run directory under the OS temp folder:
// os.tmpdir()/coding-agents-lab-run-<pid>-<random> (mode 700). Every write goes through inside(), which refuses a path that leaves the run directory.
// The directory is deleted after the run, after a crash (the runner's finally), and by sweepRunDirs() when the server starts.
// A test (nowrite.test.js) pins that no other file of the server or the hook writes anything.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const RUN_PREFIX = 'coding-agents-lab-run-';
const OWNED = /^coding-agents-lab-run-(\d+)-/;
const STALE_MS = 10 * 60 * 1000; // a directory with no live owner is removed when it is also this old (or when its owner pid is gone)

export function createRunDir() {
  const base = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(base, `${RUN_PREFIX}${process.pid}-`));
  fs.chmodSync(dir, 0o700);
  const inside = (rel) => {
    const full = path.resolve(dir, rel);
    if (full !== dir && !full.startsWith(dir + path.sep)) throw new Error('refused: path outside the run directory');
    return full;
  };
  const api = {
    dir,
    project: inside('project'),
    tmp: inside('tmp'),
    inside,
    mkdir(rel) { fs.mkdirSync(inside(rel), { recursive: true, mode: 0o700 }); },
    put(rel, text, mode = 0o600) { fs.mkdirSync(path.dirname(inside(rel)), { recursive: true, mode: 0o700 }); fs.writeFileSync(inside(rel), text, { mode }); },
    read(rel) { try { return fs.readFileSync(inside(rel), 'utf8'); } catch { return null; } },
    exists(rel) { return fs.existsSync(inside(rel)); },
    // A process that was just killed can still be writing for a moment, so the removal retries; it never throws (the caller must always go on to free its slot).
    remove() { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); } catch { /* checked below */ } return !fs.existsSync(dir); },
  };
  api.mkdir('project'); api.mkdir('tmp');
  return api;
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

// Removes run directories nobody owns any more. Returns the names removed. Only real directories made by this lab: our prefix, a directory (not a link),
// mode 700, owned by this user.
export function sweepRunDirs({ now = Date.now(), base = fs.realpathSync(os.tmpdir()) } = {}) {
  const removed = [];
  let names = [];
  try { names = fs.readdirSync(base); } catch { return removed; }
  for (const n of names) {
    if (!n.startsWith(RUN_PREFIX)) continue;
    const full = path.join(base, n);
    try {
      const st = fs.lstatSync(full);
      if (!st.isDirectory() || st.isSymbolicLink() || (st.mode & 0o777) !== 0o700 || (process.getuid && st.uid !== process.getuid())) continue;
      // Only this exact shape names an owner: coding-agents-lab-run-<pid>-<random>. Any other name (the spike scripts use a random suffix that can start with digits) is ownerless and goes by age.
      const pid = Number((OWNED.exec(n) || [])[1]);
      const owned = Number.isInteger(pid) && pid > 0;
      const dead = owned ? !alive(pid) : now - st.mtimeMs > STALE_MS;
      if (!dead) continue;
      fs.rmSync(full, { recursive: true, force: true });
      removed.push(n);
    } catch { /* gone or not ours */ }
  }
  return removed;
}

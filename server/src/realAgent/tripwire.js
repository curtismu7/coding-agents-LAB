// The tripwire: proof that a real agent's run sent nothing out. The child gets HTTPS_PROXY/HTTP_PROXY pointing at a loopback proxy that records every
// CONNECT or request and always refuses it (nothing is ever forwarded), and a socket sampler lists the child process group's connected sockets every
// 250 ms with lsof, ASYNC and one at a time (a blocking helper starved the stub and gateway servers in the spike). A non-loopback destination is a hit.
// Accepted by the owner for criterion 5 (2026-11-30): a very short direct socket could slip between samples.
// The sampler must not fail open: it counts the samples that really ran (`sampler: 'ok'`), and a run in which none did (no ps or lsof, a timeout, an error) says
// `sampler: 'unavailable'`, so the answer never claims "0 sockets" from a check that did not happen. The proxy half is unaffected.
import http from 'node:http';
import { spawn } from 'node:child_process';

export const isLoopbackName = (h) => {
  const x = String(h).replace(/:\d+$/, '').replace(/^\[(.*)\]$/, '$1').toLowerCase();
  return x === 'localhost' || x === '::1' || /^127(\.\d{1,3}){3}$/.test(x) || String(h).startsWith('[::1]');
};

// Runs one helper to its end, ASYNC (a blocking helper starved the servers once). Resolves { out, ok }: ok is false when the helper could not start, was killed
// for taking too long, or ended with a status other than the ones that mean "ran" (0, and for lsof 1 = nothing found).
function runText(cmd, args, { ms = 2000, okCodes = [0] } = {}) {
  return new Promise((resolve) => {
    let p;
    try { p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'] }); } catch { resolve({ out: '', ok: false }); return; }
    let out = ''; let timedOut = false; let failed = false;
    const kill = setTimeout(() => { timedOut = true; try { p.kill('SIGKILL'); } catch { /* gone */ } }, ms);
    p.stdout.on('data', (d) => { out += d; });
    p.on('error', () => { failed = true; clearTimeout(kill); resolve({ out, ok: false }); });
    p.on('close', (code) => { clearTimeout(kill); resolve({ out, ok: !failed && !timedOut && okCodes.includes(code) }); });
  });
}
export const parsePs = (text) => String(text).split('\n').map((l) => l.trim().split(/\s+/).map(Number)).filter((r) => r.length === 3 && r.every(Number.isInteger)).map(([pid, ppid, pgid]) => ({ pid, ppid, pgid }));
// The pids to sample for a run rooted at `root`: the root, all its descendants, and every process in a group that one of them leads or belongs to.
export function watchedPids(rows, root) {
  const set = new Set([root]);
  for (let grew = true; grew;) { grew = false; for (const r of rows) if (!set.has(r.pid) && set.has(r.ppid)) { set.add(r.pid); grew = true; } }
  const groups = new Set(rows.filter((r) => set.has(r.pid)).map((r) => r.pgid));
  groups.delete(0); groups.delete(1);
  for (const r of rows) if (groups.has(r.pgid)) set.add(r.pid);
  return set;
}

export function createTripwire() {
  const hits = []; const loopbackAsks = []; const sockets = new Set();
  const note = (what) => (isLoopbackName(what.split(' ').pop()) ? loopbackAsks : hits).push(what);
  const server = http.createServer((req, res) => {
    let host = req.headers.host; try { host = new URL(req.url).host || host; } catch { /* relative */ }
    note(`${req.method} ${host}`); res.writeHead(403); res.end('tripwire');
  });
  // A client can reset a socket at any moment (after the 403, or before it): an 'error' with no listener would crash the whole lab server, so every socket gets one.
  server.on('connection', (sk) => sk.on('error', () => {}));
  server.on('clientError', (_e, sk) => { try { sk.destroy(); } catch { /* gone */ } });
  server.on('connect', (req, sock) => { sock.on('error', () => {}); note(`CONNECT ${req.url}`); try { sock.end('HTTP/1.1 403 Forbidden\r\n\r\n'); } catch { /* reset */ } });
  let timer = null; let sampling = false; let pid = null; let okSamples = 0;
  const sample = async () => {
    const root = pid; // read once: stop() clears `pid` while a sample is in flight, and an empty pid list would make lsof list EVERY socket on the machine
    if (!root || sampling) return;
    sampling = true;
    try {
      // The agent may not be in the watched process's group (the pty bridge puts it in its own session), so walk the process TREE from the watched pid and add every
      // process that shares a group with one of them, then ask lsof about exactly those pids.
      const psRun = await runText('ps', ['-axo', 'pid=,ppid=,pgid=']);
      const rows = parsePs(psRun.out);
      if (!psRun.ok || !rows.length) return; // no process list: this sample did not happen
      const list = [...watchedPids(rows, root)];
      if (!list.length || !list.every(Number.isInteger)) return;
      const lsofRun = await runText('lsof', ['-nP', '-i', '-a', '-p', list.join(','), '-F', 'pcn'], { okCodes: [0, 1] }); // lsof ends 1 when nothing matches: that is a sample too
      if (!lsofRun.ok) return;
      if (pid !== root) return; // stopped while this sample ran: its answer no longer counts
      okSamples += 1;
      let owner = '';
      for (const line of lsofRun.out.split('\n')) {
        if (line.startsWith('p')) owner = `pid ${line.slice(1)}`; else if (line.startsWith('c')) owner += ` ${line.slice(1)}`;
        if (!line.startsWith('n')) continue;
        const m = /->(.+)$/.exec(line.slice(1)); // a connected (or connecting) socket has local->remote
        if (m && !isLoopbackName(m[1])) sockets.add(`${line.slice(1)} [${owner}]`);
      }
    } finally { sampling = false; }
  };
  return {
    server, hits, loopbackAsks, sockets,
    watch(childPid) { pid = childPid; timer = setInterval(sample, 250); timer.unref?.(); sample(); },
    stop() { clearInterval(timer); pid = null; },
    summary() { return { nonLoopback: hits.length + sockets.size, proxyHits: [...hits], sockets: [...sockets], loopbackViaProxy: loopbackAsks.length, sampler: okSamples > 0 ? 'ok' : 'unavailable', samples: okSamples }; },
  };
}

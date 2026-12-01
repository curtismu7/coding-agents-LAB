// The tripwire: proof that a real agent's run sent nothing out. The child gets HTTPS_PROXY/HTTP_PROXY pointing at a loopback proxy that records every
// CONNECT or request and always refuses it (nothing is ever forwarded), and a socket sampler lists the child process group's connected sockets every
// 250 ms with lsof, ASYNC and one at a time (a blocking helper starved the stub and gateway servers in the spike). A non-loopback destination is a hit.
// Accepted by the owner for criterion 5 (2026-11-30): a very short direct socket could slip between samples.
import http from 'node:http';
import { spawn } from 'node:child_process';

export const isLoopbackName = (h) => {
  const x = String(h).replace(/:\d+$/, '').replace(/^\[(.*)\]$/, '$1').toLowerCase();
  return x === 'localhost' || x === '::1' || /^127(\.\d{1,3}){3}$/.test(x) || String(h).startsWith('[::1]');
};

export function createTripwire() {
  const hits = []; const loopbackAsks = []; const sockets = new Set();
  const note = (what) => (isLoopbackName(what.split(' ').pop()) ? loopbackAsks : hits).push(what);
  const server = http.createServer((req, res) => {
    let host = req.headers.host; try { host = new URL(req.url).host || host; } catch { /* relative */ }
    note(`${req.method} ${host}`); res.writeHead(403); res.end('tripwire');
  });
  server.on('connect', (req, sock) => { note(`CONNECT ${req.url}`); sock.end('HTTP/1.1 403 Forbidden\r\n\r\n'); });
  let timer = null; let sampling = false; let pid = null;
  const sample = () => {
    if (!pid || sampling) return;
    sampling = true;
    const p = spawn('lsof', ['-nP', '-i', '-a', '-g', String(pid), '-F', 'n'], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    const kill = setTimeout(() => { try { p.kill('SIGKILL'); } catch { /* gone */ } }, 2000);
    p.stdout.on('data', (d) => { out += d; });
    const done = () => {
      clearTimeout(kill); sampling = false;
      for (const line of out.split('\n')) {
        if (!line.startsWith('n')) continue;
        const m = /->(.+)$/.exec(line.slice(1));
        if (m && !isLoopbackName(m[1])) sockets.add(line.slice(1));
      }
    };
    p.on('close', done); p.on('error', done);
  };
  return {
    server, hits, loopbackAsks, sockets,
    watch(childPid) { pid = childPid; timer = setInterval(sample, 250); timer.unref?.(); },
    stop() { clearInterval(timer); pid = null; },
    summary() { return { nonLoopback: hits.length + sockets.size, proxyHits: [...hits], sockets: [...sockets], loopbackViaProxy: loopbackAsks.length }; },
  };
}

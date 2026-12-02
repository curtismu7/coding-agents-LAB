// Small timing helpers for the real-agent code.

// Waits for `promise`, but at most `ms`; the timer is ALWAYS cleared (an uncleared one keeps the process, and a test run, alive for its full length).
export async function boundedWait(promise, ms) {
  let timer;
  try { return await Promise.race([promise, new Promise((resolve) => { timer = setTimeout(resolve, ms); })]); } finally { clearTimeout(timer); }
}

// Registers every server in `registry` BEFORE it listens, then listens on all of them and waits for every one to settle, so that when one fails (a port in use) the others are
// already registered and the caller's cleanup closes them. Resolves to the ports in order; rejects with the first error, after all have settled.
export async function listenAll(registry, servers, ports = servers.map(() => 0)) {
  for (const s of servers) registry.push(s);
  const results = await Promise.allSettled(servers.map((srv, i) => new Promise((resolve, reject) => { srv.once('error', reject); srv.listen(ports[i], '127.0.0.1', () => resolve(srv.address().port)); })));
  const bad = results.find((r) => r.status === 'rejected');
  if (bad) throw bad.reason;
  return results.map((r) => r.value);
}

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// A separate Node process (not a recursive node:test runner) installs this before app.js and live.js are imported.
// process.getBuiltinModule gives the controlled replacement its harmless stand-in child, not the Live hook.
registerHooks({ load(url, context, nextLoad) {
  if (url !== 'node:child_process') return nextLoad(url, context);
  return { format: 'module', shortCircuit: true, source: `
    const original = process.getBuiltinModule('node:child_process').spawn;
    export default { ...process.getBuiltinModule('node:child_process'), spawn };
    export function spawn(command, args, options) {
      globalThis.__mockSpawnCalls += 1;
      return original(process.execPath, ['-e', \`
        let input = '';
        process.stdin.on('data', (chunk) => { input += chunk; });
        process.stdin.on('end', () => {
          process.stdout.write('{ "SPAWN-SENTINEL": true }');
          process.exitCode = 42;
        });
      \`], options);
    }
  ` };
} });
globalThis.__mockSpawnCalls = 0;
const scenarios = ['secret-prompt', 'destructive-shell', 'shell-chain', 'sensitive-read', 'mcp-unlisted', 'hidden-instructions', 'benign'];
const { withServer, post } = await import('./helpers.js');
try {
  await withServer(async (url) => {
    for (const scenario of scenarios) {
      const r = await post(url, '/api/evaluate', { mode: 'mock', agent: 'cursor', scenario });
      assert.equal(r.status, 200, `${scenario}: ${await r.text()}`);
    }
    assert.equal(globalThis.__mockSpawnCalls, 0, 'no Mock request may reach the named spawn binding used by live.js');
    const r = await post(url, '/api/evaluate', { mode: 'live', agent: 'claude-code', scenario: 'secret-prompt' });
    const body = await r.json();
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(body.error, 'live_failed');
    assert.equal(body.detail, 'the hook script failed (exit 42)', 'the sentinel child ran; the real hook did not answer');
    assert.equal(globalThis.__mockSpawnCalls, 1, 'the seam observes the Live hook spawn, so a Mock spawn would also be seen');
    console.log('observed spawn call for the live sentinel');
    // The SERVER enforces the rule, not the page: while the lab is in Mock, a direct POST that says live or real starts no agent and spawns nothing at all (not even claude --version)
    // (this server opened in Mock; the real-agent routes sit behind the same source the header's toggle switches)
    const before = globalThis.__mockSpawnCalls;
    for (const route of ['/api/real-agent/run', '/api/real-agent/terminal']) for (const mode of ['live', 'real']) {
      const rr = await post(url, route, { agent: 'claude-code', scenario: 'benign', mode }); const bb = await rr.json();
      assert.equal(rr.status, 409, `${route} ${mode}`); assert.equal(bb.error, 'mock_never_spawns');
    }
    assert.equal(globalThis.__mockSpawnCalls, before, 'no real-agent request may spawn anything while the lab is in Mock');
    // The read-only status route is no exception: the page asks it on load, and in Mock it must answer with a fixed line and probe nothing (no claude --version, no python3 probe).
    const st = await fetch(`${url}/api/real-agent/status`); const sb = await st.json();
    assert.equal(st.status, 200); assert.equal(sb.agents[0].available, false); assert.equal(sb.agents[0].reason, 'mock');
    assert.equal(globalThis.__mockSpawnCalls, before, 'the status route spawned something while the lab is in Mock');
  });
} finally {
  delete globalThis.__mockSpawnCalls;
}

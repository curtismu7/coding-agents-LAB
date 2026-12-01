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
  });
} finally {
  delete globalThis.__mockSpawnCalls;
}

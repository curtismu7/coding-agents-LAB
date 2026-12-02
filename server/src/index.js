import { installNetguard } from './netguard.js';
import { startHttpServer, createApp } from './app.js';
import { allPassed, runChecks } from './doctor.js';
import { assertBindAllowed, bindHost, resolvePort } from './safety.js';
import { modeFrom } from './config.js';
import { applySharedSettings } from './settings.js';
import { aiGuardConfig, netguardAllowlist } from './aiguard.js';
import { sweepRunDirs } from './realAgent/runDir.js';
import { boundedWait } from './realAgent/wait.js';
import { claudeChatConfig, claudeNetguardAllowlist } from './claudeChat.js';

applySharedSettings(); // the one shared settings file, before the allowlist is computed from it

// The Real gateway host, and the fixed Claude API host only with its owner-set key; everything else is refused.
installNetguard([...new Set([...netguardAllowlist(), ...claudeNetguardAllowlist()])]);

const checks = await runChecks();
if (!allPassed(checks)) {
  for (const c of checks.filter((x) => x.level === 'fail')) console.error(`[coding-agents-lab] refusing to start: ${c.id}: ${c.detail}`);
  process.exit(1);
}
const mode = modeFrom(process.env); // refuses anything but mock or real (an old live opens mock)
const host = assertBindAllowed(bindHost(), process.env);
sweepRunDirs(); // run directories a crashed server left behind
const app = createApp();
// A real agent never outlives the server: on a signal wait (at most 4 s) until every agent is gone and its folder removed, then exit; at exit itself, do it synchronously.
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { boundedWait(app.locals.realAgent.shutdown(), 4000).finally(() => process.exit(0)); });
process.on('exit', () => app.locals.realAgent.shutdownSync());
const { url } = await startHttpServer({ port: resolvePort(), host, app });
const outbound = [claudeChatConfig().configured ? 'Claude API replies enabled for api.anthropic.com' : '', aiGuardConfig().configured ? `your AI Gateway at ${aiGuardConfig().url.replace(/\/jsonrpc$/i, '')} (Real)` : ''].filter(Boolean).join('; ');
console.log(`[coding-agents-lab] simulated lab at ${url} (opens in ${mode} mode; loopback${outbound ? `, ${outbound}` : ', no outbound network'})`);
console.log(`[coding-agents-lab] health: ${url}api/health`);

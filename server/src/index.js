import { installNetguard } from './netguard.js';
import { startHttpServer, createApp } from './app.js';
import { allPassed, runChecks } from './doctor.js';
import { assertBindAllowed, bindHost, resolvePort } from './safety.js';
import { modeFrom } from './config.js';
import { applySharedSettings } from './settings.js';
import { aiGuardConfig, realNotConfiguredReason, realStateOf } from './aiguard.js';
import { sweepRunDirs } from './realAgent/runDir.js';
import { boundedWait } from './realAgent/wait.js';
import { claudeChatConfig, claudeNetguardAllowlist } from './claudeChat.js';

applySharedSettings(); // the one shared settings file, before the allowlist is computed from it

// The gateway settings are read ONCE, here: the network guard below is built from them, so the state the lab runs is always the one the guard allows. Changing them needs a restart.
// Re-reading them per request would offer a gateway the guard blocks, and with FailClosed off every action would proceed unjudged.
const gateway = Object.freeze(aiGuardConfig());
// The Real gateway host, and the fixed Claude API host only with its owner-set key; everything else is refused.
installNetguard([...new Set([...(gateway.host ? [gateway.host] : []), ...claudeNetguardAllowlist()])]);

const checks = await runChecks();
if (!allPassed(checks)) {
  for (const c of checks.filter((x) => x.level === 'fail')) console.error(`[coding-agents-lab] refusing to start: ${c.id}: ${c.detail}`);
  process.exit(1);
}
const mode = modeFrom(process.env); // refuses anything but mock or real (an old live opens mock)
const host = assertBindAllowed(bindHost(), process.env);
sweepRunDirs(); // run directories a crashed server left behind
const app = createApp({ gatewayConfig: () => gateway });
// A real agent never outlives the server: on a signal wait (at most 4 s) until every agent is gone and its folder removed, then exit; at exit itself, do it synchronously.
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { boundedWait(app.locals.realAgent.shutdown(), 4000).finally(() => process.exit(0)); });
process.on('exit', () => app.locals.realAgent.shutdownSync());
const { url } = await startHttpServer({ port: resolvePort(), host, app });
const outbound = [claudeChatConfig().configured ? 'Claude API replies enabled for api.anthropic.com' : '', gateway.configured ? `your AI Gateway at ${gateway.url.replace(/\/jsonrpc$/i, '')} (Real)` : ''].filter(Boolean).join('; ');
const blocked = mode === 'real' && realStateOf(gateway) === 'blocked'; // asked to open in Real with only one setting: it opens in Mock, and says why
console.log(`[coding-agents-lab] simulated lab at ${url} (opens in ${blocked ? 'mock' : mode} mode; loopback${outbound ? `, ${outbound}` : ', no outbound network'})`);
if (blocked) console.log(`[coding-agents-lab] ${realNotConfiguredReason(gateway)}`);
console.log(`[coding-agents-lab] health: ${url}api/health`);

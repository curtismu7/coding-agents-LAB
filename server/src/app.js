// One Express app. /api = health, info, story, evaluate, hook, config, audit, gaps, diagram, API chat and reset. Server state per
// workspace id (X-Workspace) is the audit trail and the recorded gateway gaps, so one visitor's Reset never touches another's. The
// inbound listener is loopback-only. Outbound calls stay off in Mock and Real offline; optional owner-set Real (your AI Gateway) and API chat use
// their fixed allowlisted upstreams. Loopback Host check and same-origin writes on everything. Serves web/dist when it exists.
//
// The edge follows shared-masker's docs/EXPRESS-RECIPE.md, in this order: Host check, same-origin writes, response mask (every res.json
// goes through maskDeep, values AND keys), 415 for a charset other than utf-8, 405 with Allow from ONE route table, body parsing, the
// workspace rule (a credential-looking id is a 400 before any state exists), the routes, static files, the page shell for PAGE ADDRESSES
// only, a final JSON 404 and a catch-all error handler. Nothing the visitor typed is ever put into a status, a code or a log line.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { hostCheck, sameOriginWrites } from './safety.js';
import { createHealth } from './health.js';
import { loadCast, verticalFrom } from './cast.js';
import { MODES, RETIRED_NOTE, defaultMode, modeOf, retiredMode } from './config.js';
import { buildStory } from './story.js';
import { DIAGRAM_NAMES, buildDiagram } from './diagramData.js';
import { InputError } from './errors.js';
import { defaultConfig, generateAll, validateConfig } from './codingConfig.js';
import { MOCK_TABLE } from './mockTable.js';
import { shelfInfo } from './shelfLink.js';
import { maskDeep, maskText } from './mask.js';
import { buildMethodTable, charsetProblem, isPageAddress, methodNotAllowed } from './shared/hygiene.js';
import { createWorkspaces, workspaceFrom } from './workspaces.js';
import { newTrace } from './trace.js';
import { evaluateAction, handleHook } from './service.js';
import { PROVENANCE_IDS, runProvenance } from './provenance.js';
import { SOURCES } from './sources.js';
import { AGENT_IDS, agentById } from './agents.js';
import { aiGuardConfig, realNotConfiguredReason, realStateOf } from './aiguard.js';
import { RunObsError } from './runObservability.js';
import { RUN_ID, createRunLog, runRecord } from './runObs.js';
import { createClaudeRunner } from './realAgent/claudeRunner.js';
import { REAL_SCENARIO_IDS } from './realAgent/scenarios.js';
import { SESSION_ID, SIZE_LIMITS, createTerminalManager, inDocker } from './realAgent/terminalSession.js';
import { boundedWait } from './realAgent/wait.js';
import { createClaudeChat } from './claudeChat.js';
import { createClaudeAgent, TOO_LARGE_NOTE } from './claudeAgent.js';
import { createProcessBudget } from './claudeBudget.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIST = process.env.WEB_DIST || path.resolve(HERE, '../../web/dist');
// The route table: every known path and the methods it takes. ONE table feeds the 405 answer (with Allow); HEAD follows GET. Anything not
// in it is a JSON 404 (under /api) or the page shell (a page address).
const ROUTES = {
  '/': ['GET'],
  '/api/health': ['GET'], '/api/story': ['GET'], '/api/diagram': ['GET'], '/api/sources': ['GET'], '/api/info': ['GET'], '/api/mode': ['GET', 'POST'], '/api/audit': ['GET'], '/api/gaps': ['GET'], '/api/run-observability': ['GET'],
  '/api/real-agent/status': ['GET'], '/api/real-agent/run': ['POST'],
  '/api/real-agent/terminal': ['POST'], '/api/real-agent/stream': ['GET'], '/api/real-agent/keys': ['POST'], '/api/real-agent/stop': ['POST'],
  '/api/claude-chat': ['GET', 'POST'],
  '/api/claude-agent': ['GET', 'POST'],
  '/api/config': ['POST'], '/api/evaluate': ['POST'], '/api/provenance': ['POST'], '/api/hook': ['POST'], '/api/reset': ['POST'],
};
const METHODS = buildMethodTable(ROUTES);
// A fixed answer: a status and a code the lab wrote. Never anything the visitor sent.
// "a, b and c" from a set of field names, so the text of a refusal can never drift from the fields the route really takes.
const fieldList = (set) => { const a = [...set]; return a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`; };
// Two rules in one place. The SERVER's mode (the header's toggle, rule 19) decides, not the request's: a real agent starts only while the server is in Real, and a Mock server never
// calls a gateway. Who answers the hook in Real follows the settings (spec "Real has two states"): your AI Gateway when both are set, this lab's rules when neither is, nobody when
// only one is. No request chooses it: the fields below are refused on every route that can make a decision or start an agent.
const DECIDING_ROUTES = new Set(['/evaluate', '/hook', '/real-agent/run', '/real-agent/terminal', '/real-agent/status']);
const DECIDER_FIELDS = new Set(['source', 'offline', 'realState', 'state', 'decider', 'rules']);
const NO_CHOICE_NOTE = "Who decides follows the server's settings; a request cannot choose it.";
const GATEWAY_DECIDES_NOTE = "The lab is in Real with your AI Gateway, which decides: this lab's rules and table judge nothing here. Switch the header to Mock for those.";
const asksForDecider = (req) => Object.keys(req.query).some((k) => k === 'mode' || DECIDER_FIELDS.has(k)) || (req.body !== null && typeof req.body === 'object' && Object.keys(req.body).some((k) => DECIDER_FIELDS.has(k)));
// The router ignores case and trailing slashes, so everything that decides by path (a body limit, the advice on a 413) names a route this way too.
const routeOf = (path) => path.toLowerCase().replace(/\/+$/, '');
const fail = (res, status, code, headers = {}) => res.set(headers).status(status).json({ error: code });
const CONFIG = process.env.CUSTOMER_CONFIG || path.resolve(HERE, '../../customer.config.json');

// `gatewayConfig` reads the AI Gateway settings. The process entry point (index.js) passes the ones it started with, because its network guard was built from them.
export function createApp({ source = defaultMode(), retired = retiredMode(process.env), gatewayConfig = null, health = createHealth(), configFile = CONFIG, workspaces = createWorkspaces(), table = MOCK_TABLE, webDist = WEB_DIST, env = process.env, runLog = createRunLog({ workspaces }), claudeLock = { active: false }, claudeBudget = createProcessBudget(), claudeChat = createClaudeChat({ env, lock: claudeLock, processBudget: claudeBudget }), claudeAgent = createClaudeAgent({ env, lock: claudeLock, processBudget: claudeBudget }), realAgent = null, realTerminals = undefined } = {}) {
  // The runtime server-side mode (rule 19). `picked` starts where the lab opens (CODING_AGENTS_LAB_MODE) and the header's toggle switches it. The mode that RUNS is mock while Real
  // cannot run (only one gateway setting set).
  let picked = source;
  const gatewayCfg = gatewayConfig ?? (() => aiGuardConfig(env));
  let switched = false; // the header has switched the mode at least once since the lab opened
  const realState = () => realStateOf(gatewayCfg());
  const currentSource = () => (picked === 'real' && realState() === 'blocked' ? 'mock' : picked);
  const realView = () => { const cfg = gatewayCfg(); const state = realStateOf(cfg); return { source: currentSource(), realState: state, realAvailable: state !== 'blocked', realReason: realNotConfiguredReason(cfg) }; };
  const mockSourceNote = () => { const why = realNotConfiguredReason(gatewayCfg()); return why ? `The lab is in Mock, and Mock never starts an agent. ${why}` : 'The lab is in Mock mode, and Mock never starts an agent: switch the header to Real first.'; };
  // The real-agent runner is made here (not in the parameter list) so it can ask THIS app's current source right before it spawns anything: Mock never starts an agent.
  if (!realAgent) realAgent = createClaudeRunner({ env, workspaces, runLog, aiGuard: () => gatewayCfg(), allowStart: () => currentSource() !== 'mock' });
  if (realTerminals === undefined) realTerminals = realAgent.gate ? createTerminalManager({ runner: realAgent }) : null;
  const app = express();
  app.locals.realAgent = realAgent; // the process entry point kills any running agent on exit
  app.locals.realTerminals = realTerminals; // tests reach the terminal sessions through this
  app.disable('x-powered-by');
  app.use(hostCheck);
  app.use(sameOriginWrites);
  app.use((_req, res, next) => { res.set('X-Content-Type-Options', 'nosniff'); next(); });
  // Response mask: everything that leaves through res.json is passed through maskDeep (values and object keys; the input is never mutated).
  // The one exception is an answer the handler marks lab-owned (res.locals.labOwned): a scripted scenario, which is built from the lab's own
  // data and shows the labelled mock credential on purpose (rule 4). Its only visitor-influenced field is masked by hand where it is set.
  app.use((_req, res, next) => {
    const json = res.json.bind(res);
    res.json = (body) => json(res.locals.labOwned ? body : maskDeep(body));
    next();
  });
  // Charset gate: 415 for any charset other than utf-8. charsetProblem returns a FIXED code, so nothing typed is answered or logged.
  app.use((req, res, next) => (charsetProblem(req.headers['content-type']) ? fail(res, 415, 'unsupported_charset') : next()));
  // 405 with Allow, from the route table (case and one trailing slash are normalised; a path that is not in the table is a 404).
  app.use((req, res, next) => {
    const miss = methodNotAllowed(METHODS, req.method, req.path);
    return miss ? fail(res, 405, 'method_not_allowed', { Allow: miss.allow.join(', ') }) : next();
  });

  const api = express.Router();
  // A hook event can carry a long tool result; the hook trims every field to its head and tail (trim.js) and the gateway scans the first
  // and last 4000 characters of a field. Everything else is small.
  // The Claude limits are in characters; a body limit is in bytes, and a character can take three (the worst a UTF-16 unit takes in UTF-8). A task is at most
  // 100000 characters of history plus 100000 of virtual files, and a text conversation at most 100000 of history: so 640 KB and 320 KB, a little over three
  // bytes a character for the keys, tags and JSON around them. A body over its limit is turned away with the same advice below.
  const bodyLimit = (path) => ({ '/hook': '256kb', '/claude-agent': '640kb', '/claude-chat': '320kb' })[routeOf(path)] ?? '16kb';
  api.use((req, res, next) => express.json({ limit: bodyLimit(req.path) })(req, res, next));
  api.use((req, res, next) => {
    if (!DECIDING_ROUTES.has(req.path.replace(/\/+$/, '').toLowerCase()) || !asksForDecider(req)) return next();
    runLog.turnedAway('no_decider_choice');
    return res.set('Cache-Control', 'no-store').status(400).json({ error: 'no_decider_choice', detail: NO_CHOICE_NOTE });
  });
  api.use('/health', health.router);
  api.get('/shelf', (_req, res) => { labData(res); res.json(shelfInfo(env)); });
  const verticalOf = (req) => verticalFrom(req.body?.vertical ?? req.query.vertical ?? req.headers['x-lab-vertical']);
  const castFor = (req) => loadCast(configFile, verticalOf(req));
  const noStore = (res) => res.set('Cache-Control', 'no-store');
  // The story, the diagrams, the sources and the info are the lab's own data (the vertical is a whitelist, the diagram name an enum, the cast comes from
  // the operator's file): nothing a visitor types is in them, and the story shows the labelled mock credential on purpose (rule 4).
  const labData = (res) => { res.locals.labOwned = true; noStore(res); };
  api.get('/story', (req, res) => { labData(res); res.json(buildStory(castFor(req), verticalOf(req))); });
  api.get('/diagram', (req, res) => { labData(res); res.json(buildDiagram(castFor(req), DIAGRAM_NAMES.includes(req.query.name) ? req.query.name : 'hook-flow')); });
  // The documentation each "documented" shape was read from: plain text for a presenter to copy. The lab never fetches them.
  api.get('/sources', (_req, res) => { labData(res); res.json(SOURCES); });
  // `note` is one plain line the page shows when it did not open where it was asked to: an old Live setting, or Real asked for with only one gateway setting.
  const openingNote = () => (retired && !switched ? RETIRED_NOTE : picked === 'real' && realState() === 'blocked' ? `${realNotConfiguredReason(gatewayCfg())} The lab opened in Mock.` : '');
  api.get('/info', (_req, res) => { labData(res); const view = realView(); res.json({ mode: view.source, modes: MODES, simulated: true, release: '2026-11-02', unverified: true, ...view, note: openingNote() }); });

  // Optional API-backed conversation, wholly separate from the hook engine and every audit/run record.
  // Only configuration status is public; the owner key and upstream request/response diagnostics are not.
  // A paid reply's tag is lab-made (an HMAC), and the response mask would take it for a credential and break it: everything else is masked as always.
  const sendTagged = (res, result) => {
    if (!result.body.tag) return res.status(result.status).json(result.body);
    const { tag, ...rest } = result.body; res.locals.labOwned = true;
    return res.status(result.status).json({ ...maskDeep(rest), tag });
  };
  api.get('/claude-chat', (_req, res) => { noStore(res); res.json(claudeChat.status()); });
  api.post('/claude-chat', async (req, res) => {
    const id = ws(req, res); if (!id) return;
    noStore(res);
    if (!objectBody(req)) return res.status(400).json({ error: 'bad_request', message: 'A JSON object is required.' });
    const result = await claudeChat.send(id, req.body);
    return sendTagged(res, result);
  });

  // A separate lab-built agent loop: the browser supplies virtual files and performs the tools. The
  // server mediates real model replies but has no file or shell tools and starts no conversation itself.
  api.get('/claude-agent', (_req, res) => { noStore(res); res.json(claudeAgent.status()); });
  api.post('/claude-agent', async (req, res) => {
    const id = ws(req, res); if (!id) return;
    noStore(res);
    if (!objectBody(req)) return res.status(400).json({ error: 'bad_request', message: 'A JSON object is required.' });
    const result = await claudeAgent.send(id, req.body);
    return sendTagged(res, result);
  });

  // Rule 19: the Mock/Real toggle's runtime server-side mode. "real" is refused 409 only while exactly one gateway setting is set: with both it runs through your AI Gateway,
  // with neither it runs offline, and the answer says which.
  api.get('/mode', (_req, res) => { labData(res); res.json(realView()); });
  api.post('/mode', async (req, res, next) => {
    try {
      labData(res);
      const b = req.body !== null && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
      if (Object.keys(b).length !== 1 || !MODES.includes(b.source)) return fail(res, 400, 'bad_mode');
      if (b.source === 'real' && realState() === 'blocked') return res.status(409).json({ error: 'real_not_available', message: realNotConfiguredReason(gatewayCfg()) });
      picked = b.source; switched = true; // runtime server-side state: every later read sees the switched mode
      // Mock never runs an agent: a switch to Mock stops every real agent now (all workspaces share the server's mode), on the server, whatever page asked.
      if (b.source === 'mock') await boundedWait(realAgent.shutdown?.(), 5000);
      return res.json(realView());
    } catch (e) { return next(e); }
  });

  // The workspace rule: an id that is not lowercase letters, digits and hyphens, or that the masker takes for a credential, is refused here,
  // before any state exists for it, and is never echoed.
  const ws = (req, res) => { const id = workspaceFrom(req); if (!id) fail(res, 400, 'bad_workspace'); return id; };
  const failure = (res, next) => (e) => { if (e instanceof InputError) return res.status(400).json({ error: e.code, detail: e.message }); return next(e); };
  const objectBody = (req) => req.body !== null && typeof req.body === 'object' && !Array.isArray(req.body);

  // Validate a CodingAgent config and generate the managed-configuration TEXT for each covered agent. Text only: nothing is written anywhere.
  api.post('/config', (req, res) => {
    noStore(res);
    if (!objectBody(req)) return res.status(400).json({ error: 'bad_request' });
    const v = validateConfig(req.body.config ?? defaultConfig(castFor(req)));
    // The echoed config and the text generated from it are built from the MASKED config (a carried object, or a gateway path, may hold anything typed).
    const shown = maskDeep(v.config);
    return res.json(maskDeep({ ok: v.ok, errors: v.errors, warnings: v.warnings, config: shown, generated: v.ok ? generateAll(shown) : [] }));
  });

  // Evaluate a scripted action (both modes) or a visitor's own (Mock only). The config comes with every request and is validated.
  api.post('/evaluate', async (req, res, next) => {
    const id = ws(req, res); if (!id) return;
    noStore(res);
    // A request the lab turns away before anything is evaluated begins no run: one stdout line (rule 27), no run id.
    const turnAway = (status, error, detail) => { runLog.turnedAway(error); return res.status(status).json(detail === undefined ? { error } : { error, detail }); };
    if (!objectBody(req)) return turnAway(400, 'bad_request');
    try {
      const mode = modeOf(req.body.mode);
      if (!mode) return turnAway(400, 'bad_mode', 'mode must be mock or real');
      const cfg = gatewayCfg(); const state = realStateOf(cfg);
      if (mode === 'real' && state === 'blocked') return turnAway(400, 'real_not_configured', realNotConfiguredReason(cfg));
      if (mode === 'real' && currentSource() !== 'real') return turnAway(409, 'lab_in_mock', 'The lab is in Mock, and Mock never calls a gateway: switch the header to Real first.');
      if (mode === 'mock' && state === 'gateway' && currentSource() === 'real') return turnAway(409, 'gateway_decides', GATEWAY_DECIDES_NOTE);
      const v = req.body.config === undefined ? validateConfig(defaultConfig(castFor(req))) : validateConfig(req.body.config);
      if (!v.ok) return turnAway(400, 'bad_config', v.errors.map((e) => `${e.field}: ${e.message}`).join('; '));
      if (typeof req.body.agent !== 'string') return turnAway(400, 'unknown_agent', 'agent is required');
      const out = await evaluateAction({
        mode, cast: castFor(req), vertical: verticalOf(req), agent: req.body.agent, scenario: req.body.scenario, custom: req.body.custom, config: v.config,
        down: req.body.down === true, ws: id, workspaces, runLog, table, traceparent: req.headers.traceparent, cfg,
      });
      res.set('traceparent', out.hops?.[0]?.traceparent || '');
      if (req.body.scenario !== undefined) res.locals.labOwned = true; // a scripted scenario: lab data, the labelled mock credential stays visible
      return res.json({ ...out, workspace: maskText(id) });
    } catch (e) { return failure(res, next)(e); }
  });


  // ---- A REAL coding agent (Real only, in either state; Mock never starts anything) -------------------------------------------------
  // POST runs the actual `claude` program against a scripted stand-in model on loopback, with the lab's hook installed for that one run. There is no
  // free-typed command, path or prompt: only the seven scripted scenarios. GET says whether the program is installed here and at which version.
  api.get('/real-agent/status', async (_req, res, next) => {
    noStore(res); res.locals.labOwned = true; // the lab's own data: ids, names and fixed hints; nothing a visitor typed
    // In Mock nothing is probed: no claude --version, no python probe, no run directory. A fixed answer; the page asks again when the header leaves Mock.
    if (currentSource() === 'mock') return res.json({ agents: [{ agent: 'claude-code', available: false, reason: 'mock', docker: inDocker(env), terminal: false }], scenarios: REAL_SCENARIO_IDS, simulated: AGENT_IDS.filter((a) => a !== 'claude-code') });
    try { return res.json({ agents: [await (realTerminals ? realTerminals.availability() : realAgent.status())], scenarios: REAL_SCENARIO_IDS, simulated: AGENT_IDS.filter((a) => a !== 'claude-code') }); } catch (e) { return next(e); }
  });
  const REAL_RUN_FIELDS = new Set(['agent', 'scenario', 'mode', 'config', 'down', 'vertical']);
  api.post('/real-agent/run', async (req, res, next) => {
    const id = ws(req, res); if (!id) return;
    noStore(res);
    const turnAway = (status, error, detail) => { runLog.turnedAway(error); return res.status(status).json(detail === undefined ? { error } : { error, detail }); };
    if (!objectBody(req)) return turnAway(400, 'bad_request');
    if (Object.keys(req.body).some((k) => !REAL_RUN_FIELDS.has(k))) return turnAway(400, 'unknown_field', `a real-agent run takes only ${fieldList(REAL_RUN_FIELDS)}: nothing typed ever reaches a real agent`);
    try {
      if (req.body.agent !== 'claude-code') return turnAway(400, agentById(req.body.agent) ? 'simulated_only' : 'unknown_agent', agentById(req.body.agent) ? 'only claude-code runs as a real agent; this one stays simulated' : 'agent must be claude-code');
      if (typeof req.body.scenario !== 'string' || !REAL_SCENARIO_IDS.includes(req.body.scenario)) return turnAway(400, 'unknown_scenario', 'unknown scenario');
      const v = req.body.config === undefined ? validateConfig(defaultConfig(castFor(req))) : validateConfig(req.body.config);
      if (!v.ok) return turnAway(400, 'bad_config', v.errors.map((e) => `${e.field}: ${e.message}`).join('; '));
      const mode = modeOf(req.body.mode);
      if (!mode) return turnAway(400, 'bad_mode', 'mode must be real');
      if (mode === 'mock') return turnAway(400, 'mock_never_spawns', 'Mock mode never starts an agent: use Real');
      if (realState() === 'blocked') return turnAway(409, 'real_not_available', realNotConfiguredReason(gatewayCfg()));
      if (currentSource() === 'mock') return turnAway(409, 'mock_never_spawns', mockSourceNote()); // the SERVER's rule, whatever the body says
      if (req.body.down !== undefined && typeof req.body.down !== 'boolean') return turnAway(400, 'bad_request', 'down must be true or false');
      const out = await realAgent.run({ scenario: req.body.scenario, vertical: verticalOf(req), cast: castFor(req), ws: id, config: v.config, down: req.body.down === true });
      if (out.refused) { const { status, ...rest } = out.refused; runLog.turnedAway(rest.error); return res.status(status).json(rest); }
      return res.json({ ...out.result, workspace: maskText(id) });
    } catch (e) { return failure(res, next)(e); }
  });

  // The agent's real terminal (interactive `claude` under a pty). Output comes to the page as Server-Sent Events read with fetch (so X-Workspace rides on it,
  // which EventSource cannot do), keys go back as POSTs, and a session is only ever visible to the workspace that started it. There is no per-run token: the
  // session id is unguessable (64 random bits) and the existing Host check, same-origin writes and workspace rule cover every request. Only the keys the lab
  // lists can be sent (answers to the agent's own dialog and Ctrl-C), never typed text.
  const TERMINAL_FIELDS = new Set(['agent', 'scenario', 'mode', 'config', 'vertical', 'cols', 'rows']);
  const inRange = (v, [lo, hi]) => Number.isInteger(v) && v >= lo && v <= hi;
  api.post('/real-agent/terminal', async (req, res, next) => {
    const id = ws(req, res); if (!id) return;
    noStore(res);
    const turnAway = (status, error, detail) => { runLog.turnedAway(error); return res.status(status).json(detail === undefined ? { error } : { error, detail }); };
    if (!realTerminals) return turnAway(501, 'terminal_unavailable');
    if (!objectBody(req)) return turnAway(400, 'bad_request');
    if (Object.keys(req.body).some((k) => !TERMINAL_FIELDS.has(k))) return turnAway(400, 'unknown_field', `a real terminal takes only ${fieldList(TERMINAL_FIELDS)}: nothing typed ever reaches a real agent`);
    try {
      if (req.body.agent !== 'claude-code') return turnAway(400, agentById(req.body.agent) ? 'simulated_only' : 'unknown_agent', agentById(req.body.agent) ? 'only claude-code runs as a real agent; this one stays simulated' : 'agent must be claude-code');
      if (typeof req.body.scenario !== 'string' || !REAL_SCENARIO_IDS.includes(req.body.scenario)) return turnAway(400, 'unknown_scenario', 'unknown scenario');
      const v = req.body.config === undefined ? validateConfig(defaultConfig(castFor(req))) : validateConfig(req.body.config);
      if (!v.ok) return turnAway(400, 'bad_config', v.errors.map((e) => `${e.field}: ${e.message}`).join('; '));
      const mode = modeOf(req.body.mode);
      if (!mode) return turnAway(400, 'bad_mode', 'mode must be real');
      if (mode === 'mock') return turnAway(400, 'mock_never_spawns', 'Mock mode never starts an agent: use Real');
      if (realState() === 'blocked') return turnAway(409, 'real_not_available', realNotConfiguredReason(gatewayCfg()));
      if (currentSource() === 'mock') return turnAway(409, 'mock_never_spawns', mockSourceNote());
      if ((req.body.cols !== undefined && !inRange(req.body.cols, SIZE_LIMITS.cols)) || (req.body.rows !== undefined && !inRange(req.body.rows, SIZE_LIMITS.rows))) return turnAway(400, 'bad_size', 'cols must be 60 to 160 and rows 20 to 50');
      const out = await realTerminals.start({ scenario: req.body.scenario, vertical: verticalOf(req), cast: castFor(req), ws: id, config: v.config, ...(req.body.cols ? { cols: req.body.cols } : {}), ...(req.body.rows ? { rows: req.body.rows } : {}) });
      if (out.refused) { const { status, ...rest } = out.refused; runLog.turnedAway(rest.error); return res.status(status).json(rest); }
      return res.json({ ...realTerminals.view(out.session), workspace: maskText(id) });
    } catch (e) { return failure(res, next)(e); }
  });
  const sessionOf = (req, res, id, src) => {
    const sid = src?.id;
    if (typeof sid !== 'string' || !SESSION_ID.test(sid)) { fail(res, 400, 'bad_session'); return null; }
    const s = realTerminals?.get(sid, id);
    if (!s) { fail(res, 404, 'no_such_session'); return null; }
    return s;
  };
  api.get('/real-agent/stream', (req, res) => {
    const id = ws(req, res); if (!id) return;
    if (Object.keys(req.query).some((k) => k !== 'id')) return fail(res, 400, 'unknown_field');
    const s = sessionOf(req, res, id, req.query); if (!s) return;
    return realTerminals.attach(s, res);
  });
  api.post('/real-agent/keys', (req, res) => {
    const id = ws(req, res); if (!id) return;
    noStore(res);
    if (!objectBody(req) || Object.keys(req.body).some((k) => !['id', 'key'].includes(k)) || typeof req.body.key !== 'string') return fail(res, 400, 'bad_request');
    const s = sessionOf(req, res, id, req.body); if (!s) return;
    const r = realTerminals.sendKey(s, req.body.key);
    return r.status === 200 ? res.json({ sent: true }) : fail(res, r.status, r.error);
  });
  api.post('/real-agent/stop', async (req, res) => {
    const id = ws(req, res); if (!id) return;
    noStore(res);
    if (!objectBody(req) || Object.keys(req.body).some((k) => k !== 'id')) return fail(res, 400, 'bad_request');
    const s = sessionOf(req, res, id, req.body); if (!s) return;
    // Answer only when the agent is gone, its folder removed and its run slot given back (bounded to 5 s), so a Run sent right after a Stop or a Reset never meets a false 409.
    await boundedWait(Promise.resolve(s.stop?.()).catch(() => {}), 5000);
    return res.json({ stopped: true });
  });

  // The Provenance card: one mock git push through the lab's own mock proxy (provenance.js). Mock only in every mode, so no mode field is read.
  // An unreachable proxy records a gap in the same list as the Gateway down tab. config.FailClosed is the existing toggle.
  api.post('/provenance', (req, res) => {
    const id = ws(req, res); if (!id) return;
    noStore(res);
    if (!objectBody(req)) return res.status(400).json({ error: 'bad_request' });
    if (typeof req.body.scenario !== 'string' || !PROVENANCE_IDS.includes(req.body.scenario)) return res.status(400).json({ error: 'unknown_scenario' });
    if (req.body.down !== undefined && typeof req.body.down !== 'boolean') return res.status(400).json({ error: 'bad_request' });
    const v = req.body.config === undefined ? validateConfig(defaultConfig(castFor(req))) : validateConfig(req.body.config);
    if (!v.ok) return res.status(400).json({ error: 'bad_config', detail: v.errors.map((e) => `${e.field}: ${e.message}`).join('; ') });
    const out = runProvenance({ scenario: req.body.scenario, cast: castFor(req), down: req.body.down === true, failClosed: !!v.config.FailClosed, ws: id, workspaces });
    return res.json({ ...out, workspace: maskText(id) });
  });

  // The gateway side of the hook script. Loopback only (Host check above); no Origin is sent by a script, which is allowed.
  api.post('/hook', (req, res, next) => {
    const id = ws(req, res); if (!id) return;
    noStore(res);
    if (!objectBody(req)) { runLog.turnedAway('bad_request'); return res.status(400).json({ error: 'bad_request' }); }
    // In Real with a gateway the lab's rules judge nothing, not even a hook run by hand (what it posts is typed text, so it is not forwarded to the gateway either).
    const inReal = currentSource() === 'real';
    if (inReal && realState() === 'gateway') { runLog.turnedAway('gateway_decides'); return res.status(409).json({ error: 'gateway_decides', detail: GATEWAY_DECIDES_NOTE }); }
    try {
      const trace = newTrace(req.headers.traceparent);
      const out = handleHook({ ws: id, body: req.body, cast: castFor(req), workspaces, trace, mode: inReal ? 'offline' : 'mock', runLog });
      res.set('traceparent', `00-${trace.traceId}-${trace.span()}-01`);
      return res.json(out);
    } catch (e) { if (e instanceof InputError) runLog.turnedAway(e.code); return failure(res, next)(e); }
  });

  api.get('/audit', (req, res) => { const id = ws(req, res); if (!id) return; noStore(res); res.json(workspaces.audit(id)); });
  api.get('/gaps', (req, res) => { const id = ws(req, res); if (!id) return; noStore(res); res.json(workspaces.gaps(id)); });
  // Rule 27: the record of one run, in the mode the page is in. The run's own mode is stored with it, so a Mock run is never answered as a Real one
  // (or the other way round) after the toggle; a run that is not there, or was made in another mode, is a plain note and no record. Errors are { error, message }.
  api.get('/run-observability', async (req, res, next) => {
    const id = ws(req, res); if (!id) return;
    noStore(res);
    const refuse = (error, message) => res.status(400).json({ error, message });
    if (Object.keys(req.query).some((k) => k !== 'runId' && k !== 'mode')) return refuse('unknown_field', 'Only runId and mode are taken.');
    if (typeof req.query.mode !== 'string' || !MODES.includes(req.query.mode)) return refuse('bad_mode', 'mode must be mock or real.');
    if (typeof req.query.runId !== 'string' || !RUN_ID.test(req.query.runId)) return refuse('bad_run_id', 'runId must be a run id this lab gave.');
    const run = workspaces.run(id, req.query.runId);
    if (!run) return res.json({ record: null, message: 'There is no record of that run: Reset cleared it, newer runs pushed it out, or it never began.' });
    if (run.mode !== req.query.mode) return res.json({ record: null, message: `That run was made in ${run.mode} mode and the page is in ${req.query.mode} mode, so it is not shown. Run it again.` });
    try { return res.json({ record: await runRecord(run) }); } catch (err) {
      if (err instanceof RunObsError) return res.status(err.status).json({ error: err.code, message: err.message });
      return next(err);
    }
  });
  // Reset clears this workspace's audit trail, recorded gaps and run records only (all three live in the workspace's state).
  api.post('/reset', (req, res) => { const id = ws(req, res); if (!id) return; noStore(res); workspaces.reset(id); claudeChat.reset(id); claudeAgent.reset(id); return res.json({ reset: 'ok', workspace: id }); });
  app.use('/api', api);

  if (fs.existsSync(path.join(webDist, 'index.html'))) {
    // Real files only: dotfiles are ignored, a directory has no index and no redirect, and anything missing falls through.
    app.use(express.static(webDist, { index: false, dotfiles: 'ignore', fallthrough: true, redirect: false }));
    // The page shell is for PAGE ADDRESSES only: a GET or HEAD, a path isPageAddress accepts (so /assets, /assets/, /favicon.ico, /foo.map, /.env,
    // /% and /%zz are not), from a client that does not rule HTML out. A missing asset is a JSON 404, never a 200 HTML page a script would try to run.
    app.use((req, res, next) => {
      const accept = req.get('accept');
      const wantsHtml = accept === undefined || accept.includes('text/html') || accept.includes('*/*');
      if ((req.method === 'GET' || req.method === 'HEAD') && wantsHtml && isPageAddress(req.path)) return res.sendFile(path.join(webDist, 'index.html'));
      return next();
    });
  }
  // The final JSON 404 (Express's own would send HTML that echoes the path), and the catch-all error handler: the status comes from a short
  // whitelist, the code is fixed, err.message and err.stack are never sent or logged.
  app.use((_req, res) => fail(res, 404, 'not_found'));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    const status = [400, 413, 415].includes(err?.status) ? err.status : 500;
    const code = { 400: 'bad_request', 413: 'too_large', 415: 'unsupported_charset', 500: 'internal' }[status];
    if (res.headersSent) return res.end();
    // A Claude tool task over the body limit gets the same advice as one over the character limit: a fixed line, nothing echoed.
    if (status === 413 && ['/api/claude-agent', '/api/claude-chat'].includes(routeOf(req.path))) return res.status(413).json({ error: code, message: TOO_LARGE_NOTE });
    return fail(res, status, code);
  });
  return app;
}

export function startHttpServer({ port, host, app = createApp() } = {}) {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, host, () => resolve({ server, url: `http://${host}:${server.address().port}/` }));
    server.once('error', reject);
  });
}

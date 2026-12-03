// The engine around the deterministic rules: the gateway side of one hook call, the Mock table generated from it, the permission
// dialog each agent shows, and the raw hops. The hook route runs the same gateway function,
// so the table and the hook cannot drift: a test compares them by running the real hook script (live.js) into the server.
import { AGENT_IDS, agentById, nativeOutcome, nativeRequest, parsePayload, respond, unreachableOutcome, KIND_LABEL } from './agents.js';
import { evaluateCall } from './detect.js';
import { maskText, redact } from './mask.js';
import { SCENARIOS, materialize, mcpAllowFor } from './data.js';
import { VERTICALS, fillDeep } from './cast.js';
import { identityFrom, mockCertSubject } from './identity.js';
import { formatTraceparent } from './trace.js';
import { NOT_SHOWN_NOTE } from './aiguard.js';

export const ctxFor = (cast) => ({ sessionId: 'sess-mock-0001', cwd: `/work/${cast.castRepo}`, email: `${cast.castAgentId}@${cast.castHost}.example`, device: cast.castDevice });
export const policyFor = (cast) => ({ mcpAllow: mcpAllowFor(cast) });

export function scenarioCall(cast, id) {
  const s = SCENARIOS.find((x) => x.id === id);
  if (!s) return null;
  return { scenario: s, call: JSON.parse(materialize(JSON.stringify(fillDeep(s.call, cast)))) };
}

// The arguments of an MCP call as NAMES and TYPES only: {id: number, repo: text(15)}. A value under a name the masker does not know cannot be told from
// ordinary text (a bare secret under "renamed_field"), so no argument value is ever put into the audit, a dialog or a one-line summary. The names are
// masked and cut; at most 8 are listed.
const MAX_ARGS_SHOWN = 8;
function argShape(args) {
  if (args === null || typeof args !== 'object') return '{}';
  if (Array.isArray(args)) return `[list(${args.length})]`;
  const keys = Object.keys(args);
  const kind = (v) => (typeof v === 'string' ? `text(${v.length})` : Array.isArray(v) ? `list(${v.length})` : v === null ? 'null' : typeof v);
  const shown = keys.slice(0, MAX_ARGS_SHOWN).map((k) => `${redact(k, 30)}: ${kind(args[k])}`);
  return `{${shown.join(', ')}${keys.length > MAX_ARGS_SHOWN ? `, ... ${keys.length - MAX_ARGS_SHOWN} more` : ''}}`;
}

// One-line text of a call for the audit and the dialog. Secrets are masked, then the line is cut to 140 characters.
// An MCP call is "server/tool {argument names and types}". A keyword in the server name and its value in the tool name ("password" / "hunter2xyz")
// are two words to a reader, so the pair is masked once with a space between them; if that finds something the line is shown with the space
// (the slash is lost), otherwise the usual slash form is masked and shown.
export function summarize(call) {
  if (call.kind === 'mcp_call' || call.kind === 'tool_result') {
    // a tool result is masked ON ITS OWN first: put behind "server tool returned: " the shared masker no longer sees a table or a JSON pair that starts a line
    const rest = call.kind === 'mcp_call' ? argShape(call.args) : `returned: ${maskText(call.result)}`;
    const spaced = `${call.server} ${call.tool} ${rest}`;
    const masked = maskText(spaced);
    return redact(masked !== spaced ? masked : `${call.server}/${call.tool} ${rest}`, 140);
  }
  return redact(call.kind === 'prompt' ? call.text : call.kind === 'shell' ? call.command : call.path, 140); // masked first, then cut
}

// The gateway's work for a call already parsed from a hook payload.
export function gatewayEvaluate({ agent, call, cast }) {
  const evaluation = evaluateCall(call, policyFor(cast));
  const outcome = nativeOutcome(agent, call.kind, evaluation.decision);
  return { evaluation, outcome, native: respond(agent, call.kind, outcome.native, evaluation.reason) };
}

// The same, from a raw hook payload (what POST /api/hook receives). Returns null when the payload is not an event the lab evaluates.
export function gatewayFromPayload({ agent, payload, cast }) {
  const call = parsePayload(agent, payload);
  return call ? { call, ...gatewayEvaluate({ agent, call, cast }) } : null;
}

// ---- Mock table: decisions only, no call text. -----------------------------------------------------------------------------
export function buildMockTable() {
  const out = {};
  for (const [vertical, cast] of Object.entries(VERTICALS)) {
    out[vertical] = {};
    for (const s of SCENARIOS) {
      out[vertical][s.id] = {};
      const { call } = scenarioCall(cast, s.id);
      for (const agent of AGENT_IDS) {
        if (!nativeRequest(agent, call, ctxFor(cast))) { out[vertical][s.id][agent] = { covered: false, outcome: nativeOutcome(agent, call.kind, 'allow') }; continue; }
        const g = gatewayEvaluate({ agent, call, cast });
        out[vertical][s.id][agent] = { covered: true, decision: g.evaluation.decision, reasonCode: g.evaluation.reasonCode, reason: g.evaluation.reason, findings: g.evaluation.findings.map((f) => ({ id: f.id, effect: f.effect, label: f.label, detail: f.detail })), decidedBy: g.evaluation.decidedBy, outcome: g.outcome, native: g.native };
      }
    }
  }
  return out;
}

// ---- The permission dialog an agent shows. ----------------------------------------------------------------------------------
export function dialogFor({ agent, call, outcome, reason }) {
  const a = agentById(agent); const d = a.dialog;
  const action = `${KIND_LABEL[call.kind]}: ${summarize(call)}`;
  const skin = a.skin || null;
  if (outcome.native === 'deny') return { state: 'denied', title: d.title, heading: d.deny, action, message: reason, buttons: ['OK'], note: outcome.note || null, skin };
  if (outcome.native === 'ask') return { state: 'asks', title: d.title, heading: d.ask, action, message: reason, buttons: d.buttons, note: outcome.note || null, skin };
  return { state: 'proceeds', title: d.title, heading: 'No dialog: the action proceeds', action, message: reason, buttons: [], note: outcome.note || null, skin };
}

// ---- Raw hops with W3C traceparent. ------------------------------------------------------------------------------------------
// The hops say what happened. Only Mock's recorded table is an ILLUSTRATION of the hook flow (nothing runs), and every one of its hops says "Simulated". Everything else is what
// this server did itself: no hook script runs on the Agent tab and in Setup, Gateway down and nothing is posted to /api/hook. `from` and `to` name who really did each stage
// ('server' is this lab's server); the Diagram tab places each hop on the arrow that stands for that stage.
function hopList(trace) {
  const hops = [];
  const add = (from, to, label, request, response) => { hops.push({ n: hops.length + 1, from, to, label, traceparent: formatTraceparent(trace.traceId, trace.span()), request, response }); };
  return { hops, add };
}
const decisionText = (evaluation) => (evaluation ? `decision: ${evaluation.decision}\nreason code: ${evaluation.reasonCode}\ndecided by: ${evaluation.decidedBy}` : '(no evaluation)');
const answerText = (native) => JSON.stringify(native ?? {}, null, 2);

// Mock, a scripted action: the table is read. The hops illustrate the flow a managed hook would run.
export function buildTableHops({ trace, agent, hookRequest, native, evaluation, down = false }) {
  const a = agentById(agent); const { hops, add } = hopList(trace);
  add('agent', 'hook', `Simulated: ${a.name} would write this event to its hook`, `SIMULATED (nothing ran)\n${JSON.stringify(hookRequest, null, 2)}`, '(simulated: the lab read its recorded table)');
  if (down) add('hook', 'gateway', 'Simulated: a hook would find the gateway unreachable', 'SIMULATED: no request was made', 'nothing was sent and nothing answered');
  else {
    add('hook', 'gateway', 'Simulated: a hook would post the event with the device identity', 'SIMULATED: nothing was posted', '(simulated)');
    add('gateway', 'rules', 'Simulated: the recorded table row, generated from the same detection and policy', 'SIMULATED: the table was read, no rule ran now', decisionText(evaluation));
  }
  add('hook', 'agent', down ? 'Simulated: the hook would answer by its failure policy' : 'Simulated: the native answer a hook would print', 'SIMULATED: no hook ran', answerText(native));
  return hops;
}

// This server did everything itself: a typed action in Mock, Real offline, or the Gateway down tab (nothing is called there).
export function buildServerHops({ trace, agent, hookRequest, native, evaluation, mode, down = false }) {
  const a = agentById(agent); const { hops, add } = hopList(trace);
  add('agent', 'server', `The lab reads ${a.name}'s event in the server's own process: no hook script ran and nothing was posted`, `EVENT (${mode}, in process)\n${JSON.stringify(hookRequest, null, 2)}`, '(read by the server)');
  if (!down) add('server', 'rules', "This lab's rules judge it, in the same process", `RULES (${mode}, in process)`, decisionText(evaluation));
  add('server', 'agent', down ? "The gateway is set to unreachable, so nothing was called: the failure policy answers, written by the lab in the agent's own shape" : "The answer, written by the lab in the agent's own shape", `ANSWER (${mode}, in process)`, answerText(native));
  return hops;
}

// What came back: a recognized verdict's own text, else only the status, the media type and the size (aiguard.js keeps nothing else).
function replyText(sent) {
  if (!sent) return 'no reply (it did not connect, it timed out or the connection dropped)';
  if (typeof sent.raw === 'string') return `HTTP ${sent.status}\n${sent.raw.slice(0, 800) || '(empty)'}`;
  return `HTTP ${sent.status}\nmedia type: ${sent.mediaType}\nsize: ${sent.bytes} bytes\n${NOT_SHOWN_NOTE}`;
}

// Real with a gateway: this server calls your AI Gateway itself. The request shows the A2A JSON-RPC body (the bearer is never in any hop). `sent` comes from
// aiguard.sendToAiGuard, or is null when no reply came.
export function buildGatewayHops({ trace, agent, hookRequest, native, sent, evaluation }) {
  const a = agentById(agent); const { hops, add } = hopList(trace);
  add('agent', 'server', `The lab reads ${a.name}'s event in the server's own process: no hook script ran and nothing was posted to the lab`, `EVENT (real, in process)\n${JSON.stringify(hookRequest, null, 2)}`, '(read by the server)');
  const body = JSON.stringify({ jsonrpc: '2.0', method: 'message/send', params: { metadata: { codingAgent: agent, developer: '<the device certificate subject>', device: '<the device id>' }, message: { role: 'user', parts: [{ kind: 'text', text: '<the event text>' }] } } }, null, 2);
  add('server', 'aiguard', "The lab's server sends the event to your AI Gateway (Bearer auth, key never shown)", `POST <AIGATEWAY>/message/send\nauthorization: Bearer <write-only>\n\n${body}`, replyText(sent));
  if (sent) add('server', 'rules', evaluation?.noVerdict ? 'The answer holds no verdict' : 'The answer is mapped to a decision', 'MAPPING (lab-invented, in process)', evaluation ? `${evaluation.noVerdict ? `no decision: the gateway gave no verdict\nfailure policy: ${evaluation.noVerdict}` : `decision: ${evaluation.decision}`}\nreason code: ${evaluation.reasonCode}\ndecided by: ${evaluation.decidedBy}` : '(no mapping)');
  add('server', 'agent', evaluation?.noVerdict ? "The failure policy's answer, written by the lab in the agent's own shape" : "The answer, written by the lab in the agent's own shape", 'ANSWER (real, in process)', answerText(native));
  return hops;
}

export { mockCertSubject, identityFrom, unreachableOutcome };

// The two endpoints' logic: the gateway side of a hook call (POST /api/hook) and the evaluate flow behind the UI's Evaluate and Gateway down tabs. Mock = the table (a typed
// action is judged by the lab's rules, in this process). Real = your AI Gateway when both settings are set, this lab's rules in this process ("offline") when neither is.
import { agentById, answeredOutcome, nativeOutcome, nativeRequest, respond, unreachableOutcome, KINDS } from './agents.js';
import { isCovered } from './codingConfig.js';
import { InputError } from './errors.js';
import { trimPayload } from './trim.js';
import { SCENARIOS } from './data.js';
import { maskDeep, maskText } from './mask.js';
import { buildHops, ctxFor, dialogFor, gatewayEvaluate, gatewayFromPayload, identityFrom, mockCertSubject, scenarioCall, summarize } from './evaluation.js';
import { MAX_SUBJECT } from './identity.js';
import { formatTraceparent, newTrace } from './trace.js';
import { aiGuardConfig, decisionLabel, realNotConfiguredReason, realStateOf, sendToAiGuard } from './aiguard.js';
import { buildRealHops } from './evaluation.js';
import { NO_REPLY_NOTE, NO_RUN, failurePolicyEvent, hookAnswerEvent, personEvent, policyEvent, replyEvent, safely } from './runObs.js';

export const MAX_CUSTOM = 2000;
export const TYPED_LABEL = "judged by this lab's rules, not from the table";

// A visitor's own action (Mock only): bounded, typed, never interpreted as anything but text. Too long is refused whole, never cut.
// The server and tool names of an MCP call are cut to 40 characters; callers that SHOW a call build it from the MASKED text
// (see shownCall), so the cut can never leave half a secret.
export function customCall(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new InputError('bad_custom', 'custom must be an object');
  const { kind } = input; const text = input.text;
  if (!KINDS.includes(kind)) throw new InputError('bad_custom', `kind must be one of ${KINDS.join(', ')}`);
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_CUSTOM) throw new InputError('bad_custom', `text is required (at most ${MAX_CUSTOM} characters)`);
  if (kind === 'prompt') return { kind, text };
  if (kind === 'shell') return { kind, command: text };
  if (kind === 'file_read') return { kind, path: text };
  if (kind === 'mcp_call') { const [server, tool = 'run', ...rest] = text.trim().split(/\s+/); return { kind, server: server.slice(0, 40), tool: tool.slice(0, 40), args: rest.length ? { input: rest.join(' ').slice(0, 500) } : {} }; }
  return { kind, server: 'builtin', tool: 'tool', args: {}, result: text };
}
// The same call, built from the masked text: what every answer shows. Masking sees the whole text, so a keyword in one word and its
// value in the next cannot be separated by the split into server and tool.
export const shownCall = (input) => customCall({ kind: input.kind, text: maskText(input.text) });

// ---- POST /api/hook -----------------------------------------------------------------------------------------------------------
export function handleHook({ ws, body, cast, workspaces, trace, mode = 'mock', runLog }) {
  if (body === null || typeof body !== 'object') throw new InputError('bad_request', 'body must be an object');
  const { agent, payload, certSubject } = body;
  if (!agentById(agent)) throw new InputError('unknown_agent', 'agent must be one of the six');
  if (typeof certSubject === 'string' && certSubject.length > MAX_SUBJECT) throw new InputError('bad_cert_subject', `certSubject is at most ${MAX_SUBJECT} characters`);
  const who = identityFrom(typeof certSubject === 'string' ? certSubject : '');
  const g = gatewayFromPayload({ agent, payload, cast });
  if (!g) return maskDeep({ handled: false, native: {}, decision: 'allow', reasonCode: 'IGNORED-EVENT', reason: 'Not an event the lab evaluates.', findings: [], identity: who, traceId: trace.traceId });
  workspaces.addAudit(ws, { agent, kind: g.call.kind, identity: who.identity, device: who.device, decision: g.evaluation.decision, reasonCode: g.evaluation.reasonCode, nativeDecision: g.outcome.native, summary: summarize(g.call), traceId: trace.traceId, mode });
  // The lab's decision for a hook run by hand, written once at the moment it is made (rule 27): one line, no run.
  safely('hook-event', () => runLog?.hookDecision(policyEvent({ evaluation: g.evaluation, agent, kind: g.call.kind, by: 'route' }), mode));
  // Nothing in the answer may carry a raw credential, whatever the event held (the reason can quote an MCP server name).
  return maskDeep({ handled: true, kind: g.call.kind, native: g.native, decision: g.evaluation.decision, reasonCode: g.evaluation.reasonCode, reason: g.evaluation.reason, findings: g.evaluation.findings, decidedBy: g.evaluation.decidedBy, outcome: g.outcome, identity: who, traceId: trace.traceId });
}

// ---- The evaluate flow --------------------------------------------------------------------------------------------------------
function untouched({ agent, why }) { return { covered: false, installed: false, note: why, outcome: { native: 'none', covered: false }, evaluation: null, native: null, dialog: null, gap: null, agent }; }

async function evaluateInner({ mode, state, cfg, cast, vertical, agent, scenario, custom, config, down, ws, workspaces, table, traceparent, run }) {
  if (!agentById(agent)) throw new InputError('unknown_agent', `agent must be one of the six`);
  let call; let shown = null; let scenarioId = null; let lesson = null; let expected = null;
  if (scenario !== undefined) {
    const sc = typeof scenario === 'string' ? scenarioCall(cast, scenario) : null;
    if (!sc) throw new InputError('unknown_scenario', 'unknown scenario');
    call = sc.call; scenarioId = scenario; lesson = sc.scenario.lesson; expected = sc.scenario.expected;
  } else if (custom !== undefined) {
    // Typed text never reaches a gateway: in Real it is refused, in Mock the lab's own rules judge it here.
    if (mode !== 'mock') throw new InputError('mock_required', 'your own action is judged in Mock only: nothing typed is ever sent to an AI Gateway');
    call = customCall(custom);
    shown = shownCall(custom); // what the answers show: built from the masked text
  } else throw new InputError('bad_request', 'send a scenario or a custom action');

  const trace = newTrace(traceparent);
  const identity = identityFrom(mockCertSubject(cast));
  const chn = agentById(agent).channels[call.kind];
  const channel = { event: chn.event, status: chn.status, documented: chn.documented, illustrative: chn.illustrative, canBlock: chn.canBlock, canAsk: chn.canAsk, canInspect: chn.canInspect, resultOnly: chn.resultOnly };
  const base = { channel, scenario: scenarioId, lesson, expected, agent, agentName: agentById(agent).name, kind: call.kind, call: { ...(shown ?? call), summary: summarize(shown ?? call) }, mode, ...(state ? { realState: state } : {}), down: !!down, identity, certSubject: mockCertSubject(cast), traceId: trace.traceId, failClosed: !!config.FailClosed };
  const typed = custom !== undefined && scenario === undefined;
  // The sentence kept beside this run's answer and in its record. It is set from this run's state and outcome only.
  const labelled = (opts) => {
    const label = mode === 'real' ? decisionLabel(state, opts) : typed ? TYPED_LABEL : null;
    if (!label) return {};
    run.setLabel(label);
    return { label };
  };

  if (!isCovered(config, agent)) {
    return { ...base, ...untouched({ agent, why: !config.Enabled ? 'Enabled is false: no hook is installed on any agent, so nothing is evaluated and the agent is untouched.' : `${agentById(agent).name} is not in Agents: no hook is installed for it, so it is untouched. (A hook only covers agents it is installed into: the endpoint sensor is what finds agents that are not on the list.)` }), hookRequest: null, hops: [] };
  }
  const hookRequest = nativeRequest(agent, call, ctxFor(cast));
  const shownRequest = shown ? nativeRequest(agent, shown, ctxFor(cast)) : hookRequest; // the request panes show this one; the hook script gets the real one
  if (!hookRequest) {
    const o = nativeOutcome(agent, call.kind, 'allow');
    return { ...base, covered: false, installed: true, note: o.note, outcome: o, evaluation: null, native: null, dialog: null, gap: null, hookRequest: null, hops: [] };
  }
  // From here the action reaches the engine, so a run begins (rule 27). The developer is the lab's MOCK certificate subject in every mode; in Real it is not a row.
  const gateway = mode === 'real' && state === 'gateway';
  const offline = mode === 'real' && state === 'offline';
  if (!gateway) run.event(personEvent(identity));
  const hopMode = offline ? 'offline' : mode;

  // evaluation.noVerdict is set ('proceeded' or 'refused') when nobody checked the action and the failure policy answered: the page must not draw that as ALLOW or DENY.
  let evaluation = null; let outcome; let native; let gap = null; let hops;
  if (down) {
    // Nothing is called in any mode: the failure policy answers, in the agent's own shape.
    const u = unreachableOutcome(agent, call.kind, !!config.FailClosed);
    outcome = { native: u.native, covered: true, refused: u.refused };
    native = respond(agent, call.kind, u.native, u.reason);
    gap = { agent, kind: call.kind, identity: identity.identity, device: identity.device, failClosed: !!config.FailClosed, outcome: u.refused ? 'refused' : 'proceeded', reasonCode: u.reasonCode, reason: u.reason, summary: summarize(call).slice(0, 100) };
    workspaces.addGap(ws, { ...gap, scenario: scenarioId, mode: hopMode });
    run.event(failurePolicyEvent({ agent, kind: call.kind, failClosed: !!config.FailClosed, refused: gap.outcome === 'refused' }));
    evaluation = { decision: u.refused ? 'deny' : 'allow', reasonCode: u.reasonCode, reason: u.reason, findings: [], decidedBy: 'the hook\'s failure policy (the gateway was not reached)', noVerdict: u.refused ? 'refused' : 'proceeded' };
    hops = buildHops({ trace, agent, hookRequest: shownRequest, native, evaluation, down: true, mode: hopMode });
    const dialog = dialogFor({ agent, call: shown ?? call, outcome, reason: evaluation.reason });
    return { ...base, ...labelled({ notCalled: true }), covered: true, installed: true, hookRequest: shownRequest, evaluation, outcome, native, dialog, gap, hops };
  } else if (offline || typed) {
    // This lab's own rules, in this process (no hook script, no child, no call): Real offline, or an action the visitor typed in Mock. The event is read exactly as the hook
    // route reads it, with the hook's own trimming of a long field.
    const g = gatewayFromPayload({ agent, payload: trimPayload(hookRequest) ?? hookRequest, cast });
    if (!g) throw new InputError('not_evaluated', 'the lab does not evaluate this event');
    evaluation = { decision: g.evaluation.decision, reasonCode: g.evaluation.reasonCode, reason: g.evaluation.reason, findings: g.evaluation.findings, decidedBy: g.evaluation.decidedBy };
    outcome = g.outcome; native = g.native;
    run.event(policyEvent({ evaluation, agent, kind: call.kind, by: 'rules' }));
    run.event(hookAnswerEvent({ agent, kind: call.kind, event: chn.event, outcome, engine: evaluation.decision, by: 'rules' }));
    workspaces.addAudit(ws, { agent, kind: call.kind, identity: identity.identity, device: identity.device, decision: evaluation.decision, reasonCode: evaluation.reasonCode, nativeDecision: outcome.native, summary: summarize(g.call), traceId: trace.traceId, mode: hopMode });
    hops = buildHops({ trace, agent, hookRequest: shownRequest, native, evaluation, down: false, mode: hopMode });
  } else if (mode === 'real') {
    // Real with a gateway: the hook event goes to your AI Gateway (Privilege AI Guard in the decision path). Gateway always wins: a failure here is the failure policy, never the lab's rules.
    const traceparent = formatTraceparent(trace.traceId, trace.span());
    let sent; let hops;
    try {
      sent = await sendToAiGuard({ call, cfg, traceparent, agent, identity });
    } catch {
      // The gateway could not be reached: the same failure policy as a dead tunnel.
      run.noReply({ layer: 'gateway', step: 'gateway-call', who: agent, cause: 'no-reply' }, NO_REPLY_NOTE);
      const u = unreachableOutcome(agent, call.kind, !!config.FailClosed);
      outcome = { native: u.native, covered: true, refused: u.refused };
      native = respond(agent, call.kind, u.native, u.reason);
      evaluation = { decision: u.refused ? 'deny' : 'allow', reasonCode: u.reasonCode, reason: u.reason, findings: [], decidedBy: 'the hook\'s failure policy (the AI Guard service did not answer)', noVerdict: u.refused ? 'refused' : 'proceeded' };
      gap = { agent, kind: call.kind, identity: identity.identity, device: identity.device, failClosed: !!config.FailClosed, outcome: u.refused ? 'refused' : 'proceeded', reasonCode: u.reasonCode, reason: u.reason, summary: summarize(call).slice(0, 100) };
      workspaces.addGap(ws, { ...gap, scenario: scenarioId, mode });
      run.event(failurePolicyEvent({ agent, kind: call.kind, failClosed: !!config.FailClosed, refused: gap.outcome === 'refused' }));
      hops = buildHops({ trace, agent, hookRequest: shownRequest, native, evaluation, down: true, mode: 'real' });
      const dialog2 = dialogFor({ agent, call: shown ?? call, outcome, reason: evaluation.reason });
      return { ...base, ...labelled({ noVerdict: true }), covered: true, installed: true, hookRequest: shownRequest, evaluation, outcome, native, dialog: dialog2, gap, hops, real: { attempted: true, reached: false } };
    }
    const m = sent.mapped;
    if (!m) throw new InputError('real_unmapped', 'the AI Guard service answered in a shape this lab does not map (see the raw answer in the hops)'); // turned away: no reply row, no run id
    run.reply(replyEvent({ sent, agent })); // stamped the moment the reply was in hand
    if (m.decision === 'info') {
      // HTTP 401, 403 or 5xx, or a task that is not completed yet: the gateway answered and gave no verdict (a credential check or a fault). The row is information. The action gets the lab's own
      // failure policy: FailClosed refuses where the hook can refuse (the lab's stop), otherwise it proceeds and the lab records a gap. The gateway was
      // reached, so nothing here says unreachable, and no AI Guard decision is made or audited.
      const u = answeredOutcome(agent, call.kind, sent.status, !!config.FailClosed, m.reasonCode === 'INFO-AIGUARD-NOT-COMPLETED');
      outcome = { native: u.native, covered: true, refused: u.refused };
      native = respond(agent, call.kind, u.native, u.reason);
      gap = { agent, kind: call.kind, identity: identity.identity, device: identity.device, failClosed: !!config.FailClosed, outcome: u.refused ? 'refused' : 'proceeded', reasonCode: u.reasonCode, reason: u.reason, summary: summarize(call).slice(0, 100) };
      workspaces.addGap(ws, { ...gap, scenario: scenarioId, mode });
      run.event(failurePolicyEvent({ agent, kind: call.kind, failClosed: !!config.FailClosed, refused: gap.outcome === 'refused', status: sent.status }));
      evaluation = { decision: u.refused ? 'deny' : 'allow', reasonCode: u.reasonCode, reason: u.reason, findings: [], decidedBy: 'the hook\'s failure policy (the gateway gave no verdict)', noVerdict: u.refused ? 'refused' : 'proceeded' };
      hops = buildRealHops({ trace, agent, hookRequest: shownRequest, native, sent, evaluation, mode: 'real' });
      return { ...base, ...labelled({ noVerdict: true }), covered: true, installed: true, hookRequest: shownRequest, evaluation, outcome, native, dialog: dialogFor({ agent, call: shown ?? call, outcome, reason: evaluation.reason }), gap, hops, real: { attempted: true, reached: true } };
    }
    // The lab's own rules still run, as a comparison layer, and are shown beside the real answer.
    const labRules = gatewayEvaluate({ agent, call, cast });
    outcome = nativeOutcome(agent, call.kind, m.decision);
    native = respond(agent, call.kind, outcome.native, `${m.decidedBy}. ${reasonOf(m.reasonCode, sent)}`);
    evaluation = { decision: m.decision, reasonCode: m.reasonCode, reason: `${m.decidedBy}. ${reasonOf(m.reasonCode, sent)}`, findings: labRules.evaluation.findings.map((f) => ({ ...f, labOnly: true })), decidedBy: m.decidedBy, labRules: labRules.evaluation.decision };
    workspaces.addAudit(ws, { agent, kind: call.kind, identity: identity.identity, device: identity.device, decision: m.decision, reasonCode: m.reasonCode, nativeDecision: outcome.native, summary: summarize(call), traceId: trace.traceId, mode });
    hops = buildRealHops({ trace, agent, hookRequest: shownRequest, native, sent, evaluation, mode: 'real' });
    return { ...base, ...labelled(), covered: true, installed: true, hookRequest: shownRequest, evaluation, outcome, native, dialog: dialogFor({ agent, call: shown ?? call, outcome, reason: evaluation.reason }), gap: null, hops, real: { attempted: true, reached: true } };
  } else {
    const row = table?.[vertical]?.[scenarioId]?.[agent];
    if (!row || !row.covered) throw new InputError('no_table_row', 'the mock table has no row for this action');
    evaluation = { decision: row.decision, reasonCode: row.reasonCode, reason: row.reason, findings: row.findings, decidedBy: row.decidedBy };
    outcome = row.outcome; native = row.native;
    run.event(policyEvent({ evaluation, agent, kind: call.kind, by: 'table' }));
    run.event(hookAnswerEvent({ agent, kind: call.kind, event: chn.event, outcome, engine: evaluation.decision, by: 'table' }));
    workspaces.addAudit(ws, { agent, kind: call.kind, identity: identity.identity, device: identity.device, decision: row.decision, reasonCode: row.reasonCode, nativeDecision: outcome.native, summary: summarize(call), traceId: trace.traceId, mode });
    hops = buildHops({ trace, agent, hookRequest: shownRequest, native, evaluation, down: false, mode });
  }
  const dialog = dialogFor({ agent, call: shown ?? call, outcome, reason: evaluation.reason });
  return { ...base, ...labelled(), covered: true, installed: true, hookRequest: shownRequest, evaluation, outcome, native, dialog, gap, hops };
}
// A visitor's own action may carry a real credential: every string in the response (the call, the hook request, the hops, the dialog,
// the reasons) is masked before it leaves. The scripted actions carry only the labelled mock credential, which stays visible (rule 4).
export async function evaluateAction({ runLog, cfg = aiGuardConfig(), ...args }) {
  // Which state Real is in comes from the settings, before anything runs; a request cannot choose it.
  const state = args.mode === 'real' ? realStateOf(cfg) : null;
  if (state === 'blocked') throw new InputError('real_not_configured', realNotConfiguredReason(cfg));
  // The run of this evaluation (rule 27): its events are stored as they happen and the run is kept when the answer is built. A request that fails validation
  // or ends in an error answer returns no run id (what it wrote on stdout stays there).
  const run = safely('open', () => runLog.open({ ws: args.ws, mode: args.mode, offline: state === 'offline' })) ?? NO_RUN;
  let r;
  try { r = await evaluateInner({ ...args, state, cfg, run }); } catch (err) { run.abandon(err instanceof InputError ? err.code : undefined); throw err; }
  return { ...(args.scenario === undefined && args.custom !== undefined ? maskDeep(r) : r), obs: run.close() };
}

// The human reason for a mapped real answer. The raw gateway text is never quoted (it may echo parts of the event).
function reasonOf(reasonCode, sent) {
  if (reasonCode === 'DENY-AIGUARD-BLOCKED') return 'The AI Guard service blocked the request before it reached the model.';
  if (reasonCode === 'DENY-AIGUARD-REDACTED') return 'The AI Guard service stopped a credential: the text was redacted before the model saw it.';
  return 'The AI Guard service evaluated the request and raised no block.';
}

export { SCENARIOS };

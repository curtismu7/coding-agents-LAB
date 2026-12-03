// The per-run decision gateway: a loopback server in THIS process that the child's hook script posts to (the hook is unchanged and still only talks to a
// loopback gateway). Offline (no gateway settings): the lab's own rules (the same handleHook the shared route uses). With both settings: the one call to your AI Gateway, made here by
// aiguard.js from the server process, never by the child. Gateway always answers then: one that does not follows the hook's failure policy, never the lab's rules.
import http from 'node:http';
import { agentById, answeredOutcome, nativeOutcome, parsePayload, respond, unreachableOutcome } from '../agents.js';
import { InputError } from '../errors.js';
import { identityFrom, mockCertSubject } from '../evaluation.js';
import { maskDeep } from '../mask.js';
import { handleHook } from '../service.js';
import { newTrace, formatTraceparent } from '../trace.js';
import { OFFLINE_LABEL, decisionLabel, sendToAiGuard } from '../aiguard.js';
import { GATEWAY_TIMEOUT_MS } from './constants.js';
import { NO_REPLY_NOTE, failurePolicyEvent, hookAnswerEvent, policyEvent, replyEvent, safely } from '../runObs.js';

const readJson = (req) => new Promise((resolve) => { const c = []; let n = 0; req.on('data', (d) => { n += d.length; if (n < 600_000) c.push(d); }); req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(c).toString('utf8'))); } catch { resolve(null); } }); });

async function decideReal({ body, cast, ws, workspaces, run, failClosed, cfg, fetchFn, trace, stats, gatewayTimeoutMs }) {
  const { agent, payload } = body;
  const who = identityFrom(mockCertSubject(cast));
  const call = parsePayload(agent, payload);
  if (!call) return maskDeep({ handled: false, native: {}, decision: 'allow', reasonCode: 'IGNORED-EVENT', reason: 'Not an event the lab evaluates.', findings: [], identity: who, traceId: trace.traceId, source: 'AI Gateway' });
  const failure = (u, decidedBy, status) => {
    safely('failure-policy', () => run.event(failurePolicyEvent({ agent, kind: call.kind, failClosed, refused: u.refused, status }))); // a line of this run, never a row of a gateway record
    const gap = { agent, kind: call.kind, identity: who.identity, device: who.device, failClosed, outcome: u.refused ? 'refused' : 'proceeded', reasonCode: u.reasonCode, reason: u.reason };
    workspaces.addGap(ws, { ...gap, mode: 'real' });
    return maskDeep({ handled: true, kind: call.kind, native: respond(agent, call.kind, u.native, u.reason), decision: u.refused ? 'deny' : 'allow', reasonCode: u.reasonCode, reason: u.reason, findings: [], decidedBy, outcome: { native: u.native, covered: true, refused: u.refused }, identity: who, traceId: trace.traceId, source: 'lab failure policy', label: decisionLabel('gateway', { noVerdict: true }), gap, noVerdict: u.refused ? 'refused' : 'proceeded' }); // nobody checked the action: the page never draws it as ALLOW or DENY
  };
  let sent;
  stats.gatewayCalls++;
  // The lab gives up BEFORE the hook does (constants.js): a reply that comes after the hook has let the action through is never drawn as the decision, the call is aborted and a gap is recorded.
  try { sent = await sendToAiGuard({ call, cfg, traceparent: formatTraceparent(trace.traceId, trace.span()), agent, identity: who, fetchFn, timeoutMs: gatewayTimeoutMs }); } catch {
    safely('no-reply', () => run.noReply({ layer: 'gateway', step: 'gateway-call', who: agent, cause: 'no-reply' }, NO_REPLY_NOTE)); // so a run whose gateway never answered still has its record, with its label
    return failure(unreachableOutcome(agent, call.kind, failClosed), 'the hook\'s failure policy (the AI Guard service did not answer)');
  }
  safely('reply', () => run.reply(replyEvent({ sent, agent })));
  const m = sent.mapped;
  // No recognized verdict (HTTP 401, 403 or 5xx, an unrecognized JSON-RPC error, a task not completed yet): information, never an allow. The hook's failure policy answers.
  if (!m || m.decision === 'info') return failure(answeredOutcome(agent, call.kind, sent.status, failClosed, m?.reasonCode === 'INFO-AIGUARD-NOT-COMPLETED'), 'the hook\'s failure policy (the gateway gave no verdict)', sent.status);
  const outcome = nativeOutcome(agent, call.kind, m.decision);
  const reason = `${m.decidedBy}.`;
  workspaces.addAudit(ws, { agent, kind: call.kind, identity: who.identity, device: who.device, decision: m.decision, reasonCode: m.reasonCode, nativeDecision: outcome.native, traceId: trace.traceId, mode: 'real' });
  return maskDeep({ handled: true, kind: call.kind, native: respond(agent, call.kind, outcome.native, reason), decision: m.decision, reasonCode: m.reasonCode, reason, findings: [], decidedBy: m.decidedBy, outcome, identity: who, traceId: trace.traceId, source: 'AI Gateway', label: decisionLabel('gateway') });
}

// Returns { server, events, stats }. events collects every decision with the agent's own request, for the answer.
// `offline` is decided once, from the settings, before the run (the caller reads them): nothing the agent or a request sends can change it.
export function createDecisionGateway({ offline, cast, ws, workspaces, run, failClosed, cfg, fetchFn, onEvent = null, gatewayTimeoutMs = GATEWAY_TIMEOUT_MS }) {
  const events = []; const stats = { gatewayCalls: 0 };
  const server = http.createServer(async (req, res) => {
    const body = req.method === 'POST' && req.url === '/api/hook' ? await readJson(req) : undefined;
    if (body === undefined) { res.writeHead(404); return res.end(); }
    try {
      if (body === null || typeof body !== 'object' || !agentById(body.agent)) throw new InputError('bad_request', 'bad body');
      const trace = newTrace(req.headers.traceparent);
      let out;
      if (!offline) out = await decideReal({ body, cast, ws, workspaces, run, failClosed, cfg, fetchFn, trace, stats, gatewayTimeoutMs });
      else {
        out = handleHook({ ws, body, cast, workspaces, trace, mode: 'offline', runLog: null });
        if (out.handled) {
          out = { ...out, source: 'lab rules', label: OFFLINE_LABEL };
          const chn = agentById(body.agent).channels[out.kind];
          safely('policy', () => run.event(policyEvent({ evaluation: out, agent: body.agent, kind: out.kind, by: 'route' })));
          safely('answer', () => run.event(hookAnswerEvent({ agent: body.agent, kind: out.kind, event: chn.event, outcome: out.outcome, engine: out.decision, by: 'agent' })));
        }
      }
      const ev = { hookEvent: body.payload?.hook_event_name ?? null, tool: body.payload?.tool_name ?? null, request: maskDeep(body.payload ?? null), response: out };
      events.push(ev);
      safely('on-event', () => onEvent?.(ev));
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(out));
    } catch { res.writeHead(400, { 'content-type': 'application/json' }); res.end('{"error":"bad_request"}'); }
  });
  server.on('connection', (sk) => sk.on('error', () => {}));
  return { server, events, stats };
}

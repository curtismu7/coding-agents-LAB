// Rule 27: this lab's side of the shared run-observability panel. The vendored collector (runObservability.js) is never edited here.
//
// What a run is here. One POST /api/evaluate that reaches the engine is one run, in Mock or Real (and so is one real-agent run). The events of a run are the things the lab
// computed or received while it ran, each computed ONCE and stamped ONCE, in the order they happened: the developer identity the lab read from its MOCK
// certificate subject, the decision of its own rules (a stand-in for Privilege's Coding Agents / AI Guard, lab-invented), the native answer the agent's hook
// (or the hook's failure policy when the gateway is not reached), and in Real with a gateway the one reply the lab received from it. The record is
// built from the stored events, never from a second run of the scenario, and each event is also one stdout line written at the moment it was stamped.
//
// Honesty. Mock rows and Real OFFLINE rows are `simulated`: the lab's own rules computed them, and an offline run is never stored or shown as a gateway answer. A Real
// record WITH a gateway holds only what the lab RECEIVED from it (`response` rows, never `logged`: this lab reads no product log). The person is always the lab's MOCK certificate subject, so in Real that lane is `not-logged`, and so are the agent (the lab simulates
// it) and Authorize (there is none). A reply is one row, in the lane that decided: an AI Guard verdict (a completed task, or the measured block message in a JSON-RPC error)
// is Privilege; any other JSON-RPC error is information in the agent gateway lane, because the lab cannot tell a gateway decision from a tool error. An HTTP
// 401, 403 or 5xx is information in the agent gateway lane whatever its body says: it is a credential check or a fault, not a policy decision. The lab's own comparison rules, which Real also runs, and the hook's failure policy are the lab's own computations: they are written to stdout
// and are not rows of a Real record.
//
// Stdout line: `<iso> coding-agents-lab decision step=<step> layer=<layer> actor=<who> result=<passed|stopped|unclear|no-reply> cause=<cause> mode=<mode> run=<id>`.
// The family's matchers read words such as refused, denied, rejected, forbidden, failed, invalid, expired, mismatch, token, audience, scope and served,
// so steps and causes come from the tables below and use none of them. A line never holds typed text, a credential or a gateway address: it carries agent ids,
// the lab's rule ids and the lab's own step words. A test runs every line kind through the shared classify() for every product.
import crypto from 'node:crypto';
import { createMasker, createRunObservability, LAYERS } from './runObservability.js';
import { KIND_LABEL, agentById } from './agents.js';

export const SERVICE = 'coding-agents-lab';
export const RUN_ID = /^ev-[0-9a-f]{6}-[0-9]{1,9}$/;

// Only safe characters survive, so a typed name cannot add a second key=value pair, a quote or a line.
export const lineValue = (v, n = 64) => String(v ?? '').replace(/[^A-Za-z0-9._:/@-]+/g, '_').slice(0, n) || '-';
// The panel masks emails, addresses and ids in every row, so the stdout line masks them too (then keeps only safe characters).
const { mask } = createMasker();
const field = (v) => lineValue(mask(String(v ?? '')));
// Only a policy point's verdict is passed or stopped; everything else is unclear, and a fault is no-reply.
const RESULT = { allowed: 'passed', refused: 'stopped', blocked: 'stopped', info: 'unclear' };

// A recorder that throws must never break the run or the audit: the failure goes to stderr and the run goes on. Only a code (or the error's name) and a fixed
// text are written: the error's own text could carry anything, so it is never logged.
export function reportFailure(where, err) {
  process.stderr.write(`[${SERVICE}] run observability: ${lineValue(where, 40)} ${lineValue(err?.code || err?.name || 'error', 40)} (the error's text is not logged)\n`);
}
export function safely(where, fn) {
  try { return fn(); } catch (err) { reportFailure(where, err); return undefined; }
}

const iso = (ms) => new Date(ms).toISOString();
const kindName = (kind) => (KIND_LABEL[kind] || 'action').toLowerCase();
const agentName = (id) => agentById(id)?.name || 'The agent';

// ---- Events ----------------------------------------------------------------------------------------------------------------------------------
// Each builder returns the event without its time and its actor: the run stamps and writes it. Every sentence is fixed text plus the lab's own words
// (agent names, rule labels, hook event names); nothing a visitor typed is ever put in one.

// The developer, read from the MOCK certificate subject. `identity` is what identityFrom() made of it.
export function personEvent(identity) {
  const account = String(identity.identity).split('@')[0];
  return {
    layer: 'person', product: 'lab roster (MOCK certificate subject)', step: 'identity', outcome: 'info', cause: 'mock-subject', who: account,
    message: `The developer account is ${account} on device ${identity.device}, read from a MOCK certificate subject. The lab has no sign-in and no certificate store: the subject is a lab-invented string, so it identifies no one.`,
    detail: { account, device: identity.device },
  };
}

// The rule ids the lab's detection can lead with (detect.js). Anything else is written as `other`.
export const RULE_IDS = new Set(['secret-in-prompt', 'destructive-command', 'pipe-to-shell', 'shell-chain-exfil', 'secret-in-arguments', 'sensitive-path', 'unlisted-mcp-server', 'hidden-instructions', 'secret-in-result']);
const ruleOf = (reasonCode) => {
  if (reasonCode === 'ALLOW') return 'no-finding';
  const id = String(reasonCode).replace(/^(?:DENY|ASK|ALERT)-/, '').toLowerCase();
  return RULE_IDS.has(id) ? id : 'other';
};
// deny is a verdict (refused) and a plain allow is a verdict (allowed). An ask is a hold and an alert lets the action proceed: neither is counted as a pass.
const VERDICT = { deny: 'refused', ask: 'info', alert: 'info', allow: 'allowed' };

// The decision of the lab's own rules. `by`: 'table' = read from the recorded table (Mock, scripted); 'rules' = judged here, in the server's own process (a typed action in Mock, or Real
// offline); 'route' = a hook posted its event to the lab's gateway route (a hook run by hand, or the real agent's hook in Real offline).
const POLICY_BY = {
  table: { product: 'lab rules (recorded table, not Privilege)', lead: "The lab read its recorded table for this agent and action (generated from the lab's own rules)" },
  rules: { product: 'lab rules (this server, not Privilege)', lead: "The lab judged this action with its own rules, in the server's own process" },
  route: { product: 'lab rules (this server, not Privilege)', lead: "The lab's gateway route evaluated the hook's event with the lab's own rules" },
};
export function policyEvent({ evaluation, agent, kind, by }) {
  const rule = ruleOf(evaluation.reasonCode);
  const why = (evaluation.findings || []).find((f) => f.id === rule)?.label || 'A rule fired';
  const { product, lead } = POLICY_BY[by];
  const text = {
    deny: `${lead}: deny. ${why} (rule ${rule}).`,
    ask: `${lead}: ask. ${why} (rule ${rule}). That is a hold for the developer, neither allowed nor refused.`,
    alert: `${lead}: alert. ${why} (rule ${rule}). The action proceeds and the audit trail keeps it; an alert is not an approval.`,
    allow: `${lead}: allow. No rule fired for this ${kindName(kind)}.`,
  }[evaluation.decision];
  return {
    layer: 'privilege', product, step: 'policy-check', outcome: VERDICT[evaluation.decision], cause: rule, who: agent,
    message: text, detail: { decision: evaluation.decision, reasonCode: evaluation.reasonCode, rule, agent, kind },
  };
}

// What the agent's hook does with the decision. `outcome` is nativeOutcome()'s answer (it says when the hook cannot enforce). Always information: it comes from the same decision as
// the policy row, so it is never a second allowed or refused. `by`: 'table' and 'rules' = the agent is simulated; 'agent' = the real agent's own hook got the answer.
const SIMULATED_AGENT = 'The agent is simulated: it holds no OBO token and is named by an id the lab chose.';
const ANSWER_BY = {
  table: { product: 'lab simulated hook', verb: "read from the lab's recorded table", tail: SIMULATED_AGENT },
  rules: { product: 'lab simulated hook', verb: 'got, computed by the lab with its own rules (no hook script ran),', tail: SIMULATED_AGENT },
  agent: { product: 'lab hook script (a real process)', verb: 'got from the lab', tail: 'It holds no OBO token and is named by an id the lab chose.' },
};
export function hookAnswerEvent({ agent, kind, event, outcome, engine, by }) {
  const suffix = outcome.unenforceable ? '-unenforceable' : outcome.degraded ? '-degraded' : '';
  const { product, verb, tail } = ANSWER_BY[by];
  return {
    layer: 'agent', product, step: 'hook-answer', outcome: 'info', cause: `native-${outcome.native}${suffix}`, who: agent,
    message: `${agentName(agent)}'s hook (event ${event}) ${verb} the native answer ${outcome.native} for this ${kindName(kind)}; the lab's rules had said ${engine}.${outcome.note ? ` ${outcome.note}` : ''} ${tail}`,
    detail: { agent, kind, event, engine, native: outcome.native, ...(outcome.unenforceable ? { unenforceable: true } : {}), ...(outcome.degraded ? { degraded: true } : {}) },
  };
}

// The gateway was not reached: the hook's own failure policy. A refusal here is the lab's own stop (`blocked`); letting the action proceed is no decision about it.
// `status` is set when the gateway ANSWERED with HTTP 401, 403 or 5xx and gave no verdict: then the text says so, and never says unreachable.
export function failurePolicyEvent({ agent, kind, failClosed, refused, status }) {
  const cause = refused ? 'fail-closed-stop' : failClosed ? 'fail-closed-cannot-stop' : 'fail-open-proceeds';
  const reached = status ? `The lab got HTTP ${status} from the gateway, which gave no verdict` : 'The lab could not reach the gateway';
  return {
    layer: 'agent', product: 'lab simulated hook', step: 'failure-policy', outcome: refused ? 'blocked' : 'info', cause, who: agent,
    message: refused
      ? `${reached} and FailClosed is on, so ${status ? "the lab's own failure policy" : 'the hook'} refused this ${kindName(kind)} in ${agentName(agent)}'s own shape. That is the lab's own stop, not a gateway decision.`
      : `${reached}. ${failClosed ? `FailClosed is on, but ${agentName(agent)}'s hook for this event cannot refuse` : 'FailClosed is off'}, so the action proceeds and the lab records a gap. No decision was made about the action.`,
    detail: { agent, kind, failClosed: !!failClosed },
  };
}

// ---- What the lab receives from the AI Gateway (Real) ------------------------------------------------------------------------------------------
const RECEIVED = 'This is the reply the lab received, not a gateway log line.';
const CALL = 'the message/send call';
// One reply -> one event. `sent` is sendToAiGuard()'s answer: { status, body, mapped }. The lab's own mapping (aiguard.js) is reused to tell the kinds of
// reply apart, but a row says what the lab received, not what the lab then decided: a JSON-RPC error that is not the measured policy-block message, a task
// that is not completed and the redaction marker (the lab's reading of an echoed prompt) are information, never a pass or a refusal.
// A reply the lab cannot read or map (not JSON, an unknown shape, an unrecognized JSON-RPC error) is information: never a pass and never a refusal.
export function replyEvent({ sent, agent }) {
  const status = Number.isInteger(sent.status) ? sent.status : null;
  const code = sent.mapped?.reasonCode;
  const done = (layer, outcome, cause, message, detail) => ({ layer, product: 'AI Gateway reply', step: layer === 'privilege' ? 'ai-guard-reply' : 'gateway-reply', outcome, cause, who: agent, message: `${message} ${RECEIVED}`, detail: { status, ...detail } });
  if (sent.mapped?.decision === 'info' && code !== 'INFO-AIGUARD-NOT-COMPLETED') return done('gateway', 'info', `http-${status}`, `The gateway answered ${CALL} with HTTP ${status}. The lab reads that as the gateway's reply status (a credential check for 401 and 403, a fault for 5xx), not as a policy decision, so the lab holds no verdict and this is information.`, {});
  if (code === 'DENY-AIGUARD-BLOCKED') return done('privilege', 'refused', 'policy-stop', `The gateway answered ${CALL} with a JSON-RPC error that carries the policy-block message the lab measured on 2026-11-06: the lab reads that as AI Guard stopping the request.`, {});
  if (code === 'DENY-AIGUARD-REDACTED') return done('privilege', 'info', 'redaction-marker', `The gateway completed the task and its reply carries a [REDACTED:...] marker. The lab reads that as the data-loss policy stopping the text, but the gateway did not report a verdict, so this is information.`, { state: 'completed' });
  if (sent.body?.error) return done('gateway', 'info', 'error-reply', `The gateway answered ${CALL} with a JSON-RPC error that is not the measured policy-block message. It carries no verified policy verdict and is not an allow.`, {});
  if (!sent.mapped) return done('gateway', 'info', 'unreadable-reply', `The gateway answered ${CALL} with HTTP ${status} and a body the lab cannot read as a verdict. It carries no verified policy verdict and is not an allow.`, {});
  // The last mapped answer (mapGatewayAnswer gives no other code): a completed task with no marker.
  const state = String(sent.body?.result?.status?.state ?? '');
  return state === 'completed'
    ? done('privilege', 'allowed', 'completed', `The gateway completed the task for this action and its reply carries no redaction marker: the lab reads that as AI Guard raising no block.`, { state })
    : done('privilege', 'info', 'not-completed', `The gateway answered ${CALL} with a task that is not completed yet, so there is no verdict to count as a pass.`, { state });
}

export const NO_REPLY_NOTE = 'The lab got no reply from the gateway (it did not connect, it timed out or the connection dropped), so there is no row and no pass. The failure policy (the lab\'s own code) answered: it is in the stdout lines, not a row here.';

// ---- Stdout lines ----------------------------------------------------------------------------------------------------------------------------
export function decisionLine(ev, at, runId, mode) {
  const result = ev.noReply ? 'no-reply' : RESULT[ev.outcome];
  return `${at} ${SERVICE} decision step=${lineValue(ev.step)} layer=${lineValue(ev.layer, 12)} actor=${field(ev.who)} result=${result} cause=${lineValue(ev.cause)} mode=${lineValue(mode, 8)} run=${lineValue(runId)}`;
}

// ---- The run log -----------------------------------------------------------------------------------------------------------------------------
// A handle that does nothing, for a recorder that could not start: the evaluation answers as it always did. `began: true` with no `runId` is the answer's way of
// saying the evaluation ran and no record was kept; `began: false` is only for an action that never reached the engine.
export const NO_RUN = { event() {}, reply() {}, noReply() {}, setLabel() {}, abandon() {}, close: () => ({ runId: null, began: true, mode: null }) };

export function createRunLog({ write = (line) => process.stdout.write(`${line}\n`), clock = () => Date.now(), workspaces } = {}) {
  const part = crypto.randomBytes(3).toString('hex'); // so an id never repeats after a restart, and the counter never repeats across workspaces or a Reset
  let made = 0;
  const stamp = () => iso(clock());
  // An offline run's lines say mode=offline, so a line can never be read as a gateway's answer.
  const lineMode = (run) => (run.offline ? 'offline' : run.mode);
  // Store the event, then write its line. Every caller is its own `safely`, and the write is the last thing done, so a write that throws loses that one line only.
  const add = (run, ev, reply) => {
    const at = stamp();
    const e = { ...ev, at, reply, seq: run.events.length };
    run.events.push(e);
    write(decisionLine(e, at, run.id, lineMode(run)));
  };

  // The lab turned a request away before anything was evaluated (a body, mode, config or agent it does not take): its own stop, one line, no run. The code is
  // one the lab wrote, never typed text.
  const turnedAway = (code) => safely('turned-away', () => write(decisionLine({ step: 'request-check', layer: 'lab', who: '-', outcome: 'blocked', cause: code }, stamp(), '-', '-')));

  return {
    turnedAway,
    // The decision for an event a hook posted to the lab's gateway route (a hook run by hand): the lab made it, one line, no run.
    hookDecision(ev, mode) { safely('hook-decision', () => write(decisionLine(ev, stamp(), '-', mode))); },
    // Begin a run for one evaluation. Nothing is written until its first event, so a request that fails validation begins nothing.
    // `offline` marks a Real run answered by this lab's rules; `label` is the sentence kept with its record (Real only).
    open({ ws, mode, offline = false, label = null }) {
      const run = safely('open', () => ({ id: `ev-${part}-${++made}`, ws, mode, offline: mode === 'real' && offline, label, startedAt: stamp(), endedAt: null, events: [], notes: [] }));
      if (!run) return NO_RUN;
      const answer = (runId, began) => ({ runId, began, mode, ...(run.offline ? { offline: true } : {}) });
      return {
        event: (ev) => safely('event', () => add(run, ev, false)),
        reply: (ev) => safely('reply', () => add(run, ev, true)),
        // A call that got no reply is a line and a note on the lanes, never a row.
        noReply: (ev, note) => safely('no-reply', () => { if (!run.notes.includes(note)) run.notes.push(note); write(decisionLine({ ...ev, noReply: true }, stamp(), run.id, lineMode(run))); }),
        // What the record says decided this run, once the outcome is known.
        setLabel: (text) => { run.label = text; },
        // The evaluation ended in an error answer. A run that never got as far as an event is the lab turning the request away (one run=- line). A run that began
        // keeps what it wrote: its stdout lines carry its id and the error answer carries none, so the record route must still find it.
        abandon: (code) => {
          if (run.events.length === 0 && run.notes.length === 0) { if (code) turnedAway(code); return; }
          run.endedAt = stamp();
          safely('abandon', () => workspaces.addRun(ws, run));
        },
        // The run ends when its answer is built: it is stored then, so an open run is never in the list and never pushed out of it.
        close() {
          return safely('close', () => {
            run.endedAt = stamp();
            const began = run.events.length > 0 || run.notes.length > 0;
            if (began) workspaces.addRun(ws, run);
            return answer(began ? run.id : null, began);
          }) ?? answer(null, true);
        },
      };
    },
  };
}

// ---- The records -----------------------------------------------------------------------------------------------------------------------------
const WHY = {
  authorize: 'This lab does not call PingOne Authorize: nothing here is an Authorize decision.',
  resource: 'The lab evaluates the action and never runs it: an MCP call is judged, not made, so no tool server exists to log anything.',
  mock: {
    privilege: 'The gateway was not reached, so the lab\'s rules made no decision about this action.',
    gateway: 'In Mock nothing is sent to a gateway: the lab reads its recorded table (or applies its own failure policy), so no gateway took part.',
  },
  offline: {
    privilege: 'The lab\'s rules made no decision about this action.',
    gateway: "not called: offline. No AI Gateway is set, so this lab's own rules answer the hook, in the server's own process.",
  },
  real: {
    person: 'The lab has no sign-in. The developer it passes in the call\'s metadata is a MOCK certificate subject, simulated even in Real, and the gateway does not verify it: nothing here is a person\'s sign-in.',
    agent: 'The coding agent and its hook are simulated by the lab. The gateway receives only the agent\'s name in the call\'s metadata and does not verify it, and the lab reads no gateway log.',
    privilege: 'The lab holds no AI Guard verdict for this run (no call was made, it got no reply, or the reply was not a verdict) and reads no Privilege log: its SIEM index and console activity log are not read here.',
    gateway: 'The lab holds no gateway row for this run (an AI Guard verdict is shown under Privilege) and reads no log of the gateway itself.',
  },
};

const rowOf = (e) => ({ at: e.at, product: e.product, outcome: e.outcome, message: e.message, detail: { ...e.detail, eventSeq: e.seq } });
// Ties (several events in one millisecond) are put back in the order the events were written, ids are renumbered to match, and the ordering key is dropped.
function inEventOrder(rec) {
  const stamped = rec.rows.filter((r) => r.at !== null).sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.detail.eventSeq - b.detail.eventSeq);
  const clean = (r, i) => { const { eventSeq: _order, ...detail } = r.detail; return { ...r, id: `r${i + 1}`, detail }; };
  return { ...rec, rows: [...stamped.map(clean), ...rec.rows.filter((r) => r.at === null)] };
}

// The record of one stored run. Mock and Real offline are `simulated` rows (the lab's own rules computed them); Real with a gateway is `response` rows (what the lab received).
export async function runRecord(run, { clock = Date.now } = {}) {
  const gateway = run.mode === 'real' && !run.offline;
  const events = run.events.filter((e) => e.reply === gateway); // beside a gateway reply, the lab's own computations (the failure policy) are stdout lines, not rows
  const why = WHY[gateway ? 'real' : run.offline ? 'offline' : 'mock'];
  const rec = await createRunObservability({ clock }).collectRun({
    runId: run.id, startedAt: run.startedAt, endedAt: run.endedAt, source: gateway ? 'real' : 'mock',
    layers: LAYERS.map((layer) => {
      const rows = events.filter((e) => e.layer === layer).map(rowOf);
      const noReply = run.notes.length > 0 && (layer === 'privilege' || layer === 'gateway');
      return { layer, products: [], reason: noReply ? run.notes.join(' ') : (why[layer] ?? WHY[layer]), ...(gateway ? { responses: rows } : { simulated: rows }) };
    }),
  }); // no correlation: this lab reads no logs, so nothing is matched and no id is declared; names stay readable
  return { ...inEventOrder(rec), ...(run.label ? { label: run.label } : {}) };
}

// The Provenance card: one mock `git push` through the lab's own mock proxy. Pure and deterministic, no I/O, no outbound call.
// The deck's claim is one line (an agent-authored push can carry a proxy-added trailer line naming the agent). The trailer key, its line
// form, where it sits, the agent name, the process origins and the reason codes are the lab's own (data.js says so, PROV_LAB_INVENTED).
// The failure policy is the lab's existing one: unreachable means continue and record the gap, unless FailClosed says refuse.
import { PROV_AGENT, PROV_PUSH, PROV_SCENARIOS, PROV_TRAILER_KEY } from './data.js';
import { fillDeep } from './cast.js';
import { identityFrom, mockCertSubject } from './identity.js';

export const PROVENANCE_IDS = PROV_SCENARIOS.map((s) => s.id);
export const trailerLine = () => `${PROV_TRAILER_KEY}: ${PROV_AGENT}`;

const ORIGIN_LABEL = {
  'agent-process': `started by the coding agent ${PROV_AGENT} (its hook reports that name)`,
  'person-shell': "started from the developer's own terminal, no agent in the chain",
};

export function provenancePush({ scenario, cast, down = false, failClosed = false }) {
  const sc = PROV_SCENARIOS.find((s) => s.id === scenario);
  if (!sc) return null;
  const push = fillDeep(PROV_PUSH, cast);
  const who = identityFrom(mockCertSubject(cast));
  const agent = sc.origin === 'agent-process' ? PROV_AGENT : null;
  const trailer = trailerLine();
  const reachable = !down;

  let outcome; let reasonCode; let reason; let received = null; let stepTrailer; let stepPush;
  if (!reachable && failClosed) {
    outcome = 'refused_uninspected'; reasonCode = 'PROV-GAP-REFUSED';
    reason = 'The proxy could not inspect the push, FailClosed is on, so the push is refused and the gap is recorded.';
    stepTrailer = 'None: the proxy was not reached, so nothing could be added.';
    stepPush = 'Refused by the lab\'s failure policy (FailClosed true). The remote receives nothing.';
  } else if (!reachable) {
    outcome = 'continued_uninspected'; reasonCode = 'PROV-GAP-CONTINUED';
    reason = agent
      ? 'The proxy could not inspect the push, so the trailer could not be added. The push continues without it and the gap is recorded for review.'
      : 'The proxy could not inspect the push. The push continues and the gap is recorded for review.';
    received = push.message;
    stepTrailer = 'None: the proxy was not reached, so nothing could be added.';
    stepPush = 'Continues without a trailer, and a gap is recorded (FailClosed false).';
  } else if (agent) {
    outcome = 'trailer_added'; reasonCode = 'PROV-TRAILER-ADDED';
    reason = `The push came from the agent's process, so the proxy added one trailer line naming ${PROV_AGENT}.`;
    received = `${push.message}\n\n${trailer}`;
    stepTrailer = `Added by the proxy: ${trailer}`;
    stepPush = 'Passes, with the trailer line at the end of the tip commit message.';
  } else {
    outcome = 'no_trailer'; reasonCode = 'PROV-PERSON-NO-TRAILER';
    reason = 'The push came from the developer\'s own terminal, no agent wrote it, so the proxy adds nothing.';
    received = push.message;
    stepTrailer = 'None: no agent wrote this push.';
    stepPush = 'Passes unchanged.';
  }

  const gap = reachable ? null : {
    agent: agent || 'none (the developer)', kind: 'git_push', identity: who.identity, device: who.device, failClosed: !!failClosed,
    outcome: failClosed ? 'refused' : 'proceeded', reasonCode, reason, summary: `push ${push.branch} to ${push.remote}`.slice(0, 100),
  };
  const steps = [
    { n: 1, label: 'Who and where', result: `${who.identity} on device ${who.device}, read from the MOCK certificate subject.` },
    { n: 2, label: 'Where the process came from', result: `${sc.origin}: ${ORIGIN_LABEL[sc.origin]}.` },
    { n: 3, label: 'Proxy inspecting', result: reachable ? 'Yes: the push reaches the mock proxy.' : 'No: the mock proxy is unreachable.' },
    { n: 4, label: 'The trailer', result: stepTrailer },
    { n: 5, label: 'The push', result: stepPush },
  ];
  return {
    source: 'mock', scenario: sc.id, title: sc.title, lesson: sc.lesson, origin: sc.origin, agent,
    identity: { identity: who.identity, device: who.device, mock: true }, push,
    inspection: reachable ? 'available' : 'unavailable', failClosed: !!failClosed,
    outcome, reasonCode, reason, trailer: outcome === 'trailer_added' ? trailer : null, received, steps, gap,
  };
}

// The same, and the gap goes into the workspace's gap list (the list the Gateway down tab shows).
export function runProvenance({ scenario, cast, down, failClosed, ws, workspaces }) {
  const out = provenancePush({ scenario, cast, down, failClosed });
  if (out?.gap) workspaces.addGap(ws, { ...out.gap, scenario, mode: 'mock' });
  return out;
}

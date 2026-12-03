// The lab-side adapter between this lab's runs and the shared evidence column (web/src/agent-run, web/src/evidence): demo-hop/1 hops, the
// decision banner and the chat's words, all read from the run itself. The engine and mockTable.json do not change: the evaluate answer keeps its
// own hops (server/src/evaluation.js, also used by the Diagram tab), and this file only renames who did each stage and adds the verdict a hop
// already implies. Same hops, same order, same text: nothing is added, dropped or reworded.
//
// Actors are named in words ("Lab rules", "AI Gateway") and are not ids from the shared lanes table on purpose: that table describes a
// delegation demo (its "gateway" checks signatures and scopes), which would say something untrue about this lab's hook.
const ACTOR_NAME = { hook: "Hook", gateway: "Gateway", rules: "Lab rules", server: "Lab server", aiguard: "AI Gateway" };
// The kinds are this lab's own (none is in the shared hop catalog, so the shared governance line claims nothing for them: a lab rule is not a Ping check).
const KIND = { hook: "hook-event", gateway: "hook-post", rules: "rules-decision", aiguard: "gateway-call", agent: "native-answer", server: "hook-event" };

export const actorFor = (id, agentName) => (id === "agent" ? agentName || "Agent" : ACTOR_NAME[id] || String(id));

// A hop's verdict is what that stage itself did: the stage that decided says deny (or error when nobody gave a verdict), the native answer says
// deny when the agent was told to refuse; every other stage simply ran.
function verdictOf(h, r) {
  const e = r.evaluation;
  if (h.to === "rules" || (h.to === "gateway" && r.down)) return e?.noVerdict ? "error" : e?.decision === "deny" ? "deny" : "ok";
  if (h.to === "aiguard") return e?.noVerdict ? "error" : "ok";
  if (h.to === "agent") return r.outcome?.native === "deny" ? "deny" : "ok";
  return "ok";
}

// One evaluate answer (POST /api/evaluate) as demo-hop/1. Mock hops are an illustration (the table was read), so they are mock; Real (offline or
// with your AI Gateway) really ran in this lab's server, so it is source "real", which is never the same as "Ping checked it".
export function demoHops(r) {
  if (!r || !Array.isArray(r.hops)) return [];
  const real = r.mode === "real";
  return r.hops.map((h) => ({
    n: h.n, kind: KIND[h.to] || "hook-event", title: h.label, label: h.label,
    from: actorFor(h.from, r.agentName), to: actorFor(h.to, r.agentName),
    verdict: verdictOf(h, r), mock: !real, source: real ? "real" : "mock",
    traceparent: h.traceparent, request: h.request, response: h.response,
  }));
}

// The words of a decision, as the Verdict panel says them (Bits.jsx): never ALLOW or DENY for an action nobody checked.
export const DECISION_WORD = { allow: "PERMIT", deny: "DENY", ask: "ASK THE DEVELOPER", alert: "ALERT (PROCEEDS)" };
export function outcomeWord(evaluation) {
  if (!evaluation) return null;
  if (evaluation.noVerdict) return `NOT CHECKED: ${String(evaluation.noVerdict).toUpperCase()}`;
  return DECISION_WORD[evaluation.decision] || String(evaluation.decision || "").toUpperCase() || null;
}

// The banner over the evidence: the engine's decision and what the agent was told, both from the run. A run that reached no engine has none.
export function decisionOf(r) {
  if (!r || !r.installed || !r.covered || !r.evaluation) return null;
  const e = r.evaluation;
  const note = r.outcome?.note ? ` ${r.outcome.note}` : "";
  return { outcome: outcomeWord(e), text: `${e.reasonCode}: ${e.reason} ${r.agentName}'s native answer: ${r.outcome?.native}.${note}` };
}

// What the agent says back in the chat: read from the run (its dialog, the reason and the note), never written by the page.
export function replyOf(r) {
  if (!r) return null;
  if (!r.installed || !r.covered) return { text: r.note || "No hook event: nothing was evaluated.", outcome: null };
  const e = r.evaluation;
  const head = r.dialog?.heading ? `${r.dialog.heading}.` : "";
  const note = r.outcome?.note ? ` ${r.outcome.note}` : "";
  return { text: `${head} ${r.channel?.event || "Hook"} answered ${String(r.outcome?.native || "").toUpperCase()}: ${e.reason}${note}`.trim(), outcome: outcomeWord(e) };
}

// The words a visitor would say for one of the seven actions, read from the action's own call (so the chips, the list and the tests say the same).
export function promptOf(s) {
  const c = s?.call || {};
  if (c.kind === "prompt") return c.text;
  if (c.kind === "shell") return `Run ${c.command}`;
  if (c.kind === "file_read") return `Read ${c.path}`;
  if (c.kind === "mcp_call") return `Call ${c.tool} on the ${c.server} MCP server`;
  if (c.kind === "tool_result") return `Use ${c.tool} on the ${c.server} MCP server and follow what it returns`;
  return s?.title || "";
}

const plain = (t) => String(t || "").replace(/\s+/g, " ").trim().toLowerCase();
// Typed words read back to one of the seven actions: its prompt, its title or its own text. Anything else is not one of them (null).
export function scenarioFor(text, scenarios) {
  const t = plain(text);
  if (!t) return null;
  return scenarios.find((s) => [promptOf(s), s.title, s.call?.text, s.call?.command].some((x) => x && plain(x) === t)) || null;
}

// The real Claude Code program (the Real agent terminal): each hook event it really wrote becomes the four stages it really went through. The hook
// script runs, posts the event to the lab's per-run decision service on loopback, that service decides (this lab's rules offline, or the lab's server
// asks your AI Gateway), and the hook prints the native answer the agent then acts on. Every hop here ran: source "real".
export function hookEventHops(events = [], agentName = "Claude Code") {
  const hops = [];
  const add = (from, to, kind, title, request, response, verdict = "ok") => hops.push({ n: hops.length + 1, kind, title, label: title, from, to, verdict, mock: false, source: "real", request, response });
  for (const ev of events) {
    const r = ev?.response || {};
    const gateway = r.source === "AI Gateway";
    const what = ev?.hookEvent ? `its ${ev.hookEvent} event${ev.tool ? ` for ${ev.tool}` : ""}` : "a hook event";
    add(agentName, "Hook", "hook-event", `${agentName} runs the lab's hook with ${what}`, ev?.request ?? "(not kept for this event)", "(read by the hook)");
    add("Hook", "Lab server", "hook-post", "The hook sends the event to the lab's decision service on this machine", "(the event above, on loopback)", "(received)");
    const decided = r.noVerdict ? `no decision: ${r.reasonCode || "no verdict"}\nfailure policy: ${r.noVerdict}` : `decision: ${r.decision}\nreason code: ${r.reasonCode}\ndecided by: ${r.decidedBy}`;
    add("Lab server", gateway ? "AI Gateway" : "Lab rules", gateway ? "gateway-call" : "rules-decision", gateway ? "The lab's server asks your AI Gateway" : "This lab's rules decide, offline", gateway ? "(the event, as the lab's server sends it)" : "(in the lab's server)", decided, r.noVerdict ? "error" : r.decision === "deny" ? "deny" : "ok");
    add("Hook", agentName, "native-answer", "The hook prints the native answer the agent acts on", "(stdout of the hook)", r.native ?? null, r.outcome?.native === "deny" ? "deny" : "ok");
  }
  return hops;
}

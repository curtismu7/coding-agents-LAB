import { maskText } from "../../server/src/mask.js"; // the lab's adapter over the shared masker (the Dockerfile copies it into the web build)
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
// Only a run that called your AI Gateway is real. Mock reads a table and Real offline is this lab's own rules in its own process: both simulated.
export const calledGateway = (r) => r?.mode === "real" && r?.realState === "gateway";

// With your AI Gateway, the 'rules' stage is not the lab's rules: it is the lab reading the gateway's reply for a verdict (evaluation.js, MAPPING).
export const actorFor = (id, agentName, r = null) => (id === "agent" ? agentName || "Agent" : id === "rules" && calledGateway(r) ? "Reply mapping" : ACTOR_NAME[id] || String(id));

// A hop's verdict is what that stage itself did: the stage that decided says deny (or error when nobody gave a verdict), the native answer says
// deny when the agent was told to refuse; every other stage simply ran. With your AI Gateway the gateway decided, so its step carries the deny and
// the lab's mapping of its reply simply ran.
function verdictOf(h, r) {
  const e = r.evaluation;
  const decided = e?.noVerdict ? "error" : e?.decision === "deny" ? "deny" : "ok";
  if (h.to === "aiguard") return decided;
  if (h.to === "rules") return calledGateway(r) ? "ok" : decided;
  if (h.to === "gateway" && r.down) return decided;
  if (h.to === "agent") return r.outcome?.native === "deny" ? "deny" : "ok";
  return "ok";
}

// One evaluate answer (POST /api/evaluate) as demo-hop/1.
export function demoHops(r) {
  if (!r || !Array.isArray(r.hops)) return [];
  const real = calledGateway(r);
  return r.hops.map((h) => ({
    n: h.n, kind: KIND[h.to] || "hook-event", title: h.label, label: h.label,
    from: actorFor(h.from, r.agentName, r), to: actorFor(h.to, r.agentName, r),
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

// What the agent says back in the chat: read from the run (its masked action, dialog, reason and note), never written by the page.
// The action is dialogFor's masked server summary, including the prompt/shell/read/MCP/tool-result detail, so the reply says what this run actually judged.
export function replyOf(r) {
  if (!r) return null;
  if (!r.installed || !r.covered) return { text: r.note || "No hook event: nothing was evaluated.", outcome: null };
  const e = r.evaluation;
  const head = r.dialog?.heading ? `${r.dialog.heading}.` : "";
  const action = r.dialog?.action ? ` Action judged: ${r.dialog.action}.` : "";
  const note = r.outcome?.note ? ` ${r.outcome.note}` : "";
  return { text: `${head}${action} ${r.channel?.event || "Hook"} answered ${String(r.outcome?.native || "").toUpperCase()}: ${e.reason}${note}`.trim(), outcome: outcomeWord(e) };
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

// The real Claude Code program: each hook event it really wrote becomes the stages it really went through. The program and its hook really run, and the
// hook really posts to the lab's per-run decision service on loopback (source "real"). Then: an event the lab does not evaluate is one step and nothing
// is decided; offline, this lab's rules decide (simulated, like Mock); with your AI Gateway the lab's server calls it, and when it gives no verdict (or
// no reply) that call is drawn as failed and the hook's failure policy is what answered. Last, the hook prints the native answer the agent acts on.
const word = (r) => (r.noVerdict ? `no verdict: the hook's failure policy answered (${r.noVerdict})` : `decision: ${r.decision}`);
export function hookEventHops(events = [], agentName = "Claude Code") {
  const hops = [];
  const add = (from, to, kind, title, request, response, verdict = "ok", real = true) => hops.push({ n: hops.length + 1, kind, title, label: title, from, to, verdict, mock: !real, source: real ? "real" : "mock", request, response });
  for (const ev of events) {
    const r = ev?.response || {};
    const what = ev?.hookEvent ? `its ${ev.hookEvent} event${ev.tool ? ` for ${ev.tool}` : ""}` : "a hook event";
    if (r.handled === false) {
      add(agentName, "Hook", "hook-event", `${agentName} runs the lab's hook with ${what}: not an event the lab evaluates, so nothing was decided`, ev?.request ?? "(not kept for this event)", r.native ?? {});
      continue;
    }
    add(agentName, "Hook", "hook-event", `${agentName} runs the lab's hook with ${what}`, ev?.request ?? "(not kept for this event)", "(read by the hook)");
    add("Hook", "Lab server", "hook-post", "The hook sends the event to the lab's decision service on this machine", "(the event above, on loopback)", "(received)");
    if (r.source === "lab failure policy") {
      add("Lab server", "AI Gateway", "gateway-call", "The lab's server asks your AI Gateway: no verdict came back", "(the event, as the lab's server sends it)", r.decidedBy || "no verdict", "error");
      add("Lab server", "Hook", "failure-policy", "No verdict, so the hook's failure policy answers", "(in the lab's server)", `${word(r)}\nreason code: ${r.reasonCode}`, r.decision === "deny" ? "deny" : "ok");
    } else if (r.source === "AI Gateway") {
      add("Lab server", "AI Gateway", "gateway-call", "The lab's server asks your AI Gateway", "(the event, as the lab's server sends it)", `${word(r)}\nreason code: ${r.reasonCode}\ndecided by: ${r.decidedBy}`, r.decision === "deny" ? "deny" : "ok");
    } else {
      add("Lab server", "Lab rules", "rules-decision", "This lab's rules decide, offline", "(in the lab's server)", `${word(r)}\nreason code: ${r.reasonCode}\ndecided by: ${r.decidedBy}`, r.decision === "deny" ? "deny" : "ok", false);
    }
    add("Hook", agentName, "native-answer", "The hook prints the native answer the agent acts on", "(stdout of the hook)", r.native ?? null, r.outcome?.native === "deny" ? "deny" : "ok");
  }
  return hops;
}

// The banner beside the real terminal, by exactly the rule of the Real agent panels (RealAgentTab, "How it ended") once the run has ended: its own
// deciding event; else, for any end but stopped or timed out, an earlier refusal (the first deny); else no hook event decided it. A stopped or timed-out
// run is never said to be decided. While the run is still going, the last event the lab evaluated (never one it did not).
const ENDED = { stopped: ["STOPPED", "The run was stopped before it ended on its own."], timeout: ["TIMED OUT", "The run was stopped at the time limit."] };
export function realDecisionOf(hooks = [], result = null, agentName = "Claude Code") {
  const ran = hooks.filter(Boolean);
  const evaluated = (h) => h?.response && h.response.handled !== false;
  const native = (r) => `${agentName}'s native answer: ${r.outcome?.native || "none"}.`;
  const say = (ev) => {
    const r = ev.response || {};
    if (r.noVerdict) return { outcome: outcomeWord(r), text: `${r.reasonCode}: no verdict came back, so the hook's failure policy answered. ${native(r)}` };
    return { outcome: outcomeWord(r), text: `${r.reasonCode}: decided by ${r.decidedBy}. ${native(r)}` };
  };
  if (result) {
    if (result.decision) return say(ran.find((h) => h.hookEvent === result.decision.hookEvent && evaluated(h)) || { response: result.decision });
    if (ENDED[result.ended]) { const [word, text] = ENDED[result.ended]; return { outcome: word, text: `${text} No hook event is named as its outcome.` }; }
    const refusal = (result.hookEvents || ran).find((h) => evaluated(h) && h.response.decision === "deny");
    if (refusal) return say(refusal);
    return { outcome: "NO DECISION", text: `The run ended (${result.ended || "ended"}) and no hook event decided it.` };
  }
  const last = [...ran].reverse().find(evaluated);
  if (last) return say(last);
  const any = ran[ran.length - 1];
  return any ? { outcome: "NOT EVALUATED", text: `${any.hookEvent || "This hook event"} is not an event the lab evaluates, so nothing was decided.` } : null;
}

// Words typed into the chat (Mock only) as an action of your own. Only an explicit marker names a kind: "$ <command>" or "run: <command>" a shell
// command, "read: <path>" a file read (a path: no spaces), "mcp: <server> <tool> [input]" an MCP call, "tool result: <text>" a tool result. Anything
// else is a prompt, and so is ANY text carrying a credential, whatever its marker (third review of #53): the whole text then goes as a prompt, so the
// secret-in-prompt rule refuses it (a file path is never scanned for secrets, and a command or tool result would only alert).
const MARKERS = [[/^(\$\s+)(\S[\s\S]*)$/, "shell"], [/^(run:\s*)(\S[\s\S]*)$/i, "shell"], [/^(read:\s*)(\S+)$/i, "file_read"], [/^(mcp:\s*)(\S[\s\S]*)$/i, "mcp_call"], [/^(tool result:\s*)(\S[\s\S]*)$/i, "tool_result"]];
export function typedAction(text) {
  const t = String(text || "").trim();
  if (maskText(t) !== t) return { kind: "prompt", text: t, marker: "" };
  for (const [re, kind] of MARKERS) { const m = re.exec(t); if (m) return { kind, text: m[2].trim(), marker: `${m[1].trim()} ` }; }
  return { kind: "prompt", text: t, marker: "" };
}

// The visitor's own action as the lab answered it: rebuilt from the MASKED call the server sends back (a credential typed into it is never shown or
// saved raw), behind the marker the visitor typed ("$ ", "run: ", "RUN: " ...). An MCP call shows the tool only when one was typed.
export function ownWords(r, typed = null) {
  const c = r?.call || {};
  const marker = typed?.marker || "";
  if (c.kind === "shell") return `${marker || "run: "}${c.command}`;
  if (c.kind === "file_read") return `${marker || "read: "}${c.path}`;
  if (c.kind === "mcp_call") { const toolTyped = typed ? typed.text.trim().split(/\s+/).length > 1 : true; return `${marker || "mcp: "}${[c.server, toolTyped ? c.tool : null, c.args?.input].filter(Boolean).join(" ")}`; }
  if (c.kind === "tool_result") return `${marker || "tool result: "}${c.result}`;
  return c.text ?? c.summary ?? "";
}

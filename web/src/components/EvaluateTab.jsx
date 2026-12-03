import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getJson, postJson } from "../api";
import { visible } from "../safeText";
import { AuditTable, ChannelNote, ClaimTag, AgentDialog, Findings, Hops, HOT_ANSWER, HOT_REQUEST, Json, Verdict } from "./Bits";
import CursorWindow from "./CursorWindow";
import ClaudeWindow from "./ClaudeWindow";
import RunObs from "./RunObs";
import RealAgentTab from "./RealAgentTab";
import AgentRunLayout from "../agent-run/AgentRunLayout";
import AgentColumn from "../agent-run/AgentColumn";
import EvidenceColumn from "../agent-run/EvidenceColumn";
import { useRevealedHops } from "../agent-run/useRevealedHops";
import { nowOf } from "../agent-run/nowLine";
import { decisionOf, demoHops, hookEventHops, outcomeWord, promptOf, replyOf, scenarioFor } from "../evidenceHops";

// Everything shown here comes from the run's own answer (its mode, its state, its label): a later switch or settings change never relabels a finished decision.
const evaluationTitle = (r) => {
  if (r.evaluation.noVerdict) return "2. No evaluation: the failure policy answered";
  if (r.realState === "offline" || (r.mode === "mock" && r.label)) return "2. This lab's rules";
  return "2. The gateway's evaluation";
};

export function ResultView({ r }) {
  const runs = <RunObs mode={r.mode} obs={r.obs} />; // rule 27: what each layer logged for this run
  if (!r.installed) return <><p className="panel" data-state="warn" data-testid="untouched">{visible(r.note)}</p>{runs}</>;
  if (!r.covered) return <><p className="panel" data-state="warn" data-testid="not-covered">{visible(r.note)}</p>{runs}</>;
  return (
    <div className="stack" data-testid="result">
      {r.label && <p className="panel run-label" data-testid="decided-label">{visible(r.label)}</p>}
      <div className="cols">
        <section className="panel" aria-label="The request the hook sends">
          <h3 className="panel__sub">1. What {r.agentName} writes to the hook</h3>
          <p className="muted">Identity and device come from the machine certificate. Here it is a MOCK subject: <code data-testid="cert">{visible(r.certSubject)}</code> (fingerprint {r.identity.fingerprint}).</p>
          <Json value={r.hookRequest} label="hook request" testId="hook-request" hot={HOT_REQUEST} />
          <p data-testid="who">Who: <b>{visible(r.identity.identity)}</b> on device <b>{visible(r.identity.device)}</b></p>
        </section>
        <section className="panel" aria-label="The evaluation">
          <h3 className="panel__sub">{evaluationTitle(r)}</h3>
          <Verdict evaluation={r.evaluation} />
          <Findings findings={r.evaluation.findings} noVerdict={r.evaluation.noVerdict} />
        </section>
      </div>
      <div className="cols">
        <section className="panel" aria-label="The native response">
          <h3 className="panel__sub">3. {r.agentName}&apos;s native response (stdout of the hook)</h3>
          <p data-testid="engine-line">{r.evaluation.noVerdict ? "No decision was made. The failure policy answers native " : <>Engine decision <span className="tag">{r.evaluation.decision}</span> becomes native </>}<span className="tag" data-testid="native-decision">{r.outcome.native}</span></p>
          {r.outcome.note && <p className="muted" data-testid="outcome-note">{visible(r.outcome.note)}</p>}
          <ChannelNote channel={r.channel} />
          <Json value={r.native} label="native response" testId="native-response" hot={HOT_ANSWER} />
        </section>
        <section className="panel" aria-label="The permission dialog">
          <h3 className="panel__sub">4. What the developer sees in {r.agentName}</h3>
          <AgentDialog dialog={r.dialog} agentId={r.agent} />
        </section>
      </div>
      <Hops hops={r.hops} traceId={r.traceId} />
      {runs}
    </div>
  );
}

const KINDS = [["prompt", "Prompt"], ["shell", "Shell command"], ["file_read", "File read (a path)"], ["mcp_call", "MCP call (server tool input)"], ["tool_result", "Tool result"]];

// The four panels of the old Evaluate tab, now in the evidence column beside the agent: one shown at a time, all kept on the page (their ids and
// their Form | JSON choice stay), then the raw hops and the run's record (rule 27). The words are the old panels' words.
const PANELS = [["decision", "Decision"], ["request", "Hook request"], ["native", "Native answer"], ["developer", "What the developer sees"]];
// The run's record (rule 27) needs the page's width, so the Agent tab shows it under the two columns (RunRecord).
export function EvidencePanels({ r }) {
  const [on, setOn] = useState("decision");
  if (!r.installed) return <p className="panel" data-state="warn" data-testid="untouched">{visible(r.note)}</p>;
  if (!r.covered) return <p className="panel" data-state="warn" data-testid="not-covered">{visible(r.note)}</p>;
  return (
    <div className="stack" data-testid="result">
      {r.label && <p className="panel run-label" data-testid="decided-label">{visible(r.label)}</p>}
      <div className="seg" role="group" aria-label="What this decision shows" data-testid="evidence-panels">
        {PANELS.map(([id, label]) => <button key={id} type="button" aria-pressed={on === id} onClick={() => setOn(id)} data-testid={`panel-${id}`}>{label}</button>)}
      </div>
      <section className="panel" aria-label="The request the hook sends" hidden={on !== "request"}>
        <h3 className="panel__sub">1. What {r.agentName} writes to the hook</h3>
        <p className="muted">Identity and device come from the machine certificate. Here it is a MOCK subject: <code data-testid="cert">{visible(r.certSubject)}</code> (fingerprint {r.identity.fingerprint}).</p>
        <Json value={r.hookRequest} label="hook request" testId="hook-request" hot={HOT_REQUEST} />
        <p data-testid="who">Who: <b>{visible(r.identity.identity)}</b> on device <b>{visible(r.identity.device)}</b></p>
      </section>
      <section className="panel" aria-label="The evaluation" hidden={on !== "decision"}>
        <h3 className="panel__sub">{evaluationTitle(r)}</h3>
        <Verdict evaluation={r.evaluation} />
        <Findings findings={r.evaluation.findings} noVerdict={r.evaluation.noVerdict} />
      </section>
      <section className="panel" aria-label="The native response" hidden={on !== "native"}>
        <h3 className="panel__sub">3. {r.agentName}&apos;s native response (stdout of the hook)</h3>
        <p data-testid="engine-line">{r.evaluation.noVerdict ? "No decision was made. The failure policy answers native " : <>Engine decision <span className="tag">{r.evaluation.decision}</span> becomes native </>}<span className="tag" data-testid="native-decision">{r.outcome.native}</span></p>
        {r.outcome.note && <p className="muted" data-testid="outcome-note">{visible(r.outcome.note)}</p>}
        <ChannelNote channel={r.channel} />
        <Json value={r.native} label="native response" testId="native-response" hot={HOT_ANSWER} />
      </section>
      <section className="panel" aria-label="The permission dialog" hidden={on !== "developer"}>
        <h3 className="panel__sub">4. What the developer sees in {r.agentName}</h3>
        <AgentDialog dialog={r.dialog} agentId={r.agent} />
      </section>
      <Hops hops={r.hops} traceId={r.traceId} />
    </div>
  );
}

// Which window the agent column holds. The drawn Cursor and Claude windows are Mock only (they say so in their own chrome), so in Real those two are the
// shared chat like the other four; "real" is the actual Claude Code program in its terminal.
const windowOf = ({ realProgram, mode, agent }) => (realProgram ? "real" : mode === "mock" && agent === "cursor" ? "cursor" : mode === "mock" && agent === "claude-code" ? "claude" : "chat");
const initialsOf = (name) => String(name || "AI").split(/[\s-]+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const NO_HOOK = {
  api: "Claude API · text only sends text to the model and back: no hook runs, so there is no hook decision to show here. The evidence fills again when you go back to Scripted · offline.",
  agent: "Real Claude · simulated tools makes no hook decision: its tool cards, approvals and virtual files are in the window. The evidence fills again when you go back to Scripted · offline.",
};
const FOLD_KEY = "codingagents.evidence-folded";
const readFold = () => { try { return window.localStorage.getItem(FOLD_KEY) === "true"; } catch { return false; } };

// The evidence column: the shared EvidenceColumn, its hops revealed as the run goes, beside the agent. A lab-side fold hides it (to a rail, or a bar
// under 900px) and keeps it mounted, so a run still arriving goes on; the chat beside it is never touched by the fold.
function Evidence({ live, hops, runKey, decision, real, cast, folded, onFold, lead, replace, saveTurns, children }) {
  const [selected, setSelected] = useState(null);
  useEffect(() => { setSelected(null); }, [runKey]);
  const rail = useRef(null); const hide = useRef(null); const moved = useRef(false);
  useEffect(() => { if (!moved.current) return; moved.current = false; (folded ? rail : hide).current?.focus(); }, [folded]);
  const fold = (v) => { moved.current = true; onFold(v); };
  const count = hops.length ? `${live.revealed} of ${hops.length} hops` : "nothing run yet";
  return (
    <div className={`ca-evidence${folded ? " ca-evidence--folded" : ""}`} data-testid="evidence-wrap">
      {folded && <button ref={rail} type="button" className="ca-evidence__rail" aria-expanded="false" onClick={() => fold(false)} data-testid="evidence-unfold"><span aria-hidden="true">‹</span> Show the evidence <span className="muted">{count}</span></button>}
      <div hidden={folded} className="ca-evidence__body">
        <EvidenceColumn hops={hops} shown={live.shown} started={live.revealed > 0} selected={selected} onSelect={setSelected} onCloseDetail={() => setSelected(null)}
          decision={live.done ? decision : null} working={live.playing} JsonView={Json} onReplay={live.replay} onSkip={live.skip} saveTurns={saveTurns}
          views={["sequence", "reel", "topology"]} real={real} starterCast={cast} runKey={runKey} active={!folded} lead={lead} replace={replace}
          hint="Pick a step for what went over the wire at that stage."
          headerExtra={<button ref={hide} type="button" className="evcol__act" aria-expanded="true" onClick={() => fold(true)} data-testid="evidence-fold">Hide the evidence</button>}>
          {children}
        </EvidenceColumn>
      </div>
    </div>
  );
}

// The Agent tab (spec docs/specs/2026-12-03-agent-tab-four-tabs.md; it was the Evaluate tab and the Real agent tab). The agent's own window on the left
// (the drawn Claude and Cursor windows, the shared chat for the other four, the real Claude Code terminal), the evidence of the last decision beside it.
// Everything shown comes from the run's own answer (its mode, its state, its label): a later switch or settings change never relabels a finished decision.
export default function EvaluateTab({ story, mode, realState = null, realReason = "", config, resetSignal, onRun = null, onStale = null, realProgram = false, onRealProgram = null }) {
  const [agent, setAgent] = useState(mode === "mock" ? "cursor" : story.agents[0].id);
  const [scenario, setScenario] = useState(story.scenarios[0].id);
  const [custom, setCustom] = useState({ kind: "prompt", text: "" });
  const [useCustom, setUseCustom] = useState(false);
  const [res, setRes] = useState(null);
  const [runKey, setRunKey] = useState(0);
  const [error, setError] = useState(null);
  const [audit, setAudit] = useState([]);
  const [cursorError, setCursorError] = useState(null);
  const [claudeError, setClaudeError] = useState(null);
  const [claudeSource, setClaudeSource] = useState("scripted");
  const [running, setRunning] = useState(false);
  const [turns, setTurns] = useState([]);
  const [history, setHistory] = useState([]);
  const [folded, setFolded] = useState(readFold);
  const controller = useRef(null);
  const seq = useRef(0);
  const turnSeq = useRef(0);
  const pickRequest = useRef(null); // a pick from a window or the chat owns this selection change, its result and any error: the effect must not run it again
  const seenReset = useRef(resetSignal);
  const resetting = seenReset.current !== resetSignal;
  seenReset.current = resetSignal; // render-time gate: the newly keyed client must never receive the pre-Reset result, even for one passive-effect pass
  const real = mode === "real";
  const offline = real && realState === "offline";
  const customOn = useCustom && !real;
  const sc = story.scenarios.find((s) => s.id === scenario);
  const busy = running;
  const a = story.agents.find((x) => x.id === agent) || story.agents[0];
  const win = windowOf({ realProgram, mode, agent });
  const fold = (v) => { setFolded(v); try { window.localStorage.setItem(FOLD_KEY, String(v)); } catch { /* the choice lasts for this page only */ } };

  // One evaluate request: { status: "ok", body } | { status: "stale" } (a newer action, a switch or Reset took its place) | { status: "failed", text }.
  const request = useCallback(async (c, scenarioId, agentId) => {
    controller.current?.abort(); // deliberate new action: cancel the old fetch, never let its answer win
    const own = new AbortController(); controller.current = own;
    setRunning(true);
    const mine = ++seq.current;
    // An action you type is offered in Mock only, so it is always sent as Mock.
    const body = { mode: c ? "mock" : mode, agent: agentId, vertical: story.vertical, config, ...(c ? { custom: c } : { scenario: scenarioId }) };
    setRes(null); setCursorError(null); setError(null);
    try {
      const { ok, body: b } = await postJson("/api/evaluate", body, own.signal);
      if (mine !== seq.current || (ok && b.agent !== agentId)) return { status: "stale" };
      if (ok) {
        setRes(b); setRunKey((k) => k + 1); onRun?.(b);
        getJson("/api/audit").then((j) => { if (mine === seq.current) setAudit(j.audit); }, () => {});
        return { status: "ok", body: b };
      }
      setRes(null); onRun?.(null);
      if (["lab_in_mock", "gateway_decides"].includes(b.error)) onStale?.(); // the server is in another mode than the page: ask it which
      if (["cursor", "claude-code"].includes(agentId) && mode === "mock" && !c) (agentId === "cursor" ? setCursorError : setClaudeError)(b);
      else setError(`${b.error}: ${b.detail || b.message || ""}`);
      return { status: "failed", text: `${b.error}${b.detail || b.message ? `: ${b.detail || b.message}` : ""}` };
    } catch (e) {
      if (mine === seq.current && e.name !== "AbortError") {
        setRes(null); onRun?.(null);
        if (["cursor", "claude-code"].includes(agentId) && mode === "mock" && !c) (agentId === "cursor" ? setCursorError : setClaudeError)({ error: "request_failed", detail: String(e.message || e) });
        else setError("request failed");
        return { status: "failed", text: "the lab's server did not answer" };
      }
      return { status: "stale" };
    } finally {
      if (mine === seq.current) { setRunning(false); controller.current = null; }
    }
  }, [mode, realState, story.vertical, config]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = useCallback(async (c, scenarioId, agentId) => { const r = await request(c, scenarioId, agentId); return r.status === "ok" ? r.body : null; }, [request]);

  // The chat belongs to one agent, one mode and one workspace: another agent, a switch or Reset starts it again (the history too, so "tried" is true).
  const clearChat = () => { setTurns([]); setHistory([]); };
  useEffect(() => {
    ++seq.current; controller.current?.abort(); setRunning(false);
    setAudit([]); setCursorError(null); setClaudeError(null); setRes(null); onRun?.(null); clearChat();
  }, [resetSignal]);
  useEffect(() => () => { ++seq.current; controller.current?.abort(); }, []); // abandon an old-mode/vertical request on unmount
  // A switch of mode or of Real's state mid-run: the answer still on its way belongs to the old one, so it is dropped (declared before the effect below, which then runs afresh).
  const shownState = useRef(`${mode}|${realState}`);
  useEffect(() => {
    if (shownState.current === `${mode}|${realState}`) return;
    shownState.current = `${mode}|${realState}`;
    ++seq.current; controller.current?.abort(); setRunning(false); clearChat();
  }, [mode, realState]);
  useEffect(() => {
    if (pickRequest.current) { pickRequest.current = null; return; } // the pick owns this selection, its result and any error; the effect must not clear either
    setRes(null); onRun?.(null);
    if (!customOn && !realProgram) {
      setClaudeError(null);
      run(null, scenario, agent);
    }
  }, [mode, realState, agent, scenario, customOn, resetSignal, realProgram, run]);

  const chooseAgent = (id) => {
    if (realProgram) onRealProgram?.(false);
    if (id === agent) return;
    ++seq.current; controller.current?.abort(); setRes(null); setCursorError(null); setClaudeError(null); setRunning(false); clearChat(); setAgent(id);
  };
  const chooseReal = () => { if (realProgram) return; ++seq.current; controller.current?.abort(); setRes(null); setRunning(false); clearChat(); onRealProgram?.(true); };
  const chooseScenario = (id) => {
    if (scenario === id && !customOn) return;
    ++seq.current; controller.current?.abort(); setRes(null); setCursorError(null); setClaudeError(null); setRunning(false); setUseCustom(false); setScenario(id);
  };
  // A pick from a window or the chat: select the action (the panels under the layout follow) and run it once, here.
  const runPicked = (id) => {
    if (scenario !== id || customOn) pickRequest.current = id; // only a real selection change needs one-shot effect suppression; an exact replay has no following effect
    setScenario(id); setUseCustom(false);
    return request(null, id, agent);
  };
  const runCursor = (id) => (mode !== "mock" || agent !== "cursor" ? Promise.resolve(null) : runPicked(id).then((r) => (r.status === "ok" ? r.body : null)));
  const runClaude = (id) => {
    if (mode !== "mock" || agent !== "claude-code") return Promise.resolve(null);
    if (scenario !== id || customOn) pickRequest.current = id;
    chooseScenario(id);
    return run(null, id, agent);
  };
  const judgeOwn = (c) => { setCustom(c); setUseCustom(true); if (!customOn) pickRequest.current = "custom"; return request(c, scenario, agent); };

  // The chat (criterion 21): the visitor's own words are the turn; the reply is read from the run. A turn whose run was replaced says so and shows nothing of it.
  const turnFor = (id, r) => setTurns((ts) => ts.map((t) => (t.id !== id ? t : r.status === "ok"
    ? { id, you: t.you, who: a.name, working: false, ...replyOf(r.body), steps: demoHops(r.body) }
    : { id, you: t.you, who: a.name, working: false, text: r.status === "failed" ? `Nothing was decided: ${r.text}. Try again.` : "Nothing from this request is shown: a newer action, a switch or Reset replaced it." })));
  const send = async (you, start) => {
    const id = ++turnSeq.current;
    setTurns((ts) => [...ts, { id, you, working: true }]);
    turnFor(id, await start());
  };
  // A pick is remembered by its title (that is what the chips show, so "tried" works); typed words are remembered as typed, for the Up arrow.
  const say = (s, typed = null) => { setHistory((h) => [...h, typed ?? s.title]); return send(typed ?? promptOf(s), () => runPicked(s.id)); };
  const ask = (text) => {
    const typed = String(text).trim();
    if (!typed) return;
    const s = scenarioFor(typed, story.scenarios);
    if (s) { say(s, typed); return; }
    setHistory((h) => [...h, typed]);
    if (real) {
      const id = ++turnSeq.current;
      setTurns((ts) => [...ts, { id, you: typed, who: a.name, text: "In Real only the seven scripted actions run, and nothing you type is sent to an AI Gateway, so I sent nothing. Pick one of them below, or switch the header to Mock to have this lab's rules judge your own prompt." }]);
      return;
    }
    send(typed, () => judgeOwn({ kind: "prompt", text: typed }));
  };

  const hops = useMemo(() => demoHops(res), [res]);
  const evKey = res ? `run-${runKey}` : `none-${runKey}`; // a cleared result is a run of its own (nothing), so no count of the old run stays on screen
  const live = useRevealedHops({ hops, runKey: evKey }); // here, above the chat and the evidence, so the chat's Now line follows the same reveal
  const castOf = (agentName) => [agentName, ...(real ? ["Lab server", realState === "gateway" ? "AI Gateway" : "Lab rules"] : ["Hook", "Gateway", "Lab rules"])].map((id) => ({ id, label: id }));
  const noHook = win === "claude" && NO_HOOK[claudeSource];
  const replace = noHook ? <div className="notice" data-tone="info" role="status" data-testid="no-hook-decision"><p className="notice__body">{NO_HOOK[claudeSource]}</p></div> : null;
  const lead = error ? <p className="field-error" role="alert" data-testid="eval-error">Could not run ({visible(error)}).</p> : null;
  const last = turns[turns.length - 1];
  const d = decisionOf(res);
  const status = busy || last?.working ? "running" : d?.outcome === "DENY" ? "refused" : res ? "done" : "ready";
  const byKind = Object.keys(story.kindLabel).map((k) => ({ label: story.kindLabel[k], items: story.scenarios.filter((s) => s.kind === k).map((s) => ({ id: s.id, text: s.title, title: promptOf(s), testId: `prompt-${s.id}`, onPick: () => say(s) })) })).filter((g) => g.items.length);
  const firstOfKind = Object.keys(story.kindLabel).map((k) => story.scenarios.find((s) => s.kind === k)).filter(Boolean).slice(0, 3); // a short "Try one" list; All prompts has every action

  const evidence = (
    <Evidence live={live} hops={hops} runKey={evKey} decision={replace ? null : d} real={real} cast={castOf(a.name)} folded={folded} onFold={fold} lead={lead} replace={replace} saveTurns={turns.slice(-1)}>
      {!replace && res && <EvidencePanels r={res} />}
    </Evidence>
  );
  const left = win === "cursor" ? <div className="ca-agent" data-window="cursor"><CursorWindow key={resetSignal} scenarios={story.scenarios} result={!resetting && res?.agent === "cursor" ? res : null} runScenario={runCursor} host={story.cast.castHost} repo={story.cast.castRepo} resetSignal={resetSignal} running={busy} busy={busy} error={cursorError} /></div>
    : win === "claude" ? <div className="ca-agent" data-window="claude"><ClaudeWindow key={resetSignal} scenarios={story.scenarios} result={!resetting && res?.agent === "claude-code" ? res : null} runScenario={runClaude} running={busy} activeScenario={scenario} customOn={customOn} resetSignal={resetSignal} onSourceChange={setClaudeSource} />{claudeError && <p className="field-error" role="alert">Scripted run failed: {visible(claudeError.error)}. Pick the prompt again to retry.</p>}</div>
    : <AgentColumn key={`${agent}|${mode}|${resetSignal}`}
        agent={{ initials: initialsOf(a.name), name: a.name, actingFor: `${visible(story.cast.castAgentId)} · ${visible(story.cast.castBrand)}` }}
        status={status} now={hops.length && !replace ? nowOf(live) : null}
        starter={{ title: `${a.name}, with this lab's hook`, blurb: real ? `Pick one of the seven actions: ${a.name}'s hook event goes to ${offline ? "this lab's rules, offline" : "your AI Gateway"} and the evidence beside this chat draws every step. In Real nothing you type is sent.` : `Ask ${a.name} to do something, or pick a prompt. Each one goes through ${a.name}'s hook (simulated) and the evidence beside this chat draws every step.` }}
        turns={turns} scrollKey={last ? `${last.id}:${last.working ? 1 : 0}` : ""}
        chips={{ label: "Try one", items: firstOfKind.map((s) => ({ id: s.id, text: s.title, onPick: () => say(s) })) }}
        picker={{ heading: "All prompts", label: "All prompts", groups: byKind }}
        composer={{ kind: "chat", onSubmit: ask, running: busy, maxLength: 2000, history, inputId: "agent-composer", placeholder: real ? "Pick a prompt: in Real only the seven run" : `Ask ${a.name}, or pick a prompt` }} />;

  return (
    <div className="stack" data-testid="agent-tab">
      <section className="panel">
        <h2 className="panel__title">Talk to a coding agent and watch its hook decide <ClaimTag label={story.claimLabel} /></h2>
        <div className="seg" role="group" aria-label="Agent" data-testid="agent-picker">
          {story.agents.map((x) => <button key={x.id} type="button" aria-pressed={!realProgram && agent === x.id} onClick={() => chooseAgent(x.id)} data-testid={`ev-agent-${x.id}`}>{x.name}</button>)}
          <button type="button" aria-pressed={realProgram} onClick={chooseReal} data-testid="ev-agent-real">Claude Code (real program)</button>
        </div>
        {!realProgram && <p className="muted" data-testid="evaluate-mode-note">{offline ? "Real, offline: no AI Gateway is set, so this lab's own rules answer the hook, in the server's own process. Nothing leaves this machine. The agent, the device and the action stay simulated." : real ? "Real: the hook event goes to your one configured AI Gateway. Only a verdict this lab recognizes in the reply is shown as the gateway's. The agent, the device and the action stay simulated." : "Mock: the decision and the native answer come from a table generated from the same engine."}</p>}
        {!realProgram && <p className="muted" data-testid="scan-limit">Limit: for any one field only the first 4000 and the last 4000 characters are scanned; a longer field is trimmed to those two ends. Something only in the middle of a very long field is not seen.</p>}
      </section>
      {realProgram
        ? <RealAgentTab key={story.vertical} story={story} mode={mode} realState={realState} realReason={realReason} config={config} resetSignal={resetSignal} onStale={onStale}
            layout={({ left: l, right, below, hooks }) => <><RealLayout left={l} right={right} hooks={hooks} folded={folded} onFold={fold} realState={realState} />{below}</>} />
        : <AgentRunLayout agent={left} evidence={evidence} />}
      {!realProgram && (
        <section className="panel" aria-label="Every action, and your own">
          <h3 className="panel__sub">Every action, for any agent</h3>
          <div className="seg" role="group" aria-label="Action">
            {story.scenarios.map((s) => <button key={s.id} type="button" aria-pressed={!customOn && scenario === s.id} onClick={() => chooseScenario(s.id)} data-testid={`sc-${s.id}`}>{s.title}</button>)}
          </div>
          {!customOn && <p className="lesson" data-testid="lesson">{sc.lesson} <span className="tag">{story.kindLabel[sc.kind]}</span></p>}
          {!customOn && <Json value={sc.call} label="the action" testId="action" hot={["command", "path", "text", "tool", "result"]} />}
          <details open={customOn}>
            <summary>Your own action {real ? "(not in Real)" : ""}</summary>
            {real ? <p className="muted" data-testid="custom-not-real">What you type is judged in Mock only and is never sent to an AI Gateway. Switch the header to Mock to try an action of your own.</p> : (<>
              <p className="muted" data-testid="custom-note">Not from the table: this lab&apos;s own rules judge what you type, in the server&apos;s own process. Nothing leaves this machine, and no agent runs.</p>
              <form className="form" onSubmit={(e) => { e.preventDefault(); setUseCustom(true); run(custom, scenario, agent); }}>
                <label>Kind of action
                  <select value={custom.kind} onChange={(e) => setCustom({ ...custom, kind: e.target.value })} data-testid="custom-kind">{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                </label>
                <label>Text (at most 2000 characters; shown as text, never run)
                  <textarea rows={3} value={custom.text} maxLength={2000} onChange={(e) => setCustom({ ...custom, text: e.target.value })} data-testid="custom-text" />
                </label>
                <button type="submit" className="primary" data-testid="custom-run" disabled={!custom.text.trim()}>Judge with the lab&apos;s rules</button>
              </form>
            </>)}
          </details>
        </section>
      )}
      {!realProgram && res && !replace && <RunObs mode={res.mode} obs={res.obs} />}
      {!realProgram && (
        <section className="panel">
          <AuditTable audit={audit} caption="Audit trail of this workspace: who ran what on which laptop (prompt text redacted)" />
        </section>
      )}
    </div>
  );
}

// The real Claude Code program: its controls and terminal on the left, its hook events drawn in the evidence column on the right, with the tab's own
// panels (the hook events one by one, the decision, how it ended, the run's record and the audit trail) under the views.
function RealLayout({ left, right, hooks, folded, onFold, realState }) {
  const hops = useMemo(() => hookEventHops(hooks, "Claude Code"), [hooks]);
  const runKey = hooks.length ? "run" : "none"; // one run: new events carry on the reveal; a new run starts from no events
  const live = useRevealedHops({ hops, runKey });
  const lastEv = hooks[hooks.length - 1]?.response;
  const decision = lastEv ? { outcome: outcomeWord(lastEv) || "RESULT", text: `${lastEv.reasonCode || ""}: decided by ${lastEv.decidedBy || lastEv.source || "the hook"}. Claude Code's native answer: ${lastEv.outcome?.native || "none"}.` } : null;
  const cast = ["Claude Code", "Hook", "Lab server", realState === "gateway" ? "AI Gateway" : "Lab rules"].map((id) => ({ id, label: id }));
  return (
    <AgentRunLayout agent={<div className="ca-agent stack" data-window="real">{left}</div>}
      evidence={<Evidence live={live} hops={hops} runKey={runKey} decision={decision} real cast={cast} folded={folded} onFold={onFold} saveTurns={[]}>{right}</Evidence>} />
  );
}

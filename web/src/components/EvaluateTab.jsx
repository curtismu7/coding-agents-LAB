import { useCallback, useEffect, useRef, useState } from "react";
import { getJson, postJson } from "../api";
import { visible } from "../safeText";
import { AuditTable, ChannelNote, ClaimTag, AgentDialog, Findings, Hops, HOT_ANSWER, HOT_REQUEST, Json, Verdict } from "./Bits";
import CursorWindow from "./CursorWindow";
import ClaudeTerminal from "./ClaudeTerminal";
import RunObs from "./RunObs";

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

export default function EvaluateTab({ story, mode, realState = null, config, resetSignal, onRun = null, onStale = null }) {
  const [agent, setAgent] = useState(mode === "mock" ? "cursor" : story.agents[0].id);
  const [scenario, setScenario] = useState(story.scenarios[0].id);
  const [custom, setCustom] = useState({ kind: "prompt", text: "" });
  const [useCustom, setUseCustom] = useState(false);
  const [res, setRes] = useState(null);
  const [error, setError] = useState(null);
  const [audit, setAudit] = useState([]);
  const [cursorError, setCursorError] = useState(null);
  const [terminalError, setTerminalError] = useState(null);
  const [running, setRunning] = useState(false);
  const controller = useRef(null);
  const seq = useRef(0);
  const cursorRequest = useRef(null);
  const claudeRequest = useRef(null);
  const seenReset = useRef(resetSignal);
  const resetting = seenReset.current !== resetSignal;
  seenReset.current = resetSignal; // render-time gate: the newly keyed client must never receive the pre-Reset result, even for one passive-effect pass
  const real = mode === "real";
  const offline = real && realState === "offline";
  const customOn = useCustom && !real;
  const sc = story.scenarios.find((s) => s.id === scenario);
  const busy = running;

  const run = useCallback(async (c, scenarioId, agentId) => {
    controller.current?.abort(); // deliberate new action: cancel the old fetch, never let its answer win
    const own = new AbortController(); controller.current = own;
    setRunning(true);
    const mine = ++seq.current;
    // An action you type is offered in Mock only, so it is always sent as Mock.
    const body = { mode: c ? "mock" : mode, agent: agentId, vertical: story.vertical, config, ...(c ? { custom: c } : { scenario: scenarioId }) };
    setRes(null); setCursorError(null); setError(null);
    try {
      const { ok, body: b } = await postJson("/api/evaluate", body, own.signal);
      if (mine !== seq.current || (ok && b.agent !== agentId)) return null;
      if (ok) {
        setRes(b); onRun?.(b);
        getJson("/api/audit").then((j) => { if (mine === seq.current) setAudit(j.audit); }, () => {});
        return b;
      }
      setRes(null); onRun?.(null);
      if (["lab_in_mock", "gateway_decides"].includes(b.error)) onStale?.(); // the server is in another mode than the page: ask it which
      if (["cursor", "claude-code"].includes(agentId) && mode === "mock" && !c) (agentId === "cursor" ? setCursorError : setTerminalError)(b);
      else setError(`${b.error}: ${b.detail || b.message || ""}`);
      return null;
    } catch (e) {
      if (mine === seq.current && e.name !== "AbortError") {
        setRes(null); onRun?.(null);
        if (["cursor", "claude-code"].includes(agentId) && mode === "mock" && !c) (agentId === "cursor" ? setCursorError : setTerminalError)({ error: "request_failed", detail: String(e.message || e) });
        else setError("request failed");
      }
      return null;
    } finally {
      if (mine === seq.current) { setRunning(false); controller.current = null; }
    }
  }, [mode, realState, story.vertical, config]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    ++seq.current; controller.current?.abort(); setRunning(false);
    setAudit([]); setCursorError(null); setTerminalError(null); setRes(null); onRun?.(null);
  }, [resetSignal]);
  useEffect(() => () => { ++seq.current; controller.current?.abort(); }, []); // abandon an old-mode/vertical request on unmount
  // A switch of mode or of Real's state mid-run: the answer still on its way belongs to the old one, so it is dropped (declared before the effect below, which then runs afresh).
  const shownState = useRef(`${mode}|${realState}`);
  useEffect(() => {
    if (shownState.current === `${mode}|${realState}`) return;
    shownState.current = `${mode}|${realState}`;
    ++seq.current; controller.current?.abort(); setRunning(false);
  }, [mode, realState]);
  useEffect(() => {
    if (cursorRequest.current) { cursorRequest.current = null; return; } // runCursor owns this selection, its result and any error; the effect must not clear either
    if (claudeRequest.current) { claudeRequest.current = null; return; } // the terminal's one Fill script owns this same result
    setRes(null); onRun?.(null);
    if (!customOn) {
      setTerminalError(null);
      run(null, scenario, agent);
    }
  }, [mode, realState, agent, scenario, customOn, resetSignal, run]);

  const chooseAgent = (id) => {
    if (id === agent) return;
    ++seq.current; controller.current?.abort(); setRes(null); setCursorError(null); setTerminalError(null); setRunning(false); setAgent(id);
  };
  const chooseScenario = (id) => {
    if (scenario === id && !customOn) return;
    ++seq.current; controller.current?.abort(); setRes(null); setCursorError(null); setTerminalError(null); setRunning(false); setUseCustom(false); setScenario(id);
  };
  const runCursor = (id) => {
    if (mode !== "mock" || agent !== "cursor") return Promise.resolve(null);
    if (scenario !== id || useCustom) cursorRequest.current = id; // only a real selection change needs one-shot effect suppression; an exact replay has no following effect
    setScenario(id); setUseCustom(false);
    return run(null, id, agent); // run owns cancellation and sequencing; the effect skips only this selection change
  };

  const runClaude = (id) => {
    if (mode !== "mock" || agent !== "claude-code") return Promise.resolve(null);
    // Selecting the scripted prompt below keeps the ordinary action panels and their scenario in sync.
    if (scenario !== id || customOn) claudeRequest.current = id;
    chooseScenario(id);
    return run(null, id, agent);
  };

  return (
    <div className="stack">
      <section className="panel">
        <h2 className="panel__title">Evaluate an action through an agent&apos;s hook <ClaimTag label={story.claimLabel} /></h2>
        <p className="muted" data-testid="evaluate-mode-note">{offline ? "Real, offline: no AI Gateway is set, so this lab's own rules answer the hook, in the server's own process. Nothing leaves this machine. The agent, the device and the action stay simulated." : real ? "Real: the hook event goes to your one configured AI Gateway. Only a verdict this lab recognizes in the reply is shown as the gateway's. The agent, the device and the action stay simulated." : "Mock: the decision and the native answer come from a table generated from the same engine."}</p>
        <p className="muted" data-testid="scan-limit">Limit: for any one field the gateway scans the first 4000 and the last 4000 characters; the hook trims a longer field to those two ends before posting. Something only in the middle of a very long field is not seen.</p>
        {mode === "mock" && agent === "cursor" && <CursorWindow key={resetSignal} scenarios={story.scenarios} result={!resetting && res?.agent === "cursor" ? res : null} runScenario={runCursor} host={story.cast.castHost} repo={story.cast.castRepo} resetSignal={resetSignal} running={busy} busy={busy} error={cursorError} />}
        {mode === "mock" && agent === "claude-code" && <><ClaudeTerminal key={resetSignal} scenarios={story.scenarios} result={!resetting && res?.agent === "claude-code" ? res : null} runScenario={runClaude} running={busy} activeScenario={scenario} customOn={customOn} resetSignal={resetSignal} />{terminalError && <p className="field-error" role="alert">Scripted run failed: {visible(terminalError.error)}. Your draft is retained.</p>}</>}
        <h3 className="panel__sub">Agent</h3>
        <div className="seg" role="group" aria-label="Agent">
          {story.agents.map((a) => <button key={a.id} type="button" aria-pressed={agent === a.id} onClick={() => chooseAgent(a.id)} data-testid={`ev-agent-${a.id}`}>{a.name}</button>)}
        </div>
        <h3 className="panel__sub">Action</h3>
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
      {error && <p className="field-error" role="alert" data-testid="eval-error">Could not run ({visible(error)}).</p>}
      {res ? <ResultView r={res} /> : !error && <p className="muted">{customOn ? "Type an action and press Run." : "Loading..."}</p>}
      <section className="panel">
        <AuditTable audit={audit} caption="Audit trail of this workspace: who ran what on which laptop (prompt text redacted)" />
      </section>
    </div>
  );
}

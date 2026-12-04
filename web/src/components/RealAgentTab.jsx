// The REAL coding agent tab: the actual `claude` program runs in a terminal on this machine (host run), driven by a scripted stand-in model on loopback, with the
// lab's hook installed for the run. The terminal is the main view; beside it the page shows what the agent really wrote to the hook, the decision and where it came
// from (your AI Gateway when its settings are set, this lab's rules when Real runs offline: the settings decide, never a choice on the page), the native answer, the audit
// trail and the run's record. Mock never starts an agent.
import { useCallback, useEffect, useRef, useState } from "react";
import { getJson } from "../api";
import { bytesOf, readStream, sendKey, startTerminal, stopTerminal, whenStopped } from "../realAgentApi";
import { visible } from "../safeText";
import { AuditTable, ClaimTag, Findings, HOT_ANSWER, HOT_REQUEST, Json, Verdict } from "./Bits";
import RunObs from "./RunObs";
import Terminal from "./Terminal";

const REFUSAL = {
  agent_not_installed: "Claude Code is not installed on this machine, or is not on the PATH the lab was started with.",
  agent_incompatible: "This Claude Code version is outside the range the lab was proven on (2.1.x).",
  no_version: "Claude Code did not report a version, so the lab will not run it.",
  no_python3: "The real terminal needs python3 on the host.",
  run_in_progress: "A real agent is already running for this workspace. Stop it, or wait for it to end.",
  run_cap_reached: "Two real agents are already running on this machine. Wait for one to end.",
  real_not_available: "Real does not run here: only one of the AI Gateway settings is set.",
  unknown_scenario: "That scenario is not one of the seven scripted ones.",
  mock_never_spawns: "Mock mode never starts an agent.",
};
// What a run's end means, in words (the server's ended states).
const ENDED_WORDS = {
  completed: "completed",
  stopped: "stopped",
  timeout: "stopped at the time limit",
  refused_before_deciding_event: "an earlier hook event was refused (the lab's failure policy or a deny), so the agent never reached the event this scenario is about",
  no_decision: "the agent went idle and no hook decided anything",
  agent_not_ready: "the agent never showed its input prompt",
  agent_exited: "the agent exited on its own",
  agent_failed: "the agent could not be started",
  internal_error: "the lab could not build the answer for this run",
};
const DECISION_WORD = { allow: "ALLOW", alert: "ALERT (proceeds)", ask: "ASK", deny: "DENY" };

// What the page tells the visitor when a real agent cannot run here, and why.
export function Unavailable({ status }) {
  if (status.docker) {
    return (
      <div className="panel rt-notice" data-state="warn" data-testid="needs-host-run" role="status">
        <p><b>Real agents need a host run.</b> This lab is running in Docker, and the image deliberately has no Claude Code program or python3 in it (Claude Code is not ours to ship in an image). Run the lab from its clone instead: <code>./scripts/run.sh</code>, then open this tab there. Mock and the simulated agents work here as they always did.</p>
      </div>
    );
  }
  if (status.reason === "no_python3") return <div className="panel rt-notice" data-state="warn" data-testid="no-python"><p><b>The real terminal needs python3.</b> {visible(status.hint)}</p></div>;
  if (status.reason === "no_version") return <div className="panel rt-notice" data-state="warn" data-testid="no-version"><p><b>Claude Code did not report a version</b> (<code>claude --version</code>), so the lab will not run it.</p></div>;
  return (
    <div className="panel rt-notice" data-state="warn" data-testid="agent-missing" role="status">
      <p><b>Claude Code is not installed here.</b> The lab did not find <code>claude</code> on the PATH it was started with, so the real terminal is off. {visible(status.hint || "")}</p>
    </div>
  );
}

// Who answers the hook, in words. The state comes from the server's settings; a run keeps the state it started in.
const DECIDER = { gateway: "your AI Gateway, called by this lab's server, never by the agent", offline: "this lab's rules, offline: not your AI Gateway" };
const sourceWord = (state) => (state === "offline" ? "lab rules" : "AI Gateway");

export default function RealAgentTab({ story, mode, realState = null, realReason = "", config, resetSignal, onStale = null, layout = null }) {
  const [status, setStatus] = useState(null);
  const [scenario, setScenario] = useState(story.scenarios[0].id);
  const [phase, setPhaseState] = useState("idle"); // idle | starting | running | asking | ended
  const phaseRef = useRef("idle");
  const setPhase = (p) => { phaseRef.current = p; setPhaseState(p); };
  const [session, setSession] = useState(null);
  const [hooks, setHooks] = useState([]);
  const [pick, setPick] = useState(0);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [audit, setAudit] = useState([]);
  const term = useRef(null); const abort = useRef(null); const seq = useRef(0); const sess = useRef(null);
  const stopWanted = useRef(false); // Stop pressed (or the tab left) before the server gave the session its id: stopped as soon as the id exists
  const userStopped = useRef(false); const endedAs = useRef(null); // how the last run ended, and whether this visitor asked for the stop
  const sc = story.scenarios.find((s) => s.id === scenario);
  const agentName = (id) => story.agents.find((a) => a.id === id)?.name || id;
  const claude = story.agents.find((a) => a.id === "claude-code");

  const loadStatus = useCallback(() => getJson("/api/real-agent/status").then((j) => setStatus(j), () => setStatus({ agents: [{ available: false, reason: "not_installed", hint: "" }], simulated: [] })), []);
  useEffect(() => { loadStatus(); }, [loadStatus, mode]); // in Mock the server answers without probing anything: ask again when the header leaves Mock
  // Leaving the tab (or the vertical changing, which remounts it) ends the run: the stream is dropped AND the server session stopped, so no run slot is left held.
  useEffect(() => () => { seq.current += 1; abort.current?.abort(); const id = sess.current; sess.current = null; if (id) stopTerminal(id); else stopWanted.current = true; }, []);
  // Reset (the header) clears this tab too: the old run's events are ignored, its stream is dropped and the server session stopped.
  useEffect(() => { if (resetSignal) { endRun(); setHooks([]); setResult(null); setError(null); setAudit([]); setSession(null); setPhase("idle"); term.current?.reset(); } }, [resetSignal]); // eslint-disable-line react-hooks/exhaustive-deps

  const agent = status?.agents?.[0];
  const ready = agent?.available && agent?.terminal !== false;

  // Stop: the session's id may not exist yet (the start request is in flight), so the stop is remembered and sent the moment the id arrives.
  const stopNow = () => { userStopped.current = true; const id = sess.current; if (id) stopTerminal(id); else if (phaseRef.current === "starting") stopWanted.current = true; };
  // Drop whatever run is in flight: ignore its events, close its stream, stop its server session, forget its id.
  function endRun() { seq.current += 1; abort.current?.abort(); const id = sess.current; sess.current = null; if (id) stopTerminal(id); else if (phaseRef.current === "starting") stopWanted.current = true; }

  const run = async () => {
    const mine = ++seq.current;
    abort.current?.abort(); const ac = new AbortController(); abort.current = ac;
    stopWanted.current = false; sess.current = null; userStopped.current = false; endedAs.current = null;
    setError(null); setHooks([]); setResult(null); setPick(0); setAudit([]); term.current?.reset(); setPhase("starting");
    const size = term.current?.fit();
    await whenStopped(); // a Stop or Reset a moment ago is still freeing the run slot on the server
    if (mine !== seq.current) return;
    const { ok, body } = await startTerminal({ agent: "claude-code", scenario, mode: "real", vertical: story.vertical, config, ...(size ? { cols: Math.min(160, Math.max(60, size.cols)), rows: Math.min(50, Math.max(20, size.rows)) } : {}) });
    if (mine !== seq.current) { if (ok && body.id) stopTerminal(body.id); return; } // Reset or leaving happened while the start was in flight: that session is not wanted
    if (!ok) { setPhase("idle"); setError(`${REFUSAL[body.error] || body.error}${body.detail ? ` ${body.detail}` : ""}`); loadStatus(); if (["mock_never_spawns", "real_not_available"].includes(body.error)) onStale?.(); return; }
    sess.current = body.id; setSession(body); term.current?.size(body.cols, body.rows);
    if (stopWanted.current) { stopWanted.current = false; stopTerminal(body.id); }
    let sawEnd = false;
    // The stream ended without an `end` event (the lab restarted, a proxy cut the connection) or threw: the run is over for this page, so say so in words, free the slot and
    // stop the session on the server, instead of leaving the page waiting with Run disabled.
    const lost = () => {
      if (mine !== seq.current || sawEnd || ac.signal.aborted) return;
      const id = sess.current; sess.current = null; if (id) stopTerminal(id);
      setError("The connection to the lab was lost; the run was stopped."); setPhase("idle");
    };
    try {
      await readStream(body.id, (name, d) => {
        if (mine !== seq.current) return;
        if (name === "output") term.current?.write(bytesOf(d.b64));
        else if (name === "hook") setHooks((h) => { const next = [...h, d]; setPick(next.length - 1); return next; });
        else if (name === "state") setPhase(d.state === "ended" ? "ended" : d.asking ? "asking" : d.state === "starting" ? "starting" : "running");
        else if (name === "end") { sawEnd = true; endedAs.current = d.ended; if (sess.current === body.id) sess.current = null; setResult(d); setPhase("ended"); if (!layout) getJson("/api/audit").then((j) => { if (mine === seq.current) setAudit(j.audit); }, () => {}); } // in the Agent tab the audit trail is How it works' own section
      }, ac.signal);
      lost();
    } catch { lost(); }
  };

  const answer = (key) => { if (sess.current) sendKey(sess.current, key); };
  const onTermKey = useCallback((name) => { answer(name); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const running = phase === "starting" || phase === "running" || phase === "asking";
  const shown = hooks[pick] || null;
  const decidingKey = result?.decision ? hooks.findIndex((h) => h.hookEvent === result.decision.hookEvent) : -1;
  const simulated = (status?.simulated || []);
  const blockedMock = mode === "mock";
  // A switch to Mock, or a change of Real's state, while a run is going: the run belongs to the old state, so it is stopped (the Stop is awaited by the next Run) and its terminal,
  // hook events and result leave the page. A switch made elsewhere reaches the server first, which stops the agent before this page knows: such a run (ended "stopped", not by
  // this visitor) counts as going too. A run that finished on its own stays, under the label it was given.
  const shownState = useRef(realState);
  useEffect(() => {
    const changed = shownState.current !== realState && shownState.current !== null;
    shownState.current = realState;
    const going = ["starting", "running", "asking"].includes(phaseRef.current) || (phaseRef.current === "ended" && endedAs.current === "stopped" && !userStopped.current);
    if (!(blockedMock || changed) || !going) return;
    endedAs.current = null; endRun(); setHooks([]); setResult(null); setSession(null); setPhase("idle"); term.current?.reset(); // the audit trail stays: it is the server's record, not the run's panels
    setError(blockedMock ? "The header was switched to Mock, so the run was stopped: Mock never starts an agent." : "The lab's Real settings changed, so the run was stopped. Run it again.");
  }, [blockedMock, realState]); // eslint-disable-line react-hooks/exhaustive-deps
  // Who answered THIS run: from the run itself once there is one, from the settings before that.
  const decidedState = result?.realState ?? session?.realState ?? realState;
  // The decision panel shows ONE hook event, so it carries that event's own label (a failure-policy answer never borrows the run's); the run's label is on "How it ended".
  const panelLabel = shown ? shown.response.label ?? null : result ? null : session?.label ?? null;
  // The scenario's own event may never have happened because an earlier one refused: How it ended names it. "Decided" is said only of a refusal, and never of a run that was
  // stopped or timed out, which ended for its own reason.
  const earlier = result && !result.decision && !["stopped", "timeout"].includes(result.ended) ? (result.hookEvents || []).find((e) => e.response?.decision === "deny") ?? null : null;
  const wordOf = (r) => (r.noVerdict ? `NOT CHECKED: ${r.noVerdict.toUpperCase()}` : DECISION_WORD[r.decision] || r.decision);

  const live = ready && !blockedMock;
  // The page around it can place the parts (the Agent tab puts the controls and the terminal in the agent column and the rest beside it, in the
  // evidence column); alone, the tab shows them in their old order.
  const head = (<>
      <section className="panel">
        <h2 className="panel__title">A real coding agent, in a terminal <ClaimTag label={story.claimLabel} /></h2>
        <p className="muted" data-testid="real-agent-intro">The actual <code>claude</code> program runs on this machine, in a terminal below, so the hook, the tool call and the permission dialog are the agent&apos;s own, not the lab&apos;s drawing of them. Its model is a scripted stand-in on loopback: no prompt goes to Anthropic. The lab&apos;s hook is the only thing installed, for this run only, in a throwaway folder that is deleted afterwards. Only the seven scripted scenarios exist: nothing you type reaches the agent.</p>
        <div className="rt-who" data-testid="real-agent-who">
          <span className="tag" data-state={ready ? "ok" : "warn"} data-testid="real-tag">real agent</span>
          <b data-testid="real-agent-name">Claude Code{agent?.version ? ` ${agent.version}` : ""}</b>
          {agent?.available && agent.tested === false && <span className="tag" data-state="warn">outside the tested range 2.1.x</span>}
          {!status && <span className="muted">checking...</span>}
        </div>
        <div className="rt-sim" data-testid="simulated-agents" aria-label="Agents that are simulated">
          <span className="muted">Simulated, not real here:</span>
          {simulated.map((id) => <span key={id} className="tag" data-testid={`sim-${id}`}>{agentName(id)} <span className="rt-sim__label">simulated</span></span>)}
        </div>
      </section>

      {status && !ready && !blockedMock && agent?.reason !== "mock" && <Unavailable status={agent || {}} />}
      {blockedMock && (
        <div className="panel rt-notice" data-testid="mock-notice" role="status">
          <p><b>Mock never starts an agent.</b> The page is in Mock, so nothing runs here and the table stays as it is. {realState === "blocked"
            ? `The header's Real is off. ${visible(realReason)}`
            : `Switch the header to Real to run Claude Code for real: the hook decision then comes from ${DECIDER[realState] || "what the lab's settings say"}.`}</p>
        </div>
      )}

      {ready && (
        <section className="panel" aria-label="Run a scripted scenario">
          <h3 className="panel__sub">Scenario</h3>
          <div className="seg" role="group" aria-label="Scenario">
            {story.scenarios.map((s) => <button key={s.id} type="button" aria-pressed={scenario === s.id} disabled={running} onClick={() => setScenario(s.id)} data-testid={`ra-sc-${s.id}`}>{s.title}</button>)}
          </div>
          <p className="lesson" data-testid="ra-lesson">{sc.lesson}</p>
          <h3 className="panel__sub">Who decides</h3>
          <p data-testid="ra-decider">{blockedMock ? "Nobody in Mock." : <>The hook is answered by <b>{DECIDER[realState] || "what the lab's settings say"}</b>. The lab&apos;s settings decide this, not the page.</>}</p>
          <div className="rt-actions">
            <button type="button" className="primary" disabled={running || blockedMock} onClick={run} data-testid="ra-run">{running ? "Running..." : "Run in the real terminal"}</button>
            <button type="button" disabled={!running} onClick={stopNow} data-testid="ra-stop">Stop</button>
          </div>
        </section>
      )}

      {error && <div className="panel rt-notice" data-state="bad" role="alert" data-testid="ra-error"><p>{visible(error)}</p></div>}
  </>);
  const terminal = live && (
      <section className={`rt-term rt-term--${phase}`} aria-label="Claude Code terminal" data-testid="rt-panel" data-phase={phase}>
        <div className="rt-term__bar">
          <span className="term__dots" aria-hidden="true"><i /><i /><i /></span>
          <span className="rt-term__title" data-testid="rt-title">{claude?.skin?.title || "claude-code"}</span>
          <span className="tag" data-testid="rt-phase" data-state={phase === "ended" ? "ok" : running ? "warn" : "none"}>{{ idle: "no run yet", starting: "starting", running: "running", asking: "waiting for your answer", ended: "ended" }[phase]}</span>
          {session && <span className="rt-term__meta" data-testid="rt-meta">real agent: Claude Code {session.version} · decision source: {session.realState === "offline" ? "lab rules (offline: not your AI Gateway)" : "AI Gateway"}</span>}
        </div>
        {phase === "asking" && (
          <div className="rt-ask" role="group" aria-label="Claude Code is asking" data-testid="rt-ask">
            <span><b>Claude Code is asking.</b> A hook returned ask, so this is the agent&apos;s own permission dialog. Answer here or press 1 / Esc in the terminal.</span>
            <button type="button" className="primary" onClick={() => answer("yes")} data-testid="rt-yes">Yes (1)</button>
            <button type="button" onClick={() => answer("no")} data-testid="rt-no">No (Esc)</button>
          </div>
        )}
        <div className="rt-term__stage">
          <Terminal ref={term} onKey={onTermKey} label="Claude Code terminal (the agent's own screen; keys 1, 2, Esc and Enter answer its dialog)" />
          {phase === "idle" && !error && (
            <p className="rt-empty muted" data-testid="rt-empty">{ready ? "No run yet. Pick a scenario and press Run: the agent's own terminal draws here as it runs." : "The terminal is off until Claude Code can run here."}</p>
          )}
        </div>
      </section>
  );
  const panels = live && (
      <div className="cols">
        <section className="panel" aria-label="The hook events of this run" data-testid="rt-hooks">
          <h3 className="panel__sub">1. What Claude Code wrote to the hook</h3>
          <p className="muted" data-testid="rt-hook-progress">{hooks.length === 0 ? (running ? "Waiting for the agent's first hook event..." : "The hook requests the agent really writes show here, one by one, as it runs.") : `${hooks.length} hook event${hooks.length === 1 ? "" : "s"}${running ? " so far" : ""}`}</p>
          {hooks.length > 1 && (
            <div className="seg" role="group" aria-label="Hook event">
              {hooks.map((h, i) => <button key={i} type="button" aria-pressed={pick === i} onClick={() => setPick(i)} data-testid={`rt-hook-${i}`}>{h.hookEvent}{h.tool ? ` · ${visible(h.tool)}` : ""}{i === decidingKey ? " (decides)" : ""}</button>)}
            </div>
          )}
          {shown ? <Json value={shown.request} label="hook request, as the agent wrote it" testId="rt-hook-request" hot={HOT_REQUEST} /> : <p className="muted">Nothing yet.</p>}
        </section>
        <section className="panel" aria-label="The decision" data-testid="rt-decision">
          <h3 className="panel__sub">2. The decision <span className="tag" data-testid="rt-source">{shown?.response.source || sourceWord(decidedState)}</span></h3>
          {panelLabel && <p className="run-label" data-testid="rt-label">{visible(panelLabel)}</p>}
          {shown ? (
            <>
              <Verdict evaluation={shown.response} />
              <Findings findings={shown.response.findings || []} />
              <h3 className="panel__sub">3. Claude Code&apos;s native answer (stdout of the hook)</h3>
              <p>Engine decision <span className="tag">{DECISION_WORD[shown.response.decision] || shown.response.decision}</span> becomes native <span className="tag" data-testid="rt-native-decision">{shown.response.outcome?.native}</span></p>
              <Json value={shown.response.native} label="native response" testId="rt-native" hot={HOT_ANSWER} />
            </>
          ) : <p className="muted">The decision appears when the hook answers.</p>}
        </section>
      </div>
  );
  const ending = (<>
      {result && (
        <section className="panel" aria-label="How the run ended" data-testid="rt-result">
          <h3 className="panel__sub">How it ended</h3>
          {result.label && <p className="run-label" data-testid="rt-result-label">{visible(result.label)}</p>}
          <p data-testid="rt-ended">Ended: <b>{result.ended}</b>{ENDED_WORDS[result.ended] && ENDED_WORDS[result.ended] !== result.ended ? ` (${ENDED_WORDS[result.ended]})` : ""}. {result.decision ? <>The deciding hook event was <code>{result.decision.hookEvent}</code>: <b>{DECISION_WORD[result.decision.decision] || result.decision.decision}</b>, decided by {visible(result.decision.decidedBy)}.</> : earlier ? <>The scenario&apos;s own hook event never happened: an earlier one, <code>{visible(earlier.hookEvent)}</code>, decided: <b>{wordOf(earlier.response)}</b>, decided by {visible(earlier.response.decidedBy)}.</> : "No hook event decided this run."}</p>
          <p className="muted" data-testid="rt-proof">{result.tripwire.sampler === "unavailable"
            ? `Socket check unavailable: only the proxy was checked (${result.tripwire.proxyHits?.length ?? 0} connection(s) through it left this machine). The tool that lists the agent's sockets did not run here.`
            : `Tripwire: ${result.tripwire.nonLoopback} connections left this machine from the agent`}{result.tripwire.sampler === "unavailable" ? "" : "."}{result.realState === "gateway" ? ` The lab's server made ${result.tripwire.gatewayCallsFromServer} call(s) to your AI Gateway.` : ""}{result.realState === "offline" ? " Offline: the lab's server made no call either." : ""} The stand-in model received {result.stubRequests} request(s).</p>
        </section>
      )}
  </>);
  const record = (<>
      {result && <RunObs mode={result.mode} obs={result.obs} />}
      <section className="panel">
        <AuditTable audit={audit} caption="Audit trail of this workspace: who ran what on which laptop (prompt text redacted)" />
      </section>
  </>);
  // In the Agent tab the run's record is the evidence column's Logs view and the audit trail is in How it works, so only the record is handed over; the
  // run is named by its own state (the result's, else the session's), never by the header's current one.
  if (layout) return <div className="stack" data-testid="real-agent-tab">{layout({ left: <>{head}{terminal}</>, right: <>{panels}{ending}</>, logs: result ? <RunObs mode={result.mode} obs={result.obs} /> : null, hooks, result, running, realState: decidedState })}</div>;
  return (
    <div className="stack" data-testid="real-agent-tab">
      {head}
      {terminal}
      {panels}
      {ending}
      {record}
    </div>
  );
}

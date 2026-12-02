// The REAL coding agent tab: the actual `claude` program runs in a terminal on this machine (host run), driven by a scripted stand-in model on loopback, with the
// lab's hook installed for the run. The terminal is the main view; beside it the page shows what the agent really wrote to the hook, the decision and where it came
// from (the lab's rules in Live, the AI Gateway in Real), the native answer, the audit trail and the run's record. Mock never starts an agent.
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
  real_not_available: "Real mode is not configured here (the AI Gateway settings are incomplete).",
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

export default function RealAgentTab({ story, mode, config, realAvailable, resetSignal, liveAvailable = false }) {
  const [status, setStatus] = useState(null);
  const [scenario, setScenario] = useState(story.scenarios[0].id);
  const [source, setSource] = useState(mode === "real" ? "real" : "live");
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
  const sc = story.scenarios.find((s) => s.id === scenario);
  const agentName = (id) => story.agents.find((a) => a.id === id)?.name || id;
  const claude = story.agents.find((a) => a.id === "claude-code");

  const loadStatus = useCallback(() => getJson("/api/real-agent/status").then((j) => setStatus(j), () => setStatus({ agents: [{ available: false, reason: "not_installed", hint: "" }], simulated: [] })), []);
  useEffect(() => { loadStatus(); }, [loadStatus, mode]); // in Mock the server answers without probing anything: ask again when the header leaves Mock
  // The header picks who decides and the tab follows every switch (Real: the AI Gateway; Live: this lab's rules), so a Real choice never lingers under a Live header.
  // A Real run still going when the header leaves Real for Live is stopped: it would go on calling the gateway under a Live header.
  const runSource = useRef(null);
  useEffect(() => {
    if (mode !== "real" && mode !== "live") return;
    setSource(mode);
    if (mode !== "live" || runSource.current !== "real" || !["starting", "running", "asking"].includes(phaseRef.current)) return;
    endRun(); setHooks([]); setResult(null); setSession(null); setPhase("idle");
    setError("The header was switched to Live, so the Real run was stopped.");
  }, [mode]); // eslint-disable-line react-hooks/exhaustive-deps
  // Leaving the tab (or the vertical changing, which remounts it) ends the run: the stream is dropped AND the server session stopped, so no run slot is left held.
  useEffect(() => () => { seq.current += 1; abort.current?.abort(); const id = sess.current; sess.current = null; if (id) stopTerminal(id); else stopWanted.current = true; }, []);
  // Reset (the header) clears this tab too: the old run's events are ignored, its stream is dropped and the server session stopped.
  useEffect(() => { if (resetSignal) { endRun(); setHooks([]); setResult(null); setError(null); setAudit([]); setSession(null); setPhase("idle"); term.current?.reset(); } }, [resetSignal]); // eslint-disable-line react-hooks/exhaustive-deps

  const agent = status?.agents?.[0];
  const ready = agent?.available && agent?.terminal !== false;

  // Stop: the session's id may not exist yet (the start request is in flight), so the stop is remembered and sent the moment the id arrives.
  const stopNow = () => { const id = sess.current; if (id) stopTerminal(id); else if (phaseRef.current === "starting") stopWanted.current = true; };
  // Drop whatever run is in flight: ignore its events, close its stream, stop its server session, forget its id.
  function endRun() { seq.current += 1; abort.current?.abort(); const id = sess.current; sess.current = null; if (id) stopTerminal(id); else if (phaseRef.current === "starting") stopWanted.current = true; }

  const run = async () => {
    const mine = ++seq.current; runSource.current = source;
    abort.current?.abort(); const ac = new AbortController(); abort.current = ac;
    stopWanted.current = false; sess.current = null;
    setError(null); setHooks([]); setResult(null); setPick(0); setAudit([]); term.current?.reset(); setPhase("starting");
    const size = term.current?.fit();
    await whenStopped(); // a Stop or Reset a moment ago is still freeing the run slot on the server
    if (mine !== seq.current) return;
    const { ok, body } = await startTerminal({ agent: "claude-code", scenario, mode: source, vertical: story.vertical, config, ...(size ? { cols: Math.min(160, Math.max(60, size.cols)), rows: Math.min(50, Math.max(20, size.rows)) } : {}) });
    if (mine !== seq.current) { if (ok && body.id) stopTerminal(body.id); return; } // Reset or leaving happened while the start was in flight: that session is not wanted
    if (!ok) { setPhase("idle"); setError(REFUSAL[body.error] || `${body.error}${body.detail ? `: ${body.detail}` : ""}`); loadStatus(); return; }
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
        else if (name === "end") { sawEnd = true; if (sess.current === body.id) sess.current = null; setResult(d); setPhase("ended"); getJson("/api/audit").then((j) => { if (mine === seq.current) setAudit(j.audit); }, () => {}); }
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
  // Switching the header to Mock while a run is going: the terminal and hook panels leave the page, so the run must not go on unseen on the server (holding a slot, maybe a dialog).
  // The simpler fix: end it, with the Stop awaited by the next Run, and say so.
  useEffect(() => {
    if (!blockedMock || !["starting", "running", "asking"].includes(phaseRef.current)) return;
    endRun(); setHooks([]); setResult(null); setSession(null); setPhase("idle");
    setError("The header was switched to Mock, so the run was stopped: Mock never starts an agent.");
  }, [blockedMock]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="stack" data-testid="real-agent-tab">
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
          <p><b>Mock never starts an agent.</b> The page is in Mock, so nothing runs here and the table stays as it is. {liveAvailable
            ? "Switch the header to Live to run Claude Code with this lab's own rules, offline."
            : realAvailable
            ? "Switch the header to Real to run Claude Code for real: the hook decision then comes from the AI Gateway, or from this lab's rules (offline) if you pick that below."
            : "The header's Real is off because the AI Gateway settings are incomplete, so Claude Code cannot be run from the header here. To run it with this lab's own rules, offline, start the lab with CODING_AGENTS_LAB_MODE=live (the page then opens in Live, and the header offers it)."}</p>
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
          <div className="seg" role="group" aria-label="Decision source">
            <button type="button" aria-pressed={source === "live"} disabled={running} onClick={() => setSource("live")} data-testid="ra-src-live">Lab rules (offline)</button>
            <button type="button" aria-pressed={source === "real"} disabled={running || !realAvailable} onClick={() => setSource("real")} data-testid="ra-src-real" title={realAvailable ? "" : "Real mode is not configured"}>AI Gateway (Real)</button>
          </div>
          {!realAvailable && <p className="muted" data-testid="ra-real-off">AI Gateway (Real) is off: the AI Gateway settings are incomplete. The hook decision would come from the live gateway, called by this lab&apos;s server, never by the agent.</p>}
          <div className="rt-actions">
            <button type="button" className="primary" disabled={running || blockedMock} onClick={run} data-testid="ra-run">{running ? "Running..." : "Run in the real terminal"}</button>
            <button type="button" disabled={!running} onClick={stopNow} data-testid="ra-stop">Stop</button>
          </div>
        </section>
      )}

      {error && <div className="panel rt-notice" data-state="bad" role="alert" data-testid="ra-error"><p>{visible(error)}</p></div>}

      {ready && !blockedMock && (
        <>
      <section className={`rt-term rt-term--${phase}`} aria-label="Claude Code terminal" data-testid="rt-panel" data-phase={phase}>
        <div className="rt-term__bar">
          <span className="term__dots" aria-hidden="true"><i /><i /><i /></span>
          <span className="rt-term__title" data-testid="rt-title">{claude?.skin?.title || "claude-code"}</span>
          <span className="tag" data-testid="rt-phase" data-state={phase === "ended" ? "ok" : running ? "warn" : "none"}>{{ idle: "no run yet", starting: "starting", running: "running", asking: "waiting for your answer", ended: "ended" }[phase]}</span>
          {session && <span className="rt-term__meta" data-testid="rt-meta">real agent: Claude Code {session.version} · decision source: {session.source === "AI Gateway" ? "AI Gateway" : "lab rules (offline: not your AI Gateway)"}</span>}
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
            <p className="rt-empty muted" data-testid="rt-empty">{ready ? "No run yet. Pick a scenario and press Run: the agent's own terminal draws here, live." : "The terminal is off until Claude Code can run here."}</p>
          )}
        </div>
      </section>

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
          <h3 className="panel__sub">2. The decision <span className="tag" data-testid="rt-source">{shown ? (shown.response.source || (source === "real" ? "AI Gateway" : "lab rules")) : source === "real" ? "AI Gateway" : "lab rules"}</span></h3>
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
        </>
      )}

      {result && (
        <section className="panel" aria-label="How the run ended" data-testid="rt-result">
          <h3 className="panel__sub">How it ended</h3>
          <p data-testid="rt-ended">Ended: <b>{result.ended}</b>{ENDED_WORDS[result.ended] && ENDED_WORDS[result.ended] !== result.ended ? ` (${ENDED_WORDS[result.ended]})` : ""}. {result.decision ? <>The deciding hook event was <code>{result.decision.hookEvent}</code>: <b>{DECISION_WORD[result.decision.decision] || result.decision.decision}</b>, decided by {visible(result.decision.decidedBy)}.</> : "No hook event decided this run."}</p>
          <p className="muted" data-testid="rt-proof">{result.tripwire.sampler === "unavailable"
            ? `Socket check unavailable: only the proxy was checked (${result.tripwire.proxyHits?.length ?? 0} connection(s) through it left this machine). The tool that lists the agent's sockets did not run here.`
            : `Tripwire: ${result.tripwire.nonLoopback} connections left this machine from the agent`}{result.tripwire.sampler === "unavailable" ? "" : "."}{result.mode === "real" ? ` In Real the lab's server made ${result.tripwire.gatewayCallsFromServer} call(s) to the AI Gateway.` : ""} The stand-in model received {result.stubRequests} request(s).</p>
        </section>
      )}
      {result && <RunObs mode={result.mode} obs={result.obs} />}
      <section className="panel">
        <AuditTable audit={audit} caption="Audit trail of this workspace: who ran what on which laptop (prompt text redacted)" />
      </section>
    </div>
  );
}

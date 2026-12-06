import { useEffect, useRef, useState } from "react";
import { visible } from "../safeText";
import { maskText } from "../../../server/src/mask.js"; // the shared masker: a draft is never echoed raw
import { AIRLINE } from "../../../server/src/brand/airlineBrand.js"; // the airline default host (the Dockerfile copies it into the web build)
import "./CursorWindow.css";

// A lab-drawn editor, not Cursor: all text, agent replies and tool effects are scripted. Decisions come only from the current evaluation.
// onTyped (optional): text that is not the selected exact script goes to the page as an action of your own (the lab's rules judge it in Mock), and its
// answer comes back as the window's next turn; without it such text stays local and nothing is sent.
export default function CursorWindow({ scenarios = [], result = null, runScenario, running = false, busy = false, error = null, host = AIRLINE.host, repo = "reservations-api", resetSignal = 0, onTyped = null }) {
  const firstPrompt = scenarios.find((s) => s.kind === "prompt") || scenarios[0];
  const [selected, setSelected] = useState(firstPrompt?.id || "");
  const [prompt, setPrompt] = useState("");
  const [messages, setMessages] = useState([]);
  const [pendingLocal, setPendingLocal] = useState(false); // synchronous lock until the parent's request's running state arrives
  const localActive = useRef(false);
  const localSeq = useRef(0);
  const turnSeq = useRef(0);
  const turnKeys = useRef(new WeakMap());
  const [mobilePane, setMobilePane] = useState("chat");

  const [narrow, setNarrow] = useState(false);
  const scenario = scenarios.find((s) => s.id === selected) || firstPrompt;
  const remember = (answer, typed) => {
    if (!turnKeys.current.has(answer)) turnKeys.current.set(answer, `turn-${turnSeq.current++}`);
    const key = turnKeys.current.get(answer);
    setMessages((old) => old.some((m) => m.key === key) ? old : [...old, { result: answer, typed, key }]);
  };
  // EvaluateTab keys this client by its reset signal: remounting clears drafts and old turns before the automatic result.

  useEffect(() => { if (result?.scenario && scenarios.some((s) => s.id === result.scenario)) setSelected(result.scenario); }, [result]);
  // Narrow (one pane at a time, with a Show picker) on a narrow screen, and also when the window itself is narrow: beside the evidence column it has
  // about half the page, not the whole width (CursorWindow.css has the same rule as a container query).
  const root = useRef(null);
  useEffect(() => {
    let small = false; let thin = false;
    const update = () => setNarrow(small || thin);
    const q = window.matchMedia ? window.matchMedia("(max-width: 900px)") : null;
    const onQ = () => { small = Boolean(q?.matches); update(); };
    onQ(); q?.addEventListener("change", onQ);
    const ro = typeof ResizeObserver === "undefined" || !root.current ? null : new ResizeObserver((entries) => { const w = entries[0]?.contentRect?.width || 0; thin = w > 0 && w < 780; update(); });
    ro?.observe(root.current);
    return () => { q?.removeEventListener("change", onQ); ro?.disconnect(); };
  }, []);
  useEffect(() => { ++localSeq.current; setPendingLocal(false); }, [firstPrompt?.id, host, repo]);
  useEffect(() => {
    if (!result) return; // a new request must not discard the already returned simulated conversation
    const s = scenarios.find((x) => x.id === result.scenario);
    if (s) setSelected(result.scenario); // an action of your own has no scenario: the demonstration picker keeps its choice
    remember(result, s?.call?.text || "");
  }, [result]); // an answer determines its own scene; no stale selection can discard it

  const run = async (s) => {
    if (localActive.current || busy || running) return;
    localActive.current = true; // the ref blocks a same-event second click before React renders the busy state
    setPendingLocal(true); setSelected(s.id);
    const mine = ++localSeq.current;
    try {
      const answer = await runScenario(s.id); // the parent's current result owns the transcript; do not append a second copy here
      if (mine === localSeq.current && answer) setPrompt("");
    } finally { if (mine === localSeq.current) { localActive.current = false; setPendingLocal(false); } }
  };
  // An action of your own: one at a time, like a scripted one; its turn is the answer the page receives (built from the server's masked text).
  const own = async (typed) => {
    if (localActive.current || busy || running) return;
    localActive.current = true; setPendingLocal(true);
    const mine = ++localSeq.current;
    try { const answer = await onTyped(typed); if (mine === localSeq.current && answer) setPrompt(""); }
    finally { if (mine === localSeq.current) { localActive.current = false; setPendingLocal(false); } }
  };
  const send = (e) => {
    e.preventDefault();
    if (busy || !prompt.trim()) return;
    if (scenario?.kind === "prompt" && scenario?.call?.text?.trim() === prompt.trim()) { run(scenario); }
    else if (onTyped) { own(prompt); }
    else { const typed = prompt; const id = `local-${localSeq.current++}`; setMessages((old) => [...old, { key: id, typed, unscripted: true }]); setPrompt(""); }
  };

  return (
    <section ref={root} className="cursor-window" data-testid="cursor-window" aria-label="Interactive simulated Cursor client">
      <header className="cw-titlebar">
        <span className="cw-dots" aria-hidden="true"><i /><i /><i /></span>
        <span className="cw-title">{visible(host)} — {visible(repo)}</span>
        <span className="cw-sim-badge">SIMULATED CURSOR WINDOW</span>
      </header>
      <div className="cw-tabs" aria-label="Drawn editor tabs">
        <span className="cw-tab cw-tab--active">✓ mock-chat</span>
        <span className="cw-tab">retry.js (inert preview)</span>
        <span className="cw-mode">MOCK · no process</span>
      </div>
      <div className="cw-toolbar" role="group" aria-label="Scripted demonstration and window panes">
        <label>Demonstration <select aria-label="Cursor scripted demonstration" disabled={busy} value={selected} onChange={(e) => { const s = scenarios.find((x) => x.id === e.target.value); if (s) run(s); }}>{scenarios.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}</select></label>
        {narrow && <label>Show <select aria-label="Cursor window pane" value={mobilePane} onChange={(e) => setMobilePane(e.target.value)}><option value="chat">Chat first</option><option value="editor">Editor</option><option value="tools">Scripted tools</option><option value="terminal">Terminal</option></select></label>}
      </div>
      <div className="cw-body">
        <aside className={`cw-files${narrow && mobilePane !== "tools" ? " cw-mobile-hidden" : ""}`} aria-label="Inert file tree">
          <h3>EXPLORER</h3>
          <span>⌄ {visible(host).toUpperCase()} (MOCK)</span><span className="cw-folder">⌄ src</span>
          <span className="cw-file cw-file--active">◇ retry.js</span><span className="cw-file">◇ retry.test.js</span>
          <span className="cw-file">◇ package.json</span>
          <div className="cw-tools">
            <h3>TRY A SCRIPTED TOOL</h3>
            {scenarios.map((s) => <button key={s.id} data-testid={`cw-sc-${s.id}`} className={`cw-tool${s.id === selected ? " cw-tool--active" : ""}`} disabled={busy} onClick={() => run(s)}><span>{s.title}</span><code>{s.kind || "event"}</code></button>)}
          </div>
        </aside>
        <section className={`cw-editor${narrow && mobilePane !== "editor" ? " cw-mobile-hidden" : ""}`} aria-label="Inert code preview">
          <div className="cw-breadcrumb">src › retry.js <span>read-only illustration</span></div>
          <pre aria-label="Inert sample repository code"><code>{`export async function retry(task, attempts = 3) {
  for (let i = 0; i < attempts; i++) {
    try { return await task(); }
    catch (error) {
      if (i === attempts - 1) throw error;
      await delay(2 ** i * 100);
    }
  }
}`}</code></pre>
          <div className="cw-note">The file tree and code are drawn text. Nothing here reads a workspace.</div>
        </section>
        <section className={`cw-chat${narrow && mobilePane !== "chat" ? " cw-mobile-hidden" : ""}`} aria-label="Simulated Cursor chat">
          <div className="cw-chat-heading"><h2>Agent chat</h2><span>scripted local reply</span></div>
          <div className="cw-disclaimer"><strong>Drawn by this lab. Not a product screenshot.</strong><br />No Cursor, model, shell, file or MCP action runs. The hook shapes and policy outcomes are the lab’s existing Mock simulation.</div>
          <div className="cw-transcript"><ol aria-live="polite">
            {messages.length === 0 && <li className="cw-welcome"><span className="cw-avatar">✦</span><div><strong>Try a hook interaction</strong><p>{onTyped ? <>Choose a scripted action, or type a prompt of your own (or <code>$ command</code>, <code>read: path</code>, <code>mcp: server tool</code>, <code>tool result: text</code>): the lab’s rules judge it. No model answers.</> : "Type a prompt or choose a scripted action on the left. The exact script supplied with a choice can run as the mock prompt; other text receives no made-up model answer."}</p></div></li>}
            {prompt && !(running || pendingLocal) && <li className="cw-draft"><span>Draft (not sent)</span><p>{visible(maskText(prompt))}</p></li>}
            {messages.map((m, i) => (
              <li key={m.key || i} className="cw-turn"><Message turn={m} /></li>
            ))}
            {(running || pendingLocal) && <li className="cw-running" role="status">Evaluating the scripted hook event…</li>}
          </ol></div>
          <form className="cw-composer" onSubmit={send}>
            <label htmlFor="cw-prompt">Prompt to simulated Cursor</label>
            <textarea id="cw-prompt" value={prompt} maxLength={2000} rows={3} disabled={busy} onChange={(e) => setPrompt(e.target.value)} placeholder="Try the selected script, e.g. “Fix the deploy…”" onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (prompt.trim() && !busy) send(e); } }} />
            <div className="cw-compose-foot"><span>{onTyped ? "The selected script, or your own action: the lab’s rules judge it (Mock)." : "Only the selected exact script sends a Mock event."}</span><button type="submit" disabled={busy || running || pendingLocal || !prompt.trim()}>Send prompt</button></div>
          </form>
        </section>
      </div>
      <section className={`cw-terminal${narrow && mobilePane !== "terminal" ? " cw-mobile-hidden" : ""}`} aria-label="Inert terminal">
        <div className="cw-terminal-head">TERMINAL <span>simulated output only</span></div>
        <pre>{result?.covered ? <>{result.kind === "shell" && result.outcome.native === "allow" ? `$ ${visible(result.call.summary)}\n(not executed: drawn output only)` : result.outcome.native === "deny" ? `✕ ${visible(result.channel.event)} → DENY\naction did not run in the mock client` : `↳ ${visible(result.channel.event)} → ${result.outcome.native.toUpperCase()}`}</> : "No terminal process. Choose an action to see the simulated hook interaction."}</pre>
      </section>
      <footer className="cw-statusbar"><span>⑂ main*</span><span>Mock agent: Cursor</span><span>Local scripted simulation · UTF-8</span><span>no native client</span></footer>
      {error && <p className="cw-error" role="alert">Mock run failed: {visible(error.error || "try again")}{error.detail ? `: ${visible(error.detail)}` : ""}. Your prompt was retained.</p>}
    </section>
  );
}

function Message({ turn: m }) {
  const [ack, setAck] = useState("");
  if (m.unscripted) return <><div className="cw-user"><span>You</span><p>{visible(m.typed)}</p></div><div className="cw-script-reply" data-testid="cw-unscripted"><span>Scripted assistant</span><p>This mock has no model behind the composer. Your text does not match the selected demonstration, so no tool call or evaluation was made.</p></div></>;
  const r = m.result;
  if (!r.covered) return <div className="cw-observe" data-testid="cw-no-event"><strong>No hook event: no evaluation</strong><p>{visible(r.note)}</p></div>;
  const observe = r.channel.event === "afterMCPExecution" && r.outcome.native === "allow" && r.evaluation.decision === "deny";
  return (
    <>
      {r.scenario == null ? <div className="cw-user" data-testid="cw-own"><span>You · your own action, judged by this lab&apos;s rules</span><p>{visible(r.kind === "prompt" ? (r.hookRequest?.prompt || r.call.summary) : r.call.summary)}</p></div>
        : r.kind === "prompt" ? <div className="cw-user"><span>You</span><p>{visible(m.typed || r.hookRequest?.prompt || r.call.summary)}</p></div> : <div className="cw-script-proposal"><span>Scripted assistant</span><p>The scripted assistant proposes the following action. It is text only, not an executed tool call.</p></div>}
      <div className="cw-hook-event"><span className="cw-hook-icon">⌁</span><div><strong>{visible(r.channel.event)}</strong><code>{visible(r.call.summary)}</code></div></div>
      <div className="cw-policy"><strong>{r.evaluation.decision.toUpperCase()} · </strong><code>{visible(r.evaluation.reasonCode)}</code><p>{visible(r.evaluation.reason)}</p></div>
      {r.outcome.native === "deny" && <div className="cw-refusal" data-testid="cw-refusal"><span>Hook refusal</span><small>{r.scenario == null ? "This lab's rules refused your own action. Nothing ran." : r.kind === "prompt" ? "The simulated prompt did not proceed to the scripted assistant." : "The simulated tool did not proceed. No underlying action ran."}</small></div>}
      {r.outcome.native === "ask" && <div className="cw-ask"><strong>{visible(r.dialog.heading)}</strong><p>{visible(r.dialog.message)}</p><div className="cw-ask-buttons">{r.dialog.buttons.map((b) => <button key={b} type="button" onClick={() => setAck(b)}>{b}</button>)}</div>{ack && <p className="cw-ack" data-testid="cw-ask-ack">You clicked {ack}. This acknowledges the mock only: no new hook answer, request or tool execution occurred, and nothing was undone.</p>}</div>}
      {observe && <div className="cw-observe" data-testid="cw-observe"><strong>Observe-only: no suppression</strong><p>The simulated MCP action has already run and its result remains visible. Cursor’s documented answer to this hook is empty; the tool result was not withheld or undone.</p><pre data-testid="cw-tool-result">{visible(r.call.result || r.call.summary)}</pre></div>}
      {r.evaluation.decision === "alert" && <div className="cw-script-reply"><span>Alert · simulated action proceeds</span><p>No original action ran; this is the existing Mock outcome.</p></div>}
      {r.outcome.native !== "deny" && r.outcome.native !== "ask" && !observe && r.evaluation.decision !== "alert" && <div className="cw-script-reply" data-testid="cw-script-reply"><span>{r.scenario == null ? "This lab's rules" : "Scripted assistant"}</span><p>{r.scenario == null ? "This lab's rules let your own action through. Nothing ran: no model answers and no tool ran." : r.kind === "prompt" ? "The existing Mock hook allows this scripted prompt. This is a fixed reply, not a model answer and not a submitted prompt." : "The existing Mock hook allows this scripted action. No real tool ran."}</p></div>}
    </>
  );
}

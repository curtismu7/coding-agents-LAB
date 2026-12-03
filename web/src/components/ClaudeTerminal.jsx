import { useCallback, useEffect, useRef, useState } from "react";
import { getJson, postJson } from "../api";
import { visible } from "../safeText";
import "./ClaudeTerminal.css";
import ClaudeSandbox from "./ClaudeSandbox";

// A terminal drawn by this lab. Script turns are the existing Mock hook evaluation; API turns are
// confirmed Claude Messages replies. The optional agent source is a separate lab loop with virtual tools.
export default function ClaudeTerminal({ scenarios = [], result = null, runScenario, running = false, activeScenario = "", customOn = false, resetSignal = 0 }) {
  const promptScenarios = scenarios.filter((s) => s.kind === "prompt");
  const [source, setSource] = useState("scripted");
  const [script, setScript] = useState(promptScenarios[0]?.id || "");
  const [draft, setDraft] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [messages, setMessages] = useState([]);
  const [scriptTurn, setScriptTurn] = useState(null);
  const [status, setStatus] = useState(null);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [pendingScript, setPendingScript] = useState(null);
  const seq = useRef(0);
  const scriptSeq = useRef(0);
  const controller = useRef(null);
  const scriptActive = useRef(null);
  const scriptPending = pendingScript !== null && (running || pendingScript === script);
  const scriptRunning = running && !customOn && activeScenario === script;
  const busy = sending || scriptPending;

  useEffect(() => { let live = true; getJson("/api/claude-chat").then((s) => { if (live) setStatus(s); }, () => { if (live) setStatus({ configured: false }); }); return () => { live = false; }; }, []);
  useEffect(() => {
    if (result?.agent === "claude-code" && result.kind === "prompt") setScriptTurn(result);
    else if (result || customOn) setScriptTurn(null); // an ordinary action or custom event is not the selected drawn prompt
  }, [result, customOn]);
  useEffect(() => {
    ++scriptSeq.current;
    scriptActive.current = null;
    setPendingScript(null);
    if (activeScenario !== script) setScriptTurn(null);
  }, [activeScenario, customOn, script]);
  useEffect(() => () => { ++seq.current; controller.current?.abort(); }, []);
  const fillScript = useCallback(async () => {
    if (!script || scriptActive.current !== null || busy) return;
    const mine = ++scriptSeq.current;
    scriptActive.current = script; // suppress a second click before React has rendered the pending state
    setPendingScript(script);
    try { await runScenario(script); }
    finally {
      if (mine === scriptSeq.current) { scriptActive.current = null; setPendingScript(null); }
    }
  }, [script, busy, runScenario]);
  const changeSource = (id) => {
    ++seq.current; controller.current?.abort(); controller.current = null;
    setSource(id); setError(""); setSending(false); setConfirmed(false); // a reply already sent cannot be retracted by browser cancellation
  };
  // EvaluateTab keys this by Reset: drafts, confirmations and browser-only API history disappear together.
  void resetSignal;

  async function send(event) {
    event.preventDefault();
    if (source !== "api") return;
    const text = draft.trim();
    if (!text || busy || !confirmed) return;
    const own = new AbortController(); controller.current = own;
    const mine = ++seq.current;
    setSending(true); setError("");
    // Keep whole turns: after the new prompt this is never more than eight messages and always starts with user.
    const previous = messages.slice(-6).map((m) => ({ role: m.role, content: m.content }));
    const outgoing = [...previous, { role: "user", content: text }];
    try {
      const { ok, body } = await postJson("/api/claude-chat", { messages: outgoing, confirmExternal: confirmed }, own.signal);
      if (mine !== seq.current) return;
      if (!ok) { setError(body.message || "Claude API could not answer. Your draft is retained."); return; }
      setMessages([...outgoing, { role: "assistant", content: body.text, model: body.model, stopReason: body.stopReason }]);
      setDraft(""); setConfirmed(false);
    } catch (e) { if (mine === seq.current && e.name !== "AbortError") setError("The request failed before a reply arrived. Your draft is retained."); }
    finally { if (mine === seq.current) { setSending(false); controller.current = null; } }
  }

  return (
    <section className="claude-terminal" aria-label="Lab-drawn Claude Code terminal" data-testid="claude-terminal">
      <header className="ct-titlebar"><span className="ct-mark" aria-hidden="true">✳</span><strong>Claude Code</strong><span>lab-drawn terminal</span><span className="ct-badge">NOT AN INSTALLED CLIENT</span></header>
      <div className="ct-sourcebar">
        <label>Reply source
          <select value={source} onChange={(e) => changeSource(e.target.value)} data-testid="claude-source">
            <option value="scripted">Scripted · offline</option><option value="api">Claude API · text only · external</option><option value="agent">Real Claude · simulated tools</option>
          </select>
        </label>
        {source === "scripted" ? <><label htmlFor="ct-script">Prompt script<select id="ct-script" value={script} onChange={(e) => setScript(e.target.value)} disabled={busy} data-testid="claude-script">{promptScenarios.map((s) => <option value={s.id} key={s.id}>{s.title}</option>)}</select></label><button type="button" disabled={busy || scriptRunning || !script} onClick={fillScript} className="primary" data-testid="claude-fill">Fill script</button></> : <span className={status?.configured ? "ct-configured" : "ct-unavailable"} data-testid="claude-config">{status?.configured ? `Server configured · ${visible(status.model)}` : "Owner API key not configured · scripted replies still work"}</span>}
      </div>
      <div className="ct-disclaimer"><strong>Drawn by this lab—not a Claude Code screenshot.</strong> This is not an installed client, a repository connection or a hook verdict. {source === "scripted" ? "Fill script evaluates the existing Mock prompt through the lab’s hook simulation. It is not a model conversation." : source === "agent" ? "The model and its tool requests are real. Only three virtual-file tools are offered; the browser executes them against browser-held files. No host files, shell, MCP or policy engine are involved. Every model submission needs fresh consent and every write needs separate approval." : "Text-only AI-generated model replies: no tools, files, shell or agent loop. Conversation history stays in this browser until you choose to send it."}</div>
      <div className="ct-transcript" aria-live="polite" aria-busy={sending} data-testid="claude-transcript">
        {source === "agent" ? <ClaudeSandbox key={`agent-${resetSignal}`} resetSignal={resetSignal} /> : source === "scripted" ? <>
          <p className="ct-welcome"><span>❯</span> Choose a prompt, then Fill script.<small>The fixed result appears below and in the existing evaluation panels. Nothing is sent to a model.</small></p>
          {scriptTurn && <div className="ct-script-turn" data-testid="claude-script-turn"><p className="ct-user">❯ {visible(scriptTurn.hookRequest?.prompt || scriptTurn.call?.summary)}</p><div className={`ct-hook${scriptTurn.outcome.native === "deny" ? " ct-hook--denied" : ""}`}><span>Scripted hook response</span><code>{visible(scriptTurn.channel.event)} → {visible(scriptTurn.outcome.native.toUpperCase())}</code><p>{visible(scriptTurn.evaluation.reason)}</p><small>{scriptTurn.outcome.native === "deny" ? "The simulated prompt stopped at the hook. No model reply or original tool action occurred." : "The existing Mock hook allowed this scripted prompt. No model was called and no tool ran."}</small></div></div>}
          {scriptPending && <p role="status">Evaluating the scripted hook event…</p>}
        </> : <>
          {messages.length === 0 && <p className="ct-welcome"><span>❯</span> Ask a programming question.<small>Text only. No repository access, command execution, streaming, tools or agent actions.</small></p>}
          {messages.map((m, i) => <div className={m.role === "user" ? "ct-user" : "ct-model"} key={`${i}-${m.role}`} data-testid={m.role === "assistant" ? "claude-api-reply" : undefined}><span>{m.role === "user" ? "❯ You" : "✳ Claude API reply · AI-generated"}</span><p>{visible(m.content)}</p>{m.model && <small>{visible(m.model)} · no tools used{m.stopReason === "max_tokens" ? " · reply reached token limit" : ""}</small>}</div>)}
          {sending && <p role="status">Waiting for one Claude API reply…</p>}
        </>}
      </div>
      {source === "api" && <form className="ct-composer" onSubmit={send}>
        <label htmlFor="ct-draft">Prompt to the lab’s text-only API conversation</label>
        <textarea id="ct-draft" rows="3" maxLength="4000" value={draft} disabled={sending} onChange={(e) => { setDraft(e.target.value); setConfirmed(false); }} placeholder="Explain a small JavaScript retry helper…" data-testid="claude-draft" />
        <label className="ct-consent"><input type="checkbox" checked={confirmed} disabled={sending} onChange={(e) => setConfirmed(e.target.checked)} data-testid="claude-consent" /><span>I consent to send this prompt and up to three earlier browser-held exchanges to Anthropic. Editing the prompt requires confirmation again.</span></label>
        <div className="ct-compose-foot"><span>{draft.length}/4000 · each send needs fresh consent</span><button type="submit" disabled={busy || !confirmed || !draft.trim()} className="primary" data-testid="claude-send">{sending ? "Sending…" : "Send to Claude API"}</button></div>
      </form>}
      {error && <p className="ct-error" role="alert" data-testid="claude-error">{visible(error)}</p>}
      <footer className="ct-status"><span>{source === "scripted" ? "MOCK hook simulation · offline" : "Claude Messages API · external only when sent"}</span><span>{source === "agent" ? "Lab agent loop · simulated tools" : "No agent · no tools"} · no policy decision</span></footer>
    </section>
  );
}

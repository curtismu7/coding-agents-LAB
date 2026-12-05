import { useCallback, useEffect, useRef, useState } from "react";
import ReplyText from "./ReplyText";
import { getJson, postJson } from "../api";
import { visible } from "../safeText";
import "./ClaudeWindow.css";
import ClaudeSandbox, { Chips, MAX_SUBMISSIONS, REFUSED_BY_THE_LAB, UNCONFIGURED_NOTE, useFollow } from "./ClaudeSandbox";

const SOURCES = [
  { id: "scripted", name: "Scripted · offline", short: "Free. No model.", about: "The lab’s hook simulation judges a fixed prompt. It is not a model conversation, and nothing is sent to a model." },
  { id: "api", name: "Claude API · text only", short: "External, paid.", about: "Real, AI-generated text from the Messages API. No tools, files, shell or agent loop. History stays in this browser until you send it." },
  { id: "agent", name: "Real Claude · simulated tools", short: "External, paid. Virtual files.", about: "The model and its tool requests are real. Only three virtual-file tools exist, and the browser runs them on browser-held files: no host files, shell, MCP or policy engine. Each submission needs consent and each write needs approval." },
];

const QUESTIONS = [
  { title: "Explain a retry helper", text: "Explain a small JavaScript retry helper that makes at most one retry." },
  { title: "Compare two promise calls", text: "What is the difference between Promise.all and Promise.allSettled? Answer briefly." },
];

const plain = (text) => String(text).replace(/\s+/g, " ").trim().toLowerCase();

// A desktop chat window drawn by this lab. Scripted turns are the existing Mock hook evaluation; API turns are consented Claude Messages
// replies. The simulated-tools source is a separate lab loop with virtual files (ClaudeSandbox).
// onTyped (optional): words typed to the scripted assistant that are not one of the actions go to the page as an action of your own (the lab's rules
// judge them in Mock); without it they are asked about and nothing is sent.
export default function ClaudeWindow({ scenarios = [], result = null, runScenario, running = false, activeScenario = "", customOn = false, resetSignal = 0, onSourceChange = null, onTyped = null }) {
  const scripts = onTyped ? scenarios : scenarios.filter((s) => s.kind === "prompt"); // on the Agent tab every action is in the scripted list
  const [source, setSource] = useState("scripted");
  const [task, setTask] = useState(0); // New task: a fresh virtual project and tool conversation
  const [status, setStatus] = useState(null);
  const [scriptDraft, setScriptDraft] = useState("");
  const [unscripted, setUnscripted] = useState("");
  const [scriptTurn, setScriptTurn] = useState(null);
  const [pendingScript, setPendingScript] = useState(null);
  const [draft, setDraft] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [messages, setMessages] = useState([]);
  const [error, setError] = useState("");
  const [unknownChat, setUnknownChat] = useState(false); // the server does not recognise this conversation, or it is too long to send
  const [lost, setLost] = useState(0); // submissions that may have been paid for and brought no reply
  const [sending, setSending] = useState(false);
  const seq = useRef(0);
  const controller = useRef(null);
  const textBusy = useRef(false);
  const scriptSeq = useRef(0);
  const scriptActive = useRef(null);
  const script = useRef(scripts[0]?.id || "");
  const dropNext = useRef(false); // New task was pressed while an evaluation was running: its answer is not this task's
  const scriptPending = pendingScript !== null;
  const busy = sending || scriptPending;
  const used = messages.length / 2 + lost;
  const capped = used >= MAX_SUBMISSIONS;
  const configured = status?.configured === true;
  const transcript = useFollow([source, messages.length, sending, scriptTurn, unscripted, scriptPending]);

  useEffect(() => { let live = true; getJson("/api/claude-chat").then((s) => { if (live) setStatus(s); }, () => { if (live) setStatus({ configured: false }); }); return () => { live = false; }; }, []);
  useEffect(() => {
    if (result?.agent === "claude-code" && (onTyped || result.kind === "prompt")) {
      if (dropNext.current) { dropNext.current = false; return; }
      setScriptTurn(result);
    } else if (result || customOn) setScriptTurn(null); // an ordinary action or custom event is not the selected drawn prompt
  }, [result, customOn]);
  useEffect(() => {
    if (scriptActive.current === "typed") return; // the window's own typed request flips customOn itself: it stays pending (and the chips off) until it answers
    ++scriptSeq.current;
    scriptActive.current = null;
    dropNext.current = false;
    setPendingScript(null);
    if (activeScenario !== script.current) setScriptTurn(null);
  }, [activeScenario, customOn]);
  useEffect(() => () => { ++seq.current; controller.current?.abort(); }, []);
  useEffect(() => { onSourceChange?.(source); }, [source]); // eslint-disable-line react-hooks/exhaustive-deps -- the page beside it says when a source makes no hook decision

  const sendScript = useCallback(async (id) => {
    if (!id || scriptActive.current !== null || sending) return;
    const mine = ++scriptSeq.current;
    scriptActive.current = id; // suppress a second click before React has rendered the pending state
    script.current = id;
    dropNext.current = false;
    setPendingScript(id); setScriptDraft(""); setUnscripted("");
    try { await runScenario(id); }
    finally {
      if (mine === scriptSeq.current) { scriptActive.current = null; setPendingScript(null); }
    }
  }, [sending, runScenario]);
  // Words of your own: the page judges them (Mock) and the answer comes back as the scripted turn, built from the server's masked text.
  const sendTyped = useCallback(async (typed) => {
    if (scriptActive.current !== null || sending) return;
    const mine = ++scriptSeq.current;
    scriptActive.current = "typed"; script.current = "";
    dropNext.current = false;
    setPendingScript("typed"); setScriptDraft(""); setUnscripted("");
    try { await onTyped(typed); }
    finally { if (mine === scriptSeq.current) { scriptActive.current = null; setPendingScript(null); } }
  }, [sending, onTyped]);
  const scriptRunning = (id) => running && !customOn && activeScenario === id;

  // Typed words are read back to a script; anything else is asked about and goes nowhere.
  function submitScript(event) {
    event.preventDefault();
    const typed = scriptDraft.trim();
    if (!typed || busy) return;
    const match = scripts.find((s) => plain(s.call?.text) === plain(typed) || plain(s.title) === plain(typed));
    if (match) { sendScript(match.id); return; }
    if (onTyped) { sendTyped(typed); return; }
    setUnscripted(typed); setScriptDraft("");
  }

  // Leaving the text source or starting over: a reply already sent cannot be retracted by browser cancellation, so it is ignored.
  const dropTextRequest = () => { ++seq.current; controller.current?.abort(); controller.current = null; textBusy.current = false; setSending(false); setError(""); setUnknownChat(false); setConfirmed(false); };
  const changeSource = (id) => {
    if (id === source) return;
    if (textBusy.current) setLost((count) => count + 1); // already sent: it may have been paid for although its reply is dropped
    dropTextRequest(); setSource(id);
  };
  const newTask = () => {
    dropTextRequest(); setMessages([]); setDraft(""); setLost(0);
    if (running || scriptPending) dropNext.current = true;
    ++scriptSeq.current; scriptActive.current = null; setPendingScript(null); setScriptTurn(null); setScriptDraft(""); setUnscripted("");
    setTask((n) => n + 1);
  };

  const changeDraft = (value) => { setDraft(value); setConfirmed(false); };

  async function sendText(event) {
    event.preventDefault();
    const text = draft.trim();
    if (textBusy.current || !text || busy || !confirmed || !configured || capped) return;
    const own = new AbortController(); controller.current = own;
    const mine = ++seq.current;
    textBusy.current = true;
    setSending(true); setError(""); setUnknownChat(false); setConfirmed(false);
    // The whole conversation goes every time, from its first turn: the server only accepts a history made of replies it produced, each handed back with
    // the tag it gave that reply.
    const previous = messages.map((m) => (m.role === "assistant" ? { role: m.role, content: m.content, tag: m.tag } : { role: m.role, content: m.content }));
    const outgoing = [...previous, { role: "user", content: text }];
    try {
      const { ok, status, body } = await postJson("/api/claude-chat", { messages: outgoing, confirmExternal: true }, own.signal);
      if (mine !== seq.current) return;
      if (!ok) {
        if (!REFUSED_BY_THE_LAB.includes(status)) setLost((count) => count + 1);
        setUnknownChat(["chat_history_unrecognised", "bad_messages", "chat_too_large", "too_large"].includes(body.error));
        setError(body.message || "Claude API could not answer. Your draft is retained."); return;
      }
      setMessages([...outgoing, { role: "assistant", content: body.text, model: body.model, stopReason: body.stopReason, tag: body.tag }]);
      setDraft("");
    } catch (e) { if (mine === seq.current && e.name !== "AbortError") { setLost((count) => count + 1); setError("The request failed before a reply arrived. Your draft is retained."); } }
    finally { if (mine === seq.current) { textBusy.current = false; setSending(false); controller.current = null; } }
  }

  const current = SOURCES.find((s) => s.id === source);

  return (
    <section className="claude-window" aria-label="Claude Code window drawn by this lab" data-testid="claude-window">
      <div className="cl-frame">
      <header className="cl-titlebar">
        <span className="cl-dots" aria-hidden="true"><i /><i /><i /></span>
        <strong>Claude Code (drawn by this lab)</strong>
        <span className="cl-drawn">Drawn by this lab. Not a product screenshot.</span>
      </header>
      <div className="cl-body" data-files={source === "agent"}>
        <div className="cl-rail">
          <button type="button" className="cl-new" onClick={newTask} data-testid="claude-new-task">New task</button>
          <div className="cl-sources" role="group" aria-label="Reply source">
            {SOURCES.map((s) => <button type="button" key={s.id} aria-pressed={source === s.id} onClick={() => changeSource(s.id)} data-testid={`claude-source-${s.id}`}><span>{s.name}</span><small>{s.short}</small></button>)}
          </div>
          <p className={`cl-config${configured ? " cl-config--on" : ""}`} data-testid="claude-config">{status === null ? "Checking the server’s Claude setting…" : configured ? `Owner API key: configured · ${visible(status.model)}` : "Owner API key not configured · scripted replies still work"}</p>
          <p className="cl-about">{current.about} This is not an installed client, a repository connection or a hook verdict.</p>
        </div>

        {source === "agent" ? <ClaudeSandbox key={`agent-${resetSignal}-${task}`} resetSignal={resetSignal} configured={configured} /> : <div className="cl-chat">
          <div className="cl-transcript" ref={transcript} tabIndex="0" role="log" aria-label="Conversation" aria-busy={busy} data-testid="claude-transcript">
            {source === "scripted" ? <>
              <div className="cl-turn cl-turn--lab" data-testid="claude-greeting"><span className="cl-who">Scripted assistant · drawn by this lab</span><p>{onTyped ? <>Hello. Pick an action below, or type a prompt of your own (or <code>$ command</code>, <code>read: path</code>, <code>mcp: server tool</code>, <code>tool result: text</code>): the lab’s Mock hook judges it, and the result also appears in the evidence beside this window.</> : "Hello. Pick a prompt below, or type it, and the lab’s Mock hook judges it. The result also appears in the evidence beside this window."}</p></div>
              {scriptTurn && <div className="cl-turn cl-turn--you" data-testid="claude-script-turn">
                <span className="cl-who">{scriptTurn.scenario == null ? "You · your own action, judged by this lab's rules" : scriptTurn.kind === "prompt" ? "You" : "Scripted tool call · drawn by this lab"}</span><p>{visible(scriptTurn.kind === "prompt" ? (scriptTurn.hookRequest?.prompt || scriptTurn.call?.summary) : scriptTurn.call?.summary)}</p>
                {scriptTurn.covered === false ? <section className="cl-tool"><div className="cl-tool__head">No hook event</div><div className="cl-tool__body"><span>{visible(scriptTurn.note)}</span></div></section> : <section className="cl-tool" data-write={scriptTurn.outcome.native === "deny"}>
                  <div className="cl-tool__head">{scriptTurn.scenario == null ? "This lab's rules (your own action, Mock)" : "Scripted hook response"}</div>
                  <div className="cl-tool__body"><code>{visible(scriptTurn.channel.event)} → {visible(scriptTurn.outcome.native.toUpperCase())}</code><span>{visible(scriptTurn.evaluation.reason)}</span><small>{scriptTurn.scenario == null
                    ? (scriptTurn.outcome.native === "deny" ? "This lab's rules refused your own action at the hook. Nothing ran and no model was called." : scriptTurn.outcome.native === "ask" ? "This lab's rules ask the developer before your own action runs. Nothing ran and no model was called." : "This lab's rules let your own action through. Nothing ran: no model was called and no tool ran.")
                    : scriptTurn.kind === "prompt"
                    ? (scriptTurn.outcome.native === "deny" ? "The simulated prompt stopped at the hook. No model reply or original tool action occurred." : "The existing Mock hook allowed this scripted prompt. No model was called and no tool ran.")
                    : (scriptTurn.outcome.native === "deny" ? "The simulated tool call stopped at the hook. No original tool action ran." : scriptTurn.outcome.native === "ask" ? "The existing Mock hook asks the developer before this scripted tool call runs. It is drawn only: no tool ran." : "The existing Mock hook let this scripted tool call through. It is drawn only: no tool ran.")}</small></div>
                </section>}
              </div>}
              {unscripted && <div className="cl-turn cl-turn--you" data-testid="claude-unscripted">
                <span className="cl-who">You</span><p>{visible(unscripted)}</p>
                <div className="cl-said"><span className="cl-who">Scripted assistant</span><p>Which prompt did you mean? I only know the scripted ones, so nothing was evaluated or sent. Pick one below, use “Your own action” under the two columns, or choose a Claude source.</p></div>
              </div>}
              {scriptPending && <p className="cl-wait" role="status">Evaluating the scripted hook event…</p>}
            </> : <>
              <div className="cl-turn cl-turn--lab" data-testid="claude-greeting"><span className="cl-who">This lab · greeting, not a model reply</span><p>Ask a programming question. Text only: no repository access, commands, tools or agent actions. Nothing is sent until you tick consent and press Send.</p></div>
              {messages.map((m, i) => <div className={`cl-turn ${m.role === "user" ? "cl-turn--you" : "cl-turn--claude"}`} key={`${i}-${m.role}`} data-testid={m.role === "assistant" ? "claude-api-reply" : undefined}><span className="cl-who">{m.role === "user" ? "You" : "Claude API reply · AI-generated"}</span>{m.role === "user" ? <p>{visible(m.content)}</p> : <ReplyText text={m.content} />}{m.model && <small>{visible(m.model)} · no tools used{m.stopReason === "max_tokens" ? " · reply reached token limit" : ""}</small>}</div>)}
              {sending && <p className="cl-wait" role="status">Waiting for one Claude API reply…</p>}
            </>}
          </div>
          {source === "api" && error && <p className="cl-error" role="alert" data-testid="claude-error">{visible(error)}{unknownChat && <> <button type="button" onClick={newTask}>Start a new task</button></>}</p>}
          {source === "scripted" ? <form className="cl-composer" onSubmit={submitScript}>
            <Chips items={scripts} isDisabled={(s) => busy || scriptRunning(s.id)} onPick={(s) => sendScript(s.id)} />
            <label htmlFor="cl-script-draft">Message to the scripted assistant</label>
            <textarea id="cl-script-draft" rows="2" maxLength="2000" value={scriptDraft} onChange={(e) => setScriptDraft(e.target.value)} placeholder={onTyped ? "Type a prompt, or $ …, read: …, mcp: …" : "Type a scripted prompt, or pick one above"} data-testid="claude-script-draft" />
            <div className="cl-foot"><span>Free · nothing is sent to a model</span><button type="submit" className="primary" disabled={busy || !scriptDraft.trim()} data-testid="claude-script-send">Send</button></div>
          </form> : capped ? <div className="cl-composer" data-testid="claude-cap">
            <p>{used} of {MAX_SUBMISSIONS} paid submissions used. This conversation sends nothing more.</p>
            <div className="cl-foot"><span>Reset starts a new conversation.</span><button type="button" className="primary" onClick={newTask}>Reset task</button></div>
          </div> : <form className="cl-composer" onSubmit={sendText}>
            {messages.length === 0 && <Chips items={QUESTIONS} isDisabled={() => sending} onPick={(q) => changeDraft(q.text)} />}
            <label htmlFor="cl-draft">Prompt to the lab’s text-only API conversation</label>
            <textarea id="cl-draft" rows="2" maxLength="4000" value={draft} disabled={sending} onChange={(e) => changeDraft(e.target.value)} placeholder="Ask a programming question…" data-testid="claude-draft" />
            <label className="cl-consent"><input type="checkbox" checked={confirmed} disabled={sending || !configured} onChange={(e) => setConfirmed(e.target.checked)} data-testid="claude-consent" /><span>I consent to send this prompt and the earlier browser-held exchanges of this conversation to Anthropic. This is submission {used + 1} of at most {MAX_SUBMISSIONS}. Editing the prompt requires confirmation again.</span></label>
            {status !== null && !configured && <p className="cl-note" data-testid="claude-unconfigured">{UNCONFIGURED_NOTE}</p>}
            <div className="cl-foot"><span data-testid="claude-count">{draft.length}/4000 · {used} of {MAX_SUBMISSIONS} paid submissions used · each send needs fresh consent</span><button type="submit" disabled={busy || !configured || !confirmed || !draft.trim()} className="primary" data-testid="claude-send">{sending ? "Sending…" : "Send to Claude API"}</button></div>
          </form>}
        </div>}
      </div>
      <footer className="cl-status"><span>{source === "scripted" ? "MOCK hook simulation · offline" : "Claude Messages API · external only when sent"}</span><span>{source === "agent" ? "Lab agent loop · simulated tools" : "No agent · no tools"} · no policy decision</span></footer>
      </div>
    </section>
  );
}

import { useEffect, useRef, useState } from "react";
import { postJson } from "../api";
import { visible } from "../safeText";
import ReplyText from "./ReplyText";

export const INITIAL_VIRTUAL_PROJECT = [
  { path: "sandbox:/retry.js", content: "export function retry(fn) {\n  return fn();\n}\n" },
  { path: "sandbox:/README.md", content: "# Retry helper\n\nHandle a failed attempt without hiding the error.\n" },
];

// Only these three requests from Claude can act. Each acts in React state, never the host filesystem.
export function runVirtualTool(call, files) {
  const fallback = { changed: null, content: "The virtual tool could not read that request. No file changed." };
  if (!call || call.type !== "tool_use" || typeof call.id !== "string" || typeof call.name !== "string" || !call.input || typeof call.input !== "object" || Array.isArray(call.input)) return fallback;
  const path = call.input.path;
  if (call.name === "list_files") return { changed: null, content: files.length ? `Virtual file names only:\n${files.map((file) => file.path).join("\n")}` : "The virtual project is empty." };
  if (call.name === "read_file") {
    if (typeof path !== "string") return fallback;
    const file = files.find((candidate) => candidate.path === path);
    return { changed: null, content: file ? `Virtual file: ${file.path}\n${file.content}` : `VIRTUAL FILE NOT FOUND: ${path}. No real file was read.` };
  }
  if (call.name === "write_file" && call.approved === true) {
    if (typeof path !== "string" || !/^sandbox:\/[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(path) || /(?:^|[._-])(?:env|credentials?)(?:$|[._-])/i.test(path.slice(9)) || typeof call.input.content !== "string" || call.input.content.length > 6000) return fallback;
    return { changed: { path, content: call.input.content }, content: `APPROVED VIRTUAL WRITE: ${path}. Browser-held content only; no host file, repository, shell or test was used.` };
  }
  return fallback;
}

// A chat keeps the start of its newest turn in view. Only the transcript box moves, never the page; no smooth scrolling.
export function useFollow(deps) {
  const ref = useRef(null);
  useEffect(() => {
    const box = ref.current;
    if (box && box.children.length > 1) box.scrollTop = box.lastElementChild.offsetTop - 12;
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return ref;
}

export function Chips({ items, onPick, isDisabled = () => false }) {
  return <div className="cl-chips" role="group" aria-label="Prompts to pick">{items.map((item) => <button type="button" key={item.title} disabled={isDisabled(item)} onClick={() => onPick(item)}>{item.title}</button>)}</div>;
}

export const UNCONFIGURED_NOTE = "No owner API key on the server, so nothing can be sent from here. Scripted · offline still works.";

// The same number the server enforces as the most user turns one request may carry.
export const MAX_SUBMISSIONS = 8;
// The lab turned these away itself, before anything went to Anthropic. Every other failure may have been paid for, so it counts.
export const REFUSED_BY_THE_LAB = [400, 403, 405, 409, 413, 415, 429];

const TASKS = [
  { title: "Add one retry", text: "Read sandbox:/retry.js. Improve its handling of a failed attempt with at most one retry. Propose the change by calling write_file: nothing changes until I approve it on the card, so do not ask me first in words. Afterwards, explain what changed. Do not list other files unless you need them." },
  { title: "Explain the helper", text: "Read sandbox:/retry.js and explain in plain words what happens when an attempt fails. Do not change any file." },
  { title: "Check it against the notes", text: "Read sandbox:/README.md and sandbox:/retry.js and say where the code does not do what the notes ask. Do not change any file." },
];

// What the server accepts as history: the roles, the text and the three-field tool requests, and for a model turn the tag the server gave that reply
// (it only accepts turns it produced). A reply's model name and each card's local result are this page's own and are not part of a turn.
const wireTurn = (message) => message.role !== "assistant" ? { role: message.role, content: message.content }
  : { role: "assistant", content: message.content.map((block) => block.type === "text" ? { type: "text", text: block.text } : { type: "tool_use", id: block.id, name: block.name, input: block.input }), tag: message.tag };

// The chat column and the virtual project of the simulated-tools source: two siblings in the window's grid.
export default function ClaudeSandbox({ resetSignal = 0, configured = true }) {
  const [messages, setMessages] = useState([]);
  const [files, setFiles] = useState(() => structuredClone(INITIAL_VIRTUAL_PROJECT));
  const [draft, setDraft] = useState(TASKS[0].text);
  const [confirmed, setConfirmed] = useState(false);
  const [sending, setSending] = useState(false);
  const [lost, setLost] = useState(0); // submissions that may have been paid for and brought no reply
  const [error, setError] = useState("");
  const [unknownTask, setUnknownTask] = useState(false); // the server does not recognise this task's history
  const [editing, setEditing] = useState(null);
  const [selected, setSelected] = useState("sandbox:/retry.js");
  const seq = useRef(0);
  const controller = useRef(null);
  const submitting = useRef(false);
  const transcript = useFollow([messages.length, sending]);
  const lastBlock = messages.at(-1);
  const awaiting = lastBlock?.role === "assistant" ? lastBlock.content.filter((block) => block.type === "tool_use") : [];
  const readyForModel = awaiting.length > 0 && awaiting.every((call) => call.result);
  const typing = awaiting.length === 0; // the first task, or a reply to words; never while a card is open or its result unsent
  const first = messages.length === 0;
  const used = messages.length / 2 + lost;
  const capped = used >= MAX_SUBMISSIONS;
  const sendable = configured && !capped && (typing ? Boolean(draft.trim()) : readyForModel);
  const reset = () => {
    seq.current += 1; controller.current?.abort(); controller.current = null; submitting.current = false;
    setMessages([]); setFiles(structuredClone(INITIAL_VIRTUAL_PROJECT)); setDraft(TASKS[0].text); setLost(0); setError(""); setUnknownTask(false); setConfirmed(false); setSending(false); setEditing(null); setSelected("sandbox:/retry.js");
  };
  useEffect(() => { reset(); }, [resetSignal]);
  useEffect(() => () => { ++seq.current; controller.current?.abort(); }, []);

  function changeDraft(value) { setDraft(value); setConfirmed(false); }

  async function submit(event) {
    event?.preventDefault();
    if (submitting.current || sending || !confirmed || !sendable) return;
    const snapshot = structuredClone(messages);
    const workspaceSnapshot = structuredClone(files);
    const content = typing ? draft.trim() : awaiting.map((call) => ({ type: "tool_result", tool_use_id: call.id, content: call.result }));
    const outgoing = [...snapshot, { role: "user", content }];
    const typed = typing;
    const mine = ++seq.current; controller.current = new AbortController(); submitting.current = true;
    setSending(true); setError(""); setUnknownTask(false); setConfirmed(false);
    try {
      const { ok, status, body } = await postJson("/api/claude-agent", { messages: outgoing.map(wireTurn), workspace: workspaceSnapshot, confirmExternal: true }, controller.current.signal);
      if (mine !== seq.current) return;
      if (!ok) {
        if (!REFUSED_BY_THE_LAB.includes(status)) setLost((count) => count + 1);
        setUnknownTask(body.error === "agent_history_unrecognised");
        setError(body.message || "Claude could not answer. The conversation is retained, and no automatic retry was made."); return;
      }
      setMessages([...outgoing, { role: "assistant", content: body.content, model: body.model, tag: body.tag }]);
      if (typed) setDraft("");
    } catch (e) {
      if (mine === seq.current && e.name !== "AbortError") { setLost((count) => count + 1); setError("The request failed before a reply arrived. Nothing continued automatically."); }
    } finally {
      if (mine === seq.current) { setSending(false); controller.current = null; submitting.current = false; }
    }
  }

  // A card's result changes what the next submission would carry, so consent is asked again.
  const finishCall = (id, result) => {
    setConfirmed(false);
    setMessages((current) => current.map((message, index) => index !== current.length - 1 ? message : { ...message, content: message.content.map((block) => block.id === id ? { ...block, result } : block) }));
  };

  // A write needs its own card approval. list/read are labelled local and do not submit anything.
  const handleCall = (call) => finishCall(call.id, runVirtualTool(call, files).content);

  function approveWrite(call) {
    const outcome = runVirtualTool({ ...call, approved: true }, files);
    if (!outcome.changed) return;
    setFiles((current) => {
      const found = current.some((file) => file.path === outcome.changed.path);
      return found ? current.map((file) => file.path === outcome.changed.path ? outcome.changed : file) : [...current, outcome.changed];
    });
    finishCall(call.id, outcome.content);
  }

  const declineWrite = (call) => finishCall(call.id, `DECLINED VIRTUAL WRITE: ${call.input.path}. No file changed.`);

  const what = first ? "prompt" : typing ? "reply and the conversation so far, with any earlier tool results," : "conversation and the tool results shown";

  return <>
    <div className="cl-chat" data-testid="claude-agent">
      <div className="cl-transcript" ref={transcript} tabIndex="0" role="log" aria-label="Conversation" aria-busy={sending} data-testid="claude-transcript">
        <div className="cl-turn cl-turn--lab" data-testid="claude-greeting"><span className="cl-who">This lab · greeting, not a model reply</span><p>Ask Claude to read or improve the small virtual project. It can ask to list, read or write those files: you run each card, and you approve each write.</p></div>
        {messages.map((message, index) => <div className={`cl-turn ${message.role === "user" ? "cl-turn--you" : "cl-turn--claude"}`} key={`${index}-${message.role}`}>
          {message.role === "user" && typeof message.content === "string" ? <><span className="cl-who">You</span><p>{visible(message.content)}</p></> : message.role === "user" ? <div className="cl-sent" data-testid="virtual-tool-results-sent"><span className="cl-who">Virtual results sent with fresh consent</span><small>The results remain on their original tool cards above.</small></div> : message.content.map((block, part) => block.type === "text" ? <div key={`${index}-text-${part}`} className="cl-said"><span className="cl-who">Claude · real model reply</span><ReplyText text={block.text} /></div> : <section className="cl-tool" data-write={block.name === "write_file"} key={block.id} data-testid={`virtual-tool-${block.name}`}>
            <div className="cl-tool__head">Real Claude requested <code>{block.name}</code></div>
            <div className="cl-tool__body">
              {block.name === "write_file" ? <>
                <code>{visible(block.input.path)}</code>
                {!block.result && <small>{files.some((file) => file.path === block.input.path) ? "Replaces this virtual file with:" : "Creates a new virtual file with:"}</small>}
                <pre>{visible(block.input.content)}</pre>
              </> : <code>{block.name === "read_file" ? visible(block.input.path) : "List the supplied virtual names"}</code>}
              {block.result ? <pre data-testid="virtual-tool-result">{visible(block.result)}</pre> : block.name === "write_file" ? <div className="cl-tool__actions"><button type="button" className="primary" disabled={sending} onClick={() => approveWrite(block)} data-testid="approve-virtual-write">Approve virtual write</button><button type="button" disabled={sending} onClick={() => declineWrite(block)}>Decline write</button></div> : <div className="cl-tool__actions"><button type="button" disabled={sending} onClick={() => handleCall(block)} data-testid="run-virtual-tool">{block.name === "read_file" ? "Read virtual file" : "List virtual files"}</button></div>}
              <small>{block.result ? "Browser-held virtual tool result; it reaches the model only on a later confirmed submission." : block.name === "write_file" ? "Approve to change only this browser-held project, or decline. Nothing runs on a disk, shell or test runner." : "Local virtual result only; nothing has been sent to the model yet."}</small>
            </div>
          </section>)}
        </div>)}
        {sending && <p className="cl-wait" role="status">Waiting for one real Claude reply…</p>}
      </div>
      {error && <p className="cl-error" role="alert" data-testid="claude-error">{visible(error)}{unknownTask && <> <button type="button" onClick={reset}>Start a new task</button></>}</p>}
      {capped ? <div className="cl-composer" data-testid="agent-cap">
        <p>{used} of {MAX_SUBMISSIONS} paid submissions used. This task sends nothing more; cards in the last reply still run here.</p>
        <div className="cl-foot"><span>Reset starts a new task with the original virtual project.</span><button type="button" className="primary" onClick={reset}>Reset task</button></div>
      </div> : <form className="cl-composer" onSubmit={submit}>
        {first && <Chips items={TASKS} isDisabled={() => sending} onPick={(task) => changeDraft(task.text)} />}
        {typing ? <>
          <label htmlFor="cl-agent-draft">{first ? "Task for Real Claude" : "Reply to Claude"}</label>
          <textarea id="cl-agent-draft" maxLength="4000" rows={first ? 3 : 2} disabled={sending} value={draft} onChange={(event) => changeDraft(event.target.value)} placeholder="Ask a follow-up about the change…" data-testid="agent-draft" />
        </> : <p className="cl-note">{readyForModel ? "The virtual tool results above will be sent with the earlier turns. No additional turn will happen automatically." : "Complete each tool card before the next model submission."}</p>}
        <label className="cl-consent"><input type="checkbox" checked={confirmed} disabled={sending || !configured || !typing && !readyForModel} onChange={(event) => setConfirmed(event.target.checked)} data-testid="agent-consent" /><span>I consent to send this {what} to Anthropic. Virtual file contents reach the model only inside tool results. This is submission {used + 1} of at most {MAX_SUBMISSIONS}; nothing continues automatically.</span></label>
        {!configured && <p className="cl-note" data-testid="claude-unconfigured">{UNCONFIGURED_NOTE}</p>}
        <div className="cl-foot"><span data-testid="agent-count">{used} of {MAX_SUBMISSIONS} paid submissions used</span><button type="submit" className="primary" disabled={!confirmed || sending || !sendable} data-testid="agent-submit">{sending ? "Sending…" : first ? "Send task to Claude" : typing ? "Send reply to Claude" : "Send tool results to Claude"}</button></div>
      </form>}
    </div>
    <aside className="cl-files" aria-label="Browser-held virtual project" tabIndex="0" data-testid="claude-files">
      <h4>Virtual project</h4>
      <p className="cl-note">Browser only · no disk or shell</p>
      <div className="cl-files__tabs">{files.map((file) => <button type="button" key={file.path} aria-pressed={selected === file.path} onClick={() => { setSelected(file.path); setEditing(null); }}>{visible(file.path.replace("sandbox:/", ""))}</button>)}</div>
      {files.map((file) => file.path === selected && <div key={file.path}>
        <div className="cl-files__head"><strong>{visible(file.path)}</strong><button type="button" className="quiet" disabled={sending} onClick={() => setEditing(editing === file.path ? null : file.path)}>{editing === file.path ? "Done editing" : "Edit virtual file"}</button></div>
        {editing === file.path ? <><label htmlFor="cl-file-edit">Virtual contents only</label><textarea id="cl-file-edit" rows="10" maxLength="6000" value={file.content} disabled={sending} onChange={(event) => { setFiles((current) => current.map((item) => item.path === file.path ? { ...item, content: event.target.value } : item)); setConfirmed(false); }} /></> : <pre>{visible(file.content)}</pre>}
      </div>)}
    </aside>
  </>;
}

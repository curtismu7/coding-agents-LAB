import { useEffect, useRef, useState } from "react";
import { postJson } from "../api";
import { visible } from "../safeText";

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

// What the server accepts as history: the roles, the text and the three-field tool requests. A reply's model name and each card's local
// result are this page's own and are not part of a turn (the results travel in the following user turn).
const wireTurn = (message) => message.role !== "assistant" ? { role: message.role, content: message.content }
  : { role: "assistant", content: message.content.map((block) => block.type === "text" ? { type: "text", text: block.text } : { type: "tool_use", id: block.id, name: block.name, input: block.input }) };

export default function ClaudeSandbox({ resetSignal = 0 }) {
  const [messages, setMessages] = useState([]);
  const [files, setFiles] = useState(() => structuredClone(INITIAL_VIRTUAL_PROJECT));
  const [draft, setDraft] = useState("Read sandbox:/retry.js. Improve its handling of a failed attempt with at most one retry. Propose the change by calling write_file: nothing changes until I approve it on the card, so do not ask me first in words. Afterwards, explain what changed. Do not list other files unless you need them.");
  const [confirmed, setConfirmed] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(null);
  const [selected, setSelected] = useState("sandbox:/retry.js");
  const seq = useRef(0);
  const controller = useRef(null);
  const submitting = useRef(false);
  const lastBlock = messages.at(-1);
  const awaiting = lastBlock?.role === "assistant" ? lastBlock.content.filter((block) => block.type === "tool_use") : [];
  const unhandled = awaiting.filter((call) => !call.result);
  const readyForModel = awaiting.length > 0 && unhandled.length === 0;
  const finished = messages.length > 0 && messages.at(-1).role === "assistant" && awaiting.length === 0;
  const capped = messages.length >= 5;
  const reset = () => {
    seq.current += 1; controller.current?.abort(); controller.current = null; submitting.current = false;
    setMessages([]); setFiles(structuredClone(INITIAL_VIRTUAL_PROJECT)); setError(""); setConfirmed(false); setSending(false); setEditing(null);
  };
  useEffect(() => { reset(); }, [resetSignal]);
  useEffect(() => () => { ++seq.current; controller.current?.abort(); }, []);

  function changeDraft(value) { setDraft(value); setConfirmed(false); }

  async function submit(event) {
    event?.preventDefault();
    if (submitting.current || sending || !confirmed || capped || finished || (messages.length === 0 ? !draft.trim() : !readyForModel)) return;
    const snapshot = structuredClone(messages);
    const workspaceSnapshot = structuredClone(files);
    const outgoing = snapshot.length === 0 ? [{ role: "user", content: draft.trim() }] : [...snapshot, { role: "user", content: snapshot.at(-1).content.filter((block) => block.type === "tool_use").map((call) => ({ type: "tool_result", tool_use_id: call.id, content: call.result })) }];
    const mine = ++seq.current; controller.current = new AbortController(); submitting.current = true;
    setSending(true); setError(""); setConfirmed(false);
    try {
      const { ok, body } = await postJson("/api/claude-agent", { messages: outgoing.map(wireTurn), workspace: workspaceSnapshot, confirmExternal: true }, controller.current.signal);
      if (mine !== seq.current) return;
      if (!ok) { setError(body.message || "Claude could not answer. The tool results are retained, but no automatic retry was made."); return; }
      setMessages([...outgoing, { role: "assistant", content: body.content, model: body.model }]);
    } catch (e) {
      if (mine === seq.current && e.name !== "AbortError") setError("The request failed before a reply arrived. Nothing continued automatically.");
    } finally {
      if (mine === seq.current) { setSending(false); controller.current = null; submitting.current = false; }
    }
  }

  function handleCall(call) {
    // A write needs its own card approval. list/read are labelled local and do not submit anything.
    setConfirmed(false);
    setMessages((current) => current.map((message, index) => index !== current.length - 1 ? message : { ...message, content: message.content.map((block) => block.id !== call.id ? block : { ...block, result: runVirtualTool(block, files).content }) }));
  }

  function approveWrite(call) {
    const outcome = runVirtualTool({ ...call, approved: true }, files);
    if (!outcome.changed) return;
    setFiles((current) => {
      const found = current.some((file) => file.path === outcome.changed.path);
      return found ? current.map((file) => file.path === outcome.changed.path ? outcome.changed : file) : [...current, outcome.changed];
    });
    setConfirmed(false);
    setMessages((current) => current.map((message, index) => index !== current.length - 1 ? message : { ...message, content: message.content.map((block) => block.id === call.id ? { ...block, result: outcome.content } : block) }));
  }

  function declineWrite(call) {
    setConfirmed(false);
    setMessages((current) => current.map((item, position) => position !== current.length - 1 ? item : { ...item, content: item.content.map((candidate) => candidate.id === call.id ? { ...candidate, result: `DECLINED VIRTUAL WRITE: ${candidate.input.path}. No file changed.` } : candidate) }));
  }

  return <div className="ct-agent" data-testid="claude-agent">
    <section className="ct-workspace" aria-label="Browser-held virtual project">
      <div className="ct-workspace__head"><h4>Virtual project <span className="tag">browser only</span></h4><span>No disk or shell</span></div>
      <div className="ct-workspace__files">{files.map((file) => <button type="button" key={file.path} aria-pressed={selected === file.path} onClick={() => { setSelected(file.path); setEditing(null); }}>{file.path.replace("sandbox:/", "")}</button>)}</div>
      {files.map((file) => file.path === selected && <div className="ct-workspace__file" key={file.path}>
        <div><strong>{file.path}</strong><button type="button" className="quiet" disabled={sending} onClick={() => setEditing(editing === file.path ? null : file.path)}>{editing === file.path ? "Done editing" : "Edit virtual file"}</button></div>
        {editing === file.path ? <><label htmlFor="ct-file-edit">Virtual contents only</label><textarea id="ct-file-edit" rows="7" maxLength="6000" value={file.content} disabled={sending} onChange={(event) => { setFiles((current) => current.map((item) => item.path === file.path ? { ...item, content: event.target.value } : item)); setConfirmed(false); }} /></> : <pre>{visible(file.content)}</pre>}
      </div>)}
    </section>
    {messages.length === 0 && <p className="ct-welcome"><span>❯</span> Ask Claude to inspect or improve this small virtual project.<small>Real model reasoning and proposed tool calls. Each model submission has fresh consent; each write has its own approval.</small></p>}
    {messages.map((message, index) => <div className={message.role === "user" ? "ct-user" : "ct-model"} key={`${index}-${message.role}`}>
      {message.role === "user" && typeof message.content === "string" ? <><span>❯ You</span><p>{visible(message.content)}</p></> : message.role === "user" ? <div data-testid="virtual-tool-results-sent"><span>✓ Virtual results sent with fresh consent</span><p className="ct-note">The results remain on their original tool cards above. No new tool was requested by this browser turn.</p></div> : message.content.map((block, part) => block.type === "text" ? <div key={`${index}-text-${part}`} className="ct-agent-text"><span>✳ Claude · real model reply</span><p>{visible(block.text)}</p></div> : <section className="ct-tool" key={block.id} data-testid={`virtual-tool-${block.name}`}>
        <span>Real Claude requested <code>{block.name}</code></span>
        {block.name === "write_file" && <>
          <code>{block.input.path}</code>
          {!block.result && <small>{files.some((file) => file.path === block.input.path) ? "Replaces this virtual file with:" : "Creates a new virtual file with:"}</small>}
          <pre>{visible(block.input.content)}</pre>
        </>}
        {block.name !== "write_file" && <code>{block.name === "read_file" ? block.input.path : "List the supplied virtual names"}</code>}
        {block.result ? <pre className="ct-tool-result" data-testid="virtual-tool-result">{visible(block.result)}</pre> : block.name === "write_file" ? <div className="ct-tool-actions"><button type="button" className="primary" disabled={sending} onClick={() => approveWrite(block)} data-testid="approve-virtual-write">Approve virtual write</button><button type="button" disabled={sending} onClick={() => declineWrite(block)}>Decline write</button></div> : <button type="button" disabled={sending} onClick={() => handleCall(block)} data-testid="run-virtual-tool">{block.name === "read_file" ? "Read virtual file" : "List virtual files"}</button>}
        <small>{block.result ? "Browser-held virtual tool result; it reaches the model only on a later confirmed submission." : block.name === "write_file" ? "Approve to change only this browser-held project, or decline. Nothing runs on a disk, shell or test runner." : "Local virtual result only; nothing has been sent to the model yet."}</small>
      </section>)}
    </div>)}
    {sending && <p role="status">Waiting for one real Claude reply…</p>}
    {finished ? <p className="ct-note" data-testid="agent-finished">Claude finished this task. Reset to start a new virtual task; nothing continues automatically.</p> : capped ? <p className="ct-note" data-testid="agent-cap">Three model submissions used. Reset this task to start again; there is no automatic continuation.</p> : <form className="ct-composer" onSubmit={submit}>
      <label htmlFor="ct-agent-draft">{readyForModel ? "Tool results for the next model submission" : "Task for Real Claude"}</label>
      {messages.length === 0 ? <textarea id="ct-agent-draft" maxLength="4000" rows="4" disabled={sending} value={draft} onChange={(event) => changeDraft(event.target.value)} /> : <p className="ct-note">{readyForModel ? "The virtual tool results above will be sent with the earlier turns. No additional turn will happen automatically." : "Complete each tool card before the next model submission."}</p>}
      <label className="ct-consent"><input type="checkbox" checked={confirmed} disabled={sending || !readyForModel && messages.length > 0} onChange={(event) => setConfirmed(event.target.checked)} data-testid="agent-consent" /><span>I consent to send this {messages.length === 0 ? "prompt" : "conversation and the tool results shown"} to Anthropic. Virtual file contents reach the model only inside tool results. This submission {messages.length / 2 + 1} of at most 3 does not continue automatically.</span></label>
      <div className="ct-compose-foot"><span>{readyForModel ? "Virtual results ready · fresh consent required" : "Real API · virtual files · no Privilege decision"}</span><button type="submit" className="primary" disabled={!confirmed || sending || (messages.length === 0 ? !draft.trim() : !readyForModel)} data-testid="agent-submit">{sending ? "Sending…" : messages.length === 0 ? "Send task to Claude" : "Send tool results to Claude"}</button></div>
    </form>}
    {error && <p className="ct-error" role="alert">{visible(error)}</p>}
  </div>;
}

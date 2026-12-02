// The real-agent terminal's wire: start a session (POST), read its Server-Sent Events with fetch (so X-Workspace rides on it; EventSource cannot set a
// header), send an answer key (POST) or stop. Nothing typed ever goes out: the server only accepts the keys it lists.
import { postJson } from "./api";
import { workspaceFetch } from "./workspace";

export const startTerminal = (body) => postJson("/api/real-agent/terminal", body);
export const sendKey = (id, key) => postJson("/api/real-agent/keys", { id, key });
// A stop is answered by the server only when the agent is gone and its run slot is free. The stops in flight are remembered here (outside any component, so a remounted tab sees
// them too) and a new run waits for them, so Reset or a vertical change followed at once by Run never meets a false 409 run_in_progress.
const stopping = new Set();
export function stopTerminal(id) {
  const p = postJson("/api/real-agent/stop", { id }).catch(() => ({ ok: false }));
  stopping.add(p); p.finally(() => stopping.delete(p));
  return p;
}
// Bounded: a stop that is never answered (a dead connection) must not block every later Run for good. The server itself answers within 5 s.
export const STOP_WAIT_MS = 6000;
export async function whenStopped(ms = STOP_WAIT_MS) {
  if (stopping.size === 0) return;
  let timer;
  try { await Promise.race([Promise.allSettled([...stopping]), new Promise((r) => { timer = setTimeout(r, ms); })]); } finally { clearTimeout(timer); } // the timer never outlives the wait
}
export const forgetStops = () => stopping.clear(); // tests only

// Reads one text/event-stream to its end. onEvent(name, data) is called per event; returns when the stream ends or `signal` aborts.
export async function readStream(id, onEvent, signal) {
  const r = await workspaceFetch(`/api/real-agent/stream?id=${encodeURIComponent(id)}`, { method: "GET", headers: { accept: "text/event-stream" }, signal });
  if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
  const reader = r.body.getReader(); const decoder = new TextDecoder(); let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, i); buf = buf.slice(i + 2);
      const name = /^event: (\w+)/m.exec(block)?.[1]; const raw = /^data: (.*)$/m.exec(block)?.[1];
      if (!name || raw === undefined) continue; // a keep-alive comment
      let data = null; try { data = JSON.parse(raw); } catch { continue; }
      onEvent(name, data);
    }
  }
}

export const bytesOf = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

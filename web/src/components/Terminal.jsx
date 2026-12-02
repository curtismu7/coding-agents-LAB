// The agent's own terminal: xterm.js drawing the bytes the lab's pty bridge streams. It is a display. Keyboard input is NOT sent as typed: only the keys
// that answer the agent's own dialog (1, 2, 3, Enter, Esc, arrows) and Ctrl-C are mapped to names the server accepts; everything else is dropped here and
// refused there. xterm's own replies to the terminal's questions are not forwarded either (the lab answers those on the server).
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { Terminal as Xterm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";

const KEY_NAMES = { "1": "1", "2": "2", "3": "3", Enter: "enter", Escape: "esc", ArrowUp: "up", ArrowDown: "down" };
const FONT = 14;
// Copy to the clipboard; a refusal (no permission, no focus, an insecure context) must never become an unhandled rejection: the selection simply stays selected.
export function copySelection(text) {
  try { return navigator.clipboard?.writeText(text)?.catch(() => {}); } catch { return undefined; }
}
// What a key press does here. Ctrl+C copies when text is selected (and sends nothing); with no selection it is the agent's own Ctrl-C (the Stop button still works either way).
// The only other keys that go out are the ones that answer the agent's dialog. Everything else is dropped.
export function keyAction(ev, hasSelection) {
  if (ev.type !== "keydown") return { send: null };
  if (ev.ctrlKey && (ev.key === "c" || ev.key === "C")) return hasSelection ? { send: null, copy: true } : { send: "ctrl-c" };
  const name = !ev.ctrlKey && !ev.metaKey && !ev.altKey ? KEY_NAMES[ev.key] : null;
  return { send: name || null };
}
const token = (name) => (typeof window === "undefined" ? undefined : getComputedStyle(document.documentElement).getPropertyValue(name).trim() || undefined); // xterm falls back to its own default when a token is empty

// onKey(name) is called for an allowed key. The ref offers fit() (the size the box can hold, for the start request), write(bytes) and reset().
const Terminal = forwardRef(function Terminal({ onKey, label }, ref) {
  const host = useRef(null); const term = useRef(null); const fitAddon = useRef(null);
  const keyRef = useRef(onKey); keyRef.current = onKey; // the latest handler, without rebuilding the terminal
  useEffect(() => {
    const t = new Xterm({
      fontFamily: token("--font-mono") || "monospace", fontSize: FONT, cursorBlink: false, disableStdin: true, convertEol: false, scrollback: 5000, screenReaderMode: true,
      theme: { background: token("--box-dark"), foreground: token("--on-box"), cursor: token("--box-dark") },
    });
    const f = new FitAddon();
    t.loadAddon(f); t.open(host.current);
    try { f.fit(); } catch { /* not laid out yet */ }
    t.attachCustomKeyEventHandler((ev) => {
      const sel = t.hasSelection();
      const act = keyAction(ev, sel);
      if (act.copy) copySelection(t.getSelection());
      if (act.send) keyRef.current?.(act.send);
      return false; // xterm never turns a key into typed input
    });
    term.current = t; fitAddon.current = f;
    return () => { t.dispose(); term.current = null; fitAddon.current = null; };
  }, []);

  useImperativeHandle(ref, () => ({
    fit() { try { const d = fitAddon.current?.proposeDimensions(); return d && d.cols && d.rows ? { cols: d.cols, rows: d.rows } : null; } catch { return null; } },
    size(cols, rows) { try { term.current?.resize(cols, rows); } catch { /* ignore */ } },
    write(bytes) { term.current?.write(bytes); },
    reset() { term.current?.reset(); },
    focus() { term.current?.focus(); },
    text() { const b = term.current?.buffer.active; if (!b) return ""; const out = []; for (let i = 0; i < b.length; i += 1) out.push(b.getLine(i)?.translateToString(true) ?? ""); return out.join("\n").trimEnd(); },
  }), []);

  return <div className="rt-xterm" ref={host} role="region" aria-label={label || "Claude Code terminal"} data-testid="terminal" />;
});
export default Terminal;

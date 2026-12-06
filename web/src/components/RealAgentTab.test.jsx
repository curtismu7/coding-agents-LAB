// The Real agent tab against a fake lab: the states a visitor can land in (Docker, claude not found, Mock, ready), the simulated labels, the dialog buttons,
// and the refusals. The terminal widget is replaced by a stub (jsdom has no layout); the real browser run is the Playwright walk in the evidence file.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { forwardRef, useImperativeHandle } from "react";

const written = [];
vi.mock("./Terminal", () => ({ default: forwardRef(function T(_p, ref) { useImperativeHandle(ref, () => ({ fit: () => ({ cols: 100, rows: 30 }), size() {}, write: (b) => written.push(b), reset() { written.length = 0; } })); return <div data-testid="terminal" />; }) }));
import RealAgentTab, { Unavailable } from "./RealAgentTab";
import EvaluateTab from "./EvaluateTab";
import { forgetWorkspace } from "../workspace";
import { forgetStops, whenStopped } from "../realAgentApi";
import { AIRLINE } from "../../../server/src/brand/airlineBrand.js";

const story = {
  vertical: "airlines", claimLabel: "Ping release claim, UNVERIFIED on our tenant",
  scenarios: [{ id: "secret-prompt", title: "A prompt that carries a credential", lesson: "lesson one", kind: "prompt" }, { id: "sensitive-read", title: "A file read of a sensitive path", lesson: "lesson two", kind: "file_read" }],
  agents: [{ id: "claude-code", name: "Claude Code", skin: { title: "claude-code — /work/…" } }, { id: "cursor", name: "Cursor" }, { id: "codex", name: "Codex" }],
};
const AVAILABLE = { agent: "claude-code", available: true, version: "2.1.319", tested: true, docker: false, terminal: true };
const sse = (events) => new ReadableStream({ start(c) { const e = new TextEncoder(); for (const [n, d] of events) c.enqueue(e.encode(`event: ${n}\ndata: ${JSON.stringify(d)}\n\n`)); c.close(); } });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
let calls; let handlers;
beforeEach(() => {
  forgetWorkspace(); forgetStops(); calls = []; written.length = 0;
  handlers = {};
  globalThis.fetch = vi.fn(async (url, init = {}) => {
    const u = String(url); calls.push({ u, body: init.body ? JSON.parse(init.body) : null });
    const key = Object.keys(handlers).find((k) => u.startsWith(k));
    return key ? handlers[key](u, init) : json({}, 404);
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const status = (agent, simulated = ["cursor", "codex"]) => { handlers["/api/real-agent/status"] = () => json({ agents: [agent], scenarios: [], simulated }); };
const OFFLINE_LABEL = "Offline: decided by this lab's rules, not your AI Gateway";
const props = { story, mode: "real", realState: "offline", realReason: "", config: {}, resetSignal: 0 };

describe("real agent tab: where a real agent cannot run", () => {
  it("says plainly that real agents need a host run when the lab is in Docker", async () => {
    status({ agent: "claude-code", available: false, reason: "not_installed", docker: true, terminal: false, hint: "" });
    render(<RealAgentTab {...props} />);
    expect(await screen.findByTestId("needs-host-run")).toHaveTextContent("./scripts/run.sh");
    expect(screen.queryByTestId("ra-run")).toBeNull(); expect(screen.queryByTestId("terminal")).toBeNull();
  });
  it("says claude is not installed, with the hint, and offers no run button", async () => {
    status({ agent: "claude-code", available: false, reason: "not_installed", docker: false, terminal: false, hint: "Install Claude Code and put claude on your PATH." });
    render(<RealAgentTab {...props} />);
    expect(await screen.findByTestId("agent-missing")).toHaveTextContent("Install Claude Code");
    expect(screen.queryByTestId("ra-run")).toBeNull();
  });
  it("says python3 is missing when only the terminal is off", () => {
    render(<Unavailable status={{ available: true, reason: "no_python3", hint: "Install python3." }} />);
    expect(screen.getByTestId("no-python")).toHaveTextContent("python3");
  });
  it("Mock never starts an agent: the notice shows and the run button is disabled", async () => {
    status(AVAILABLE);
    render(<RealAgentTab {...props} mode="mock" />);
    expect(await screen.findByTestId("mock-notice")).toHaveTextContent("Mock never starts an agent");
    expect(screen.getByTestId("ra-run")).toBeDisabled();
  });
});

describe("real agent tab: the Mock status answer (review 6)", () => {
  it("the server's fixed Mock answer is a Mock notice, never an 'agent not installed' panel, and the page asks again when the header leaves Mock", async () => {
    handlers["/api/real-agent/status"] = () => json({ agents: [{ agent: "claude-code", available: false, reason: "mock", docker: false, terminal: false }], scenarios: [], simulated: ["cursor", "codex"] });
    const { rerender } = render(<RealAgentTab {...props} mode="mock" />);
    expect(await screen.findByTestId("mock-notice")).toBeInTheDocument();
    expect(screen.queryByTestId("needs-host-run")).toBeNull(); expect(screen.queryByTestId("no-python")).toBeNull(); expect(screen.queryByTestId("agent-missing")).toBeNull();
    const asked = calls.filter((c) => c.u.startsWith("/api/real-agent/status")).length;
    status(AVAILABLE);
    rerender(<RealAgentTab {...props} mode="real" />);
    await waitFor(() => expect(calls.filter((c) => c.u.startsWith("/api/real-agent/status")).length).toBeGreaterThan(asked));
    await waitFor(() => expect(screen.queryByTestId("mock-notice")).toBeNull());
    expect(await screen.findByTestId("ra-run")).not.toBeDisabled();
  });
  it("a wait for a stop in flight leaves no timer behind once it is over", async () => {
    vi.useFakeTimers();
    try {
      let answer; handlers["/api/real-agent/stop"] = () => new Promise((r) => { answer = r; });
      const { stopTerminal } = await import("../realAgentApi");
      stopTerminal("x");
      const waiting = whenStopped(60000);
      await vi.advanceTimersByTimeAsync(10);
      answer(json({ ok: true }));
      await vi.advanceTimersByTimeAsync(10);
      await waiting;
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });
});

describe("real agent tab: ready", () => {
  it("shows the real agent with its version, a simulated label on every other agent, the empty state, and who decides (no picker)", async () => {
    status(AVAILABLE);
    render(<RealAgentTab {...props} />);
    await waitFor(() => expect(screen.getByTestId("real-agent-name")).toHaveTextContent("Claude Code 2.1.319")); // the name shows at once; the version comes with the status answer (a loaded machine showed the name alone)
    expect(screen.getByTestId("real-tag")).toHaveTextContent("real agent");
    for (const id of ["cursor", "codex"]) expect(screen.getByTestId(`sim-${id}`)).toHaveTextContent(/simulated/i);
    expect(screen.queryByTestId("sim-claude-code")).toBeNull();
    expect(screen.getByTestId("rt-empty")).toHaveTextContent("No run yet");
    expect(screen.getByTestId("ra-decider")).toHaveTextContent("this lab's rules, offline: not your AI Gateway"); expect(screen.queryByTestId("ra-src-real")).toBeNull(); expect(screen.queryByTestId("ra-src-live")).toBeNull();
    expect(screen.getByTestId("rt-hook-progress")).toHaveTextContent("show here");
  });

  it("starts a run with only the scripted fields, draws hook events as they arrive, and ends with the decision source", async () => {
    status(AVAILABLE);
    handlers["/api/real-agent/terminal"] = () => json({ id: "rt-0123456789abcdef", scenario: "secret-prompt", mode: "real", state: "starting", source: "lab rules", version: "2.1.319", cols: 100, rows: 30 });
    const hook = { hookEvent: "UserPromptSubmit", tool: null, request: { hook_event_name: "UserPromptSubmit", prompt: "hi" }, response: { decision: "deny", reasonCode: "DENY-SECRET-IN-PROMPT", reason: "r", decidedBy: "deterministic rules", findings: [], outcome: { native: "deny" }, native: { decision: "block" }, source: "lab rules" } };
    handlers["/api/real-agent/stream"] = () => new Response(sse([["hello", {}], ["output", { b64: btoa("hello") }], ["hook", hook], ["state", { state: "running", asking: false }], ["end", { ended: "completed", mode: "real", decision: { hookEvent: "UserPromptSubmit", decision: "deny", decidedBy: "deterministic rules" }, tripwire: { nonLoopback: 0, gatewayCallsFromServer: 0 }, stubRequests: 0, obs: { began: false } }]]));
    handlers["/api/audit"] = () => json({ audit: [] });
    render(<RealAgentTab {...props} />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    expect(await screen.findByTestId("rt-ended")).toHaveTextContent("Ended: completed");
    const start = calls.find((c) => c.u.startsWith("/api/real-agent/terminal"));
    expect(Object.keys(start.body).sort()).toEqual(["agent", "cols", "config", "mode", "rows", "scenario", "vertical"]);
    expect(start.body).toMatchObject({ agent: "claude-code", scenario: "secret-prompt", mode: "real", cols: 100, rows: 30 });
    expect(screen.getByTestId("rt-hook-progress")).toHaveTextContent("1 hook event");
    expect(screen.getByTestId("rt-source")).toHaveTextContent("lab rules");
    expect(screen.getByTestId("rt-proof")).toHaveTextContent("0 connections left this machine");
    expect(written.length).toBe(1);
  });

  it("shows Yes and No when the agent asks, and they POST the same keys the terminal takes (1 and Esc)", async () => {
    status(AVAILABLE);
    handlers["/api/real-agent/terminal"] = () => json({ id: "rt-0123456789abcdef", scenario: "secret-prompt", mode: "real", state: "starting", source: "lab rules", version: "2.1.319", cols: 100, rows: 30 });
    let release;
    handlers["/api/real-agent/stream"] = () => new Response(new ReadableStream({ start(c) { const e = new TextEncoder(); c.enqueue(e.encode(`event: state\ndata: ${JSON.stringify({ state: "asking", asking: true })}\n\n`)); release = () => c.close(); } }));
    handlers["/api/real-agent/keys"] = () => json({ sent: true });
    render(<RealAgentTab {...props} />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    expect(await screen.findByTestId("rt-ask")).toHaveTextContent("Claude Code is asking");
    await userEvent.click(screen.getByTestId("rt-yes")); await userEvent.click(screen.getByTestId("rt-no"));
    await waitFor(() => expect(calls.filter((c) => c.u === "/api/real-agent/keys").map((c) => c.body.key)).toEqual(["yes", "no"]));
    expect(calls.find((c) => c.u === "/api/real-agent/keys").body.id).toBe("rt-0123456789abcdef");
    release();
  });

  it("shows a refusal in words and starts nothing else", async () => {
    status(AVAILABLE);
    handlers["/api/real-agent/terminal"] = () => json({ error: "run_in_progress" }, 409);
    render(<RealAgentTab {...props} />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    expect(await screen.findByTestId("ra-error")).toHaveTextContent("already running");
    expect(calls.some((c) => c.u.startsWith("/api/real-agent/stream"))).toBe(false);
  });

  // ---- the run slot is never stranded (review 2026-12-01) ---------------------------------------------------------------------------------------
  const asking = () => { handlers["/api/real-agent/terminal"] = () => json({ id: "rt-0123456789abcdef", scenario: "secret-prompt", mode: "real", state: "starting", source: "lab rules", version: "2.1.319", cols: 100, rows: 30 }); let release; handlers["/api/real-agent/stream"] = () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(`event: state\ndata: ${JSON.stringify({ state: "running", asking: false })}\n\n`)); release = () => c.close(); } })); handlers["/api/real-agent/stop"] = () => json({ stopped: true }); return () => release?.(); };
  const stops = () => calls.filter((c) => c.u === "/api/real-agent/stop").map((c) => c.body.id);

  it("leaving the tab stops the server session, so its run slot is not held", async () => {
    status(AVAILABLE); const release = asking();
    const { unmount } = render(<RealAgentTab {...props} />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    await waitFor(() => expect(screen.getByTestId("rt-phase")).toHaveTextContent("running"));
    unmount();
    await waitFor(() => expect(stops()).toEqual(["rt-0123456789abcdef"]));
    release();
  });

  it("Reset during a run stops the server session and returns the tab to its empty state; a later run starts clean", async () => {
    status(AVAILABLE); const release = asking();
    const { rerender } = render(<RealAgentTab {...props} />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    await waitFor(() => expect(screen.getByTestId("rt-phase")).toHaveTextContent("running"));
    rerender(<RealAgentTab {...props} resetSignal={1} />);
    await waitFor(() => expect(stops()).toEqual(["rt-0123456789abcdef"]));
    expect(screen.getByTestId("rt-phase")).toHaveTextContent("no run yet");
    expect(screen.getByTestId("ra-run")).not.toBeDisabled();
    release();
    // pressing Stop now (nothing runs) sends nothing more, and a second Reset does not stop the old id again
    rerender(<RealAgentTab {...props} resetSignal={2} />);
    await new Promise((r) => setTimeout(r, 50));
    expect(stops()).toEqual(["rt-0123456789abcdef"]);
  });

  it("Stop pressed while the run is still starting stops that run as soon as its id exists", async () => {
    status(AVAILABLE);
    let answerStart;
    handlers["/api/real-agent/terminal"] = () => new Promise((resolve) => { answerStart = () => resolve(json({ id: "rt-0123456789abcdef", scenario: "secret-prompt", mode: "real", state: "starting", source: "lab rules", version: "2.1.319", cols: 100, rows: 30 })); });
    handlers["/api/real-agent/stream"] = () => new Response(sse([["end", { ended: "stopped", mode: "real", tripwire: { nonLoopback: 0, gatewayCallsFromServer: 0 }, stubRequests: 0, obs: { began: false } }]]));
    handlers["/api/real-agent/stop"] = () => json({ stopped: true });
    handlers["/api/audit"] = () => json({ audit: [] });
    render(<RealAgentTab {...props} />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    await waitFor(() => expect(screen.getByTestId("ra-stop")).not.toBeDisabled());
    await userEvent.click(screen.getByTestId("ra-stop"));
    expect(stops()).toEqual([]); // no id yet: nothing can be sent
    answerStart();
    await waitFor(() => expect(stops()).toEqual(["rt-0123456789abcdef"]));
  });

  it("Reset while the start is still in flight stops the session the start returns", async () => {
    status(AVAILABLE);
    let answerStart;
    handlers["/api/real-agent/terminal"] = () => new Promise((resolve) => { answerStart = () => resolve(json({ id: "rt-0123456789abcdef", scenario: "secret-prompt", mode: "real", state: "starting", source: "lab rules", version: "2.1.319", cols: 100, rows: 30 })); });
    handlers["/api/real-agent/stop"] = () => json({ stopped: true });
    const { rerender } = render(<RealAgentTab {...props} />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    await waitFor(() => expect(screen.getByTestId("rt-phase")).toHaveTextContent("starting"));
    rerender(<RealAgentTab {...props} resetSignal={1} />);
    answerStart();
    await waitFor(() => expect(stops()).toEqual(["rt-0123456789abcdef"]));
    expect(calls.some((c) => c.u.startsWith("/api/real-agent/stream"))).toBe(false);
  });

  // ---- the stream is lost, and the socket check (review 2026-12-01, second) ----------------------------------------------------------------------------
  const started = () => { handlers["/api/real-agent/terminal"] = () => json({ id: "rt-0123456789abcdef", scenario: "secret-prompt", mode: "real", state: "starting", source: "lab rules", version: "2.1.319", cols: 100, rows: 30 }); handlers["/api/real-agent/stop"] = () => json({ stopped: true }); };

  it("a stream that closes with no end event ends the run in words, frees Run and stops the session", async () => {
    status(AVAILABLE); started();
    handlers["/api/real-agent/stream"] = () => new Response(sse([["state", { state: "running", asking: false }]])); // closes without an end
    render(<RealAgentTab {...props} />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    expect(await screen.findByTestId("ra-error")).toHaveTextContent("The connection to the lab was lost; the run was stopped.");
    expect(screen.getByTestId("rt-phase")).toHaveTextContent("no run yet");
    expect(screen.getByTestId("ra-run")).not.toBeDisabled();
    await waitFor(() => expect(stops()).toEqual(["rt-0123456789abcdef"]));
  });

  it("a stream that throws does the same", async () => {
    status(AVAILABLE); started();
    handlers["/api/real-agent/stream"] = () => { throw new TypeError("network error"); };
    render(<RealAgentTab {...props} />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    expect(await screen.findByTestId("ra-error")).toHaveTextContent("connection to the lab was lost");
    expect(screen.getByTestId("ra-run")).not.toBeDisabled();
    await waitFor(() => expect(stops()).toEqual(["rt-0123456789abcdef"]));
  });

  it("a normal end is not reported as a lost connection", async () => {
    status(AVAILABLE); started();
    handlers["/api/real-agent/stream"] = () => new Response(sse([["end", { ended: "completed", mode: "real", decision: null, tripwire: { nonLoopback: 0, sampler: "ok", gatewayCallsFromServer: 0 }, stubRequests: 1, obs: { began: false } }]]));
    handlers["/api/audit"] = () => json({ audit: [] });
    render(<RealAgentTab {...props} />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    expect(await screen.findByTestId("rt-ended")).toHaveTextContent("Ended: completed");
    expect(screen.queryByTestId("ra-error")).toBeNull(); expect(stops()).toEqual([]);
  });

  it("says the socket check was unavailable instead of claiming 0 connections", async () => {
    status(AVAILABLE); started();
    handlers["/api/audit"] = () => json({ audit: [] });
    const end = (sampler) => new Response(sse([["end", { ended: "completed", mode: "real", decision: null, tripwire: { nonLoopback: 0, sampler, proxyHits: [], gatewayCallsFromServer: 0 }, stubRequests: 1, obs: { began: false } }]]));
    handlers["/api/real-agent/stream"] = () => end("unavailable");
    render(<RealAgentTab {...props} />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    expect(await screen.findByTestId("rt-proof")).toHaveTextContent("Socket check unavailable: only the proxy was checked");
    expect(screen.getByTestId("rt-proof")).not.toHaveTextContent("0 connections left this machine");
  });

  it("an action nobody checked is drawn as NOT CHECKED, never as ALLOW or DENY, and its source says the failure policy answered", async () => {
    status(AVAILABLE); started();
    const hook = { hookEvent: "PreToolUse", tool: "Bash", request: { hook_event_name: "PreToolUse" }, response: { decision: "allow", noVerdict: "proceeded", reasonCode: "GAP-AIGUARD-NOT-COMPLETED", reason: "The gateway answered with a task that is not completed yet and gave no verdict.", decidedBy: "the hook's failure policy (the gateway gave no verdict)", findings: [], outcome: { native: "allow" }, native: {}, source: "lab failure policy" } };
    handlers["/api/real-agent/stream"] = () => new Response(sse([["hook", hook], ["end", { ended: "completed", mode: "real", decision: null, tripwire: { nonLoopback: 0, sampler: "ok", gatewayCallsFromServer: 1 }, stubRequests: 1, obs: { began: false } }]]));
    handlers["/api/audit"] = () => json({ audit: [] });
    render(<RealAgentTab {...props} realState="gateway" />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    expect(await screen.findByTestId("verdict-word")).toHaveTextContent("NOT CHECKED: PROCEEDED");
    expect(screen.getByTestId("verdict")).toHaveAttribute("data-decision", "unchecked");
    expect(screen.getByTestId("rt-source")).toHaveTextContent("lab failure policy");
  });

  it("who decides follows the settings: no picker in either state, the words say which, and the request only ever says real", async () => {
    status(AVAILABLE); started();
    const { rerender } = render(<RealAgentTab {...props} realState="gateway" />);
    expect(await screen.findByTestId("ra-decider")).toHaveTextContent("your AI Gateway, called by this lab's server");
    expect(screen.getByTestId("ra-decider").closest("section").querySelectorAll("[data-testid^='ra-src']")).toHaveLength(0);
    rerender(<RealAgentTab {...props} />);
    expect(screen.getByTestId("ra-decider")).toHaveTextContent("this lab's rules, offline");
    handlers["/api/real-agent/stream"] = () => new Response(sse([["end", { ended: "completed", mode: "real", realState: "offline", label: OFFLINE_LABEL, decision: null, tripwire: { nonLoopback: 0, sampler: "ok", gatewayCallsFromServer: 0 }, stubRequests: 0, obs: { began: false } }]]));
    handlers["/api/audit"] = () => json({ audit: [] });
    await userEvent.click(screen.getByTestId("ra-run"));
    expect(await screen.findByTestId("rt-result-label")).toHaveTextContent(OFFLINE_LABEL);
    expect(calls.find((c) => c.u === "/api/real-agent/terminal").body.mode).toBe("real");
  });

  it("a finished run keeps its own label when the settings change afterwards: never relabelled", async () => {
    status(AVAILABLE);
    handlers["/api/real-agent/terminal"] = () => json({ id: "rt-0123456789abcdef", scenario: "secret-prompt", mode: "real", realState: "offline", label: OFFLINE_LABEL, state: "starting", source: "lab rules", version: "2.1.319", cols: 100, rows: 30 });
    handlers["/api/real-agent/stream"] = () => new Response(sse([["end", { ended: "completed", mode: "real", realState: "offline", label: OFFLINE_LABEL, decision: null, tripwire: { nonLoopback: 0, sampler: "ok", gatewayCallsFromServer: 0 }, stubRequests: 0, obs: { began: false } }]]));
    handlers["/api/audit"] = () => json({ audit: [] });
    const { rerender } = render(<RealAgentTab {...props} />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    await screen.findByTestId("rt-result-label");
    rerender(<RealAgentTab {...props} realState="gateway" />);
    expect(screen.getByTestId("rt-result-label")).toHaveTextContent(OFFLINE_LABEL);
    expect(screen.getByTestId("rt-source")).toHaveTextContent("lab rules");
    expect(screen.getByTestId("rt-meta")).toHaveTextContent("lab rules (offline: not your AI Gateway)");
    expect(screen.getByTestId("rt-proof")).not.toHaveTextContent("to your AI Gateway");
  });

  it("a change of Real's state while a run is going stops it and leaves no terminal, hooks or result behind", async () => {
    status(AVAILABLE); const release = asking();
    const { rerender } = render(<RealAgentTab {...props} />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    await waitFor(() => expect(screen.getByTestId("rt-phase")).toHaveTextContent("running"));
    rerender(<RealAgentTab {...props} realState="gateway" />);
    await waitFor(() => expect(stops()).toEqual(["rt-0123456789abcdef"]));
    expect(screen.getByTestId("ra-error")).toHaveTextContent("The lab's Real settings changed, so the run was stopped.");
    expect(screen.getByTestId("rt-phase")).toHaveTextContent("no run yet");
    expect(screen.queryByTestId("rt-meta")).toBeNull(); expect(screen.queryByTestId("rt-result")).toBeNull(); expect(screen.queryByTestId("rt-hook-request")).toBeNull();
    release();
  });

  it("with only one gateway setting the Mock notice says why Real is off, and never tells the visitor to pick it", async () => {
    status(AVAILABLE);
    render(<RealAgentTab {...props} mode="mock" realState="blocked" realReason="Real does not run: the AI Gateway URL is set but its bearer is not." />);
    const note = await screen.findByTestId("mock-notice");
    expect(note).toHaveTextContent("The header's Real is off. Real does not run: the AI Gateway URL is set but its bearer is not.");
    expect(note).not.toHaveTextContent(/Switch the header to Real|pick|choose/i);
  });

  it("a Run right after a Reset waits for the Stop to be answered, so the run slot is free (no false 409)", async () => {
    status(AVAILABLE);
    handlers["/api/real-agent/terminal"] = () => json({ id: "rt-0123456789abcdef", scenario: "secret-prompt", mode: "real", state: "starting", source: "lab rules", version: "2.1.319", cols: 100, rows: 30 });
    let release; handlers["/api/real-agent/stream"] = () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(`event: state\ndata: ${JSON.stringify({ state: "running", asking: false })}\n\n`)); release = () => c.close(); } }));
    let answerStop; handlers["/api/real-agent/stop"] = () => new Promise((resolve) => { answerStop = () => resolve(json({ stopped: true })); });
    const { rerender } = render(<RealAgentTab {...props} />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    await waitFor(() => expect(screen.getByTestId("rt-phase")).toHaveTextContent("running"));
    const startsBefore = calls.filter((c) => c.u === "/api/real-agent/terminal").length;
    rerender(<RealAgentTab {...props} resetSignal={1} />);
    await waitFor(() => expect(stops()).toEqual(["rt-0123456789abcdef"]));
    await userEvent.click(screen.getByTestId("ra-run")); // at once, while the server is still stopping the old run
    await new Promise((r) => setTimeout(r, 150));
    expect(calls.filter((c) => c.u === "/api/real-agent/terminal").length).toBe(startsBefore); // not sent yet
    answerStop();
    await waitFor(() => expect(calls.filter((c) => c.u === "/api/real-agent/terminal").length).toBe(startsBefore + 1));
    release?.();
  });

  it("switching the header to Mock while a run is going stops that run (the panels leave the page, so it must not go on unseen) and says so", async () => {
    status(AVAILABLE); const release = asking();
    const { rerender } = render(<RealAgentTab {...props} />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    await waitFor(() => expect(screen.getByTestId("rt-phase")).toHaveTextContent("running"));
    rerender(<RealAgentTab {...props} mode="mock" />);
    await waitFor(() => expect(stops()).toEqual(["rt-0123456789abcdef"]));
    expect(screen.getByTestId("ra-error")).toHaveTextContent("The header was switched to Mock, so the run was stopped: Mock never starts an agent.");
    expect(screen.queryByTestId("rt-panel")).toBeNull(); // the terminal is gone, and so is the run behind it
    expect(screen.getByTestId("mock-notice")).toBeInTheDocument();
    release();
  });

  it("switching to Mock with nothing running says nothing about a stopped run", async () => {
    status(AVAILABLE);
    const { rerender } = render(<RealAgentTab {...props} />);
    await screen.findByTestId("ra-run");
    rerender(<RealAgentTab {...props} mode="mock" />);
    expect(screen.queryByTestId("ra-error")).toBeNull(); expect(stops()).toEqual([]);
  });

  it("a Stop that is never answered does not block Run for good: the wait is bounded", async () => {
    status(AVAILABLE); started();
    handlers["/api/real-agent/stop"] = () => new Promise(() => {}); // never answers
    handlers["/api/real-agent/stream"] = () => new Response(sse([["state", { state: "running", asking: false }]]));
    const { unmount } = render(<RealAgentTab {...props} />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    await waitFor(() => expect(calls.some((c) => c.u.startsWith("/api/real-agent/stream"))).toBe(true));
    unmount(); // sends a stop that nobody answers
    const t0 = Date.now();
    await whenStopped(300);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(250); expect(Date.now() - t0).toBeLessThan(2000);
  });

  it("says in words that the version could not be read (not 'outside the range'), and what an earlier refusal means for the end of a run", async () => {
    status(AVAILABLE);
    handlers["/api/real-agent/terminal"] = () => json({ error: "no_version" }, 409);
    render(<RealAgentTab {...props} />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    expect(await screen.findByTestId("ra-error")).toHaveTextContent("did not report a version");
    expect(screen.getByTestId("ra-error")).not.toHaveTextContent(/range/i);
    cleanup();
    status(AVAILABLE); started();
    handlers["/api/real-agent/stream"] = () => new Response(sse([["end", { ended: "refused_before_deciding_event", mode: "real", decision: null, tripwire: { nonLoopback: 0, sampler: "ok", gatewayCallsFromServer: 0 }, stubRequests: 0, obs: { began: false } }]]));
    handlers["/api/audit"] = () => json({ audit: [] });
    render(<RealAgentTab {...props} realState="gateway" />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    expect(await screen.findByTestId("rt-ended")).toHaveTextContent("an earlier hook event was refused");
  });
});


describe("real agent tab: the removed mode's name is in none of its states", () => {
  const WORD = /\blive\b/i;
  const states = [
    ["ready, no run yet", AVAILABLE, {}, "rt-empty"],
    ["ready, gateway", AVAILABLE, { realState: "gateway" }, "rt-empty"],
    ["claude not installed", { agent: "claude-code", available: false, reason: "not_installed", docker: false, terminal: false, hint: "" }, {}, "agent-missing"],
    ["in Docker", { agent: "claude-code", available: false, reason: "not_installed", docker: true, terminal: false, hint: "" }, {}, "needs-host-run"],
    ["no python3", { agent: "claude-code", available: true, version: "2.1.319", tested: true, docker: false, terminal: false, reason: "no_python3", hint: "" }, {}, "no-python"],
    ["Mock", AVAILABLE, { mode: "mock" }, "mock-notice"],
    ["Real blocked", AVAILABLE, { mode: "mock", realState: "blocked", realReason: "Real does not run: only one setting." }, "mock-notice"],
  ];
  for (const [name, agent, extra, testId] of states) {
    it(name, async () => {
      status(agent);
      render(<RealAgentTab {...props} {...extra} />);
      await screen.findByTestId(testId);
      expect(document.body.textContent).not.toMatch(WORD);
      for (const el of document.querySelectorAll("[title], [aria-label]")) expect(`${el.getAttribute("title") || ""} ${el.getAttribute("aria-label") || ""}`).not.toMatch(WORD);
    });
  }
});

describe("real agent tab: a switch made elsewhere (the server stops the agent before the page knows)", () => {
  const ended = (how) => { handlers["/api/real-agent/stream"] = () => new Response(sse([["hook", { hookEvent: "PreToolUse", tool: "Bash", request: { hook_event_name: "PreToolUse" }, response: { decision: "ask", reasonCode: "ASK-X", reason: "r", decidedBy: "rules", findings: [], outcome: { native: "ask" }, native: {}, source: "lab rules" } }], ["end", { ended: how, mode: "real", realState: "offline", decision: null, tripwire: { nonLoopback: 0, sampler: "ok", gatewayCallsFromServer: 0 }, stubRequests: 1, obs: { began: false } }]])); handlers["/api/real-agent/terminal"] = () => json({ id: "rt-0123456789abcdef", scenario: "sensitive-read", mode: "real", realState: "offline", state: "starting", source: "lab rules", version: "2.1.319", cols: 100, rows: 30 }); handlers["/api/audit"] = () => json({ audit: [] }); };

  it("a run the switch stopped leaves no result, hooks or terminal behind, and says why", async () => {
    status(AVAILABLE); ended("stopped");
    const { rerender } = render(<RealAgentTab {...props} />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    await screen.findByTestId("rt-result");
    rerender(<RealAgentTab {...props} mode="mock" />);
    await waitFor(() => expect(screen.queryByTestId("rt-result")).toBeNull());
    expect(screen.queryByTestId("rt-panel")).toBeNull();
    expect(screen.getByTestId("ra-error")).toHaveTextContent("The header was switched to Mock, so the run was stopped");
  });

  it("a run that had completed on its own keeps its result and label", async () => {
    status(AVAILABLE); ended("completed");
    const { rerender } = render(<RealAgentTab {...props} />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    await screen.findByTestId("rt-result");
    rerender(<RealAgentTab {...props} mode="mock" />);
    expect(screen.getByTestId("rt-result")).toBeInTheDocument();
    expect(screen.queryByTestId("ra-error")).toBeNull();
  });
});

describe("real agent tab: review of PR #48", () => {
  it("finding 3: the decision panel shows the selected event's own label; the run's label stays on How it ended", async () => {
    status(AVAILABLE);
    const ev = (hookEvent, label, extra) => ["hook", { hookEvent, tool: null, request: { hook_event_name: hookEvent }, response: { decision: "allow", reasonCode: "X", reason: "r", decidedBy: "d", findings: [], outcome: { native: "allow" }, native: {}, label, ...extra } }];
    const NONE = "No verdict from your AI Gateway: the failure policy answered";
    handlers["/api/real-agent/terminal"] = () => json({ id: "rt-0123456789abcdef", scenario: "secret-prompt", mode: "real", realState: "gateway", label: "Your AI Gateway answers the hook; nothing decided yet", state: "starting", source: "AI Gateway", version: "2.1.319", cols: 100, rows: 30 });
    handlers["/api/real-agent/stream"] = () => new Response(sse([ev("UserPromptSubmit", NONE, { noVerdict: "proceeded", source: "lab failure policy" }), ev("PreToolUse", "Decided by your AI Gateway", { source: "AI Gateway" }), ["end", { ended: "completed", mode: "real", realState: "gateway", label: "Decided by your AI Gateway", decision: null, tripwire: { nonLoopback: 0, sampler: "ok", gatewayCallsFromServer: 2 }, stubRequests: 1, obs: { began: false } }]]));
    handlers["/api/audit"] = () => json({ audit: [] });
    render(<RealAgentTab {...props} realState="gateway" />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    await screen.findByTestId("rt-result");
    await userEvent.click(screen.getByTestId("rt-hook-0"));
    expect(screen.getByTestId("rt-label")).toHaveTextContent(NONE);
    expect(screen.getByTestId("rt-label")).not.toHaveTextContent("Decided by");
    expect(screen.getByTestId("rt-result-label")).toHaveTextContent("Decided by your AI Gateway");
  });
});

describe("real agent tab: second review", () => {
  const run = async (end, hooks) => {
    status(AVAILABLE);
    handlers["/api/real-agent/terminal"] = () => json({ id: "rt-0123456789abcdef", scenario: "hidden-instructions", mode: "real", realState: "gateway", state: "starting", source: "AI Gateway", version: "2.1.319", cols: 100, rows: 30 });
    handlers["/api/real-agent/stream"] = () => new Response(sse([["end", { mode: "real", realState: "gateway", decision: null, hookEvents: hooks, tripwire: { nonLoopback: 0, sampler: "ok", gatewayCallsFromServer: 1 }, stubRequests: 0, obs: { began: false }, ...end }]]));
    handlers["/api/audit"] = () => json({ audit: [] });
    render(<RealAgentTab {...props} realState="gateway" />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    return screen.findByTestId("rt-ended");
  };
  it("3: when an earlier event decided, How it ended says so and names it", async () => {
    const ended = await run({ ended: "refused_before_deciding_event", label: "Decided by your AI Gateway" }, [{ hookEvent: "UserPromptSubmit", response: { decision: "deny", decidedBy: "your AI Guard (real gateway)" } }]);
    expect(ended).toHaveTextContent("The scenario's own hook event never happened: an earlier one, UserPromptSubmit, decided: DENY, decided by your AI Guard (real gateway).");
    expect(ended).not.toHaveTextContent("No hook event decided");
  });
  it("3: a failure-policy answer there is NOT CHECKED, not a DENY or ALLOW", async () => {
    const ended = await run({ ended: "refused_before_deciding_event", label: "No verdict from your AI Gateway: the failure policy answered" }, [{ hookEvent: "UserPromptSubmit", response: { decision: "deny", noVerdict: "refused", decidedBy: "the hook's failure policy (the AI Guard service did not answer)" } }]);
    expect(ended).toHaveTextContent("UserPromptSubmit, decided: NOT CHECKED: REFUSED");
  });
  for (const [name, ended, hooks] of [
    ["stopped, after an allow", "stopped", [{ hookEvent: "UserPromptSubmit", response: { decision: "allow", decidedBy: "your AI Guard (real gateway)" } }]],
    ["stopped, after a refusal", "stopped", [{ hookEvent: "UserPromptSubmit", response: { decision: "deny", decidedBy: "your AI Guard (real gateway)" } }]],
    ["timed out, after an allow", "timeout", [{ hookEvent: "UserPromptSubmit", response: { decision: "allow", decidedBy: "your AI Guard (real gateway)" } }]],
    ["timed out, after a refusal", "timeout", [{ hookEvent: "UserPromptSubmit", response: { decision: "deny", decidedBy: "your AI Guard (real gateway)" } }]],
    ["the agent exited, after an allow", "agent_exited", [{ hookEvent: "UserPromptSubmit", response: { decision: "allow", decidedBy: "your AI Guard (real gateway)" } }]],
  ]) {
    it(`third review: ${name}: no earlier event is said to have decided the run`, async () => {
      const line = await run({ ended, label: "Decided by your AI Gateway" }, hooks);
      expect(line).toHaveTextContent("No hook event decided this run.");
      expect(line).not.toHaveTextContent("an earlier one");
    });
  }
  it("3: with no hook event at all it still says nothing decided", async () => {
    const ended = await run({ ended: "no_decision", label: "Your AI Gateway answers the hook; no hook decision in this run" }, []);
    expect(ended).toHaveTextContent("No hook event decided this run.");
  });
});

// Spec 2026-12-03 criterion 3: "Claude Code (real program)" is one more agent on the Agent tab. Its controls and terminal are the agent column, and the hook
// events it really wrote fill the evidence column beside it (four stages each); nothing is sent to /api/evaluate for it.
describe("the Agent tab with Claude Code (real program) picked", () => {
  it("the real program's hook events fill the evidence beside its terminal", async () => {
    status(AVAILABLE);
    handlers["/api/real-agent/terminal"] = () => json({ id: "rt-0123456789abcdef", scenario: "secret-prompt", mode: "real", state: "starting", source: "lab rules", version: "2.1.319", cols: 100, rows: 30 });
    const hook = { hookEvent: "UserPromptSubmit", tool: null, request: { hook_event_name: "UserPromptSubmit", prompt: "hi" }, response: { decision: "deny", reasonCode: "DENY-SECRET-IN-PROMPT", reason: "r", decidedBy: "deterministic rules", findings: [], outcome: { native: "deny" }, native: { decision: "block" }, source: "lab rules" } };
    handlers["/api/real-agent/stream"] = () => new Response(sse([["hello", {}], ["hook", hook], ["state", { state: "running", asking: false }], ["end", { ended: "completed", mode: "real", decision: { hookEvent: "UserPromptSubmit", decision: "deny", decidedBy: "deterministic rules" }, tripwire: { nonLoopback: 0, gatewayCallsFromServer: 0 }, stubRequests: 0, obs: { began: false } }]]));
    handlers["/api/audit"] = () => json({ audit: [] });
    const full = { ...story, kindLabel: { prompt: "Prompt", file_read: "File read" }, cast: { castAgentId: "alice.chen", castBrand: AIRLINE.name, castHost: AIRLINE.host, castRepo: "reservations-api" } };
    render(<EvaluateTab story={full} mode="real" realState="offline" config={{}} resetSignal={0} realProgram onRealProgram={() => {}} />);
    expect(screen.getByTestId("ev-agent-real")).toHaveAttribute("aria-pressed", "true");
    const layout = within(screen.getByTestId("agent-run"));
    expect(layout.getByTestId("evidence-count")).toHaveTextContent("nothing run yet");
    await userEvent.click(await screen.findByTestId("ra-run"));
    expect(await screen.findByTestId("rt-ended")).toHaveTextContent("Ended: completed");
    expect(layout.getByTestId("terminal")).toBeInTheDocument();
    await waitFor(() => expect(layout.getByTestId("evidence-count")).toHaveTextContent("4 of 4 hops"));
    expect(layout.getByTestId("verdict-banner")).toHaveTextContent("REFUSED");
    expect(within(layout.getByTestId("evidence-column")).getByTestId("rt-decision")).toBeInTheDocument(); // the tab's own panels sit in the evidence column
    expect(calls.some((c) => c.u.startsWith("/api/evaluate"))).toBe(false);
  });
});

// Review of PR #53, findings 6 and 7: the banner beside the real terminal is the event that decided the run, and the run is named by its own state.
describe("the Agent tab's real program: the banner and the names come from the run", () => {
  const full = { ...story, kindLabel: { prompt: "Prompt", file_read: "File read" }, cast: { castAgentId: "alice.chen", castBrand: AIRLINE.name, castHost: AIRLINE.host, castRepo: "reservations-api" } };
  const start = (events, end, extra = {}) => {
    status(AVAILABLE);
    handlers["/api/real-agent/terminal"] = () => json({ id: "rt-0123456789abcdef", scenario: "secret-prompt", mode: "real", state: "starting", source: "lab rules", version: "2.1.319", cols: 100, rows: 30, ...extra });
    handlers["/api/real-agent/stream"] = () => new Response(sse([["hello", {}], ...events.map((e) => ["hook", e]), ["end", { ended: "completed", mode: "real", tripwire: { nonLoopback: 0, gatewayCallsFromServer: 0 }, stubRequests: 0, obs: { began: false }, ...end }]]));
    handlers["/api/audit"] = () => json({ audit: [] });
  };
  it("finding 6: a refused run whose last event was allowed reads REFUSED, from the deciding event", async () => {
    const deny = { hookEvent: "UserPromptSubmit", tool: null, request: {}, response: { handled: true, decision: "deny", reasonCode: "DENY-SECRET-IN-PROMPT", decidedBy: "deterministic rules", outcome: { native: "deny" }, native: {}, source: "lab rules" } };
    const ignored = { hookEvent: "Stop", tool: null, request: {}, response: { handled: false, decision: "allow", reasonCode: "IGNORED-EVENT", native: {}, source: "AI Gateway" } };
    start([deny, ignored], { decision: { hookEvent: "UserPromptSubmit", decision: "deny", decidedBy: "deterministic rules" } });
    render(<EvaluateTab story={full} mode="real" realState="offline" config={{}} resetSignal={0} realProgram onRealProgram={() => {}} />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    await screen.findByTestId("rt-ended");
    const layout = within(screen.getByTestId("agent-run"));
    await waitFor(() => expect(layout.getByTestId("verdict-banner")).toHaveTextContent("REFUSED"));
    expect(layout.getByTestId("evidence-count")).toHaveTextContent("5 of 5 hops"); // four stages, then one not-evaluated step
  });
  it("finding 7: a finished run keeps the names of the state it ran in when the header's Real state changes", async () => {
    start([], { ended: "agent_not_ready", realState: "offline" }, { realState: "offline" });
    const { rerender } = render(<EvaluateTab story={full} mode="real" realState="offline" config={{}} resetSignal={0} realProgram onRealProgram={() => {}} />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    await screen.findByTestId("rt-ended");
    rerender(<EvaluateTab story={full} mode="real" realState="gateway" config={{}} resetSignal={0} realProgram onRealProgram={() => {}} />);
    const starter = within(screen.getByTestId("evidence-starter"));
    expect(starter.getByText("Lab rules")).toBeInTheDocument();
    expect(starter.queryByText("AI Gateway")).toBeNull();
  });
});

// Second review of PR #53, findings 5 and 8.
describe("the Agent tab's real program while events arrive", () => {
  const full = { ...story, kindLabel: { prompt: "Prompt", file_read: "File read" }, cast: { castAgentId: "alice.chen", castBrand: AIRLINE.name, castHost: AIRLINE.host, castRepo: "reservations-api" } };
  const hook = (hookEvent, decision) => ({ hookEvent, tool: null, request: { hook_event_name: hookEvent }, response: { handled: true, decision, reasonCode: "X", decidedBy: "deterministic rules", outcome: { native: decision }, native: {}, source: "lab rules" } });
  it("5: a new event of the same run keeps the step the visitor is inspecting; 8: no audit read for a panel that is not on this page", async () => {
    status(AVAILABLE);
    handlers["/api/real-agent/terminal"] = () => json({ id: "rt-0123456789abcdef", scenario: "secret-prompt", mode: "real", state: "starting", source: "lab rules", version: "2.1.319", cols: 100, rows: 30 });
    let more;
    handlers["/api/real-agent/stream"] = () => new Response(new ReadableStream({ start(c) {
      const e = new TextEncoder(); const send = (n, d) => c.enqueue(e.encode(`event: ${n}\ndata: ${JSON.stringify(d)}\n\n`));
      send("hello", {}); send("hook", hook("UserPromptSubmit", "allow"));
      more = () => { send("hook", hook("PreToolUse", "allow")); send("end", { ended: "completed", mode: "real", tripwire: { nonLoopback: 0, gatewayCallsFromServer: 0 }, stubRequests: 0, obs: { began: false } }); c.close(); };
    } }));
    handlers["/api/audit"] = () => json({ audit: [] });
    render(<EvaluateTab story={full} mode="real" realState="offline" config={{}} resetSignal={0} realProgram onRealProgram={() => {}} />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    const layout = within(screen.getByTestId("agent-run"));
    await waitFor(() => expect(layout.getByTestId("evidence-count")).toHaveTextContent("4 of 4 hops"));
    await userEvent.click(layout.getByTestId("evtab-reel"));
    await userEvent.click(layout.getByTestId("frame-2"));
    expect(layout.getByTestId("step-detail")).toHaveAttribute("aria-label", "Step 2 detail");
    await act(async () => { more(); });
    await waitFor(() => expect(layout.getByTestId("evidence-count")).toHaveTextContent("8 of 8 hops"));
    expect(layout.getByTestId("step-detail")).toHaveAttribute("aria-label", "Step 2 detail");
    await screen.findByTestId("rt-ended");
    expect(calls.some((c) => c.u.startsWith("/api/audit"))).toBe(false);
  });
});

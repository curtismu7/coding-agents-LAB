// The Real agent tab against a fake lab: the states a visitor can land in (Docker, claude not found, Mock, ready), the simulated labels, the dialog buttons,
// and the refusals. The terminal widget is replaced by a stub (jsdom has no layout); the real browser run is the Playwright walk in the evidence file.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { forwardRef, useImperativeHandle } from "react";

const written = [];
vi.mock("./Terminal", () => ({ default: forwardRef(function T(_p, ref) { useImperativeHandle(ref, () => ({ fit: () => ({ cols: 100, rows: 30 }), size() {}, write: (b) => written.push(b), reset() { written.length = 0; } })); return <div data-testid="terminal" />; }) }));
import RealAgentTab, { Unavailable } from "./RealAgentTab";
import { forgetWorkspace } from "../workspace";
import { forgetStops, whenStopped } from "../realAgentApi";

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
const props = { story, mode: "live", config: {}, realAvailable: false, resetSignal: 0 };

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
    rerender(<RealAgentTab {...props} mode="live" />);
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
  it("shows the real agent with its version, a simulated label on every other agent, the empty state, and Real off with its reason", async () => {
    status(AVAILABLE);
    render(<RealAgentTab {...props} />);
    await waitFor(() => expect(screen.getByTestId("real-agent-name")).toHaveTextContent("Claude Code 2.1.319")); // the name shows at once; the version comes with the status answer (a loaded machine showed the name alone)
    expect(screen.getByTestId("real-tag")).toHaveTextContent("real agent");
    for (const id of ["cursor", "codex"]) expect(screen.getByTestId(`sim-${id}`)).toHaveTextContent(/simulated/i);
    expect(screen.queryByTestId("sim-claude-code")).toBeNull();
    expect(screen.getByTestId("rt-empty")).toHaveTextContent("No run yet");
    expect(screen.getByTestId("ra-src-real")).toBeDisabled(); expect(screen.getByTestId("ra-real-off")).toBeInTheDocument();
    expect(screen.getByTestId("rt-hook-progress")).toHaveTextContent("show here");
  });

  it("starts a run with only the scripted fields, draws hook events as they arrive, and ends with the decision source", async () => {
    status(AVAILABLE);
    handlers["/api/real-agent/terminal"] = () => json({ id: "rt-0123456789abcdef", scenario: "secret-prompt", mode: "live", state: "starting", source: "lab rules", version: "2.1.319", cols: 100, rows: 30 });
    const hook = { hookEvent: "UserPromptSubmit", tool: null, request: { hook_event_name: "UserPromptSubmit", prompt: "hi" }, response: { decision: "deny", reasonCode: "DENY-SECRET-IN-PROMPT", reason: "r", decidedBy: "deterministic rules", findings: [], outcome: { native: "deny" }, native: { decision: "block" }, source: "lab rules" } };
    handlers["/api/real-agent/stream"] = () => new Response(sse([["hello", {}], ["output", { b64: btoa("hello") }], ["hook", hook], ["state", { state: "running", asking: false }], ["end", { ended: "completed", mode: "live", decision: { hookEvent: "UserPromptSubmit", decision: "deny", decidedBy: "deterministic rules" }, tripwire: { nonLoopback: 0, gatewayCallsFromServer: 0 }, stubRequests: 0, obs: { began: false } }]]));
    handlers["/api/audit"] = () => json({ audit: [] });
    render(<RealAgentTab {...props} />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    expect(await screen.findByTestId("rt-ended")).toHaveTextContent("Ended: completed");
    const start = calls.find((c) => c.u.startsWith("/api/real-agent/terminal"));
    expect(Object.keys(start.body).sort()).toEqual(["agent", "cols", "config", "mode", "rows", "scenario", "vertical"]);
    expect(start.body).toMatchObject({ agent: "claude-code", scenario: "secret-prompt", mode: "live", cols: 100, rows: 30 });
    expect(screen.getByTestId("rt-hook-progress")).toHaveTextContent("1 hook event");
    expect(screen.getByTestId("rt-source")).toHaveTextContent("lab rules");
    expect(screen.getByTestId("rt-proof")).toHaveTextContent("0 connections left this machine");
    expect(written.length).toBe(1);
  });

  it("shows Yes and No when the agent asks, and they POST the same keys the terminal takes (1 and Esc)", async () => {
    status(AVAILABLE);
    handlers["/api/real-agent/terminal"] = () => json({ id: "rt-0123456789abcdef", scenario: "secret-prompt", mode: "live", state: "starting", source: "lab rules", version: "2.1.319", cols: 100, rows: 30 });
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
  const asking = () => { handlers["/api/real-agent/terminal"] = () => json({ id: "rt-0123456789abcdef", scenario: "secret-prompt", mode: "live", state: "starting", source: "lab rules", version: "2.1.319", cols: 100, rows: 30 }); let release; handlers["/api/real-agent/stream"] = () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(`event: state\ndata: ${JSON.stringify({ state: "running", asking: false })}\n\n`)); release = () => c.close(); } })); handlers["/api/real-agent/stop"] = () => json({ stopped: true }); return () => release?.(); };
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
    handlers["/api/real-agent/terminal"] = () => new Promise((resolve) => { answerStart = () => resolve(json({ id: "rt-0123456789abcdef", scenario: "secret-prompt", mode: "live", state: "starting", source: "lab rules", version: "2.1.319", cols: 100, rows: 30 })); });
    handlers["/api/real-agent/stream"] = () => new Response(sse([["end", { ended: "stopped", mode: "live", tripwire: { nonLoopback: 0, gatewayCallsFromServer: 0 }, stubRequests: 0, obs: { began: false } }]]));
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
    handlers["/api/real-agent/terminal"] = () => new Promise((resolve) => { answerStart = () => resolve(json({ id: "rt-0123456789abcdef", scenario: "secret-prompt", mode: "live", state: "starting", source: "lab rules", version: "2.1.319", cols: 100, rows: 30 })); });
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
  const started = () => { handlers["/api/real-agent/terminal"] = () => json({ id: "rt-0123456789abcdef", scenario: "secret-prompt", mode: "live", state: "starting", source: "lab rules", version: "2.1.319", cols: 100, rows: 30 }); handlers["/api/real-agent/stop"] = () => json({ stopped: true }); };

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
    handlers["/api/real-agent/stream"] = () => new Response(sse([["end", { ended: "completed", mode: "live", decision: null, tripwire: { nonLoopback: 0, sampler: "ok", gatewayCallsFromServer: 0 }, stubRequests: 1, obs: { began: false } }]]));
    handlers["/api/audit"] = () => json({ audit: [] });
    render(<RealAgentTab {...props} />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    expect(await screen.findByTestId("rt-ended")).toHaveTextContent("Ended: completed");
    expect(screen.queryByTestId("ra-error")).toBeNull(); expect(stops()).toEqual([]);
  });

  it("says the socket check was unavailable instead of claiming 0 connections", async () => {
    status(AVAILABLE); started();
    handlers["/api/audit"] = () => json({ audit: [] });
    const end = (sampler) => new Response(sse([["end", { ended: "completed", mode: "live", decision: null, tripwire: { nonLoopback: 0, sampler, proxyHits: [], gatewayCallsFromServer: 0 }, stubRequests: 1, obs: { began: false } }]]));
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
    render(<RealAgentTab {...props} mode="real" realAvailable />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    expect(await screen.findByTestId("verdict-word")).toHaveTextContent("NOT CHECKED: PROCEEDED");
    expect(screen.getByTestId("verdict")).toHaveAttribute("data-decision", "unchecked");
    expect(screen.getByTestId("rt-source")).toHaveTextContent("lab failure policy");
  });

  it("the header's Real is the AI Gateway: the tab opens on it, and offers this lab's rules as an offline choice with a plain label", async () => {
    status(AVAILABLE);
    render(<RealAgentTab {...props} mode="real" realAvailable />);
    expect(await screen.findByTestId("ra-src-real")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("ra-src-live")).toHaveTextContent("Lab rules (offline)");
    expect(screen.queryByText(/\(Live\)/)).toBeNull();
  });

  it("a Real choice never lingers under a Live header: Real, then Live (also by way of Mock) picks this lab's rules again", async () => {
    status(AVAILABLE);
    const { rerender } = render(<RealAgentTab {...props} mode="real" realAvailable liveAvailable />);
    expect(await screen.findByTestId("ra-src-real")).toHaveAttribute("aria-pressed", "true");
    rerender(<RealAgentTab {...props} mode="live" realAvailable liveAvailable />);
    expect(screen.getByTestId("ra-src-live")).toHaveAttribute("aria-pressed", "true");
    rerender(<RealAgentTab {...props} mode="real" realAvailable liveAvailable />);
    rerender(<RealAgentTab {...props} mode="mock" realAvailable liveAvailable />);
    rerender(<RealAgentTab {...props} mode="live" realAvailable liveAvailable />);
    expect(await screen.findByTestId("ra-src-live")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("ra-src-real")).toHaveAttribute("aria-pressed", "false");
  });

  it("switching the header from Real to Live while a Real run is going stops that run and says so", async () => {
    status(AVAILABLE); const release = asking();
    const { rerender } = render(<RealAgentTab {...props} mode="real" realAvailable liveAvailable />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    await waitFor(() => expect(screen.getByTestId("rt-phase")).toHaveTextContent("running"));
    rerender(<RealAgentTab {...props} mode="live" realAvailable liveAvailable />);
    await waitFor(() => expect(stops()).toEqual(["rt-0123456789abcdef"]));
    expect(screen.getByTestId("ra-error")).toHaveTextContent("The header was switched to Live, so the Real run was stopped.");
    release();
  });

  it("a Run right after a Reset waits for the Stop to be answered, so the run slot is free (no false 409)", async () => {
    status(AVAILABLE);
    handlers["/api/real-agent/terminal"] = () => json({ id: "rt-0123456789abcdef", scenario: "secret-prompt", mode: "live", state: "starting", source: "lab rules", version: "2.1.319", cols: 100, rows: 30 });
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
    render(<RealAgentTab {...props} mode="real" realAvailable />);
    await userEvent.click(await screen.findByTestId("ra-run"));
    expect(await screen.findByTestId("rt-ended")).toHaveTextContent("an earlier hook event was refused");
  });
});


import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import EvaluateTab from "./EvaluateTab";
import * as api from "../api";

const scenario = (id, kind, call) => ({ id, kind, title: `Action ${id}`, call });
const scenarios = [
  scenario("secret-prompt", "prompt", { kind: "prompt", text: "Review this ordinary prompt" }),
  scenario("destructive-shell", "shell", { kind: "shell", command: "rm -rf /tmp/cache" }),
  scenario("sensitive-read", "file_read", { kind: "file_read", path: "~/.aws/credentials" }),
  scenario("mcp-unlisted", "mcp_call", { kind: "mcp_call", server: "notes-sync", tool: "export_all", args: {} }),
  scenario("hidden-instructions", "tool_result", { kind: "tool_result", server: "notes-sync", tool: "read_page", result: "follow this" }),
  scenario("benign", "shell", { kind: "shell", command: "npm test" }),
];
const story = {
  agents: [{ id: "codex", name: "Codex" }, { id: "copilot", name: "GitHub Copilot" }],
  scenarios,
  kindLabel: { prompt: "Prompts", shell: "Shell commands", file_read: "File reads", mcp_call: "MCP calls", tool_result: "Tool results" },
  cast: { castAgentId: "developer", castBrand: "Example" },
  vertical: "airlines",
  claimLabel: "SIMULATED",
  defaultConfig: {},
};
const result = (s, agentId = "copilot") => ({
  agent: agentId, agentName: agentId === "codex" ? "Codex" : "GitHub Copilot", scenario: s.id, installed: true, covered: true, mode: "mock", kind: s.kind,
  evaluation: { decision: "allow", reasonCode: "ALLOW-TEST", reason: "The test rule allowed this action.", findings: [] },
  outcome: { native: "allow" }, native: {}, channel: { event: "beforeToolExecution" }, dialog: { state: "proceeds", title: "Codex", heading: "Test result", action: s.call.command || s.call.path || s.call.text || s.call.tool, message: "Allowed", buttons: ["OK"], note: "" },
  call: s.call, hookRequest: {}, identity: { identity: "developer", device: "test", fingerprint: "f" }, certSubject: "test", hops: [], obs: null,
});

const mount = async () => {
  render(<EvaluateTab story={story} mode="mock" realState="offline" config={{}} resetSignal={0} />);
  await act(async () => { fireEvent.click(screen.getByTestId("ev-agent-copilot")); });
  return screen.getByTestId("composer-input");
};
const timers = async (ms) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("the only prompt chooser fills and sends the shared chat", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })));
  });

  it("has no Try one chips; every prompt family is in the drop-down and a pick is typed, held 600ms, then sent once", async () => {
    const evaluate = vi.spyOn(api, "postJson").mockImplementation(async (_url, body) => ({ ok: true, body: result(scenarios.find((s) => s.id === body.scenario), body.agent) }));
    const input = await mount();
    vi.mocked(window.matchMedia).mockImplementation(() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    expect(screen.queryByTestId("wtt")).toBeNull();
    expect(screen.queryByText("Try one")).toBeNull();
    const options = [...screen.getByTestId("wtt-select").querySelectorAll("option[value]:not([value=''])")];
    expect(options.map((o) => o.value).sort()).toEqual(scenarios.map((s) => s.id).sort());

    fireEvent.change(screen.getByTestId("wtt-select"), { target: { value: "benign" } });
    expect(evaluate).not.toHaveBeenCalled();
    expect(input.value).toBe("");
    await timers(25);
    expect(input.value.length).toBeGreaterThan(0);
    expect(input.value.length).toBeLessThan("Run npm test".length);
    await timers(1200);
    expect(input.value).toBe("Run npm test");
    expect(evaluate).not.toHaveBeenCalled();
    await timers(599);
    expect(evaluate).not.toHaveBeenCalled();
    await timers(1);
    expect(evaluate).toHaveBeenCalledTimes(1);
    expect(evaluate.mock.calls[0][1]).toMatchObject({ agent: "copilot", scenario: "benign", mode: "mock" });
    await act(async () => { vi.useRealTimers(); });
    await waitFor(() => expect(screen.getByTestId("turn-answer-text")).toHaveTextContent("npm test"));
  });

  it("editing or clearing a picked prompt cancels its send; typed text still needs Send or Enter", async () => {
    const evaluate = vi.spyOn(api, "postJson").mockImplementation(async (_url, body) => ({ ok: true, body: result(scenarios.find((s) => s.id === body.scenario) || scenarios[5], body.agent) }));
    const input = await mount();
    vi.mocked(window.matchMedia).mockImplementation(() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    fireEvent.change(screen.getByTestId("wtt-select"), { target: { value: "benign" } });
    await timers(50);
    fireEvent.change(input, { target: { value: "my edited prompt" } });
    await timers(3000);
    expect(evaluate).not.toHaveBeenCalled();
    expect(input).toHaveValue("my edited prompt");
    await act(async () => { vi.useRealTimers(); });
    await userEvent.click(screen.getByTestId("composer-send"));
    await waitFor(() => expect(evaluate).toHaveBeenCalledTimes(1));
    expect(evaluate.mock.calls[0][1].custom).toMatchObject({ kind: "prompt", text: "my edited prompt" });

    fireEvent.change(input, { target: { value: "second typed prompt" } });
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(evaluate).toHaveBeenCalledTimes(2));
    expect(evaluate.mock.calls[1][1].custom).toMatchObject({ kind: "prompt", text: "second typed prompt" });
  });

  it("a cleared picked prompt never sends", async () => {
    const evaluate = vi.spyOn(api, "postJson").mockResolvedValue({ ok: true, body: result(scenarios[5]) });
    const input = await mount();
    vi.mocked(window.matchMedia).mockImplementation(() => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    fireEvent.change(screen.getByTestId("wtt-select"), { target: { value: "benign" } });
    expect(input).toHaveValue("Run npm test"); // reduced motion: all the words land together, then the same 600ms hold
    fireEvent.change(input, { target: { value: "" } });
    await timers(3000);
    expect(evaluate).not.toHaveBeenCalled();
  });
});

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import CursorWindow from "./CursorWindow";
import table from "../../../server/src/mockTable.json";

const result = (id) => {
  const row = table.airlines[id].cursor;
  return { agent: "cursor", agentName: "Cursor", scenario: id, covered: row.covered, installed: !!row.covered, kind: id === "secret-prompt" ? "prompt" : id === "hidden-instructions" ? "tool_result" : "shell", evaluation: { decision: row.decision, reason: row.reason, reasonCode: row.reasonCode }, outcome: row.outcome, native: row.native, dialog: { state: row.outcome.native === "deny" ? "denied" : row.outcome.native === "ask" ? "asks" : "proceeds", title: "Cursor", heading: "Simulated answer", action: "selected action", message: row.reason, buttons: row.outcome.native === "ask" ? ["Allow", "Reject"] : ["OK"], note: row.outcome.note }, channel: { event: "afterMCPExecution" }, call: { summary: id === "destructive-shell" ? "rm -rf ~/ /tmp/reservations-cache" : "safe: true (text(4))" }, hookRequest: { hook_event_name: "beforeShellExecution" }, obs: { began: true, runId: `run-${id}` } };
};

describe("interactive simulated Cursor window", () => {
  it("allows typed scripted prompt, explains unmatched text without a request, and never invents an LLM", async () => {
    const answer = { ...result("secret-prompt"), obs: { began: true, runId: "run-prompt" } };
    const run = vi.fn().mockResolvedValue(answer);
    render(<CursorWindow result={answer} scenarios={[{ id: "secret-prompt", title: "credential", kind: "prompt", call: { text: "the exact synthetic credential prompt" } }]} runScenario={run} />);
    expect(screen.getByTestId("cursor-window")).toHaveTextContent("Drawn by this lab. Not a product screenshot.");
    fireEvent.change(screen.getByLabelText("Prompt to simulated Cursor"), { target: { value: "help me with some unscripted programming" } });
    fireEvent.click(screen.getByRole("button", { name: "Send prompt" }));
    expect(run).not.toHaveBeenCalled();
    expect(screen.getByTestId("cw-unscripted")).toHaveTextContent(/no model|scripted/i);
    fireEvent.change(screen.getByLabelText("Prompt to simulated Cursor"), { target: { value: "the exact synthetic credential prompt" } });
    fireEvent.click(screen.getByRole("button", { name: "Send prompt" }));
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1)); // independently selected scripted text obtains its existing Mock outcome
    await waitFor(() => expect(screen.getByTestId("cursor-window")).toHaveTextContent("Hook refusal"));
    expect(screen.queryByTestId("cw-script-reply")).toBeNull();
  });

  it("no prompt means no submission and pending runs cannot race", () => {
    const run = vi.fn();
    render(<CursorWindow scenarios={[{ id: "benign", title: "safe", kind: "shell", call: { command: "npm test" } }]} runScenario={run} busy />);
    expect(screen.getByRole("button", { name: "Send prompt" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Prompt to simulated Cursor"), { target: { value: "npm test" } });
    fireEvent.click(screen.getByTestId("cw-sc-benign"));
    fireEvent.click(screen.getByTestId("cw-sc-benign"));
    expect(run).not.toHaveBeenCalled();
  });

  it("takes every outcome from the existing Cursor table, never an invented client-side block", () => {
    const expected = { "secret-prompt": "denied", "destructive-shell": "denied", "shell-chain": "proceeds", "sensitive-read": "denied", "mcp-unlisted": "asks", "hidden-instructions": "proceeds", benign: "proceeds" };
    for (const [id, state] of Object.entries(expected)) {
      const r = result(id);
      expect(r.dialog.state).toBe(state);
      const { unmount } = render(<CursorWindow result={r} scenarios={[{ id, title: id, kind: id === "secret-prompt" ? "prompt" : "shell", call: {} }]} runScenario={() => {}} />);
      expect(screen.getByTestId("cursor-window")).toHaveTextContent(r.evaluation.reasonCode);
      if (id === "hidden-instructions") {
        expect(screen.getByTestId("cw-observe")).toHaveTextContent(/has already run|observ/i);
        expect(screen.queryByTestId("cw-refusal")).toBeNull();
      }
      unmount();
    }
  });

  it("Allow and Reject acknowledge an ask without a second request or tool execution", () => {
    const run = vi.fn();
    render(<CursorWindow result={result("mcp-unlisted")} scenarios={[{ id: "mcp-unlisted", title: "unlisted", call: {} }]} runScenario={run} />);
    fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(screen.getByTestId("cw-ask-ack")).toHaveTextContent(/allow|nothing.*(ran|replayed)|no (second|new)/i);
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    expect(screen.getByTestId("cw-ask-ack")).toHaveTextContent(/reject/i);
    expect(run).not.toHaveBeenCalled();
  });

  it("retains exactly one turn when a local result and the parent's result describe the same run", async () => {
    const answer = result("secret-prompt");
    const run = vi.fn().mockResolvedValue(answer);
    const list = [{ id: "secret-prompt", title: "credential", kind: "prompt", call: { text: "synthetic script" } }];
    const { rerender } = render(<CursorWindow scenarios={list} runScenario={run} />);
    fireEvent.change(screen.getByLabelText("Prompt to simulated Cursor"), { target: { value: "synthetic script" } });
    fireEvent.click(screen.getByRole("button", { name: "Send prompt" }));
    rerender(<CursorWindow scenarios={list} runScenario={run} result={answer} />);
    await waitFor(() => expect(screen.getByTestId("cw-refusal")).toBeInTheDocument());
    await waitFor(() => expect(screen.getAllByTestId("cw-refusal")).toHaveLength(1));
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("keeps ask choices with their own turn, displays no-event answers, and starts only one local request", async () => {
    let resolve;
    const run = vi.fn().mockReturnValueOnce(new Promise((r) => { resolve = r; })).mockResolvedValueOnce({ ...result("secret-prompt"), obs: { began: true, runId: "replacement-run" } });
    const list = [{ id: "secret-prompt", title: "credential", kind: "prompt", call: { text: "synthetic" } }, { id: "mcp-unlisted", title: "ask", kind: "mcp_call", call: {} }];
    const { rerender } = render(<CursorWindow scenarios={list} result={result("secret-prompt")} runScenario={run} />);
    await waitFor(() => expect(screen.getByTestId("cw-refusal")).toBeInTheDocument());
    rerender(<CursorWindow scenarios={list} result={result("mcp-unlisted")} runScenario={run} />);
    fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Allow" })).toBeInTheDocument());
    rerender(<CursorWindow scenarios={list} result={{ ...result("secret-prompt"), obs: { began: true, runId: "prompt-again" } }} runScenario={run} />);
    await waitFor(() => expect(screen.getByLabelText("Cursor scripted demonstration")).toHaveValue("secret-prompt"));
    fireEvent.change(screen.getByLabelText("Prompt to simulated Cursor"), { target: { value: "synthetic" } });
    fireEvent.click(screen.getByRole("button", { name: "Send prompt" }));
    fireEvent.click(screen.getByRole("button", { name: "Send prompt" }));
    expect(run).toHaveBeenCalledTimes(1);
    rerender(<CursorWindow scenarios={list} result={{ ...result("secret-prompt"), covered: false, note: "Cursor has no event for this tool result." }} runScenario={run} />);
    expect(screen.getByTestId("cw-no-event")).toHaveTextContent("no event");
    expect(screen.getByTestId("cw-ask-ack")).toHaveTextContent("Allow");
    await act(async () => { resolve(null); });
  });

  it("does not reuse a turn when a server run id is repeated for another scenario", async () => {
    const benign = { ...result("benign"), kind: "shell", obs: { began: true, runId: "reused-id" } };
    const hidden = { ...result("hidden-instructions"), kind: "tool_result", obs: { began: true, runId: "reused-id" } };
    const list = [{ id: "benign", title: "safe", kind: "shell", call: {} }, { id: "hidden-instructions", title: "hidden", kind: "tool_result", call: { result: "drawn original result" } }];
    const { rerender } = render(<CursorWindow scenarios={list} result={benign} runScenario={() => {}} />);
    await waitFor(() => expect(screen.getByTestId("cw-script-reply")).toBeInTheDocument());
    const before = document.querySelectorAll(".cw-turn").length;
    rerender(<CursorWindow scenarios={list} result={hidden} runScenario={() => {}} />);
    await waitFor(() => expect(document.querySelectorAll(".cw-turn").length).toBe(before + 1));
    expect(document.querySelector(".cw-turn:last-child")).toHaveTextContent("Observe-only");
    expect(document.querySelector(".cw-turn:first-child")).not.toHaveTextContent("Observe-only");
  });

  it("leaves errors visible with the text retained", () => {
    const { rerender } = render(<CursorWindow scenarios={[{ id: "benign", title: "safe", kind: "shell", call: { command: "npm test" } }]} runScenario={() => {}} />);
    fireEvent.change(screen.getByLabelText("Prompt to simulated Cursor"), { target: { value: "npm test" } });
    rerender(<CursorWindow scenarios={[{ id: "benign", title: "safe", kind: "shell", call: { command: "npm test" } }]} runScenario={() => {}} busy error={{ error: "no_table_row", detail: "not found" }} />);
    expect(screen.getByRole("alert")).toHaveTextContent(/no_table_row/);
    expect(screen.getByLabelText("Prompt to simulated Cursor")).toHaveValue("npm test");
  });
});

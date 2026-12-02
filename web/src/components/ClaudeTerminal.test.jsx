import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import ClaudeTerminal from "./ClaudeTerminal";
import * as api from "../api";

const scenarios = [{ id: "secret-prompt", kind: "prompt", title: "Credential in a prompt", call: { text: "Review this deployment" } }, { id: "secret-prompt-alt", kind: "prompt", title: "Another scripted prompt", call: { text: "Review another deployment" } }, { id: "hidden-instructions", kind: "tool_result", title: "Hidden instructions" }];
const configured = { source: "claude-api", configured: true, model: "claude-test", history: "browser-only", tools: false, streaming: false };

afterEach(() => vi.restoreAllMocks());

async function mount() {
  vi.spyOn(api, "getJson").mockResolvedValue(configured);
  const runScenario = vi.fn();
  render(<ClaudeTerminal scenarios={scenarios} runScenario={runScenario} />);
  await waitFor(() => expect(screen.getByTestId("claude-source")).toBeInTheDocument());
  return runScenario;
}

describe("lab-drawn Claude terminal", () => {
  it("defaults to offline script and fills the existing prompt evaluation, never API chat", async () => {
    const runScenario = await mount();
    const post = vi.spyOn(api, "postJson");
    expect(screen.getByTestId("claude-source")).toHaveValue("scripted");
    expect(screen.getByTestId("claude-terminal")).toHaveTextContent("lab-drawn terminal");
    expect(screen.getByTestId("claude-terminal")).toHaveTextContent("NOT AN INSTALLED CLIENT");
    expect(screen.queryByTestId("claude-draft")).toBeNull();
    await userEvent.click(screen.getByTestId("claude-fill"));
    expect(runScenario).toHaveBeenCalledWith("secret-prompt");
    expect(post).not.toHaveBeenCalled();
  });

  it("keeps simulated tool orchestration separate from text-only chat and scripted hooks", async () => {
    await mount();
    const post = vi.spyOn(api, "postJson").mockResolvedValue({ ok: true, body: { content: [{ type: "text", text: "Simulated tool answer." }], stopReason: "end_turn", model: "claude-test" } });
    await userEvent.selectOptions(screen.getByTestId("claude-source"), "agent");
    expect(screen.getByTestId("claude-agent")).toBeInTheDocument();
    expect(screen.queryByTestId("claude-draft")).toBeNull();
    await userEvent.click(screen.getByTestId("agent-submit"));
    expect(post).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId("agent-consent"));
    await act(async () => { screen.getByTestId("agent-submit").click(); });
    expect(await screen.findByText("Simulated tool answer.")).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith("/api/claude-agent", expect.objectContaining({ confirmExternal: true }), expect.anything());
    await userEvent.selectOptions(screen.getByTestId("claude-source"), "scripted");
    expect(screen.queryByTestId("claude-agent")).toBeNull();
    await userEvent.click(screen.getByTestId("claude-fill"));
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("shows one scripted result even when the same evaluation is rendered again", async () => {
    vi.spyOn(api, "getJson").mockResolvedValue(configured);
    const runScenario = vi.fn().mockResolvedValue(null);
    const props = { scenarios, runScenario };
    const view = render(<ClaudeTerminal {...props} />);
    await userEvent.click(screen.getByTestId("claude-fill"));
    const result = { agent: "claude-code", kind: "prompt", scenario: "secret-prompt", hookRequest: { prompt: "Review this deployment" }, channel: { event: "UserPromptSubmit" }, outcome: { native: "deny" }, evaluation: { reason: "A credential was found." } };
    view.rerender(<ClaudeTerminal {...props} result={result} />);
    await screen.findByTestId("claude-script-turn");
    view.rerender(<ClaudeTerminal {...props} result={result} />);
    expect(runScenario).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId("claude-script-turn")).toHaveLength(1);
    expect(screen.getByTestId("claude-script-turn")).toHaveTextContent("DENY");
  });

  it("requires explicit confirmation before each external submission, and does not submit an empty draft", async () => {
    await mount();
    const post = vi.spyOn(api, "postJson").mockResolvedValue({ ok: true, body: { text: "A bounded answer.", model: "claude-test", stopReason: "end_turn" } });
    await userEvent.selectOptions(screen.getByTestId("claude-source"), "api");
    await userEvent.click(screen.getByTestId("claude-send"));
    expect(post).not.toHaveBeenCalled();
    expect(screen.getByTestId("claude-send")).toBeDisabled();
    await userEvent.type(screen.getByTestId("claude-draft"), "Explain retries.");
    await userEvent.click(screen.getByTestId("claude-send"));
    expect(post).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId("claude-consent"));
    await userEvent.click(screen.getByTestId("claude-send"));
    await screen.findByTestId("claude-api-reply");
    expect(post).toHaveBeenCalledWith("/api/claude-chat", { messages: [{ role: "user", content: "Explain retries." }], confirmExternal: true }, expect.anything());
    expect(screen.getByTestId("claude-consent")).not.toBeChecked();
    expect(screen.getByTestId("claude-draft")).toHaveValue("");
    expect(screen.getByTestId("claude-api-reply")).toHaveTextContent("Claude API reply · AI-generated");
    expect(screen.getByTestId("claude-api-reply")).toHaveTextContent("no tools used");
  });

  it("retains the draft on upstream failure and requires consent again after editing", async () => {
    await mount();
    vi.spyOn(api, "postJson").mockResolvedValue({ ok: false, body: { error: "claude_upstream", message: "Claude API could not complete this request. Your draft is retained." } });
    await userEvent.selectOptions(screen.getByTestId("claude-source"), "api");
    await userEvent.type(screen.getByTestId("claude-draft"), "Keep this draft");
    await userEvent.click(screen.getByTestId("claude-consent"));
    await userEvent.click(screen.getByTestId("claude-send"));
    await screen.findByTestId("claude-error");
    expect(screen.getByTestId("claude-draft")).toHaveValue("Keep this draft");
    await userEvent.type(screen.getByTestId("claude-draft"), " edited");
    expect(screen.getByTestId("claude-consent")).not.toBeChecked();
    expect(screen.getByTestId("claude-send")).toBeDisabled();
  });

  it("invalidates a pending API reply on a source change and permits a new confirmed prompt", async () => {
    await mount();
    const pending = [];
    const post = vi.spyOn(api, "postJson").mockImplementation((_path, _body, signal) => new Promise((resolve, reject) => {
      signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })), { once: true });
      pending.push(() => resolve({ ok: true, body: { text: "A reply to the abandoned request.", model: "claude-test", stopReason: "end_turn" } }));
    }));
    await userEvent.selectOptions(screen.getByTestId("claude-source"), "api");
    await userEvent.type(screen.getByTestId("claude-draft"), "First request");
    await userEvent.click(screen.getByTestId("claude-consent"));
    await userEvent.click(screen.getByTestId("claude-send"));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    await userEvent.selectOptions(screen.getByTestId("claude-source"), "scripted");
    expect(screen.queryByTestId("claude-error")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByTestId("claude-transcript")).toHaveTextContent("Choose a prompt, then Fill script.");
    await userEvent.selectOptions(screen.getByTestId("claude-source"), "api");
    expect(screen.getByTestId("claude-consent")).not.toBeChecked();
    expect(screen.getByTestId("claude-draft")).toHaveValue("First request");
    await userEvent.clear(screen.getByTestId("claude-draft"));
    await userEvent.type(screen.getByTestId("claude-draft"), "Second request");
    await userEvent.click(screen.getByTestId("claude-consent"));
    await userEvent.click(screen.getByTestId("claude-send"));
    pending[1]();
    await screen.findByTestId("claude-api-reply");
    expect(screen.getAllByTestId("claude-api-reply")).toHaveLength(1);
    expect(post.mock.calls.at(-1)[1].messages).toEqual([{ role: "user", content: "Second request" }]);
  });

  it("releases a replaced script immediately and ignores its eventually abandoned reply", async () => {
    vi.spyOn(api, "getJson").mockResolvedValue(configured);
    const pending = [];
    const runScenario = vi.fn().mockImplementation(() => new Promise((resolve) => pending.push(resolve)));
    const props = { scenarios, runScenario, activeScenario: "secret-prompt", customOn: false };
    const view = render(<ClaudeTerminal {...props} />);
    await userEvent.click(screen.getByTestId("claude-fill"));
    expect(screen.getByTestId("claude-fill")).toBeDisabled();
    view.rerender(<ClaudeTerminal {...props} activeScenario="secret-prompt-alt" />);
    await userEvent.selectOptions(screen.getByTestId("claude-script"), "secret-prompt-alt");
    await waitFor(() => expect(screen.getByTestId("claude-fill")).toBeEnabled());
    await userEvent.click(screen.getByTestId("claude-fill"));
    expect(runScenario).toHaveBeenLastCalledWith("secret-prompt-alt");
    expect(screen.queryByTestId("claude-script-turn")).toBeNull();
    // The parent rejects the abandoned first result; clearing a real non-prompt result has its own regression below.
    await act(async () => { pending.forEach((resolve) => resolve(null)); });
  });

  it("clears a prompt transcript when an ordinary Action owns the evaluation", async () => {
    vi.spyOn(api, "getJson").mockResolvedValue(configured);
    const result = { agent: "claude-code", kind: "prompt", scenario: "secret-prompt", hookRequest: { prompt: "Review this deployment" }, channel: { event: "UserPromptSubmit" }, outcome: { native: "deny" }, evaluation: { reason: "A credential was found." } };
    const view = render(<ClaudeTerminal scenarios={scenarios} activeScenario="secret-prompt" result={result} />);
    await screen.findByTestId("claude-script-turn");
    view.rerender(<ClaudeTerminal scenarios={scenarios} activeScenario="ordinary" />);
    expect(screen.queryByTestId("claude-script-turn")).toBeNull();
  });

  it("sends only the latest three complete prior exchanges with the new user input", async () => {
    await mount();
    const post = vi.spyOn(api, "postJson").mockResolvedValue({ ok: true, body: { text: "reply", model: "claude-test", stopReason: "end_turn" } });
    await userEvent.selectOptions(screen.getByTestId("claude-source"), "api");
    for (const n of [1, 2, 3, 4, 5]) {
      await userEvent.type(screen.getByTestId("claude-draft"), `question ${n}`);
      await userEvent.click(screen.getByTestId("claude-consent"));
      await userEvent.click(screen.getByTestId("claude-send"));
      await waitFor(() => expect(post).toHaveBeenCalledTimes(n));
      expect(screen.getAllByTestId("claude-api-reply")).toHaveLength(Math.min(n, 4));
    }
    const sent = post.mock.calls.at(-1)[1].messages;
    expect(sent).toHaveLength(7); // three earlier pairs + the new prompt; the bounded transcript is already three pairs
    expect(sent.at(-1)).toEqual({ role: "user", content: "question 5" });
    expect(sent.some((m) => m.content === "question 1")).toBe(false);
    expect(sent.every((m, i) => m.role === (i % 2 ? "assistant" : "user") && Object.keys(m).length === 2)).toBe(true);
  });
});

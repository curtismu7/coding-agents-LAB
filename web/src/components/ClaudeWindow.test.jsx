import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import ClaudeWindow from "./ClaudeWindow";
import * as api from "../api";

const scenarios = [{ id: "secret-prompt", kind: "prompt", title: "Credential in a prompt", call: { text: "Review this deployment" } }, { id: "secret-prompt-alt", kind: "prompt", title: "Another scripted prompt", call: { text: "Review another deployment" } }, { id: "hidden-instructions", kind: "tool_result", title: "Hidden instructions" }];
const configured = { source: "claude-api", configured: true, model: "claude-test", history: "browser-only", tools: false, streaming: false };

afterEach(() => vi.restoreAllMocks());

async function mount() {
  vi.spyOn(api, "getJson").mockResolvedValue(configured);
  const runScenario = vi.fn();
  render(<ClaudeWindow scenarios={scenarios} runScenario={runScenario} />);
  await waitFor(() => expect(screen.getByTestId("claude-config")).toHaveTextContent("configured · claude-test"));
  return runScenario;
}
const pick = (source) => userEvent.click(screen.getByTestId(`claude-source-${source}`));
const chip = (name) => screen.getByRole("button", { name });
const SCRIPT = "Credential in a prompt";

describe("lab-drawn Claude window", () => {
  it("opens as a window that says it is drawn by this lab, with the offline script as its source", async () => {
    const runScenario = await mount();
    const post = vi.spyOn(api, "postJson");
    const window_ = screen.getByTestId("claude-window");
    expect(window_).toHaveTextContent("Claude Code (drawn by this lab)");
    expect(window_).toHaveTextContent("Drawn by this lab. Not a product screenshot.");
    expect(window_.textContent).not.toMatch(/[✳✴✶✷✸✹✺✻✽❋*]\s*Claude|terminal/i);
    expect(screen.queryByTestId("claude-terminal")).toBeNull();
    expect(screen.getByTestId("claude-source-scripted")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("claude-greeting")).toBeInTheDocument();
    expect(screen.getByTestId("claude-script-draft")).toBeInTheDocument();
    expect(screen.getByTestId("claude-script-send")).toBeDisabled();
    expect(screen.queryByRole("button", { name: /^run$/i })).toBeNull();
    expect(screen.queryByTestId("claude-draft")).toBeNull();
    expect(screen.queryByTestId("claude-files")).toBeNull();
    await userEvent.click(chip(SCRIPT)); // a free prompt chip sends at once
    expect(runScenario).toHaveBeenCalledWith("secret-prompt");
    expect(post).not.toHaveBeenCalled();
  });

  it("scripted: typed words that match a script run it; anything else is asked about and sends nothing", async () => {
    const runScenario = await mount();
    const post = vi.spyOn(api, "postJson");
    await userEvent.type(screen.getByTestId("claude-script-draft"), "please delete everything");
    await userEvent.click(screen.getByTestId("claude-script-send"));
    expect(screen.getByTestId("claude-unscripted")).toHaveTextContent("please delete everything");
    expect(screen.getByTestId("claude-unscripted")).toHaveTextContent(/nothing was evaluated or sent/i);
    expect(runScenario).not.toHaveBeenCalled();
    await userEvent.type(screen.getByTestId("claude-script-draft"), "  review THIS   deployment ");
    await userEvent.click(screen.getByTestId("claude-script-send"));
    expect(runScenario).toHaveBeenCalledWith("secret-prompt");
    expect(screen.queryByTestId("claude-unscripted")).toBeNull();
    expect(screen.getByTestId("claude-script-draft")).toHaveValue("");
    expect(post).not.toHaveBeenCalled();
  });

  it("keeps simulated tool orchestration separate from text-only chat and scripted hooks", async () => {
    await mount();
    const post = vi.spyOn(api, "postJson").mockResolvedValue({ ok: true, body: { content: [{ type: "text", text: "Simulated tool answer." }], stopReason: "end_turn", model: "claude-test" } });
    await pick("agent");
    expect(screen.getByTestId("claude-agent")).toBeInTheDocument();
    expect(screen.queryByTestId("claude-draft")).toBeNull();
    await userEvent.click(screen.getByTestId("agent-submit"));
    expect(post).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId("agent-consent"));
    await act(async () => { screen.getByTestId("agent-submit").click(); });
    expect(await screen.findByText("Simulated tool answer.")).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith("/api/claude-agent", expect.objectContaining({ confirmExternal: true }), expect.anything());
    await pick("scripted");
    expect(screen.queryByTestId("claude-agent")).toBeNull();
    await userEvent.click(chip(SCRIPT));
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("shows one scripted result even when the same evaluation is rendered again", async () => {
    vi.spyOn(api, "getJson").mockResolvedValue(configured);
    const runScenario = vi.fn().mockResolvedValue(null);
    const props = { scenarios, runScenario };
    const view = render(<ClaudeWindow {...props} />);
    await userEvent.click(chip(SCRIPT));
    const result = { agent: "claude-code", kind: "prompt", scenario: "secret-prompt", hookRequest: { prompt: "Review this deployment" }, channel: { event: "UserPromptSubmit" }, outcome: { native: "deny" }, evaluation: { reason: "A credential was found." } };
    view.rerender(<ClaudeWindow {...props} result={result} />);
    await screen.findByTestId("claude-script-turn");
    view.rerender(<ClaudeWindow {...props} result={result} />);
    expect(runScenario).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId("claude-script-turn")).toHaveLength(1);
    expect(screen.getByTestId("claude-script-turn")).toHaveTextContent("DENY");
  });

  it("requires explicit confirmation before each external submission, and does not submit an empty draft", async () => {
    await mount();
    const post = vi.spyOn(api, "postJson").mockResolvedValue({ ok: true, body: { text: "A bounded answer.", model: "claude-test", stopReason: "end_turn" } });
    await pick("api");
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

  it("the text-only source shows a reply's Markdown as formatting; the visitor's own words stay plain", async () => {
    await mount();
    vi.spyOn(api, "postJson").mockResolvedValue({ ok: true, body: { text: "Use **one** retry:\n\n- wrap `fn()`", model: "claude-test", stopReason: "end_turn" } });
    await pick("api");
    await userEvent.type(screen.getByTestId("claude-draft"), "Is **this** bold?");
    await userEvent.click(screen.getByTestId("claude-consent"));
    await userEvent.click(screen.getByTestId("claude-send"));
    const reply = await screen.findByTestId("claude-api-reply");
    expect(reply.querySelector("strong")).toHaveTextContent("one");
    expect(reply.querySelector("li code")).toHaveTextContent("fn()");
    expect(reply).not.toHaveTextContent("**");
    expect(screen.getByText("Is **this** bold?")).toBeInTheDocument();
  });

  it("retains the draft on upstream failure and requires consent again after editing", async () => {
    await mount();
    vi.spyOn(api, "postJson").mockResolvedValue({ ok: false, body: { error: "claude_upstream", message: "Claude API could not complete this request. Your draft is retained." } });
    await pick("api");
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
    await pick("api");
    await userEvent.type(screen.getByTestId("claude-draft"), "First request");
    await userEvent.click(screen.getByTestId("claude-consent"));
    await userEvent.click(screen.getByTestId("claude-send"));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    await pick("scripted");
    expect(screen.queryByTestId("claude-error")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByTestId("claude-transcript")).toHaveTextContent("Pick a prompt below");
    await pick("api");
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
    const view = render(<ClaudeWindow {...props} />);
    await userEvent.click(chip(SCRIPT));
    expect(chip(SCRIPT)).toBeDisabled();
    view.rerender(<ClaudeWindow {...props} activeScenario="secret-prompt-alt" />);
    await waitFor(() => expect(chip("Another scripted prompt")).toBeEnabled());
    await userEvent.click(chip("Another scripted prompt"));
    expect(runScenario).toHaveBeenLastCalledWith("secret-prompt-alt");
    expect(screen.queryByTestId("claude-script-turn")).toBeNull();
    // The parent rejects the abandoned first result; clearing a real non-prompt result has its own regression below.
    await act(async () => { pending.forEach((resolve) => resolve(null)); });
  });

  it("clears a prompt transcript when an ordinary Action owns the evaluation", async () => {
    vi.spyOn(api, "getJson").mockResolvedValue(configured);
    const result = { agent: "claude-code", kind: "prompt", scenario: "secret-prompt", hookRequest: { prompt: "Review this deployment" }, channel: { event: "UserPromptSubmit" }, outcome: { native: "deny" }, evaluation: { reason: "A credential was found." } };
    const view = render(<ClaudeWindow scenarios={scenarios} activeScenario="secret-prompt" result={result} />);
    await screen.findByTestId("claude-script-turn");
    view.rerender(<ClaudeWindow scenarios={scenarios} activeScenario="ordinary" />);
    expect(screen.queryByTestId("claude-script-turn")).toBeNull();
  });

  it("sends the whole conversation from its first turn every time, each reply with its tag, and no anchor", async () => {
    await mount();
    let n = 0;
    const post = vi.spyOn(api, "postJson").mockImplementation(async () => { n += 1; return { ok: true, body: { text: `reply ${n}`, model: "claude-test", stopReason: "end_turn", tag: `tag-${n}` } }; });
    await pick("api");
    for (const k of [1, 2, 3, 4, 5]) {
      await userEvent.type(screen.getByTestId("claude-draft"), `question ${k}`);
      await userEvent.click(screen.getByTestId("claude-consent"));
      await userEvent.click(screen.getByTestId("claude-send"));
      await waitFor(() => expect(post).toHaveBeenCalledTimes(k));
      expect(screen.getAllByTestId("claude-api-reply")).toHaveLength(k);
      expect(screen.getByTestId("claude-count")).toHaveTextContent(`${k} of 8`);
    }
    const body = post.mock.calls.at(-1)[1];
    expect(Object.keys(body).sort()).toEqual(["confirmExternal", "messages"]);
    expect(body.messages).toHaveLength(9);
    expect(body.messages[0]).toEqual({ role: "user", content: "question 1" });
    expect(body.messages.at(-1)).toEqual({ role: "user", content: "question 5" });
    expect(body.messages.filter((m) => m.role === "assistant").map((m) => m.tag)).toEqual(["tag-1", "tag-2", "tag-3", "tag-4"]);
    expect(body.messages.filter((m) => m.role === "user").every((m) => Object.keys(m).length === 2)).toBe(true);
  });

  it("stops after the eighth paid submission: the cap notice replaces the composer and no ninth request leaves the page", async () => {
    await mount();
    let n = 0;
    const post = vi.spyOn(api, "postJson").mockImplementation(async () => { n += 1; return { ok: true, body: { text: `reply ${n}`, model: "claude-test", stopReason: "end_turn", tag: `tag-${n}` } }; });
    await pick("api");
    for (const k of [1, 2, 3, 4, 5, 6, 7, 8]) {
      await userEvent.type(screen.getByTestId("claude-draft"), `question ${k}`);
      await userEvent.click(screen.getByTestId("claude-consent"));
      await userEvent.click(screen.getByTestId("claude-send"));
      await waitFor(() => expect(post).toHaveBeenCalledTimes(k));
    }
    expect(await screen.findByTestId("claude-cap")).toHaveTextContent("8 of 8");
    expect(screen.queryByTestId("claude-send")).toBeNull();
    expect(screen.queryByTestId("claude-draft")).toBeNull();
    expect(post.mock.calls.at(-1)[1].messages).toHaveLength(15);
    await userEvent.click(screen.getByRole("button", { name: "Reset task" }));
    expect(screen.queryByTestId("claude-cap")).toBeNull();
    expect(screen.queryByText("reply 8")).toBeNull();
    expect(screen.getByTestId("claude-count")).toHaveTextContent("0 of 8");
    expect(post).toHaveBeenCalledTimes(8);
  }, 60000);

  it("a failure that may have been paid for uses a submission; one the lab turned away does not", async () => {
    await mount();
    const post = vi.spyOn(api, "postJson").mockResolvedValueOnce({ ok: false, status: 502, body: { error: "claude_upstream", message: "Claude API could not answer." } })
      .mockResolvedValueOnce({ ok: false, status: 429, body: { error: "claude_busy", message: "Another request is in flight." } });
    await pick("api");
    for (const used of ["1 of 8", "1 of 8"]) {
      await userEvent.type(screen.getByTestId("claude-draft"), "x");
      await userEvent.click(screen.getByTestId("claude-consent")); await userEvent.click(screen.getByTestId("claude-send"));
      await screen.findByTestId("claude-error");
      expect(screen.getByTestId("claude-count")).toHaveTextContent(used);
      await userEvent.clear(screen.getByTestId("claude-draft"));
    }
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("when the server does not recognise the conversation (it restarted, or it was changed) it says so and offers a new task", async () => {
    await mount();
    vi.spyOn(api, "postJson").mockResolvedValueOnce({ ok: true, body: { text: "A reply.", model: "claude-test", stopReason: "end_turn", tag: "t" } })
      .mockResolvedValueOnce({ ok: false, status: 400, body: { error: "chat_history_unrecognised", message: "This task was not started by this server, or its history was changed, or the lab server restarted since. Nothing was sent: start a new task." } });
    await pick("api");
    await userEvent.type(screen.getByTestId("claude-draft"), "One");
    await userEvent.click(screen.getByTestId("claude-consent")); await userEvent.click(screen.getByTestId("claude-send"));
    await screen.findByTestId("claude-api-reply");
    await userEvent.type(screen.getByTestId("claude-draft"), "Two");
    await userEvent.click(screen.getByTestId("claude-consent")); await userEvent.click(screen.getByTestId("claude-send"));
    expect(await screen.findByTestId("claude-error")).toHaveTextContent(/restarted/);
    expect(screen.getByTestId("claude-draft")).toHaveValue("Two");
    await userEvent.click(screen.getByRole("button", { name: "Start a new task" }));
    expect(screen.queryByTestId("claude-error")).toBeNull();
    expect(screen.queryByText("A reply.")).toBeNull();
    expect(screen.getByTestId("claude-draft")).toHaveValue("");
  });

  it("offers a new task on a bad_messages refusal too (a conversation the server will not take)", async () => {
    await mount();
    vi.spyOn(api, "postJson").mockResolvedValueOnce({ ok: false, status: 400, body: { error: "bad_messages", message: "Use 1-15 alternating user/assistant text turns. If this conversation is already that long, start a new task." } });
    await pick("api");
    await userEvent.type(screen.getByTestId("claude-draft"), "One");
    await userEvent.click(screen.getByTestId("claude-consent")); await userEvent.click(screen.getByTestId("claude-send"));
    expect(await screen.findByTestId("claude-error")).toHaveTextContent(/start a new task/);
    expect(screen.getByRole("button", { name: "Start a new task" })).toBeInTheDocument();
  });

  it("offers a new task on the body-limit refusal too_large", async () => {
    await mount();
    vi.spyOn(api, "postJson").mockResolvedValueOnce({ ok: false, status: 413, body: { error: "too_large", message: "This task is too large to send. Start a new task." } });
    await pick("api");
    await userEvent.type(screen.getByTestId("claude-draft"), "One");
    await userEvent.click(screen.getByTestId("claude-consent")); await userEvent.click(screen.getByTestId("claude-send"));
    await screen.findByTestId("claude-error");
    expect(screen.getByRole("button", { name: "Start a new task" })).toBeInTheDocument();
  });

  it("counts a send dropped by a source switch as possibly paid", async () => {
    await mount();
    let release; vi.spyOn(api, "postJson").mockImplementationOnce(() => new Promise((r) => { release = r; }));
    await pick("api");
    await userEvent.type(screen.getByTestId("claude-draft"), "One");
    await userEvent.click(screen.getByTestId("claude-consent")); await userEvent.click(screen.getByTestId("claude-send"));
    await pick("scripted"); await pick("api");
    release({ ok: true, body: { text: "late", model: "claude-test", stopReason: "end_turn", tag: "t" } });
    expect(await screen.findByText(/1 of 8 paid submissions used/)).toBeInTheDocument();
  });

  it("never sends from a prompt chip on a paid source: it only fills the box and clears consent", async () => {
    await mount();
    const post = vi.spyOn(api, "postJson");
    for (const [source, box, consent, send] of [["api", "claude-draft", "claude-consent", "claude-send"], ["agent", "agent-draft", "agent-consent", "agent-submit"]]) {
      await pick(source);
      await userEvent.click(screen.getByTestId(consent));
      const chips = screen.getByRole("group", { name: "Prompts to pick" }).querySelectorAll("button");
      expect(chips.length).toBeGreaterThan(1);
      await userEvent.click(chips[chips.length - 1]);
      expect(screen.getByTestId(box).value.length).toBeGreaterThan(10);
      expect(screen.getByTestId(consent)).not.toBeChecked();
      expect(screen.getByTestId(send)).toBeDisabled();
    }
    expect(post).not.toHaveBeenCalled();
  });

  it("without an owner key, paid sources say so and cannot send; the script still works", async () => {
    vi.spyOn(api, "getJson").mockResolvedValue({ configured: false });
    const post = vi.spyOn(api, "postJson");
    const runScenario = vi.fn();
    render(<ClaudeWindow scenarios={scenarios} runScenario={runScenario} />);
    await waitFor(() => expect(screen.getByTestId("claude-config")).toHaveTextContent("Owner API key not configured"));
    for (const [source, consent, send] of [["api", "claude-consent", "claude-send"], ["agent", "agent-consent", "agent-submit"]]) {
      await pick(source);
      expect(screen.getByTestId("claude-unconfigured")).toHaveTextContent(/nothing can be sent/i);
      expect(screen.getByTestId(consent)).toBeDisabled();
      expect(screen.getByTestId(send)).toBeDisabled();
    }
    await pick("scripted");
    await userEvent.click(chip(SCRIPT));
    expect(runScenario).toHaveBeenCalledWith("secret-prompt");
    expect(post).not.toHaveBeenCalled();
  });

  it("sends one text request on a double click", async () => {
    await mount();
    const post = vi.spyOn(api, "postJson").mockReturnValue(new Promise(() => {}));
    await pick("api");
    await userEvent.type(screen.getByTestId("claude-draft"), "Once only");
    await userEvent.click(screen.getByTestId("claude-consent"));
    await act(async () => { const button = screen.getByTestId("claude-send"); button.click(); button.click(); });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("New task clears the text conversation, its draft and consent, and drops the pending reply", async () => {
    await mount();
    let resolve; let signal;
    vi.spyOn(api, "postJson").mockImplementation((_p, _b, s) => { signal = s; return new Promise((r) => { resolve = r; }); });
    await pick("api");
    await userEvent.type(screen.getByTestId("claude-draft"), "Forget me");
    await userEvent.click(screen.getByTestId("claude-consent"));
    await userEvent.click(screen.getByTestId("claude-send"));
    await userEvent.click(screen.getByTestId("claude-new-task"));
    expect(signal.aborted).toBe(true);
    await act(async () => { resolve({ ok: true, body: { text: "A late reply.", model: "claude-test", stopReason: "end_turn" } }); });
    expect(screen.queryByText("A late reply.")).toBeNull();
    expect(screen.queryByText("Forget me")).toBeNull();
    expect(screen.getByTestId("claude-draft")).toHaveValue("");
    expect(screen.getByTestId("claude-consent")).not.toBeChecked();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("New task during a scripted run: the late answer never appears; the next pick does", async () => {
    vi.spyOn(api, "getJson").mockResolvedValue(configured);
    const result = { agent: "claude-code", kind: "prompt", scenario: "secret-prompt", hookRequest: { prompt: "Review this deployment" }, channel: { event: "UserPromptSubmit" }, outcome: { native: "deny" }, evaluation: { reason: "A credential was found." } };
    const runScenario = vi.fn().mockReturnValue(new Promise(() => {}));
    const props = { scenarios, runScenario, activeScenario: "secret-prompt" };
    const view = render(<ClaudeWindow {...props} />);
    await userEvent.click(chip(SCRIPT));
    view.rerender(<ClaudeWindow {...props} running />);
    await userEvent.click(screen.getByTestId("claude-new-task"));
    view.rerender(<ClaudeWindow {...props} result={result} />);
    expect(screen.queryByTestId("claude-script-turn")).toBeNull();
    await userEvent.click(chip(SCRIPT));
    view.rerender(<ClaudeWindow {...props} result={{ ...result }} />);
    expect(await screen.findByTestId("claude-script-turn")).toHaveTextContent("DENY");
    await userEvent.click(screen.getByTestId("claude-new-task"));
    expect(screen.queryByTestId("claude-script-turn")).toBeNull();
  });

  it("switching source or New task discards the tool task, and its pending reply never appears", async () => {
    await mount();
    let resolve; let signal;
    vi.spyOn(api, "postJson").mockImplementation((_p, _b, s) => { signal = s; return new Promise((r) => { resolve = r; }); });
    for (const leave of [async () => { await pick("scripted"); await pick("agent"); }, () => userEvent.click(screen.getByTestId("claude-new-task"))]) {
      await pick("agent");
      await userEvent.click(screen.getByTestId("agent-consent"));
      await userEvent.click(screen.getByTestId("agent-submit"));
      await leave();
      expect(signal.aborted).toBe(true);
      await act(async () => { resolve({ ok: true, body: { content: [{ type: "text", text: "A late tool reply." }], model: "claude-test" } }); });
      expect(screen.queryByText("A late tool reply.")).toBeNull();
      expect(screen.getByTestId("agent-consent")).not.toBeChecked();
      expect(screen.getByTestId("claude-files")).toBeInTheDocument();
    }
  });

  it("pressing the source already selected keeps the task", async () => {
    await mount();
    vi.spyOn(api, "postJson").mockResolvedValue({ ok: true, body: { content: [{ type: "text", text: "Kept reply." }], model: "claude-test" } });
    await pick("agent");
    await userEvent.click(screen.getByTestId("agent-consent"));
    await userEvent.click(screen.getByTestId("agent-submit"));
    await screen.findByText("Kept reply.");
    await pick("agent");
    expect(screen.getByText("Kept reply.")).toBeInTheDocument();
  });
});

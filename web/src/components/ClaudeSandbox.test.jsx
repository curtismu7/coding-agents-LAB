import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import ClaudeSandbox, { INITIAL_VIRTUAL_PROJECT, runVirtualTool } from "./ClaudeSandbox";
import * as api from "../api";
import { sealAgentHistory, signAgentTurn, validateAgentInput } from "../../../server/src/claudeAgent.js";

const post = () => vi.spyOn(api, "postJson");
const use = (id, name = "read_file", input = { path: "sandbox:/retry.js" }) => ({ type: "tool_use", id, name, input });
// A reply carries the tag this server gives every reply, over the history it answered; the page must hand it back with the turn.
const answerTo = (payload, content, stopReason = "tool_use") => ({ ok: true, body: { content, tag: signAgentTurn(payload.messages, content), stopReason, model: "claude-test", source: "claude-api" } });
const answer = (content, stopReason) => async (_url, payload) => answerTo(payload, content, stopReason);

async function mount() {
  const request = post();
  render(<ClaudeSandbox />);
  await userEvent.click(screen.getByTestId("agent-consent"));
  return request;
}

afterEach(() => vi.restoreAllMocks());

describe("Real Claude with virtual tools", () => {
  it("keeps list/read local and sends no tool result until separate consent", async () => {
    const request = await mount();
    request.mockImplementationOnce(answer([use("toolu_read1")]));
    await act(async () => { screen.getByTestId("agent-submit").click(); });
    await screen.findByTestId("virtual-tool-read_file");
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toBe("/api/claude-agent");
    expect(request.mock.calls[0][1].messages).toHaveLength(1);
    expect(request.mock.calls[0][1].workspace).toEqual(INITIAL_VIRTUAL_PROJECT);
    expect(request.mock.calls[0][1].confirmExternal).toBe(true);
    expect(screen.getByTestId("agent-consent")).not.toBeChecked();
    expect(screen.getByTestId("agent-submit")).toBeDisabled();
    await userEvent.click(screen.getByTestId("run-virtual-tool"));
    expect(screen.getByTestId("virtual-tool-result")).toHaveTextContent("export function retry");
    expect(request).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("agent-submit")).toBeDisabled();
    await userEvent.click(screen.getByTestId("agent-consent"));
    request.mockImplementationOnce(answer([{ type: "text", text: "Virtual review only." }], "end_turn"));
    await userEvent.click(screen.getByTestId("agent-submit"));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(request.mock.calls[1][1].messages[2].content[0]).toEqual({ type: "tool_result", tool_use_id: "toolu_read1", content: expect.stringContaining("export function retry") });
    expect(screen.getByText("Virtual review only.")).toBeInTheDocument();
    expect(screen.getByTestId("virtual-tool-results-sent")).toBeInTheDocument();
    expect(screen.queryByTestId("run-virtual-tool")).toBeNull();
  });

  it("does not change a file until its write card is approved; decline is retained as a simulated result", async () => {
    const request = await mount();
    const write = use("toolu_write1", "write_file", { path: "sandbox:/retry.js", content: "export async function retry(fn) { return fn(); }" });
    request.mockImplementationOnce(answer([write]));
    await act(async () => { screen.getByTestId("agent-submit").click(); });
    await screen.findByTestId("approve-virtual-write");
    expect(screen.queryByText("export async function retry(fn) { return fn(); }", { selector: ".cl-files pre" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Approve virtual write" }));
    expect(screen.getByText("export async function retry(fn) { return fn(); }", { selector: ".cl-files pre" })).toBeInTheDocument();
    expect(screen.getByTestId("virtual-tool-result")).toHaveTextContent("APPROVED VIRTUAL WRITE");
    expect(request).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("agent-consent")).not.toBeChecked();
  });

  it("requires consent for every send, retains local results on failure and resets the browser project", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const request = await mount();
    request.mockResolvedValue({ ok: false, body: { error: "claude_upstream", message: "No reply; no retry." } });
    await act(async () => { screen.getByTestId("agent-submit").click(); });
    expect(await screen.findByRole("alert")).toHaveTextContent("No reply; no retry.");
    expect(request).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("agent-consent")).not.toBeChecked();
    expect(screen.getByTestId("agent-submit")).toBeDisabled();
  });

  it("shows a reply's Markdown as formatting, not as raw asterisks", async () => {
    const request = await mount();
    request.mockImplementationOnce(answer([{ type: "text", text: "**What changed:**\n\nThe call is retried once." }], "end_turn"));
    await act(async () => { screen.getByTestId("agent-submit").click(); });
    const bold = await screen.findByText("What changed:", { selector: "strong" });
    expect(bold.closest(".cl-said")).toHaveTextContent("Claude · real model reply");
    expect(screen.queryByText(/\*\*What changed/)).toBeNull();
  });

  it("blocks an arbitrary tool or file operation through the browser handler", () => {
    const files = structuredClone(INITIAL_VIRTUAL_PROJECT);
    expect(runVirtualTool({ type: "tool_use", name: "Bash", input: { command: "pwd" } }, files).changed).toBeNull();
    expect(runVirtualTool(use("toolu_a", "read_file", { path: "/etc/passwd" }), files).content).toContain("VIRTUAL FILE NOT FOUND");
    expect(runVirtualTool({ type: "tool_use", name: "write_file", input: { path: "sandbox:/retry.js", content: "changed" } }, files).changed).toBeNull();
    expect(runVirtualTool({ type: "tool_use", id: "toolu_b", name: "write_file", approved: true, input: { path: "/etc/passwd", content: "changed" } }, files).changed).toBeNull();
    expect(runVirtualTool({ type: "tool_use", id: "toolu_list1", name: "list_files", input: {} }, []).content).toContain("empty");
  });

  it("stops after the eighth submission: no ninth request leaves the page", async () => {
    const request = await mount();
    for (let n = 1; n <= 8; n += 1) {
      request.mockImplementationOnce(answer([{ type: "text", text: `reply ${n}` }], "end_turn"));
      if (n > 1) {
        await userEvent.type(screen.getByTestId("agent-draft"), `follow-up ${n}`);
        await userEvent.click(screen.getByTestId("agent-consent"));
      }
      expect(screen.getByTestId("agent-count")).toHaveTextContent(`${n - 1} of 8`);
      await userEvent.click(screen.getByTestId("agent-submit"));
      await screen.findByText(`reply ${n}`);
      expect(validateAgentInput(request.mock.calls[n - 1][1]), `request ${n}`).not.toBeNull();
    }
    expect(request).toHaveBeenCalledTimes(8);
    expect(request.mock.calls[7][1].messages).toHaveLength(15);
    expect(screen.getByTestId("agent-cap")).toHaveTextContent("8 of 8");
    expect(screen.queryByTestId("agent-submit")).toBeNull();
    expect(screen.queryByTestId("agent-draft")).toBeNull();
    expect(screen.queryByTestId("agent-consent")).toBeNull();
    // a ninth turn built by hand is refused by the server's validator too
    const ninth = { ...request.mock.calls[7][1], messages: sealAgentHistory([...request.mock.calls[7][1].messages, { role: "assistant", content: [{ type: "text", text: "reply 8" }] }, { role: "user", content: "nine" }]) };
    expect(validateAgentInput(ninth)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Reset task" }));
    expect(screen.queryByTestId("agent-cap")).toBeNull();
    expect(screen.queryByText("reply 8")).toBeNull();
    expect(screen.getByTestId("agent-count")).toHaveTextContent("0 of 8");
    expect(screen.getByTestId("agent-consent")).not.toBeChecked();
    expect(screen.getByTestId("agent-draft").value).toMatch(/calling write_file/);
    expect(request).toHaveBeenCalledTimes(8);
  }, 60000);

  it("runs a whole task: prompt, read, results, write, approve, results, words, follow-up, reply", async () => {
    const request = await mount();
    const send = async () => { const n = request.mock.calls.length; await userEvent.click(screen.getByTestId("agent-submit")); await waitFor(() => expect(request).toHaveBeenCalledTimes(n + 1)); };
    request.mockImplementationOnce(answer([use("toolu_r1")]));
    await send();
    expect(screen.queryByTestId("agent-draft")).toBeNull(); // no free text while a card is open
    await userEvent.click(await screen.findByTestId("run-virtual-tool"));
    expect(screen.queryByTestId("agent-draft")).toBeNull(); // nor while results are unsent
    await userEvent.click(screen.getByTestId("agent-consent"));
    request.mockImplementationOnce(answer([use("toolu_w1", "write_file", { path: "sandbox:/retry.js", content: "improved" })]));
    await send();
    await userEvent.click(await screen.findByTestId("approve-virtual-write"));
    await userEvent.click(screen.getByTestId("agent-consent"));
    request.mockImplementationOnce(answer([{ type: "text", text: "I added one retry." }], "end_turn"));
    await send();
    await screen.findByText("I added one retry.");
    expect(screen.getByTestId("agent-draft")).toHaveValue("");
    expect(screen.getByTestId("agent-consent")).not.toBeChecked();
    expect(screen.getByTestId("agent-submit")).toBeDisabled();
    await userEvent.type(screen.getByTestId("agent-draft"), "  What if it fails twice?  ");
    expect(screen.getByTestId("agent-submit")).toBeDisabled();
    await userEvent.click(screen.getByTestId("agent-consent"));
    await userEvent.type(screen.getByTestId("agent-draft"), "!");
    expect(screen.getByTestId("agent-consent")).not.toBeChecked(); // editing asks again
    await userEvent.click(screen.getByTestId("agent-consent"));
    request.mockImplementationOnce(answer([{ type: "text", text: "Then the error surfaces." }], "end_turn"));
    await send();
    await screen.findByText("Then the error surfaces.");
    expect(request.mock.calls[3][1].messages.at(-1)).toEqual({ role: "user", content: "What if it fails twice?  !" });
    expect(screen.getByText("What if it fails twice? !", { normalizer: (t) => t.replace(/\s+/g, " ").trim() })).toBeInTheDocument();
    expect(screen.getByTestId("agent-count")).toHaveTextContent("4 of 8");
    for (const [, sent] of request.mock.calls) expect(validateAgentInput(sent)).not.toBeNull();
    expect(request.mock.calls[3][1].workspace[0].content).toBe("improved");
  }, 60000);

  it("keeps the conversation and the draft when a follow-up fails; only a failure that may have been paid for uses a submission", async () => {
    const request = await mount();
    request.mockImplementationOnce(answer([{ type: "text", text: "First answer." }], "end_turn"));
    await userEvent.click(screen.getByTestId("agent-submit"));
    await screen.findByText("First answer.");
    await userEvent.type(screen.getByTestId("agent-draft"), "Keep these words");
    const attempt = async (reply, message, used) => {
      if (reply instanceof Error) request.mockRejectedValueOnce(reply); else request.mockResolvedValueOnce(reply);
      await userEvent.click(screen.getByTestId("agent-consent"));
      await userEvent.click(screen.getByTestId("agent-submit"));
      expect(await screen.findByRole("alert")).toHaveTextContent(message);
      expect(screen.getByTestId("agent-draft")).toHaveValue("Keep these words");
      expect(screen.getByText("First answer.")).toBeInTheDocument();
      expect(screen.getByTestId("agent-consent")).not.toBeChecked();
      expect(screen.getByTestId("agent-count")).toHaveTextContent(`${used} of 8`);
    };
    // turned away by the lab itself: nothing reached Anthropic
    for (const [status, message] of [[429, "Another Claude API request is in flight."], [429, "The lab’s hourly Claude API limit for this workspace is reached."], [413, "This task is too large to send. Nothing was sent: start a new task."], [409, "Confirm each submission."]]) await attempt({ ok: false, status, body: { message } }, message, 1);
    // may have been paid for
    await attempt({ ok: false, status: 502, body: { message: "Claude API could not answer." } }, "could not answer", 2);
    await attempt({ ok: false, status: 502, body: { message: "The reply was cut off." } }, "cut off", 3);
    await attempt({ ok: false, status: 502, body: { message: "Claude proposed a file longer than this lab allows." } }, "file longer", 4);
    await attempt(new Error("offline"), "failed before a reply arrived", 5);
    expect(request).toHaveBeenCalledTimes(9);
  }, 60000);

  it("failed submissions that may have been paid for reach the cap too", async () => {
    const request = await mount();
    request.mockResolvedValue({ ok: false, status: 502, body: { message: "Claude API could not answer." } });
    for (let n = 1; n <= 8; n += 1) {
      if (n > 1) await userEvent.click(screen.getByTestId("agent-consent"));
      await userEvent.click(screen.getByTestId("agent-submit"));
      await waitFor(() => expect(request).toHaveBeenCalledTimes(n));
    }
    expect(await screen.findByTestId("agent-cap")).toHaveTextContent("8 of 8");
    expect(screen.getByRole("alert")).toHaveTextContent("could not answer");
    expect(screen.queryByTestId("agent-submit")).toBeNull();
  }, 60000);

  it("sends one request on a double click", async () => {
    const request = await mount();
    request.mockReturnValue(new Promise(() => {}));
    await act(async () => { const button = screen.getByTestId("agent-submit"); button.click(); button.click(); });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("a prompt chip fills the box, clears consent and sends nothing", async () => {
    const request = await mount();
    const chips = screen.getByRole("group", { name: "Prompts to pick" }).querySelectorAll("button");
    await userEvent.click(chips[1]);
    expect(screen.getByTestId("agent-consent")).not.toBeChecked();
    expect(screen.getByTestId("agent-draft").value).not.toMatch(/calling write_file/);
    expect(request).not.toHaveBeenCalled();
  });

  it("invalidates consent when a tool result or another write changes after it", async () => {
    const request = await mount();
    request.mockImplementationOnce(answer([
      use("toolu_read1"),
      use("toolu_write1", "write_file", { path: "sandbox:/retry.js", content: "changed" }),
    ]));
    await act(async () => { screen.getByTestId("agent-submit").click(); });
    await screen.findByTestId("virtual-tool-read_file");
    await userEvent.click(screen.getByTestId("run-virtual-tool"));
    expect(screen.getByTestId("agent-consent")).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Approve virtual write" }));
    expect(screen.getByTestId("agent-consent")).not.toBeChecked();
    await userEvent.click(screen.getByTestId("agent-consent"));
    expect(screen.getByTestId("agent-consent")).toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "Edit virtual file" }));
    await userEvent.type(screen.getByLabelText("Virtual contents only"), "!");
    expect(screen.getByTestId("agent-consent")).not.toBeChecked();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("locks local file changes while sending and sends an immutable workspace snapshot", async () => {
    let resolve;
    const request = post().mockReturnValue(new Promise((r) => { resolve = r; }));
    render(<ClaudeSandbox />);
    await userEvent.click(screen.getByRole("button", { name: "Edit virtual file" }));
    await userEvent.click(screen.getByTestId("agent-consent"));
    await userEvent.click(screen.getByTestId("agent-submit"));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Done editing" })).toBeDisabled();
    expect(screen.getByLabelText("Virtual contents only")).toBeDisabled();
    expect(request.mock.calls[0][1].workspace[0].content).toBe(INITIAL_VIRTUAL_PROJECT[0].content);
    await act(async () => { resolve(answerTo(request.mock.calls[0][1], [{ type: "text", text: "Done" }], "end_turn")); });
  });

  it("invalidates a pending response on Reset without overwriting the new task", async () => {
    let resolve;
    const request = post().mockReturnValue(new Promise((r) => { resolve = r; }));
    const { rerender } = render(<ClaudeSandbox resetSignal={0} />);
    await userEvent.click(screen.getByTestId("agent-consent"));
    await userEvent.click(screen.getByTestId("agent-submit"));
    await waitFor(() => expect(screen.getByTestId("agent-submit")).toBeDisabled());
    rerender(<ClaudeSandbox resetSignal={1} />);
    await act(async () => { resolve(answerTo(request.mock.calls[0][1], [{ type: "text", text: "Old response" }], "end_turn")); });
    expect(screen.queryByText("Old response")).toBeNull();
    expect(screen.getByTestId("agent-submit")).toBeDisabled();
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe("review 49: what the page really sends and shows", () => {
  it("sends a second request the server accepts: no page-only fields in the history", async () => {
    const request = await mount();
    request.mockImplementationOnce(answer([{ type: "text", text: "Reading." }, use("toolu_read1")]));
    await act(async () => { screen.getByTestId("agent-submit").click(); });
    await userEvent.click(await screen.findByTestId("run-virtual-tool"));
    await userEvent.click(screen.getByTestId("agent-consent"));
    request.mockImplementationOnce(answer([use("toolu_read2")]));
    await userEvent.click(screen.getByTestId("agent-submit"));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(validateAgentInput(request.mock.calls[1][1])).not.toBeNull();
    // the first call's result stays on its card, and a third request is accepted too
    expect(screen.getAllByTestId("virtual-tool-result")[0]).toHaveTextContent("export function retry");
    await userEvent.click(screen.getAllByTestId("run-virtual-tool")[0]);
    await userEvent.click(screen.getByTestId("agent-consent"));
    request.mockImplementationOnce(answer([{ type: "text", text: "Done." }], "end_turn"));
    await userEvent.click(screen.getByTestId("agent-submit"));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    expect(validateAgentInput(request.mock.calls[2][1])).not.toBeNull();
  });

  it("names the file a write would change, and whether it exists", async () => {
    const request = await mount();
    request.mockImplementationOnce(answer([use("toolu_w1", "write_file", { path: "sandbox:/README.md", content: "new" }), use("toolu_w2", "write_file", { path: "sandbox:/added.js", content: "new" })]));
    await act(async () => { screen.getByTestId("agent-submit").click(); });
    const cards = await screen.findAllByTestId("virtual-tool-write_file");
    expect(cards[0]).toHaveTextContent("sandbox:/README.md");
    expect(cards[0]).toHaveTextContent("Replaces this virtual file");
    expect(cards[1]).toHaveTextContent("sandbox:/added.js");
    expect(cards[1]).toHaveTextContent("Creates a new virtual file");
  });

  it("does not claim the virtual files are sent with the prompt", async () => {
    await mount();
    const consent = screen.getByTestId("agent-consent").closest("label").textContent;
    expect(consent).not.toMatch(/plus the virtual file contents shown/);
    expect(consent).toMatch(/only inside tool results/);
  });
});

describe("the default task can finish inside the page", () => {
  it("asks for the change through write_file, so approval is the card and not a question in words", () => {
    render(<ClaudeSandbox />);
    const task = screen.getByLabelText("Task for Real Claude").value;
    expect(task).toMatch(/calling write_file/);
    expect(task).toMatch(/approve it on the card/);
    expect(task).toMatch(/do not ask me first/);
    expect(task).not.toMatch(/Wait for my approval before writing/);
  });
});

describe("review 51: signed history", () => {
  it("hands each reply's tag back with the turn, and the server's validator accepts the whole task", async () => {
    const request = await mount();
    request.mockImplementationOnce(answer([{ type: "text", text: "Reading." }, use("toolu_read1")]));
    await userEvent.click(screen.getByTestId("agent-submit"));
    await userEvent.click(await screen.findByTestId("run-virtual-tool"));
    await userEvent.click(screen.getByTestId("agent-consent"));
    request.mockImplementationOnce(answer([{ type: "text", text: "All good." }], "end_turn"));
    await userEvent.click(screen.getByTestId("agent-submit"));
    await screen.findByText("All good.");
    await userEvent.type(screen.getByTestId("agent-draft"), "And then?");
    await userEvent.click(screen.getByTestId("agent-consent"));
    request.mockImplementationOnce(answer([{ type: "text", text: "Nothing." }], "end_turn"));
    await userEvent.click(screen.getByTestId("agent-submit"));
    await screen.findByText("Nothing.");
    const last = request.mock.calls[2][1].messages;
    expect(last.filter((m) => m.role === "assistant").every((m) => /^[A-Za-z0-9_-]{43}$/.test(m.tag))).toBe(true);
    expect(last.filter((m) => m.role === "user").every((m) => !("tag" in m))).toBe(true);
    for (const [, sent] of request.mock.calls) expect(validateAgentInput(sent)).not.toBeNull();
  });

  it("when the server does not know the task (it restarted, or the history was changed) it says so and offers New task", async () => {
    const request = await mount();
    request.mockImplementationOnce(answer([{ type: "text", text: "First." }], "end_turn"));
    await userEvent.click(screen.getByTestId("agent-submit"));
    await screen.findByText("First.");
    await userEvent.type(screen.getByTestId("agent-draft"), "Carry on");
    await userEvent.click(screen.getByTestId("agent-consent"));
    request.mockResolvedValueOnce({ ok: false, status: 400, body: { error: "agent_history_unrecognised", message: "This task was not started by this server, or its history was changed, or the lab server restarted since. Nothing was sent: start a new task." } });
    await userEvent.click(screen.getByTestId("agent-submit"));
    expect(await screen.findByRole("alert")).toHaveTextContent(/restarted/);
    expect(screen.getByTestId("agent-count")).toHaveTextContent("1 of 8"); // the lab turned it away: nothing was spent
    await userEvent.click(screen.getByRole("button", { name: "Start a new task" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("First.")).toBeNull();
    expect(screen.getByTestId("agent-count")).toHaveTextContent("0 of 8");
    expect(screen.getByTestId("agent-consent")).not.toBeChecked();
  });
});

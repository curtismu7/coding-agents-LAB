import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import ClaudeSandbox, { INITIAL_VIRTUAL_PROJECT, runVirtualTool } from "./ClaudeSandbox";
import * as api from "../api";
import { validateAgentInput } from "../../../server/src/claudeAgent.js";

const post = () => vi.spyOn(api, "postJson");
const use = (id, name = "read_file", input = { path: "sandbox:/retry.js" }) => ({ type: "tool_use", id, name, input });
const answer = (content, stopReason = "tool_use") => ({ ok: true, body: { content, stopReason, model: "claude-test", source: "claude-api" } });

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
    request.mockResolvedValueOnce(answer([use("toolu_read1")]));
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
    request.mockResolvedValueOnce(answer([{ type: "text", text: "Virtual review only." }], "end_turn"));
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
    request.mockResolvedValueOnce(answer([write]));
    await act(async () => { screen.getByTestId("agent-submit").click(); });
    await screen.findByTestId("approve-virtual-write");
    expect(screen.queryByText("export async function retry(fn) { return fn(); }", { selector: ".ct-workspace pre" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Approve virtual write" }));
    expect(screen.getByText("export async function retry(fn) { return fn(); }", { selector: ".ct-workspace pre" })).toBeInTheDocument();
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

  it("blocks an arbitrary tool or file operation through the browser handler", () => {
    const files = structuredClone(INITIAL_VIRTUAL_PROJECT);
    expect(runVirtualTool({ type: "tool_use", name: "Bash", input: { command: "pwd" } }, files).changed).toBeNull();
    expect(runVirtualTool(use("toolu_a", "read_file", { path: "/etc/passwd" }), files).content).toContain("VIRTUAL FILE NOT FOUND");
    expect(runVirtualTool({ type: "tool_use", name: "write_file", input: { path: "sandbox:/retry.js", content: "changed" } }, files).changed).toBeNull();
    expect(runVirtualTool({ type: "tool_use", id: "toolu_b", name: "write_file", approved: true, input: { path: "/etc/passwd", content: "changed" } }, files).changed).toBeNull();
    expect(runVirtualTool({ type: "tool_use", id: "toolu_list1", name: "list_files", input: {} }, []).content).toContain("empty");
  });

  it("caps a task at three calls rather than silently submitting a fourth", async () => {
    const request = await mount();
    request.mockResolvedValueOnce(answer([use("toolu_read1")]));
    await act(async () => { screen.getByTestId("agent-submit").click(); });
    await userEvent.click(await screen.findByTestId("run-virtual-tool"));
    await userEvent.click(screen.getByTestId("agent-consent"));
    request.mockResolvedValueOnce(answer([use("toolu_read2")]));
    await act(async () => { screen.getByTestId("agent-submit").click(); });
    await userEvent.click(await screen.findByTestId("run-virtual-tool"));
    await userEvent.click(screen.getByTestId("agent-consent"));
    request.mockResolvedValueOnce(answer([use("toolu_read3")]));
    await act(async () => { screen.getByTestId("agent-submit").click(); });
    expect(await screen.findByTestId("agent-cap")).toHaveTextContent("Three model submissions used");
    expect(request).toHaveBeenCalledTimes(3);
    expect(screen.queryByTestId("agent-submit")).toBeNull();
    const reset = render(<ClaudeSandbox resetSignal={1} />);
    expect(reset.getByTestId("agent-submit")).toBeInTheDocument();
    expect(reset.getByTestId("agent-consent")).not.toBeChecked();
  });

  it("invalidates consent when a tool result or another write changes after it", async () => {
    const request = await mount();
    request.mockResolvedValueOnce(answer([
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
    await act(async () => { resolve(answer([{ type: "text", text: "Done" }], "end_turn")); });
  });

  it("invalidates a pending response on Reset without overwriting the new task", async () => {
    let resolve;
    const request = post().mockReturnValue(new Promise((r) => { resolve = r; }));
    const { rerender } = render(<ClaudeSandbox resetSignal={0} />);
    await userEvent.click(screen.getByTestId("agent-consent"));
    await userEvent.click(screen.getByTestId("agent-submit"));
    await waitFor(() => expect(screen.getByTestId("agent-submit")).toBeDisabled());
    rerender(<ClaudeSandbox resetSignal={1} />);
    await act(async () => { resolve(answer([{ type: "text", text: "Old response" }], "end_turn")); });
    expect(screen.queryByText("Old response")).toBeNull();
    expect(screen.getByTestId("agent-submit")).toBeDisabled();
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe("review 49: what the page really sends and shows", () => {
  it("sends a second request the server accepts: no page-only fields in the history", async () => {
    const request = await mount();
    request.mockResolvedValueOnce(answer([{ type: "text", text: "Reading." }, use("toolu_read1")]));
    await act(async () => { screen.getByTestId("agent-submit").click(); });
    await userEvent.click(await screen.findByTestId("run-virtual-tool"));
    await userEvent.click(screen.getByTestId("agent-consent"));
    request.mockResolvedValueOnce(answer([use("toolu_read2")]));
    await userEvent.click(screen.getByTestId("agent-submit"));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(validateAgentInput(request.mock.calls[1][1])).not.toBeNull();
    // the first call's result stays on its card, and a third request is accepted too
    expect(screen.getAllByTestId("virtual-tool-result")[0]).toHaveTextContent("export function retry");
    await userEvent.click(screen.getAllByTestId("run-virtual-tool")[0]);
    await userEvent.click(screen.getByTestId("agent-consent"));
    request.mockResolvedValueOnce(answer([{ type: "text", text: "Done." }], "end_turn"));
    await userEvent.click(screen.getByTestId("agent-submit"));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    expect(validateAgentInput(request.mock.calls[2][1])).not.toBeNull();
  });

  it("names the file a write would change, and whether it exists", async () => {
    const request = await mount();
    request.mockResolvedValueOnce(answer([use("toolu_w1", "write_file", { path: "sandbox:/README.md", content: "new" }), use("toolu_w2", "write_file", { path: "sandbox:/added.js", content: "new" })]));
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
  it("asks for the change through write_file: the page has no reply box, so approval is the card", () => {
    render(<ClaudeSandbox />);
    const task = screen.getByLabelText("Task for Real Claude").value;
    expect(task).toMatch(/calling write_file/);
    expect(task).toMatch(/approve it on the card/);
    expect(task).toMatch(/do not ask me first/);
    expect(task).not.toMatch(/Wait for my approval before writing/);
  });
});

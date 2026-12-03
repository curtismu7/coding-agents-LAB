// Criterion 6 of spec 2026-12-03: whatever takes the window away also stops its pending request, and the late reply is never shown.
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import EvaluateTab from "./EvaluateTab";
import * as api from "../api";
import { buildStory } from "../../../server/src/story.js";
import { DEFAULT_CAST } from "../../../server/src/cast.js";

afterEach(() => vi.restoreAllMocks());

const story = buildStory(DEFAULT_CAST, "airlines");

describe("the Claude window is taken away", () => {
  it("by the header going Real, another agent or Reset: the pending reply is aborted and never appears", async () => {
    const pending = [];
    vi.spyOn(api, "getJson").mockImplementation(async (url) => (url === "/api/claude-chat" ? { configured: true, model: "claude-test" } : { audit: [] }));
    vi.spyOn(api, "postJson").mockImplementation((url, _body, signal) => (url === "/api/claude-agent" ? new Promise((resolve) => pending.push({ resolve, signal })) : Promise.resolve({ ok: false, body: { error: "not_part_of_this_test" } })));
    const props = { story, mode: "mock", config: {}, resetSignal: 0 };
    const view = render(<EvaluateTab {...props} />);
    const sendOne = async () => {
      await userEvent.click(screen.getByTestId("ev-agent-claude-code"));
      await userEvent.click(screen.getByTestId("claude-source-agent"));
      await waitFor(() => expect(screen.getByTestId("agent-consent")).toBeEnabled());
      await userEvent.click(screen.getByTestId("agent-consent"));
      const before = pending.length;
      await userEvent.click(screen.getByTestId("agent-submit"));
      expect(pending).toHaveLength(before + 1);
    };
    const gone = [
      async () => { view.rerender(<EvaluateTab {...props} mode="real" realState="offline" />); expect(screen.queryByTestId("claude-window")).toBeNull(); view.rerender(<EvaluateTab {...props} />); },
      async () => { await userEvent.click(screen.getByTestId("ev-agent-codex")); expect(screen.queryByTestId("claude-window")).toBeNull(); },
      async () => { props.resetSignal += 1; view.rerender(<EvaluateTab {...props} />); },
    ];
    for (const leave of gone) {
      await sendOne();
      const { resolve, signal } = pending.at(-1);
      await leave();
      expect(signal.aborted).toBe(true);
      await act(async () => { resolve({ ok: true, body: { content: [{ type: "text", text: "A reply after leaving." }], model: "claude-test" } }); });
      expect(screen.queryByText("A reply after leaving.")).toBeNull();
    }
    await sendOne(); // another tab unmounts the whole Evaluate tab
    view.unmount();
    expect(pending.at(-1).signal.aborted).toBe(true);
  }, 60000);
});

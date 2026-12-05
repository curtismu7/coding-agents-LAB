import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ClaudeCodeGuide, { CLAUDE_CODE_GUIDE_SOURCES } from "./ClaudeCodeGuide";
import * as api from "../api";

afterEach(() => vi.restoreAllMocks());

describe("Run with Claude Code guide", () => {
  it("states both truth labels and never passes the lab's custom tools off as the actual client", () => {
    render(<ClaudeCodeGuide />);
    const lab = screen.getByText("This lab · simulated tools").closest("article");
    const client = screen.getByText("Actual Claude Code · vendor client").closest("article");
    expect(lab).toHaveTextContent("This lab: real Claude API + lab agent loop + browser-held simulated files");
    expect(lab).toHaveTextContent("not your disk");
    expect(client).toHaveTextContent("Actual Claude Code: vendor agent loop, actual file/shell tools with local user permissions");
    expect(client).toHaveTextContent("do not treat it as this sandbox");
    expect(document.querySelector(".claude-guide__flow")).toHaveTextContent("Real model requests");
    expect(document.querySelector(".claude-guide__flow")).toHaveTextContent("Simulated file handler");
  });

  it("is read-only and gives manual safe steps without installing, launching or writing anything", () => {
    const get = vi.spyOn(api, "getJson");
    const post = vi.spyOn(api, "postJson");
    const fetch = vi.spyOn(globalThis, "fetch");
    render(<ClaudeCodeGuide />);
    expect(screen.getByRole("heading", { name: "Run with Claude Code", level: 2 })).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByLabelText("Commands to enter manually in your own terminal")).toHaveTextContent("cd /path/to/your/project");
    expect(screen.getByLabelText("Commands to enter manually in your own terminal")).toHaveTextContent("claude");
    expect(screen.getByText("Install from the vendor guide.")).toBeInTheDocument();
    expect(screen.getByText(/Begin explore-only/).parentElement).toHaveTextContent("Do not change files or run commands.");
    expect(screen.getByText(/Keep permissions deliberate/).parentElement).toHaveTextContent("Shift + Tab");
    expect(screen.getByTestId("claude-code-guide")).not.toHaveTextContent("curl");
    expect(get).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("links every vendor source accessibly and distinguishes Agent SDK from the installed client", () => {
    render(<ClaudeCodeGuide />);
    const sources = screen.getByRole("navigation", { name: "Official Anthropic documentation" });
    expect(Object.keys(CLAUDE_CODE_GUIDE_SOURCES)).toEqual(["quickstart", "howWorks", "agentSdk"]);
    expect(within(sources).getByRole("link", { name: /Claude Code quickstart/ })).toHaveAttribute("href", "https://code.claude.com/docs/en/quickstart");
    expect(within(sources).getByRole("link", { name: /How Claude Code works/ })).toHaveAttribute("href", "https://code.claude.com/docs/en/how-claude-code-works");
    expect(within(sources).getByRole("link", { name: /Agent SDK quickstart/ })).toHaveAttribute("href", "https://code.claude.com/docs/en/agent-sdk/quickstart");
    for (const link of within(sources).getAllByRole("link")) {
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noreferrer");
      expect(link).toHaveTextContent("opens in a new tab");
    }
    expect(screen.getByText(/not the installed Claude Code client/)).toBeInTheDocument();
    expect(screen.getByText(/not a dependency of this lab/)).toBeInTheDocument();
  });
});

describe("ClaudeCodeGuide and Claude Code (real program)", () => {
  it("says Claude Code (real program) on the Agent tab runs the actual claude program, so the two are not confused", () => {
    render(<ClaudeCodeGuide />);
    const note = screen.getByTestId("claude-guide-real-agent").textContent;
    expect(note).toMatch(/Claude Code \(real program\), one of the agents on the Agent tab/);
    expect(note).toMatch(/actual claude program/);
    expect(note).toMatch(/not in Docker/);
    expect(note).toMatch(/nothing goes to Anthropic/);
  });
});

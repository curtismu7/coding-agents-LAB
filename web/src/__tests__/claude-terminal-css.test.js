// This lab defines no --control-bg. Without a fallback the field's background is dropped, and the theme's dark text sits unreadably on the dark terminal.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("Claude terminal field colours", () => {
  it("gives every field background a fallback surface", () => {
    const css = fs.readFileSync(path.resolve(__dirname, "../components/ClaudeTerminal.css"), "utf8");
    expect(css.match(/var\(--control-bg\)/g)).toBeNull();
  });

  it("draws the virtual file's edit button in the terminal's own text colour, not the page's link blue", () => {
    const css = fs.readFileSync(path.resolve(__dirname, "../components/ClaudeTerminal.css"), "utf8");
    expect(css).toMatch(/\.claude-terminal \.ct-workspace__file button\.quiet \{[^}]*color: var\(--skin-term-text\)/);
  });
});

// This lab defines no --control-bg. Without a fallback the field's background is dropped, and the theme's dark text sits unreadably on the dark terminal.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("Claude window styles", () => {
  it("gives every field background a fallback surface", () => {
    const css = fs.readFileSync(path.resolve(__dirname, "../components/ClaudeWindow.css"), "utf8");
    expect(css.match(/var\(--control-bg\)/g)).toBeNull();
  });

  it("keeps text at the type scale's 13px floor or above, and moves only when motion is welcome", () => {
    const css = fs.readFileSync(path.resolve(__dirname, "../components/ClaudeWindow.css"), "utf8");
    for (const [, px] of css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)) expect(Number(px)).toBeGreaterThanOrEqual(13);
    // every animation or transition sits inside the no-preference query
    const outside = css.replace(/@media \(prefers-reduced-motion: no-preference\) \{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
    expect(outside).not.toMatch(/\b(animation|transition)\s*:/);
  });
});

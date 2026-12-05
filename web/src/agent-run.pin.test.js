// The vendored agent-run components (web/src/agent-run), the shared evidence views they draw with (web/src/evidence) and the error boundary the
// approval card needs (web/src/error-boundary) stay byte for byte what AI-DEMO-Standalone shared/ holds. Never edit them here: change the canonical,
// then copy the folder again and re-pin (the Re-pin command is on the first line of each .sha256 file).
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const src = path.dirname(fileURLToPath(import.meta.url));
const hash = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const pinsOf = (file) => fs.readFileSync(file, "utf8").split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split(/\s+/));

describe.each([["agent-run", "agent-run.sha256"], ["evidence", "evidence.sha256"]])("vendored %s", (folder, pinFile) => {
  const dir = path.join(src, folder);
  it("names the AI-DEMO-Standalone commit and matches every pinned file, and holds nothing else", () => {
    const first = fs.readFileSync(path.join(dir, pinFile), "utf8").split("\n")[0];
    expect(first).toMatch(new RegExp(`^# vendored byte for byte from curtismu7/AI-DEMO-Standalone shared/${folder} at [0-9a-f]{7,40}`));
    const pins = pinsOf(path.join(dir, pinFile));
    expect(pins.length).toBeGreaterThan(5);
    // The dancing Ping mark is served from web/public/branding (the guide's place for it), not from the component folder.
    for (const [h, f] of pins) expect(hash(f.startsWith("branding/") ? path.join(src, "..", "public", f) : path.join(dir, f)), f).toBe(h);
    const listed = new Set([pinFile, "README.md", ...pins.map(([, f]) => f)]);
    expect(fs.readdirSync(dir).filter((f) => !listed.has(f))).toEqual([]);
  });
});

describe("vendored error-boundary", () => {
  it("is the canonical ErrorBoundary.jsx (shared/error-boundary at fb33313)", () => {
    expect(hash(path.join(src, "error-boundary", "ErrorBoundary.jsx"))).toBe("39051f7d68d8d9c5af0685ba8041bafc8911004e75dc224eb56c8865db610088");
  });
});

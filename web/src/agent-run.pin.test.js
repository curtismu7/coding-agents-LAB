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
const treeOf = (dir, prefix = "") => fs.readdirSync(dir).flatMap((f) => {
  const relative = prefix ? `${prefix}/${f}` : f;
  return fs.statSync(path.join(dir, f)).isDirectory() ? [relative, ...treeOf(path.join(dir, f), relative)] : [relative];
});

describe.each([["agent-run", "agent-run.sha256"], ["evidence", "evidence.sha256"]])("vendored %s", (folder, pinFile) => {
  const dir = path.join(src, folder);
  it("names the AI-DEMO-Standalone commit and matches every pinned file, and holds nothing else", () => {
    const first = fs.readFileSync(path.join(dir, pinFile), "utf8").split("\n")[0];
    expect(first).toMatch(new RegExp(`^# vendored byte for byte from curtismu7/AI-DEMO-Standalone shared/${folder} at [0-9a-f]{7,40}`));
    const pins = pinsOf(path.join(dir, pinFile));
    expect(pins.length).toBeGreaterThan(5);
    // The canonical kit carries its own mark; the lab also serves the identical hash-pinned copy from web/public.
    for (const [h, f] of pins) {
      expect(hash(path.join(dir, f)), f).toBe(h);
      if (f.startsWith("branding/")) expect(hash(path.join(src, "..", "public", f)), `public/${f}`).toBe(h);
    }
    const files = pins.map(([, f]) => f);
    // A pinned nested file also lists its parent directory, but never a file the canonical manifest omitted.
    const listed = new Set([pinFile, "README.md", ...files, ...files.flatMap((f) => f.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/")))]);
    expect(treeOf(dir).filter((f) => !listed.has(f))).toEqual([]);
  });

  it("does not mark an unlisted nested file or top-level directory as listed", () => {
    const files = pinsOf(path.join(dir, pinFile)).map(([, f]) => f);
    const listed = new Set([pinFile, "README.md", ...files, ...files.flatMap((f) => f.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/")))]);
    expect(listed.has("unpinned.js")).toBe(false);
    expect(listed.has("branding/unpinned.png")).toBe(false);
    expect(listed.has("unpinned")).toBe(false);
    expect([...listed].sort()).toEqual([...new Set([...treeOf(dir)])].sort());
  });
});

describe("vendored error-boundary", () => {
  it("is the canonical ErrorBoundary.jsx (shared/error-boundary at fb33313)", () => {
    expect(hash(path.join(src, "error-boundary", "ErrorBoundary.jsx"))).toBe("39051f7d68d8d9c5af0685ba8041bafc8911004e75dc224eb56c8865db610088");
  });
});

// The vendored diagram kit (web/src/diagram-kit, with its animation/ folder that the agent-run Flow view imports) must stay byte for byte what
// diagram-kit.sha256 and animation/animation.sha256 pin, and the first pin names the AI-DEMO-Standalone commit it came from. To update: copy
// shared/diagram-kit (and shared/diagram-kit/animation) from AI-DEMO-Standalone main again, then re-pin.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "diagram-kit");
const pinsOf = (file) => fs.readFileSync(file, "utf8").split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split(/\s+/));
const hash = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");

describe("vendored diagram-kit", () => {
  it("matches diagram-kit.sha256, which names the AI-DEMO-Standalone commit", () => {
    const text = fs.readFileSync(path.join(dir, "diagram-kit.sha256"), "utf8");
    expect(text.split("\n")[0]).toMatch(/^# vendored byte for byte from curtismu7\/AI-DEMO-Standalone shared\/diagram-kit at [0-9a-f]{7,40}/);
    const pins = pinsOf(path.join(dir, "diagram-kit.sha256"));
    expect(pins.map(([, f]) => f).sort()).toEqual(["DiagramKit.jsx", "DiagramKit.test.jsx", "diagram-kit.css", "diagramKit.js", "diagramKit.test.js"]);
    for (const [h, f] of pins) expect(hash(path.join(dir, f)), f).toBe(h);
    expect(fs.readdirSync(dir).sort()).toEqual(["DiagramKit.jsx", "DiagramKit.test.jsx", "README.md", "animation", "controls", "diagram-kit-copy.sha256", "diagram-kit.css", "diagram-kit.sha256", "diagramKit.js", "diagramKit.test.js"]);
  });
  it("its animation folder matches animation/animation.sha256", () => {
    const anim = path.join(dir, "animation");
    const pins = pinsOf(path.join(anim, "animation.sha256"));
    expect(pins.map(([, f]) => f).sort()).toEqual(["ArrowAnimation.jsx", "ArrowAnimation.test.js", "arrowPlayer.js", "arrowPlayer.test.js"]);
    for (const [h, f] of pins) expect(hash(path.join(anim, f)), f).toBe(h);
    expect(fs.readdirSync(anim).sort()).toEqual(["ArrowAnimation.jsx", "ArrowAnimation.test.js", "README.md", "animation.sha256", "arrowPlayer.js", "arrowPlayer.test.js"]);
  });
  it("its supplemental README and optional controls pin names their source commit and every copied file", () => {
    const text = fs.readFileSync(path.join(dir, "diagram-kit-copy.sha256"), "utf8");
    expect(text.split("\n")[0]).toContain("curtismu7/AI-DEMO-Standalone dc1afebee29d20fe47fc86f67ef343f3d44a6f20");
    for (const [h, f] of pinsOf(path.join(dir, "diagram-kit-copy.sha256"))) expect(hash(path.join(dir, f)), f).toBe(h);
    expect(pinsOf(path.join(dir, "diagram-kit-copy.sha256")).map(([, f]) => f).sort()).toEqual(["README.md", "animation/README.md", ...fs.readdirSync(path.join(dir, "controls")).map((f) => `controls/${f}`)].sort());
  });
});

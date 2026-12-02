// The web tests start the lab's real server, so they must be as cut off from the owner's settings as the server tests (server/test/isolate.js).
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

describe("web test isolation", () => {
  it("has no shared settings file, gateway setting or API key in reach", () => {
    expect(process.env.STANDALONE_ENV).toBe("/nonexistent/none.env");
    expect(fs.existsSync(path.join(os.homedir(), "Development", ".env"))).toBe(false);
    for (const key of ["ANTHROPIC_API_KEY", "CENTRAL_AGENT_A2A_URL", "CENTRAL_AGENT_A2A_BEARER", "CODING_AGENTS_LAB_AIGATEWAY_URL", "CODING_AGENTS_LAB_AIGATEWAY_BEARER"]) expect(process.env[key]).toBeUndefined();
  });
});

// A lab started with CODING_AGENTS_LAB_MODE=live: the header's Mode control must say Live (the mode shown is the mode that runs),
// and Live must still be there after a switch to Mock. Real app, real Express server on a loopback port.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp, startHttpServer } from "../../../server/src/app.js";
import { createHealth } from "../../../server/src/health.js";
import { createRunLog } from "../../../server/src/runObs.js";
import { createWorkspaces } from "../../../server/src/workspaces.js";
import App from "../App";
import { forgetWorkspace } from "../workspace";

let server; let base; let savedEnv; const realFetch = globalThis.fetch;
beforeAll(async () => {
  savedEnv = process.env.STANDALONE_ENV;
  process.env.STANDALONE_ENV = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cag-mode-")), ".env");
  fs.writeFileSync(process.env.STANDALONE_ENV, ""); // Real stays unconfigured
  const health = createHealth({ runChecks: async () => [], intervalMs: 3_600_000 });
  const workspaces = createWorkspaces();
  const app = createApp({ source: "live", health, configFile: "/nonexistent/customer.config.json", workspaces, runLog: createRunLog({ workspaces, write: () => {} }) });
  ({ server, url: base } = await startHttpServer({ port: 0, host: "127.0.0.1", app }));
  base = base.replace(/\/$/, "");
  globalThis.fetch = (u, init = {}) => { const { signal, ...rest } = init; return realFetch(typeof u === "string" && u.startsWith("/") ? `${base}${u}` : u, { ...rest, headers: { origin: base, ...(init.headers || {}) } }); };
});
afterAll(async () => { globalThis.fetch = realFetch; if (savedEnv === undefined) delete process.env.STANDALONE_ENV; else process.env.STANDALONE_ENV = savedEnv; await new Promise((r) => server.close(r)); });
beforeEach(() => { cleanup(); forgetWorkspace(); window.localStorage.clear(); window.location.hash = ""; });

const T = { timeout: 15000 };
const mount = async () => { render(<App />); await screen.findByTestId("matrix", {}, T); };
const serverSource = async () => (await (await realFetch(`${base}/api/mode`)).json()).source;
const badge = () => screen.getByTestId("mode");

describe("header mode control on a lab started in Live", () => {
  it("shows Live, keeps Live on offer after Mock, and a reload agrees with the server", async () => {
    await mount();
    const select = () => screen.getByTestId("mode-select");
    expect(screen.getAllByTestId("mode-select")).toHaveLength(1);
    expect(select()).toHaveValue("live");
    expect(badge()).toHaveTextContent("Mode: live");
    expect([...select().options].map((o) => o.textContent)).toEqual(["Mock", "Live", "Real"]);
    expect(select().options[2].disabled).toBe(true);

    await userEvent.selectOptions(select(), "mock");
    await waitFor(() => expect(badge()).toHaveTextContent("Mode: mock"), T);
    expect(select()).toHaveValue("mock");
    expect(await serverSource()).toBe("mock");
    await userEvent.click(within(screen.getByRole("navigation", { name: "Lab sections" })).getByRole("link", { name: "Real agent" }));
    expect(await screen.findByTestId("mock-notice", {}, T)).toHaveTextContent("Switch the header to Live");

    await userEvent.selectOptions(select(), "live");
    await waitFor(() => expect(badge()).toHaveTextContent("Mode: live"), T);
    expect(await serverSource()).toBe("live");

    cleanup(); window.location.hash = ""; await mount();
    expect(select()).toHaveValue("live");
    expect(screen.queryByTestId("mode-note")).toBeNull();
  }, 60000);

  it("follows the server over a saved word, so the header never says another mode than the server is in", async () => {
    for (const saved of ["mock", "live", "real"]) {
      cleanup(); window.localStorage.setItem("ca.mode", saved); await mount();
      expect(screen.getByTestId("mode-select")).toHaveValue("live");
      expect(screen.queryByTestId("mode-note")).toBeNull();
    }
  }, 60000);

  it("a refused switch keeps the page, stays in the old mode and says why", async () => {
    await mount();
    const inner = globalThis.fetch;
    globalThis.fetch = (u, init = {}) => (String(u).endsWith("/api/mode") && init.method === "POST" ? Promise.resolve(new Response(JSON.stringify({ error: "bad_mode" }), { status: 400, headers: { "content-type": "application/json" } })) : inner(u, init));
    try {
      await userEvent.selectOptions(screen.getByTestId("mode-select"), "mock");
      expect(await screen.findByTestId("mode-note", {}, T)).toHaveTextContent("Could not switch to mock.");
      expect(screen.getByTestId("matrix")).toBeInTheDocument();
      expect(screen.getByTestId("mode-select")).toHaveValue("live");
    } finally { globalThis.fetch = inner; }
  }, 60000);
});

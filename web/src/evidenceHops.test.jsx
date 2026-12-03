// Criterion 2 of spec 2026-12-03 (agent tab, four tabs): for every agent and every action, in Mock and in Real offline, the evidence column draws the
// same hops, the same decision and the same native answer the evaluate answer carries (what the Evaluate tab showed). Criterion 22 of the final UI
// standard: every step title is plain English. The answers come from the real Express app on a loopback port, with no settings file (Real = offline).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { createApp, startHttpServer } from "../../server/src/app.js";
import { createHealth } from "../../server/src/health.js";
import { createRunLog } from "../../server/src/runObs.js";
import { createWorkspaces } from "../../server/src/workspaces.js";
import EvidenceColumn from "./agent-run/EvidenceColumn";
import { Json } from "./components/JsonPane.jsx";
import { decisionOf, demoHops, hookEventHops, outcomeWord, promptOf, replyOf, scenarioFor } from "./evidenceHops";

let server; let base; let story;
const post = async (path, body) => (await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", origin: base, "x-workspace": "w-e1de0ce0f0a1b2c3" }, body: JSON.stringify(body) })).json();
beforeAll(async () => {
  const health = createHealth({ runChecks: async () => [], intervalMs: 3_600_000 });
  const workspaces = createWorkspaces();
  ({ server, url: base } = await startHttpServer({ port: 0, host: "127.0.0.1", app: createApp({ health, configFile: "/nonexistent/customer.config.json", workspaces, runLog: createRunLog({ workspaces, write: () => {} }) }) }));
  base = base.replace(/\/$/, "");
  story = await (await fetch(`${base}/api/story`)).json();
});
afterAll(async () => { await post("/api/mode", { source: "mock" }); await new Promise((r) => server.close(r)); });

const CODE_LIKE = [/^(GET|POST|PUT|PATCH|DELETE)\b/, /^[a-z]+\/[a-z]/i, /\w\(/, /[a-z]_[a-z]/];
const plainTitle = (h) => typeof h.title === "string" && h.title.length > 0 && h.title !== h.kind && CODE_LIKE.every((re) => !re.test(h.title));

describe.each([["mock"], ["real"]])("every agent and action, %s", (mode) => {
  it("the evidence hops are the evaluate answer's own hops, with the same decision and native answer", async () => {
    const view = await post("/api/mode", { source: mode });
    if (mode === "real") expect(view.realState).toBe("offline"); // no settings file: Real runs offline, the lab's rules, nothing leaves
    let checked = 0;
    for (const agent of story.agents) {
      for (const s of story.scenarios) {
        const r = await post("/api/evaluate", { mode, agent: agent.id, scenario: s.id, vertical: story.vertical, config: story.defaultConfig });
        const where = `${mode} ${agent.id} ${s.id}`;
        expect(r.agent, where).toBe(agent.id);
        const hops = demoHops(r);
        expect(hops.length, where).toBe((r.hops || []).length);
        hops.forEach((h, i) => {
          const raw = r.hops[i];
          expect([h.n, h.title, h.request, h.response, h.traceparent], where).toEqual([raw.n, raw.label, raw.request, raw.response, raw.traceparent]);
          expect(plainTitle(h), `${where}: ${h.title}`).toBe(true);
          expect(h.source, where).toBe(mode === "real" ? "real" : "mock");
        });
        const d = decisionOf(r);
        if (!r.covered) { expect(d, where).toBeNull(); continue; }
        expect(d.outcome, where).toBe(outcomeWord(r.evaluation));
        expect(d.text, where).toContain(r.evaluation.reasonCode);
        expect(d.text, where).toContain(`native answer: ${r.outcome.native}`);
        expect(replyOf(r).text, where).toContain(r.evaluation.reason);
        // the stage that decided carries the decision, and the last stage what the agent was told
        if (r.evaluation.decision === "deny" && !r.evaluation.noVerdict) expect(hops.some((h) => h.verdict === "deny"), where).toBe(true);
        expect(hops.at(-1).verdict, where).toBe(r.outcome.native === "deny" ? "deny" : "ok");
        // and the shared column draws it: every hop, the banner, nothing else
        render(<EvidenceColumn hops={hops} shown={hops} started selected={null} onSelect={() => {}} onCloseDetail={() => {}} decision={d} JsonView={Json} views={["sequence", "reel", "topology"]} />);
        const col = within(screen.getByTestId("evidence-column"));
        expect(col.getByTestId("evidence-count"), where).toHaveTextContent(`${hops.length} of ${hops.length} hops`);
        expect(col.getByTestId("verdict-banner"), where).toHaveTextContent({ PERMIT: "ALLOWED", DENY: "REFUSED" }[d.outcome] || d.outcome);
        cleanup();
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(30);
  }, 240000);
});

describe("the chat's words", () => {
  it("each action has words a visitor would say, read from its own call, and typed words find the action", () => {
    for (const s of story.scenarios) {
      expect(promptOf(s).length, s.id).toBeGreaterThan(5);
      expect(scenarioFor(promptOf(s), story.scenarios)?.id, s.id).toBe(s.id);
      expect(scenarioFor(`  ${s.title.toUpperCase()} `, story.scenarios)?.id, s.id).toBe(s.id);
    }
    expect(scenarioFor("something else entirely", story.scenarios)).toBeNull();
    expect(scenarioFor("   ", story.scenarios)).toBeNull();
  });
});

describe("the real program's hook events", () => {
  it("each event is the four stages it really went through, real, with the decision on the stage that decided", () => {
    const ev = (decision, source, native) => ({ hookEvent: "PreToolUse", tool: "Bash", request: { hook_event_name: "PreToolUse" }, response: { decision, reasonCode: "X", decidedBy: "lab", source, native: { n: 1 }, outcome: { native } } });
    const hops = hookEventHops([ev("allow", "lab rules", "allow"), ev("deny", "AI Gateway", "deny"), { hookEvent: "Stop", response: { noVerdict: "proceeded", reasonCode: "NONE", source: "AI Gateway", outcome: { native: "allow" } } }]);
    expect(hops).toHaveLength(12);
    expect(hops.map((h) => h.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(hops.every((h) => h.source === "real" && h.mock === false && plainTitle(h))).toBe(true);
    expect(hops[2]).toMatchObject({ to: "Lab rules", verdict: "ok" });
    expect(hops[6]).toMatchObject({ to: "AI Gateway", verdict: "deny" });
    expect(hops[7]).toMatchObject({ to: "Claude Code", verdict: "deny" });
    expect(hops[10]).toMatchObject({ verdict: "error" });
    expect(hookEventHops([])).toEqual([]);
  });
});

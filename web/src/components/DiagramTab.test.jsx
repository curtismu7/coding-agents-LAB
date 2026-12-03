// The Diagram tab carries the last run's raw hops on its arrows. Whatever path the server took, the run shows up: the hops and the diagrams are the server's real ones.
import { describe, expect, it } from "vitest";
import { hopCalls, placeCalls } from "./DiagramTab";
import { buildGatewayHops, buildServerHops, buildTableHops } from "../../../server/src/evaluation.js";
import { buildDiagram } from "../../../server/src/diagramData.js";
import { loadCast } from "../../../server/src/cast.js";
import { newTrace } from "../../../server/src/trace.js";

const cast = loadCast("/nonexistent/customer.config.json", "airlines");
const base = () => ({ trace: newTrace(), agent: "claude-code", hookRequest: { a: 1 }, native: {}, evaluation: { decision: "deny", reasonCode: "X", decidedBy: "d" } });
const RUNS = {
  "typed Mock or Real offline": () => buildServerHops({ ...base(), mode: "offline" }),
  "Gateway down in Real or offline": () => buildServerHops({ ...base(), mode: "real", down: true }),
  "your AI Gateway answered": () => buildGatewayHops({ ...base(), sent: { status: 200, raw: "{}" } }),
  "your AI Gateway did not answer": () => buildGatewayHops({ ...base(), sent: null }),
  "Mock table": () => buildTableHops(base()),
  "Mock table, gateway down": () => buildTableHops({ ...base(), down: true }),
};

describe("diagram tab: the run is on the diagram whatever path the server took", () => {
  for (const [name, hops] of Object.entries(RUNS)) {
    it(name, () => {
      const calls = hopCalls({ hops: hops() });
      expect(calls.length).toBe(hops().length);
      const flow = placeCalls(buildDiagram(cast, "hook-flow").steps, calls);
      expect(flow.filter((s) => s.hop).length).toBe(calls.length); // every hop is on an arrow of the main diagram
      const tls = placeCalls(buildDiagram(cast, "tls-alternative").steps, calls);
      expect(tls.filter((s) => s.hop).length).toBeGreaterThanOrEqual(2); // the event and the answer, at least
    });
  }
});

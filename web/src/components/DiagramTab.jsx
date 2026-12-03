import { useEffect, useMemo, useState } from "react";
import PatternDiagram from "./PatternDiagram";
import { getJson } from "../api";

/** The run's hops as the kit's call data. The hops name actors (server, aiguard, gateway); the diagram names places (gw = the gateway box both gateway names land on).
 * The diagrams draw the product's path, a managed hook. Where this lab's server did a stage itself, the hop rides the arrow that stands for that stage (the first of
 * `places` the diagram has), and its own title says that no hook ran. Verdict: the hop's own. */
const HOP_NODE = { aiguard: "gw", gateway: "gw" };
const SERVER_STAGES = {
  "agent>server": [["agent", "hook"]], // the event is read
  "server>rules": [["gw", "rules"], ["hook", "gw"]], // it is judged here
  "server>aiguard": [["hook", "gw"]], // your AI Gateway is called
  "server>agent": [["hook", "agent"], ["gw", "hook"]], // the answer goes back
};

export function hopCalls(run) {
  if (!run || !Array.isArray(run.hops)) return [];
  return run.hops
    .map((h) => {
      const places = SERVER_STAGES[`${h.from}>${h.to}`] ?? [[HOP_NODE[h.from] ?? h.from, HOP_NODE[h.to] ?? h.to]];
      return { from: places[0][0], to: places[0][1], places, hop: { title: h.label, fact: h.label, verdict: h.verdict ?? "ok", request: h.request, response: h.response } };
    })
    .filter((c) => c.from !== c.to);
}

// Each hop goes on the first step along one of its arrows that has none yet: a hop with no arrow in this diagram never holds back the others.
export function placeCalls(steps, calls) {
  const out = steps.map((st) => ({ ...st }));
  for (const c of calls) {
    for (const [from, to] of c.places) {
      const step = out.find((st) => !st.hop && st.from === from && st.to === to);
      if (step) { step.hop = c.hop; break; }
    }
  }
  return out;
}

const NAMES = [["hook-flow", "Hook, gateway, native answer"], ["tls-alternative", "Why a hook, and where it stops"]];

// Diagrams are diagram-studio/1 data loaded by name from the server (rule 17); nothing is drawn from hand-built nodes here.
export default function DiagramTab({ vertical, resetSignal, run = null }) {
  const [pattern, setPattern] = useState(null);
  const [error, setError] = useState(null);
  const [name, setName] = useState("hook-flow");
  useEffect(() => { setPattern(null); getJson(`/api/diagram?vertical=${encodeURIComponent(vertical)}&name=${name}`).then(setPattern, (e) => setError(e.message)); }, [vertical, name]);
  // The evaluate tab's last run's hops ride on the matching arrows: the expanded box shows what went over the wire.
  const withHops = useMemo(() => {
    if (!pattern) return null;
    const calls = hopCalls(run);
    if (!calls.length) return pattern;
    return { ...pattern, steps: placeCalls(pattern.steps, calls) };
  }, [pattern, run]);
  if (error) return <p className="field-error" role="alert">Could not load the diagram ({error}).</p>;
  return (
    <>
      <div className="seg" role="group" aria-label="Diagram">
        {NAMES.map(([id, label]) => <button key={id} type="button" aria-pressed={name === id} onClick={() => setName(id)} data-testid={`dg-${id}`}>{label}</button>)}
      </div>
      {withHops ? <PatternDiagram key={name} pattern={withHops} resetSignal={resetSignal} /> : <p className="muted">Loading...</p>}
    </>
  );
}

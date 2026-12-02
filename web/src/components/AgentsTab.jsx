import { useEffect, useState } from "react";
import { getJson } from "../api";
import { ClaimTag, HOT_ANSWER, HOT_REQUEST, Json, StatusTag } from "./Bits";
import AgentWindow from "./AgentWindow";
import { visible } from "../safeText";

const cell = (c) => (!c.event ? "no hook event" : !c.canInspect ? "no result payload" : c.resultOnly ? "model output only" : c.canBlock && c.canAsk ? "deny or ask" : c.canBlock ? "deny" : "observe only");
const mark = (c) => (c.status === "documented" ? "" : c.status === "partly" ? " (partly illustrative)" : " (illustrative)");

export default function AgentsTab({ story }) {
  const [agentId, setAgentId] = useState(story.agents[0].id);
  const [kind, setKind] = useState("shell");
  const agent = story.agents.find((a) => a.id === agentId);
  const ch = agent.channels.find((c) => c.kind === kind);
  const [sources, setSources] = useState({});
  useEffect(() => { getJson("/api/sources").then(setSources, () => {}); }, []);
  return (
    <div className="stack">
      <section className="panel">
        <h2 className="panel__title"><span className="step-num" aria-hidden="true">1</span>Six agents, each through its own hook <ClaimTag /></h2>
        <p data-testid="agents-claim">{story.claims[0].claim}</p>
        <p className="muted" data-testid="legend">
          Source discipline: every shape below is tagged <span className="tag" data-state="ok">documented</span> (read in the vendor&apos;s public documentation, checked 2026-11-30; sources below) or <span className="tag" data-state="warn">illustrative, UNVERIFIED</span> (the lab&apos;s example, not an installed-client test), or <span className="tag" data-state="warn">partly documented</span>. Post-tool cells say exactly whether output can be replaced; that never undoes the completed action. Real gateway observations are separate, summarized under each agent and detailed in <code>docs/gateway-evidence.md</code>.
        </p>
        <div className="scroll"><table className="tbl" data-testid="matrix">
          <caption>What each agent&apos;s hook can do with each kind of action</caption>
          <thead><tr><th>Agent</th>{story.kinds.map((k) => <th key={k}>{story.kindLabel[k]}</th>)}</tr></thead>
          <tbody>{story.agents.map((a) => (
            <tr key={a.id}><th scope="row">{a.name}</th>{a.channels.map((c) => <td key={c.kind} data-state={!c.event || !c.canInspect || !c.canBlock ? "none" : c.status === "documented" ? "ok" : "warn"}>{cell(c)}{mark(c)}</td>)}</tr>
          ))}</tbody>
        </table></div>
      </section>

      <section className="panel">
        <div className="seg" role="group" aria-label="Agent">
          {story.agents.map((a) => <button key={a.id} type="button" aria-pressed={agentId === a.id} onClick={() => setAgentId(a.id)} data-testid={`agent-${a.id}`}>{a.name}</button>)}
        </div>
        <h2 className="panel__title"><span className="step-num" aria-hidden="true">2</span>{agent.name} <span className="muted">({agent.vendor})</span></h2>
        <p className="muted" data-testid="agent-evidence"><b>Public-source check {agent.evidence.checked}:</b> {agent.evidence.layer}. <b>2026-11-30 synthetic Real-mode observation:</b> {agent.evidence.live}. Neither is native-client interoperability evidence.</p>
        <h3 className="panel__sub">Machine-level managed configuration</h3>
        <div className="scroll"><table className="tbl" data-testid="managed-paths">
          <thead><tr><th>System</th><th>Path</th><th>Status</th></tr></thead>
          <tbody>{agent.managed.map((m) => <tr key={m.os}><td>{m.os}</td><td><code>{visible(m.path)}</code></td><td><StatusTag status={m.status} /></td></tr>)}</tbody>
        </table></div>
        <p>{agent.managedNote}</p>
        <p className="muted" data-testid="config-caveat">{agent.configCaveat}</p>
        <div className="muted" data-testid="sources">Sources (plain text, copy from here; the lab never fetches them):
          <ul className="plain">{agent.sources.map((id) => <li key={id}><code>{id}</code>: <code data-testid={`source-${id}`}>{sources[id] || "(loading)"}</code></li>)}</ul>
        </div>

        <h3 className="panel__sub">One kind of action</h3>
        <div className="seg" role="group" aria-label="Kind of action">
          {story.kinds.map((k) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} data-testid={`kind-${k}`}>{story.kindLabel[k]}</button>)}
        </div>
        <p>
          Hook event: <code data-testid="event">{ch.event || "none"}</code> <StatusTag status={ch.status} />{" "}
          <span className="tag" data-state={!ch.canInspect ? "warn" : ch.resultOnly ? "warn" : ch.canBlock ? "ok" : "warn"}>{!ch.canInspect ? "no result text to inspect" : ch.resultOnly ? "can replace model output only" : ch.canBlock ? "can refuse before action" : "observe only"}</span>{" "}
          <span className="tag" data-state={ch.canAsk ? "ok" : "warn"}>{ch.canAsk ? "can ask" : "no ask"}</span>
        </p>
        <p className="muted" data-testid="channel-caveat">{ch.documented && <span><b>Documented:</b> {ch.documented} </span>}{ch.illustrative && <span><b>Illustrative, UNVERIFIED:</b> {ch.illustrative}</span>}</p>
        {ch.request ? (
          <div className="cols">
            <div><h3 className="panel__sub">What the agent writes to the hook (stdin)</h3><Json value={ch.request} label="request" testId="agent-request" hot={HOT_REQUEST} /></div>
            <div>
              <h3 className="panel__sub">What the hook prints (stdout), native</h3>
              {Object.entries(ch.responses).map(([d, r]) => <div key={d}><span className="tag" data-state={d === "deny" ? "bad" : d === "ask" ? "warn" : "ok"}>{d}</span><Json value={r} label={`${d} response`} testId={`resp-${d}`} hot={HOT_ANSWER} /></div>)}
            </div>
          </div>
        ) : <p className="field-error" data-testid="no-event">{ch.event && !ch.canInspect ? `${agent.name}'s ${ch.event} event carries no tool-result text. It cannot inspect or withhold the result, and it cannot undo the completed action. The lab sends no gateway request for this channel.` : `${agent.name} has no hook event for this kind of action, so a hook never sees it. This is a coverage gap: the endpoint sensor is what still finds it.`}</p>}

        <h3 className="panel__sub">The agent window — {agent.name} running its hook</h3>
        <p className="muted" data-testid="aw-note">A little {agent.name}: press its control and it types the event above into its hook, then shows the native answer in this chrome. The request and the answers come from the same engine as the Evaluate tab; this window is the look-and-feel rehearsal, not the product UI.</p>
        <AgentWindow agent={agent} kind={kind} />
      </section>

      <section className="panel">
        <h2 className="panel__title"><span className="step-num" aria-hidden="true">3</span>Protocol rehearsal (no client install) <span className="tag" data-state="warn">lab simulation</span></h2>
        <p data-testid="emulation-claim">
          The lab constructs each documented or qualified event shape, writes it to <code>hooks/lab-hook.mjs --agent &lt;id&gt;</code>
          and reads the configured native answer. Tests cover that round trip for inspectable channels only. <b>No installed editor
          has been tested</b>: documentation and lab simulation do not prove native-client interoperability, actual installation,
          permission-dialog behavior or equivalent gateway coverage.
        </p>
        <div className="cols">
          <div>
            <h3 className="panel__sub">Try the lab&apos;s Cursor-shaped input, by hand</h3>
            <Json value={{ sample: 'echo \'{"hook_event_name":"beforeShellExecution","command":"echo inert","cwd":"/work"}\' | node hooks/lab-hook.mjs --agent cursor', note: 'The lab prints a Cursor-shaped permission answer. This exercises the lab parser and response only, not an installed Cursor client.' }} label="lab protocol rehearsal" testId="fake-cursor" hot={["sample"]} />
          </div>
          <div>
            <h3 className="panel__sub">What the gateway observations establish</h3>
            <p className="muted" data-testid="emulation-why">
              On 2026-11-30 the configured gateway returned six recognizable policy-block replies for synthetic
              hidden-instruction payloads. The other 35 channels that reached Real mode returned unrecognized
              JSON-RPC errors, which the lab treats as inconclusive. The remaining Antigravity prompt channel was not
              sent because this lab had not mapped its documented <code>PreInvocation</code> payload. These are
              <b> gateway reply observations only</b>: they do not show a branded editor executing a hook, verify a
              developer or device identity, or prove that an original tool action was prevented.
            </p>
          </div>
        </div>
        <p className="muted" data-testid="emulation-table">Coverage is per channel, not blanket per agent. Copilot observes prompts but cannot refuse them; Cursor observes MCP results without a documented output decision; Antigravity&apos;s post-tool event supplies no result text. Where a post-tool hook can replace model-facing output, the tool has already run. The Evaluate tab rehearses these differences in simulation; observable gateway-policy denial, lab-native output withholding and prevention of the original action remain separate claims.</p>
      </section>
    </div>
  );
}

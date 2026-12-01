import { useCallback, useEffect, useRef, useState } from "react";
import { getJson, postJson } from "../api";
import { visible } from "../safeText";
import { ClaimTag, Json, SourceTag } from "./Bits";
import { GapTable } from "./GatewayTab";

const OUTCOME = {
  trailer_added: { word: "TRAILER ADDED", state: "ok" },
  no_trailer: { word: "NO TRAILER (no agent wrote it)", state: "ok" },
  continued_uninspected: { word: "CONTINUED, GAP RECORDED", state: "warn" },
  refused_uninspected: { word: "REFUSED (FailClosed)", state: "bad" },
};

// One mock git push through the lab's own mock proxy. Mock only in every mode: the answer says source "mock" and the page says so.
export default function ProvenanceTab({ story, mode, config, setConfig, resetSignal }) {
  const prov = story.provenance;
  const [scenario, setScenario] = useState(prov.scenarios[0].id);
  const [down, setDown] = useState(false);
  const [res, setRes] = useState(null);
  const [error, setError] = useState(null);
  const [gaps, setGaps] = useState([]);
  const seq = useRef(0);
  const sc = prov.scenarios.find((s) => s.id === scenario);
  const refresh = useCallback(() => getJson("/api/gaps").then((j) => setGaps(j.gaps), () => {}), []);
  useEffect(() => { setRes(null); setError(null); setGaps([]); refresh(); }, [resetSignal, refresh]);

  const run = () => {
    const mine = ++seq.current;
    postJson("/api/provenance", { scenario, down, vertical: story.vertical, config }).then(({ ok, body }) => {
      if (mine !== seq.current) return;
      if (ok) { setRes(body); setError(null); refresh(); } else { setRes(null); setError(`${body.error}${body.detail ? `: ${body.detail}` : ""}`); }
    }, () => { if (mine === seq.current) setError("request failed"); });
  };
  const pick = (id) => { setScenario(id); setRes(null); };
  const o = res ? OUTCOME[res.outcome] : null;

  return (
    <div className="stack">
      <section className="panel">
        <h2 className="panel__title">Who wrote this push <ClaimTag label={story.claimLabel} /></h2>
        <p data-testid="prov-claim">{story.claims.find((c) => c.id === "provenance").claim}</p>
        <p data-testid="prov-origin-claim">{story.claims.find((c) => c.id === "origin").claim}</p>
        <p className="muted" data-testid="prov-mode-note">This card is always the lab&apos;s own mock proxy, in {mode === "live" ? "Live and Real" : "Mock, Live and Real"} alike: it calls nothing, writes nothing and starts no run record. The agent name <code>{prov.agent}</code>, the trailer key <code>{prov.trailerKey}</code> and the line form are <b>lab-invented</b>; the real format is an open question (below).</p>
        <h3 className="panel__sub">The push</h3>
        <div className="seg" role="group" aria-label="Push">
          {prov.scenarios.map((s) => <button key={s.id} type="button" aria-pressed={scenario === s.id} onClick={() => pick(s.id)} data-testid={`prov-sc-${s.id}`}>{s.title}</button>)}
        </div>
        <p className="lesson" data-testid="prov-lesson">{sc.lesson}</p>
        <pre className="push-pane" data-testid="prov-command">{visible(`$ git push origin ${prov.push.branch}\n  remote: ${prov.push.remote}\n  message: ${prov.push.message}`)}</pre>
        <div className="toggles">
          <button type="button" aria-pressed={down} onClick={() => setDown((v) => !v)} data-testid="prov-down-toggle">{down ? "Proxy: unreachable" : "Proxy: reachable"}</button>
          <button type="button" aria-pressed={!!config.FailClosed} onClick={() => setConfig({ ...config, FailClosed: !config.FailClosed })} data-testid="prov-failclosed-toggle">FailClosed: {config.FailClosed ? "true (refuse)" : "false (keep working)"}</button>
          <SourceTag swagger />
        </div>
        <p className="muted">FailClosed is the same switch as on the Gateway down tab. Default open: the push continues without the trailer and the gap is recorded.</p>
        <p><button type="button" className="primary" onClick={run} data-testid="prov-run">Push through the proxy</button></p>
      </section>
      {error && <p className="field-error" role="alert" data-testid="prov-error">Could not run ({visible(error)}).</p>}
      {res ? (
        <section className="stack" data-testid="prov-result">
          <div className="verdict" data-decision={o.state === "bad" ? "deny" : o.state === "warn" ? "alert" : "allow"} role="status" data-testid="prov-verdict">
            <div className="verdict__word" data-testid="prov-word">{o.word}</div>
            <div>Reason code: <span className="verdict__code" data-testid="prov-code">{visible(res.reasonCode)}</span> <span className="tag" data-testid="prov-source">source: {visible(res.source)}</span></div>
            <div>{visible(res.reason)}</div>
          </div>
          <div className="cols">
            <section className="panel" aria-label="The five steps">
              <h3 className="panel__sub">What the proxy did</h3>
              <ol className="prov-steps" data-testid="prov-steps">
                {res.steps.map((s) => <li key={s.n}><b>{s.label}.</b> {visible(s.result)}</li>)}
              </ol>
            </section>
            <section className="panel" aria-label="What the remote receives">
              <h3 className="panel__sub">What the remote receives</h3>
              {res.received === null
                ? <p className="muted" data-testid="prov-received-none">Nothing: the push was refused before it left.</p>
                : <pre className="push-pane" data-testid="prov-received">{visible(res.received)}</pre>}
              <p className="muted" data-testid="prov-who">Who: <b>{visible(res.identity.identity)}</b> on device <b>{visible(res.identity.device)}</b>. Process origin: <code>{visible(res.origin)}</code>.</p>
            </section>
          </div>
          <Json value={res} label="the proxy's answer" testId="prov-json" hot={["trailer", "outcome", "reasonCode"]} />
        </section>
      ) : !error && <p className="muted" data-testid="prov-empty">Nothing pushed yet: choose a push and press the button.</p>}
      <section className="panel" aria-label="What is lab-invented and what is not modelled">
        <h3 className="panel__sub">Lab-invented <span className="tag" data-state="warn">not Ping&apos;s</span></h3>
        <ul data-testid="prov-invented">{prov.labInvented.map((t) => <li key={t}>{visible(t)}</li>)}</ul>
        <h3 className="panel__sub">Not modelled (open questions)</h3>
        <ul data-testid="prov-not-modelled">{prov.notModelled.map((t) => <li key={t}>{visible(t)}</li>)}</ul>
      </section>
      <section className="panel"><GapTable gaps={gaps} /></section>
    </div>
  );
}

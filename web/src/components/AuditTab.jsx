import { useEffect, useState } from "react";
import { getJson } from "../api";
import { AuditTable } from "./Bits";

// How it works, Audit trail (owner 2026-12-03: the Agent tab ends at its two columns). The workspace's audit trail, as the server keeps it: every action
// any agent ran here, simulated or the real program, with the developer and the laptop. Read when the section opens and again after Reset.
export default function AuditTab({ resetSignal = 0 }) {
  const [audit, setAudit] = useState([]);
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true;
    getJson("/api/audit").then((j) => { if (live) { setAudit(j.audit || []); setError(false); } }, () => { if (live) setError(true); });
    return () => { live = false; };
  }, [resetSignal]);
  return (
    <section className="panel" aria-label="Audit trail">
      <h2 className="panel__title">Audit trail</h2>
      <p className="muted">Who ran what on which laptop in this workspace, newest first, from every agent on the Agent tab (prompt text redacted). Reset clears it.</p>
      {error ? <p className="field-error" role="alert" data-testid="audit-error">The lab&apos;s server did not answer, so the audit trail could not be read.</p> : <AuditTable audit={audit} caption="Audit trail of this workspace: who ran what on which laptop (prompt text redacted)" />}
    </section>
  );
}

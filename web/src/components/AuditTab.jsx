import { useEffect, useState } from "react";
import { getJson } from "../api";
import { AuditTable } from "./Bits";

const MAX_AUDIT = 50; // what the server keeps per workspace (server/src/workspaces.js MAX_AUDIT)

// How it works, Audit trail (owner 2026-12-03: the Agent tab ends at its two columns). The workspace's audit trail, as the server keeps it: every action
// any agent ran here, simulated or the real program, with the developer and the laptop. Read when the section opens and again after Reset.
export default function AuditTab({ resetSignal = 0 }) {
  const [audit, setAudit] = useState(null); // null: not read yet
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true;
    setAudit(null);
    getJson("/api/audit").then((j) => { if (live) { setAudit(j.audit || []); setError(false); } }, () => { if (live) setError(true); });
    return () => { live = false; };
  }, [resetSignal]);
  return (
    <section className="panel" aria-label="Audit trail">
      <h2 className="panel__title">Audit trail</h2>
      <p className="muted">Who ran what on which laptop in this workspace, newest first, from every agent on the Agent tab (prompt text redacted). The server keeps the latest {MAX_AUDIT} actions; Reset clears them.</p>
      {error ? <p className="field-error" role="alert" data-testid="audit-error">The lab&apos;s server did not answer, so the audit trail could not be read.</p>
        : audit === null ? <p className="muted" role="status" data-testid="audit-loading">Reading the audit trail…</p>
        : <AuditTable audit={audit} limit={MAX_AUDIT} caption={`Audit trail of this workspace: who ran what on which laptop, all ${audit.length} kept (prompt text redacted)`} />}
    </section>
  );
}

# Coding agent use-case evidence

**Status:** verification and independent review complete; merge and focused deployment pending **Owner:** Ping demo family owner; Tier 2 (live tenant gateway checks)

**Approval recorded:** the owner's task explicitly authorizes commit, push, PR, merge, deployment of only coding-agents-LAB, and cleanup after the acceptance gates pass; no shared-stack deployment is in scope.

## Goal

Replace blanket "UNVERIFIED" labels with scoped evidence. A presenter's badge must distinguish vendor documentation, this lab's tests, and a live gateway run. Verification of one layer must not imply the others.

## Acceptance criteria (each one a runnable check)

1. `node --test server/test/agents.test.js`: each of the five channels for all six agents has evidence with a source/checked date; unmeasured details remain explicitly qualified.
2. `node --test scripts/live-evidence.test.mjs`: evidence summaries contain no endpoint, bearer, response text or prompt; failures and timeouts are recorded without turning into passes.
3. Real browser at the lab-proxy URL: the current verification matrix shows all agent/channel rows, dated evidence, and any remaining limitations; no blanket "everything is unverified" claim.
4. Every live result is recorded per agent, scenario and policy in `docs/live-evidence.md`; only actually observed results are promoted. Vendor documentation is never labelled a live tenant measurement.
5. Existing tests, UI checks, `npm run build` and independent review run before merge. Deployment then uses the owner's explicit coding-agents-only approval and preserves the lab's configured Real mode.

## Unhappy paths (each needs a check too)

- An unsupported hook event stays "no hook event"; it must not be inferred from another agent.
- A missing tool, stale documentation or inconclusive source must remain clearly stated.
- An unreachable/error gateway produces an inconclusive check, never a verified claim; `FailClosed` results identify lab policy separately from AI Guard.
- A fast response carrying another error or unrelated agent content is not evidence of a policy decision.
- A completed tool result is not prevention of the tool's original action; incomplete/missing certificate verification is explicit.

## Out of scope

- Tenant configuration, policy, application, key or agent-managed configuration writes.
- Brute-force/evasion tests, executing destructive commands, or credential insertion into real prompts.
- Claiming vendor managed deployment was tested unless specifically run in an isolated test configuration with owner approval.
- Changing this lab's existing shared settings fallback in this feature; tracked separately as a per-repo settings conformance item.

## Protected / must not break

- Zero executable destructive scenarios: all gateway scenarios are inert text; no real commands/files/MCP tools run.
- No credential, tenant endpoint/ID, real log contents or arbitrary customer text in a committed report.
- Per-channel agent limitations, simulated dialog rendering and Mock-vs-Live-vs-Real distinction.
- Vendored shared files remain untouched, UI stays dark/light and usable at 375px.

## Verification plan

Use public vendor documentation; no installed-client interoperability probes were available, so those claims remain untested. Direct read-only live gateway requests used the existing approved Real mode and synthetic inert calls. Record only status, mapped verdict, timing and policy. Run local tests because the Air is unavailable (`air-test` exit 3). Use Playwright through the proxy for desktop/phone screenshots. Hand the full diff to an independent reviewer. Deploy only this lab after the gates pass.

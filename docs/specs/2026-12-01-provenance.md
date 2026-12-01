# Provenance card spec (deck-number handoff, item A5)

**Status:** built   **Owner:** curtismu7   **Tier:** 1 (lab wording and one card; nothing deployed)

## Goal
The 2026-11-23 release deck says an agent-authored push can carry a trailer line, added by the proxy, that names the agent that wrote it. The lab shows nothing of this. Add one card (a "Provenance" tab) that shows an agent-authored `git push` passing the lab's mock proxy and picking up the trailer, the same push typed by the person getting none, and the gateway-unreachable case under the existing FailClosed toggle. Every product claim is "Ping release claim, UNVERIFIED on our tenant". Everything beyond the deck's one-line claim is lab-invented and labelled so.

## The three claims (wording is the lab's own)
1. Provenance: an agent-authored push can carry a proxy-added trailer line that identifies the agent that wrote it. Missing before this change.
2. Named identity: evaluation is attributed to the developer and the device (already in the lab, the `identity` claim); rules tell the person from the agent by process origin (missing before this change).
3. Availability: by default work continues when inspection is unavailable and the gap is recorded; a tenant can require refusal (FailClosed). Already in the lab (the `fail` claim); the card reuses the same toggle and the same gap list.

## Design (minimum)
- `server/src/provenance.js`: a pure function `provenancePush({ scenario, cast, down, failClosed })` and `runProvenance(...)` which also records the gap in the workspace. No I/O, no outbound call, mock only (`source: "mock"` in the answer, in every mode).
- Data in `server/src/data.js`: two scenarios (`agent-push`, `person-push`), the invented agent name `aurora-coder`, the invented trailer key `Agent-Provenance`, the lab-invented and not-modelled lists, two new claims, one talk-track entry.
- `POST /api/provenance` `{ scenario, down, config, vertical }` (config validated like `/api/evaluate`; `config.FailClosed` is the existing toggle). Answers `{ source, scenario, ..., steps, gap }`.
- `story.provenance` carries the card's data; web tab `Provenance` (`ProvenanceTab.jsx`) with a scenario picker, the two existing toggles, the five numbered steps, the pane showing what the remote receives, the shared gap list.

## Acceptance criteria (each is a test or a browser check)
1. Agent push, inspection available: the answer has trailer `Agent-Provenance: aurora-coder`, the remote-received message ends with that line, process origin `agent-process`, no gap. (server test, hand-written expected)
2. Person push, inspection available: no trailer, message unchanged, origin `person-shell`, no gap.
3. Agent push, gateway unreachable, FailClosed false: the push continues, no trailer (it could not be added), a gap is recorded (`proceeded`) and shows in `GET /api/gaps`.
4. Agent push, gateway unreachable, FailClosed true: refused, nothing received by the remote, a gap recorded (`refused`).
5. The same two unreachable cases for the person's push (one rule, lab-invented).
6. Claims list is the nine ids in the new order; talk track doc is not drifted; content pack validates and lists the new card.
7. The invented trailer never uses the forbidden credit forms: `scripts/check-no-ai-attribution.sh` stays at 0 files and 0 commits; no file, test or fixture contains them.
8. Story text names no non-reserved host (`.example` only) and not the word "door" (existing story test, all four verticals).
9. Browser (1600px and 375px, dark and light): empty state before the first run, both scenarios, both toggles, a long brand and developer name from `customer.config.json`; no horizontal scroll; no purple.

## Unhappy paths
- Unknown scenario id, scenario not a string, non-object body: 400 with a fixed code (`unknown_scenario`, `bad_request`); nothing recorded.
- `down` not a boolean: treated as false only when absent; a non-boolean is `bad_request` (the Evaluate route treats `down === true` only; this route is stricter because the answer differs).
- Invalid config: 400 `bad_config` like `/api/evaluate`.
- Bad workspace id: 400 `bad_workspace` before any state.
- Repeated request: each run adds one gap row when down (same as Gateway down); Reset clears them.
- Hostile text in `vertical` or the cast overrides: masked by the existing response mask; the vertical is a whitelist.
- Dependency down: this is the card's own third case (fail open by default, FailClosed refuses).

## Lab-invented (labelled on the card and in the README)
The agent name, the trailer key and its "Key: value" line form, that the line is shown on the tip commit message, the process-origin names and the rule that reads them, the reason codes, that the agent reports its own name and the lab does not verify it, that the person's push meets the same failure policy, that the card reads only `FailClosed` from the config.

## Not modelled (open questions, listed on the card and in the README)
The real trailer format (which key, on each commit or on the push, rewritten commit or a note); how a proxy adds a line without changing commit ids or breaking signed commits; how the real product tells agent from person; whether the agent name is verified; whether provenance reaches the audit trail or a SIEM; Live and Real modes (the card is the lab's own mock proxy in every mode).

## Out of scope
No real git, no real remote, no writing of any file or hook configuration, no Live hook path, no Real path, no change to the six agents' shapes, the mock table or any vendored file. No run-observability panel (the card is not an engine run and begins no run record).

## Protected / must not break
Loopback only, zero outbound (netguard tests), masking edge, route table 405, no configuration write test, the mock table drift check, vendored pins, UI standard (shared stylesheet untouched, tokens only).

## Verification plan
Air: `npm test` before and after (real counts), `npm run doctor`, `check-no-ai-attribution.sh`, `check-css.sh`, red-green on the new tests (revert the engine, tests fail). Browser: Playwright against a local server with HOME and STANDALONE_ENV isolated, `source: mock` checked in the answers. Independent reviewer on the diff. No deploy; one PR, not merged.

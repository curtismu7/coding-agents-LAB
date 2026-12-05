# evidence: sequence view, movie reel, step detail and actor card

The shared evidence screens for every -LAB that draws a token chain. Ported from AI-DEMO2's SequenceReelDiagram, TokenChainNodeRail / TokenChainFilmstrip and StepDetailPanel, restyled to the Ping UI standard (owner decision 2026-11-08: port, then restyle; vendored, never imported across repos). First vendored in customer-agent-LAB (`web/src/evidence/`, commit 66d14d2).

They draw `demo-hop/1` hops (see `../hop-detail/README.md`): the server enriches each hop with the shared hop catalog, and these screens only display what the server sent. Mock keeps MOCK tokens raw for teaching; Real redacts on the server.

## Use

Copy every file in this folder into `web/src/evidence/` unchanged. Needs React 18, the shared `standalone-ui.css` (the `--lane-*` tokens and the base tokens) and the vendored shared JSON pane at `web/src/components/JsonPane.jsx` (Rule 24: the step detail shows a hop's request, response and claim objects through it, and decodes tokens under it, Rule 24b). Import path is `../components/JsonPane.jsx`; no lab edits it.

```jsx
import SequenceView from "./evidence/SequenceView";
import MovieReel from "./evidence/MovieReel";
import StepDetailPanel from "./evidence/StepDetailPanel";

<SequenceView hops={run.hops} selected={n} onSelect={setN} />
<MovieReel hops={run.hops} selected={n} onSelect={setN} />
<StepDetailPanel hops={run.hops} selected={n} onSelect={setN} onClose={() => setN(null)} />
{/* Optional: hot selects the JSON claims; JsonView supplies the lab's vendored JsonPane. */}
```

`StepDetailPanel` accepts optional `hot` (JSON claims to emphasize) and `JsonView` (the lab's JsonPane component) props. `onFullScreen` is supplied by `agent-run/EvidenceColumn`, not a lab.

## Recorded API calls (criterion 19)

`calls.js` derives only a hop's existing `request` and `response`. `CallLine.jsx` is used by this folder's step detail, Sequence and movie reel, and by `agent-run/EvidenceColumn` and its tool row. Full lines have method/full URL, tool, answer status and redacted headers; compact Sequence/reel lines use method/path, and their frame still carries the recorded fact.

An answer hop has `answers: n`; otherwise only one outstanding prior reverse hop between the same two actors can pair, and a call has one answer: once paired (explicitly or by an earlier reverse hop) it is not paired again. Sequence and the reel show the hop's recorded `tool`, never a fixed `tools/call`; the Sequence line spans its arrow on one line and the whole call is the row's hover title. A name is secret when it contains Authorization, Cookie, secret, password, api key, private key, access key, `client_assertion` or `code_verifier`, unless it ends in a metadata word (`authorization_details`, `authorization_endpoint`, `client_assertion_type`, `..._supported`); recorded tokens stay readable. URL userinfo passwords and `Basic` credentials in any header are hidden; headers recorded as text are shown as text. `callFixes.test.jsx` holds these cases. No shared run-record table exists, so an API-call column there is N/A. `{}` shows **No API call** / **No recorded request**, with the hop's recorded fact when present. Unanswered holds say **No answer yet**. Text whose first line is an HTTP request shows that line; another text record is displayed as recorded, never interpreted. A missing pair never becomes a guessed request.

Secrets, keys, client secrets, cookies, passwords, private keys, authorization values and PKCE `code_verifier` become `<hidden>` in the line and request/response detail decoder. The same scrub covers object records recursively and textual HTTP, JSON, form and URL records, including serialized strings nested in an object or array. It does not blanket-hide recorded `access_token`, `actor_token` or `subject_token` values. HTTP status is shown only for a recorded integer from 100–599; missing or malformed values stay blank. 4xx text remains with danger/warn tone. `callLine.test.jsx` is independent from the other evidence tests; run it and the package tests before re-pinning.

Hops with `verdict: 'skip'` (steps not in this run) are hidden by default behind a "+N hops not in this run" button (`aria-expanded`); shown, they are drawn faint after every hop that ran. Arrow keys, slow mode and the step detail's Prev / Next never land on a hidden one. `SequenceView` also takes `castHops` (the whole run, so the actor lanes are drawn before the first hop and never move while hops arrive live) and `actorStrip={false}` (drops the actor chips above the diagram; the diagram's own lanes are the only actor display). Both default to the old behaviour.

All components are presentational and never fetch. Every actor tile, lifeline box, step row and reel frame is a button; arrow keys, Home and End move between steps; Escape closes the actor card and the step detail. The actor card is a `FloatingDialog` (`../floating-dialog/`): drag, resize or pop it out; vendor that folder next to this one. Every status is a word, never colour alone.

`evidence.test.jsx` and `fixtures.js` are the tests a copy must keep passing (vitest + Testing Library + jsdom). `evidence.sha256` pins every copied file; regenerate it with the `Re-pin:` command on its first line. Text uses the `--fs-*` scale and retains a 13px floor when the evidence zoom or text-size control is reduced. The sequence scrolls horizontally only; step detail and tool panes grow to their content.

## Not ported (yet)

Pop-out windows for the step detail and the reel (the actor card pops out), presenter mode, the legend, the reel's chain-view tabs (Tokens / MCP / Trust / Simple / Detailed / Demo Track), the Form/JSON payload toggle, "Inspect token claims" and "Show only this actor's steps". They depend on AI-DEMO2 services or modals and come in a later step.

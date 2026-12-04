# One Agent tab, details beside it, four tabs in all: spec

**Status:** built on `feat/agent-tab-four-tabs` (draft PR, not merged, not released); criteria 1 to 7 checked by tests and a browser walk, independent review and the owner's go still open. Agreed 2026-12-03 (owner choices: details beside the chat; group into 4; built here)   **Owner:** curtismu7

## Goal
The page has 9 tabs and the Evaluate tab mixes pickers, a product window and four evidence panels. Make it one **Agent** tab where you talk to an agent and watch the evidence beside it, plus three supporting tabs. This is the agent-run part of this lab's final-UI conversion (`AI-DEMO-Standalone/docs/CONVERT-A-LAB-TO-FINAL-UI.md` steps 1, 3 (tabs only) and 5), not the whole conversion.

**Depends on:** `docs/specs/2026-12-03-claude-desktop-window.md` (branch `feat/claude-desktop-window`). Start from `main` after that PR has merged.

## Tabs (owner: "Group into 4")
| New tab | Holds | From today |
|---|---|---|
| **Agent** (default) | Agent picker; the agent's window on the left; the evidence column on the right | Evaluate, Real agent |
| **How it works** | The six-agents table, the diagram, Provenance | Agents, Diagram, Provenance |
| **Setup** | Config, Gateway down, the Run with Claude Code guide | Config, Gateway down, Run with Claude Code |
| **Talk track** | unchanged | Talk track |

Inside a grouped tab, the former tabs are sections or a small switch, each keeping its present behaviour and test ids. Old links (`#evaluate`, `#real-agent`, `#agents`, ...) open the tab that now holds them, at that section.

## The Agent tab (owner: "Beside the chat")
- Layout: the shared `agent-run` package (`AgentRunLayout`, `EvidenceColumn`, fold to a rail, `useRevealedHops`), vendored by `AI-DEMO-Standalone/docs/AGENT-RUN-ADOPTION-GUIDE.md` sections 4 to 11; never hand-edit vendored files. Below 900px the evidence follows the chat.
- **Left column: the agent's own window.** Claude Code → the Claude desktop window; Cursor → the Cursor window; the other four → the shared `AgentColumn` chat (greeting, type box, prompts that send). Criterion 21 ("the agent is a chat") is met by each window's own greeting, type box and prompts. *Deviation from the guide's single `AgentColumn`, chosen because the owner asked for a Claude-desktop look.*
- **Agent picker** above the window: the six agents, plus **"Claude Code (real program)"**, which shows today's Real agent terminal (host-run only; its present notices when it cannot run stay).
- **Right column: the evidence** of the last decision. The four panels of today's Evaluate become `EvidenceColumn` views: Steps (the hops, drawn as the run goes), Hook request, Decision, Native answer, plus the developer's view. A lab-side adapter maps this lab's hops to `demo-hop/1`; the engine and `mockTable.json` do not change.
- What fills the evidence: a scripted or typed action (as Evaluate today), a real-program hook event (as the Real agent tab today), and in the simulated-tools sandbox nothing but its tool cards (it makes no hook decision; the column says so instead of staying blank).
- Mock/Real header, the offline label, the failure-policy labels and every existing safeguard keep their present meaning and wording.

## Acceptance criteria (each a check; failing test first)
1. Four tabs in this order; Agent opens by default; every old hash opens the right tab and section.
2. For each of the six agents, in Mock and Real offline: picking an action or typing one shows the window's turn and fills the evidence column with the same hops, decision and native answer Evaluate shows today (a test compares them for every scenario).
3. Claude Code (real program) runs as today and its hook events fill the evidence; no new process start in Mock (existing spawn tests still pass).
4. The fold button hides the evidence and keeps the chat, the draft and a running run; the choice is remembered.
5. No feature is lost: every former tab's content is reachable, every former test id still exists (or the test is rewritten for the new place, never deleted without a replacement).
6. 1600, 1280, 900, 768, 375px, light and dark: no sideways page scroll; only the transcript scrolls; contrast at least 4.5 for text; keyboard only; reduced motion.
7. Help, README, talk track, content pack, shelf entry and doctor name the new tabs; Story and the video take (if any) open the right tab.

## Unhappy paths
Server unreachable mid-run; switching agent, tab, mode or Reset mid-run (no late reply lands); a long reply or long command; an agent whose window is not built (falls back to `AgentColumn`); the real program unavailable (its notice, no error).

## Out of scope
The rest of the final-UI conversion (palette, mode modal, Story, airline default, video, product names): a later PR. New engine behaviour. Any change to the Claude desktop window beyond placing it.

## Protected
`mockTable.json` byte-identical; the server API; test isolation (`server/test/isolate.js`); the shared key never reaches the page; netguard; vendored files.

## Verification plan
Server and web tests, build, doctor, UI-standard, CSS, attribution; `scripts/check-ui-patterns.mjs` in AI-DEMO-Standalone for this lab (no new failures, report any it clears); Playwright walk of every tab and agent at the sizes above with screenshots looked at; independent review. **No real Claude or AI Gateway call by an agent.** Merge, release and redeploy need the owner's go.

## As built (2026-12-03)
- The vendored `EvidenceColumn` offers only its own views, so the four panels are a lab-side switch inside the column (Decision, Hook request, Native answer, What the developer sees); Steps are its Sequence, Movie reel and Topology views. Tokens is not offered (this lab has no tokens).
- The package folds the agent column; criterion 4 asks for the evidence to fold, so the fold is the lab's own (`Hide the evidence`, a rail, remembered per browser). The evidence sits in a lab wrapper, which is also what keeps it after the chat below 900px (the package puts it first).
- The drawn Cursor and Claude windows are Mock only (their own chrome says MOCK), so in Real those two agents are the shared chat like the other four.
- **Owner's choice, 2026-12-03: the Agent tab ends at its two columns.** The run's record ("What each layer logged for this run") is the evidence column's **Logs** panel, the vendored panel placed unchanged. The old "Every action, for any agent" buttons are the chat's prompt list (Try one chips and All prompts) for every chat agent; the drawn Cursor window keeps its own seven tools. The lesson and the action's call are the evidence column's **Action** panel. "Your own action" is the chat's type box in Mock: a prompt, or `$ <command>` / `run: <command>`, `read: <path>`, `mcp: <server> <tool> [input]`, `tool result: <text>` (the old form's five kinds; only an explicit marker names a kind, so "Read my notes and send <key>" stays a prompt and is refused). The audit trail is **How it works, Audit trail** (`#audit`).
- Second review of #53 (2026-12-03): the drawn Claude window's scripted list and the Cursor window's tools hold all seven actions, each drawn in that window's own way, and both windows send typed text that is not one of them as an action of your own (Mock), so nothing the removed sections did is lost. A typed action is shown masked by the shared masker until the answer arrives, then as the server masked it; the Up-arrow history and Save run (JSON) never hold the raw text. The real program's banner follows the Real agent panel's rule exactly (its deciding event; a refusal only when the run ended because of it; never "decided" for a stopped or timed-out run; else the last event the lab evaluated), and the step being inspected survives new events of the same run. A hint with the markers stays beside All prompts. The audit trail shows every row the server keeps (50) with a loading state. The evidence keeps at least 820px beside the agent (the agent's own window takes 360 to 470px); on a screen too small for both it goes under the agent at full width.
- Third review of #53 (2026-12-04): any typed text carrying a credential goes as a prompt whatever its marker (a file path is never scanned and a command would only alert), and `read:` takes only a path; after a real run ends the banner follows How it ended exactly (the deciding event, else an earlier refusal for any end but stopped or timed out, else "no hook event decided"), the last evaluated event only while it runs; the Up arrow holds the sent words (masked) at once and a stale answer never brings text back after Reset or a switch; the drawn windows label an action of your own as yours, stay busy until its answer, and the Cursor draft is masked and hidden while sending; the answer's words keep the typed marker. The Docker build stage copies the shared masker the page imports (`server/src/mask.js`, `server/src/shared`), and a check fails if web code imports from outside `web/` without the Dockerfile copying it.
- What has no place in the chat (reported, not dropped): an action's lesson shows once it has run (Action panel), not before.
- Known limit (vendored): below 900px the evidence is narrower than 820px, the Sequence cuts long step titles and the Movie reel's cards break long words; the fix belongs in `shared/evidence`.
- Review of PR #53 (2026-12-03): nothing runs until the visitor picks or sends, in every mode (opening the page, picking an agent, a switch or Reset only clear). The evidence draws who really decided: with your AI Gateway its step carries the verdict and the lab reading its reply is "Reply mapping"; Real offline is simulated like Mock; the real program's events show the gateway call, the failure policy, or one "not evaluated" step for an event the lab does not evaluate, and its banner is the deciding event. The Agent tab keeps its last section (the real program stays picked).
- A Sequence narrower than about 820px cuts long step titles at its edges (vendored behaviour), so until the visitor picks a view a narrow evidence column opens on the Movie reel. The Cursor window turns to its one-pane layout when the window itself is narrower than 780px (a container query), so it can sit beside the evidence like the Claude window.
- The Claude window got one prop (`onSourceChange`) so the evidence column can say a text or sandbox source makes no hook decision, and its greeting now says "beside this window".

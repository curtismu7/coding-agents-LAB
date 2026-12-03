# One Agent tab, details beside it, four tabs in all: spec

**Status:** agreed (owner choices 2026-12-03: details beside the chat; group into 4; built here)   **Owner:** curtismu7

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

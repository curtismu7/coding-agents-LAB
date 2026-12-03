# Mock mode in a Cursor-style window: spec and handoff

**Status:** agreed, from the owner's words (2026-12-01): "coding agents should be both real (use claude CLI) and mock (using fake Cursor UI, which we already built in AI-DEMO2)", and "drop Live", "yes run offline labelled" and "keep local model" (the same day). Built: the Cursor window (merged), and on 2026-12-02 the sections "Live is dropped" and "Real has two states" (branch `feat/drop-live`). **Owner:** curtismu7. **Tier:** 2.

Written for: the building agent that does this alone. It is the Mock half. **The Real half is `docs/specs/2026-11-30-real-agents.md` and its handoff (branch `spec/real-agents`), already agreed and being built by another agent. Do not change that work, its branch or its worktrees.**

## Goal
- **Mock:** the page opens on a drawn, clearly simulated Cursor-style editor. The visitor picks one of the seven scenarios and watches the agent act inside that window, with the hook's answer appearing where Cursor would show it.
- **Real:** the same page runs the actual `claude` program (the other spec).
- The mode decides what the visitor sees first: Mock opens on Cursor, Real opens on Claude Code.

## What exists (read before building)
- **The Cursor-style page to port from:** AI-DEMO2 `demo_api_ui/src/pages/PrivilegeMcpClientPage.jsx` and `.css` (route `/privilege-mcp-client`, classes `cur-*`: title bar, sidebar, editor tabs, chat panel and composer, terminal, status bar). The smaller frame is `components/aiFootprintMocks/ChromeFrames.jsx`, "AI IDE (Cursor-shaped)".
- AI-DEMO2 is **read-only**: look at it, never edit it, never import from it, and copy no identifier, host, scope or door name. That page is about 5,400 lines and full of MCP and sign-in logic: **take the window's structure and proportions only**, and write it fresh on this lab's tokens.
- **In this lab:** `web/src/components/AgentWindow.jsx`; `AgentDialog` in `Bits.jsx` (today Cursor is one small notification card); `server/src/agents.js` `cursor` (events, request and answer shapes, what is documented and what is illustrative, `skin`, `dialog`); `server/src/mockTable.json` (every Mock answer); `EvaluateTab.jsx`.

## What to build
1. **`web/src/components/CursorWindow.jsx`**: title bar, activity bar and file tree, an editor tab with the file the scenario touches, the chat panel with the agent's turns, the terminal, the status bar. Used in **Mock**, and only when the chosen agent is Cursor.
2. **The scenario plays in it,** from the Mock answer the server already returns: the request in the chat, the tool call, then the hook's answer **in Cursor's own place for it** (a refusal in the chat, an ask as Allow and Reject, a terminal line that never runs). No new endpoint, no new decision logic.
3. **Mock opens on Cursor;** Real opens on Claude Code. A link to a chosen agent still wins. The other five agents keep their present windows.
4. **Labels:** a "Simulated Cursor window" chip always visible inside the window, and the line "Drawn by this lab. Not a product screenshot." No Cursor logo or artwork.

## Acceptance criteria (each is a check; failing test first)
1. A fresh visit in Mock shows `data-testid="cursor-window"` with the simulated chip visible; AirGuard Airlines is visible on the page.
2. Each of the seven scenarios, run in the window, shows the outcome `mockTable.json` holds for Cursor: deny, ask, allow, alert, observe-only. A test reads the table and compares; no outcome is written in the component.
3. "No hook event" and "observe only" are shown as that. The window never shows a block the table does not contain.
4. Allow and Reject in an ask are drawn only: pressing one says what Cursor would do and sends nothing.
5. **Mock starts no process and makes no new request**: a server test counts spawns (0), a web test lists the requests. `mockTable.json` is byte-identical.
6. Outside Mock the Cursor window never appears as if it were real: Cursor stays the labelled simulated card (the real-agents spec keeps Cursor simulated).
7. Switching mode, agent, vertical or Reset mid-play stops the play and leaves no half-drawn state.
8. Every string goes through the existing mask and `visible()`; the corpus sweep covers the new window.
9. 1600, 1280, 900, 768 and 375px, light and dark: no sideways page scroll (below 900px: chat first, then the editor and terminal as tabs). Keyboard only. Reduced motion shows the end state. A 40-character brand and a long command wrap.
10. `npm test`, `npm run build`, `npm run doctor`, content pack and talk track unchanged or regenerated; Playwright run with the screenshots looked at.

## Unhappy paths (each needs a check)
Server unreachable while playing; a scenario with no Cursor event; a saved agent id that no longer exists; a second scenario started before the first ends; presenter mode; a very long tool result.

## Out of scope
Anything in the real-agents spec; a Cursor-style window for other agents; a real editor, terminal or file tree; running Cursor; the new-UI conversion of this lab (it comes later by `docs/NEW-UI-1-ONE-APP.md` and keeps this window as lab content).

## Rules
Own worktree and branch from `origin/main` (`feat/mock-cursor-ui`), explicit staging, never force-push, never merge, GitHub account curtismu7 only, no AI attribution. App CSS tokens only: the window's dark surfaces are named tokens beside the present `--skin-*`, text at least 13px, no side stripe over 1px. No new package. Never touch the owner's container or port 7150; test on 7151 to 7199 with no `.env`, `STANDALONE_ENV=/nonexistent/none` and `HOME` in a temp folder.

**Collision:** PR #37 (`feat/coding-agents-provenance`) is open on this lab: check its files first. The real-agents work edits `App.jsx`, `EvaluateTab.jsx` and the run page. Keep this in new files where you can. If that branch has merged, start from the new `main`; if it is open, list the files you both touch in the PR and let the owner choose the order.

## Live is dropped (owner, 2026-12-01)
The modes become **Mock and Real**. This is a **second PR, `feat/drop-live`, after the Cursor window and after the real-agents work has merged**, because it edits the same files. Do not start it earlier.

What Live does today and where it goes:
| Today, only in Live | After |
|---|---|
| The visitor types an action of their own | **Kept, in Mock.** The same rules (`detect.js`, `evaluation.js`) judge it in the server's own process, labelled "judged by this lab's rules, not from the table". It starts no process and never reaches a real agent |
| The hook script `hooks/lab-hook.mjs` is run for each evaluation | **Kept, in Real:** it is the hook the real `claude` runs. `/api/hook` stays |
| Real agents can run without the AI Gateway (real-agents spec, "Live and Real") | **Kept, in Real, as "Real, offline"** (next section). The real-agents spec was written before this decision: its builder must be told |
| `CODING_AGENTS_LAB_MODE=live`, a saved `live` in the browser, `mode=live` in a request | Opens Mock, with one plain line saying Live is gone. `mode=live` in an API call is `400 bad_mode`. Never silently Real |

Checks (failing test first): `/api/info` lists `mock` and `real`; the header shows two; the word Live is nowhere on the page, in the README, the talk track, the help or the content pack; each row above; run records saved as `live` are not shown as `real`; every test that used Live is rewritten for the mode that keeps the behaviour, none is deleted without its replacement; the corpus sweep still covers the typed action.

**A trap to fix in the same PR (found 2026-12-01 in `App.jsx`, `switchSource`).** Choosing Real in the header sets the page's mode to `live` (`applyMode(source === "real" ? "live" : "mock")`) and saves that word. So the header's Real runs the local hook and never calls the AI Gateway, and the engine's own `real` path in `service.js` is not what the visitor gets. Removing `live` without changing this line breaks the Real button. After: the header's Real sends `mode: "real"`. Because an old saved `live` may have come from the Real button or from Live, it opens Mock either way, with the line. Test first: choose Real in the header, run a scenario, and the request body says `real`.

## Real has two states (owner, 2026-12-01)
The program is the same actual `claude`, and its model is the same **scripted local model** (real-agents spec, D1 to D4: nothing goes to Anthropic). Only who answers the hook differs:

| Gateway settings | State | Who answers the hook | Label, always visible beside the run and in its saved record |
|---|---|---|---|
| URL and bearer both set | **Real** | Your AI Gateway | "Decided by your AI Gateway" |
| Neither set | **Real, offline** | This lab's rules, in the server's own process | "Offline: decided by this lab's rules, not your AI Gateway" |
| Only one set | Does not run | Nobody | Names the missing setting (never its value) |

**Offline is chosen from the settings before the run, never from a failure.** With both set, a gateway that is down, slow, refuses the bearer or answers badly follows the existing FailClosed rules and shows the gap. It never falls back to the lab's rules: that would show a decision your gateway did not make.

Where this replaces the real-agents spec (everything else in it stands):
- **Criterion 2:** the scenario matrix runs in Real, offline.
- **Criterion 3:** "with either unset, the run button is disabled and no process is started" now holds only when one is set. `POST /api/mode` with `real` is refused 409 only then; with neither set it is accepted, and `/api/mode` and `/api/info` say which state Real is in.
- **Criterion 5:** an offline run records **0** connections outside loopback, from the server too.
- **Criterion 6 and the gateway-down cases:** "Live and Real" reads "Real, offline and Real".
- If the state changes after the page loaded (the lab was restarted with new settings), the run uses the server's state and the page shows that one.

**Run records:** an offline run is never stored or shown as a gateway answer. `runObs.js` writes the gateway layer as "not called: offline", its rows are the lab's own computations (today's `simulated` rows, as Live has now), and the run is never counted as `source: real`. The vendored run-observability files do not change.

**Simulated agents in Real:** they keep their simulated label in both states, and offline they carry the offline label too.

Checks (failing test first): one per row of the table; both set and the gateway unreachable, with FailClosed off and on (no lab decision in either); a bearer the gateway refuses; offline run record; the label in the page, the presenter view and the saved run; a mutation that turns a gateway failure into offline makes a test fail. Mock still starts no process.

**Build order:** the real-agents builder builds Real with both states from the start. `feat/drop-live` then only removes the Live word and its leftovers.

## Questions for the owner
None open. Both were answered on 2026-12-01: run offline, labelled; keep the local model. A new question is written BLOCKED, never decided.

## Kickoff prompt
```
Build the Mock Cursor window for coding-agents-LAB. In curtismu7/coding-agents-LAB, on main, read docs/specs/2026-12-01-mock-cursor-ui.md and follow it. Build the Cursor window only: "Live is dropped" and "Real has two states" are other PRs. Do not touch the real-agents work (branch spec/real-agents, feat/real-agents-*).
You cannot ask questions: write BLOCKED with the question and continue.
GitHub account curtismu7 only, no AI attribution, own worktree, explicit staging, never force-push, Mock only, never merge. Tests first. Open a draft PR and report: PR link, test counts, BLOCKED questions, the command and URL to see it.
```

# Claude desktop window spec

**Status:** built on branch `feat/claude-desktop-window` (draft PR; 2026-12-03). Every acceptance criterion and unhappy path checked locally, in tests and in a browser with faked model replies (see "As built"). NOT yet done: an independent review of the diff, a run against the real Claude API (needs the owner's go), merge, release, redeploy.   **Owner:** curtismu7 (layout and follow-ups chosen by the owner, 2026-12-03)

## Goal
The Claude terminal in Evaluate (Mock, agent Claude Code) is redrawn as a desktop chat window drawn by this lab: chat in the middle, tool and approval cards inside it, the virtual project in a side panel. The visitor can reply to Claude, up to a cap.

## Layout (owner: "Chat plus files")
- Title bar: "Claude Code (drawn by this lab)". Always visible in the window: "Drawn by this lab. Not a product screenshot." No Anthropic or Claude logo, mark or artwork (including look-alike star glyphs). Look at `CursorWindow.jsx` for the house pattern.
- Left rail: "New task" and the three reply sources: Scripted · offline (default), Claude API · text only, Real Claude · simulated tools. Configured / not-configured state is shown.
- Middle: the conversation and, docked under it, the composer (type box and Send) with the consent tick for paid sources.
- Right: the virtual project (file tabs, contents, edit), for the simulated-tools source only. For the other sources it says there are no files, or is hidden.
- Below 900px: one column. Rail on top, then chat, then files.

## Chat behaviour (final UI standard, criterion 21: the agent is a chat)
- A greeting before the first turn, a type box with Send, prompts to pick, and the visitor's own words as the turn.
- Scripted: picking a prompt sends it at once (free: the existing Mock hook evaluation, no model). Behaviour otherwise as today.
- Paid sources: picking a prompt only fills the box. Nothing paid is ever sent without a fresh consent tick and Send. This is a deliberate difference from criterion 21's "chips send at once".
- Tool cards and the write approval card keep their present rules (a write names the file and whether it exists; nothing changes before Approve).

## Follow-ups (owner: "Yes, capped")
- Simulated tools: after a reply in words, the composer stays and the visitor can reply. While tool cards are open or results unsent, there is no free text.
- At most **8 paid submissions per task** (was 3), each with its own consent. The page shows how many are used. At the cap the composer is replaced by a notice and Reset.
- Server (`claudeAgent.js`): accepts up to 8 user turns (odd length up to 15). A user turn after the first is EITHER the tool results matching the previous assistant turn's tool calls exactly, OR, only when the previous assistant turn had no tool calls, a non-empty string of at most 4000 characters. Everything else is refused as today. The request size limit rises to 100000 characters and the route's body limit to match; over it the answer says to start a new task. Unchanged: one request in flight (shared with text chat), 24 attempts per workspace per hour, 4096 output tokens, no retry or redirect, fixed endpoint.
- Text only source: its own limits are unchanged.

## Acceptance criteria (each a runnable check; failing test first)
1. Evaluate, Mock, Claude Code shows the window (`data-testid="claude-window"`) with the drawn-by-this-lab line; the terminal is gone. Cursor and the other agents are unchanged.
2. A task can go: prompt, read, results, write, approve, results, reply in words, follow-up text, reply. The browser's requests all pass `validateAgentInput`.
3. The validator refuses: free text while tool calls are unanswered, a blank or over-long follow-up, a non-string follow-up (image or document blocks), 9 user turns, mismatched or extra tool results, a request over the size limit.
4. The 8th submission is the last; no 9th request leaves the page or is accepted by the server.
5. Consent clears after every send and after any change to a file or card; no paid request without it (including from prompt chips).
6. Header Real, another agent, another tab, Reset or New task: the window's state is cleared or the window is gone, and a pending reply never appears afterwards.
7. 1600, 1280, 900, 768, 375px, light and dark: no sideways page scroll; only the transcript scrolls inside the window; text at least 13px; every field and button text has contrast of at least 4.5; keyboard only works; reduced motion respected.
8. Help, README, the "Run with Claude Code" guide, talk track and content pack say window, not terminal, where they mean this surface, and state the cap of 8. The Real agent tab (a real terminal) keeps its wording.

## Unhappy paths (each needs a check)
No API key (paid sources say so, Send disabled, Scripted works); upstream error, busy, rate limit, cut-off and too-large replies (message shown, conversation and draft kept, no automatic retry); request too large; very long reply, long file name, long code line (wrap or scroll inside their box); double click on Send; switching reply source mid-task (conversation discarded, as today).

## Out of scope
The Real agent tab, the Cursor window, other agents, the new-UI conversion of this lab, persisting conversations, streaming, more tools, any real filesystem or shell, a model picker.

## Protected / must not break
Server-held key never reaches the page or a child process; Mock/Real header meaning; netguard; test isolation (`server/test/isolate.js` first in every test file); vendored files; `mockTable.json` unchanged.

## Verification plan
Server and web tests, build, doctor, UI-standard, CSS and attribution checks; Playwright with model replies faked by request interception at the sizes above, screenshots looked at; independent review of the diff. **No real Claude or AI Gateway call by an agent.** A live run, merge, release and redeploy each need the owner's go.

## As built (differences and decisions to confirm)
- **Layout breakpoint is the window's own width, not the viewport's** (coordinator, 2026-12-03: the window will sit as a column of a split layout). The window is a CSS container: three columns (rail, chat, files) from 860px of window width, rail and chat only when the source has no files, one column below that down to about 300px. At a 900px viewport the window is about 838px wide, so it is already one column there; at 1280 it is three.
- **A submission is used when it was answered, or failed in a way that may have been paid for** (upstream error, cut-off, too-large reply, no answer at all). A request the lab itself turned away (400, 403, 405, 409, 413, 415, 429) is not counted. The server cannot count per task (history is browser-held); its hard bounds are 8 user turns per request, 24 attempts per workspace per hour and one request in flight.
- Over the size limit the server answers 413 `agent_too_large` (history over 100000 characters upstream, or the browser-held files over their own 100000) or 413 `too_large` with the same advice (body over 640 KB, or 320 KB for the text conversation), both "start a new task".
- Text-only source: history and draft survive a switch of source, as before; only the simulated-tools task is discarded.
- The only side panel that scrolls is a long file in the virtual project; the transcript is the one scroller in the chat, and in the one-column layout the page itself carries the rest.
- Outside the window: `.shell-nav` gets `flex-wrap: wrap`, because 9 tabs overflowed the page sideways between 600 and about 1000px (a page scroll at 900 and 768 that existed before this change and broke criterion 7).

### Changes after the independent review of PR #51 (2026-12-03)
- **A process-wide cap** of 60 paid sends per rolling hour, for the tool loop and the text chat together (`server/src/claudeBudget.js`, one budget made in `createApp` and shared like the in-flight lock). It is keyed on nothing a caller chooses and nothing clears it (not X-Workspace, not Reset); the per-workspace limits (24 tool, 40 text) stay. Answer: 429 `claude_process_limit`.
- **Signed history.** Every reply carries `tag`, an HMAC-SHA256 over its content (text blocks, and tool requests by id, name, path and content) under a random per-process key that is never logged, returned or exported. A model turn in a later request needs its tag: an invented turn, an altered text or tool input, a missing tag, a tag from another reply or from another process is `400 agent_history_unrecognised`. A user turn with a tag is a bad shape. The 8-user-turn cap is therefore enforced by the server, not only the page. A restart ends open tasks: the page shows the server's message and a "Start a new task" button. The tag is exempt from the response mask (which would mangle it); everything else in the reply is still masked, and the reply is signed in the form the mask leaves it.
- **The 100000-character limit counts only the history that goes upstream.** The browser-held files are bounded on their own: 40 files, 6000 characters each, 100000 together. The route body limit is 256 KB.
- **The body limit and the 413 advice follow the router's own spelling rules** (case, trailing slash), through one `routeOf` helper; this also fixes `/api/hook/`.
- The page counts a submission refused by the lab (including `agent_history_unrecognised`) as not used.

### Changes after the second review of PR #51 (2026-12-03)
- **Tags are bound to the history.** A tag commits to the reply, to the user turn it answered and to the tag of the reply before it (so to the whole history up to it), under the same per-process key; the source's name is in every tag. A genuine reply cannot be moved, repeated, taken from another task, or kept after an earlier user turn or tool result is edited: all `400 agent_history_unrecognised`. The first version signed a reply's own blocks only, so one reply could be reused at every position. New code: `server/src/claudeSign.js`, shared by both sources.
- **The text-only source is signed the same way**; a tag from the other source is no use. The page shows the server's message and a "Start a new task" button.
- **Body limits count bytes, the character limits count characters**: a tool task may be 100000 + 100000 characters, at worst three bytes each, so its route limit is 640 KB. A 413 carries the "start a new task" advice. A non-ASCII task inside the limits is no longer refused.

### Changes after the third review of PR #51 (2026-12-03): the text chat is a whole-history source, like the tool task
- **No sliding window, no starting tag.** The first signed text chat sent a window of its last three exchanges and named the tag of the reply that fell off it in an extra request field. That let a caller get a reply signed in a short window and replay it in a full history it was never produced in. The field is gone (it is now an unknown field, `400 bad_messages`) and so is the window: the page sends the whole conversation from its first turn every time, checked from an empty root exactly as the tool task is.
- **The text chat's limits are now the tool task's**: at most 8 user turns (15 messages, each at most 4000 characters), at most 100000 characters of history counted as JSON length (so an escaped character counts as sent upstream), one request in flight, the shared per-workspace and process budgets. The page counts submissions the way the tool source does (answered, or failed in a way that may have been paid for) and at the 8th shows the cap notice and "Reset task". This changes the text source's earlier limit of 16000 characters over 8 messages; the spec said its limits stay unchanged, and they could not (a window cannot be verified).
- **A signed reply is always valid history.** A reply is cut to the 4000-character turn limit with the same visible note as the tool source's, and an empty reply is never signed (the answer is the generic upstream error). The page offers "Start a new task" on `bad_messages` and `chat_too_large` as well as on `chat_history_unrecognised`.
- The text chat's body limit is 320 KB (three bytes for each of the 100000 counted characters).

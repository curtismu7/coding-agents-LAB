# Handoff: real coding agents in the Coding Agents LAB (2026-11-30)

Written for: the building agent (any model) that implements this, one PR at a time. The owner decides; you do not merge, deploy, rebuild the shelf or run Real mode against the tenant without the owner's go in the conversation.

## Read first
1. `docs/specs/2026-11-30-real-agents.md`: the agreed spec (goal, 8 acceptance criteria, unhappy paths, out of scope). It is the contract; walk its criteria at the end and paste the evidence beside each.
2. The lab's `CLAUDE.md` (rules that bite: no filesystem writes, loopback-only, masking, vendored files never edited, ports 7150 to 7199).
3. `hooks/lab-hook.mjs` (the hook you will reuse unchanged), `server/src/aiguard.js` (the one allowed outbound call, Real mode), `server/src/agents.js` (documented vs illustrative shapes), `server/src/runObs.js`.
4. The owner's Agent-run UI standard (sections 12 and 14) before touching the page.

## Decisions already made (do not reopen)
- Real agents run in **Live and Real**; **Mock never spawns anything** and `mockTable.json` does not change.
- The agent's model is a **scripted stand-in on loopback**; nothing goes to Anthropic or OpenAI.
- Real mode: only the hook decision calls the real AI Gateway, from the **server** process via `aiguard.js`, never from the child.
- **First PR: `claude` only.** Codex is a second PR on the same stub. Cursor, Copilot, Gemini, Antigravity stay simulated and labelled.
- **Phase 1 = the agent's `stream-json` events drawn in the existing agent skin.** The real terminal (pty + xterm.js) is a later decision, not in this PR.
- **The CLIs go in the Docker image at pinned versions** so the shelf tile works; host-run uses the host's CLIs. Adding the packages needs the vetting note below approved by the owner first.

## Order of work (stop at each gate and report)
0. **Spike** (`scripts/spike-claude.mjs`): stub model + `claude -p` with a per-run settings file; passes only if the hook fires exactly once with a `PreToolUse` event and the tripwire saw 0 non-loopback connections. If it cannot pass, **stop and tell the owner what failed**; do not build further. Facts to start from, checked 2026-11-30: `claude` is 2.1.319 and takes `--settings <file-or-json>`, `--setting-sources`, `-p`, `--output-format stream-json`, `--permission-mode`, `--no-session-persistence`, `--mcp-config` with `--strict-mcp-config`. **`--bare` skips hooks: do not use it.** Still to find out in the spike and write down: the env names that turn off telemetry, auto-update and non-essential traffic; how to use a dummy API key with a custom base URL without an OAuth login; whether `-p` mode resolves a hook "ask" and how; the wire the agent needs from the stub (streaming `/v1/messages`, plus any side requests such as token counting or a title call).
1. Stub model, run directory, runner, `POST /api/real-agent/run`, tripwire proxy, env allowlist, the sweep, the one-at-a-time rule, the 60 s kill. Tests: criteria 2, 4 and 5.
2. Real-mode decision source (criterion 3) and the page (criterion 6), with a Playwright run and a screenshot you look at.
3. **Docker image.** Before adding `@anthropic-ai/claude-code` to the Dockerfile: write a vetting note for the owner (why, who maintains it, licence terms for redistributing it inside an image you will not publish, version to pin, known advisories, image size) and **wait for the owner's yes**. Then pin, build, and prove a run inside the container.
4. `npm run doctor` runs the spike; extend the corpus sweep to the new endpoint (criterion 8); update the two "no filesystem write" pins to exactly the run directory.

## Update 2026-11-30 (round 2): step 0 passed; new order
Step 0 passed (commit 2fa856a on `feat/real-agents-spike`). Merge `spec/real-agents` into your branch to get the round-2 decisions in the spec. Order from here:
- **1a Headless runner:** stub model, run directory, runner, `POST /api/real-agent/run`, tripwire, env allowlist, sweep, one-at-a-time, 60 s kill; tests for criteria 2, 4 (read-only stat of the real config folders allowed in this test only) and 5. Headless asks show as refusals in the test matrix.
- **1b Terminal spike (no dependencies):** prove interactive `claude` under a pty with the stub (use a stdlib pty such as python3 `pty` or `script` for the spike only): per-run config that skips folder-trust, onboarding and the custom-key approval; send keys; a hook **ask** shows Claude Code's own dialog; capture the screen text as evidence.
- **1c Vetting note, then STOP for the owner's yes:** which pty library (for example `node-pty`, a python3 bridge, or other), which terminal widget (`xterm.js`), versions to pin, licence, maintainer, advisories, Node 26 compatibility, image size, and what the Docker image needs. Add no dependency before the owner says yes. *(Answered: the owner approved the two xterm packages and the python3 bridge on 2026-11-30; see the Decision section of the VETTING note.)*
- Then the page, Docker image and doctor steps as listed above (2 to 4), with the terminal as the main view.

## Hard rules for you
- Work only in your own git worktree on its own branch (`git worktree add ../coding-agents-LAB-wt/<name> -b <branch> origin/main`); never edit the shared checkout; stage files by name, never `git add -A`; one logical unit per PR.
- GitHub account is `curtismu7` (`gh auth status | grep Active`). **No AI attribution** anywhere: no "Generated with" line, no Co-Authored-By trailer.
- Never read, write or run anything against `~/.claude`, `~/.codex`, `~/Library/Application Support/ClaudeCode` or `/etc/claude-code`. The child runs with `CLAUDE_CONFIG_DIR` and `HOME` set to the run directory and an explicit environment; it must not inherit the AI Gateway bearer or anything from `~/Development/.env`.
- Scripted commands touch only paths inside the run directory and `.invalid` hosts; a test enforces it. No free-typed text ever reaches a real agent.
- Never print a credential. If you create or find one, tell the owner to save it in Bitwarden (item, user, where it lives) without showing the value.
- Tests need the real CLIs, so run them on this Mac, not the Air (`air-test` syncs only tracked files and the Air may lack `claude`); say so in the PR. Do not kill processes by port; do not touch the OrbStack engine.
- Real-mode checks need `CODING_AGENTS_LAB_AIGATEWAY_URL` and `..._BEARER` in `~/Development/.env`. If absent, report "Real not run"; do not invent values.
- Ask the owner before deploying, merging, rebuilding the shelf, bumping the pin in `AI-DEMO-Standalone`, or running Real mode against the live gateway. Ask before adopting any worktree that is not yours.
- Never-repeat lesson to add to the lab's `CLAUDE.md` when you learn it, one line each.

## Done means
Each acceptance criterion of the spec has pasted evidence beside it, the spec Status is set to `built` then `verified`, an independent `/code-review` of the diff has been run (the reviewer gets the diff, not your summary), and the owner has said go.

## Paste-ready kickoff prompt
> You are the building agent for the Coding Agents LAB real-agents work. Read `/Users/cmuir/Development/coding-agents-LAB-wt/real-agents/docs/specs/2026-11-30-real-agents-HANDOFF.md` and `.../2026-11-30-real-agents.md` (read only; they are on branch `spec/real-agents` of `curtismu7/coding-agents-LAB`, also at that local path), check your skills list and use any that apply, make your own worktree on a new branch from `origin/main`, and do step 0 (the spike) only. Report the spike result, including what you had to find out, before building anything else. No AI attribution in commits or PRs; GitHub account `curtismu7`; never touch `~/.claude` or `~/.codex`.

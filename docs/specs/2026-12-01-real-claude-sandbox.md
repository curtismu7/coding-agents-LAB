# Real Claude with a virtual coding workspace spec

**Status:** agreed   **Owner:** curtismu7

## Goal
Let a presenter use the existing lab-drawn Claude Code terminal with genuine Claude API text and structured tool requests. A small lab runtime mediates those requests against a browser-held virtual project. A separate **Run with Claude Code** tab explains how the actual client differs and links to current vendor instructions.

## Acceptance criteria
1. The terminal retains **Scripted · offline** and **Claude API · external**, and adds **Real Claude · simulated tools**. Only the last source sends structured tools; the header's **Real = Privilege AI Gateway** meaning is unchanged.
2. Claude receives exactly three custom tools: `list_files`, `read_file`, and `write_file`. Tool results execute only against bounded, flat `sandbox:/` file names and supplied contents, never Node filesystem, child process, shell, repository, MCP, network, or tenant APIs.
3. `POST /api/claude-agent` accepts only bounded text/tool-turn messages, a bounded virtual workspace, current tool results, and `confirmExternal: true`. Missing workspace or consent returns 409/400 without any upstream call.
4. A successful model reply is `type: message`, role `assistant`, expected model, and bounded text/tool-use blocks only. Block text is masked before response; upstream diagnostics and credentials never leave the server. No thinking, server tools, streaming, redirects, or retries. An immediate Messages API tool block may carry exactly `caller: { type: "direct" }`; that metadata is stripped before the browser receives it, is rejected from visitor-supplied tool-result history, and no other caller shape is accepted.
5. A write never reaches the virtual project until its write card is confirmed. Tool results are held locally and sent on a later, separately confirmed API request; a task has at most three model calls and never continues automatically after the final allowed call.
6. Empty drafts, stale requests, invalid/blocked paths, duplicate tool ids/results, malformed arguments, unknown tools, missing keys, and upstream errors all yield bounded safe UI/results. Reset removes the browser conversation/workspace and its server throttle.
7. A new **Run with Claude Code** tab visibly distinguishes the API+lab harness from actual Claude Code, cites the vendor quickstart/how-it-works docs and Agent SDK option, and gives safe terminal steps without reading or writing any client settings.
8. Focused tests plus the repository gate use injected transports only. Real-browser checks verify desktop/mobile layout, genuine tool mediation, consent, reset, no audits/run records, and zero API calls using a mock transport. Live API verification waits for separate owner approval.
9. Existing key consolidation, fixed Anthropic endpoint, netguard exception, policy evaluation, scripted terminal, and public credential privacy continue to pass.

## Unhappy paths
- No shared key: status remains unconfigured; the scripted experience works and an API send returns `claude_not_configured` without contact.
- Invalid path or oversized content: a labelled simulated tool error, no disk access, and no fabricated successful result.
- Duplicate confirmation: UI disables the current in-flight send; no automatic retry.
- Upstream error/ignored unsupported block: no completed tool or final reply is claimed.
- Credential-shaped proposed write: the complete upstream reply is rejected without a tool action rather than masking code into a different program; valid code round-trips unchanged.
- Consent followed by a file or tool-result change: consent clears and the next send uses the new immutable snapshot. File editing and tool controls are disabled during an in-flight send.

## Out of scope
- Real filesystem or shell access, launching/installing/configuring Claude Code or Cursor, a real agent SDK dependency, arbitrary shell execution, persistent transcripts, autonomous unprompted submissions.
- Redefining global header Real mode, additional Privilege keys or policy behavior, and any live billable test without separate authorization.

## Verification plan
Run focused server/web tests, full `npm test`, doctor/build/drift/CSS checks, independent actual-diff review, and Playwright browser tests of both terminal and documentation tab. Do not use the MacBook Air. Do not rebuild/restart or publish without owner approval.

## Live verification record — 2026-12-02
With separate owner approval for each genuine billable request and synthetic virtual files only, `claude-haiku-4-5-20251001` returned HTTP 200 at the fixed endpoint. Its valid direct `read_file` block carried `caller: { type: "direct" }`, which exposed the initial strict-shape rejection; the mediator and browser-history regressions above now cover that. After remediation, one separately approved real-mediator request returned HTTP 200 with `stop_reason: tool_use` and one valid `read_file` request for `sandbox:/retry.js`. No tool action, write, real filesystem access, retry, public-container change or credential/model-body logging occurred. Subsequent offline regression and Chromium checks use mocked transport only.

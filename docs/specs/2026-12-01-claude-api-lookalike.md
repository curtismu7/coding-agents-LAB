# Claude API look-alike spec

**Status:** agreed, prototype extension **Owner:** curtismu7

## Goal
Give a presenter an interactive, lab-drawn Claude Code-shaped terminal whose replies can come from the real Claude Messages API. It demonstrates a text-only model conversation, not an installed client or native-client hook interoperability. The existing offline scripted lab and its policy outcomes are unchanged.

## Acceptance criteria (each one a runnable check)
1. Without a `CODING_AGENTS_LAB_CLAUDE_API_KEY`, `GET /api/claude-chat` reports `configured: false`; a send is 409 `claude_not_configured`; tests intercept all network attempts.
2. With an owner-supplied key and `{messages: [{role:"user", content:"..."}], confirmExternal: true}`, `POST /api/claude-chat` calls only `https://api.anthropic.com/v1/messages` using `x-api-key`, `anthropic-version: 2023-06-01`, default model `claude-haiku-4-5-20251001`, `max_tokens: 600`, no tools or server-side tools, stateless bounded history. Reply exposes only model text, model ID and stop reason, not the credential, request ID or arbitrary headers.
3. Without literal `confirmExternal: true`, the endpoint is 409 and calls no upstream. A user is told that prompts and earlier browser-held turns go to Anthropic; the terminal displays "lab-drawn" and "Claude API reply" and never claims an installed client, file/shell execution, an actual permission prompt or a policy decision.
4. History is accepted only as an array of at most eight alternating user/assistant text messages, each 1..4000 characters, total at most 16000 characters, last role user. No server-stored conversation; Reset is irrelevant to the browser's in-memory transcript.
5. A model credential stays write-only and never enters `res.json`, browser data, an exception message or a log. The endpoint has the same workspace, same-origin, size limit, output masking and fixed-error behavior as the rest of the lab.
6. The Evaluate tab's Claude Code option contains a selector for scripted versus API replies. The default is scripted, and a `Fill script` action runs the existing mock `claude-code` prompt evaluation. Model replies remain separate from hook verdicts and run-observability records.
7. Desktop (1440px) and mobile (375px) Playwright runs exercise empty, missing-confirmation and successful mocked-API states, inspect screenshots and console/page errors, and have no horizontal overflow.
8. Run the complete tests, build, doctor, CSS/shared-pin and existing conformance/reporting gates; record any inherited failure separately. Request an independent review. Do not merge or deploy without an explicit owner instruction.

## Unhappy paths (each needs a check too)
- Empty/missing/malformed history, roles, wrong final role and oversized payload: 400, no upstream call.
- Expired/revoked key or permission rejection: 502 `claude_upstream`, no upstream body echoed; the UI retains the draft.
- Timeout, connection refusal, DNS error, redirect and non-JSON response: one bounded-time attempt, 502 `claude_upstream`, no reconnect or redirect follow-up.
- Over-budget repeated requests: one process-wide in-flight request, at most 40 calls per workspace per rolling hour, 429 before upstream when exhausted; no hidden retries.
- API key in any input or output: shared masker applied; no raw key in transport errors, logging or test snapshots.

## Out of scope
No installed Claude Code, Agent SDK, shell, file, MCP, tool calling, model-generated hook verdicts, workspace reads/writes, server-stored conversation, custom upstream URL, streaming or user-supplied model selection. No new Privilege objects, SE deployment or real gateway claims.

## Protected / must not break
Offline scripted default, real/mock gateway toggle, per-workspace policy evaluation, masked responses, loopback bind/Host and same-origin behavior, current ports and the lab's no-files-writes constraint. Every existing netguard allowance stays; only `api.anthropic.com` is added when the owner configures the option. No unrelated UI conversion or `private/` change.

## Verification plan
Node tests against injected/mock transports and a real Express server; React tests for both terminal states. Full suite on Air unless unavailable. Final mocked-live Playwright via a test server and screenshots at both sizes. A real billable API call is optional, only with an owner-supplied key and explicit go-ahead. Before merge: independent diff review. Before local Shelf deployment: owner approval.

# Interactive Cursor mock supplement

**Status:** agreed **Owner:** the owner

This supplements the already agreed `2026-12-01-mock-cursor-ui.md`; that spec governs tab placement, window structure, existing-route reuse and verification.

## Goal
Make the Mock Cursor window interactive, not merely a scripted terminal: the visitor can type a prompt, receive a clearly scripted assistant reply and choose a tool whose existing Mock evaluation appears in the editor-shaped client.

## Acceptance criteria
1. In Mock, Evaluate opens a labelled Cursor-shaped editor with chat, prompt composer, scenario tool list, inert editor and terminal. In Real, the existing agent selector and evaluate flow are unchanged.
2. Text matching the selected scripted prompt is allowed up to the input maximum. It submits that selected scenario through `/api/evaluate` with `mode: "mock"`; mismatched free text receives an honest local scripted reply and starts no tool or request. No arbitrary NLP or model is implied.
3. Tool selection works independently, and all seven scenarios have the matrix's actual Cursor outcome, including observe-only MCP results. Hook request/response, verdict and findings remain inspectable below the window.
4. A denied prompt gets a refusal, not a normal assistant reply. A denied tool does not show a successful execution. An ask's Allow/Reject is defence-only and explicitly does not replay, execute or undo anything.
5. Only one run is active. Reset/abandoned requests leave a coherent empty or error state; typed text is retained on server failure. No new endpoint, process, decision engine or dependency.
6. Failing-first component tests cover the prompt composer, all outcomes, ask acknowledgement and errors. Server tests count no spawned process in Mock. Existing tests/build/doctor/drift/conformance/CI and actual-browser responsive checks all pass before review and merge.

## Unhappy paths and out of scope
The original spec's failure cases and exclusions apply. No real Cursor, LLM, real file tree, shell execution, MCP execution, native-client interoperability claim, configuration write or Real-mode hidden local-engine fallback. This is an editor-shaped simulation drawn by the lab.

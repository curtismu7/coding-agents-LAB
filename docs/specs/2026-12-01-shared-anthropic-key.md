# Shared Anthropic credential spec

**Status:** verified locally; local rebuild approved by owner   **Owner:** curtismu7

## Goal
Use the one owner-approved `ANTHROPIC_API_KEY` in the shared settings file for the optional browser-only Claude API terminal. Remove the redundant lab-specific credential setting without changing the fixed endpoint, consent, privacy, or network safeguards.

## Acceptance criteria
1. `readSharedSettings` accepts `ANTHROPIC_API_KEY`, `CODING_AGENTS_LAB_MODE`, and `CODING_AGENTS_LAB_CLAUDE_MODEL`; old `CODING_AGENTS_LAB_CLAUDE_API_KEY` and unrelated secrets stay out of the lab environment.
2. `claudeChatConfig` uses only `ANTHROPIC_API_KEY` as its credential and leaves the existing lab-specific model setting intact.
3. The shared `~/Development/.env` holds one active Anthropic API-key assignment. The old lab assignment is removed without printing either value.
4. Configuration status and upstream requests retain the current API: no key in status or responses, no tools or streaming, and an explicitly configured key allows only `api.anthropic.com`.
5. Focused configuration/settings tests and the local repository gate pass; no live Anthropic request is used for verification.

## Unhappy paths
- Missing or empty shared key leaves the lab scripted and offline, with `configured: false` and `claude_not_configured` on a confirmed send.
- A file containing only the retired lab key does not enable Claude API access or its network exception.
- An explicitly supplied environment value still wins over the shared file.

## Out of scope
- Migrating any other application's settings or changing Privilege virtual keys.
- Revoking a retired provider key, model changes, installed-client behavior, and live/billable API verification.
- Deployment, release, or parent submodule changes without separate owner approval.

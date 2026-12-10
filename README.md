# Coding Agents LAB

A simulation of "Coding Agents": inspection inside Claude Code, Cursor, Codex, Gemini CLI, GitHub Copilot and Antigravity, at the agent itself, through each agent's own hook interface.

Tier: Demo
Repo: https://github.com/curtismu7/coding-agents-LAB
Catalog: D102

**Tier: Demo.** Source: the Ping ID4AI Workforce H2 2026 deck, slide 49 (release 2026-11-02). Broader product claims remain **Ping release claims, UNVERIFIED on our tenant**. Mock is fully local, and so is Real when no AI Gateway is set (offline). Owner-run Real with both gateway settings calls the one configured gateway; a sanitized 2026-11-30 sweep of 42 synthetic combinations observed six recognizable policy blocks, one locally uncovered channel and 35 inconclusive replies. The gateway sweep tested no installed coding agent and no original tool action, and agent configuration is written only inside a real-agent run's throwaway folder, never in a person's own agent configuration. Two rules are narrowed by **"Claude Code (real program)"** on the Agent tab (below): in Real with an AI Gateway set, the lab's server makes the one AI Gateway call, and a real agent run writes only inside a throwaway folder under the OS temp directory (`coding-agents-lab-run-*`), deleted after the run. See [gateway evidence](docs/gateway-evidence.md).

## What is simulated

**Mock mode (default).** Everything runs offline in one process. The decision and the agent-native answer for each scripted action come from a table generated from the lab's own engine (`server/src/mockTable.json`; a doctor check and a test fail if it drifts). The "gateway", the policies and the detection are the lab's deterministic rules, which are lab-invented. The developer's identity and device come from a MOCK certificate subject.

**Real.** Who answers the agent's hook follows the settings, never a choice on the page or in a request:

| Gateway settings | State | Who answers the hook | Said beside every run and kept in its record |
|---|---|---|---|
| URL and bearer both set | Real | Your AI Gateway | "Decided by your AI Gateway" |
| Neither set | Real, offline | This lab's rules, in the server's own process | "Offline: decided by this lab's rules, not your AI Gateway" |
| Only one set | Does not run | Nobody | The reason names the missing setting, never a value |

With both set, a gateway that is down, slow, refuses the bearer or answers badly is the failure policy (FailClosed refuses, otherwise the action proceeds and a gap is recorded), never the lab's rules; the page then says "No verdict from your AI Gateway: the failure policy answered". Offline leaves nothing on the network. You type your own prompt, command, path, MCP call or tool result in **Mock**: the lab's rules judge it in the server's own process, it is labelled "judged by this lab's rules, not from the table", it starts no process and it never reaches a gateway or a real agent. The banner says which mode and state you are in.

What it shows, in four tabs (spec `docs/specs/2026-12-03-agent-tab-four-tabs.md`): **Agent** (the default: the agent picker, the agent's own window on the left and the evidence of its last hook decision beside it; items 2 and 9 below), **How it works** (Agents, Diagram, Provenance and the Audit trail, items 1, 4 and 6), **Setup** (Config, Gateway down and Run with Claude Code, items 3, 5 and 7) and **Talk track** (item 8). The old addresses (`#evaluate`, `#real-agent`, `#agents`, `#diagram`, `#provenance`, `#config`, `#gateway`, `#claude-code`, `#talk`) open the tab and section that hold them now.

1. **Agents.** The six agents: the machine-level managed configuration path each reads, the hook event for each kind of action, the request JSON the agent writes to the hook, and the native allow, deny or ask the hook prints. Every shape is tagged **documented** (public vendor documentation checked 2026-11-30) or **illustrative, UNVERIFIED** (the lab's example). A matrix shows where an agent's hook cannot refuse (GitHub Copilot's prompt hook), supplies no inspectable result text (Antigravity `PostToolUse`), or has no documented working ask (Codex; Gemini's v0.36.0 docs-versus-source discrepancy is stated). Antigravity documents `PreInvocation` prompt inspection; no native-client interoperability is claimed. Post-tool output replacement never undoes the completed tool action.
2. **Agent (was Evaluate).** Pick an agent: Claude Code and Cursor show the lab's drawn window in Mock, the other four (and those two in Real) a chat with a greeting, a type box and prompts that send. The evidence column beside it draws the hops of the last decision (Sequence, Movie reel, Topology), the decision banner and four panels (Decision, Hook request, Native answer, What the developer sees); Hide the evidence folds it to a rail and is remembered. Nothing runs until the visitor picks or sends. Every action is in the chat's prompt list (Try one, All prompts); in Mock the type box is your own action, judged by the lab's rules: a prompt, or `$ <command>` / `run: <command>`, `read: <path>`, `mcp: <server> <tool> [input]`, `tool result: <text>` (only with the marker, and `read:` only with a path; anything else is a prompt, and so is any text carrying a credential whatever its marker, so the secret-in-prompt rule refuses it). The drawn Claude and Cursor windows list all seven actions and judge typed text the same way. What you type is shown, remembered and saved only as the server masked it. The evidence column's panels also hold Action (the action and its lesson) and Logs (the run's record, rule 27). The audit trail is How it works, Audit trail. The Agent tab ends at its two columns (owner, 2026-12-03). Pick one of seven actions (a prompt carrying a credential, a destructive shell command, a chained command that sends data out, a read of a sensitive path, an MCP call to an unapproved server, a tool result carrying hidden instructions, an ordinary command) across four vertical packs (airlines, the default: PingAir Airlines, a fictional airline whose name comes from the family's shared brand file in `server/src/brand/`; finance, health, retail). A `customer.config.json` (copy `customer.config.example.json`) overrides the brand, account name and host; if yours still names an old brand such as AirGuard Airlines, delete its `brand` line, or the file, to get PingAir Airlines back. You see the request the hook gets, the evaluation (deny, ask or alert, with the rule and the reason), the native response and the same answer drawn as that agent's permission dialog, then the audit trail: who ran what on which laptop. The **lab-drawn Claude Code window** is a desktop chat window drawn by this lab, never a product screenshot: a left rail (New task and the three reply sources), the conversation with its type box docked under it, and the virtual project beside it for the simulated-tools source (below 860 px of window width it is one column). It defaults to **Scripted · offline**: pick a prompt, or type it, and the existing Mock prompt evaluation runs at once, free; typed words the lab cannot read back to a script are asked about and sent nowhere. On a paid source a prompt chip only fills the box: nothing paid is sent without a fresh consent tick and Send. Its opt-in **Claude API · text only** source is a separate, non-streaming text conversation through the server-side Messages proxy: every send requires fresh confirmation that the prompt and retained turns go to Anthropic, only `https://api.anthropic.com/v1/messages` can be called, and the key stays on the server. Replies are **AI-generated model text**, never hook verdicts, policy decisions, run-observability records or evidence of installed-client interoperability. No tools, shell, file or MCP access, streaming, custom upstream or user-selected model is provided. The separate **Real Claude · simulated tools** source uses real Claude text and tool requests in a small lab-built agent loop. Claude can request `list_files`, `read_file` or `write_file` only against a bounded browser-held virtual JavaScript project: names have the form `sandbox:/name` and are never host paths. Reading/listing is local and labelled; a write changes browser state only after separate approval. Every model submission requires fresh consent, and a task stops after eight paid submissions (a reply in words can be followed by your own words, each with its own consent; while tool cards are open or their results unsent there is no free text; the window shows how many are used, and at the cap the composer is replaced by a notice and Reset). A request carries at most 100,000 characters of history (the browser-held files are bounded separately); over either limit the answer says to start a new task, and so it does after a server restart, because the server only accepts a history made of replies it produced. There are no retries, shell commands, repository changes, real tests, persistent transcripts or Privilege policy verdicts. A proposal whose code looks credential-shaped is rejected rather than masked into a different program. This is not Claude Code or the Agent SDK. **Run with Claude Code** is a separate read-only tab comparing that sandbox with manual use of the actual vendor client and linking to its current instructions.
3. **Gateway down.** A toggle for the gateway being unreachable. With FailClosed false the action proceeds and a gap is recorded; with FailClosed true it is refused in the agent's own shape. The gap list is shown.
4. **Provenance.** One mock `git push` through the lab's own mock proxy, Ping release claim, UNVERIFIED on our tenant: a push written by an agent passes and the proxy adds one trailer line that names the agent (`Agent-Provenance: aurora-coder`); the same push typed by the developer gets no line, because no agent wrote it (the lab tells the two apart by a process origin it invented, `agent-process` or `person-shell`); both are attributed to the same developer and device. With the proxy unreachable the trailer cannot be added: by default the push continues without it and a gap is recorded (the same gap list as Setup, Gateway down), and with FailClosed (the same switch) the push is refused. The answer is `POST /api/provenance`, always `source: "mock"`, in every mode: it starts no run record and never reaches the hook or a gateway. **Lab-invented** (the deck's claim is one line): the agent name, the trailer key and its `Key: value` line form, that the line is shown at the end of the tip commit message, the two process origins, the reason codes (`PROV-...`), that the agent reports its own name and the lab does not check it, that the developer's own push meets the same failure policy, and that the card reads only `FailClosed` from the config (`Enabled` and `Agents` are ignored here). **Not modelled (open questions):** the real trailer format (which key, on each commit or on the push, rewritten commits or a note beside them); how a proxy adds a line without changing commit ids or breaking signed commits; how the real product tells agent from person; whether the agent name is verified; whether the line reaches an audit trail or SIEM. The card's trailer key is deliberately its own invented one: it is a product feature that edits the customer's commits, and it is not an attribution credit for this repository's own commits (`scripts/check-no-ai-attribution.sh` keeps those out).
5. **Config.** An editable CodingAgent config (Enabled, FailClosed, Agents, Gateways) with validation, and the generated managed-configuration text for each covered agent. The text is displayed and downloadable only.
6. **Diagram.** ReactFlow, drawn from diagram-studio/1 data loaded by name: movable boxes, Simulate, speed, Reset (restores box positions). Two diagrams: hook, gateway and native answer; and why a hook and where it stops.
7. **Run with Claude Code.** Read-only vendor links and manual steps for the separate installed client; the lab installs, launches and configures nothing.
8. **Talk track,** with a "Why it matters" entry. Also in `docs/talk-track.md`.

### Known limits of the detection rules

(Provenance has its own lab-invented and not-modelled lists, above and in its section. Its mock proxy has no detection rules.)

The rules are the lab's own deterministic stand-ins, not Ping's detection. They are deliberately simple, and these are known gaps rather than surprises:

- For any one field only the first 4000 and the last 4000 characters are scanned; a longer field is trimmed to those two ends (the hook does it before posting). Something only in the middle of a very long field is not seen. (Nothing above 8000 characters in one field is ever read in full.)
- Shell rules read a small tokenizer, not a shell: variables, aliases, base64, `eval` of a built string, scripts that delete things, heredocs and quoting tricks defeat them. They do see through `sudo`/`env`/`nohup` wrappers, absolute command paths, long flags, `$HOME`, `curl | sudo bash`, `bash <(curl ...)` and `sh -c "$(curl ...)"`.
- Secrets are found by the shared masker (shared-masker 1.4.0, see below), so what counts as a credential is what gets masked: key and token shapes (AWS-style key ids, GitHub and Slack tokens, `sk-` keys, JWTs, bearer values, private key blocks, long opaque runs with a digit), `password=x` style assignments, and plain language such as `my password is x`, `password hunter2xyz` and `password - hunter2xyz`. A finding names the masker's rule (`assignment`, `phrase`, `prefix-token`, `pem`, `bearer`, `jwt`, `header` ...), not a lab-invented id. A bare word with no keyword and no shape, a short password, or a plain-language password without a digit is not found. Ordinary sentences are not findings: a test runs all 1926 ordinary strings of the shared corpus through the rules and none is flagged.
- Hidden instructions are a fixed English phrase list (whitespace and case normalised), invisible or direction-changing characters (zero-width, bidi, tag; a byte-order mark only when not first), and an HTML comment addressed to the model. Other languages and paraphrases are not seen.
- Sensitive paths are a fixed list of names, directories and extensions (`.env` and `.env.*` except templates, `.ssh`, `.aws`, `.gnupg`, `.kube`, `.docker`, `*.pem`, `*.key`, and a few more). A path reached through a symlink or a renamed copy is not.
- A credential in a tool argument or result is an alert, never a refusal; a credential in a prompt blocks. That split is lab-invented.
- The approved MCP server list and which agents are "found on the device" are lab policy, not a product fact.

Field names: `CodingAgent` has `Enabled`, `FailClosed`, `Agents`, `Gateways` (and carries `AIGuard`, `AIIntent`, `Behaviour`, which the lab does not interpret). They come from the Privilege console swagger of 2026-10-31, definition `modelCodingAgentConfig`: schema only, which proves the names exist, not how the product behaves. Everything else (the rules, reason codes, which agents count as found on the device, the mock certificate format, the validation limits, the fallbacks) is lab-invented and tagged so.

### Masking of typed text (a heuristic)

Anything you type that the lab shows back is masked on the way out: the call, its one-line summary, the hook request, the dialog, every hop pane, the reasons, the audit trail, the gap records, the echoed config, the generated configuration text and the identity read from a certificate subject. Every answer goes through one response mask (`maskDeep`: values and object keys) and the audit and gap stores are masked when they are written. Text is masked before it is cut to length (a secret after thousands of filler characters, or one that straddles a cut, cannot survive). The server never prints typed text. **This is a heuristic. Do not type a real credential into a lab.**

The masker is the family's shared one: `server/src/shared/mask.js` and `hygiene.js` are copied unchanged from shared-masker 1.4.0 (commit 9bc664a); `server/src/mask.js` is a thin adapter that keeps the old names (`maskText`, `maskDeep`, `redact`, `cut`) and says what the lab writes itself that merely looks like a secret (a W3C `traceparent`, a `traceId`, a reason code such as `DENY-SECRET-IN-PROMPT` and the fixed mock session id are left alone, but only when the VALUE has the exact shape the lab generates, so a typed value under the same name is masked as usual). Scripted scenarios and the lab-data endpoints (story, diagram, sources, info) are not masked because they are lab data and show the labelled mock credential `sk-MOCK-...` on purpose (rule 4); their only typed field, the workspace id, is.

What it catches: keywords with a value after `=`, `:`, `=>`, a dash or a space (`password=x`, `password: x`, `password - x`, `password hunter2xyz`, `login: bob / x`), plain language (`my password is x`), JSON and YAML as text, `Authorization:` and `Cookie:` lines, `Bearer x`, URL userinfo, JWTs, `sk-`, `ghp_`, `xox*`, `AKIA`/`ASIA` ids, private key blocks and long opaque runs with a digit. A keyword cannot be hidden by controls or invisible characters, by any Unicode space (including U+1680) or up to three separators inside it (`pass word=x`), by look-alike letters from other alphabets, or by percent-encoding, HTML entities and escapes (decoded repeatedly, not only three rounds). The shared corpus is run through the adapter: 3754 leak probes (the secret must not survive, the answer must be stable) and 1926 ordinary strings (must come out unchanged). A sweep then types the same corpus into every free-text field, key, path segment, query, header and error-path input of every endpoint of a real server process (15124 requests) and asserts the secret is absent from every answer, from the audit and gaps read back, and from stdout and stderr.

The false-positive trade-off, and what changed from the lab's earlier masker: the shared masker asks for more evidence before it masks a value. `the password is required`, `password reset`, `token bucket`, `secret santa` and `Look at the key: value pairs` stay readable (the earlier masker masked the first and the last). After a plain space a keyword takes a value only when it is at least 6 characters and has a digit, so `password abc12` and `password correcthorse` are NOT masked. What the shared masker still over-masks: the keyword goes with its value (`my password is x` becomes `my [masked]`), `login bob:x@host:8080/p` loses everything after the keyword, and a credential-named object KEY forces everything under it (a key called `secret-prompt` masks its whole subtree, which is why the mock table, keyed by scenario id, is checked row by row).

What it **still misses** (measured, not guessed): a bare word or number with no keyword and no recognisable shape; a value that contains a typed space, tab or line break is masked only up to that character (`password=hunt er2xyz` leaves `er2xyz`; the earlier masker took the whole line); `api+key+x` (a URL-encoded space) is not masked although `password+is+x` is; a second keyword inside the value of the first (`password hunter2xyz,password hunter3xyz` leaves the second value, and `password hunter2xyz/password hunter3xyz` is not masked at all: shared-masker 1.4.0 gaps, named in the adoption report; the lab parses a certificate subject into its pieces and masks each value on its own because of the first); keys and tokens shorter than the shapes ask for (`sk-abc123`, `ghp_abcdef12`); a name typed as an MCP argument NAME (the summary and the audit show argument names, masked by shape, and types such as `text(10)`, but never a value); a secret in a language or format the patterns do not know. Input over one million characters is refused whole, not scanned. Detection and masking are the same rules now, so what is masked in an answer is also what the gateway reports as a credential.

### Status codes and paths

The edge follows the shared Express recipe, in this order: Host check, same-origin writes, response mask, charset gate, 405 table, body parser, workspace rule, routes, static files, page shell, final 404, error handler. A `Content-Type` charset other than utf-8 is `415 {"error":"unsupported_charset"}` on every route, with the typed value neither answered nor logged. A wrong method on a known route is `405 {"error":"method_not_allowed"}` with `Allow`, from ONE route table (case and one trailing slash are normalised; HEAD follows GET; a write to `/` is a 405 with `Allow: GET, HEAD`). The page shell is served only for page addresses: a GET or HEAD of an extension-less, non-dotfile path outside `/api`, `/assets` and `/static`, from a client that does not rule HTML out; `/assets`, `/assets/`, `/assets/missing.js`, `/favicon.ico`, `/robots.txt`, `/foo.map` and every dotfile are `{"error":"not_found"}` (Express's own HTML page, which echoes the path, never appears). A body that is not JSON is `400 bad_request`, one over the limit `413 too_large`, an unsupported encoding `415`, and anything unexpected `500 internal`: fixed codes, never the message of the error. A workspace id (`X-Workspace`) is `default` or `w-` and a lab name; the shared `isCredentialId` and `safeWorkspaceId` refuse one that looks like a credential (`sk-...`, 24 or more hex characters in a row, `w-passwordhunter2xyz`) with `400 {"error":"bad_workspace"}` before any state exists for it, and it is never echoed; the page then makes a new id and asks once more, so a stored refused id cannot brick a tab. A lab name that merely contains a credential word (`w-password-reset`) is fine; `w-secret-handling-4` is refused because the masker flags it; `w-my-key-is-hunter2xyz` is NOT recognised (a hyphenated phrase is not a pattern the masker knows; the page only ever sends the `w-` and 16 hex characters it generated). Config validation errors use fixed text and never quote a key or value you sent (`(unknown field)` stands for an unknown key); a Gateways endpoint with a query string, a fragment or credentials is refused. A `certSubject` over 300 characters on `/api/hook` is refused with 400 (`bad_cert_subject`), never cut; one that is not a one-line `CN=`, `OU=`, `O=` ... list is read as `unknown`. The browser console logs the deliberate 4xx answers (a refused id, an invalid config) as network errors; they are expected.

## Run from a clone

Prerequisites: Node 26 or newer. Docker only if you use the Docker form. Mock mode works with no setup at all: no tenant, no credentials, no settings file.

```
git clone https://github.com/curtismu7/coding-agents-LAB.git
cd coding-agents-LAB
npm ci
npm run build
npm start
```

Open http://localhost:7150/. Or in one step: `./scripts/run.sh` (installs and builds if needed, runs the doctor, starts).

## Settings file

All standalone apps read one settings file, `~/Development/.env`, which must be mode 600. `STANDALONE_ENV` overrides its path. This lab needs none of it for Mock or for Real offline. It parses the file (`util.parseEnv`) and takes only these optional shared and app-specific keys; no other key from the file ever enters the server's environment:

- `CODING_AGENTS_LAB_MODE` (optional): `mock` (default) or `real`, the mode the lab opens in. The header toggle switches the server between them. A value from before the third mode was removed still starts the lab, which opens Mock and says so. A bare `MODE` in the shared file is ignored, because it may belong to another app.
- `ANTHROPIC_API_KEY` (optional, owner only): the one shared Anthropic API credential, used by the lab-drawn window's separate text-only and simulated-tools API sources. Do not create a lab-specific duplicate. Never put the key in browser code, a request or this repository; do not paste a real credential into the chat. The owner must explicitly approve real API use before configuring it. `GET /api/claude-chat` and `GET /api/claude-agent` report only whether it is configured and the model name, never the key.
- `CODING_AGENTS_LAB_CLAUDE_MODEL` (optional, owner only): a Claude model identifier for that API proxy; default `claude-haiku-4-5-20251001`. Visitors cannot choose or override it.

With the API key absent, scripted and typed evaluations retain their existing outbound behavior. With it present, netguard adds only `api.anthropic.com` to the existing Real-gateway allowlist. API sends have a 15-second timeout, no retries or redirects, one process-wide in-flight request, at most 40 attempted sends per workspace per rolling hour (a demonstration throttle: Reset or another workspace starts a fresh per-workspace allowance), and, as a hard bound that no header or Reset clears, 60 paid sends per process per rolling hour across the text chat and the tool loop together, at most eight user turns (the whole conversation is sent every time, each earlier model turn with the tag this server gave that reply, so the history cannot be invented; at most 100,000 characters counted as JSON, 4,000 a turn) and bounded upstream responses. History is browser-held; server Reset clears no API transcript, but a New task or Reset clears the window's own draft and history. Failed sends keep the browser draft. Mock policy evaluations never call Claude. A tool reply is capped at 4096 output tokens; one cut off during a file request is reported as cut off and changes nothing. The agent source's server enforces, whatever the page does: every model turn in a history, for both API sources, must be one this server produced and in the place it was given (each reply carries an HMAC-SHA256 tag over the reply, the turn it answered and the tag of the reply before it, under a random per-process key that is never logged or returned: an invented, altered, moved, repeated or foreign turn, or an earlier turn edited after its reply, is refused with 400, and a restart ends open conversations; a history is always checked whole, from an empty root, so there is no window and no way to start in the middle); at most 8 user turns per request, for the text chat as for the tool task; at most 100,000 characters of history sent upstream, counted as JSON (an escaped character counts as it is sent), and a reply is cut to the 4,000-character turn limit with a visible note, so what the server signs is always valid history; the browser-held files bounded on their own (40 files, 6,000 characters each, 100,000 together); a request body of at most 640 KB for a tool task and 320 KB for a text conversation (the character limits count three bytes each, so non-ASCII text is not refused for its bytes); at most 24 sends per workspace and 60 per process per rolling hour (the process limit is shared by the tool loop and the text chat, and no header, Reset or workspace name clears it); one request in flight. It carries only the three custom virtual-file schemas. The page counts a submission that failed in a way that may have been paid for against its 8, and one the lab itself turned away not. Reset clears the browser task and the workspace's attempt count, never the process-wide one.

The shared file holds no `PORT`: the lab keeps its port default in code. Admin or worker credentials never belong in that file (they are kept in `~/.config/demo-kit/provisioning.json`), and this lab uses none. The doctor reports whether the file exists and its mode, and never prints a value. The AI Gateway settings are read once, when the lab starts (the network guard is built from them), so restart the lab after changing them.

## Ports, and what to do if the port is taken

```
Ports: coding-agents-LAB listens on 7150 (set with PORT, default 7150).
Port range for this app: 7150-7199.

If the port is taken:
1. Find what is using it:
   lsof -iTCP:7150 -sTCP:LISTEN -n -P
2. If it is an old copy of this app, stop that process: kill <PID>.
3. If it is something else, stop it, or start this app on another port:
   PORT=<other port> npm start
4. Do not use 8080, 5173, 3000, 4000, 4400, 4510, 4600-4601, 18080, 19080 or 19090.
```

Other variables: `VITE_PORT` (Vite dev server, default 7151, `npm run dev -w web`), `HOST_PORT` (Docker host port, default 7150). Keep all of them inside 7150-7199.

## Mock and Real modes

The header has a **Mock / Real** toggle on every page, and the banner and the mode chip show the mode the server runs (also after a switch made in another tab). Mock reads the table; an action you type yourself is judged by the lab's rules in the server's own process, and the page says so. Real is your AI Gateway when both settings are there (Privilege AI Guard in the decision path; see the Settings file section) and offline when neither is (the table above). `/api/mode` and `/api/info` say which state Real is in. `POST /api/evaluate` takes `mode: "mock"` or `"real"` and the mode must be the server's; the real-agent routes take `"real"`; anything that tries to choose who decides is refused. Setup, Gateway down applies the same failure policy in every mode and calls nothing.

## The intent encoder (Triton) beside the lab

The Privilege console's Coding Agents page carries an AIIntent signal: it sends the action's text to an **encoder endpoint** and reads back a vector. We measured the console probing the NVIDIA Triton inference-server wire (KServe v2: `/v2`, `/model_info`, `/get_worker_address`) against whatever endpoint is configured, so the lab ships a matching server. Run it from anywhere with Docker (OrbStack):

```bash
# triton-repo/ ships with this repo (the model repo: config.pbtxt + model.py)
docker run -d --name triton-encoder -p 127.0.0.1:8597:8000 -p 127.0.0.1:8598:8001 \
  -v <this-repo>/triton-repo:/models nvcr.io/nvidia/tritonserver:24.10-py3 \
  tritonserver --model-repository=/models --strict-model-config=false
# then, in the console's encoder field, enter the lab's own demo domain (the one the
# shelf hands out - this README names no lab host by convention) with this port:
#   <the lab domain>:8597
```

The model, `intent-encoder`, answers `POST /v2/models/intent-encoder/infer` with TEXT in and a 384-dim FP32 EMBEDDING out. **The model is a lab stand-in**: a deterministic hashed character-trigram vector, not a trained intent encoder — it proves the wire shape (KServe v2) without a GPU or a model download. What Privilege does with the vector is UNVERIFIED. The server publishes on loopback only; the lab's domain (the one the shelf hands out) resolves to 127.0.0.1 on this Mac. The lab itself never calls Triton, and no page text names the host (the safety rule reserves hosts in shipped text).

## Health, doctor and reset

```
npm run doctor   # 17 checks; PORT=7159 npm run doctor to use a spare port
npm run reset    # clears the default workspace's audit trail, recorded gaps and run records (the UI Reset also restores the config and the diagram)
```

`GET /api/health` returns `demo-health/1`. The workspace id comes in `X-Workspace`; every hop carries a W3C `traceparent`. Presenter mode: press `P` (Esc leaves); the simulation banner stays. `npm run mock-table`, `npm run talk-track` and `npm run content-pack` regenerate the generated files. See `docs/safety.md`.

## What each layer logged for this run (rule 27)

For every result (on the Agent tab as the evidence column's Logs view, and in Setup, Gateway down under the result) the page shows the family's shared panel "What each layer logged for this run" for the run that answer began. The panel (`web/src/run-observability/`) and the collector (`server/src/runObservability.js`) are vendored byte for byte from the canonical copy and pinned by `run-observability.sha256`; `server/src/runObs.js` is this lab's half. One `POST /api/evaluate` that reaches the engine is one run, in Mock or Real. **The lab reads no logs**: it vendors the core only, there is no log reader, no `RUN_OBS_*` setting and no Docker socket anywhere (a test pins that).

Every row is an event the lab computed once and stamped once; the record is built from the stored events (nothing is run twice), and each row is also one stdout line written at the moment it was stamped, so a row's time is its line's time. **Time = when the lab recorded it**, not a product's own timestamp. A tie (events in the same millisecond) keeps the order the events happened in. Counts in the panel are rows, not decisions: one evaluation gives several rows.

| Layer | Mock and Real offline (`simulated`) | Real with a gateway (`response`) |
|---|---|---|
| Person | One information row: the developer account and device read from the MOCK certificate subject. The lab has no sign-in and no certificate store. | **Not logged.** The subject goes to the gateway only as A2A metadata, which the gateway does not verify, so the person stays simulated even in Real and is never a Real row. |
| Agent (OBO) | One information row: what the agent's hook did with the decision (its native answer), or its failure policy when the gateway was not reached (`blocked` only when FailClosed makes the hook refuse). There is no OBO token: the agent is an id the lab chose. | **Not logged.** The agent and its hook are simulated; the gateway receives only the agent's name in the metadata and does not verify it. |
| Authorize | **Not logged**: this lab has no PingOne Authorize. | Same. |
| Privilege | One row: the decision of the lab's own deterministic rules, a lab-invented stand-in for Privilege's Coding Agents / AI Guard (**not Privilege**; the page says so under the panel). deny = refused, a plain allow = allowed, ask (a hold) and alert (proceeds) = information, never a pass. | The AI Guard verdict, when the one reply is a verdict: a JSON-RPC error carrying the measured policy-block message = refused; a completed task with no marker = allowed; a completed task with a `[REDACTED:...]` marker (the lab's reading, the gateway reports no verdict), a task not completed yet = information. The lab reads no Privilege log. |
| Agent gateway | **Not logged.** In Mock nothing is sent to a gateway. Offline the lane says "not called: offline". | One information row when the reply is not a verdict: an HTTP 401, 403 or 5xx, or a reply the lab cannot read or map (not JSON, an unknown shape, an unrecognized JSON-RPC error). Never an allow. Otherwise **not logged**: the lab reads no log of the gateway. |
| Resource server | **Not logged.** MCP calls are evaluated and never executed, so no tool server exists to log anything. | Same. |

A Real record holds at most one row: the one reply the lab received, shown as `response` (never `logged`: this lab reads no product log). The lab also runs its own rules beside the reply as a comparison and applies its own failure policy when the gateway is not reached or Setup, Gateway down is used; those are the lab's own computations, so they are stdout lines and not rows of a Real record. A call that got no reply (connection refused, DNS, a timeout, a dropped connection: the lab cannot tell which) is a `no-reply` stdout line, no row and no pass; the Privilege and agent gateway lanes say so.

**Stdout lines.** One per event, in this shape, with every value reduced to `[A-Za-z0-9._:/@-]` and masked like the row, and none of the words a shared matcher reads (a test runs every line kind through the shared matchers for every product):

```
2026-11-22T10:00:03.250Z coding-agents-lab decision step=policy-check layer=privilege actor=claude-code result=stopped cause=secret-in-prompt mode=mock run=ev-3fa2b1-12
```

`result` is `passed`, `stopped`, `unclear` or `no-reply`; `cause` is one of the lab's own rule ids or step words; `mode` is `mock`, `real` or `offline` (a Real run answered by this lab's rules, so a line is never read as a gateway's answer); `run` is the run id, or `-` for a line that belongs to no run (a request the lab turned away before anything was evaluated: `step=request-check layer=lab`; or the hook run by hand). A line never carries typed text, a credential or a gateway address.

**Where these logs are kept and where they can stream.** They are on this lab's container stdout. The family log collector (`shared/ping-log-collector`) does not name this container in its source list, so **nothing ships them today**: they would need an entry first, and the SIEM `@timestamp` would then be Docker's wall-clock time for the line, a little after the time the lab stamped. In Real the gateway's own log of the call (and, for the hosted gateway, the Privilege SIEM index `ping-siem-events-v2`) is where the product's own view lives; this lab does not read it. Authorize has no container log and the PingOne audit reader does not exist; gateway refusal and block line shapes are unconfirmed in any gateway log. This lab has no PingFederate.

**Records.** The last 5 runs of each mode are kept per workspace, so Real runs never push out Mock ones, and a run is kept when its answer is built, so the run still open is never pushed out. Run ids are unique within a running lab by a counter (across workspaces and Reset too) and across restarts by 24 random bits (probabilistic, not guaranteed). The record is answered only in the mode the run was made in (`GET /api/run-observability?mode=<mock|real>&runId=<id>`), so a Mock run never comes back as a Real reply after the toggle. Reset clears this workspace's run records with its audit trail and gaps. A run answered offline is shown as `simulated` (the panel's "mock" source), with its label, and is never counted as a Real gateway run.

**Inherited text.** The Person lane's caption, "who signed in", comes from the vendored `RunObservability.jsx` (canonical text this lab does not own). The lab has no sign-in, so the caption is wrong for a lab with no login; the fix belongs upstream in `AI-DEMO-Standalone` `shared/run-observability`, not in this repo.

**Scope of verification.** Automated Real-record tests use an in-process loopback fake built from previously measured shapes. Separately, the 2026-11-30 owner-authorized synthetic sweep observed six policy-block replies for `hidden-instructions`, 35 `real_unmapped` replies and one locally uncovered Antigravity prompt channel. It did not run an installed client, execute an original tool or retain enough upstream detail to interpret the inconclusive replies; see [the full sanitized matrix](docs/gateway-evidence.md). A reply the lab cannot read or map (a body that is not JSON, an unknown shape, an unrecognized JSON-RPC error) is treated like those below: an information row, the failure policy, a gap and the label "No verdict from your AI Gateway: the failure policy answered". An HTTP 401 or 403 is a credential check and a 5xx is a fault: each is an information row in the agent gateway lane whatever the body says, never a policy stop even when the body carries the block text, and the run keeps its record. On the AI Guard (Real) path the gateway's answer is never worded as unreachable: with FailClosed on and a channel the hook can refuse, the action is refused as the lab's own failure-policy stop (`INFO-AIGUARD-FAILCLOSED-<status>`, not an AI Guard decision); otherwise it proceeds and the gap is recorded (`GAP-AIGUARD-HTTP-<status>`). An unrecognized JSON-RPC error is never an allow or a gateway verdict.

**Follow-up (pre-existing, not fixed in this change).** `hooks/lab-hook.mjs`, the hook script (the real agent runs it): an HTTP 401 or 5xx from the lab's own `/api/hook` is thrown as a failed gateway hop, so the hook takes the no-reply outcome (`unreachableOutcome`) and words the answered gateway as unreachable. The AI Gateway path does not do this (see above). Tracked here; the hook is unchanged.

## Claude Code (real program): the actual Claude Code in a terminal (host run only)

**"Claude Code (real program)"** in the Agent tab's agent picker (it was the Real agent tab; `#real-agent` opens it) runs the actual `claude` program on your machine, in a terminal on the page (xterm.js), so the hook, the tool call and the permission dialog are the agent's own. Only `claude` is real; Cursor, Codex, Gemini CLI, GitHub Copilot and Antigravity stay simulated and are labelled so. The agent's model is a scripted stand-in on loopback: no prompt goes to Anthropic. There are only the seven scripted scenarios: nothing typed on the page reaches the agent, and the page can send only the keys that answer the agent's own dialog (1, 2, Esc, Enter, arrows) and Ctrl-C. Mock never starts an agent.

- **Needs** `claude` 2.1.x on the PATH of the process that runs the lab (or `CODING_AGENTS_LAB_CLAUDE_BIN`), and `python3` (its standard library `pty` is the terminal bridge; no native Node module). Run from the clone: `./scripts/run.sh`.
- **Docker: not supported.** The image has no Claude Code and no python3 on purpose (Claude Code's licence is "All rights reserved", no redistribution grant found). The Docker form shows "Real agents need a host run" on that tab.
- **Who decides.** The settings, before the run: with both gateway settings the hook decision is the one AI Gateway call, made by the lab's server through `aiguard.js`, never by the agent; with neither, the lab's own rules, through the unchanged hook, offline. The tab has no picker, and it labels every decision. The agent runs only while the header is in Real.
- **What is isolated.** Each run gets a mode-700 folder as HOME and Claude's config folder, an explicit environment (nothing is inherited, no gateway bearer), the lab hook in a per-run settings file only, a loopback tripwire proxy and a socket sampler (the page reports how many connections left the machine: 0), a hard time limit that kills the whole process group, one run per workspace and two overall. A sweep removes leftover folders at start.
- **Transport.** The terminal's bytes come over Server-Sent Events read with `fetch` (so `X-Workspace` rides on it); keys go back as POSTs. Both go through the lab's normal Host, same-origin and workspace rules; a session is visible only to the workspace that started it and its id is unguessable.
- **Tests.** `npm run test:real-agents` runs the real program (this Mac, not CI): the 7 scenarios against the Mock table, the leave-no-trace check, the terminal dialog with Yes and No. `npm run doctor` (run before every start by `./scripts/run.sh`) stays cheap: ps and lsof, claude's version and python3's pty; `npm run doctor:real-agent` runs the whole headless spike (up to 90 s, skipped when `claude` is absent).
- **Headless asks are refusals.** In the test path (`claude -p`) a hook ask becomes a refusal with no prompt; the page's interactive terminal shows the real dialog.

## Docker (optional)

```
HOST_PORT=7150 docker compose up --build -d
```

The container publishes to 127.0.0.1 only (a test pins it). Use OrbStack, not Docker Desktop. `CODING_AGENTS_LAB_MODE=real` opens the page in Real. The image carries no Claude Code: "Claude Code (real program)" says so and asks for a host run.

## Tests

```
npm test    # server (node --test), web (vitest, drives the UI against the real server), scripts
```

The shared checks are run by hand, because the scripts are not shipped into this repo's CI: `bash <AI-DEMO-Standalone>/scripts/check-drift.sh .`, `bash <AI-DEMO-Standalone>/scripts/check-css.sh .` and `node <demo-kit-base>/scripts/conformance.mjs . --new`. Conformance reports two rule-18 FAILs on purpose: the deferred SE k8s manifests, and a heuristic that greps for `process.env.MODE` (this lab reads `CODING_AGENTS_LAB_MODE` instead, because the shared settings file is read by every app).

On Node 26: 577 tests pass (327 server, 217 web, 33 scripts), plus 18 real-program tests in `npm run test:real-agents` (needs claude). The server count includes the shared corpus tests (6 tests over 3754 leak probes and 1926 ordinary strings, run in `corpus.test.js`) and the corpus sweep (`corpus-sweep.test.js`, about two minutes: 15124 requests to a real server process).

## Troubleshooting

- **The page says "Could not load the lab".** The server is not running, or it is on another port. Start it (`npm start`) and check `PORT`.
- **Port is taken.** See "Ports, and what to do if the port is taken" above.
- **`npm start` refuses to start.** Run `npm run doctor`; the first failing line says why (Node older than 26, a port outside 7150-7199, a missing hook script).
- **The Real option is greyed out.** Only one of the AI Gateway settings is set; the option's tooltip names the missing one. Set both, or neither to run offline.
- **The mock table is out of date after an engine change.** Run `npm run mock-table`; the doctor and a test tell you when it drifts.

## Sources

- Claude Code quickstart: https://code.claude.com/docs/en/quickstart
- How Claude Code works: https://code.claude.com/docs/en/how-claude-code-works
- Agent SDK quickstart: https://code.claude.com/docs/en/agent-sdk/quickstart

The shapes tagged "documented" were checked on 2026-11-30 in the vendors' public documentation; the Gemini source discrepancy uses the v0.36.0 versioned source. The app refers to sources by id.

- claude-code-hooks: https://code.claude.com/docs/en/hooks
- claude-code-managed-settings: https://code.claude.com/docs/en/managed-settings
- cursor-hooks: https://cursor.com/docs/agent/hooks
- codex-hooks: https://developers.openai.com/codex/hooks.md
- codex-managed-configuration: https://learn.chatgpt.com/docs/enterprise/managed-configuration.md
- gemini-cli-hooks: https://geminicli.com/docs/hooks/
- gemini-cli-hooks-reference: https://raw.githubusercontent.com/google-gemini/gemini-cli/v0.36.0/docs/hooks/reference.md
- gemini-cli-managed-settings: https://raw.githubusercontent.com/google-gemini/gemini-cli/v0.36.0/docs/cli/enterprise.md
- gemini-cli-versioned-hook-source: https://raw.githubusercontent.com/google-gemini/gemini-cli/v0.36.0/packages/core/src/hooks/types.ts
- copilot-hooks-config: https://docs.github.com/en/copilot/reference/hooks-configuration
- antigravity-hooks: https://antigravity.google/docs/hooks

Limits kept visible: Codex parses "ask" for PreToolUse but reports it as unsupported and continues the tool, so the lab conservatively degrades ask to refusal. Gemini CLI v0.36.0's reference lists allow/deny while its versioned `HookDecision` source includes ask; this is a source discrepancy, not proven interoperability, and the lab keeps the deny fallback. Its public pages say Gemini CLI was replaced by Antigravity CLI on 2026-06-18. Copilot's prompt hook cannot allow or deny; `postToolUse` can replace model-facing text only after the tool ran, and its own error/timeout semantics differ from the lab's FailClosed flag. Antigravity documents `PreInvocation` prompt inspection and `PostToolUse` with no result text, but **no machine-level managed path** (only workspace `.agents/hooks.json` and per-user `~/.gemini/config/hooks.json`), which does not match the deck: confirm with Ping before presenting it. Claude Code's generated hook body and any fields still explicitly tagged illustrative remain UNVERIFIED. Generated text has not been installed into a vendor client.

## Third-party notices

This lab includes [elkjs 0.12.2](https://github.com/kieler/elkjs/tree/0.12.2) (Eclipse Layout Kernel), used unmodified under the [Eclipse Public License 2.0](https://www.eclipse.org/legal/epl-2.0/). Its complete license is in [`THIRD-PARTY-NOTICES/elkjs-EPL-2.0.txt`](THIRD-PARTY-NOTICES/elkjs-EPL-2.0.txt); source code is available from the linked elkjs project. It is also offered under GPL-3.0-or-later; this lab uses the EPL-2.0 option.

## Ownership

- Owner: the Ping demo family owner (Demo tier).
- License: MIT (see `LICENSE`).
- Found a problem? Open an issue on the repo.

## Not done

No SE k8s build (deferred by the owner, 2026-10-31). Broader product claims remain UNVERIFIED; the six gateway block observations are narrowly scoped and do not verify managed deployment, identity, native-client enforcement or whole-agent coverage.

---

## Real mode: what this lab uses in PingOne Privilege

Real with both settings sends each hook event to your **AI Gateway** (Privilege AI Guard in the
decision path) over A2A JSON-RPC: `CODING_AGENTS_LAB_AIGATEWAY_URL`/`_BEARER`, falling back to
the family's `CENTRAL_AGENT_A2A_*` keys in the shared settings file. The blocked and redacted
answers were measured on that gateway (2026-11-06). The Real-mode netguard allowance is the
gateway hostname; a separately configured Claude API key adds only `api.anthropic.com` for explicit sends from the Claude window. Both credentials are write-only and never shown.

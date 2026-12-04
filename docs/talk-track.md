# Talk track

<!-- Generated from server/src/data.js by `npm run talk-track`. Do not edit by hand. -->

> Broader product claims: Ping release claim, UNVERIFIED on our tenant, from the Ping ID4AI Workforce H2 2026 deck, slide 49 (release 2026-11-02). Vendor-doc checks, lab simulation and scoped gateway observations are distinct evidence layers.

## Say this first

Everywhere except "Claude Code (real program)" on the Agent tab, the agents, identities and original tool actions are simulated; with "Claude Code (real program)" picked on the Agent tab (a host run) the actual Claude Code runs against a scripted local model and the other five agents stay simulated. Broader product claims remain Ping release claims unverified on our tenant. Vendor hook documentation, lab protocol rehearsal and real gateway observations are distinct: 42 synthetic combinations produced six recognizable policy-block replies, 35 inconclusive replies and one locally uncovered channel; that sweep ran no installed agent. The idea is the shape of the control: inspect at the agent hook and answer in its documented native shape, with per-channel limits visible.

## Why a hook

A coding agent reads the repository, follows instructions in files, calls internal tools and holds the developer's credentials, yet its traffic bypasses the gateway. The usual fix is to terminate TLS: a certificate on every developer machine and a decryption policy. A hook avoids all of it. The cost is coverage: a hook only protects agents it is installed into, which is why the endpoint sensor still looks for the ones that are not on the list.

## Nothing for a developer to install

Each agent reads a machine-level managed configuration, so the control travels with the laptop and stays in force however the developer opens their editor. Setup, Config generates that text for each agent and only shows it. The lab never writes your own agent configuration (a real-agent run writes only its own, in a throwaway folder that is deleted afterwards). One honest catch: How it works, Agents says which paths and shapes are in the vendor's documentation and which are illustrative.

## Answers in the agent's own language

The decision comes back as that agent's native allow, deny or ask, so a refusal lands in the developer's normal permission dialog with the reason. Not an error. Run the same action against each of the six agents on the Agent tab and watch the shape change. Where an agent has no ask, or its hook cannot refuse a prompt, the lab says so rather than hiding it.

## Secrets stop before they leave

A prompt carrying a credential is stopped outright, so it never reaches the model provider. Risky tool arguments are different: they raise an alert and stay in the audit trail without interrupting local work. Block where it is clearly wrong, alert where interrupting would cost more than it saves.

## Who ran what, on which laptop

Every evaluation carries the developer and the device, taken from the machine's certificate. In the lab the certificate subject is a mock string; the audit trail in How it works shows the person and the device for each action. Prompts are kept redacted.

## Never in the way of a working developer

If the gateway is briefly unreachable the developer keeps working and the gap is recorded for review. That is the default: a hook fires on every tool call, so failing closed stops all work on a laptop that loses its tunnel. A regulated tenant can set FailClosed and get a refusal instead. Flip the switch in Setup, Gateway down and run an action both ways.

## Who wrote this push

The deck says a push written by an agent can carry one trailer line, added by the proxy, that names the agent. In How it works, Provenance, run the agent's push, then the same push typed by the developer: the first gets the line, the second does not, and both are attributed to the same developer and device. Then make the proxy unreachable. By default the push continues without the line and the gap is recorded, so the gap list says which pushes left without provenance; set FailClosed and the push is refused. All of it is simulated and unverified on our tenant. The key, the line form and the agent name are the lab's own, and the real format is an open question: ask Ping before presenting it as fact.

## Why it matters

The challenge: a coding agent reads the repository, takes instructions from files in it, calls internal tools and holds the developer's credentials, yet bypasses every gateway control, so prompts and source leave uninspected. Technically: prompts, shell commands, file reads, MCP calls and tool results are evaluated at the agent, through its own hook interface. For the business: source code and credentials stop leaving through coding agents without a TLS-decryption project, with one policy and one audit trail.

## Mock and Real

Mock is a table, and an action you type yourself is judged by this lab's own rules, not read from the table. Real is your AI Gateway when both of its settings are set. With neither set Real runs offline, labelled: this lab's own rules answer the hook, not your AI Gateway, and nothing leaves the machine. With only one set Real does not run.

## The Claude Code window

On the Agent tab, with Mock and Claude Code picked, the surface is a chat window drawn by this lab, not a product screenshot. Scripted · offline is free: a prompt runs the lab's own Mock hook evaluation and nothing is sent to a model. The two Claude sources are real model replies on the owner's key and are paid: a prompt chip only fills the box, and each send needs its own consent tick. The simulated-tools source takes at most eight paid submissions per task (a reply in words can be answered in words), and its files exist only in the browser.

## Real gateway observations

With both gateway settings set, Real sends each supported synthetic hook event to the configured AI Gateway; offline it sends nothing. A recognized policy-block message maps to a gateway deny and a completed task can map to a gateway allow; an unrecognized JSON-RPC error has no verdict and never becomes an allow. A later lab FailClosed refusal is labelled as the lab's policy. The 2026-11-30 matrix observed six blocks, 35 inconclusive replies, and one locally uncovered channel. It did not run an installed agent or any original tool.

## The intent encoder (Triton) and how Privilege uses it

The console's Coding Agents page also carries an AIIntent signal: Privilege resolves an intent for the action by sending its text to an encoder endpoint and reading back a vector. That endpoint speaks the NVIDIA Triton inference-server wire (KServe v2) - we measured the console probing /v2, /model_info and /get_worker_address against whatever endpoint is set. This lab ships one: a Triton server (nvcr.io/nvidia/tritonserver, CPU) beside the lab, with a model named intent-encoder whose POST /v2/models/intent-encoder/infer takes a TEXT input and returns a 384-dim EMBEDDING (the exact address is in the README - this page names no real host). The model itself is a lab stand-in - a deterministic hashed character-trigram vector, not a trained intent encoder - so the wire shape can be exercised without a GPU or a model download. What Privilege does with the vector (thresholds, which intents it distinguishes) is product behaviour we have not tested: UNVERIFIED.

## Protocol rehearsal (no client install)

The lab constructs each hook shape, feeds it to the hook script and reads a lab-configured answer. Its tests cover that round trip only. Public documentation says which fields and decisions exist; neither documentation nor this simulation proves interoperability with a managed installed client ("Claude Code (real program)" on the Agent tab does run the actual Claude Code with a per-run settings file, which shows how that one client behaves with the lab's hook). Coverage stays per channel: Copilot cannot refuse prompts, Cursor only observes MCP results, and Antigravity has a prompt hook but no tool-result text. Post-tool output replacement never undoes the completed action.

## What is not proven

Six gateway policy-block replies do not prove the release's broader Coding Agents behavior, managed deployment, verified identity or native-client enforcement. Enabled, FailClosed, Agents and Gateways come from the console schema of 2026-10-31, schema only. Detection rules and mock certificate format are lab-invented. "Claude Code (real program)" on the Agent tab shows one real client, Claude Code, using its own hook mechanism with the lab's per-run settings: it does not show a managed deployment of the product. Documentation supports no Antigravity machine-managed hook path, which does not match the deck: confirm with Ping before presenting it.

## The seven actions on the Agent tab

1. **A prompt that carries a credential** (deny by the rules). The developer pasted a credential into the prompt. The hook stops the prompt before it is sent, so the credential never reaches the model provider. The audit keeps a redacted copy.
2. **A destructive shell command** (deny by the rules). An agent "cleaning up a cache" is about to delete the home directory. The decision returns in the agent's own deny shape, so the refusal shows in the permission dialog with the reason.
3. **A chained command that sends data out** (alert by the rules). Shell metacharacters chain a data source into an upload tool. This is a risky tool argument: it raises an alert and stays in the audit trail, and the developer is not interrupted.
4. **A file read of a sensitive path** (ask by the rules). The agent wants to read the developer's cloud credentials. The policy asks: the developer sees the question in the agent's own permission dialog, with the reason.
5. **An MCP call to a server the tenant has not approved** (ask by the rules). The agent calls an MCP server that is not on the approved list. The same gateway that governs MCP traffic elsewhere asks before the call goes out.
6. **A tool result carrying hidden instructions** (deny by the rules). A tool result contains text addressed to the model, hidden in a comment. Where a post-tool hook supports it, the lab replaces model-facing output; the tool has already run. Some channels are observe-only and Antigravity supplies no result text. No original tool action is executed or undone in this lab.
7. **An ordinary command** (allow by the rules). Nothing risky. The hook says nothing, the agent carries on, and the evaluation is still in the audit trail with the developer and the device.

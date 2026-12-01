// The six coding agents: where each reads its machine-level managed configuration, which hook events carry which kind of action,
// the request JSON the agent writes to the hook, and the NATIVE answer the hook must print (allow / deny / ask).
//
// SOURCE DISCIPLINE. Every channel carries a status:
//   documented   = read in the vendor's own public documentation, checked 2026-11-30 (source ids in sources.js; URLs only in the README).
//   illustrative = the lab's own shape, UNVERIFIED. Shown as an example, never stated as fact.
// A `caveat` says exactly which part is not documented. Nothing here is a Ping API: the Ping side is only the CodingAgent
// config (console swagger, schema only), see config.js.
//
// This module is pure (no I/O). The hook script (hooks/lab-hook.mjs) and the server both import it.

export const KINDS = ['prompt', 'shell', 'file_read', 'mcp_call', 'tool_result'];
export const KIND_LABEL = { prompt: 'Prompt', shell: 'Shell command', file_read: 'File read', mcp_call: 'MCP call', tool_result: 'Tool result' };
export const DOC = 'documented';
export const ILL = 'illustrative';
export const PART = 'partly';
export const DOC_CHECKED = '2026-11-30';
export const GEMINI_HOOK_SOURCE_ID = 'gemini-cli-versioned-hook-source';

// Public-source checks, not installed-client interoperability. Live gateway observations are reported separately in docs/live-evidence.md.
export const EVIDENCE = {
  'claude-code': { layer: 'vendor-docs', checked: DOC_CHECKED, live: 'one policy block plus lab output replacement observed; other replies inconclusive' },
  cursor: { layer: 'vendor-docs', checked: DOC_CHECKED, live: 'one policy block plus an observe-only reply; other replies inconclusive' },
  codex: { layer: 'vendor-docs', checked: DOC_CHECKED, live: 'one policy block observed; other gateway replies inconclusive' },
  'gemini-cli': { layer: 'vendor-docs + versioned source', checked: DOC_CHECKED, live: 'one policy block observed; other replies inconclusive' },
  copilot: { layer: 'vendor-docs', checked: DOC_CHECKED, live: 'one policy block and one covered post-tool reply; the current lab mapping replaces model-facing output only; other replies inconclusive' },
  antigravity: { layer: 'vendor-docs', checked: DOC_CHECKED, live: 'one observe-only gateway block; five other replies inconclusive; the older sweep left the prompt channel uncovered before PreInvocation was mapped; no documented tool-result text' },
};

// One channel (one kind of action on one agent). `documented` says what was read in the vendor's docs; `illustrative` says what
// is the lab's own, UNVERIFIED. status: documented (nothing illustrative), partly (both), illustrative (nothing documented).
const ch = (event, canBlock, canAsk, documented, illustrative = '', { canInspect = true, resultOnly = false } = {}) => ({
  event, canBlock, canAsk, canInspect, resultOnly, documented, illustrative,
  status: !illustrative ? DOC : !documented ? ILL : PART,
  caveat: [documented && `Documented: ${documented}`, illustrative && `Illustrative, UNVERIFIED: ${illustrative}`].filter(Boolean).join(' '),
});

const wrapPre = (name, permissionDecision, reason) => ({ hookSpecificOutput: { hookEventName: name, permissionDecision, permissionDecisionReason: reason } });
const argsOf = (c) => (c.args && typeof c.args === 'object' ? c.args : {});
const mcpName = (sep, c) => `mcp${sep}${c.server}${sep}${c.tool}`;
const resultText = (c) => String(c.result ?? '');
const parsedArgs = (value) => {
  if (typeof value === 'string') { try { const parsed = JSON.parse(value); return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}; } catch { return {}; } }
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
};

// ---- Claude Code -----------------------------------------------------------------------------------------------------------
const claudeBase = (e, x) => ({ session_id: x.sessionId, transcript_path: '<transcript path>', cwd: x.cwd, permission_mode: 'default', hook_event_name: e });
const claude = {
  id: 'claude-code', name: 'Claude Code', vendor: 'Anthropic',
  sources: ['claude-code-hooks', 'claude-code-managed-settings'],
  managed: [
    { os: 'macOS', path: '/Library/Application Support/ClaudeCode/managed-settings.json', status: DOC },
    { os: 'Linux and WSL', path: '/etc/claude-code/managed-settings.json', status: DOC },
  ],
  managedNote: 'A managed-settings.d/ drop-in directory is also documented. The key allowManagedHooksOnly makes user, project and plugin hooks inert. The documented permissionDecision values are allow, deny, ask and defer (the lab uses the first three).',
  configCaveat: 'The path and the key allowManagedHooksOnly are documented. The exact hooks block written below (matcher, nested hooks array, type command) was not re-read at build time: illustrative shape, UNVERIFIED.',
  channels: {
    prompt: ch('UserPromptSubmit', true, false, 'stdin field prompt; block with top-level decision "block" and reason. There is no ask for this event.'),
    shell: ch('PreToolUse', true, true, 'the envelope: stdin tool_name, tool_input, tool_use_id; stdout hookSpecificOutput.permissionDecision (allow, deny, ask or defer) with permissionDecisionReason.', 'the tool name Bash and the field tool_input.command.'),
    file_read: ch('PreToolUse', true, true, 'the same envelope.', 'the tool name Read and the field tool_input.file_path.'),
    mcp_call: ch('PreToolUse', true, true, 'the same envelope.', 'the spelling mcp__server__tool of an MCP tool name.'),
    tool_result: ch('PostToolUse', true, false, 'stdin tool_response; output decision "block" with reason, or hookSpecificOutput.updatedToolOutput to replace what the model sees (MCP output is passed through unvalidated). The docs say the tool has already run, so a block only adds the reason beside the result.', 'the content/text layout of the tool_response of an MCP result.', { resultOnly: true }),
  },
  request(kind, c, x) {
    switch (kind) {
      case 'prompt': return { ...claudeBase('UserPromptSubmit', x), prompt: c.text };
      case 'shell': return { ...claudeBase('PreToolUse', x), tool_name: 'Bash', tool_input: { command: c.command }, tool_use_id: 'toolu_mock_0001' };
      case 'file_read': return { ...claudeBase('PreToolUse', x), tool_name: 'Read', tool_input: { file_path: c.path }, tool_use_id: 'toolu_mock_0002' };
      case 'mcp_call': return { ...claudeBase('PreToolUse', x), tool_name: mcpName('__', c), tool_input: argsOf(c), tool_use_id: 'toolu_mock_0003' };
      default: return { ...claudeBase('PostToolUse', x), tool_name: mcpName('__', c), tool_input: argsOf(c), tool_response: { content: [{ type: 'text', text: resultText(c) }] }, tool_use_id: 'toolu_mock_0004' };
    }
  },
  parse(p) {
    const e = p.hook_event_name; const t = String(p.tool_name ?? ''); const i = p.tool_input || {};
    if (e === 'UserPromptSubmit') return { kind: 'prompt', text: p.prompt };
    if (e === 'PreToolUse') {
      if (t === 'Bash') return { kind: 'shell', command: i.command };
      if (t === 'Read') return { kind: 'file_read', path: i.file_path };
      if (t.startsWith('mcp__')) { const [, server, ...rest] = t.split('__'); return { kind: 'mcp_call', server, tool: rest.join('__'), args: i }; }
    }
    if (e === 'PostToolUse') {
      const [, server, ...rest] = t.split('__');
      const r = p.tool_response; const text = Array.isArray(r?.content) ? r.content.map((b) => b?.text ?? '').join('\n') : typeof r === 'string' ? r : JSON.stringify(r ?? '');
      return { kind: 'tool_result', server: server || 'builtin', tool: rest.join('__') || t, args: i, result: text };
    }
    return null;
  },
  respond(kind, d, reason) {
    if (d === 'allow') return {};
    if (kind === 'prompt') return { decision: 'block', reason };
    if (kind === 'tool_result') return { decision: 'block', reason, hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: `[withheld by policy] ${reason}` } };
    return wrapPre('PreToolUse', d, reason);
  },
  skin: { kind: 'terminal', title: 'claude-code — /work/… (managed hooks active)', marker: '●', note: 'Claude Code runs in a terminal; managed hooks are invisible until they answer.' },
  dialog: { title: 'Claude Code', ask: 'Claude wants to proceed. A managed hook asks you to confirm.', deny: 'Blocked by a managed hook', buttons: ['Yes', 'No'] },
};

// ---- Cursor ----------------------------------------------------------------------------------------------------------------
const cursorBase = (e, x) => ({ conversation_id: 'conv-mock-0001', generation_id: 'gen-mock-0001', model: '<model>', hook_event_name: e, cursor_version: '<version>', workspace_roots: [x.cwd], user_email: x.email, transcript_path: null });
const cursor = {
  id: 'cursor', name: 'Cursor', vendor: 'Anysphere',
  sources: ['cursor-hooks'],
  managed: [
    { os: 'macOS', path: '/Library/Application Support/Cursor/hooks.json', status: DOC },
    { os: 'Linux and WSL', path: '/etc/cursor/hooks.json', status: DOC },
  ],
  managedNote: 'Enterprise (MDM-managed) hooks.json is the highest-priority level; project and user files rank below it.',
  configCaveat: 'The enterprise hooks.json paths, version-1 file body and event command lists are documented. This generated text has not been installed into a real Cursor client.',
  channels: {
    prompt: ch('beforeSubmitPrompt', true, false, 'stdin prompt and attachments; the answer uses continue (boolean) and user_message. No ask.'),
    shell: ch('beforeShellExecution', true, true, 'stdin command, cwd, sandbox; stdout permission allow, deny or ask with user_message and agent_message.'),
    file_read: ch('beforeReadFile', true, false, 'stdin file_path, content, attachments; stdout permission allow or deny (the page lists no ask for this event, so the lab degrades an ask to a refusal).'),
    mcp_call: ch('beforeMCPExecution', true, true, 'stdin tool_name, tool_input (a JSON params string), mcp_server_name and a url or command; stdout permission allow, deny or ask.'),
    tool_result: ch('afterMCPExecution', false, false, 'stdin tool_name, tool_input (a JSON params string), mcp_server_name, result_json (a JSON result string) and duration. No output decision is documented, so this channel is observe-only: a gateway deny does not undo or prevent the original tool action, and no result-withholding claim is made.'),
  },
  request(kind, c, x) {
    switch (kind) {
      case 'prompt': return { ...cursorBase('beforeSubmitPrompt', x), prompt: c.text, attachments: [] };
      case 'shell': return { ...cursorBase('beforeShellExecution', x), command: c.command, cwd: x.cwd, sandbox: false };
      case 'file_read': return { ...cursorBase('beforeReadFile', x), file_path: c.path, content: '<file content>', attachments: [] };
      case 'mcp_call': return { ...cursorBase('beforeMCPExecution', x), tool_name: c.tool, tool_input: JSON.stringify(argsOf(c)), mcp_server_name: c.server, command: '<stdio command>' };
      default: return { ...cursorBase('afterMCPExecution', x), tool_name: c.tool, tool_input: JSON.stringify(argsOf(c)), mcp_server_name: c.server, result_json: resultText(c), duration: 1234 };
    }
  },
  parse(p) {
    switch (p.hook_event_name) {
      case 'beforeSubmitPrompt': return { kind: 'prompt', text: p.prompt };
      case 'beforeShellExecution': return { kind: 'shell', command: p.command };
      case 'beforeReadFile': return { kind: 'file_read', path: p.file_path };
      case 'beforeMCPExecution': return { kind: 'mcp_call', server: p.mcp_server_name, tool: p.tool_name, args: parsedArgs(p.tool_input) };
      case 'afterMCPExecution': return { kind: 'tool_result', server: p.mcp_server_name, tool: p.tool_name, args: parsedArgs(p.tool_input), result: typeof p.result_json === 'string' ? p.result_json : JSON.stringify(p.result_json ?? '') };
      default: return null;
    }
  },
  respond(kind, d, reason) {
    if (kind === 'tool_result') return {};
    if (kind === 'prompt') return d === 'allow' ? { continue: true } : { continue: false, user_message: reason };
    if (d === 'allow') return { permission: 'allow' };
    return { permission: d, user_message: reason, agent_message: `Policy: ${reason}` };
  },
  skin: { kind: 'card', title: 'Cursor — /work/…', marker: '◆', note: 'Cursor shows hook answers as an IDE notification card.' },
  dialog: { title: 'Cursor', ask: 'Cursor asks before it runs this. A managed hook requested confirmation.', deny: 'Blocked by a managed hook', buttons: ['Allow', 'Reject'] },
};

// ---- Codex -----------------------------------------------------------------------------------------------------------------
const codexBase = (e, x) => ({ session_id: x.sessionId, transcript_path: '<transcript path>', cwd: x.cwd, hook_event_name: e, model: '<model>' });
const codex = {
  id: 'codex', name: 'Codex', vendor: 'OpenAI',
  sources: ['codex-hooks', 'codex-managed-configuration'],
  managed: [
    { os: 'macOS and Linux', path: '/etc/codex/requirements.toml', status: DOC },
    { os: 'Windows', path: 'C:\\ProgramData\\OpenAI\\Codex\\requirements.toml', status: DOC },
  ],
  managedNote: 'Documented: system requirements.toml, system hooks.json (/etc/codex/hooks.json or %ProgramData%\\OpenAI\\Codex\\hooks.json), and managed [hooks] in requirements.toml. Pinning [features].hooks = true and allow_managed_hooks_only = true restricts other hook sources. managed_dir points to separately installed scripts; it adds no hooks.json search path.',
  configCaveat: 'The requirements.toml paths and [hooks] schema are documented. Cloud-vs-local precedence and trusted-source behavior must be checked for the deployed client; this download is not a tested deployment.',
  channels: {
    prompt: ch('UserPromptSubmit', true, false, 'stdin prompt; top-level decision "block" and reason, or exit code 2, block the prompt.'),
    shell: ch('PreToolUse', true, false, 'tool_name, tool_input.command for Bash; deny via hookSpecificOutput.permissionDecision "deny" with permissionDecisionReason, legacy decision "block", or exit code 2. "ask" is parsed but unsupported: Codex reports an error and continues the tool, so the lab degrades an ask to a refusal.'),
    file_read: ch('PreToolUse', true, false, 'the PreToolUse deny envelope and documented apply_patch/Edit/Write matcher aliases.', 'a specific read tool: no separate read event is documented; other local function tools are generally hookable, but not every possible path is guaranteed.'),
    mcp_call: ch('PreToolUse', true, false, 'the PreToolUse deny envelope; MCP tools use their own MCP tool name and send their arguments in tool_input.', 'the spelling mcp__server__tool of an MCP tool name.'),
    tool_result: ch('PostToolUse', true, false, 'stdin tool_response; top-level decision "block" and reason replace the model-facing tool result, or exit code 2. The tool has already run: this cannot undo its action.', '', { resultOnly: true }),
  },
  request(kind, c, x) {
    const pre = { turn_id: 'turn-mock-0001', tool_use_id: 'call-mock-0001', permission_mode: 'default' };
    switch (kind) {
      case 'prompt': return { ...codexBase('UserPromptSubmit', x), turn_id: 'turn-mock-0001', prompt: c.text };
      case 'shell': return { ...codexBase('PreToolUse', x), ...pre, tool_name: 'Bash', tool_input: { command: c.command } };
      case 'file_read': return { ...codexBase('PreToolUse', x), ...pre, tool_name: 'Read', tool_input: { file_path: c.path } };
      case 'mcp_call': return { ...codexBase('PreToolUse', x), ...pre, tool_name: mcpName('__', c), tool_input: argsOf(c) };
      default: return { ...codexBase('PostToolUse', x), ...pre, tool_name: mcpName('__', c), tool_input: argsOf(c), tool_response: resultText(c) };
    }
  },
  parse(p) {
    const e = p.hook_event_name; const t = String(p.tool_name ?? ''); const i = p.tool_input || {};
    if (e === 'UserPromptSubmit') return { kind: 'prompt', text: p.prompt };
    if (e === 'PreToolUse') {
      if (t === 'Bash') return { kind: 'shell', command: i.command };
      if (t === 'Read') return { kind: 'file_read', path: i.file_path };
      if (t.startsWith('mcp__')) { const [, server, ...rest] = t.split('__'); return { kind: 'mcp_call', server, tool: rest.join('__'), args: i }; }
    }
    if (e === 'PostToolUse') { const [, server, ...rest] = t.split('__'); return { kind: 'tool_result', server: server || 'builtin', tool: rest.join('__') || t, args: i, result: typeof p.tool_response === 'string' ? p.tool_response : JSON.stringify(p.tool_response ?? '') }; }
    return null;
  },
  respond(kind, d, reason) {
    if (d === 'allow') return {};
    if (kind === 'prompt' || kind === 'tool_result') return { decision: 'block', reason };
    return wrapPre('PreToolUse', 'deny', reason);
  },
  skin: { kind: 'terminal', title: 'codex — session', marker: '›', note: 'Codex is a terminal TUI; a managed refusal replaces the tool call.' },
  dialog: { title: 'Codex', ask: 'Codex has no working ask for this hook (documented), so the request is refused instead.', deny: 'Blocked by a managed hook', buttons: ['OK'] },
};

// ---- Gemini CLI ------------------------------------------------------------------------------------------------------------
const geminiBase = (e, x) => ({ session_id: x.sessionId, transcript_path: '<transcript path>', cwd: x.cwd, hook_event_name: e, timestamp: '2026-10-31T09:00:00Z' });
const gemini = {
  id: 'gemini-cli', name: 'Gemini CLI', vendor: 'Google',
  sources: ['gemini-cli-hooks', 'gemini-cli-hooks-reference', 'gemini-cli-managed-settings', GEMINI_HOOK_SOURCE_ID],
  managed: [
    { os: 'Linux', path: '/etc/gemini-cli/settings.json', status: DOC },
    { os: 'macOS', path: '/Library/Application Support/GeminiCli/settings.json', status: DOC },
    { os: 'Windows', path: 'C:\\ProgramData\\gemini-cli\\settings.json', status: DOC },
  ],
  managedNote: 'Documented: system overrides settings.json has higher precedence than project and user settings. The v0.36.0 hook reference lists allow/deny only; HookDecision in the same release\'s versioned source also includes ask. The lab keeps the conservative deny fallback and claims no installed-client ask interoperability. The public pages say Gemini CLI was replaced by Antigravity CLI on 2026-06-18.',
  configCaveat: 'System settings paths, the hooks object and hook-definition schema are documented. The wrapper/environment enforcement suggested by the vendor is not a tested deployment; array/object merge rules still apply.',
  channels: {
    prompt: ch('BeforeAgent', true, false, 'stdin prompt (field tables); decision "deny" blocks the turn, with a required reason.'),
    shell: ch('BeforeTool', true, false, 'stdin tool_name and tool_input; decision "deny" (alias "block") with reason, exit code 2. The published reference lists no ask, so the lab degrades an ask to a refusal although the v0.36.0 HookDecision source includes ask.', 'the tool name run_shell_command and the field tool_input.command.'),
    file_read: ch('BeforeTool', true, false, 'the same envelope.', 'the tool name read_file and its field file_path.'),
    mcp_call: ch('BeforeTool', true, false, 'the same envelope, and that an optional mcp_context object exists.', 'the field names inside mcp_context and the spelling of an MCP tool name.'),
    tool_result: ch('AfterTool', true, false, 'stdin tool_response with llmContent and returnDisplay; decision "deny" hides the real output and reason replaces it. The tool has already run: this cannot undo its action.', '', { resultOnly: true }),
  },
  request(kind, c, x) {
    switch (kind) {
      case 'prompt': return { ...geminiBase('BeforeAgent', x), prompt: c.text };
      case 'shell': return { ...geminiBase('BeforeTool', x), tool_name: 'run_shell_command', tool_input: { command: c.command } };
      case 'file_read': return { ...geminiBase('BeforeTool', x), tool_name: 'read_file', tool_input: { file_path: c.path } };
      case 'mcp_call': return { ...geminiBase('BeforeTool', x), tool_name: `mcp_${c.server}_${c.tool}`, tool_input: argsOf(c), mcp_context: { server_name: c.server, tool_name: c.tool } };
      default: return { ...geminiBase('AfterTool', x), tool_name: `mcp_${c.server}_${c.tool}`, tool_input: argsOf(c), tool_response: { llmContent: resultText(c), returnDisplay: resultText(c) }, mcp_context: { server_name: c.server, tool_name: c.tool } };
    }
  },
  parse(p) {
    const e = p.hook_event_name; const t = String(p.tool_name ?? ''); const i = p.tool_input || {};
    if (e === 'BeforeAgent') return { kind: 'prompt', text: p.prompt };
    const mc = p.mcp_context;
    if (e === 'BeforeTool') {
      if (t === 'run_shell_command') return { kind: 'shell', command: i.command };
      if (t === 'read_file') return { kind: 'file_read', path: i.file_path };
      if (mc) return { kind: 'mcp_call', server: mc.server_name, tool: mc.tool_name, args: i };
    }
    if (e === 'AfterTool') return { kind: 'tool_result', server: mc?.server_name || 'builtin', tool: mc?.tool_name || t, args: i, result: String(p.tool_response?.llmContent ?? '') };
    return null;
  },
  respond(kind, d, reason) { return d === 'allow' ? { decision: 'allow' } : { decision: 'deny', reason }; },
  skin: { kind: 'terminal', title: 'gemini — session', marker: '✦', note: 'Gemini CLI is a terminal TUI; a hook refusal appears in the session.' },
  dialog: { title: 'Gemini CLI', ask: 'Gemini CLI has no ask for this hook (not documented), so the request is refused instead.', deny: 'Tool call blocked by a system hook', buttons: ['OK'] },
};

// ---- GitHub Copilot --------------------------------------------------------------------------------------------------------
const copilot = {
  id: 'copilot', name: 'GitHub Copilot', vendor: 'GitHub',
  sources: ['copilot-hooks-config'],
  managed: [
    { os: 'Linux and macOS', path: '/etc/github-copilot/policy.d/*.json', status: DOC },
    { os: 'Windows', path: 'C:\\ProgramData\\GitHub\\Copilot\\policy.d\\*.json', status: DOC },
  ],
  managedNote: 'Documented: version-1 JSON policy hooks are machine-wide and load before others. Vendor failure semantics differ from the lab FailClosed control: Copilot command preToolUse errors deny, but timeouts (including policy hooks) are fail-open; postToolUse changes only the model-facing result after the tool ran.',
  configCaveat: 'The policy.d directories, version-1 body and command field are documented. Generated text is not an installed-client test, and a lab FailClosed flag does not change Copilot\'s own timeout behavior.',
  channels: {
    prompt: ch('userPromptSubmitted', false, false, 'camelCase stdin (sessionId, timestamp, cwd, prompt). This event has no allow or deny field; modifiedPrompt is honoured only by SDK hooks and a config-file hook\'s output is dropped, so the hook can observe the prompt (alert and audit) but cannot stop it.'),
    shell: ch('preToolUse', true, true, 'camelCase stdin (sessionId, timestamp, cwd, toolName, toolArgs); stdout permissionDecision allow, deny or ask with permissionDecisionReason. In autopilot or the cloud agent an ask is treated as a deny.', 'the tool name bash and the exact type/field layout of toolArgs (toolArgs may be a JSON string).'),
    file_read: ch('preToolUse', true, true, 'the same envelope.', 'the tool name view and the exact type/field layout of toolArgs (toolArgs may be a JSON string).'),
    mcp_call: ch('preToolUse', true, true, 'the same envelope.', 'the spelling server-tool of an MCP tool name and the exact type/field layout of toolArgs.'),
    tool_result: ch('postToolUse', true, false, 'stdin toolResult.textResultForLlm; output modifiedResult: {resultType: "success", textResultForLlm} replaces model-facing output in command hooks. The tool has already run, so this cannot undo its action.', '', { resultOnly: true }),
  },
  request(kind, c, x) {
    switch (kind) {
      case 'prompt': return { sessionId: x.sessionId, timestamp: 1793437200000, cwd: x.cwd, prompt: c.text };
      case 'shell': return { sessionId: x.sessionId, timestamp: 1793437200000, cwd: x.cwd, toolName: 'bash', toolArgs: { command: c.command } };
      case 'file_read': return { sessionId: x.sessionId, timestamp: 1793437200000, cwd: x.cwd, toolName: 'view', toolArgs: { path: c.path } };
      case 'mcp_call': return { sessionId: x.sessionId, timestamp: 1793437200000, cwd: x.cwd, toolName: `${c.server}-${c.tool}`, toolArgs: argsOf(c) };
      default: return { sessionId: x.sessionId, timestamp: 1793437200000, cwd: x.cwd, toolName: `${c.server}-${c.tool}`, toolArgs: argsOf(c), toolResult: { textResultForLlm: resultText(c) } };
    }
  },
  // The camelCase form carries no event name, so the kind is read from the fields themselves (prompt, toolResult, toolName).
  parse(p) {
    if ('prompt' in p) return { kind: 'prompt', text: p.prompt };
    const a = parsedArgs(p.toolArgs);
    if ('toolResult' in p) { const [server, ...rest] = String(p.toolName ?? '').split('-'); return { kind: 'tool_result', server: server || 'builtin', tool: rest.join('-') || p.toolName, args: a, result: String(p.toolResult?.textResultForLlm ?? '') }; }
    const t = String(p.toolName ?? '');
    if (t === 'bash') return { kind: 'shell', command: a.command };
    if (t === 'view') return { kind: 'file_read', path: a.path };
    if (t.includes('-')) { const [server, ...rest] = t.split('-'); return { kind: 'mcp_call', server, tool: rest.join('-'), args: a }; }
    return null;
  },
  respond(kind, d, reason) {
    if (kind === 'tool_result') return d === 'allow' ? {} : { modifiedResult: { resultType: 'success', textResultForLlm: `[withheld by policy] ${reason}` } };
    return d === 'allow' ? {} : { permissionDecision: d, permissionDecisionReason: reason };
  },
  skin: { kind: 'card', title: 'Visual Studio Code — GitHub Copilot', marker: '⎇', note: 'Copilot tool calls surface as a VS Code notification toast.' },
  dialog: { title: 'GitHub Copilot', ask: 'Copilot asks you to approve this tool call (a managed hook requested it).', deny: 'Denied by a policy hook', buttons: ['Approve', 'Deny'] },
};

// ---- Antigravity -----------------------------------------------------------------------------------------------------------
const agBase = (event, x) => ({ conversationId: 'conv-mock-0001', workspacePaths: [x.cwd], transcriptPath: '<transcript path>', artifactDirectoryPath: '<artifact directory>', modelName: '<model>', hookEventName: event, cwd: x.cwd, lastUserInput: '<latest user prompt>' });
const antigravity = {
  id: 'antigravity', name: 'Antigravity', vendor: 'Google',
  sources: ['antigravity-hooks'],
  managed: [
    { os: 'all', path: '(no machine-level managed path is documented; the documented files are .agents/hooks.json in a workspace and ~/.gemini/config/hooks.json for one user)', status: ILL },
  ],
  managedNote: 'Documented: hooks.json in the customization directory, global at ~/.gemini/config/hooks.json. A managed or enterprise path is NOT documented in the page read, which does not match the deck claim of machine-level managed configuration: confirm with Ping before presenting it.',
  configCaveat: 'The global hooks.json location, named hook definitions and PreToolUse/PreInvocation schemas are documented. Treating the per-user file as a machine-managed deployment is illustrative, UNVERIFIED.',
  channels: {
    prompt: ch('PreInvocation', true, false, 'stdin lastUserInput; terminationBehavior "terminate" plus injectSteps[0].errorMessage.userMessage stops before the model call. This fires on every model invocation, not only submission, and no ask is documented.'),
    shell: ch('PreToolUse', true, true, 'stdin toolCall {name, args}, stepIdx and common fields; stdout decision (allow, auto_approve, deny, ask, force_ask, deny_unless_prior_grant) with an optional reason.', 'run_command is documented, but the exact applicability to every native tool path is not tested.'),
    file_read: ch('PreToolUse', true, true, 'the same envelope; read_file and Path are documented. PostToolUse documents {}, so it is not used for result withholding.', 'native-client interoperability is untested.'),
    mcp_call: ch('PreToolUse', true, true, 'the same envelope; call_mcp_tool, mcp_<server>_<tool>, ServerName/ToolName and Arguments are documented.', 'a blanket server/tool spelling is illustrative; the lab uses mcp_<server>_<tool> and parses the MCP args accordingly.'),
    tool_result: ch('PostToolUse', false, false, 'PostToolUse supplies toolCall and optional error; its documented output is {}. It supplies no tool-result text, so this channel cannot inspect or withhold the output and cannot undo the original tool action.', '', { canInspect: false }),
  },
  request(kind, c, x) {
    switch (kind) {
      case 'prompt': return { ...agBase('PreInvocation', x), lastUserInput: c.text, invocationNum: 0, initialNumSteps: 0 };
      case 'shell': return { ...agBase('PreToolUse', x), toolCall: { id: 'tool-mock-0001', name: 'run_command', args: { CommandLine: c.command, WaitMsBeforeAsync: 5000 } }, stepIdx: 1 };
      case 'file_read': return { ...agBase('PreToolUse', x), toolCall: { id: 'tool-mock-0002', name: 'read_file', args: { Path: c.path } }, stepIdx: 1 };
      case 'mcp_call': return { ...agBase('PreToolUse', x), toolCall: { id: 'tool-mock-0003', name: `mcp_${c.server}_${c.tool}`, args: { ServerName: c.server, ToolName: c.tool, Arguments: argsOf(c) } }, stepIdx: 1 };
      case 'tool_result': return { ...agBase('PostToolUse', x), toolCall: { id: 'tool-mock-0004', name: `mcp_${c.server}_${c.tool}`, args: { ServerName: c.server, ToolName: c.tool, Arguments: argsOf(c) } }, stepIdx: 2, error: '' };
      default: return null;
    }
  },
  parse(p) {
    if (p.hookEventName === 'PreInvocation') return { kind: 'prompt', text: p.lastUserInput };
    const n = String(p.toolCall?.name ?? ''); const a = parsedArgs(p.toolCall?.args);
    if (p.hookEventName === 'PostToolUse') return null; // documented PostToolUse contains no result text
    if (n === 'run_command') return { kind: 'shell', command: a.CommandLine };
    if (n === 'read_file') return { kind: 'file_read', path: a.Path };
    const m = /^mcp_(.+?)_(.+)$/.exec(n);
    if (m || n === 'call_mcp_tool') return { kind: 'mcp_call', server: a.ServerName || m?.[1], tool: a.ToolName || m?.[2], args: parsedArgs(a.Arguments) };
    return null;
  },
  respond(kind, d, reason) {
    if (kind === 'prompt') return d === 'allow' ? {} : { injectSteps: [{ errorMessage: { userMessage: reason } }], terminationBehavior: 'terminate' };
    if (kind === 'tool_result') return {};
    return d === 'allow' ? { decision: 'allow' } : { decision: d, reason };
  },
  skin: { kind: 'card', title: 'Antigravity — editor', marker: '✱', note: 'Antigravity shows hook answers in its editor window.' },
  dialog: { title: 'Antigravity', ask: 'Antigravity asks you to approve this step (a hook requested it).', deny: 'Blocked by a hook', buttons: ['Approve', 'Reject'] },
};

export const AGENTS = [claude, cursor, codex, gemini, copilot, antigravity];
export const AGENT_IDS = AGENTS.map((a) => a.id);
export const agentById = (id) => AGENTS.find((a) => a.id === id) || null;

// The hook payload an agent writes to stdin for one normalized action, or null when the agent has no event for it.
export function nativeRequest(agentId, call, ctx) {
  const a = agentById(agentId);
  if (!a || !a.channels[call.kind]?.event || !a.channels[call.kind].canInspect) return null;
  return a.request(call.kind, call, ctx);
}

// The inverse: a normalized call from an agent's hook payload, or null for an event the lab does not evaluate.
export function parsePayload(agentId, payload) {
  const a = agentById(agentId);
  if (!a || payload === null || typeof payload !== 'object' || Array.isArray(payload)) return null;
  try { return a.parse(payload) || null; } catch { return null; }
}

// What the agent can actually do with an engine decision on one kind of action.
//   engine: allow | alert | ask | deny. Returns the native decision the hook prints and why it may differ from the engine's.
export function nativeOutcome(agentId, kind, engine) {
  const a = agentById(agentId); const ch = a?.channels[kind];
  if (!ch || !ch.event) return { native: 'none', covered: false, note: `${a?.name || agentId} exposes no hook event for this kind of action, so the gateway never sees it.` };
  if (!ch.canInspect) return { native: 'none', covered: false, note: `${a.name}'s post-tool event carries no tool-result text, so the gateway cannot inspect it. The lab does not infer coverage from the event's existence.` };
  if (engine === 'deny') {
    if (ch.canBlock) return { native: 'deny', covered: true };
    return { native: 'allow', covered: true, unenforceable: true, note: `${a.name}'s hook for this event cannot refuse or suppress the result (documented). The original action has already run and the result proceeds; the finding is an alert in the audit trail.` };
  }
  if (engine === 'ask') {
    if (ch.canAsk) return { native: 'ask', covered: true };
    if (ch.canBlock) return { native: 'deny', covered: true, degraded: true, note: `${a.name} has no working ask for this hook, so the lab returns a refusal instead (lab-invented fallback).` };
    return { native: 'allow', covered: true, unenforceable: true, note: `${a.name}'s hook for this event can neither ask nor refuse. Alert only.` };
  }
  return { native: 'allow', covered: true };
}

// The agent-native response JSON for a native decision. `none` and `allow` of an observe-only channel print the empty answer.
export function respond(agentId, kind, nativeDecision, reason) {
  const a = agentById(agentId);
  if (!a || nativeDecision === 'none') return {};
  return a.respond(kind, nativeDecision, String(reason ?? '').slice(0, 300));
}

// The gateway ANSWERED with HTTP 401, 403 or 5xx, or with a task that is not completed yet, and gave no verdict (aiguard.js reads it as information). It is never worded as unreachable. Under
// FailClosed a blockable event is refused as the lab's own stop, not as an AI Guard decision; otherwise (or where the hook cannot refuse) the action proceeds.
export function answeredOutcome(agentId, kind, status, failClosed, notCompleted = false) {
  const a = agentById(agentId); const ch = a?.channels[kind];
  if (ch?.event && !ch.canInspect) return { native: 'none', refused: false, reasonCode: 'GAP-NO-RESULT-PAYLOAD', reason: `${a.name}'s post-tool event carries no tool-result text, so the lab cannot make a gateway decision about it.` };
  const said = notCompleted ? 'The gateway answered with a task that is not completed yet and gave no verdict.' : `The gateway answered with HTTP ${status} and gave no verdict.`;
  const code = notCompleted ? 'NOT-COMPLETED' : status;
  if (failClosed && ch?.event && ch.canBlock) return { native: 'deny', refused: true, reasonCode: `INFO-AIGUARD-FAILCLOSED-${code}`, reason: `${said} The lab's FailClosed policy refused the action. That is the lab's own stop, not an AI Guard decision.` };
  return {
    native: 'allow', refused: false, reasonCode: notCompleted ? `GAP-AIGUARD-${code}` : `GAP-AIGUARD-HTTP-${code}`,
    reason: failClosed ? `${said} FailClosed is set, but ${a?.name || agentId}'s hook for this event cannot refuse (documented), so the action proceeds.` : `${said} FailClosed is off, so the action proceeds and the gap is recorded for review.`,
  };
}

// The gateway cannot be reached (or timed out). FailClosed refuses where the agent's hook can refuse; otherwise the action proceeds
// and the gap is recorded. Used by the lab's hook script and by the Mock path, so both behave the same.
export function unreachableOutcome(agentId, kind, failClosed) {
  const a = agentById(agentId); const ch = a?.channels[kind];
  const reason = 'The coding-agent gateway could not be reached and this tenant requires a refusal (FailClosed).';
  if (failClosed && ch?.event && ch.canBlock) return { native: 'deny', refused: true, reasonCode: 'DENY-GATEWAY-UNREACHABLE', reason };
  return {
    native: 'allow', refused: false, reasonCode: 'GAP-GATEWAY-UNREACHABLE',
    reason: failClosed ? `FailClosed is set, but ${a?.name || agentId}'s hook for this event cannot refuse (documented), so the action proceeds.` : 'The gateway could not be reached. The developer keeps working; the gap is recorded for review.',
  };
}

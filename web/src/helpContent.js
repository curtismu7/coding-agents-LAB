// What the Help dialog says. Plain, and as hedged as the rest of the lab (rule 2): what was measured, what is simulated, what is UNVERIFIED.
export const HELP_SECTIONS = [
  {
    heading: "What this lab is",
    body: [
      "A simulation of how coding agents (Claude Code, Cursor, Codex, Gemini CLI, GitHub Copilot and Antigravity) run a local security hook, and what a gateway behind the hook can decide. The agents, the device identity and the actions stay simulated, except \"Claude Code (real program)\" on the Agent tab, where the actual claude program runs for real in a throwaway folder under the OS temp directory with a scripted local model. Agent configuration is written only inside a real-agent run's throwaway folder, never in your own.",
      "Two modes: Mock and Real. Mock reads a table, and judges an action you type with the lab's own rules. Real is your AI Gateway when its URL and bearer are both set. With neither set Real runs offline: this lab's own rules answer the hook, nothing leaves the machine, and every result says so. With only one set Real does not run."
    ]
  },
  {
    heading: "Public sources vs simulation vs tenant evidence",
    body: [
      "PUBLIC SOURCE: vendor hook contracts were checked 2026-11-30 and tagged documented; lab protocol rehearsal and the narrowly scoped real gateway observations are separate evidence layers, not installed-client verification.",
      "SIMULATED: the six agents' behaviour, the gateway's detection rules (known gaps are listed in the README — shell quoting tricks, paraphrases and middle-of-field secrets are not seen), and every decision in Mock mode.",
      "UNVERIFIED: broader product claims remain Ping release claims (release 2026-11-02). The 2026-11-30 synthetic sweep observed six recognizable gateway policy blocks, 35 inconclusive replies and one locally uncovered channel. That sweep did not test managed deployment, verified identity, an installed editor or original tool-action prevention."
    ]
  },
  {
    heading: "How to use the page",
    body: [
      "Four tabs: Agent (the default), How it works (Agents, Diagram, Provenance), Setup (Config, Gateway down, Run with Claude Code) and Talk track. Old links to a former tab open the tab and section that hold it now. Provenance: one mock git push through the lab's own mock proxy; an agent's push gets a trailer line naming the agent, the developer's own push gets none, and an unreachable proxy continues and records a gap or refuses under FailClosed (the key and the line form are lab-invented).",
      "Agents: pick one of the six agents, then one kind of action; you see the managed configuration it reads, the request it writes to the hook, and the hook's native answer. Agent: pick an agent; its own window is on the left (the drawn Claude and Cursor windows in Mock, a chat for the others) and the evidence of its last hook decision beside it: the steps drawn as they arrive, the decision, the hook request, the native answer and the agent's own permission dialog. Nothing runs until you pick a prompt or send one. Every action is in the chat's prompt list (Try one and All prompts); in Mock the type box judges your own action with the lab's rules: type a prompt, or start with $ or run: (a shell command), read: (a file path, no spaces), mcp: (server, tool, input) or tool result: (a tool's output); without one of these markers it is a prompt, and so is anything with a credential in it, whatever its marker, so the prompt rule refuses it. The drawn Claude and Cursor windows do the same with their own type boxes, and list all seven actions. The evidence column's views include Action (the action and its lesson) and Logs (what each layer logged for the run). The audit trail is in How it works. Hide the evidence folds that column and keeps the chat. \"Claude Code (real program)\" in the same picker is the actual claude program in a terminal (Real, host run only). Gateway down: toggle Gateway: reachable / Gateway: unreachable and FailClosed true (refuse) / false (keep working), then Run the action.",
      "The Claude window (drawn by this lab, not a product screenshot) defaults to offline scripts: pick a prompt and it runs at once, free. Claude API · text only has no tools. Real Claude · simulated tools uses real API text and tool requests in the lab's own loop: listing and reading act on browser-held files, writes need separate approval, and every model submission needs its own consent, up to eight paid submissions per task (you can reply in words to a reply in words; the window shows how many are used). A prompt chip on a paid source only fills the box. This is not an installed client or a Privilege decision. Run with Claude Code is read-only guidance for the actual vendor client.",
      "Config: edit the CodingAgent config (Enabled, FailClosed, Agents, Gateways) and Apply JSON; the generated managed-configuration text is display-and-download only. Diagram: ReactFlow with Simulate, Pause/Resume, Next and Reset positions and walkthrough."
    ]
  },
  {
    heading: "Mode honesty",
    body: "The header badge shows the mode the server runs: Mock (tables) or Real, and in Real whether your AI Gateway or this lab's rules (offline) answer. Until the server answers, the banner honestly says 'SIMULATED, MOCK or REAL mode'. The state follows the settings, never a choice on the page: both gateway settings set means your AI Gateway decides, and a gateway that fails is the failure policy, never the lab's rules; neither set means offline, labelled \"Offline: decided by this lab's rules, not your AI Gateway\"; only one set means Real is disabled and the reason names the missing setting. A refused switch stays in the old mode and says why."
  },
  {
    heading: "Masking, and what to type",
    body: "Anything you type is masked on the way out — a heuristic, not a guarantee. Do not type a real credential into a lab: some shapes (short tokens, bare words) are not masked."
  }
];

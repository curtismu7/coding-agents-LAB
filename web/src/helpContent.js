// What the Help dialog says. Plain, and as hedged as the rest of the lab (rule 2): what was measured, what is simulated, what is UNVERIFIED.
export const HELP_SECTIONS = [
  {
    heading: "What this lab is",
    body: [
      "A simulation of how coding agents (Claude Code, Cursor, Codex, Gemini CLI, GitHub Copilot and Antigravity) run a local security hook, and what a gateway behind the hook can decide. The agents, the device identity and the actions stay simulated, and no agent configuration is written anywhere.",
      "Live mode (owner-run, still local) runs a real hook script as a child process exactly as an agent would: the agent's JSON on stdin, the allow, deny or ask on stdout. It POSTs the event over loopback only. Live never leaves loopback and never touches a tenant."
    ]
  },
  {
    heading: "Public sources vs simulation vs tenant evidence",
    body: [
      "PUBLIC SOURCE: vendor hook contracts were checked 2026-11-30 and tagged documented; lab protocol rehearsal and the narrowly scoped live gateway observations are separate evidence layers, not installed-client verification.",
      "SIMULATED: the six agents' behaviour, the gateway's detection rules (known gaps are listed in the README — shell quoting tricks, paraphrases and middle-of-field secrets are not seen), and every decision in Mock mode.",
      "UNVERIFIED: broader product claims remain Ping release claims (release 2026-11-02). The 2026-11-30 synthetic sweep observed six recognizable gateway policy blocks, 35 inconclusive replies and one locally uncovered channel. It did not test managed deployment, verified identity, an installed editor or original tool-action prevention."
    ]
  },
  {
    heading: "How to use the page",
    body: [
      "Tabs: Agents, Evaluate, Run with Claude Code, Gateway down, Provenance, Config, Diagram, Talk track. Provenance: one mock git push through the lab's own mock proxy; an agent's push gets a trailer line naming the agent, the developer's own push gets none, and an unreachable proxy continues and records a gap or refuses under FailClosed (the key and the line form are lab-invented).",
      "Agents: pick one of the six agents, then one kind of action; you see the managed configuration it reads, the request it writes to the hook, and the hook's native answer. Evaluate: pick an Agent and one of the Action buttons, then Run through the hook; you see the gateway's evaluation and the same answer drawn as the agent's own permission dialog. Gateway down: toggle Gateway: reachable / Gateway: unreachable and FailClosed true (refuse) / false (keep working), then Run the action.",
      "The Claude terminal defaults to offline scripts. Claude API · text only has no tools. Real Claude · simulated tools uses real API text and tool requests in the lab's own loop: listing and reading act on browser-held files, writes need separate approval, and every model submission needs consent. This is not an installed client or a Privilege decision. Run with Claude Code is read-only guidance for the actual vendor client.",
      "Config: edit the CodingAgent config (Enabled, FailClosed, Agents, Gateways) and Apply JSON; the generated managed-configuration text is display-and-download only. Diagram: ReactFlow with Simulate, Pause/Resume, Next and Reset positions and walkthrough."
    ]
  },
  {
    heading: "Mode honesty",
    body: "The header badge shows the mode: Mock (tables), Live (local engine, loopback) or Real (live AI Guard, owner-only). Until the server answers, the banner honestly says 'SIMULATED, MOCK, LIVE or REAL mode'. The header switches between Mock and Real; only the server's CODING_AGENTS_LAB_MODE=live opens the page in Live, and an action you type yourself in Mock runs the same local engine. Switching to Real needs the AI Gateway settings; if they are missing the button is disabled with the server's reason, and a refused switch stays in the old mode and says why."
  },
  {
    heading: "Masking, and what to type",
    body: "Anything you type is masked on the way out — a heuristic, not a guarantee. Do not type a real credential into a lab: some shapes (short tokens, bare words) are not masked."
  }
];

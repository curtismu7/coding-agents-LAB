import "./ClaudeCodeGuide.css";

export const CLAUDE_CODE_GUIDE_SOURCES = {
  quickstart: {
    href: "https://code.claude.com/docs/en/quickstart",
    title: "Claude Code quickstart",
    description: "Current installation, sign-in, first-session and permission instructions.",
  },
  howWorks: {
    href: "https://code.claude.com/docs/en/how-claude-code-works",
    title: "How Claude Code works",
    description: "The vendor agent loop, built-in tools and the local access they can have.",
  },
  agentSdk: {
    href: "https://code.claude.com/docs/en/agent-sdk/quickstart",
    title: "Agent SDK quickstart",
    description: "A separate option for embedding an agent loop in your own application.",
  },
};

export default function ClaudeCodeGuide() {
  return (
    <article className="claude-guide" aria-labelledby="claude-guide-title" data-testid="claude-code-guide">
      <header className="claude-guide__header">
        <p className="claude-guide__eyebrow">Read-only field guide</p>
        <h2 id="claude-guide-title">Run with Claude Code</h2>
        <p className="claude-guide__lede">Choose the harness that matches what you want to explore. A real Claude model can sit behind either experience; the agent loop and the files it can touch are not the same.</p>
      </header>

      <section className="claude-guide__truth" aria-label="Two different harnesses">
        <article className="claude-guide__card" data-kind="lab">
          <p className="claude-guide__label">This lab · simulated tools</p>
          <h3>Real model. Lab-controlled workspace.</h3>
          <p className="claude-guide__distinction">This lab: <strong>real Claude API + lab agent loop + browser-held simulated files</strong>.</p>
          <ul className="claude-guide__facts">
            <li>The lab mediates the model&apos;s three custom file requests.</li>
            <li>The virtual project uses bounded <code>sandbox:/</code> names, not your disk.</li>
            <li>It is a chat window drawn by this lab, with at most eight paid submissions per task, each with its own consent.</li>
            <li>The server alone holds the API key; it is never sent to this page.</li>
          </ul>
        </article>
        <article className="claude-guide__card" data-kind="client">
          <p className="claude-guide__label">Actual Claude Code · vendor client</p>
          <h3>Vendor loop. Your local permissions.</h3>
          <p className="claude-guide__distinction">Actual Claude Code: <strong>vendor agent loop, actual file/shell tools with local user permissions</strong>.</p>
          <ul className="claude-guide__facts">
            <li>You install and start it yourself in your own terminal.</li>
            <li>Its built-in tools can read and edit files and run commands.</li>
            <li>Review its permission prompts; do not treat it as this sandbox.</li>
          </ul>
        </article>
      </section>

      <p className="claude-guide__note" data-testid="claude-guide-real-agent">This lab&apos;s <strong>Claude Code (real program)</strong>, one of the agents on the Agent tab, is a third thing: when the lab runs directly on your machine (not in Docker), it starts the actual claude program in a throwaway folder against a scripted stand-in model, so nothing goes to Anthropic.</p>

      <section className="claude-guide__section" aria-labelledby="claude-guide-difference">
        <div className="claude-guide__section-heading">
          <p className="claude-guide__eyebrow">Architecture, at a glance</p>
          <h3 id="claude-guide-difference">How the lab is different</h3>
        </div>
        <ol className="claude-guide__flow" aria-label="Browser, then real model requests, then simulated file handler">
          <li>
            <span className="claude-guide__flow-number" aria-hidden="true">01</span>
            <strong>Browser</strong>
            <span>Your prompt and the virtual project</span>
          </li>
          <li>
            <span className="claude-guide__flow-number" aria-hidden="true">02</span>
            <strong>Real model requests</strong>
            <span>Through the lab server; key stays there</span>
          </li>
          <li>
            <span className="claude-guide__flow-number" aria-hidden="true">03</span>
            <strong>Simulated file handler</strong>
            <span>Only confirmed virtual-file changes</span>
          </li>
        </ol>
        <p className="claude-guide__note">The model never receives local filesystem or shell access here. Listing and reading stay virtual; a proposed write changes the browser-held project only after you confirm it.</p>
      </section>

      <section className="claude-guide__section claude-guide__manual" aria-labelledby="claude-guide-steps">
        <div>
          <p className="claude-guide__eyebrow">Your machine, your choice</p>
          <h3 id="claude-guide-steps">Try the actual client safely</h3>
          <p>Use the official quickstart below for the current installation method. This page deliberately does not reproduce an installer, launch a client, or change client settings.</p>
          <pre className="claude-guide__commands" aria-label="Commands to enter manually in your own terminal"><code>cd /path/to/your/project{"\n"}claude</code></pre>
          <p className="claude-guide__note">Manual terminal commands only. Replace the example path with a project you intend to explore; no keys belong in these commands.</p>
        </div>
        <ol className="claude-guide__steps">
          <li><strong>Install from the vendor guide.</strong> Follow the quickstart for your operating system rather than copying an installation command from this lab.</li>
          <li><strong>Open your project and start the client yourself.</strong> Change to its directory, then enter <code>claude</code>. Complete the vendor&apos;s login prompts; never paste a credential into this lab.</li>
          <li><strong>Begin explore-only.</strong> Ask: <q>Explain the folder structure. Do not change files or run commands.</q> For a later small change, inspect the proposed action and approve it only when you explicitly intend that change.</li>
          <li><strong>Keep permissions deliberate.</strong> The cited vendor guides document <kbd>Shift</kbd> + <kbd>Tab</kbd> to cycle permission modes. Check the current guide for your installed version and follow its prompts to pause or exit.</li>
        </ol>
      </section>

      <aside className="claude-guide__sdk" aria-labelledby="claude-guide-sdk">
        <h3 id="claude-guide-sdk">Building your own loop instead?</h3>
        <p>The <strong>Agent SDK</strong> is a separate application-embedding option, not the installed Claude Code client. It is not a dependency of this lab; the lab implements its own small, bounded loop.</p>
      </aside>

      <nav className="claude-guide__section" aria-label="Official Anthropic documentation">
        <div className="claude-guide__section-heading">
          <p className="claude-guide__eyebrow">Primary sources</p>
          <h3>Read the current vendor documentation</h3>
        </div>
        <ul className="claude-guide__sources">
          {Object.entries(CLAUDE_CODE_GUIDE_SOURCES).map(([id, source]) => (
            <li key={id}>
              <a href={source.href} target="_blank" rel="noreferrer" data-testid={`claude-guide-source-${id}`}>
                <strong>{source.title}<span aria-hidden="true"> ↗</span></strong>
                <span>{source.description}</span>
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </li>
          ))}
        </ul>
        <p className="claude-guide__note">External documentation opens only when you choose a link. The lab never fetches these pages or starts an installation.</p>
      </nav>
    </article>
  );
}

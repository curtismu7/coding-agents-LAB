import { useCallback, useEffect, useRef, useState } from "react";
import TopMenu, { applyFontSize } from "./top-menu/TopMenu";
import ShelfLink from "./components/ShelfLink";
import VerifyMark from "./components/VerifyMark.jsx";
import AgentsTab from "./components/AgentsTab";
import EvaluateTab from "./components/EvaluateTab";
import GatewayTab from "./components/GatewayTab";
import ProvenanceTab from "./components/ProvenanceTab";
import ConfigTab from "./components/ConfigTab";
import DiagramTab from "./components/DiagramTab";
import TalkTrack from "./components/TalkTrack";
import AuditTab from "./components/AuditTab";
import ClaudeCodeGuide from "./components/ClaudeCodeGuide";
import HelpDialog from "./help-dialog/HelpDialog";
import { HELP_SECTIONS } from "./helpContent";
import { getJson, resetWorkspace, setMode } from "./api";

// Four tabs (spec docs/specs/2026-12-03-agent-tab-four-tabs.md). The former tabs are sections of the tab that holds them now; each keeps its own
// behaviour and test ids, and its old address still opens it.
export const TABS = [
  { id: "agent", label: "Agent" },
  { id: "how", label: "How it works" },
  { id: "setup", label: "Setup" },
  { id: "talk", label: "Talk track" },
];
export const SECTIONS = {
  how: [{ id: "agents", label: "Agents" }, { id: "diagram", label: "Diagram" }, { id: "provenance", label: "Provenance" }, { id: "audit", label: "Audit trail" }],
  setup: [{ id: "config", label: "Config" }, { id: "gateway", label: "Gateway down" }, { id: "claude-code", label: "Run with Claude Code" }],
};
// What an address opens: a tab, a section of it, and on the Agent tab whether the real Claude Code program is the agent picked (#real-agent).
export function routeOf(hash) {
  const h = String(hash || "").replace(/^#/, "");
  if (h === "evaluate" || h === "agent") return { tab: "agent", section: null };
  if (h === "real-agent") return { tab: "agent", section: "real-agent" };
  for (const [tab, list] of Object.entries(SECTIONS)) {
    if (h === tab) return { tab, section: list[0].id };
    if (list.some((s) => s.id === h)) return { tab, section: h };
  }
  if (h === "talk") return { tab: "talk", section: null };
  return { tab: "agent", section: null };
}
// The banner is never blank and never claims one mode before it knows: until the story answers it says both, honestly.
const TAIL = "Broader product claims remain Ping release claims, UNVERIFIED on our tenant (release 2026-11-02). Vendor docs, lab simulation and six scoped gateway block observations are separate evidence. Everywhere except \"Claude Code (real program)\" on the Agent tab, agents, identity and original tool actions stay simulated, and no person's own agent configuration is written. One exception: with \"Claude Code (real program)\" picked on the Agent tab, Claude Code itself runs for real (the actual claude program, in a throwaway folder under the OS temp directory that is deleted afterwards, with a scripted local model, its scripted tool calls really running inside that folder when the hook lets them, nothing leaving this machine except, in Real with an AI Gateway set, the one AI Gateway call the lab's server makes for its hook decisions). Everything else stays simulated.";
export const BANNER_UNKNOWN = `SIMULATED, MOCK or REAL mode. ${TAIL}`;
const PRESENTER_TALK = { agents: ["say-first", "managed", "emulation"], agent: ["native", "secrets", "identity"], "real-agent": ["native", "fail"], audit: ["identity"], gateway: ["fail"], provenance: ["provenance"], config: ["managed", "triton"], diagram: ["why-hook"] };
// The page keeps no mode of its own: the header shows what the server runs. The key below is only read to notice a browser that saved the removed third mode.
const OLD_MODE_KEY = "ca.mode";
export const SAVED_LIVE_NOTE = "This browser had the old Live mode saved. The Live mode is gone, so the page opened in Mock.";
export const SYNC_MS = 4000; // how often the page asks the server which mode it runs (another tab, or new settings, may have switched it)
// The two states of Real, in the words every Real result carries (the server's own labels).
const REAL_STATE_LINE = { gateway: "Decided by your AI Gateway", offline: "Offline: decided by this lab's rules, not your AI Gateway" };
const MODE_WORD = { mock: "Mock", real: "Real" };

const routeFromHash = () => routeOf(window.location.hash);
const savedOldLive = () => { try { return window.localStorage.getItem(OLD_MODE_KEY) === "live"; } catch { return false; } };

const THEME_KEY = "codingagents.theme";
const FONT_KEY = "codingagents.font";
const THEMES = [["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]];
function initialTheme() {
  try { const t = localStorage.getItem(THEME_KEY); if (t === "light" || t === "dark") return t; } catch { /* storage blocked */ }
  return "auto";
}
function initialFont() {
  try { const f = localStorage.getItem(FONT_KEY); if (f === "S" || f === "M" || f === "L") return f; } catch { /* storage blocked */ }
  return "M";
}

export default function App() {
  const [vertical, setVertical] = useState("airlines");
  const [story, setStory] = useState(null);
  const [mode, setModeState] = useState(null);
  const [config, setConfig] = useState(null);
  const [error, setError] = useState(null);
  const [route, setRoute] = useState(routeFromHash);
  const { tab, section } = route;
  const [lastRun, setLastRun] = useState(null); // the Agent tab's last run; the Diagram section shows its hops in the expanded boxes
  const [presenter, setPresenter] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [resetSignal, setResetSignal] = useState(0);
  const [resetMsg, setResetMsg] = useState("");
  const [real, setReal] = useState({ state: null, available: false, reason: "" }); // which state Real is in, from the server's settings
  const [modeNote, setModeNote] = useState("");
  const [savedLive] = useState(savedOldLive);
  const shown = useRef(null); // what the page shows now, for the sync to compare with
  const switching = useRef(false);
  const switches = useRef(0); // a mode check started before a switch is out of date, even if its answer arrives after the switch finished
  const [theme, setTheme] = useState(initialTheme);
  const [fontStep, setFontStep] = useState(initialFont);
  const pickTheme = (next) => {
    try { if (next === "auto") localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, next); } catch { /* not remembered */ }
    setTheme(next);
  };
  // The picker only sets data-theme; the shared stylesheet does the rest ("auto" follows the system setting).
  useEffect(() => { if (theme === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => { applyFontSize(fontStep); try { localStorage.setItem(FONT_KEY, fontStep); } catch { /* not remembered */ } }, [fontStep]);

  // The server's view of itself is the only source of the mode and of Real's state.
  const adopt = useCallback((view) => {
    const next = { mode: view?.source === "real" ? "real" : "mock", state: view?.realState ?? null };
    shown.current = next;
    setModeState(next.mode);
    setReal({ state: next.state, available: view?.realAvailable === true, reason: view?.realReason || "" });
  }, []);
  useEffect(() => {
    const open = async () => {
      let info = await getJson("/api/info").catch(() => null);
      let note = info?.note || "";
      if (savedLive) {
        // The old saved word may have come from Live or from the old Real button: either way it opens Mock, on the server too, so the header and the server agree.
        if (info && info.source !== "mock") { const r = await setMode("mock").catch(() => null); if (r?.ok) info = { ...info, ...r.body }; }
        note = !info || info.source === "mock" ? SAVED_LIVE_NOTE : "The Live mode is gone. The server could not be switched to Mock, so the header shows what it runs.";
      }
      try { window.localStorage.removeItem(OLD_MODE_KEY); } catch { /* storage blocked */ }
      if (!info) note = note || "The server did not answer, so the page opened in Mock.";
      adopt(info);
      setModeNote(note);
    };
    open();
  }, [adopt, savedLive]);
  // Another tab, or new settings after a restart, can change what the server runs: ask again on a timer and whenever the page is looked at.
  const sync = useCallback(async () => {
    if (!shown.current || switching.current) return;
    const asked = switches.current;
    const view = await getJson("/api/mode").catch(() => null);
    if (!view || switching.current || asked !== switches.current) return;
    const before = shown.current;
    if (view.source !== before.mode) setModeNote(`The server is now in ${MODE_WORD[view.source] || "Mock"}: it was switched elsewhere, or its settings changed.`);
    else if (view.source === "real" && view.realState !== before.state) setModeNote("The lab's Real settings changed.");
    adopt(view);
  }, [adopt]);
  useEffect(() => {
    const look = () => { if (document.visibilityState !== "hidden") sync(); };
    const timer = window.setInterval(look, SYNC_MS);
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", look); document.removeEventListener("visibilitychange", look); };
  }, [sync]);
  useEffect(() => {
    getJson(`/api/story?vertical=${encodeURIComponent(vertical)}`).then((j) => { setStory(j); setConfig((c) => c || structuredClone(j.defaultConfig)); setError(null); }, (e) => setError(e.message));
  }, [vertical]);
  useEffect(() => {
    const on = () => setRoute(routeFromHash());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  // Rule 19: the Mock/Real toggle POSTs the source to the server's runtime mode, and the page shows what the server answers. A refusal (Real with only one gateway setting) is a
  // note beside the mode, not an error: the page stays as it is, in the mode the server runs.
  const switchSource = useCallback(async (source) => {
    if (source === mode) return;
    switching.current = true; switches.current += 1;
    const r = await setMode(source).catch(() => null);
    switching.current = false;
    if (!r?.ok) { setModeNote(r?.body?.message || r?.body?.detail || `Could not switch to ${MODE_WORD[source] || source}. The page stays in the mode the server runs.`); sync(); return; }
    setModeNote("");
    adopt(r.body);
  }, [mode, adopt, sync]);
  // A section is named in the address (#diagram, #real-agent), so a link opens it again. A tab opens at the section it was last left at (its first, the
  // first time), and its own link does nothing while it is open: "Claude Code (real program)" stays picked, and a run in it keeps going.
  const lastSection = useRef({});
  lastSection.current[tab] = section;
  const go = (next) => { setRoute(next); try { window.history.replaceState(null, "", `#${next.section || next.tab}`); } catch { /* ignore */ } };
  const select = (id) => { if (id === tab) return; go({ tab: id, section: id in lastSection.current ? lastSection.current[id] : SECTIONS[id]?.[0].id ?? null }); };
  const selectSection = (id) => go({ tab, section: id });

  useEffect(() => {
    const on = (e) => {
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      if (e.key === "p" || e.key === "P") setPresenter((v) => !v);
      else if (e.key === "Escape") setPresenter(false);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const reset = useCallback(async () => {
    const ok = await resetWorkspace().catch(() => false);
    setConfig(story ? structuredClone(story.defaultConfig) : null);
    setResetSignal((n) => n + 1);
    setResetMsg(ok ? "Reset: your workspace's audit trail, recorded gaps and run records are cleared, the config is back to default, the diagram is back in place and the virtual Claude project and conversation are reset." : "Reset failed on the server; the view was reset.");
  }, [story]);

  const offline = mode === "real" && real.state === "offline";
  const banner = story && mode ? story.banner[offline ? "offline" : mode] : BANNER_UNKNOWN;
  const ready = story && mode && config;
  return (
    <div className={`app${presenter ? " app--presenter" : ""}`}>
      <header className="shell-bar">
        <span className="shell-brand">
          <span className="shell-logo" aria-hidden="true">CA</span>
          <h1>Coding Agents LAB</h1>
          <span className={`shell-badge${mode === "real" ? " shell-badge--real" : ""}`} data-testid="mode">Mode: {mode || "..."}{offline ? " (offline: lab rules)" : mode === "real" ? " (your AI Gateway)" : mode === "mock" ? " (tables)" : ""}</span>
        </span>
        <nav className="shell-nav" aria-label="Lab sections">
          {TABS.map((t) => (
            <a key={t.id} href={`#${t.id}`} aria-current={tab === t.id ? "page" : undefined} data-testid={`nav-${t.id}`}
              onClick={(e) => { e.preventDefault(); select(t.id); }}>{t.label}</a>
          ))}
        </nav>
        <TopMenu
          mode={{ value: mode === "real" ? "real" : "mock", onChange: switchSource, realAvailable: real.available, realHint: real.reason || undefined }}
          vertical={{ value: vertical, onChange: setVertical, options: story ? story.verticals : ["airlines"] }}
          theme={{ value: theme, onChange: pickTheme }}
          fontSize={{ value: fontStep, onChange: setFontStep }}
          present={{ active: presenter, onToggle: () => setPresenter((v) => !v) }}
          talkTrack={{ active: tab === "talk", onToggle: () => select("talk") }}
          help={{ onClick: () => setHelpOpen(true), title: "What this lab is, and what is simulated" }}
          onReset={reset}
        >
          <ShelfLink />
          <VerifyMark id="coding-agents-lab" />
        </TopMenu>
      </header>
      <main className="page">
        <p className="banner" role="status" data-state={mode === "real" ? "live" : "mock"} data-testid="banner">{banner}</p>
        {mode === "real" && REAL_STATE_LINE[real.state] && <p className="run-label" role="status" data-testid="real-state">{REAL_STATE_LINE[real.state]}</p>}
        {modeNote && <p className="muted" role="status" data-testid="mode-note">{modeNote}</p>}
        {error && <p className="app-error" role="alert">Could not load the lab ({error}). Is the server running?</p>}
        <p className="sr-only" role="status" aria-live="polite">{resetMsg}</p>
        {!presenter && story && <p className="head__intro page-intro">{story.intro}</p>}
        <div id={`panel-${tab}`} className="page-body">
          {error ? null : !ready ? <p className="muted">Loading...</p> : (
            <>
              {presenter && tab !== "talk" && (
                <aside className="presenter-say" data-testid="presenter-say" aria-label="Talk track">
                  {story.talkTrack.filter((t) => (PRESENTER_TALK[section || tab] || []).includes(t.id)).map((t) => <p key={t.id}><strong>{t.title}.</strong> {t.say}</p>)}
                </aside>
              )}
              {SECTIONS[tab] && (
                <div className="seg" role="group" aria-label={`${TABS.find((t) => t.id === tab).label}: sections`} data-testid="sections">
                  {SECTIONS[tab].map((x) => <button key={x.id} type="button" aria-pressed={section === x.id} onClick={() => selectSection(x.id)} data-testid={`section-${x.id}`}>{x.label}</button>)}
                </div>
              )}
              {tab === "agent" && <EvaluateTab key={vertical} story={story} mode={mode} realState={real.state} realReason={real.reason} config={config} resetSignal={resetSignal} onRun={setLastRun} onStale={sync}
                realProgram={section === "real-agent"} onRealProgram={(on) => go({ tab: "agent", section: on ? "real-agent" : null })} />}
              {tab === "how" && section === "agents" && <AgentsTab story={story} />}
              {tab === "how" && section === "diagram" && <DiagramTab vertical={vertical} resetSignal={resetSignal} run={lastRun} />}
              {tab === "how" && section === "provenance" && <ProvenanceTab key={vertical} story={story} config={config} setConfig={setConfig} resetSignal={resetSignal} />}
              {tab === "how" && section === "audit" && <AuditTab resetSignal={resetSignal} />}
              {tab === "setup" && section === "config" && <ConfigTab story={story} config={config} setConfig={setConfig} resetSignal={resetSignal} />}
              {tab === "setup" && section === "gateway" && <GatewayTab key={vertical} story={story} mode={mode} realState={real.state} config={config} setConfig={setConfig} resetSignal={resetSignal} onStale={sync} />}
              {tab === "setup" && section === "claude-code" && <ClaudeCodeGuide />}
              {tab === "talk" && <TalkTrack talk={story.talkTrack} />}
            </>
          )}
        </div>
      </main>
      <HelpDialog isOpen={helpOpen} onClose={() => setHelpOpen(false)} sections={HELP_SECTIONS} docsUrl="https://github.com/curtismu7/coding-agents-LAB#readme" />
    </div>
  );
}

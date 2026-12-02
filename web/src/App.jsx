import { useCallback, useEffect, useState } from "react";
import TopMenu, { applyFontSize } from "./top-menu/TopMenu";
import ShelfLink from "./components/ShelfLink";
import VerifyMark from "./components/VerifyMark.jsx";
import AgentsTab from "./components/AgentsTab";
import EvaluateTab from "./components/EvaluateTab";
import GatewayTab from "./components/GatewayTab";
import ProvenanceTab from "./components/ProvenanceTab";
import ConfigTab from "./components/ConfigTab";
import DiagramTab from "./components/DiagramTab";
import RealAgentTab from "./components/RealAgentTab";
import TalkTrack from "./components/TalkTrack";
import HelpDialog from "./help-dialog/HelpDialog";
import { HELP_SECTIONS } from "./helpContent";
import { getJson, resetWorkspace, setMode } from "./api";

export const TABS = [
  { id: "agents", label: "Agents" },
  { id: "evaluate", label: "Evaluate" },
  { id: "real-agent", label: "Real agent" },
  { id: "gateway", label: "Gateway down" },
  { id: "provenance", label: "Provenance" },
  { id: "config", label: "Config" },
  { id: "diagram", label: "Diagram" },
  { id: "talk", label: "Talk track" },
];
// The banner is never blank and never claims one mode before it knows: until the story answers it says both, honestly.
const TAIL = "Broader product claims remain Ping release claims, UNVERIFIED on our tenant (release 2026-11-02). Vendor docs, lab simulation and six scoped gateway block observations are separate evidence. On every tab except Real agent, agents, identity and original tool actions stay simulated, and no person's own agent configuration is written. One exception: on the Real agent tab Claude Code itself runs for real (the actual claude program, in a throwaway folder under the OS temp directory that is deleted afterwards, with a scripted local model, its scripted tool calls really running inside that folder when the hook lets them, nothing leaving this machine except, in Real mode, the one AI Gateway call the lab's server makes for its hook decisions). Everything else stays simulated.";
export const BANNER_UNKNOWN = `SIMULATED, MOCK, LIVE or REAL mode. ${TAIL}`;
const PRESENTER_TALK = { agents: ["say-first", "managed", "emulation"], evaluate: ["native", "secrets", "identity"], "real-agent": ["native", "fail"], gateway: ["fail"], provenance: ["provenance"], config: ["managed", "triton"], diagram: ["why-hook"] };
const MODE_KEY = "ca.mode";

const tabFromHash = () => { const h = window.location.hash.replace("#", ""); return TABS.some((t) => t.id === h) ? h : "agents"; };
const savedMode = () => { try { const m = window.localStorage.getItem(MODE_KEY); return m === "live" || m === "mock" || m === "real" ? m : null; } catch { return null; } };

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
  const [tab, setTab] = useState(tabFromHash());
  const [lastRun, setLastRun] = useState(null); // the evaluate tab's last run; the diagram tab shows its hops in the expanded boxes
  const [presenter, setPresenter] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [resetSignal, setResetSignal] = useState(0);
  const [resetMsg, setResetMsg] = useState("");
  const [realAvailable, setRealAvailable] = useState(false);
  const [modeNote, setModeNote] = useState("");
  const [liveAvailable, setLiveAvailable] = useState(false); // the server was started in Live
  const [theme, setTheme] = useState(initialTheme);
  const [fontStep, setFontStep] = useState(initialFont);
  const pickTheme = (next) => {
    try { if (next === "auto") localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, next); } catch { /* not remembered */ }
    setTheme(next);
  };
  // The picker only sets data-theme; the shared stylesheet does the rest ("auto" follows the system setting).
  useEffect(() => { if (theme === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => { applyFontSize(fontStep); try { localStorage.setItem(FONT_KEY, fontStep); } catch { /* not remembered */ } }, [fontStep]);

  // A saved mode is a wish, not a fact. "live" opens Mock: until 2026-12-01 the header's Real button saved that word, so it does not say what the
  // visitor chose. "real" opens Real only while the AI Gateway settings are there.
  useEffect(() => {
    const open = (i) => {
      const saved = savedMode();
      // On a lab started in Live the page follows the server's source whatever was saved, so the header never says another mode than the server is in.
      const want = i?.liveAvailable ? i.mode : saved === "live" || (saved === "real" && !i?.realAvailable) ? "mock" : saved || i?.mode || "mock";
      setModeState((m) => m || want);
      if (i?.liveAvailable) { /* nothing saved was used */ }
      else if (saved === "live") setModeNote("This browser had the old Live mode saved. The page opened in Mock.");
      else if (saved === "real" && want === "mock") setModeNote("Real is not configured on this server (or the server did not answer), so the page opened in Mock.");
      setRealAvailable(i?.realAvailable === true);
      setLiveAvailable(i?.liveAvailable === true);
    };
    getJson("/api/info").then(open, () => open(null));
  }, []);
  // Rule 19: Real is disabled with the server's reason while the AI Gateway settings are incomplete.
  const realWhy = "Real mode is not configured: set CODING_AGENTS_LAB_AIGATEWAY_URL (or CENTRAL_AGENT_A2A_URL) and its bearer in the shared settings file and restart the lab. The bearer is never shown.";
  useEffect(() => {
    getJson(`/api/story?vertical=${encodeURIComponent(vertical)}`).then((j) => { setStory(j); setConfig((c) => c || structuredClone(j.defaultConfig)); setError(null); }, (e) => setError(e.message));
  }, [vertical]);
  useEffect(() => {
    const on = () => setTab(tabFromHash());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  // Live is never saved (a saved "live" means the old Real button, above): without a saved word a reload follows the server.
  const applyMode = (m) => { setModeState(m); setModeNote(""); try { if (m === "live") window.localStorage.removeItem(MODE_KEY); else window.localStorage.setItem(MODE_KEY, m); } catch { /* storage blocked */ } };
  // Rule 19: the header's mode control POSTs the source to the server's runtime mode, then reloads the story data.
  // A refusal (Real without the AI Gateway settings, the 409 body) is data, not an exception; it is shown as an error.
  const switchSource = useCallback(async (source) => {
    if (source === mode) return;
    const r = await setMode(source);
    if (!r.ok) { setModeNote(r.body?.message || r.body?.detail || `Could not switch to ${source}.`); return; } // a note, not the load error: the page stays
    applyMode(source); // the header's word is the engine's word: Real is the AI Gateway, never the local engine ("live")
    setRealAvailable(r.body?.realAvailable === true);
  }, [mode]); // eslint-disable-line react-hooks/exhaustive-deps
  const select = (id) => { setTab(id); try { window.history.replaceState(null, "", `#${id}`); } catch { /* ignore */ } };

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
    setResetMsg(ok ? "Reset: your workspace's audit trail, recorded gaps and run records are cleared, the config is back to default and the diagram is back in place." : "Reset failed on the server; the view was reset.");
  }, [story]);

  const banner = story && mode ? story.banner[mode] : BANNER_UNKNOWN;
  // The shared menu's control knows Mock and Real only (vendored), so a lab started in Live draws its own with the same chrome and
  // the shared one is left out: the mode shown is the mode that runs.
  const liveModeControl = liveAvailable && (
    <label className="top-menu__ctl top-menu__theme">
      Mode
      <select className="top-menu__mode" aria-label="Mock, Live or Real" data-testid="mode-select" value={mode || "live"} onChange={(e) => switchSource(e.target.value)}>
        <option value="mock">Mock</option>
        <option value="live">Live</option>
        <option value="real" data-testid="mode-real" disabled={!realAvailable} title={realAvailable ? undefined : realWhy}>Real</option>
      </select>
    </label>
  );
  const ready = story && mode && config;
  return (
    <div className={`app${presenter ? " app--presenter" : ""}`}>
      <header className="shell-bar">
        <span className="shell-brand">
          <span className="shell-logo" aria-hidden="true">CA</span>
          <h1>Coding Agents LAB</h1>
          <span className={`shell-badge${mode === "real" ? " shell-badge--real" : ""}`} data-testid="mode">Mode: {mode || "..."}{mode === "real" ? " (live AI Guard)" : mode === "live" ? " (local engine, loopback)" : mode === "mock" ? " (tables)" : ""}</span>
        </span>
        <nav className="shell-nav" aria-label="Lab sections">
          {TABS.map((t) => (
            <a key={t.id} href={`#${t.id}`} aria-current={tab === t.id ? "page" : undefined}
              onClick={(e) => { e.preventDefault(); select(t.id); }}>{t.label}</a>
          ))}
        </nav>
        <TopMenu
          mode={liveAvailable ? undefined : { value: mode === "real" ? "real" : "mock", onChange: switchSource, realAvailable, realHint: realWhy }}
          extra={liveModeControl || undefined}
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
        <p className="banner" role="status" data-state={mode === "live" || mode === "real" ? "live" : "mock"} data-testid="banner">{banner}</p>
        {modeNote && <p className="muted" role="status" data-testid="mode-note">{modeNote}</p>}
        {error && <p className="app-error" role="alert">Could not load the lab ({error}). Is the server running?</p>}
        <p className="sr-only" role="status" aria-live="polite">{resetMsg}</p>
        {!presenter && story && <p className="head__intro page-intro">{story.intro}</p>}
        <div id={`panel-${tab}`} className="page-body">
          {error ? null : !ready ? <p className="muted">Loading...</p> : (
            <>
              {presenter && tab !== "talk" && (
                <aside className="presenter-say" data-testid="presenter-say" aria-label="Talk track">
                  {story.talkTrack.filter((t) => (PRESENTER_TALK[tab] || []).includes(t.id)).map((t) => <p key={t.id}><strong>{t.title}.</strong> {t.say}</p>)}
                </aside>
              )}
              {tab === "agents" && <AgentsTab story={story} />}
              {tab === "evaluate" && <EvaluateTab key={vertical} story={story} mode={mode} config={config} resetSignal={resetSignal} onRun={setLastRun} />}
              {tab === "real-agent" && <RealAgentTab key={vertical} story={story} mode={mode} config={config} realAvailable={realAvailable || mode === "real"} liveAvailable={liveAvailable} resetSignal={resetSignal} />}
              {tab === "gateway" && <GatewayTab key={vertical} story={story} mode={mode} config={config} setConfig={setConfig} resetSignal={resetSignal} />}
              {tab === "provenance" && <ProvenanceTab key={vertical} story={story} config={config} setConfig={setConfig} resetSignal={resetSignal} />}
              {tab === "config" && <ConfigTab story={story} config={config} setConfig={setConfig} resetSignal={resetSignal} />}
              {tab === "diagram" && <DiagramTab vertical={vertical} resetSignal={resetSignal} run={lastRun} />}
              {tab === "talk" && <TalkTrack talk={story.talkTrack} />}
            </>
          )}
        </div>
      </main>
      <HelpDialog isOpen={helpOpen} onClose={() => setHelpOpen(false)} sections={HELP_SECTIONS} docsUrl="https://github.com/curtismu7/coding-agents-LAB#readme" />
    </div>
  );
}

// Deployment configuration. MODE is the mode the lab opens in: mock (the default) or real; the header's toggle switches the server between them. Mock makes zero outbound calls. Real is
// "your AI Gateway" when both gateway settings are set (one owner-set hostname; everything else stays blocked by the netguard) and "offline" (this lab's rules, in this process) when
// neither is (aiguard.js, realStateOf). Anything else is an error, never a silent fallback. The one shared settings file (~/Development/.env, or STANDALONE_ENV) may carry
// CODING_AGENTS_LAB_MODE. A bare MODE is NOT read: the shared file is read by every standalone app, and another app's MODE must not switch this one.
export const MODES = ['mock', 'real'];
// A third mode, "live", was removed (owner, 2026-12-01). An old setting that still asks for it opens Mock, and the lab says so once.
export const RETIRED_MODE = 'live';
export const RETIRED_NOTE = 'The Live mode is gone, so this opened in Mock.';
export const retiredMode = (env = process.env) => env.CODING_AGENTS_LAB_MODE === RETIRED_MODE;
export function modeFrom(env = process.env) {
  const raw = env.CODING_AGENTS_LAB_MODE;
  const m = raw === undefined || raw === '' || raw === RETIRED_MODE ? 'mock' : raw;
  if (!MODES.includes(m)) throw new Error(`CODING_AGENTS_LAB_MODE=${String(m).slice(0, 20)} is not available: use mock or real`);
  return m;
}
export const defaultMode = () => modeFrom(process.env);
export const modeOf = (v) => (MODES.includes(v) ? v : null);

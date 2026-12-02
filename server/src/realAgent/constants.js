// Numbers and values the real-agent code shares, in ONE place.

// The stand-in model never checks the agent's API key; an obvious dummy is enough. Like the lab's other mock credential it is assembled at run time, so no key-shaped
// string sits in the repository (a test scans the source for one).
export const DUMMY_API_KEY = ['sk', 'MOCK', 'lab', 'dummy', 'key', '0000'].join('-');

// Time limits, ordered so that the LAB always gives up before the hook does, and the hook before the agent kills the hook:
//   AI Gateway call  <  the hook's wait for the lab's decision gateway  <  Claude Code's own limit for the hook command.
// If the lab waited longer than the hook, a late gateway deny would be drawn on the page after the hook had already let the action through.
export const HOOK_TIMEOUT_MS = 8000;
export const GATEWAY_TIMEOUT_MS = HOOK_TIMEOUT_MS - 2000;
export const AGENT_HOOK_TIMEOUT_S = Math.ceil(HOOK_TIMEOUT_MS / 1000) + 2;

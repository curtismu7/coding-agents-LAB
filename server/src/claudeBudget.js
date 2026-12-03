// One hourly allowance for every paid Claude send the whole process makes, tool loop and text chat together. The per-workspace allowances are keyed on a
// name the caller chooses (X-Workspace) and Reset clears them, so alone they cannot bound spending: this one is keyed on nothing a caller controls and has
// no reset. It holds at most `perHour` timestamps.
export const PROCESS_PER_HOUR = 60;
export const PROCESS_LIMIT_NOTE = 'The lab’s hourly Claude API limit for this whole server (every workspace together) is reached. Use the scripted prompts or try again later.';

export function createProcessBudget({ perHour = PROCESS_PER_HOUR, now = () => Date.now() } = {}) {
  const sent = [];
  const prune = () => { const at = now(); while (sent.length && at - sent[0] >= 3_600_000) sent.shift(); };
  return {
    perHour,
    full() { prune(); return sent.length >= perHour; },
    spend() { prune(); sent.push(now()); },
  };
}

// Takes the throwaway run directory's path out of everything a run answers with. The path says nothing a visitor needs and it is the machine's own temp layout, so it
// becomes "<run directory>" in every string, deep (keys too), in both of its spellings (macOS shows /private/var and /var for the same folder).
export const RUN_DIR_MARK = '<run directory>';
export function runDirNeedles(dir) {
  const out = new Set([dir]);
  if (dir.startsWith('/private/')) out.add(dir.slice('/private'.length)); else out.add(`/private${dir}`);
  return [...out].sort((a, b) => b.length - a.length);
}
export function scrubDeep(value, dir) {
  const needles = runDirNeedles(dir);
  const text = (s) => { let t = s; for (const n of needles) t = t.split(n).join(RUN_DIR_MARK); return t; };
  const walk = (v) => (typeof v === 'string' ? text(v) : Array.isArray(v) ? v.map(walk) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [text(k), walk(x)])) : v);
  return walk(value);
}

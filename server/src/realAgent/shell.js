// Shell quoting, shared. Everything the lab puts in a shell string (the hook command, the scripted commands that name a path) is single-quoted, so a path with spaces,
// `$(...)`, backticks, `$VAR` or a quote in it is data and is never expanded.
export const shQuote = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;

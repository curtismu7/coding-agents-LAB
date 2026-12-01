import { workspaceFetch } from "./workspace";

export async function getJson(url) {
  const r = await workspaceFetch(url, { method: "GET" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

// POST JSON. Returns { ok, status, body }: a 400 is data (a code and a detail), not an exception.
export async function postJson(url, payload, signal = undefined) {
  const r = await workspaceFetch(url, { method: "POST", body: JSON.stringify(payload), signal });
  let body = {};
  try { body = await r.json(); } catch { /* not JSON */ }
  return { ok: r.ok, status: r.status, body };
}

export const resetWorkspace = () => workspaceFetch("/api/reset", { method: "POST", body: "{}" }).then((r) => r.ok);

// Rule 19: POST /api/mode {source:"mock"|"real"}. Returns { ok, status, body } (like postJson): a refused
// switch (Real without the AI Gateway settings) comes back as data, never an exception.
export const setMode = (source) => postJson("/api/mode", { source });

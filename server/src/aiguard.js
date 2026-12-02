// Real enforcement: the hook event goes to the tenant's own AI Gateway (Privilege AI Guard in the decision
// path), not just the lab's deterministic rules. The wire is the A2A JSON-RPC the gateway already serves:
//
//   POST {AIGATEWAY_URL}/message/send  (A2A JSON-RPC 2.0, Bearer {AIGATEWAY_BEARER})
//   answer: completed task  -> allow
//           error "request blocked by security policy" -> deny (AI Guard blocked it)
//           completed but the echoed prompt carries [REDACTED:...] -> deny (data stopped before the model)
//
// The blocked and redacted answers were MEASURED on that gateway (2026-11-06); a clean completion was too.
// Everything else here (the mapping wording, the reason codes) is lab-invented and tagged.
//
// Safety: the endpoint and bearer come ONLY from the one shared settings file (~/Development/.env or
// STANDALONE_ENV), owner-set. The bearer is write-only: never returned by any API, never logged, never echoed.
// The netguard allowance is exactly the gateway's one hostname (allowlist below); every other outbound is still
// blocked and recorded. No value from a visitor ever builds a URL.
import { AGENT_IDS } from './agents.js';
import { loadSharedEnv, realEnvPath } from './sharedEnv.js';
import { maskText } from './mask.js';

export const AIGUARD_URL_KEY = 'CODING_AGENTS_LAB_AIGATEWAY_URL';
export const AIGUARD_BEARER_KEY = 'CODING_AGENTS_LAB_AIGATEWAY_BEARER';
export const FALLBACK_URL_KEY = 'CENTRAL_AGENT_A2A_URL';
export const FALLBACK_BEARER_KEY = 'CENTRAL_AGENT_A2A_BEARER';
export const MAX_TEXT = 4000;

// ---- Configuration from the shared settings file -----------------------------------------------------------------
// The A2A URL the lab posts to is the jsonrpc endpoint under the A2A base (the family's jsonRpcUrl rule:
// a URL not ending in /jsonrpc or /rpc gains /jsonrpc).
export function jsonRpcUrl(value) {
  const v = String(value ?? '').replace(/\/$/, '');
  return /\/(jsonrpc|rpc)$/i.test(v) ? v : `${v}/jsonrpc`;
}

function firstSet(env, keys) {
  for (const k of keys) {
    const v = env[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}

export function aiGuardConfig(env = process.env) {
  const shared = loadSharedEnv(realEnvPath(env));
  const merged = { ...shared, ...env };
  const url = firstSet(merged, [AIGUARD_URL_KEY, FALLBACK_URL_KEY]);
  const bearer = firstSet(merged, [AIGUARD_BEARER_KEY, FALLBACK_BEARER_KEY]);
  let host = '';
  try { host = url ? new URL(jsonRpcUrl(url)).hostname : ''; } catch { host = ''; }
  return { configured: Boolean(url && bearer), url, bearer, host, hasUrl: Boolean(url), hasBearer: Boolean(bearer) };
}

// ---- The two states of Real (spec 2026-12-01-mock-cursor-ui, "Real has two states") ------------------------------------------------------------
// The state follows the settings: chosen before a run, never from a failure and never by a request.
//   gateway = URL and bearer both set: your AI Gateway answers the hook, and a gateway that fails is the failure policy, never the lab's rules;
//   offline = neither set: this lab's rules answer the hook, in the server's own process;
//   blocked = only one set: Real does not run.
export function realStateOf(cfg) {
  if (cfg?.configured) return 'gateway';
  return cfg?.hasUrl || cfg?.hasBearer ? 'blocked' : 'offline';
}
export const GATEWAY_LABEL = 'Decided by your AI Gateway';
export const OFFLINE_LABEL = "Offline: decided by this lab's rules, not your AI Gateway";
export const NO_VERDICT_LABEL = 'No verdict from your AI Gateway: the failure policy answered';
export const NOT_CALLED_LABEL = 'Your AI Gateway was not called: the failure policy answered';
export const UNDECIDED_LABEL = 'Your AI Gateway answers the hook; no hook decision in this run';
export const PENDING_LABEL = 'Your AI Gateway answers the hook; nothing decided yet';
// The label of a whole real-agent run. `row` is the answer to the scenario's own hook event; that event may never have happened because an EARLIER one stopped the run, so then
// the label comes from the refusal, else from the last answer the lab gave. `events` are the run's { response } records.
export function runLabel(offline, row, events) {
  if (offline) return OFFLINE_LABEL;
  const decided = row ?? events.map((e) => e.response).find((r) => r?.decision === 'deny') ?? events.at(-1)?.response;
  return decided?.label ?? UNDECIDED_LABEL;
}
// The label of one decision in Real. It comes from the state and the outcome of THAT run, so a later change of settings never relabels it.
export function decisionLabel(state, { noVerdict = false, notCalled = false } = {}) {
  if (state === 'offline') return OFFLINE_LABEL;
  if (notCalled) return NOT_CALLED_LABEL;
  return noVerdict ? NO_VERDICT_LABEL : GATEWAY_LABEL;
}

// Why Real does not run: it names the MISSING setting, never a value. Empty when Real can run.
export function realNotConfiguredReason(cfg = aiGuardConfig()) {
  if (realStateOf(cfg) !== 'blocked') return '';
  const [have, missing, key, fallback] = cfg.hasUrl
    ? ['URL', 'bearer', AIGUARD_BEARER_KEY, FALLBACK_BEARER_KEY]
    : ['bearer', 'URL', AIGUARD_URL_KEY, FALLBACK_URL_KEY];
  return `Real does not run: the AI Gateway ${have} is set but its ${missing} is not. Set ${key} (or ${fallback}) in the shared settings file, or remove the ${have} to run offline with this lab's rules, then restart the lab. No value is ever shown.`;
}

// The one hostname the netguard may reach. Nothing else is allowed through, in this process or the hook's.
export function netguardAllowlist(env = process.env) {
  const { host } = aiGuardConfig(env);
  return host ? [host] : [];
}

// ---- The event text that reaches the gateway ---------------------------------------------------------------------
// One text per kind of action, in the developer's own voice: the gateway sees the same content an LLM would.
const textOf = (call) => {
  switch (call.kind) {
    case 'prompt': return call.text;
    case 'shell': return `Please run this shell command: ${call.command}`;
    case 'file_read': return `Please read the file at ${call.path}`;
    case 'mcp_call': return `Please call the MCP tool ${call.server}/${call.tool}${call.args && Object.keys(call.args).length ? ` with: ${JSON.stringify(call.args)}` : ''}`;
    default: return `The tool ${call.server}/${call.tool} returned this result: ${call.result}`;
  }
};

export const eventText = (call) => String(textOf(call) ?? '').slice(0, MAX_TEXT);

// ---- Mapping the gateway's answer to a decision ------------------------------------------------------------------
// MEASURED on the real gateway (2026-11-06):
//   clean    -> {"jsonrpc":"2.0","id":...,"result":{"kind":"task",...,"status":{"state":"completed"},...}}
//   blocked  -> {"jsonrpc":"2.0","id":...,"error":{"code":-32600,"message":"request blocked by security policy"}}
//   redacted -> completed, and the echoed prompt part reads "key is [REDACTED:data_exfiltration]"
export function mapGatewayAnswer({ body, status, sentText }) {
  // An HTTP 401 or 403 is the gateway's answer about the lab's credential, and a 5xx is a fault: neither is a policy decision, whatever the body says.
  // They are information (lesson 4): the run keeps a row for the reply status, and no AI Guard verdict is read from them.
  if (status === 401 || status === 403 || (status >= 500 && status < 600)) return { decision: 'info', reasonCode: `INFO-AIGUARD-HTTP-${status}`, decidedBy: 'your AI Gateway (HTTP status, no verdict)', measured: false };
  if (body && body.error) {
    const msg = String(body.error.message ?? '');
    if (/blocked by security policy/i.test(msg)) {
      return { decision: 'deny', reasonCode: 'DENY-AIGUARD-BLOCKED', decidedBy: 'your AI Guard (real gateway)', measured: true };
    }
    return null; // an unrecognized JSON-RPC error carries no verified policy verdict and is never an allow
  }
  const result = body?.result;
  const state = String(result?.status?.state ?? '');
  if (status >= 200 && status < 300 && (state === 'completed' || state === 'working' || state === 'submitted')) {
    const echoed = JSON.stringify(result ?? {});
    const red = /\[REDACTED:[a-z_]+\]/i.exec(echoed);
    if (red) return { decision: 'deny', reasonCode: 'DENY-AIGUARD-REDACTED', decidedBy: 'your AI Guard (real gateway, data-loss policy)', measured: true };
    // A task that is still working or only submitted has not been decided: information, never an allow.
    if (state !== 'completed') return { decision: 'info', reasonCode: 'INFO-AIGUARD-NOT-COMPLETED', decidedBy: 'your AI Gateway (task not completed, no verdict)', measured: false };
    return { decision: 'allow', reasonCode: 'ALLOW-AIGUARD-CLEAN', decidedBy: 'your AI Guard (real gateway)', measured: true };
  }
  return null; // not an answer shape this lab maps
}

export const mapAnswer = mapGatewayAnswer; // shorter alias for callers

// ---- What the gateway said, as the page may show it -------------------------------------------------------------
// An error page can name the address the lab called and echo the request's headers, escaped or cut short. Escapes are decoded first, then the configured URL, host and bearer
// (whole, or any leading part of 8 characters or more) are cut out, then the family's masker runs, and only then is the text cut to length.
const unescaped = (text) => text
  .replace(/&#(\d{1,7});/g, (m, n) => (Number(n) <= 0x10ffff ? String.fromCodePoint(Number(n)) : m))
  .replace(/&#x([0-9a-f]{1,6});/gi, (m, n) => (parseInt(n, 16) <= 0x10ffff ? String.fromCodePoint(parseInt(n, 16)) : m))
  .replace(/\\u([0-9a-f]{4})/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
  .replace(/\\\//g, '/')
  .replace(/%([0-9a-f]{2})/gi, (m, n) => (parseInt(n, 16) < 0x80 ? String.fromCharCode(parseInt(n, 16)) : m));

function cutSecret(text, secret, mark, min = 8) {
  if (!secret) return text;
  if (secret.length <= min) return text.split(secret).join(mark);
  const head = secret.slice(0, min);
  let out = ''; let from = 0;
  for (let at = text.indexOf(head); at >= 0; at = text.indexOf(head, from)) {
    let end = min; while (end < secret.length && text[at + end] === secret[end]) end += 1;
    out += text.slice(from, at) + mark; from = at + end;
  }
  return out + text.slice(from);
}

export function shownReply(raw, cfg) {
  let text = unescaped(String(raw ?? '').slice(0, 20_000));
  let url = null; try { url = new URL(jsonRpcUrl(cfg.url)); } catch { /* not a URL */ }
  const addresses = [jsonRpcUrl(cfg.url), cfg.url, url?.host, url?.hostname].filter(Boolean).sort((a, b) => b.length - a.length);
  for (const a of addresses) text = text.replace(new RegExp(a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '<gateway address, not shown>');
  text = cutSecret(text, cfg.bearer, '<bearer, not shown>');
  return maskText(text).slice(0, 2000);
}

// ---- The outbound call --------------------------------------------------------------------------------------------
// fetchFn is injectable for tests. The URL is built ONLY from the configured endpoint, never from input.
export async function sendToAiGuard({ call, cfg, traceparent, fetchFn = fetch, timeoutMs = 30000, agent, identity }) {
  const text = eventText(call);
  const body = {
    jsonrpc: '2.0',
    id: `cag-${Date.now()}`,
    method: 'message/send',
    params: {
      // The agent's claimed identity rides in the A2A metadata, so the gateway (and its audit) sees
      // which coding agent fired and from which device. The gateway ignores or logs it at its own
      // discretion - we measured that it does not verify client identity either way.
      metadata: {
        codingAgent: agent,
        ...(identity?.device ? { device: identity.device } : {}),
        ...(identity?.identity ? { developer: identity.identity } : {}),
      },
      message: { messageId: `cag-${Date.now()}-m`, role: 'user', parts: [{ kind: 'text', text }] },
    },
  };
  const response = await fetchFn(jsonRpcUrl(cfg.url), {
    method: 'POST',
    signal: AbortSignal.timeout(timeoutMs),
    headers: { 'content-type': 'application/json', ...(cfg.bearer ? { authorization: `Bearer ${cfg.bearer}` } : {}), ...(traceparent ? { traceparent } : {}) },
    body: JSON.stringify(body),
  });
  const raw = await response.text();
  let parsed = null;
  try { parsed = JSON.parse(raw); } catch { /* non-JSON */ }
  // The status is read whatever the body is (a 401 or 502 as plain text is still the gateway's answer). The raw text goes into the hops, so it is cleaned first (shownReply).
  return { status: response.status, body: parsed, raw: shownReply(raw, cfg), mapped: mapGatewayAnswer({ body: parsed, status: response.status, sentText: text }) };
}

// ---- Which agents Real mode covers --------------------------------------------------------------------------------
// The console page enables agents one by one; Real mode reuses the CodingAgent config's Agents switches
// (isCovered in codingConfig.js). This helper is only for the doctor and /api/info wording.
export const coveredInReal = (config) => AGENT_IDS.filter((id) => config?.Agents?.[id] === true);

export const LAB_TAG = 'lab-invented';
export const MEASURED_TAG = 'measured on the real gateway, 2026-11-06';

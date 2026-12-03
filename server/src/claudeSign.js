// Every paid reply this server returns is tagged, and a later request must hand each model turn back with its tag, so the owner's key only ever
// carries conversations this server had. A tag is an HMAC-SHA256 under a random per-process key (never logged, returned or exported), so a restart
// ends open tasks. Each tag commits to the reply, to the user turn it answered and to the tag of the reply before it: so it commits to the whole
// history up to it, and a genuine reply cannot be moved, repeated, taken from another task, or kept after an earlier turn is edited. A history is
// always checked whole, from an empty root: there is no window and no way to start in the middle, so no reply can be produced anywhere but in its place.
// Both sources share this code and key, and a source's name is in every tag, so one source's reply is no use to the other.
import crypto from 'node:crypto';

const SECRET = crypto.randomBytes(32);
export const TAG = /^[A-Za-z0-9_-]{43}$/;
export const TOO_LARGE_NOTE = 'This task is too large to send. Nothing was sent: start a new task.';
export const HISTORY_NOTE = 'This task was not started by this server, or its history was changed, or the lab server restarted since. Nothing was sent: start a new task.';

// One JSON array per turn, fixed field order, so the encoding never depends on how a client orders keys. Exactly what goes upstream: no tags.
const piece = (value) => (typeof value === 'string' ? ['s', value]
  : ['b', ...value.map((block) => (block.type === 'text' ? ['t', block.text] : block.type === 'tool_use' ? ['u', block.id, block.name, block.input.path ?? null, block.input.content ?? null] : ['r', block.tool_use_id, block.content]))]);
const mac = (kind, previous, turn, reply) => crypto.createHmac('sha256', SECRET).update(JSON.stringify([kind, previous, piece(turn), piece(reply)])).digest('base64url');
const same = (tag, expected) => typeof tag === 'string' && TAG.test(tag) && crypto.timingSafeEqual(Buffer.from(tag), Buffer.from(expected));
const nothing = '';

// A reply that was paid for is not thrown away over its length: it is cut to the per-turn limit with a note the reader can see. Cut after masking,
// so a cut can never leave part of a masked value behind.
export const CUT_NOTE = ' [cut here by the lab: longer than it shows]';
// Whole code points only: half an emoji would be signed, sent back on every later turn, and break the request upstream.
const head = (text, n) => { const t = text.slice(0, n); return /[\uD800-\uDBFF]$/.test(t) ? t.slice(0, -1) : t; };
export const cutText = (text, max) => (text.length > max ? head(text, max - CUT_NOTE.length) + CUT_NOTE : text);

// `messages` is a history that ends with the user turn being answered.
export function signReply(kind, messages, reply) {
  const last = messages.findLast((message) => message.role === 'assistant');
  return mac(kind, last?.tag ?? nothing, messages.at(-1).content, reply);
}

// True when every model turn in the history carries the tag this server gave that reply, in this place. Never throws.
export function historyIsGenuine(kind, messages) {
  try {
    let previous = nothing;
    for (let i = 1; i < messages.length; i += 2) {
      if (!same(messages[i].tag, mac(kind, previous, messages[i - 1].content, messages[i].content))) return false;
      previous = messages[i].tag;
    }
    return true;
  } catch { return false; }
}

// For tests, which stand in for a browser that holds a real conversation: tag every model turn in its place.
export function sealHistory(kind, messages) {
  let previous = nothing;
  return messages.map((message, i) => {
    if (message?.role !== 'assistant' || 'tag' in message) { if (message?.tag) previous = message.tag; return message; }
    try { const tag = mac(kind, previous, messages[i - 1].content, message.content); previous = tag; return { ...message, tag }; } catch { return message; }
  });
}

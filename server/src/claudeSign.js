// Every paid reply this server returns is tagged, and a later request must hand each model turn back with its tag, so the owner's key only ever
// carries conversations this server had. A tag is an HMAC-SHA256 under a random per-process key (never logged, returned or exported), so a restart
// ends open tasks. Each tag commits to the reply, to the user turn it answered and to the tag of the reply before it: so it commits to the whole
// history up to it, and a genuine reply cannot be moved, repeated, taken from another task, or kept after an earlier turn is edited. A task starts
// at an empty previous tag; the text chat, which sends a sliding window, names the tag of the reply that fell off the window (its anchor) instead.
// Both sources share this code and key, and a source's name is in every tag, so one source's reply is no use to the other.
import crypto from 'node:crypto';

const SECRET = crypto.randomBytes(32);
export const TAG = /^[A-Za-z0-9_-]{43}$/;
export const HISTORY_NOTE = 'This task was not started by this server, or its history was changed, or the lab server restarted since. Nothing was sent: start a new task.';

// One JSON array per turn, fixed field order, so the encoding never depends on how a client orders keys. Exactly what goes upstream: no tags.
const piece = (value) => (typeof value === 'string' ? ['s', value]
  : ['b', ...value.map((block) => (block.type === 'text' ? ['t', block.text] : block.type === 'tool_use' ? ['u', block.id, block.name, block.input.path ?? null, block.input.content ?? null] : ['r', block.tool_use_id, block.content]))]);
const mac = (kind, previous, turn, reply) => crypto.createHmac('sha256', SECRET).update(JSON.stringify([kind, previous, piece(turn), piece(reply)])).digest('base64url');
const same = (tag, expected) => typeof tag === 'string' && TAG.test(tag) && crypto.timingSafeEqual(Buffer.from(tag), Buffer.from(expected));
const nothing = '';

// `messages` is a history that ends with the user turn being answered; `anchor` is the tag a window follows, if it is one.
export function signReply(kind, messages, reply, anchor = nothing) {
  const last = messages.findLast((message) => message.role === 'assistant');
  return mac(kind, last?.tag ?? anchor, messages.at(-1).content, reply);
}

// True when every model turn in the history carries the tag this server gave that reply, in this place. Never throws.
export function historyIsGenuine(kind, messages, anchor = nothing) {
  try {
    if (anchor !== nothing && !TAG.test(anchor)) return false;
    let previous = anchor;
    for (let i = 1; i < messages.length; i += 2) {
      if (!same(messages[i].tag, mac(kind, previous, messages[i - 1].content, messages[i].content))) return false;
      previous = messages[i].tag;
    }
    return true;
  } catch { return false; }
}

// For tests, which stand in for a browser that holds a real conversation: tag every model turn in its place.
export function sealHistory(kind, messages, anchor = nothing) {
  let previous = anchor;
  return messages.map((message, i) => {
    if (message?.role !== 'assistant' || 'tag' in message) { if (message?.tag) previous = message.tag; return message; }
    try { const tag = mac(kind, previous, messages[i - 1].content, message.content); previous = tag; return { ...message, tag }; } catch { return message; }
  });
}

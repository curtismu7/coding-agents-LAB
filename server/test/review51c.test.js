import './isolate.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as chatModule from '../src/claudeChat.js';
import { CLAUDE_DEFAULT_MODEL } from '../src/claudeChat.js';
import { withServer, post } from './helpers.js';
import { installNetguard } from '../src/netguard.js';

installNetguard(); // nothing in this file may leave the machine, whatever the test fakes

const env = { STANDALONE_ENV: '/nonexistent/none.env', ANTHROPIC_API_KEY: ['test', 'only', 'not', 'a', 'credential'].join('-') };
const user = (content) => ({ role: 'user', content });
const reply = (text) => new Response(JSON.stringify({ type: 'message', role: 'assistant', model: CLAUDE_DEFAULT_MODEL, stop_reason: 'end_turn', content: [{ type: 'text', text }] }), { status: 200 });

async function withUpstream(fn, answer) {
  const real = globalThis.fetch; let calls = 0;
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith('https://api.anthropic.com')) return real(url, init);
    calls += 1; return reply(answer ? answer(calls) : `Text reply ${calls}.`);
  };
  try { await withServer((url) => fn(url, () => calls), { env }); } finally { globalThis.fetch = real; }
}
const talk = (url, messages, extra = {}, ws = 'w-one') => post(url, '/api/claude-chat', { messages, confirmExternal: true, ...extra }, { 'x-workspace': ws });
async function turn(url, messages) { const r = await talk(url, messages); const out = await r.json(); assert.equal(r.status, 200, JSON.stringify(out)); return { role: 'assistant', content: out.text, tag: out.tag }; }

// ---- 1. No anchor, no sliding window: the whole history from an empty root, every time ----
test('review 51c.1: the anchor attack is refused: a reply signed after an anchored window cannot be made, so it cannot be replayed in a full history', async () => {
  await withUpstream(async (url, calls) => {
    const u1 = user('First question.'); const u2 = user('Second question.'); const u3 = user('Third question.');
    const r1 = await turn(url, [u1]); // a genuine tag the server issued
    const before = calls();
    // the attack: ask in a one-turn window after that tag, then replay the answer inside a full history
    for (const extra of [{ anchor: r1.tag }, { anchor: 'A'.repeat(43) }, { anchor: [r1.tag] }, { anchor: { toString: r1.tag } }, { anchor: null }, { anchor: '' }, { anchor: 7 }]) {
      const r = await talk(url, [u2], extra); const out = await r.json();
      assert.equal(r.status, 400, JSON.stringify(extra)); assert.equal(out.error, 'bad_messages', JSON.stringify(extra));
    }
    assert.equal(calls(), before, 'nothing was sent upstream for any of them');
    // so there is no reply signed in a short window to replay: a reply that skips its history is not accepted
    const r2 = await turn(url, [u1, r1, u2]);
    assert.equal((await talk(url, [u2, r2, u3])).status, 400, 'a reply taken out of its place is refused');
    assert.equal((await talk(url, [u1, r1, u2, r2, u3])).status, 200, 'the real conversation passes');
  });
});

test('review 51c.1: an array or an object in place of a tag is refused, as is a tag of the wrong type', async () => {
  await withUpstream(async (url, calls) => {
    const u1 = user('First question.');
    const r1 = await turn(url, [u1]);
    const before = calls();
    for (const tag of [[r1.tag], [r1.tag, r1.tag], { tag: r1.tag }, { toString: r1.tag }, 7, true, null, '', `${r1.tag}x`, r1.tag.slice(1)]) {
      const r = await talk(url, [u1, { ...r1, tag }, user('next')]); const out = await r.json();
      assert.equal(r.status, 400, JSON.stringify(tag)); assert.ok(['chat_history_unrecognised', 'bad_messages'].includes(out.error), JSON.stringify(tag));
    }
    assert.equal(calls(), before);
  });
});

test('review 51c.1: a legitimate 8-turn text conversation passes, sent whole from an empty root each time, and a ninth is refused with no upstream call', async () => {
  await withUpstream(async (url, calls) => {
    let messages = [user('turn 1')];
    for (let n = 1; n <= 8; n += 1) {
      const answer = await turn(url, messages);
      if (n === 8) { messages = [...messages, answer]; break; }
      messages = [...messages, answer, user(`turn ${n + 1}`)];
    }
    assert.equal(messages.filter((m) => m.role === 'user').length, 8);
    assert.equal(messages.length, 16);
    assert.equal(calls(), 8);
    for (let tries = 0; tries < 2; tries += 1) {
      const ninth = await talk(url, [...messages, user('turn 9')]); const out = await ninth.json();
      assert.equal(ninth.status, 400); assert.equal(out.error, 'bad_messages');
    }
    assert.equal(calls(), 8, 'no ninth call');
  });
});

// ---- 2. A signed reply is always valid as history ----
test('review 51c.2: a long reply is cut to the per-turn limit with the visible note, signed, and the conversation goes on', async () => {
  await withUpstream(async (url) => {
    const u1 = user('Tell me a lot.');
    const r = await talk(url, [u1]); const out = await r.json();
    assert.equal(r.status, 200);
    assert.ok(out.text.length <= 4000, `${out.text.length}`);
    assert.match(out.text, /\[cut here by the lab: longer than it shows\]$/);
    assert.equal((await talk(url, [u1, { role: 'assistant', content: out.text, tag: out.tag }, user('and then?')])).status, 200, 'the cut reply is valid history');
    // exactly at the limit is not cut
    const exact = await (await talk(url, [user('x')], {}, 'w-two')).json();
    assert.equal(exact.text.length, 4000);
    assert.doesNotMatch(exact.text, /cut here/);
  }, (n) => (n === 1 ? 'word '.repeat(3000) : 'y'.repeat(4000)));
});

test('review 51c.2: an empty reply is never signed', async () => {
  for (const text of ['', '   \n\t ']) {
    await withUpstream(async (url) => {
      const r = await talk(url, [user('hello')]); const out = await r.json();
      assert.equal(r.status, 502); assert.equal(out.error, 'claude_empty'); assert.equal(out.tag, undefined); assert.equal(out.text, undefined);
    }, () => text);
  }
});

test('review 51c.2: a masked reply is still valid history (the tag covers what the browser holds)', async () => {
  const secret = ['hunter2', 'synthetic9'].join('');
  await withUpstream(async (url) => {
    const first = await talk(url, [user('hello')]); const out = await first.json();
    assert.ok(!out.text.includes(secret));
    assert.equal((await talk(url, [user('hello'), { role: 'assistant', content: out.text, tag: out.tag }, user('and?')])).status, 200);
  }, () => `Use password=${secret} only in a test. ${'z'.repeat(5000)}`);
});

// ---- 3. The text chat counts like the tool source: JSON length, 3 bytes a character in the body ----
const ctl = (n) => '\u0001'.repeat(n); // six characters of JSON each
test('review 51c.3: a history of control characters is counted as JSON (six each) and held to 100000 of them', async () => {
  const seal = chatModule.sealChatHistory ?? ((m) => m);
  const at = (count) => seal([user(ctl(count)), { role: 'assistant', content: ctl(count) }, user(ctl(count)), { role: 'assistant', content: ctl(count) }, user('x')]);
  // 4 x 3999 control characters is 4 x (6 x 3999 + 2) = 95992 of JSON, plus the last turn: inside the limit
  const ok = at(3999); assert.ok(JSON.stringify(ok.map(({ role, content }) => ({ role, content }))).length <= 100000);
  const over = seal([user(ctl(4000)), { role: 'assistant', content: ctl(4000) }, user(ctl(4000)), { role: 'assistant', content: ctl(4000) }, user(ctl(4000))]); // 120000
  await withUpstream(async (url, calls) => {
    const r = await talk(url, ok); assert.equal(r.status, 200, JSON.stringify(await r.clone().json()));
    const big = await talk(url, over); const out = await big.json();
    assert.equal(big.status, 413); assert.equal(out.error, 'chat_too_large'); assert.match(out.message, /start a new task/i);
    assert.equal(calls(), 1);
  });
});

test('review 51c.3: a history of three-byte characters is not refused for its bytes, up to the character limit', async () => {
  const seal = chatModule.sealChatHistory ?? ((m) => m);
  const han = (n) => '中'.repeat(n);
  const messages = seal(Array.from({ length: 15 }, (_, i) => (i % 2 ? { role: 'assistant', content: han(4000) } : user(han(4000))))); // 60000 characters, about 180 KB
  await withUpstream(async (url) => {
    const r = await talk(url, messages); assert.equal(r.status, 200, JSON.stringify(await r.clone().json()));
  });
});

// ---- Fourth review ----
test('review 51d.1: a cut never splits an emoji, so a cut reply is always valid history', async () => {
  const { cutText } = await import('../src/claudeSign.js');
  const max = 100; const at = max - ' [cut here by the lab: longer than it shows]'.length - 1;
  const cut = cutText('a'.repeat(at) + '\u{1F600}' + 'b'.repeat(200), max);
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(cut), 'no lone high surrogate');
  assert.ok(cut.length <= max);
  await withUpstream(async (url) => {
    const first = await talk(url, [user('hello')]); const out = await first.json();
    assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(out.text));
    assert.equal((await talk(url, [user('hello'), { role: 'assistant', content: out.text, tag: out.tag }, user('and?')])).status, 200);
  }, () => 'x'.repeat(3956 - ' [cut here by the lab: longer than it shows]'.length) + '\u{1F600}'.repeat(400));
});

test('review 51d.3: an empty reply says so, instead of claiming the API was unreachable', async () => {
  await withUpstream(async (url) => {
    const r = await talk(url, [user('hello')]); const out = await r.json();
    assert.equal(r.status, 502); assert.equal(out.error, 'claude_empty'); assert.match(out.message, /no text/); assert.equal(out.tag, undefined);
  }, () => '  ');
});

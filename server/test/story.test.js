import './isolate.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DEFAULT_CAST, VERTICALS } from '../src/cast.js';
import { buildStory, renderTalkTrackMarkdown } from '../src/story.js';
import { scanHosts, scanKeys } from '../src/safety.js';
import { CLAIM_LABEL, TALK_TRACK } from '../src/data.js';

test('docs/talk-track.md is exactly what the talk-track data renders (no drift), and carries the Why it matters entry', () => {
  const doc = fs.readFileSync(new URL('../../docs/talk-track.md', import.meta.url), 'utf8');
  assert.equal(doc, renderTalkTrackMarkdown(DEFAULT_CAST));
  assert.ok(TALK_TRACK.length >= 9);
  const why = TALK_TRACK.find((t) => t.id === 'why-it-matters').say;
  assert.match(why, /bypasses every gateway control/); assert.match(why, /TLS-decryption project/); assert.match(why, /one policy and one audit trail/);
});

test('every banner and the intro say the claims are UNVERIFIED on our tenant, and the claims list carries all nine', () => {
  const s = buildStory(DEFAULT_CAST, 'finance');
  assert.equal(s.claimLabel, CLAIM_LABEL);
  assert.match(s.banner.mock, /UNVERIFIED on our tenant/); assert.match(s.banner.offline, /UNVERIFIED on our tenant/);
  assert.match(s.banner.real, /UNVERIFIED on our tenant/); assert.match(s.banner.real, /ONE configured AI Gateway/);
  // the Real banners (gateway and offline) say the one true exception to "everything is simulated": "Claude Code (real program)" on the Agent tab
  for (const m of ['offline', 'real']) { assert.match(s.banner[m], /Claude Code is real only with "Claude Code \(real program\)" picked on the Agent tab/); assert.match(s.banner[m], /throwaway folder under the OS temp directory/); assert.match(s.banner[m], /Everything else stays simulated/); }
  assert.doesNotMatch(s.banner.mock, /real program/, 'Mock runs no agent, so its banner needs no exception');
  assert.deepEqual(s.claims.map((c) => c.id), ['hooks', 'same-policy', 'native', 'secrets', 'identity', 'origin', 'provenance', 'fail', 'why-hook']);
});

test('the filled story names no non-reserved host and no real-looking key, in any vertical; the only credential is the labelled mock one; never the word "door"', () => {
  for (const [v, cast] of Object.entries(VERTICALS)) {
    const text = JSON.stringify(buildStory(cast, v));
    assert.deepEqual(scanHosts(text), [], v);
    assert.deepEqual(scanKeys(text), [], v);
    assert.ok(text.includes('sk-MOCK-'), 'the mock credential is present in the prompt scenario');
    assert.ok(!/\bdoor\b/i.test(text), `${v}: say "P1 Privilege Agent App", not "door"`);
  }
});

test('no credential-shaped string is committed: the repository holds no sk-MOCK literal, only the parts', () => {
  const src = fs.readFileSync(new URL('../src/data.js', import.meta.url), 'utf8');
  assert.ok(!src.includes('sk-MOCK-'));
});

test('each statement about what is simulated is true on its own: "Claude Code (real program)" on the Agent tab is the one named exception, and the gateway sweep is described as the sweep', () => {
  const s = buildStory(DEFAULT_CAST, 'airlines');
  const say = s.talkTrack.find((t) => t.id === 'say-first').say;
  assert.match(say, /Everywhere except "Claude Code \(real program\)" on the Agent tab, the agents, identities and original tool actions are simulated/);
  assert.match(say, /actual Claude Code runs against a scripted local model/);
  assert.ok(!/No installed agent ran\./.test(say), 'that sentence was about the sweep, and it said so only by position');
  assert.match(say, /that sweep ran no installed agent/);
  assert.match(s.banner.real, /Everywhere except "Claude Code \(real program\)" on the Agent tab, the agents, identity and actions stay simulated and no original tool runs/);
  assert.ok(!/stay simulated; no original tool runs and/.test(s.banner.real));
  assert.match(s.intro, /that sweep ran no installed agent and no original tool/);
  assert.ok(!/no installed agent or original tool execution was tested\.$/.test(s.intro));
  assert.match(s.talkTrack.find((t) => t.id === 'unverified').say, /does not show a managed deployment of the product/);
  assert.match(s.talkTrack.find((t) => t.id === 'emulation').say, /"Claude Code \(real program\)" on the Agent tab does run the actual Claude Code/);
});


test('the talk track says the Claude surface is a window drawn by this lab, not a terminal, and states the cap of eight', () => {
  const say = TALK_TRACK.find((t) => t.id === 'claude-window').say;
  assert.match(say, /window/); assert.match(say, /drawn by this lab/); assert.match(say, /not a product screenshot/i);
  assert.match(say, /eight paid submissions/); assert.doesNotMatch(say, /terminal/i);
});

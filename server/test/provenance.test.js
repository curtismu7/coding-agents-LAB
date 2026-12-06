// The Provenance card (docs/specs/2026-12-01-provenance.md). Expected values are written by hand, not computed by the engine under test.
import './isolate.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CAST } from '../src/cast.js';
import { provenancePush } from '../src/provenance.js';
import { buildStory } from '../src/story.js';
import { post, withServer } from './helpers.js';
import { airlineEmail } from '../src/brand/airlineBrand.js';

const TRAILER = 'Agent-Provenance: aurora-coder';
const MSG = 'Fix the retry delay in reservations-api';
const run = (scenario, down, failClosed) => provenancePush({ scenario, cast: DEFAULT_CAST, down, failClosed });

test('an agent push through a reachable proxy gets the trailer line, no gap', () => {
  const r = run('agent-push', false, false);
  assert.equal(r.source, 'mock');
  assert.deepEqual([r.outcome, r.reasonCode, r.origin, r.agent, r.trailer, r.gap], ['trailer_added', 'PROV-TRAILER-ADDED', 'agent-process', 'aurora-coder', TRAILER, null]);
  assert.equal(r.received, `${MSG}\n\n${TRAILER}`);
  assert.deepEqual(r.identity, { identity: airlineEmail('alice.chen'), device: 'LT-5530', mock: true });
  assert.deepEqual(r.steps.map((s) => s.n), [1, 2, 3, 4, 5]);
  assert.match(r.steps[3].result, /^Added by the proxy: Agent-Provenance: aurora-coder$/);
});

test('the developer\'s own push gets no trailer, and is attributed to the same developer and device', () => {
  const r = run('person-push', false, false);
  assert.deepEqual([r.outcome, r.reasonCode, r.origin, r.agent, r.trailer, r.gap], ['no_trailer', 'PROV-PERSON-NO-TRAILER', 'person-shell', null, null, null]);
  assert.equal(r.received, MSG);
  assert.ok(!r.received.includes('Agent-Provenance'));
  assert.deepEqual(r.identity, { identity: airlineEmail('alice.chen'), device: 'LT-5530', mock: true });
});

test('unreachable proxy, FailClosed false: the push continues WITHOUT the trailer and a gap is recorded', () => {
  const r = run('agent-push', true, false);
  assert.deepEqual([r.outcome, r.reasonCode, r.trailer, r.received], ['continued_uninspected', 'PROV-GAP-CONTINUED', null, MSG]);
  assert.deepEqual([r.gap.outcome, r.gap.kind, r.gap.agent, r.gap.failClosed, r.gap.identity, r.gap.device], ['proceeded', 'git_push', 'aurora-coder', false, airlineEmail('alice.chen'), 'LT-5530']);
  assert.equal(r.gap.summary, `push fix/retry-delay to https://git.${DEFAULT_CAST.castHost}.example/reservations-api.git`);
});

test('unreachable proxy, FailClosed true: the push is refused, the remote receives nothing, a gap is recorded', () => {
  const r = run('agent-push', true, true);
  assert.deepEqual([r.outcome, r.reasonCode, r.trailer, r.received], ['refused_uninspected', 'PROV-GAP-REFUSED', null, null]);
  assert.deepEqual([r.gap.outcome, r.gap.failClosed], ['refused', true]);
});

test('the person\'s push meets the same failure policy (lab-invented), and its gap names no agent', () => {
  const open = run('person-push', true, false);
  assert.deepEqual([open.outcome, open.gap.outcome, open.gap.agent, open.received], ['continued_uninspected', 'proceeded', 'none (the developer)', MSG]);
  const closed = run('person-push', true, true);
  assert.deepEqual([closed.outcome, closed.gap.outcome, closed.received], ['refused_uninspected', 'refused', null]);
});

test('an unknown scenario is null; the engine never throws on odd input', () => {
  for (const s of [undefined, null, '', 'nope', '__proto__', 7, {}]) assert.equal(provenancePush({ scenario: s, cast: DEFAULT_CAST }), null);
});

test('POST /api/provenance: both pushes, source mock, and the gap shows in GET /api/gaps (the Gateway down tab\'s list)', async () => {
  await withServer(async (url) => {
    const ws = { 'x-workspace': 'w-prov-a' };
    const a = await (await post(url, '/api/provenance', { scenario: 'agent-push' }, ws)).json();
    assert.deepEqual([a.source, a.outcome, a.trailer, a.workspace], ['mock', 'trailer_added', TRAILER, 'w-prov-a']);
    assert.equal(a.received, `${MSG}\n\n${TRAILER}`);
    const p = await (await post(url, '/api/provenance', { scenario: 'person-push', down: false }, ws)).json();
    assert.deepEqual([p.source, p.outcome, p.trailer, p.received], ['mock', 'no_trailer', null, MSG]);
    const gaps0 = (await (await fetch(`${url}/api/gaps`, { headers: ws })).json()).gaps;
    assert.equal(gaps0.length, 0);

    const open = await (await post(url, '/api/provenance', { scenario: 'agent-push', down: true }, ws)).json();
    assert.deepEqual([open.outcome, open.trailer], ['continued_uninspected', null]);
    const closedCfg = { Enabled: true, FailClosed: true, Agents: {}, Gateways: [`https://tunnel-1.${DEFAULT_CAST.castHost}.example/`] };
    const closed = await (await post(url, '/api/provenance', { scenario: 'agent-push', down: true, config: closedCfg }, ws)).json();
    assert.deepEqual([closed.outcome, closed.received], ['refused_uninspected', null]);
    const gaps = (await (await fetch(`${url}/api/gaps`, { headers: ws })).json()).gaps;
    assert.deepEqual(gaps.map((g) => [g.kind, g.outcome, g.mode, g.scenario]), [['git_push', 'proceeded', 'mock', 'agent-push'], ['git_push', 'refused', 'mock', 'agent-push']]);
    // another workspace sees none of it; Reset clears this one
    assert.equal((await (await fetch(`${url}/api/gaps`, { headers: { 'x-workspace': 'w-prov-b' } })).json()).gaps.length, 0);
    await post(url, '/api/reset', {}, ws);
    assert.equal((await (await fetch(`${url}/api/gaps`, { headers: ws })).json()).gaps.length, 0);
  });
});

test('POST /api/provenance refuses bad input with a fixed code and records nothing', async () => {
  await withServer(async (url) => {
    const ws = { 'x-workspace': 'w-prov-c' };
    const cases = [
      [{}, 'unknown_scenario'], [{ scenario: 'nope' }, 'unknown_scenario'], [{ scenario: ['agent-push'] }, 'unknown_scenario'], [{ scenario: 'agent-push', down: 'yes' }, 'bad_request'],
      [{ scenario: 'agent-push', down: true, config: { Enabled: 'x' } }, 'bad_config'], [[], 'bad_request'], ['text', 'bad_request'],
    ];
    for (const [body, code] of cases) {
      const r = await post(url, '/api/provenance', body, ws);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.equal((await r.json()).error, code, JSON.stringify(body));
    }
    assert.equal((await post(url, '/api/provenance', { scenario: 'agent-push' }, { 'x-workspace': 'Bad Id' })).status, 400);
    assert.equal((await post(url, '/api/provenance', { scenario: 'agent-push' }, { origin: 'https://evil.example' })).status, 403);
    assert.equal((await fetch(`${url}/api/provenance`)).status, 405);
    assert.equal((await (await fetch(`${url}/api/gaps`, { headers: ws })).json()).gaps.length, 0);
  });
});

test('the story carries the card: the two new claims, lab-invented and not-modelled lists, and the trailer is not an attribution credit', () => {
  const s = buildStory(DEFAULT_CAST, 'airlines');
  assert.deepEqual(s.provenance.scenarios.map((x) => x.id), ['agent-push', 'person-push']);
  assert.deepEqual([s.provenance.agent, s.provenance.trailerKey], ['aurora-coder', 'Agent-Provenance']);
  assert.equal(s.provenance.push.remote, `https://git.${DEFAULT_CAST.castHost}.example/reservations-api.git`);
  assert.ok(s.provenance.labInvented.length >= 5 && s.provenance.notModelled.length >= 4);
  assert.match(s.provenance.notModelled[0], /real trailer format/);
  const text = JSON.stringify(s.provenance);
  assert.ok(!/co-authored|generated with|claude/i.test(text), 'the demo trailer is its own invented key, never an attribution credit');
  assert.deepEqual(s.claims.map((c) => c.id).slice(4, 8), ['identity', 'origin', 'provenance', 'fail']);
  assert.ok(s.claims.every((c) => typeof c.claim === 'string' && c.claim.length > 20));
  assert.match(s.talkTrack.find((t) => t.id === 'provenance').say, /unverified on our tenant/);
});

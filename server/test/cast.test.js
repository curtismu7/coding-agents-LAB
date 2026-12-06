import './isolate.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_CAST, DEFAULT_VERTICAL, VERTICALS, fill, fillDeep, loadCast, unfilled, verticalFrom } from '../src/cast.js';
import { rawStory, buildStory } from '../src/story.js';
import { rawDiagram, buildDiagram, DIAGRAM_NAMES } from '../src/diagramData.js';
import { MOCK_TABLE } from '../src/mockTable.js';
import { generateAll, defaultConfig } from '../src/codingConfig.js';
import { mockCertSubject } from '../src/identity.js';
import { SCENARIOS } from '../src/data.js';
import { AIRLINE, RETIRED_AIRLINE_NAMES, airlineEmail, findRetiredNames } from '../src/brand/airlineBrand.js';

// An old full name, and the label of an old .example host (the cast renders a host as <host>.example).
const RETIRED = [RETIRED_AIRLINE_NAMES[0], RETIRED_AIRLINE_NAMES.find((n) => n.endsWith('.example')).replace(/\.example$/, '')];

test('four vertical packs: airlines (the default), finance, health, retail', () => {
  assert.deepEqual(Object.keys(VERTICALS).sort(), ['airlines', 'finance', 'health', 'retail']);
  assert.equal(DEFAULT_VERTICAL, 'airlines');
  assert.equal(DEFAULT_CAST.castBrand, AIRLINE.name);
  assert.equal(DEFAULT_CAST.castHost, AIRLINE.host);
  assert.equal(verticalFrom('nope'), 'airlines', 'an unknown vertical id falls back to the airline default');
  assert.equal(verticalFrom(undefined), 'airlines');
  assert.equal(verticalFrom('finance'), 'finance', 'a saved finance or retail choice keeps working');
  assert.equal(loadCast(null, 'retail').castBrand, 'Northwind Retail');
  assert.equal(loadCast(null, 'nope').castBrand, AIRLINE.name, 'an unknown vertical shows the shared airline name');
});

// The old brands (the three older packs, and the airline names this family has retired) never appear in the airline run.
const OLD_BRANDS = /fabrikam|contoso|northwind|harbor|vellum|meridian|skyline air|tessera|maya\.chen|omar\.reyes|LT-4821|ledger|claims-|storefront/i;
test('the airline run carries no old-brand wording: story, scenarios, diagrams, mock table and generated config', () => {
  const cast = VERTICALS.airlines;
  const rendered = JSON.stringify([
    buildStory(cast, 'airlines'),
    SCENARIOS.map((s) => fillDeep(s, cast)),
    DIAGRAM_NAMES.map((n) => buildDiagram(cast, n)),
    MOCK_TABLE.airlines,
    generateAll(defaultConfig(cast)),
    mockCertSubject(cast),
  ]);
  assert.ok(rendered.includes(AIRLINE.name));
  assert.ok(rendered.includes(airlineEmail('alice.chen')));
  assert.doesNotMatch(rendered, OLD_BRANDS);
  assert.deepEqual(findRetiredNames(rendered), [], 'no retired airline name (shared list) in the airline run');
  assert.ok(!rendered.includes('{{'));
});

test('every {{token}} in the story and diagram data is defined by every vertical pack', () => {
  const text = JSON.stringify([rawStory(), SCENARIOS, ...DIAGRAM_NAMES.map(rawDiagram)]);
  assert.ok(/\{\{cast/.test(text), 'the story really uses tokens');
  for (const [v, cast] of Object.entries(VERTICALS)) assert.deepEqual(unfilled(text, cast), [], v);
});

test('a test would catch an undefined token', () => {
  assert.deepEqual(unfilled('hello {{castBrand}} {{castNope}}', DEFAULT_CAST), ['castNope']);
  assert.equal(fill('{{castNope}}', DEFAULT_CAST), '{{castNope}}');
});

test('fillDeep fills nested data and is not recursive (a very deep value does not overflow the stack)', () => {
  assert.deepEqual(fillDeep({ a: ['{{castBrand}}', { b: '{{castHost}}' }], n: 1, z: null }, DEFAULT_CAST), { a: [AIRLINE.name, { b: AIRLINE.host }], n: 1, z: null });
  let deep = '{{castBrand}}'; for (let i = 0; i < 50_000; i++) deep = { x: deep };
  assert.ok(fillDeep(deep, DEFAULT_CAST));
});

test('customer.config.json overrides only brand, agentId and host, and refuses hosts and urls', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ca-')), 'customer.config.json');
  fs.writeFileSync(f, JSON.stringify({ cast: { brand: 'Acme Corp', agentId: 'bot.one', host: 'acme', repo: 'steal' } }));
  const c = loadCast(f, 'retail');
  assert.equal(c.castBrand, 'Acme Corp'); assert.equal(c.castAgentId, 'bot.one'); assert.equal(c.castHost, 'acme');
  assert.equal(c.castRepo, VERTICALS.retail.castRepo, 'the repository is not configurable');
  fs.writeFileSync(f, JSON.stringify({ cast: { brand: 'See https://evil.com', host: 'a.b.c' } }));
  assert.equal(loadCast(f).castBrand, DEFAULT_CAST.castBrand);
  assert.equal(loadCast(f).castHost, DEFAULT_CAST.castHost);
});

// The Agents tab (the first page) names the business only through the intro, so the brand has to be in it.
test('the intro on the first page names the brand: the shared airline name by default, the chosen pack or saved brand otherwise', () => {
  assert.ok(buildStory(DEFAULT_CAST).intro.includes(AIRLINE.name));
  for (const [id, cast] of Object.entries(VERTICALS)) {
    const { intro } = buildStory(cast, id);
    assert.ok(intro.includes(cast.castBrand), `${id}: ${intro}`);
    assert.deepEqual(unfilled(intro, {}), [], id);
    for (const [other, o] of Object.entries(VERTICALS)) if (other !== id) assert.ok(!intro.includes(o.castBrand), `${id} also names ${other}`);
  }
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ca-cast-')), 'customer.config.json');
  fs.writeFileSync(f, JSON.stringify({ cast: { brand: 'Saved Brand' } }));
  assert.ok(buildStory(loadCast(f), DEFAULT_VERTICAL).intro.includes('Saved Brand'), 'a saved brand reaches the intro');
});

// Spec 2026-12-05-pingair-brand, unhappy path: a colleague's own customer.config.json that still names an old brand keeps winning (their override).
test('a customer.config.json brand override still renders, even an old airline name', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ca-brand-')), 'customer.config.json');
  fs.writeFileSync(f, JSON.stringify({ cast: { brand: 'Override Air' } }));
  const cast = loadCast(f);
  assert.equal(cast.castBrand, 'Override Air');
  assert.ok(buildStory(cast, DEFAULT_VERTICAL).intro.includes('Override Air'));
  assert.ok(!buildStory(cast, DEFAULT_VERTICAL).intro.includes(AIRLINE.name));
});

test('the retired-names check would catch an old airline name or host in the run', () => {
  const old = JSON.stringify([buildStory({ ...VERTICALS.airlines, castBrand: RETIRED[0] }, 'airlines'), mockCertSubject({ ...VERTICALS.airlines, castHost: RETIRED[1] })]);
  const found = findRetiredNames(old);
  assert.ok(found.includes(RETIRED[0]), found.join());
  assert.ok(found.includes(`${RETIRED[1]}.example`), found.join());
});

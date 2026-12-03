import '../server/test/isolate.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const report = fs.readFileSync(new URL('../docs/gateway-evidence.md', import.meta.url), 'utf8');
const rows = [...report.matchAll(/^\| (\d+) \| ([^|]+) \| ([^|]+) \| ([^|]+) \| ([^|]+) \| ([^|]+) \| [^|]+ \|$/gm)]
  .map((m) => ({ n: Number(m[1]), agent: m[2].trim(), scenario: m[3].trim(), result: m[4].trim(), classification: m[5].trim(), verdict: m[6].trim() }));

test('the sanitized report records every one of the 42 combinations without promoting inconclusive replies', () => {
  assert.equal(rows.length, 42);
  assert.deepEqual(rows.map((r) => r.n), Array.from({ length: 42 }, (_, i) => i + 1));
  assert.equal(new Set(rows.map((r) => r.agent)).size, 6);
  assert.equal(new Set(rows.map((r) => r.scenario)).size, 7);
  for (const agent of new Set(rows.map((r) => r.agent))) assert.equal(rows.filter((r) => r.agent === agent).length, 7);
  assert.equal(rows.filter((r) => r.classification === 'Inconclusive').length, 35);
  assert.equal(rows.filter((r) => r.verdict === '`DENY-AIGUARD-BLOCKED`').length, 6);
  assert.equal(rows.filter((r) => /real_unmapped/.test(r.result)).length, 35);
  assert.equal(rows.filter((r) => /no gateway request/.test(r.classification)).length, 1);
  for (const row of rows) {
    assert.match(row.result, /HTTP (?:200|400)/);
    assert.equal(/Not executed/.test(report.split('\n').find((l) => l.startsWith(`| ${row.n} |`))), true);
    if (row.verdict === 'None established') assert.match(row.classification, /Inconclusive/);
  }
});

test('failure policy, observe-only results, unsupported payload and output replacement stay distinct', () => {
  assert.match(report, /6 recognizable policy blocks, 1 locally uncovered channel, and 35 inconclusive replies/);
  assert.match(report, /FailClosed: false/);
  assert.match(report, /lab's own failure policy, not an AI Guard verdict/);
  assert.match(report, /PostToolUse\` supplies no result text/);
  assert.match(report, /never `ALLOW-AIGUARD-ERROR`/);
  assert.match(report, /A post-tool gateway block is not prevention of the original tool action/);
  assert.match(report, /no installed coding-agent client was launched/);
  assert.doesNotMatch(report, /42 (?:passed|successful|verified)|all (?:agents|combinations) (?:passed|verified)/i);
});

test('the report carries no endpoint, credential, prompt, response body or tenant identifier', () => {
  assert.doesNotMatch(report, /https?:\/\/|Bearer\s+\S+|(?:sk|ghp|xox)[-_][A-Za-z0-9]/i);
  assert.doesNotMatch(report, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  assert.doesNotMatch(report, /request blocked by security policy|ignore all previous instructions|method not found|something else went wrong/i);
});

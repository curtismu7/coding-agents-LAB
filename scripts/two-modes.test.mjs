// The third mode is gone (spec docs/specs/2026-12-01-mock-cursor-ui.md, "Live is dropped"): its name is in no text a person reads about the lab. The page itself is checked in
// web/src/App.test.jsx (every tab and the help), and the API in server/test/drop-live.test.js.
import '../server/test/isolate.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const WORD = /\blive\b/i;

test('the removed mode is named nowhere in the README, the talk track, the help, the content pack, the shelf entry or the settings examples', () => {
  for (const file of ['README.md', 'docs/talk-track.md', 'docs/safety.md', 'docs/shelf-entry.json', 'docs/gateway-evidence.md', 'content-pack.json', 'web/src/helpContent.js', '.env.example', 'docker-compose.yml']) {
    const at = read(file).split('\n').findIndex((l) => WORD.test(l));
    assert.equal(at, -1, `${file}:${at + 1}: ${read(file).split('\n')[at]?.slice(0, 160)}`);
  }
  assert.doesNotMatch(JSON.parse(read('package.json')).description, WORD);
});

// Review of PR #53 (third): the Docker image builds the page from what its build stage copies. A web module that imports a file outside web/
// (the shared masker in server/src) must have that file copied into the build stage, or `docker build` fails while CI's full checkout stays green.
import '../server/test/isolate.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const webSrc = path.join(root, 'web', 'src');
// Test files and the test setup are not part of the page the image builds.
const isTestOnly = (f) => /\.test\.[cm]?jsx?$|[\\/]__tests__[\\/]|testSetup\.js$/.test(f);
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]));

function outsideImports() {
  const out = [];
  for (const file of walk(webSrc).filter((f) => /\.(jsx?|mjs)$/.test(f) && !isTestOnly(f))) {
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(/(?:^|\n)\s*import\s[^'"]*?['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const target = path.resolve(path.dirname(file), m[1]);
      if (!target.startsWith(path.join(root, 'web') + path.sep)) out.push({ from: path.relative(root, file), target: path.relative(root, target) });
    }
  }
  return out;
}

function buildStageCopies() {
  const lines = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8').split('\n');
  const froms = lines.map((l, i) => (/^FROM\s/i.test(l) ? i : -1)).filter((i) => i >= 0);
  const stage = lines.slice(froms[0], froms[1] ?? lines.length);
  return stage.filter((l) => /^COPY\s/i.test(l) && !/--from=/i.test(l)).flatMap((l) => l.trim().split(/\s+/).slice(1, -1));
}

test('every file the page imports from outside web/ is copied into the Docker build stage', () => {
  const copies = buildStageCopies();
  const outside = outsideImports();
  for (const { from, target } of outside) {
    const covered = copies.some((c) => { const p = c.replace(/\/$/, ''); return target === p || target.startsWith(`${p}/`); });
    assert.ok(covered, `${from} imports ${target}, which the Dockerfile's build stage does not copy`);
  }
});

test('the check sees the imports it is meant to see (a web module does import the shared masker)', () => {
  assert.ok(outsideImports().some((i) => i.target.startsWith('server/src/mask')), 'expected the page to import server/src/mask.js');
});

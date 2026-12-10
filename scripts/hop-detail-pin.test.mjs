import '../server/test/isolate.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web/src/hop-detail');
// AI-DEMO-Standalone dc1afebee29d20fe47fc86f67ef343f3d44a6f20 shared/hop-detail.
const PINNED = {
  'README.md': '916346d5ae21bafbc0ee99544a524b59192247279ab039664615f177efe9484c',
  'hop-catalog.json': '017f2c89027ebb79ffbf4c11a412172b1be3d93a78fea5f4d97022275c668df5',
  'hop-detail.sha256': 'd0c97b557da6ff10903e31c9bf32f5eff8fc8d41729372c11c18edbd46e28415',
  'hopDetail.mjs': '81cf0d7ca288117768ed1087d07c2de4b221b0ba9a34a55a1ea60dd5d4cb9e6e',
  'hopDetail.test.mjs': '3d7a32f058adfb77bf5d8c5fa92cfa038139aad0c8cbb6907af7bfb8b17c2bcd',
};

test('the required sibling hop-detail kit is canonical and holds no extras', () => {
  assert.deepEqual(fs.readdirSync(dir).sort(), Object.keys(PINNED).sort());
  for (const [file, expected] of Object.entries(PINNED)) {
    assert.match(expected, /^[0-9a-f]{64}$/, `fill the immutable hash for ${file}`);
    assert.equal(createHash('sha256').update(fs.readFileSync(path.join(dir, file))).digest('hex'), expected, file);
  }
});

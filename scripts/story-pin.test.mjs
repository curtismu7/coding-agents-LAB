import '../server/test/isolate.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPin } from './story-checkPin.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('only the Story files its lab adoption guide vendors are present and byte-pinned', () => {
  assert.deepEqual(checkPin(root), []);
});

import './isolate.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SETTINGS_KEYS, applySharedSettings, readSharedSettings } from '../src/settings.js';
import { claudeChatConfig, claudeNetguardAllowlist } from '../src/claudeChat.js';
import { buildChildEnv } from '../src/realAgent/claudeRunner.js';

const withFile = (text, fn) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-set-'));
  const f = path.join(dir, '.env'); fs.writeFileSync(f, text, { mode: 0o600 });
  try { return fn(f); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};

test('the one shared Anthropic key is taken with the lab settings; old and unrelated keys stay out', () => {
  assert.deepEqual(SETTINGS_KEYS, ['CODING_AGENTS_LAB_MODE', 'ANTHROPIC_API_KEY', 'CODING_AGENTS_LAB_CLAUDE_MODEL']);
  withFile('PINGONE_CLIENT_SECRET=hunter2hunter2\nMODE=live\nPORT=9999\nCODING_AGENTS_LAB_MODE=live\nANTHROPIC_API_KEY=synthetic-owner-key\nCODING_AGENTS_LAB_CLAUDE_API_KEY=retired-duplicate\nCODING_AGENTS_LAB_CLAUDE_MODEL=claude-test-model\n# a comment\nOTHER_APP_TOKEN="x y"\n', (f) => {
    assert.deepEqual(readSharedSettings(f), { CODING_AGENTS_LAB_MODE: 'live', ANTHROPIC_API_KEY: 'synthetic-owner-key', CODING_AGENTS_LAB_CLAUDE_MODEL: 'claude-test-model' });
    const env = { HOME: '/x' };
    applySharedSettings(env, f);
    assert.deepEqual(Object.keys(env).sort(), ['ANTHROPIC_API_KEY', 'CODING_AGENTS_LAB_CLAUDE_MODEL', 'CODING_AGENTS_LAB_MODE', 'HOME']);
    assert.equal(env.CODING_AGENTS_LAB_MODE, 'live');
    assert.equal(env.CODING_AGENTS_LAB_CLAUDE_API_KEY, undefined);
  });
});

test('the retired lab-specific key alone cannot enable the API or its network exception', () => {
  const retired = { STANDALONE_ENV: '/nonexistent/none.env', CODING_AGENTS_LAB_CLAUDE_API_KEY: 'synthetic-retired-key' };
  assert.equal(claudeChatConfig(retired).configured, false);
  assert.deepEqual(claudeNetguardAllowlist(retired), []);
  withFile('CODING_AGENTS_LAB_CLAUDE_API_KEY=synthetic-retired-key\n', (f) => {
    const env = applySharedSettings({}, f);
    assert.equal(claudeChatConfig(env).configured, false);
    assert.deepEqual(claudeNetguardAllowlist(env), []);
  });
});

test('the environment wins over the file; a missing, empty or unreadable file is the defaults', () => {
  withFile('CODING_AGENTS_LAB_MODE=live\n', (f) => assert.equal(applySharedSettings({ CODING_AGENTS_LAB_MODE: 'mock' }, f).CODING_AGENTS_LAB_MODE, 'mock'));
  assert.deepEqual(readSharedSettings('/nonexistent/.env'), {});
  withFile('', (f) => assert.deepEqual(readSharedSettings(f), {}));
  withFile('CODING_AGENTS_LAB_MODE=\n', (f) => assert.deepEqual(readSharedSettings(f), {}));
  assert.deepEqual(readSharedSettings(os.tmpdir()), {}, 'a directory is not a settings file');
});

test('the shared Anthropic key never reaches a real agent: its environment is built from scratch with a dummy key', () => {
  const before = process.env.ANTHROPIC_API_KEY;
  const sentinel = ['not', 'a', 'real', 'value'].join('.'); // built at run time, so no scanner reads it as a credential
  process.env.ANTHROPIC_API_KEY = sentinel;
  try {
    const env = buildChildEnv({ runDir: '/tmp/run', stubPort: 1, tripPort: 2, workspace: 'w', vertical: 'airlines', certSubject: 's' });
    assert.ok(!JSON.stringify(env).includes(sentinel));
    assert.match(env.ANTHROPIC_BASE_URL, /^http:\/\/127\.0\.0\.1:/);
  } finally {
    if (before === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = before;
  }
});

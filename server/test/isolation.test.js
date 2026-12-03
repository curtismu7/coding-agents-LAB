// A test run must never read the owner's settings: with a real gateway address or API key in reach, a test that switches to Real or confirms a
// Claude send would call it. test/isolate.js does the isolating; these checks fail if it is missing from a test file or stops working.
import './isolate.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { aiGuardConfig } from '../src/aiguard.js';
import { claudeChatConfig } from '../src/claudeChat.js';
import { settingsPath } from '../src/settings.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

test('no gateway or API credential is in reach, from the environment, the shared file or the home folder', () => {
  for (const env of [process.env, {}, { ...process.env }]) {
    const cfg = aiGuardConfig(env);
    assert.equal(cfg.hasUrl, false, 'a gateway URL is in reach');
    assert.equal(cfg.hasBearer, false, 'a gateway bearer is in reach');
  }
  assert.equal(claudeChatConfig(process.env).configured, false, 'a Claude API key is in reach');
  assert.equal(fs.existsSync(settingsPath()), false, 'the shared settings file is readable');
  assert.equal(fs.existsSync(path.join(os.homedir(), 'Development', '.env')), false, 'the home folder holds a settings file');
});

test('every server test file isolates itself first, so running one file on its own is as safe as the whole suite', () => {
  const files = [...fs.readdirSync(HERE).filter((f) => f.endsWith('.test.js')), ...fs.readdirSync(path.join(HERE, 'real-agents')).filter((f) => f.endsWith('.spec.js')).map((f) => `real-agents/${f}`)];
  const missing = files.filter((f) => {
    const first = fs.readFileSync(path.join(HERE, f), 'utf8').split('\n').find((l) => l.startsWith('import '));
    return first !== `import '${f.includes('/') ? '../' : './'}isolate.js';`;
  });
  const scripts = path.resolve(HERE, '../../scripts');
  for (const f of fs.readdirSync(scripts).filter((n) => n.endsWith('.test.mjs'))) {
    const first = fs.readFileSync(path.join(scripts, f), 'utf8').split('\n').find((l) => l.startsWith('import '));
    if (first !== "import '../server/test/isolate.js';") missing.push(`scripts/${f}`);
  }
  assert.deepEqual(missing, []);
});

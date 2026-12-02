// Imported first by every test file (server and, through web/src/testSetup.js, web). It cuts a test run off from the owner's settings, so a test
// that switches to Real or confirms a Claude send can never reach a real gateway or the real API: no credential from the shell, no shared
// settings file, and an empty home folder for any code path that builds its own environment. A test that needs settings writes its own file.
// Checked by isolation.test.js.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

for (const key of ['ANTHROPIC_API_KEY', 'CODING_AGENTS_LAB_AIGATEWAY_URL', 'CODING_AGENTS_LAB_AIGATEWAY_BEARER', 'CENTRAL_AGENT_A2A_URL', 'CENTRAL_AGENT_A2A_BEARER', 'CODING_AGENTS_LAB_MODE']) delete process.env[key];
process.env.STANDALONE_ENV = '/nonexistent/none.env';
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cag-test-home-'));
process.env.HOME = home;
process.on('exit', () => { try { fs.rmSync(home, { recursive: true, force: true }); } catch { /* the temp folder is the OS's to clean */ } });

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { _electron: electron } = await import(process.env.PLAYWRIGHT_MODULE || '../../web/node_modules/playwright/index.mjs');
const require = createRequire(import.meta.url);
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-native-'));
let application;
try {
  application = await electron.launch({ executablePath: require('electron'), args: [new URL('./native-entry.mjs', import.meta.url).pathname], env: { ...process.env, LITRALIB_TEST_USER_DATA: profile }, timeout: 20000 });
  const library = await application.firstWindow(); await library.locator('#app').waitFor({ state: 'visible' });
  assert.equal(await application.evaluate(({ app }) => app.getPath('userData')), profile);
  const researchWindow = application.waitForEvent('window'); await library.locator('#research-questions-button').click();
  const research = await researchWindow; await research.waitForURL('**/research.html');
  const readerWindow = application.waitForEvent('window'); await library.getByRole('link', { name: 'Local PDF reader' }).click();
  const reader = await readerWindow; await reader.locator('#choose').waitFor();
  await reader.locator('.brand').filter({ hasText: '← Library' }).waitFor();
  const preferences = await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(window => window.webContents.getLastWebPreferences()));
  assert.equal(preferences.length, 3);
  for (const options of preferences) { assert.equal(options.nodeIntegration, false); assert.equal(options.contextIsolation, true); assert.equal(options.sandbox, true); }
  await reader.close(); await research.close(); await library.close();
  await application.close(); application = null;
  assert.ok(await fs.stat(path.join(profile, 'library', 'library.json')));
  console.log('PASS: native Electron auto-login, Research and account-reader windows, sandbox preferences, temporary profile and shutdown.');
} finally { await application?.close(); await fs.rm(profile, { recursive: true, force: true }); }

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-tokens-browser-'));
const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'agent-browser-password' });
let browser;
try {
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } }),
      errors = [];
    try {
      const page = await context.newPage();
      page.on('pageerror', (e) => errors.push(e.message));
      page.setDefaultTimeout(15000);
      await page.goto(origin + "/?signin=1");
      await page.locator('#username').fill('admin');
      await page.locator('#password').fill('agent-browser-password');
      await page.locator('#login-form button[type=submit]').click();
      await page.locator('#app').waitFor({ state: 'visible' });
      if (width < 760) await page.locator('#mobile-library-toggle').click();
      await page.locator('#settings-button').click();
      await page.locator('#settings-dialog[open]').waitFor();
      const openAgents = () => page.locator('[data-settings-category="agents"]').click();
      await openAgents();
      const host = page.locator('#agent-tokens-settings');
      await page.locator('[data-settings-panel="agents"]').getByText('never change anything', { exact: false }).waitFor();
      await host.locator('.agent-token-form').waitFor();
      await host.getByLabel('Name', { exact: true }).fill(`Claude Code ${width}`);
      assert.equal(await host.getByRole('checkbox', { name: 'Read library (search, papers, evidence)' }).isChecked(), true);
      assert.equal(await host.getByRole('checkbox', { name: 'Read my research maps' }).isChecked(), false);
      await host.getByRole('button', { name: 'Create token', exact: true }).click();
      const secret = host.getByRole('textbox', { name: 'New agent token', exact: true });
      await secret.waitFor();
      const token = await secret.inputValue();
      assert.match(token, /^llat_[A-Za-z0-9_-]{43}$/);
      assert.match(await host.textContent(), /It will not be shown again/);
      const snippet = await host.locator('.agent-token-config').textContent();
      assert.match(snippet, new RegExp(`LITRALIB_URL.*${origin.replace(/[.:/]/g, '\\$&')}`));
      assert.equal(snippet.includes(token), false, 'the copyable command never embeds the secret');
      assert.match(snippet, /LITRALIB_TOKEN="\$LITRALIB_TOKEN"/);
      if (process.env.AGENT_TOKENS_SCREENSHOTS) {
        await fs.mkdir(process.env.AGENT_TOKENS_SCREENSHOTS, { recursive: true });
        await page.screenshot({ path: path.join(process.env.AGENT_TOKENS_SCREENSHOTS, `agent-tokens-${width}.png`) });
      }
      const whoami = () => context.request.get(origin + '/api/agent/v1/whoami', { headers: { Authorization: `Bearer ${token}` } });
      assert.equal((await whoami()).status(), 200);

      // Reopening the category shows the token in the list but never the secret again.
      await page.locator('[data-settings-category="appearance"]').click();
      await openAgents();
      await host.getByText(`Claude Code ${width}`).first().waitFor();
      assert.equal(await host.getByRole('textbox', { name: 'New agent token', exact: true }).count(), 0);
      assert.equal((await host.textContent()).includes(token), false);
      await host.locator('.agent-token-activity').getByText('whoami').first().waitFor();

      // Closing and reopening Settings on the same category shows the panel again.
      await page.locator('#close-settings').click();
      if (width < 760 && !(await page.locator('#settings-button').isVisible())) await page.locator('#mobile-library-toggle').click();
      await page.locator('#settings-button').click();
      await host.getByText(`Claude Code ${width}`).first().waitFor();
      page.once('dialog', (dialog) => dialog.accept());
      await host.locator('.agent-token-item').filter({ hasText: `Claude Code ${width}` }).getByRole('button', { name: 'Revoke', exact: true }).click();
      await host.locator('.agent-token-item').filter({ hasText: `Claude Code ${width}` }).waitFor({ state: 'detached' });
      assert.equal((await whoami()).status(), 401);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(overflow <= 1, `no horizontal overflow at ${width}px`);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
  console.log('agent token browser checks passed');
} finally {
  await browser?.close();
  await new Promise((r) => app.server.close(r));
}

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createPaperlibServer } from '../src/server.mjs';
import { showMap } from './research-board.mjs';
import { designFixture } from './fixtures/research-analysis.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'research-design-browser-'));
let calls = 0,
  lastPrompt = '';
const app = await createPaperlibServer({
  dataDir: dir,
  pdfDir: dir + '/pdfs',
  password: 'design-browser-password',
  piOptions: {
    runner: async ({ prompt }) => {
      calls++;
      lastPrompt = prompt;
      const snapshot = JSON.parse(prompt.split('MAP JSON:\n')[1]);
      const anchor = JSON.parse(prompt.split('ANCHOR NODE ID JSON:\n')[1].split('\n')[0]);
      return { answer: JSON.stringify(designFixture(snapshot, anchor)) };
    },
  },
});
let browser;
try {
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}),
  });
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } }),
      errors = [];
    try {
      await context.request.post(origin + '/api/session', { data: { username: 'admin', password: 'design-browser-password' } });
      const question = crypto.randomUUID();
      const record = (
        await (
          await context.request.post(origin + '/api/research/workspaces', {
            headers: { Origin: origin },
            data: {
              question: 'Tree cooling design',
              subquestions: [],
              paperIds: [],
              findings: [],
              answer: '',
              nextSteps: '',
              canvas: {
                version: 1,
                includeLegacy: false,
                nodes: [{ id: question, type: 'question', label: 'Why does tree cooling decline during drought?', details: '', interpretation: '', origin: 'user' }],
                edges: [],
              },
            },
          })
        ).json()
      ).data;
      const page = await context.newPage();
      page.on('pageerror', (e) => errors.push(e.message));
      page.setDefaultTimeout(15000);
      await page.goto(origin + '/research.html?id=' + record.id);
      await showMap(page);
      await page.locator('.research-visual-graph[data-graph-ready=true]').waitFor();
      const tools = page.locator('.research-graph-tools');
      if ((await tools.getAttribute('open')) === null) await tools.locator('summary').click();
      await page.getByRole('combobox', { name: 'Focus a graph node', exact: true }).selectOption(question);
      if (await page.locator('#map-view-details').isVisible()) await page.locator('#map-view-details').click();
      const before = calls;
      await page.locator('#map-editor').getByRole('button', { name: 'Design with Pi', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Pi research design guide' });
      const run = dialog.getByRole('button', { name: 'Design with Pi · 1 request', exact: true });
      await run.waitFor();
      assert.equal(calls, before, 'Opening the design guide never runs Pi');
      assert.equal(await dialog.getByRole('button', { name: 'Design guide', exact: true }).getAttribute('aria-pressed'), 'true');
      assert.equal(await dialog.getByRole('combobox', { name: 'Design from' }).inputValue(), question);
      await dialog.getByRole('textbox', { name: 'Design brief (optional)', exact: true }).fill('One summer, a thermal camera, six street trees.');
      if (process.env.RESEARCH_DESIGN_SCREENSHOTS) {
        await fs.mkdir(process.env.RESEARCH_DESIGN_SCREENSHOTS, { recursive: true });
        await page.screenshot({ path: path.join(process.env.RESEARCH_DESIGN_SCREENSHOTS, `brief-${width}.png`) });
      }
      await run.click();
      await dialog.getByRole('heading', { name: 'Design overview', exact: true }).waitFor();
      assert.equal(calls, before + 1);
      assert.match(lastPrompt, /thermal camera/);
      const steps = dialog.locator('.map-analysis-recommendation');
      assert.equal(await steps.count(), 3);
      const accept = (i) => steps.nth(i).getByRole('button', { name: 'Accept into draft', exact: true });
      assert.equal(await accept(1).isDisabled(), true, 'A dependent step waits for the step it builds on');
      assert.match(await steps.nth(1).textContent(), /Builds on “Water availability limits tree cooling”/);
      await accept(0).click();
      await steps.nth(0).getByText('Accepted into draft', { exact: false }).waitFor();
      assert.equal(await accept(1).isDisabled(), false);
      await accept(1).click();
      await steps.nth(1).getByText('Accepted into draft', { exact: false }).waitFor();
      await accept(2).click();
      await steps.nth(2).getByText('Accepted into draft', { exact: false }).waitFor();
      assert.equal(await steps.nth(2).getByText('(Clear node details)').count(), 0, 'new nodes never show revision wording');
      await steps.nth(2).getByRole('button', { name: 'Open in map', exact: true }).click();
      await page.locator('#map-editor').getByRole('button', { name: 'Find related evidence', exact: true }).waitFor();
      assert.match(await page.locator('#map-editor').textContent(), /Pi suggestion accepted by you/);
      await page.locator('#map-editor').getByRole('button', { name: 'Design with Pi', exact: true }).click();
      await dialog.getByRole('heading', { name: 'Design overview', exact: true }).waitFor();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(overflow <= 1, `no horizontal overflow at ${width}px`);
      if (process.env.RESEARCH_DESIGN_SCREENSHOTS) {
        await fs.mkdir(process.env.RESEARCH_DESIGN_SCREENSHOTS, { recursive: true });
        await page.screenshot({ path: path.join(process.env.RESEARCH_DESIGN_SCREENSHOTS, `design-${width}.png`) });
      }
      // Switching to Structure review hides the design report instead of mixing reports.
      await dialog.getByRole('button', { name: 'Structure review', exact: true }).click();
      await page.getByRole('dialog', { name: 'Pi structure and argument review' }).getByRole('button', { name: 'Analyze with Pi · 1 request', exact: true }).waitFor();
      assert.equal(await page.locator('.map-analysis-recommendation').count(), 0);
      await page.getByRole('dialog', { name: 'Pi structure and argument review' }).getByRole('button', { name: 'Close', exact: true }).click();
      const unsaved = (await (await context.request.get(origin + '/api/research/workspaces/' + record.id)).json()).data;
      assert.equal(unsaved.canvas.nodes.length, 1, 'Accepting changes only the local draft');
      await page.locator('#map-save').click();
      await page.locator('#map-status').filter({ hasText: 'saved privately' }).waitFor();
      const saved = (await (await context.request.get(origin + '/api/research/workspaces/' + record.id)).json()).data;
      const claim = saved.canvas.nodes.find((n) => n.type === 'claim');
      const plan = saved.canvas.nodes.find((n) => n.type === 'experiment');
      assert.equal(plan.experimentStatus, 'planned');
      assert.ok([claim, plan].every((n) => n.origin === 'pi'));
      assert.ok(saved.canvas.edges.some((e) => e.source === question && e.target === claim.id && e.relation === 'hypothesis'));
      assert.ok(saved.canvas.edges.some((e) => e.source === claim.id && e.target === plan.id && e.relation === 'tested by'));
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
  console.log('research design browser checks passed');
} finally {
  await browser?.close();
  await new Promise((r) => app.server.close(r));
}

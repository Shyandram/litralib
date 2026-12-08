import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createPaperlibServer } from '../src/server.mjs';
import { showMap } from './research-board.mjs';
import { reviewFixture } from './fixtures/research-analysis.mjs';
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || 'playwright'
);
const dir = await fs.mkdtemp(
  path.join(os.tmpdir(), 'research-analysis-browser-'),
);
async function openReview(page) {
  // Pi review stays in the header on phones too.
  await page.locator('#map-analysis').click();
}
let calls = 0,
  wait = false,
  started;
const app = await createPaperlibServer({
  dataDir: dir,
  pdfDir: dir + '/pdfs',
  password: 'analysis-browser-password',
  piOptions: {
    runner: async ({ prompt, signal }) => {
      calls++;
      started?.();
      if (wait)
        await new Promise((resolve, reject) =>
          signal.addEventListener(
            'abort',
            () => reject(new Error('cancelled')),
            { once: true },
          ),
        );
      return {
        answer: JSON.stringify(
          reviewFixture(JSON.parse(prompt.split('MAP JSON:\n')[1])),
        ),
      };
    },
  },
});
let browser;
try {
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const paper = await app.store.create({
    title: 'Cooling pilot source',
    abstract: 'Cooling was lower at one dry site.',
  });
  browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : {}),
  });
  for (const width of [1440, 768, 390, 320]) {
    const context = await browser.newContext({
        viewport: { width, height: width === 320 ? 568 : 900 },
      }),
      errors = [];
    try {
      await context.request.post(origin + '/api/session', { headers: { Origin: origin },
        data: { username: 'admin', password: 'analysis-browser-password' },
      });
      const source = (
        await (
          await context.request.get(
            origin + '/api/research/evidence?ids=' + paper.id,
          )
        ).json()
      ).data.papers[0];
      const [claim, note, experiment, evidence] = Array.from(
        { length: 4 },
        () => crypto.randomUUID(),
      );
      const input = {
        question: 'Cooling argument review',
        subquestions: [],
        paperIds: [paper.id],
        findings: [
          {
            id: evidence,
            subquestionId: '',
            position: 'unresolved',
            note: 'Check replication.',
            evidence: {
              paperId: paper.id,
              field: 'abstract',
              index: 0,
              version: source.versions.abstract,
            },
          },
        ],
        answer: '',
        nextSteps: '',
        canvas: {
          version: 1,
          includeLegacy: false,
          nodes: [
            {
              id: claim,
              type: 'claim',
              label: 'Cooling may depend on water',
              details: 'A provisional causal claim.',
              interpretation: '',
              origin: 'user',
            },
            {
              id: note,
              type: 'note',
              label: 'Old planning note',
              details: 'Potentially redundant.',
              interpretation: '',
              origin: 'user',
            },
            {
              id: experiment,
              type: 'experiment',
              label: 'Pilot observation',
              details: 'One dry site had a lower effect.',
              interpretation: 'Not yet replicated.',
              origin: 'user',
            },
          ],
          edges: [
            {
              id: crypto.randomUUID(),
              source: experiment,
              target: claim,
              relation: 'motivates',
            },
          ],
        },
      };
      const record = (
        await (
          await context.request.post(origin + '/api/research/workspaces', { headers: { Origin: origin },
            data: input,
          })
        ).json()
      ).data;
      assert.ok(record.id);
      const page = await context.newPage();
      page.on('pageerror', (e) => errors.push(e.message));
      page.setDefaultTimeout(15000);
      await page.goto(origin + '/research.html?id=' + record.id);
      await showMap(page);
      await page
        .locator('.research-visual-graph[data-graph-ready=true]')
        .waitFor();
      const countBefore = calls;
      await openReview(page);
      const dialog = page.getByRole('dialog', {
        name: 'Pi structure and argument review',
      });
      const analyze = dialog.getByRole('button', {
        name: 'Analyze with Pi · 1 request',
        exact: true,
      });
      await analyze.waitFor();
      assert.equal(
        calls,
        countBefore,
        'Opening review never runs Pi automatically',
      );
      await dialog
        .getByRole('textbox', { name: 'Review focus (optional)', exact: true })
        .fill('Inspect assumptions and missing counterarguments.');
      await analyze.click();
      await dialog
        .getByRole('heading', { name: 'Overall review', exact: true })
        .waitFor();
      assert.equal(calls, countBefore + 1);
      let saved = (
        await (
          await context.request.get(
            origin + '/api/research/workspaces/' + record.id,
          )
        ).json()
      ).data;
      assert.deepEqual(
        saved.canvas,
        record.canvas,
        'A completed review makes no map changes',
      );
      assert.match(await dialog.textContent(), /not verified findings/);
      const cards = dialog.locator('.map-analysis-recommendation');
      await cards
        .filter({
          has: page.getByRole('heading', {
            name: 'Remove a node',
            exact: true,
          }),
        })
        .getByRole('button', { name: 'Accept removal into draft', exact: true })
        .click();
      await dialog
        .getByText('Accepted into draft · Save the map to keep this edit.', {
          exact: true,
        })
        .waitFor();
      await cards
        .filter({
          has: page.getByRole('heading', { name: 'Add a node', exact: true }),
        })
        .getByRole('button', { name: 'Accept into draft', exact: true })
        .click();
      await dialog
        .getByText('Accepted into draft · Save the map to keep this edit.', {
          exact: true,
        })
        .nth(1)
        .waitFor();
      assert.equal(
        await dialog
          .getByText('Accepted into draft · Save the map to keep this edit.', {
            exact: true,
          })
          .count(),
        2,
      );
      saved = (
        await (
          await context.request.get(
            origin + '/api/research/workspaces/' + record.id,
          )
        ).json()
      ).data;
      assert.deepEqual(
        saved.canvas,
        record.canvas,
        'Accepting changes only the local draft',
      );
      if (process.env.RESEARCH_ANALYSIS_SCREENSHOTS) {
        await fs.mkdir(process.env.RESEARCH_ANALYSIS_SCREENSHOTS, {
          recursive: true,
        });
        await page.screenshot({
          path: path.join(
            process.env.RESEARCH_ANALYSIS_SCREENSHOTS,
            `research-analysis-${width}.png`,
          ),
        });
      }
      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
      await page.locator('#map-save').click();
      await page
        .locator('#map-status')
        .filter({ hasText: 'saved privately' })
        .waitFor();
      saved = (
        await (
          await context.request.get(
            origin + '/api/research/workspaces/' + record.id,
          )
        ).json()
      ).data;
      assert.equal(
        saved.canvas.nodes.some((n) => n.id === note),
        false,
      );
      const proposed = saved.canvas.nodes.find(
        (n) => n.label === 'Does cooling change at other dry sites?',
      );
      assert.equal(proposed.origin, 'pi');
      assert.equal(saved.findings[0].evidence.quote, paper.abstract);
      assert.ok(
        saved.canvas.edges.some(
          (e) =>
            e.source === claim &&
            e.target === proposed.id &&
            e.relation === 'tested by',
        ),
      );
      await page.reload();
      await showMap(page);
      await page
        .locator('.research-visual-graph[data-graph-ready=true]')
        .waitFor();
      await openReview(page);
      await analyze.click();
      await dialog
        .getByRole('heading', { name: 'Overall review', exact: true })
        .waitFor();
      await dialog
        .getByRole('button', { name: 'Dismiss', exact: true })
        .first()
        .click();
      assert.match(
        await dialog.textContent(),
        /Dismissed · the map was not changed/,
      );
      // Inspect a referenced node, then change its premise: old suggestions must become stale.
      await dialog
        .getByRole('button', {
          name: 'Inspect: Cooling may depend on water',
          exact: true,
        })
        .first()
        .click();
      await page
        .getByRole('textbox', { name: 'Node details', exact: true })
        .fill('A newly revised premise.');
      await openReview(page);
      await dialog.getByRole('status').filter({ hasText: 'changed' }).waitFor();
      for (const action of await dialog
        .getByRole('button', { name: /Accept.*draft/ })
        .all())
        assert.equal(await action.isDisabled(), true);
      // Cancelling a new review keeps the map usable; the accepted request is still counted.
      wait = true;
      const began = new Promise((resolve) => (started = resolve));
      await analyze.click();
      await began;
      await dialog
        .getByRole('button', { name: 'Cancel analysis', exact: true })
        .click();
      await dialog
        .getByRole('status')
        .filter({ hasText: 'cancelled' })
        .waitFor();
      wait = false;
      started = undefined;
      await app.researchAnalysis.queue;
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
      );
      assert.equal(
        await dialog.evaluate((d) => d.scrollWidth > d.clientWidth),
        false,
        'Review dialog must not overflow horizontally',
      );
      if (width === 1440) {
        await dialog
          .getByRole('button', { name: 'Close', exact: true })
          .click();
        await openReview(page);
        await analyze.click();
        await dialog
          .getByRole('heading', { name: 'Overall review', exact: true })
          .waitFor();
        const external = (
          await (
            await context.request.get(
              origin + '/api/research/workspaces/' + record.id,
            )
          ).json()
        ).data;
        external.canvas.nodes.find((n) => n.id === claim).details =
          'Premise changed in another tab.';
        await context.request.patch(
          origin + '/api/research/workspaces/' + record.id,
          { headers: { Origin: origin }, data: external },
        );
        await dialog
          .getByRole('button', { name: 'Accept into draft', exact: true })
          .first()
          .click();
        await dialog
          .getByRole('status')
          .filter({ hasText: 'changed' })
          .waitFor();
        await context.request.delete(origin + '/api/session', { headers: { Origin: origin } });
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await page.locator('#map-access').waitFor({ state: 'visible' });
        assert.equal(await dialog.isVisible(), false);
        assert.equal(
          await page
            .locator('.map-analysis-dialog .map-analysis-output')
            .textContent(),
          '',
        );
      }
      assert.deepEqual(errors, []);
      console.log(
        `${width}px PASS: explicit Pi analysis, inspectable recommendations, accepted draft edits, persistence, stale review, cancellation and private cleanup`,
      );
    } finally {
      wait = false;
      started = undefined;
      await context.close();
    }
  }
  const unavailableContext = await browser.newContext();
  await unavailableContext.request.post(origin + '/api/session', {
    data: { username: 'admin', password: 'analysis-browser-password' },
  });
  app.piService.preflight = async () => {
    throw Object.assign(new Error('Sandbox unavailable'), { status: 503 });
  };
  const unavailablePage = await unavailableContext.newPage(),
    callsBeforeUnavailable = calls;
  await unavailablePage.goto(
    origin +
      '/research.html?id=' +
      app.settingsStore.data.researchWorkspaces[0].id,
  );
  await showMap(unavailablePage);
  await unavailablePage
    .locator('.research-visual-graph[data-graph-ready=true]')
    .waitFor();
  await openReview(unavailablePage);
  const unavailableDialog = unavailablePage.getByRole('dialog', {
    name: 'Pi structure and argument review',
  });
  await unavailableDialog
    .getByRole('status')
    .filter({ hasText: 'Pi is unavailable on this server' })
    .waitFor();
  assert.equal(
    await unavailableDialog
      .getByRole('button', { name: 'Analyze with Pi · 1 request', exact: true })
      .isDisabled(),
    true,
  );
  assert.equal(calls, callsBeforeUnavailable);
  await unavailableContext.close();
} finally {
  app.researchAnalysis.invalidate();
  await app.researchAnalysis.queue;
  await browser?.close();
  app.server.closeAllConnections();
  await new Promise((r) => app.server.close(r));
  await fs.rm(dir, { recursive: true, force: true });
}

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { showMap } from './research-board.mjs';
import { paperFingerprint } from '../src/pi-paper.mjs';
import { withTableView } from './fixtures/table-view.mjs';
const chromium = withTableView((await import(
  process.env.PLAYWRIGHT_MODULE || 'playwright'
)).chromium);
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'research-map-browser-'));
const app = await createPaperlibServer({
  dataDir: dir,
  pdfDir: dir + '/pdfs',
  password: 'research-map-test-password',
});
let browser;
async function mapView(page) {
  const control = page.locator('#map-view-map');
  if (await control.isVisible()) await control.click();
}
async function paletteNode(page, type) {
  await mapView(page);
  if (!(await page.locator(`[data-node-type="${type}"]`).isVisible())) await page.locator('#map-more-types').click();
  await page.locator(`[data-node-type="${type}"]`).click();
}
async function choose(page, id) {
  await mapView(page);
  const tools = page.locator('.research-graph-tools');
  if ((await tools.getAttribute('open')) === null)
    await tools.locator('summary').click();
  await page
    .getByRole('combobox', { name: 'Focus a graph node', exact: true })
    .selectOption(id);
}
async function login(
  page,
  origin,
  user = 'admin',
  password = 'research-map-test-password',
) {
  await page.goto(origin + "/?signin=1");
  await page.locator('#username').fill(user);
  await page.locator('#password').fill(password);
  await page.locator('#login-form button[type=submit]').click();
  await page.locator('#app').waitFor({ state: 'visible' });
}
try {
  const first = await app.store.create({
    title: 'Urban cooling and water transport',
    authors: 'Ada Ecologist',
    year: '2025',
    abstract:
      'Urban trees cool streets through water transport. Drought limits cooling.',
  });
  const second = await app.store.create({
    title: 'Drought changes vegetation cooling',
    authors: 'Lin Researcher',
    year: '2026',
    abstract: 'Water availability changes urban cooling under drought.',
  });
  for (const paper of [first, second])
    app.paperAssistant.data.sessions[paper.id] = {
      pi: {
        summary: {
          results: [paper.abstract],
          method: ['Measure water transport and cooling in urban trees.'],
          keywords: ['urban cooling', 'water transport'],
          fingerprint: paperFingerprint(paper),
          createdAt: '2026-10-19',
        },
      },
    };
  await app.paperAssistant.persist();
  await app.settingsStore.createAccount({
    username: 'map-other',
    role: 'user',
    password: 'map-other-password',
  });
  await app.settingsStore.createAccount({
    username: 'map-visitor',
    role: 'visitor',
    password: 'map-visitor-password',
  });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : {}),
  });
  for (const width of process.env.RESEARCH_MAP_WIDTHS
    ? process.env.RESEARCH_MAP_WIDTHS.split(',').map(Number)
    : [1440, 768, 390, 320]) {
    const context = await browser.newContext({
      viewport: { width, height: width === 320 ? 568 : 900 },
      acceptDownloads: true,
    });
    const errors = [];
    let models = 0;
    context.on('page', (page) => {
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('request', (request) => {
        if (
          request.method() === 'POST' &&
          request.url().includes('/api/research/answers')
        )
          models++;
      });
    });
    try {
      const library = await context.newPage();
      await login(library, origin);
      const opened = context.waitForEvent('page');
      // Research map is in the sidebar (on narrow screens, behind the library menu).
      if (!(await library.locator('#research-questions-button').isVisible())) await library.locator('#mobile-library-toggle').click();
      await library.locator('#research-questions-button').click();
      const page = await opened;
      page.setDefaultTimeout(15000);
      await showMap(page);
      await page
        .locator('.research-visual-graph[data-graph-ready=true]')
        .waitFor();
      assert.match(page.url(), /\/research.html/);
      assert.equal(await page.evaluate(() => window.opener === null), true);
      assert.equal(
        await library.locator('#library-list-view').isVisible(),
        true,
        'Opening a map preserves the library tab',
      );
      assert.equal(await page.locator('.research-tabs').count(), 0);
      assert.equal(
        await page
          .getByRole('textbox', { name: 'Research question', exact: true })
          .count(),
        0,
        'No fixed question template',
      );
      // Desktop uses a real palette drop; smaller screens use its tap equivalent.
      if (width === 1440) {
        await page.locator('#map-more-types').click();
        const palette = page.locator('[data-node-type="experiment"]');
        const canvas = page.locator('.research-graph-canvas');
        await palette.dragTo(canvas);
      } else if (width <= 700) {
        await page.locator('#map-view-details').click();
        await page.getByRole('button', { name: 'Record an observation', exact: true }).click();
      } else await paletteNode(page, 'experiment');
      await page
        .getByRole('textbox', { name: 'Node label', exact: true })
        .fill('Urban trees cooled less under drought');
      await page
        .getByRole('textbox', { name: 'Node details', exact: true })
        .fill('Pilot observation: compare wet and dry sites.');
      await page.getByRole('button', { name: 'Add node', exact: true }).click();
      await page
        .getByRole('textbox', { name: 'Your interpretation', exact: true })
        .fill('A possible water transport effect.');
      await page
        .getByRole('button', { name: 'Suggest next nodes', exact: true })
        .click();
      // Suggestions do not create nodes until confirmed.
      await page.locator('.map-suggestions button').first().click();
      await page
        .getByRole('textbox', { name: 'Node label', exact: true })
        .fill('How does water transport affect cooling under drought?');
      await page.getByRole('button', { name: 'Add node', exact: true }).click();
      if (width <= 700) {
        assert.equal(await page.locator('#map-view-details').getAttribute('aria-pressed'), 'true');
        assert.equal(await page.locator('.map-board').isVisible(), false);
        const primaryAction = await page.getByRole('button', { name: 'Find related evidence', exact: true }).boundingBox();
        assert.ok(primaryAction.y + primaryAction.height <= (await page.viewportSize()).height,
          'Finding evidence is visible immediately after selecting a node');
        assert.ok((await page.locator('#map-inspector').boundingBox()).height >= 200,
          'Node details have usable reading/editing space on a phone');
      }
      const graphOptions = page.getByRole('combobox', { name: 'Focus a graph node', exact: true }).locator('option');
      const nodesBeforeSearch = await graphOptions.evaluateAll(options => options.map(option => option.value));
      let amplified = false;
      await page.route('**/api/research/retrieve', async route => {
        const response = await route.fetch();
        const payload = await response.json();
        if (!amplified && payload.data.evidence.length) {
          const original = payload.data.evidence;
          payload.data.evidence = Array.from({ length: 120 }, (_, i) => ({
            ...original[i % original.length], id: 'stress-' + i,
            title: `Candidate ${i + 1}: ${original[i % original.length].title}`,
          }));
          amplified = true;
        }
        await route.fulfill({ response, json: payload });
      });
      await page
        .getByRole('button', { name: 'Find related evidence', exact: true })
        .click();
      const candidates = page.getByRole('dialog', { name: 'Search candidates', exact: true });
      await candidates.waitFor();
      assert.equal(await candidates.locator('.map-candidate-item').count(), 120);
      assert.deepEqual(await graphOptions.evaluateAll(options => options.map(option => option.value)), nodesBeforeSearch,
        'Searching must not add candidates or alter the map node list');
      await candidates.getByRole('searchbox', { name: 'Filter candidates' }).fill('no-matching-passage-xyz');
      await candidates.getByText('No matching candidates.', { exact: true }).waitFor();
      await candidates.getByRole('searchbox', { name: 'Filter candidates' }).fill('Candidate 120:');
      assert.equal(await candidates.locator('.map-candidate-item').count(), 1);
      await candidates.getByRole('searchbox', { name: 'Filter candidates' }).fill('');
      await candidates.locator('.map-candidate-item').last().scrollIntoViewIfNeeded();
      await candidates.locator('.map-candidate-item').last().click();
      await candidates.locator('.map-candidates-detail h3').filter({ hasText: 'Candidate 120:' }).waitFor();
      const sourceLink = candidates.getByRole('link', { name: 'Open source paper ↗', exact: true });
      assert.match(await sourceLink.getAttribute('href'), /#paper=[a-f0-9-]+/);
      if (width <= 700) {
        await candidates.getByRole('button', { name: 'Back to candidates', exact: true }).click();
        assert.ok(await candidates.locator('.map-candidates-list').evaluate(el => el.scrollTop) > 0,
          'Returning from preview preserves the result scroll position');
      }
      await page.keyboard.press('Escape');
      await candidates.waitFor({ state: 'hidden' });
      await page.locator('#map-candidates').click();
      await candidates.waitFor();
      await candidates.locator('.map-candidate-item').first().click();
      assert.deepEqual(await candidates.evaluate(dialog => [...dialog.querySelectorAll('*')]
        .filter(el => el.getClientRects().length && el.scrollWidth > el.clientWidth + 1)
        .map(el => el.className)), [], 'Candidate panel must not overflow horizontally');
      await page.keyboard.press('Control+Enter');
      assert.equal(await page.locator('#map-command').isVisible(), false, 'Map shortcuts do not escape the candidates modal');

      await candidates.getByRole('button', { name: 'Keep as evidence', exact: true }).waitFor();
      const keepBox = await candidates.getByRole('button', { name: 'Keep as evidence', exact: true }).boundingBox();
      assert.ok(keepBox.y + keepBox.height <= (await page.viewportSize()).height, 'Keep evidence is visible without scrolling past the passage');
      if (process.env.RESEARCH_MAP_SCREENSHOTS) {
        await fs.mkdir(process.env.RESEARCH_MAP_SCREENSHOTS, { recursive: true });
        await page.screenshot({ path: path.join(process.env.RESEARCH_MAP_SCREENSHOTS, `candidates-${width}.png`) });
      }
      assert.equal(await page.getByRole('combobox', { name: 'Focus a graph node', exact: true })
        .locator('option[value^="candidate:"]').count(), 0);
      await page
        .getByRole('button', { name: 'Keep as evidence', exact: true })
        .click();
      await candidates.waitFor({ state: 'hidden' });
      await page.locator('.research-visual-graph[data-graph-ready=true]').waitFor({ state: 'attached' });
      assert.equal(await page.locator('#map-editor h2').innerText(), 'Evidence statement');
      const evidenceStatement = await page.locator('#map-editor blockquote').innerText();
      assert.ok(await page.evaluate(statement => document.querySelector('.research-graph-canvas')._cyreg.cy.nodes('[type="evidence"]').some(n => n.data('label') === statement), evidenceStatement), 'Evidence nodes show the captured statement rather than the paper title');
      await page.locator('#map-candidates').click();
      await candidates.getByRole('button', { name: 'Already kept in this branch', exact: true }).waitFor();
      assert.equal(await candidates.getByRole('button', { name: 'Already kept in this branch', exact: true }).isDisabled(), true);
      await page.keyboard.press('Escape');
      await page
        .getByRole('combobox', { name: 'Evidence assessment', exact: true })
        .selectOption('challenges');
      await page
        .getByRole('textbox', { name: 'Your interpretation', exact: true })
        .fill('A conditional result; verify the original study.');
      await page
        .getByRole('button', { name: 'Cite in answer', exact: true })
        .click();
      assert.match(
        await page
          .getByRole('textbox', { name: 'Node details', exact: true })
          .inputValue(),
        /\[evidence [a-f0-9-]+\]/,
      );
      await page.getByRole('button', { name: 'Add node', exact: true }).click();
      // Searchable keyboard creation, equivalent to Simulink's quick insert.
      await page.keyboard.press('Control+Enter');
      await page.locator('#map-command-search').fill('next');
      await page.locator('#map-command-results button').click();
      await page
        .getByRole('textbox', { name: 'Node label', exact: true })
        .fill('Next field check');
      await page
        .getByRole('textbox', { name: 'Node details', exact: true })
        .fill('Read the original and compare dry sites.');
      await page.getByRole('button', { name: 'Add node', exact: true }).click();
      await page
        .getByRole('button', { name: 'Connect to…', exact: true })
        .click();
      await page
        .getByRole('textbox', { name: 'Connection label', exact: true })
        .fill('follow up with');
      await page
        .getByRole('button', { name: 'Add connection', exact: true })
        .click();
      for (const [type, label] of [
        ['claim', 'Water stress may limit cooling'],
        ['statement', 'Pilot included two sites'],
      ]) {
        await paletteNode(page, type);
        await page
          .getByRole('textbox', { name: 'Node label', exact: true })
          .fill(label);
        await page
          .getByRole('button', { name: 'Add node', exact: true })
          .click();
      }
      await paletteNode(page, 'paper');
      await page
        .getByRole('searchbox', { name: 'Find a library paper', exact: true })
        .fill(first.title);
      await page
        .getByRole('button', { name: 'Search library', exact: true })
        .click();
      await page
        .locator('#map-editor')
        .getByRole('button', { name: first.title, exact: true })
        .click();
      await page
        .locator('#map-editor h2')
        .filter({ hasText: first.title })
        .waitFor();
      await mapView(page);
      await page
        .locator('.research-visual-graph[data-graph-ready=true]')
        .waitFor();
      const beforeArrange = await page.evaluate(() =>
        document
          .querySelector('.research-graph-canvas')
          ._cyreg.cy.nodes()
          .map((n) => ({ id: n.id(), position: { ...n.position() } })),
      );
      await mapView(page);
      // Nothing was placed by hand yet, so Tidy up does not ask.
      let tidyAsked = 0;
      const countTidyDialog = (dialog) => { tidyAsked++; void dialog.dismiss(); };
      page.on('dialog', countTidyDialog);
      await page.locator('#map-layout').click();
      await page
        .locator('#map-status')
        .filter({ hasText: 'Layout optimized' })
        .waitFor();
      page.off('dialog', countTidyDialog);
      assert.equal(tidyAsked, 0, 'Tidy up asks only when a point was placed by hand');
      await page.locator('#map-layout-undo').click();
      await page
        .locator('#map-status')
        .filter({ hasText: 'Previous arrangement restored' })
        .waitFor();
      assert.deepEqual(
        await page.evaluate(() =>
          document
            .querySelector('.research-graph-canvas')
            ._cyreg.cy.nodes()
            .map((n) => ({ id: n.id(), position: { ...n.position() } })),
        ),
        beforeArrange,
      );
      await mapView(page);
      // Undo put every point back as it was, none placed by hand, so the next Tidy up does not ask either.
      page.on('dialog', countTidyDialog);
      await page.locator('#map-layout').click();
      await page
        .locator('#map-status')
        .filter({ hasText: 'Layout optimized' })
        .waitFor();
      page.off('dialog', countTidyDialog);
      assert.equal(tidyAsked, 0, 'after Undo layout nothing reads as placed by hand');
      const appearances = await page.evaluate(() => {
        const cy = document.querySelector('.research-graph-canvas')._cyreg.cy;
        return ['claim', 'statement', 'paper'].map((type) => {
          const n = cy
            .nodes()
            .filter((n) => n.data('type') === type)
            .first();
          return { type, shape: n.style('shape'), label: n.data('shortLabel') };
        });
      });
      assert.deepEqual(
        appearances.map((n) => n.shape),
        ['hexagon', 'rectangle', 'cut-rectangle'],
      );
      for (const n of appearances)
        assert.ok(
          n.label.startsWith(n.type.toUpperCase() + '\n'),
          'Type labels distinguish nodes without color',
        );
      await page.locator('#map-save').click();
      await page
        .locator('#map-status')
        .filter({ hasText: 'saved privately' })
        .waitFor();
      const saved = new URL(page.url()).searchParams.get('id');
      assert.ok(saved);
      const persisted = (
        await (
          await context.request.get(
            origin + '/api/research/workspaces/' + saved,
          )
        ).json()
      ).data;
      const answerId = persisted.canvas.nodes.find(
        (n) => n.type === 'answer',
      ).id;
      const nextId = persisted.canvas.nodes.find((n) => n.type === 'next').id;
      // The visible library return uses normal navigation and the native unsaved guard.
      const navigation = await context.newPage();
      await navigation.goto(page.url());
      await showMap(navigation);
      await navigation.locator('.research-visual-graph[data-graph-ready=true]').waitFor();
      const backToLibrary = navigation.getByRole('link', { name: 'Back to paper library', exact: true });
      assert.equal(await backToLibrary.isVisible(), true);
      const backBox = await backToLibrary.boundingBox();
      assert.ok(backBox.x >= 0 && backBox.x + backBox.width <= width);
      assert.ok(backBox.height >= 44, 'Library return has a touch-size target');
      await choose(navigation, nextId);
      const localDetails = navigation.getByRole('textbox', { name: 'Node details', exact: true });
      await localDetails.fill('Keep this navigation draft');
      navigation.once('dialog', dialog => dialog.dismiss());
      await backToLibrary.click();
      assert.match(navigation.url(), /research\.html/);
      assert.equal(await localDetails.inputValue(), 'Keep this navigation draft');
      navigation.once('dialog', dialog => dialog.accept());
      await backToLibrary.click();
      await navigation.locator('#app').waitFor({ state: 'visible' });
      assert.equal(new URL(navigation.url()).pathname, '/');
      assert.equal(await navigation.locator('#library-list-view').isVisible(), true);
      await navigation.close();

      assert.ok(persisted.canvas.edges.some((e) => e.relation === 'motivates'));
      assert.ok(
        persisted.canvas.edges.some((e) => e.relation === 'informed by'),
      );
      assert.equal(
        persisted.canvas.nodes.find((n) => n.type === 'experiment')
          .interpretation,
        'A possible water transport effect.',
      );
      if (width === 1440) {
        await page
          .getByRole('button', { name: 'Fit graph', exact: true })
          .click();
        const canvasBox = await page
          .locator('.research-graph-canvas')
          .boundingBox();
        await page.mouse.click(canvasBox.x + 15, canvasBox.y + 15, {
          button: 'right',
        });
        await page
          .locator('#map-command-results')
          .getByRole('button', { name: 'Note', exact: true })
          .click();
        await page
          .getByRole('textbox', { name: 'Node label', exact: true })
          .fill('Field notes');
        await page
          .getByRole('button', { name: 'Add node', exact: true })
          .click();
        await page.locator('#map-save').click();
        await page
          .locator('#map-status')
          .filter({ hasText: 'saved privately' })
          .waitFor();
        let record = (
          await (
            await context.request.get(
              origin + '/api/research/workspaces/' + saved,
            )
          ).json()
        ).data;
        const note = record.canvas.nodes.find((n) => n.label === 'Field notes');
        assert.ok(
          note.position,
          'Right-click creation preserves the canvas location',
        );
        await page
          .getByRole('button', { name: 'Fit graph', exact: true })
          .click();
        const coordinates = async (id) =>
          page.evaluate((id) => {
            const host = document.querySelector('.research-graph-canvas'),
              cy = host._cyreg.cy;
            const p = cy.getElementById(id).renderedPosition(),
              rect = host.getBoundingClientRect();
            return { x: rect.x + p.x, y: rect.y + p.y };
          }, id);
        const before = record.canvas.layout[note.id];
        const point = await coordinates(note.id);
        await page.mouse.move(point.x, point.y);
        await page.mouse.down();
        await page.mouse.move(point.x + 65, point.y + 45, { steps: 12 });
        await page.mouse.up();
        await page.locator('#map-save').click();
        await page
          .locator('#map-status')
          .filter({ hasText: 'saved privately' })
          .waitFor();
        record = (
          await (
            await context.request.get(
              origin + '/api/research/workspaces/' + saved,
            )
          ).json()
        ).data;
        assert.notDeepEqual(
          record.canvas.layout[note.id],
          before,
          'Dragging changes the saved position',
        );
        const placed = { ...record.canvas.layout[note.id] };
        await page.locator('#map-save').click();
        await page
          .locator('#map-status')
          .filter({ hasText: 'saved privately' })
          .waitFor();
        record = (
          await (
            await context.request.get(
              origin + '/api/research/workspaces/' + saved,
            )
          ).json()
        ).data;
        assert.deepEqual(
          record.canvas.layout[note.id],
          placed,
          'Saving and repainting must not rescale user positions',
        );
        await page.locator('#map-connect').click();
        await page
          .locator('.research-visual-graph[data-graph-ready=true]')
          .waitFor();
        await page
          .getByRole('button', { name: 'Fit graph', exact: true })
          .click();
        const sourcePoint = await coordinates(note.id),
          targetPoint = await coordinates(
            record.canvas.nodes.find((n) => n.type === 'experiment').id,
          );
        await page.mouse.move(sourcePoint.x, sourcePoint.y);
        await page.mouse.down();
        await page.mouse.move(targetPoint.x, targetPoint.y, { steps: 16 });
        await page.mouse.up();
        await page
          .getByRole('textbox', { name: 'Connection label', exact: true })
          .fill('documents');
        await page
          .getByRole('button', { name: 'Add connection', exact: true })
          .click();
        await page.locator('#map-connect').click();
        await page.locator('#map-save').click();
        await page
          .locator('#map-status')
          .filter({ hasText: 'saved privately' })
          .waitFor();
        record = (
          await (
            await context.request.get(
              origin + '/api/research/workspaces/' + saved,
            )
          ).json()
        ).data;
        assert.ok(
          record.canvas.edges.some(
            (e) => e.source === note.id && e.relation === 'documents',
          ),
          'Dragging between nodes creates a labeled connection',
        );
      }
      await choose(page, answerId);
      await page
        .locator('#map-editor')
        .getByRole('button', { name: /Inspect citation:/ })
        .click();
      assert.equal(
        await page
          .getByRole('combobox', { name: 'Evidence assessment', exact: true })
          .inputValue(),
        'challenges',
      );
      await mapView(page);
      // At 1440px a note was dragged above, so Tidy up asks; elsewhere every point is where Tidy up put it.
      if (width === 1440) {
        const dragged = page.waitForEvent('dialog');
        const click = page.locator('#map-layout').click();
        await (await dragged).accept();
        await click;
      } else {
        let asked = 0;
        const countDialog = (dialog) => { asked++; void dialog.dismiss(); };
        page.on('dialog', countDialog);
        await page.locator('#map-layout').click();
        await page.locator('#map-status').filter({ hasText: 'Layout optimized' }).waitFor();
        page.off('dialog', countDialog);
        assert.equal(asked, 0, 'Tidy up does not ask when nothing was placed by hand');
      }
      await page
        .locator('#map-status')
        .filter({ hasText: 'Layout optimized' })
        .waitFor();
      await page.locator('#map-save').click();
      await page
        .locator('#map-status')
        .filter({ hasText: 'saved privately' })
        .waitFor();
      if (process.env.RESEARCH_MAP_SCREENSHOTS) {
        await fs.mkdir(process.env.RESEARCH_MAP_SCREENSHOTS, {
          recursive: true,
        });
        await page.screenshot({
          path: path.join(
            process.env.RESEARCH_MAP_SCREENSHOTS,
            `research-map-${width}.png`,
          ),
        });
      }
      if (await page.locator('#map-view-details').isVisible()) await page.locator('#map-view-details').click();
      const sourceOpened = context.waitForEvent('page');
      await page
        .getByRole('link', { name: 'Open source paper ↗', exact: true })
        .click();
      const source = await sourceOpened;
      await source.waitForLoadState();
      assert.match(source.url(), /#paper=/);
      assert.equal(new URL(page.url()).searchParams.get('id'), saved);
      await source.close();
      await page.reload();
      await showMap(page);
      await page
        .locator('.research-visual-graph[data-graph-ready=true]')
        .waitFor();
      assert.equal(await page.locator('#map-candidates').isVisible(), false, 'Reload clears transient candidate results');
      assert.equal(await page.locator('.map-candidates-list').textContent(), '');
      await choose(page, answerId);
      assert.match(
        await page
          .getByRole('textbox', { name: 'Node details', exact: true })
          .inputValue(),
        /\[evidence /,
      );
      await choose(page, nextId);
      assert.equal(
        await page
          .getByRole('textbox', { name: 'Node details', exact: true })
          .inputValue(),
        'Read the original and compare dry sites.',
      );
      await page
        .getByRole('textbox', { name: 'Node details', exact: true })
        .fill('Unsaved draft');
      page.once('dialog', (dialog) => dialog.dismiss());
      await page.locator('#map-saved').selectOption('__new');
      assert.equal(
        await page
          .getByRole('textbox', { name: 'Node details', exact: true })
          .inputValue(),
        'Unsaved draft',
      );
      await page.locator('#map-save').click();
      await page
        .locator('#map-status')
        .filter({ hasText: 'saved privately' })
        .waitFor();
      await page.locator('.map-menu > summary').click();
      const exportHit = await page.locator('#map-export').evaluate(element => {
        const box = element.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return { reachable: element.contains(hit), box: box.toJSON(), menuOpen: element.closest('details')?.open, covering: hit?.className, coveringText: hit?.textContent?.slice(0, 120) };
      });
      if (!exportHit.reachable) await page.screenshot({ path: `/tmp/glass-export-hit-${width}.png` });
      assert.equal(exportHit.reachable, true, 'Export menu must stay above the canvas: ' + JSON.stringify(exportHit));
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#map-export').click(),
      ]);
      const brief = await fs.readFile(await download.path(), 'utf8');
      assert.match(brief, /conditional result/);
      assert.match(brief, /secondary evidence/);
      // Another tab editing the same map must not silently overwrite this draft.
      const remote = await context.request.get(
        origin + '/api/research/workspaces/' + saved,
      );
      const record = (await remote.json()).data;
      await context.request.patch(
        origin + '/api/research/workspaces/' + saved,
        {
          headers: { Origin: origin },
          data: { ...record, nextSteps: 'Another tab changed this.' },
        },
      );
      await choose(page, nextId);
      await page
        .getByRole('textbox', { name: 'Node details', exact: true })
        .fill('Keep my local draft');
      await page.locator('#map-save').click();
      await page
        .locator('#map-status')
        .filter({ hasText: 'changed in another window' })
        .waitFor();
      assert.equal(
        await page
          .getByRole('textbox', { name: 'Node details', exact: true })
          .inputValue(),
        'Keep my local draft',
      );
      if (width === 1440) {
        await page.route(
          '**/api/research/evidence?*',
          (route) =>
            route.fulfill({
              status: 503,
              contentType: 'application/json',
              body: JSON.stringify({
                error: { message: 'Source refresh unavailable' },
              }),
            }),
          { times: 1 },
        );
        page.once('dialog', (dialog) => dialog.accept());
        await page.locator('.map-menu > summary').click();
        await page.locator('#map-refresh').click();
        await page
          .locator('#map-status')
          .filter({ hasText: 'Source refresh unavailable' })
          .waitFor();
        assert.equal(
          await page
            .getByRole('textbox', { name: 'Node details', exact: true })
            .inputValue(),
          'Keep my local draft',
        );
        await page.locator('#map-save').click();
        await page
          .locator('#map-status')
          .filter({ hasText: 'changed in another window' })
          .waitFor();
      }
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
        'No horizontal page overflow',
      );
      assert.equal(models, 0);
      if (width === 1440) {
        // Paper-level and bulk entry points open maps with explicit source scopes.
        await library
          .locator('.paper-title')
          .filter({ hasText: first.title })
          .click();
        const singleOpened = context.waitForEvent('page');
        await library.locator('#detail-panel .detail-use .slide-menu-trigger').click();
        await library
          .getByRole('menuitem', { name: 'Use in research', exact: true })
          .click();
        const single = await singleOpened;
        await single.locator('#map-stage').waitFor({ state: 'visible' });
        assert.equal(
          new URL(single.url()).searchParams.get('papers'),
          first.id,
        );
        await single.close();
        for (const paper of [first, second])
          await library
            .getByRole('checkbox', {
              name: 'Select ' + paper.title,
              exact: true,
            })
            .check();
        const bulkOpened = context.waitForEvent('page');
        await library.locator('.bulk-more-menu .slide-menu-trigger').click();
        await library.getByRole('menuitem', { name: 'Use in research', exact: true }).click();
        const bulk = await bulkOpened;
        await bulk.waitForLoadState();
        assert.equal(
          new Set(new URL(bulk.url()).searchParams.get('papers').split(','))
            .size,
          2,
        );
        await bulk.close();
      }
      if (width === 390) {
        await library.locator('#mobile-library-toggle').click();
        await library.locator('#logout-button').click();
      } else if (width === 768) {
        await context.request.post(origin + '/api/session', {
          data: { username: 'map-other', password: 'map-other-password' },
        });
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      } else if (width === 320) {
        await page.clock.install();
        await page.evaluate(() => {
          localStorage.setItem('paperlib-auto-logout-minutes', '15');
          window.dispatchEvent(
            new StorageEvent('storage', {
              key: 'paperlib-auto-logout-minutes',
            }),
          );
        });
        await page.clock.fastForward(15 * 60000 + 1000);
      } else {
        await context.clearCookies();
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      }
      await page.locator('#map-access').waitFor({ state: 'visible' });
      assert.equal(
        await page.locator('#map-editor').textContent(),
        '',
        'Expired session clears private node content',
      );
      assert.equal(await page.locator('.map-candidates-dialog').isVisible(), false);
      assert.equal(await page.locator('.map-candidates-list').textContent(), '', 'Session cleanup clears candidate passages');
      assert.equal(await page.locator('#map-save').isDisabled(), true);
      assert.equal(await page.title(), 'Research map · LitraLib');
      assert.deepEqual(errors, []);
      console.log(
        `${width}px PASS: new-tab map, node editing, retrieval/capture, assessments/citations, persistence/export, conflict drafts and session cleanup`,
      );
    } finally {
      await context.close();
    }
  }
  const visitor = await browser.newContext();
  const visitorPage = await visitor.newPage();
  await login(visitorPage, origin, 'map-visitor', 'map-visitor-password');
  await visitorPage.goto(origin + '/research.html');
  await visitorPage.locator('#map-access').waitFor({ state: 'visible' });
  assert.equal(await visitorPage.locator('#map-stage').isVisible(), false);
  assert.equal(await visitorPage.locator('#map-save').isDisabled(), true);
  await visitor.close();
} finally {
  await browser?.close();
  app.server.closeAllConnections();
  await new Promise((resolve) => app.server.close(resolve));
  await fs.rm(dir, { recursive: true, force: true });
}

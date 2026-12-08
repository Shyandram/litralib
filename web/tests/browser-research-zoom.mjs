import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { showMap } from './research-board.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'research-zoom-'));
const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + '/pdfs', password: 'research-zoom-test-password' });
let browser;
try {
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  for (const [width, height] of [[1440, 900], [768, 900], [390, 844], [320, 568]]) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: width === 390 ? 3 : 1 });
    try {
      const login = await context.request.post(origin + '/api/session', { data: { username: 'admin', password: 'research-zoom-test-password' } });
      assert.equal(login.status(), 200);
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      // A map with content: an empty map's welcome card covers the board tools on a 320x568 phone on purpose (f1e6344c).
      const created = await context.request.post(origin + '/api/research/workspaces', { headers: { Origin: origin }, data: {
        question: `Zoom ${width}`, paperIds: [], subquestions: [], answer: '', nextSteps: '', findings: [],
        canvas: { version: 1, includeLegacy: false, nodes: [{ id: crypto.randomUUID(), type: 'question', label: 'Does shade cool streets?', details: '', position: { x: 0, y: 0 } }], edges: [] },
      } });
      assert.equal(created.status(), 201);
      await page.goto(origin + '/research.html?id=' + (await created.json()).data.id);
      await showMap(page);
      await page.locator('.research-visual-graph[data-graph-ready=true]').waitFor();
      if (await page.locator('#map-view-map').isVisible()) await page.locator('#map-view-map').click();
      if (width === 390) await page.evaluate(() => document.documentElement.dataset.theme = 'dark');
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      // Add a large deterministic graph in memory only; never write papers or call Pi.
      await page.evaluate(() => {
        const cy = document.querySelector('.research-graph-canvas')._cyreg.cy;
        cy.add(Array.from({ length: 10 }, (_, i) => ({ data: { id: 'zoom-test-' + i, type: 'evidence', shortLabel: 'EVIDENCE\nA specific source-backed statement' }, position: { x: i * 270, y: i % 2 * 115 } })));
        cy.zoom(1);
        cy.center();
      });
      const zoomIn = page.getByRole('button', { name: 'Zoom research graph in', exact: true });
      const zoomOut = page.getByRole('button', { name: 'Zoom research graph out', exact: true });
      const reset = page.getByRole('button', { name: 'Reset research graph zoom to 100%', exact: true });
      assert.equal(await page.locator('.research-graph-tools').getAttribute('open'), null);
      assert.equal(await zoomIn.isVisible(), true, 'zoom must not be hidden inside Controls');
      const snapshot = () => page.evaluate(() => {
        const cy = document.querySelector('.research-graph-canvas')._cyreg.cy;
        return { zoom: cy.zoom(), center: { x: (cy.width() / 2 - cy.pan().x) / cy.zoom(), y: (cy.height() / 2 - cy.pan().y) / cy.zoom() }, positions: cy.nodes().map(n => ({ id: n.id(), position: n.position() })) };
      });
      const before = await snapshot();
      await zoomIn.click();
      const after = await snapshot();
      assert.equal(after.zoom, 1.25);
      assert.equal(await reset.innerText(), '125%');
      for (const axis of ['x', 'y']) assert.ok(Math.abs(before.center[axis] - after.center[axis]) < 0.01, `zoom keeps viewport center stable: ${JSON.stringify({width, before: before.center, after: after.center})}`);
      assert.deepEqual(before.positions, after.positions, 'zoom never rearranges nodes');
      await reset.click();
      assert.equal((await snapshot()).zoom, 1);
      await page.getByRole('button', { name: 'Fit graph', exact: true }).click();
      assert.ok((await snapshot()).zoom < 0.65);
      assert.equal(await page.locator('.research-zoom-status').isVisible(), true);
      assert.equal(await reset.innerText(), Math.round((await snapshot()).zoom * 100) + '%');
      await page.locator('.research-graph-tools > summary').click();
      const panel = await page.locator('.research-graph-tool-body').boundingBox();
      const canvas = await page.locator('.research-graph-canvas').boundingBox();
      assert.ok(panel.x >= canvas.x - 2 && panel.x + panel.width <= canvas.x + canvas.width + 2, `${width}px menu stays inside the graph panel`);
      assert.ok(panel.y + panel.height <= height, `${width}px menu stays on screen`);
      assert.equal(await page.getByRole('combobox', { name: 'Focus a graph node', exact: true }).isVisible(), true);
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.research-graph-tools').getAttribute('open'), null);
      await reset.click();
      for (let i = 0; i < 20 && !await zoomIn.isDisabled(); i++) await zoomIn.click();
      assert.equal(await zoomIn.isDisabled(), true);
      assert.equal(await reset.innerText(), '250%');
      for (let i = 0; i < 30 && !await zoomOut.isDisabled(); i++) await zoomOut.click();
      assert.equal(await zoomOut.isDisabled(), true);
      assert.equal(await reset.innerText(), '15%');
      await reset.click();
      await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
      await page.mouse.wheel(0, -100);
      await page.waitForFunction(() => document.querySelector('.research-graph-canvas')._cyreg.cy.zoom() > 1);
      assert.equal(await reset.innerText(), Math.round((await snapshot()).zoom * 100) + '%', 'wheel zoom updates the percentage');
      if (width === 390) assert.ok(await page.locator('.research-graph-canvas').evaluate(el => Math.max(...[...el.querySelectorAll('canvas')].map(n => n.width)) >= el.clientWidth * 2.9), 'high-DPI rendering uses native 3x resolution');
      const overflow = await page.locator('.research-graph-controls').evaluate(el => el.scrollWidth > el.clientWidth + 2);
      assert.equal(overflow, false);
      assert.deepEqual(errors, []);
      if (process.env.RESEARCH_ZOOM_SCREENSHOTS) {
        await fs.mkdir(process.env.RESEARCH_ZOOM_SCREENSHOTS, { recursive: true });
        await page.locator('.research-graph-tools > summary').click();
        await page.screenshot({ path: path.join(process.env.RESEARCH_ZOOM_SCREENSHOTS, `zoom-${width}.png`) });
      }
      console.log(`${width}px PASS: visible zoom, centered scaling, percent/reset/limits, wheel zoom, bounded Controls menu and Escape`);
    } finally { await context.close(); }
  }
  assert.equal(app.piService.usage.records().length, 0, 'No model requests or quota reservations');
} finally {
  await browser?.close();
  app.server.closeAllConnections();
  await new Promise(resolve => app.server.close(resolve));
  await fs.rm(dir, { recursive: true, force: true });
}

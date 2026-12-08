// The Storyline view of a research map: the same map read as a paper outline, and the place it is made. It is worked
// out from the draft, never saved by switching, never asks a model, and shows all text as text.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { showMap } from './research-board.mjs';
import { researchStoryline } from '../public/research-storyline.js';
import { MESSAGES } from '../public/research-storyline-edit.js';
import { storylineTargets } from '../src/writer-library.mjs';
import { writerScaffold } from '../src/writer-scaffold.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'research-storyline-'));
const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + '/pdfs', password: 'research-storyline-password' });
let browser;
try {
  const paper = await app.store.create({ title: 'Drought and cooling', abstract: 'Drought reduces the observed cooling effect.' });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const context = await browser.newContext({ viewport: { width, height }, acceptDownloads: true });
    try {
      const phone = width <= 700;
      assert.equal((await context.request.post(origin + '/api/session', { headers: { Origin: origin }, data: { username: 'admin', password: 'research-storyline-password' } })).status(), 200);
      const source = (await (await context.request.get(origin + '/api/research/evidence?ids=' + paper.id)).json()).data.papers[0];
      const challenge = crypto.randomUUID(), passage = crypto.randomUUID();
      const gone = await app.store.create({ title: 'Removed later', abstract: 'This paper leaves the library.' });
      const created = await context.request.post(origin + '/api/research/workspaces', { headers: { Origin: origin }, data: {
        question: 'Storyline test', paperIds: [paper.id, gone.id], subquestions: [], answer: '', nextSteps: '',
        findings: [{ id: passage, subquestionId: '', position: 'supports', note: '', evidence: { paperId: paper.id, field: 'abstract', index: 0, version: source.versions.abstract } }],
        canvas: { version: 1, includeLegacy: false, nodes: [{ id: challenge, type: 'challenge', label: 'Cooling is hard to measure', details: 'Sensors are sparse.', position: { x: 0, y: 200 } }], edges: [{ id: crypto.randomUUID(), source: passage, target: challenge, relation: 'shows' }] },
      } });
      assert.equal(created.status(), 201);
      const workspace = (await created.json()).data;
      await app.store.remove(gone.id);
      const page = await context.newPage(), errors = [], requests = [];
      page.setDefaultTimeout(10000);
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => requests.push(request.method() + ' ' + new URL(request.url()).pathname));
      await page.goto(origin + '/research.html?id=' + workspace.id);
      await page.locator('.research-visual-graph[data-graph-ready=true]').waitFor({ state: 'attached' });
      const board = async () => { if (phone && await page.locator('#map-view-map').getAttribute('aria-pressed') !== 'true') await page.locator('#map-view-map').click(); };
      // A map opens on its Storyline; this part works the canvas.
      await page.locator('#map-storyline').waitFor();
      await showMap(page);

      // The two new types sit with the other extra types.
      assert.equal(await page.locator('[data-node-type=motivation]').isVisible(), false);
      await page.locator('#map-more-types').click();
      assert.equal(await page.locator('[data-node-type=motivation]').isVisible(), true);
      assert.equal(await page.locator('[data-node-type=challenge]').isVisible(), true);
      const add = async (type, label) => {
        await board();
        await page.locator(`[data-node-type=${type}]`).click();
        await page.getByRole('textbox', { name: 'Node label', exact: true }).fill(label);
        await page.getByRole('button', { name: 'Add node', exact: true }).click();
        await page.locator('.research-visual-graph[data-graph-ready=true]').waitFor({ state: 'attached' });
      };
      await add('motivation', 'Cities are heating up');
      await add('claim', '<img src=x onerror=1>');
      await page.keyboard.press('Control+s');
      await page.locator('#map-save-state').filter({ hasText: 'Saved privately' }).waitFor();

      // Storyline replaces the canvas; the palette and layout tools go; nothing is marked changed.
      await board();
      const story = page.locator('#map-storyline');
      assert.equal(await story.isVisible(), false);
      await page.locator('#map-mode-storyline').click();
      await story.waitFor();
      assert.equal(await page.locator('#map-mode-storyline').getAttribute('aria-pressed'), 'true');
      assert.equal(await page.locator('#map-mode-map').getAttribute('aria-pressed'), 'false');
      assert.equal(await page.locator('#map-visual').isVisible(), false);
      assert.equal(await page.locator('.map-palette').isVisible(), false);
      assert.equal(await page.locator('.map-layout-tools').isVisible(), false);
      assert.equal(await page.locator('#map-save-state').innerText(), 'Saved privately');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Storyline fits the viewport');

      assert.deepEqual(await story.locator('h2').allInnerTexts(), ['Introduction', 'Related work', 'Approach', 'Experiments', 'Conclusion']);
      const intro = story.locator('section[data-section=introduction]');
      assert.deepEqual(await intro.locator('.storyline-item .storyline-label').allInnerTexts(), ['Cities are heating up', 'Cooling is hard to measure', '<img src=x onerror=1>']);
      assert.equal(await story.locator('img').count(), 0, 'a label is text, never markup');
      assert.match(await intro.locator('.storyline-item').nth(1).innerText(), /Challenge[\s\S]*Sensors are sparse\./i);
      const ask = intro.locator('.storyline-group[data-group=question]');
      assert.equal(await ask.locator('h3').innerText(), 'What are you asking?');
      assert.match(await ask.getByRole('textbox', { name: 'What are you asking?', exact: true }).getAttribute('placeholder'), /^for example: /);
      const related = story.locator('section[data-section=related] .storyline-group');
      assert.equal(await related.count(), 1);
      assert.equal(await related.locator('h3').innerText(), 'Informs the challenge: Cooling is hard to measure');
      assert.match(await related.locator('.storyline-item').innerText(), /Drought and cooling[\s\S]*Drought reduces the observed cooling effect\./);
      assert.equal(await story.locator('.storyline-item').filter({ hasText: 'Library paper' }).count(), 0, 'a paper the library no longer has is not a point to choose, as on the map');
      const experiments = story.locator('section[data-section=experiments]');
      assert.equal(await experiments.getByRole('textbox', { name: 'How will you test it?', exact: true }).isVisible(), true);
      if (process.env.RESEARCH_UX_SCREENSHOTS) {
        await fs.mkdir(process.env.RESEARCH_UX_SCREENSHOTS, { recursive: true });
        await page.screenshot({ path: path.join(process.env.RESEARCH_UX_SCREENSHOTS, `storyline-${width}.png`) });
      }

      // Details on a point opens the existing editor; typing there updates the outline at once, unsaved.
      await intro.locator('.storyline-item').nth(2).locator('.storyline-type').click();
      await intro.getByRole('button', { name: 'Details', exact: true }).click();
      const label = page.getByRole('textbox', { name: 'Node label', exact: true });
      await label.waitFor();
      if (phone) assert.equal(await page.evaluate(() => document.activeElement?.id), 'map-node-type', 'on a phone, focus follows to the node details');
      assert.equal(await label.inputValue(), '<img src=x onerror=1>');
      await label.fill('Trees cool cities less in drought');
      assert.equal(await page.locator('#map-save-state').innerText(), 'Unsaved changes');
      if (phone) await page.locator('#map-view-map').click();
      await story.waitFor();
      assert.equal(await intro.locator('.storyline-item .storyline-label').nth(2).innerText(), 'Trees cool cities less in drought');
      assert.equal(await intro.locator('.storyline-item[aria-current=true] .storyline-label').innerText(), 'Trees cool cities less in drought');
      const saved = (await (await context.request.get(origin + '/api/research/workspaces/' + workspace.id)).json()).data;
      assert.equal(saved.canvas.nodes.find(item => item.type === 'claim').label, '<img src=x onerror=1>', 'the edit is still only in the draft');

      // An empty prompt takes a typed line; no type chooser opens.
      await experiments.getByRole('textbox', { name: 'How will you test it?', exact: true }).fill('Compare wet and dry summers');
      await experiments.getByRole('textbox', { name: 'How will you test it?', exact: true }).press('Enter');
      assert.equal(await page.getByRole('combobox', { name: 'Node type', exact: true }).count(), 0);
      assert.deepEqual(await experiments.locator('.storyline-item .storyline-label').allInnerTexts(), ['Compare wet and dry summers']);

      // Show on map goes back to the canvas with that node selected.
      await intro.locator('.storyline-item').nth(0).locator('.storyline-type').click();
      await story.getByRole('button', { name: 'Show on map', exact: true }).click();
      await page.locator('#map-visual').waitFor();
      assert.equal(await story.isVisible(), false);
      assert.equal(await page.locator('#map-mode-map').getAttribute('aria-pressed'), 'true');
      assert.equal(await page.locator('.map-palette').isVisible(), true);
      await page.locator('.research-visual-graph[data-graph-ready=true]').waitFor({ state: 'attached' });
      await page.waitForFunction(() => document.querySelector('.research-graph-canvas')._cyreg.cy.$('node.chosen').map(item => item.data('label')).join() === 'Cities are heating up');
      const canvas = await page.locator('.research-graph-canvas').boundingBox();
      assert.ok(canvas.width > 200 && canvas.height > 150, 'the canvas is back at full size');

      // Export follows the storyline.
      await page.keyboard.press('Control+s');
      await page.locator('#map-save-state').filter({ hasText: 'Saved privately' }).waitFor();
      await board();
      await page.locator('#map-mode-storyline').click();
      assert.equal(await page.locator('#map-save-state').innerText(), 'Saved privately');
      await page.locator('.map-menu > summary').click();
      const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#map-export').click()]);
      const text = await fs.readFile(await download.path(), 'utf8');
      const order = ['## Introduction', '### Motivation: Cities are heating up', '### Challenge: Cooling is hard to measure', '### Claim: Trees cool cities less in drought', '## Related work', '### Informs the challenge: Cooling is hard to measure', '## Approach', '## Experiments', '### Experiment: Compare wet and dry summers', '## Conclusion'].map(part => text.indexOf(part));
      assert.ok(order.every(at => at >= 0), JSON.stringify(order));
      assert.deepEqual(order, [...order].sort((a, b) => a - b));

      // A new map opens on the Storyline too; no model was asked for anything.
      await page.locator('#map-saved').selectOption('__new');
      await story.waitFor();
      assert.equal(await page.locator('#map-mode-storyline').getAttribute('aria-pressed'), 'true');
      assert.equal(await page.locator('.map-palette').isVisible(), false);
      assert.deepEqual(requests.filter(entry => /\/(pi|agent|analysis|runs|ask|chat|insights)\b/.test(entry) && !entry.startsWith('GET ')), [], 'the view sends nothing to a model');
      assert.deepEqual(errors, []);

      // When the session ends, the outline's text leaves the page with the rest of the map.
      await page.goto(origin + '/research.html?id=' + workspace.id);
      await page.locator('.research-visual-graph[data-graph-ready=true]').waitFor({ state: 'attached' });
      await board();
      await page.locator('#map-mode-storyline').click();
      await story.locator('.storyline-item').first().waitFor();
      await context.request.delete(origin + '/api/session', { headers: { Origin: origin } });
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await page.locator('#map-access').waitFor({ state: 'visible' });
      assert.equal(await story.locator('*').count(), 0, 'no outline text stays after the session ends');
      assert.equal(await page.locator('#map-mode-map').getAttribute('aria-pressed'), 'true');
    } finally { await context.close(); }
  }

  // Every map opens on its Storyline: a new one, a saved one, and a Writer link to one point, which is chosen in the
  // list and scrolled into view. Opening changes nothing.
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const context = await browser.newContext({ viewport: { width, height } });
    try {
      const phone = width <= 700;
      assert.equal((await context.request.post(origin + '/api/session', { headers: { Origin: origin }, data: { username: 'admin', password: 'research-storyline-password' } })).status(), 200);
      const claims = Array.from({ length: 24 }, (_, n) => ({ id: crypto.randomUUID(), type: 'claim', label: 'Claim number ' + (n + 1), details: '', position: { x: 300, y: 200 + n * 120 } }));
      const note = { id: crypto.randomUUID(), type: 'note', label: 'A working note', details: '', position: { x: 1500, y: 0 } };
      const created = await context.request.post(origin + '/api/research/workspaces', { headers: { Origin: origin }, data: {
        question: 'Opens on the storyline', paperIds: [], subquestions: [], answer: '', nextSteps: '', findings: [],
        canvas: { version: 1, includeLegacy: false, nodes: [{ id: crypto.randomUUID(), type: 'question', label: 'Opens on the storyline', details: '', position: { x: 300, y: 0 } }, ...claims, note], edges: [] },
      } });
      assert.equal(created.status(), 201);
      const workspace = (await created.json()).data;
      const page = await context.newPage(), errors = [], writes = [];
      page.setDefaultTimeout(10000);
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => { if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(request.method()) && new URL(request.url()).pathname.startsWith('/api/research/workspaces')) writes.push(request.method() + ' ' + request.url()); });
      const story = page.locator('#map-storyline');
      const opensOnStoryline = async (state) => {
        await story.waitFor();
        assert.equal(await page.locator('#map-mode-storyline').getAttribute('aria-pressed'), 'true');
        assert.equal(await page.locator('#map-mode-map').getAttribute('aria-pressed'), 'false');
        assert.equal(await page.locator('.map-palette').isVisible(), false);
        if (phone) assert.equal(await page.locator('#map-view-map').getAttribute('aria-pressed'), 'true', 'a phone shows the list, not the details');
        await page.locator('#map-save-state').filter({ hasText: state }).waitFor();
      };
      await page.goto(origin + '/research.html');
      await opensOnStoryline('New map');
      assert.equal(await story.locator('.storyline-prompt').count(), 8);
      await page.goto(origin + '/research.html?id=' + workspace.id);
      await opensOnStoryline('Saved privately');
      assert.equal(await story.locator('.storyline-row').filter({ hasText: 'Claim number 24' }).count(), 1);

      // A Writer link to a point far down the list: that row is chosen and on screen.
      for (const target of [claims[23], note]) {
        await page.goto(origin + '/research.html?id=' + workspace.id + '&node=' + target.id);
        await opensOnStoryline('Saved privately');
        const row = story.locator(`.storyline-row[data-id="${target.id}"] > .storyline-item`);
        await row.waitFor();
        assert.equal(await row.getAttribute('aria-current'), 'true');
        await page.waitForFunction(id => {
          const item = document.querySelector(`#map-storyline .storyline-row[data-id="${id}"] > .storyline-item`).getBoundingClientRect();
          const list = document.querySelector('#map-storyline').getBoundingClientRect();
          return item.top >= list.top && item.bottom <= list.bottom && item.bottom <= innerHeight;
        }, target.id);
        assert.ok(await story.evaluate(node => node.scrollTop > 0), 'the list scrolled to the linked point');
      }
      // Map shows the same point chosen on the canvas.
      await showMap(page);
      await page.waitForFunction(label => document.querySelector('.research-graph-canvas')._cyreg.cy.$('node.chosen').map(item => item.data('label')).join() === label, note.label);
      assert.deepEqual(writes, [], 'opening a map saves nothing');
      assert.equal(await page.locator('#map-save-state').innerText(), 'Saved privately');
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }

  // Building a new map from the list: each typed line becomes a connected point. Edits, moves and deletes stay in the
  // draft until Save; nothing opens the type chooser, and nothing is asked of a model.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      assert.equal((await context.request.post(origin + '/api/session', { headers: { Origin: origin }, data: { username: 'admin', password: 'research-storyline-password' } })).status(), 200);
      const page = await context.newPage(), errors = [], requests = [];
      let dialogs = 0;
      page.setDefaultTimeout(10000);
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => requests.push(request.method() + ' ' + new URL(request.url()).pathname));
      page.on('dialog', dialog => { dialogs++; void dialog.dismiss(); });
      await page.goto(origin + '/research.html');
      await page.locator('.research-visual-graph[data-graph-ready=true]').waitFor({ state: 'attached' });
      await page.locator('#map-mode-storyline').click();
      const story = page.locator('#map-storyline');
      await story.waitFor();
      const prompt = key => story.locator(`.storyline-prompt[data-prompt=${key}]`);
      const addLine = key => prompt(key).locator(`[data-storyline-key="add/${key}"]`);
      const exact = text => new RegExp('^' + text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$');
      const rowOf = text => story.locator('.storyline-row').filter({ has: page.locator('.storyline-item .storyline-label', { hasText: exact(text) }) });
      const labels = key => prompt(key).locator('.storyline-item .storyline-label').allInnerTexts();
      const focusedKey = () => page.evaluate(() => document.activeElement?.dataset.storylineKey || '');
      const add = async (key, text) => {
        await addLine(key).fill(text);
        await addLine(key).press('Enter');
        assert.equal(await addLine(key).inputValue(), '', 'the add line empties');
        assert.equal(await focusedKey(), 'add/' + key, 'the add line keeps focus');
      };

      const example = 'for example: Cities are heating up faster than their buildings were designed for';
      assert.equal(await addLine('motivation').getAttribute('placeholder'), example);
      assert.equal(await addLine('motivation').getAttribute('aria-label'), 'Why does it matter?');
      await add('question', 'Why do trees cool streets?');
      await add('motivation', 'Cities are heating');
      assert.notEqual(await addLine('motivation').getAttribute('placeholder'), example, 'the example shows only while a prompt is empty');
      assert.deepEqual(await labels('question'), ['Why do trees cool streets?']);
      assert.deepEqual(await labels('motivation'), ['Cities are heating']);
      await add('challenge', 'Street temperature is rarely measured');
      await rowOf('Street temperature is rarely measured').locator('.storyline-type').click();
      const ideaLine = rowOf('Street temperature is rarely measured').getByRole('textbox', { name: 'Add an idea for this', exact: true });
      await ideaLine.fill('Compare shaded and open streets');
      await ideaLine.press('Enter');
      assert.deepEqual(await labels('idea'), ['Compare shaded and open streets']);
      assert.ok(await story.evaluate(node => node.scrollWidth <= node.clientWidth && [...node.querySelectorAll('.storyline-row')].every(row => row.scrollWidth <= row.clientWidth + 1)), 'the lines under a point fit the list');
      assert.equal(await page.getByRole('combobox', { name: 'Node type', exact: true }).count(), 0, 'the list never opens the type chooser');
      assert.equal(await page.locator('#map-save-state').innerText(), 'Unsaved changes');

      const created = page.waitForResponse(response => new URL(response.url()).pathname === '/api/research/workspaces' && response.request().method() === 'POST');
      await page.locator('#map-save').click();
      assert.equal((await created).status(), 201);
      await page.locator('#map-save-state').filter({ hasText: 'Saved privately' }).waitFor();
      const id = new URL(page.url()).searchParams.get('id');
      const fetchMap = async () => (await (await context.request.get(origin + '/api/research/workspaces/' + id)).json()).data;
      let saved = await fetchMap();
      const nodeId = label => saved.canvas.nodes.find(n => n.label === label).id;
      const byRelation = relation => saved.canvas.edges.filter(e => e.relation === relation);
      for (const relation of ['motivates', 'challenges', 'addresses']) {
        assert.equal(byRelation(relation).length, 1, relation);
        assert.match(byRelation(relation)[0].id, /-11ed00000000$/, relation);
      }
      assert.equal(byRelation('motivates')[0].target, nodeId('Why do trees cool streets?'));
      assert.equal(byRelation('addresses')[0].target, nodeId('Street temperature is rarely measured'));
      assert.equal(saved.question, 'Why do trees cool streets?', 'the first question names the map');

      // Edit in place: Enter keeps the new text, Escape puts the old one back.
      await rowOf('Cities are heating').locator('.storyline-label').click();
      const edit = prompt('motivation').locator('.storyline-edit');
      assert.equal(await edit.inputValue(), 'Cities are heating');
      await edit.fill('Cities are heating fast');
      await edit.press('Enter');
      assert.deepEqual(await labels('motivation'), ['Cities are heating fast']);
      assert.equal(await page.locator('#map-save-state').innerText(), 'Unsaved changes');
      await rowOf('Cities are heating fast').locator('.storyline-label').click();
      await edit.fill('Something else');
      await edit.press('Escape');
      assert.deepEqual(await labels('motivation'), ['Cities are heating fast']);
      assert.equal(await edit.count(), 0);

      // Alt+ArrowDown swaps a point with the next one.
      for (const text of ['Claim one', 'Claim two', 'Claim three']) await add('claim', text);
      assert.deepEqual(await labels('claim'), ['Claim one', 'Claim two', 'Claim three']);
      await rowOf('Claim one').locator('.storyline-item').focus();
      await page.keyboard.press('Alt+ArrowDown');
      assert.deepEqual(await labels('claim'), ['Claim two', 'Claim one', 'Claim three']);
      assert.equal(await page.evaluate(() => document.activeElement.closest('.storyline-row')?.querySelector('.storyline-label')?.textContent), 'Claim one', 'focus stays on the moved point');

      // Details opens the existing editor for that point.
      await rowOf('Claim one').locator('.storyline-type').click();
      assert.equal(await rowOf('Claim one').locator('.storyline-item').getAttribute('aria-current'), 'true');
      await rowOf('Claim one').getByRole('button', { name: 'Details', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('#map-node-type')?.textContent === 'Claim / argument');
      assert.equal(await page.getByRole('textbox', { name: 'Node label', exact: true }).inputValue(), 'Claim one');

      // A list edit replaces the draft; the open editor follows it (its typing is saved below).
      await add('challenge', 'Second challenge');
      assert.equal(await page.getByRole('textbox', { name: 'Node label', exact: true }).inputValue(), 'Claim one');
      // A line half typed survives the repaint that typing in the editor causes.
      await addLine('next').fill('Half typed');
      await page.getByRole('textbox', { name: 'Node details', exact: true }).fill('Typed in the editor');
      await rowOf('Claim one').locator('.storyline-text').filter({ hasText: 'Typed in the editor' }).waitFor();
      assert.equal(await addLine('next').inputValue(), 'Half typed');

      // An edit left open is kept when another row's button is pressed, and that button still acts.
      await rowOf('Cities are heating fast').locator('.storyline-label').click();
      await prompt('motivation').locator('.storyline-edit').fill('Cities are heating faster');
      await rowOf('Claim one').getByRole('button', { name: 'Move down', exact: true }).click();
      assert.deepEqual(await labels('motivation'), ['Cities are heating faster']);
      assert.deepEqual(await labels('claim'), ['Claim two', 'Claim three', 'Claim one']);

      // Move to… changes what a point is.
      await rowOf('Claim one').getByRole('combobox', { name: 'Move to…', exact: true }).selectOption('idea');
      await rowOf('Claim one').getByRole('button', { name: 'Move', exact: true }).click();
      assert.deepEqual(await labels('claim'), ['Claim two', 'Claim three']);
      assert.ok((await labels('idea')).includes('Claim one'));

      // A point with no evidence and no Writer link is deleted without asking.
      await rowOf('Claim three').locator('.storyline-type').click();
      await rowOf('Claim three').getByRole('button', { name: 'Delete', exact: true }).click();
      assert.equal(dialogs, 0);
      assert.deepEqual(await labels('claim'), ['Claim two']);

      // Enter while an input method is composing adds nothing.
      await addLine('answer').fill('Composing');
      await addLine('answer').evaluate(node => node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })));
      assert.deepEqual(await labels('answer'), []);
      assert.equal(await addLine('answer').inputValue(), 'Composing');

      // Text, never markup.
      await add('claim', '<img src=x onerror=1>');
      assert.deepEqual(await labels('claim'), ['Claim two', '<img src=x onerror=1>']);
      assert.equal(await story.locator('img').count(), 0);

      // Ctrl+Enter in a list line does not open the map's node menu.
      await addLine('answer').fill('');
      await addLine('answer').focus();
      await page.keyboard.press('Control+Enter');
      assert.equal(await page.locator('#map-command').evaluate(dialog => dialog.open), false);

      // Ctrl+S saves from the list; the strict save accepts every edit.
      const patched = page.waitForResponse(response => new URL(response.url()).pathname === '/api/research/workspaces/' + id && response.request().method() === 'PATCH');
      await addLine('answer').press('Control+s');
      assert.equal((await patched).status(), 200);
      await page.locator('#map-save-state').filter({ hasText: 'Saved privately' }).waitFor();
      saved = await fetchMap();
      assert.deepEqual(saved.canvas.nodes.filter(n => n.type === 'claim').map(n => n.label).sort(), ['<img src=x onerror=1>', 'Claim two']);
      const moved = saved.canvas.nodes.find(n => n.label === 'Claim one');
      assert.equal(moved.type, 'idea');
      assert.equal(moved.details, 'Typed in the editor');
      assert.deepEqual(saved.canvas.edges.filter(e => e.source === moved.id).map(e => e.relation), ['addresses']);
      assert.equal(saved.canvas.nodes.find(n => n.type === 'motivation').label, 'Cities are heating faster');
      assert.equal(saved.canvas.nodes.some(n => n.label === 'Claim three'), false);
      assert.deepEqual(requests.filter(entry => /\/(pi|agent|analysis|runs|ask|chat|insights)\b/.test(entry)), [], 'the list sends nothing to a model');
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
  // Evidence goes under the challenge it informs, searched on the page: a saved passage is filed, an excerpt is kept as
  // Unresolved and filed, and only a connection the list made can be removed from the list.
  const shade = await app.store.create({ title: 'Shade in dry summers', abstract: 'Shade still cools streets in a drought.' });
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const context = await browser.newContext({ viewport: { width, height } });
    try {
      const phone = width <= 700;
      assert.equal((await context.request.post(origin + '/api/session', { headers: { Origin: origin }, data: { username: 'admin', password: 'research-storyline-password' } })).status(), 200);
      const source = (await (await context.request.get(origin + '/api/research/evidence?ids=' + paper.id)).json()).data.papers[0];
      const measured = crypto.randomUUID(), patchy = crypto.randomUUID(), passage = crypto.randomUUID(), hand = crypto.randomUUID();
      const created = await context.request.post(origin + '/api/research/workspaces', { headers: { Origin: origin }, data: {
        question: 'Evidence test', paperIds: [paper.id, shade.id], subquestions: [], answer: '', nextSteps: '',
        findings: [{ id: passage, subquestionId: '', position: 'supports', note: '', evidence: { paperId: paper.id, field: 'abstract', index: 0, version: source.versions.abstract } }],
        canvas: { version: 1, includeLegacy: false, nodes: [
          { id: measured, type: 'challenge', label: 'Cooling is hard to measure', details: '', position: { x: 0, y: 0 } },
          { id: patchy, type: 'challenge', label: 'Drought data is patchy', details: '', position: { x: 0, y: 200 } },
        ], edges: [{ id: hand, source: passage, target: measured, relation: 'shows' }] },
      } });
      assert.equal(created.status(), 201);
      const workspace = (await created.json()).data;
      const page = await context.newPage(), errors = [], requests = [];
      page.setDefaultTimeout(10000);
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => requests.push(request.method() + ' ' + new URL(request.url()).pathname));
      await page.goto(origin + '/research.html?id=' + workspace.id);
      await page.locator('.research-visual-graph[data-graph-ready=true]').waitFor({ state: 'attached' });
      if (phone && await page.locator('#map-view-map').getAttribute('aria-pressed') !== 'true') await page.locator('#map-view-map').click();
      await page.locator('#map-mode-storyline').click();
      const story = page.locator('#map-storyline');
      await story.waitFor();
      const exact = text => new RegExp('^' + text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$');
      const rowOf = text => story.locator('.storyline-row').filter({ has: page.locator('.storyline-item .storyline-label', { hasText: exact(text) }) });
      const filedUnder = text => rowOf(text).locator('.storyline-evidence-item');
      const search = rowOf('Drought data is patchy').getByRole('combobox', { name: 'Add evidence', exact: true });
      const options = page.locator(`#storyline-options-${patchy} [role=option]`);
      const asked = requests.length;

      await search.fill('drought');
      await options.first().waitFor();
      assert.deepEqual(await options.locator('.storyline-type').allInnerTexts(), ['Saved passage', 'Abstract', 'Paper'], 'passages, then excerpts not kept yet, then papers');
      assert.equal(await search.getAttribute('aria-expanded'), 'true');
      await options.nth(0).click();
      assert.equal(await search.inputValue(), '');
      assert.deepEqual(await filedUnder('Drought data is patchy').locator('.storyline-label').allInnerTexts(), ['Drought and cooling']);
      const informs = story.locator('section[data-section=related] .storyline-group').filter({ has: page.locator('h3', { hasText: 'Informs the challenge: Drought data is patchy' }) });
      assert.match(await informs.innerText(), /Drought reduces the observed cooling effect\./);
      assert.equal(await page.locator('#map-save-state').innerText(), 'Unsaved changes');

      // An abstract excerpt: kept as a new Unresolved passage and filed here, from the keyboard, staying in the list.
      await search.fill('shade');
      await options.first().waitFor();
      assert.deepEqual(await options.locator('.storyline-type').allInnerTexts(), ['Abstract', 'Paper']);
      await search.press('ArrowDown');
      assert.equal(await options.nth(0).getAttribute('aria-selected'), 'true');
      await search.press('Enter');
      await filedUnder('Drought data is patchy').nth(1).waitFor();
      assert.deepEqual(await filedUnder('Drought data is patchy').locator('.storyline-text').allInnerTexts(), ['Drought reduces the observed cooling effect.', 'Shade still cools streets in a drought.']);
      if (phone) assert.equal(await page.locator('#map-view-map').getAttribute('aria-pressed'), 'true', 'the list stays on screen');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
      assert.ok(await story.evaluate(node => node.scrollWidth <= node.clientWidth && [...node.querySelectorAll('.storyline-row')].every(row => row.scrollWidth <= row.clientWidth + 1)), 'evidence and its search fit the list');
      assert.equal(await story.isVisible(), true);

      // Remove from this point: only the connection the list made goes.
      await filedUnder('Drought data is patchy').filter({ hasText: 'Drought reduces' }).getByRole('button', { name: 'Remove from this point', exact: true }).click();
      assert.deepEqual(await filedUnder('Drought data is patchy').locator('.storyline-text').allInnerTexts(), ['Shade still cools streets in a drought.']);
      assert.equal(await filedUnder('Cooling is hard to measure').count(), 1, 'the hand-drawn connection keeps it under the other challenge');
      await filedUnder('Cooling is hard to measure').getByRole('button', { name: 'Remove from this point', exact: true }).click();
      assert.equal(await page.locator('#map-status').innerText(), 'This is connected on the map. Remove that connection in the map view.');
      assert.equal(await filedUnder('Cooling is hard to measure').count(), 1);
      assert.deepEqual(requests.slice(asked).filter(entry => !entry.endsWith(' /api/session') && !entry.endsWith(' /api/session/activity')), [], 'searching and filing send no request');

      await page.locator('#map-save').click();
      await page.locator('#map-save-state').filter({ hasText: 'Saved privately' }).waitFor();
      const saved = (await (await context.request.get(origin + '/api/research/workspaces/' + workspace.id)).json()).data;
      const kept = saved.findings.find(f => f.evidence.paperId === shade.id);
      assert.equal(kept.position, 'unresolved');
      assert.deepEqual(saved.canvas.edges.filter(e => e.relation === 'supports'), [{ id: kept.id + '-' + patchy, source: kept.id, target: patchy, relation: 'supports' }]);
      assert.deepEqual(saved.canvas.edges.filter(e => e.id === hand), [{ id: hand, source: passage, target: measured, relation: 'shows' }]);
      assert.equal(saved.canvas.edges.length, 2);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }

  // Storyline-first checks at desktop and phone sizes: a whole map built from the keyboard alone, the list on a phone,
  // limits said in words, Tidy up asking first, and old maps that open and save exactly as before.
  for (const [width, height] of [[1440, 900], [390, 844], [320, 640]]) {
    const context = await browser.newContext({ viewport: { width, height } });
    try {
      const phone = width <= 700;
      assert.equal((await context.request.post(origin + '/api/session', { headers: { Origin: origin }, data: { username: 'admin', password: 'research-storyline-password' } })).status(), 200);
      const api = async (url, method = 'GET', data) => {
        const response = await context.request.fetch(origin + url, { method, headers: { Origin: origin }, ...(data === undefined ? {} : { data }) });
        return { status: response.status(), data: (await response.json()).data };
      };
      const known = (await api('/api/research/evidence?ids=' + paper.id)).data.papers.map(({ id, title }) => ({ id, title }));
      const page = await context.newPage(), errors = [], writes = [];
      page.setDefaultTimeout(10000);
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => { if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(request.method()) && new URL(request.url()).pathname.startsWith('/api/research/workspaces')) writes.push(request.method() + ' ' + new URL(request.url()).pathname); });
      const story = page.locator('#map-storyline');
      const exact = text => new RegExp('^' + text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$');
      const rowOf = text => story.locator('.storyline-row').filter({ has: page.locator(':scope > .storyline-item .storyline-label', { hasText: exact(text) }) });
      const prompt = key => story.locator(`.storyline-prompt[data-prompt=${key}]`);
      const labels = key => prompt(key).locator('.storyline-items > .storyline-row > .storyline-item .storyline-label').allInnerTexts();
      const focused = () => page.evaluate(() => {
        const a = document.activeElement;
        return { key: a?.dataset?.storylineKey || '', label: a?.getAttribute('aria-label') || '', tag: a?.tagName || '', row: a?.closest('.storyline-row')?.querySelector(':scope > .storyline-item .storyline-label')?.textContent || '' };
      });
      // Moves focus with Tab (or Shift+Tab) only, until it reaches the control.
      const tabTo = async (match, back = false) => {
        for (let n = 0; n < 120; n++) {
          if (match(await focused())) return;
          await page.keyboard.press(back ? 'Shift+Tab' : 'Tab');
        }
        throw new Error('Tab never reached the control: ' + JSON.stringify(await focused()));
      };
      const type = async text => { await page.keyboard.type(text); await page.keyboard.press('Enter'); };
      const rowButton = (group, text) => f => f.tag === 'BUTTON' && f.key.startsWith(group + '/') && f.key.split('/').length === 2 && f.row === text;
      const saveWith = async (method) => {
        const saved = page.waitForResponse(response => response.url().includes('/api/research/workspaces') && response.request().method() === method);
        await page.keyboard.press('Control+s');
        const status = (await saved).status();
        await page.locator('#map-save-state').filter({ hasText: 'Saved privately' }).waitFor();
        return status;
      };

      // 1. Keyboard only, from a new map with one paper: question, motivation, two challenges, an idea under the
      // first, a claim, a test under it, evidence under the second challenge, an answer and a next check.
      await page.goto(origin + '/research.html?papers=' + paper.id);
      await story.locator('[data-storyline-key="add/question"]').waitFor();
      const words = { question: 'Do street trees cool city blocks?', motivation: 'Heat waves are getting longer', first: 'Street heat is rarely measured', second: 'Drought data is patchy', idea: 'Pair shaded and open streets', claim: 'Mature trees cool a street', test: 'Log ten paired streets for a summer', answer: 'Trees help, less in drought', next: 'Check dry years' };
      await tabTo(f => f.key === 'add/question');
      await type(words.question);
      await tabTo(f => f.key === 'add/motivation');
      await type(words.motivation);
      await tabTo(f => f.key === 'add/challenge');
      await type(words.first);
      await type(words.second);
      await tabTo(rowButton('prompt:challenge', words.first), true);
      await page.keyboard.press('Enter');
      await tabTo(f => f.label === 'Add an idea for this' && f.row === words.first);
      await type(words.idea);
      await tabTo(f => f.key === 'add/claim');
      await type(words.claim);
      await tabTo(rowButton('prompt:claim', words.claim), true);
      await page.keyboard.press('Enter');
      await tabTo(f => f.label === 'Add a test for this' && f.row === words.claim);
      await type(words.test);
      await tabTo(f => f.label === 'Add evidence' && f.row === words.second, true);
      await page.keyboard.type('drought');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await rowOf(words.second).locator('.storyline-evidence-item').first().waitFor();
      await tabTo(f => f.key === 'add/answer');
      await type(words.answer);
      await tabTo(f => f.key === 'add/next');
      await type(words.next);
      assert.equal(await saveWith('POST'), 201, 'the strict save accepts the map the list made');
      const id = new URL(page.url()).searchParams.get('id');
      const built = (await api('/api/research/workspaces/' + id)).data;
      assert.equal(built.canvas.includeLegacy, false);
      assert.equal(built.canvas.nodes.length, 9, 'nine points: evidence is a passage and its connection, not a point');
      const relations = {};
      for (const edge of built.canvas.edges) relations[edge.relation] = (relations[edge.relation] || 0) + 1;
      assert.deepEqual(relations, { motivates: 1, challenges: 2, addresses: 1, answers: 1, tests: 1, supports: 1 });
      const nodeOf = label => built.canvas.nodes.find(n => n.label === label);
      assert.equal(built.canvas.edges.find(e => e.relation === 'addresses').target, nodeOf(words.first).id);
      assert.equal(built.canvas.edges.find(e => e.relation === 'tests').target, nodeOf(words.claim).id);
      assert.equal(built.canvas.edges.find(e => e.relation === 'supports').target, nodeOf(words.second).id);
      assert.equal(built.findings.length, 1);
      // Writer reads the same points, in the storyline's order (its Introduction reads motivation, challenges,
      // question, claims), and each kind in the order the list shows it.
      assert.deepEqual(storylineTargets(built, known).map(section => [section.id, section.points.map(point => point.label)]), [
        ['introduction', [words.motivation, words.first, words.second, words.question, words.claim]],
        ['related', ['Drought and cooling']],
        ['approach', [words.idea]],
        ['experiments', [words.test]],
        ['conclusion', [words.answer, words.next]],
      ]);
      const scaffold = writerScaffold(built, known).scaffold;
      assert.deepEqual(scaffold.sections.map(section => section.points.map(point => point.type)), [['motivation', 'challenge', 'challenge', 'question', 'claim'], ['evidence'], ['idea'], ['experiment'], ['answer', 'next']]);
      assert.deepEqual(await labels('challenge'), [words.first, words.second]);
      assert.deepEqual(await labels('question'), [words.question]);

      // 2. On a phone the list is one column of 44px targets with no sideways scroll; the Map view is as before.
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
      if (phone) {
        const small = await story.evaluate(node => [...node.querySelectorAll('button, select, input')].filter(control => control.getClientRects().length).map(control => [control.dataset.storylineKey || control.textContent, Math.round(control.getBoundingClientRect().height)]).filter(([, h]) => h < 44));
        assert.deepEqual(small, [], 'every list control is at least 44px tall');
        assert.ok(await story.locator('.storyline-actions').count() > 0, 'a chosen row shows its actions');
        await showMap(page);
        assert.equal(await page.locator('.research-visual-graph').isVisible(), true);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the map view keeps its phone layout');
      }

      // 3. Limits are said in words, and the map still saves.
      const note = n => ({ id: crypto.randomUUID(), type: 'note', label: 'Note ' + n, details: '', position: { x: 1500, y: n * 120 } });
      const full = await api('/api/research/workspaces', 'POST', { question: 'A full map', subquestions: [], paperIds: [], findings: [], answer: '', nextSteps: '', canvas: { version: 1, includeLegacy: false, nodes: Array.from({ length: 60 }, (_, n) => note(n)), edges: [] } });
      assert.equal(full.status, 201);
      await page.goto(origin + '/research.html?id=' + full.data.id);
      await story.locator('.storyline-limit').first().waitFor();
      assert.deepEqual(await story.locator('.storyline-prompt .storyline-limit').allInnerTexts(), Array(8).fill(MESSAGES.nodeLimit));
      assert.equal(await story.locator('.storyline-prompt .storyline-line:not(:disabled)').count(), 0);
      await rowOf('Note 1').locator('.storyline-label').click();
      await story.locator('.storyline-edit').fill('Note one, edited');
      await story.locator('.storyline-edit').press('Enter');
      assert.equal(await saveWith('PATCH'), 200);
      const [a, b] = [note(1), note(2)];
      const busy = await api('/api/research/workspaces', 'POST', { question: 'A busy map', subquestions: [], paperIds: [], findings: [], answer: '', nextSteps: '', canvas: { version: 1, includeLegacy: false, nodes: [{ id: crypto.randomUUID(), type: 'question', label: 'Busy?', details: '' }, a, b], edges: Array.from({ length: 180 }, (_, n) => ({ id: crypto.randomUUID(), source: a.id, target: b.id, relation: 'r' + n })) } });
      assert.equal(busy.status, 201);
      await page.goto(origin + '/research.html?id=' + busy.data.id);
      await prompt('claim').locator('[data-storyline-key="add/claim"]').fill('One claim too many connections');
      await prompt('claim').locator('[data-storyline-key="add/claim"]').press('Enter');
      assert.equal(await page.locator('#map-status').innerText(), MESSAGES.edgeLimitAdded);
      assert.deepEqual(await labels('claim'), ['One claim too many connections']);
      assert.equal(await saveWith('PATCH'), 200);
      assert.equal((await api('/api/research/workspaces/' + busy.data.id)).data.canvas.edges.length, 180);

      // 4. Old maps open unchanged: one without a canvas, one free canvas with hand-drawn connections, saved places,
      // Notes and Statements. Switching views twice writes nothing.
      const source = (await api('/api/research/evidence?ids=' + paper.id)).data.papers[0];
      const sub1 = crypto.randomUUID(), sub2 = crypto.randomUUID();
      const finding = (sub = '') => ({ id: crypto.randomUUID(), subquestionId: sub, position: 'supports', note: 'Kept earlier', evidence: { paperId: paper.id, field: 'abstract', index: 0, version: source.versions.abstract } });
      const classic = await api('/api/research/workspaces', 'POST', { question: 'Does shade help?', subquestions: [{ id: sub1, text: 'In wet years?' }, { id: sub2, text: 'In dry years?' }], paperIds: [paper.id], findings: [finding(sub1), finding(sub2)], answer: 'It helps a little.', nextSteps: 'Measure a dry year.' });
      const Q = crypto.randomUUID(), M = crypto.randomUUID(), CH = crypto.randomUUID(), CL = crypto.randomUUID(), I = crypto.randomUUID(), S = crypto.randomUUID(), N = crypto.randomUUID();
      const kept = finding();
      const drawn = await api('/api/research/workspaces', 'POST', { question: 'Hand drawn', subquestions: [], paperIds: [paper.id], findings: [kept], answer: '', nextSteps: '', canvas: { version: 1, includeLegacy: false, nodes: [
        { id: Q, type: 'question', label: 'Why are some streets cooler?', details: '', position: { x: 300, y: 0 } },
        { id: M, type: 'motivation', label: 'Heat kills', details: '', position: { x: 0, y: 0 } },
        { id: CH, type: 'challenge', label: 'Sensors are sparse', details: '', position: { x: 0, y: 160 } },
        { id: CL, type: 'claim', label: 'Shade matters most', details: '', position: { x: 300, y: 160 } },
        { id: I, type: 'idea', label: 'Use bike sensors', details: '', position: { x: 600, y: 0 } },
        { id: S, type: 'statement', label: 'Streets differ in width', details: '', position: { x: 600, y: 160 } },
        { id: N, type: 'note', label: 'Ask the city for data', details: '', position: { x: 900, y: 0 } },
      ], edges: [
        { id: crypto.randomUUID(), source: M, target: Q, relation: 'drives' },
        { id: crypto.randomUUID(), source: CL, target: Q, relation: 'answers' },
        { id: crypto.randomUUID(), source: I, target: CH, relation: 'tackles' },
        { id: crypto.randomUUID(), source: kept.id, target: CH, relation: 'shows' },
      ], layout: { [Q]: { x: 300, y: 0 }, [M]: { x: 0, y: 0 }, [N]: { x: 1200, y: 400 } } } });
      assert.equal(classic.status, 201);
      assert.equal(drawn.status, 201);
      for (const created of [classic.data, drawn.data]) {
        const before = writes.length;
        await page.goto(origin + '/research.html?id=' + created.id);
        await story.locator('.storyline-row').first().waitFor();
        for (let n = 0; n < 2; n++) {
          await showMap(page);
          if (phone && await page.locator('#map-view-map').getAttribute('aria-pressed') !== 'true') await page.locator('#map-view-map').click();
          await page.locator('#map-mode-storyline').click();
          await story.locator('.storyline-row').first().waitFor();
        }
        assert.deepEqual(writes.slice(before), [], 'opening and switching views writes nothing');
        assert.equal(await page.locator('#map-save-state').innerText(), 'Saved privately');
        const expected = {};
        const storyline = researchStoryline(created, known);
        for (const section of storyline.sections) for (const group of section.groups) if (group.items.length) expected[group.id] = group.items.map(item => item.label);
        if (storyline.notes.length) expected.notes = storyline.notes.map(item => item.label);
        const shown = await story.evaluate(node => {
          const out = {};
          const rows = block => [...block.querySelectorAll(':scope > .storyline-items > .storyline-row > .storyline-item .storyline-label')].map(label => label.textContent);
          for (const block of node.querySelectorAll('[data-group]')) { const list = rows(block); if (list.length) out[block.dataset.group] = list; }
          const notes = node.querySelector('section[data-section=notes]');
          if (notes) out.notes = rows(notes);
          return out;
        });
        // The list names each prompt's group as researchStoryline does (Motivation → motivations, and so on).
        assert.deepEqual(shown, expected);
        assert.deepEqual((await api('/api/research/workspaces/' + created.id)).data, created, 'the saved map is exactly as created');
      }

      // 5. An unrelated first edit to the hand-drawn map adds its point and one connection, and changes nothing else.
      await prompt('claim').locator('[data-storyline-key="add/claim"]').fill('Wide streets need more trees');
      await prompt('claim').locator('[data-storyline-key="add/claim"]').press('Enter');
      assert.equal(await saveWith('PATCH'), 200);
      const after = (await api('/api/research/workspaces/' + drawn.data.id)).data;
      const old = drawn.data.canvas;
      const added = after.canvas.nodes.filter(n => !old.nodes.some(o => o.id === n.id));
      assert.deepEqual(added.map(n => [n.type, n.label]), [['claim', 'Wide streets need more trees']]);
      for (const n of old.nodes) assert.deepEqual(after.canvas.nodes.find(o => o.id === n.id), n);
      const newEdges = after.canvas.edges.filter(e => !old.edges.some(o => o.id === e.id));
      assert.deepEqual(newEdges, [{ id: added[0].id + '-11ed00000000', source: added[0].id, target: Q, relation: 'answers' }]);
      for (const e of old.edges) assert.deepEqual(after.canvas.edges.find(o => o.id === e.id), e);
      for (const [key, value] of Object.entries(old.layout)) assert.deepEqual(after.canvas.layout[key], value, 'a saved place stays: ' + key);

      // 6. Tidy up asks first when a point was placed by hand (the note): No keeps every place, Yes orders the columns.
      await showMap(page);
      const places = () => page.evaluate(ids => { const cy = document.querySelector('.research-graph-canvas')._cyreg.cy; return Object.fromEntries(ids.map(id => [id, { ...cy.getElementById(id).position() }])); }, [Q, M, CH, CL, I, S, N, added[0].id]);
      const placedBefore = await places();
      const tidy = async (accept) => {
        const asked = page.waitForEvent('dialog');
        const click = page.locator('#map-layout').click();
        const dialog = await asked;
        assert.match(dialog.message(), /^Tidy up lays out every point again/);
        await (accept ? dialog.accept() : dialog.dismiss());
        await click;
      };
      await tidy(false);
      assert.deepEqual(await places(), placedBefore, 'dismissed: nothing moves');
      await tidy(true);
      await page.locator('#map-status').filter({ hasText: 'Layout optimized' }).waitFor();
      const tidied = await places();
      const columns = [[M, CH], [Q, CL, added[0].id], [I, S], [N]].map(ids => ids.map(id => tidied[id].x));
      for (let n = 1; n < columns.length; n++) assert.ok(Math.max(...columns[n - 1]) < Math.min(...columns[n]), 'columns run left to right: ' + JSON.stringify(columns));
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
  // Review pass, on a classic map: a move next to the map's own rows, asking before a delete, Move to only on its
  // button, keys while an input method is composing, where focus goes after a delete, an emptied edit left by clicking
  // outside, Tidy up after Undo layout, and Ctrl+S with an edit still open. Each check opens the map afresh.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      assert.equal((await context.request.post(origin + '/api/session', { headers: { Origin: origin }, data: { username: 'admin', password: 'research-storyline-password' } })).status(), 200);
      const [alpha, beta, gamma, delta, second] = Array.from({ length: 5 }, () => crypto.randomUUID());
      const claim = (id, label, y) => ({ id, type: 'claim', label, details: '', position: { x: 300, y } });
      const own = id => ({ id: id + '-11ed00000000', source: id, target: 'question', relation: 'answers' });
      const post = async data => { const response = await context.request.post(origin + '/api/research/workspaces', { headers: { Origin: origin }, data }); assert.equal(response.status(), 201); return (await response.json()).data; };
      const map = await post({ question: 'Review pass', paperIds: [], subquestions: [], findings: [], answer: 'Trees help, but less in a drought.', nextSteps: '',
        canvas: { version: 1, includeLegacy: true, nodes: [claim(alpha, 'Claim alpha', 120), claim(beta, 'Claim beta', 240), claim(gamma, 'Claim gamma', 360), claim(delta, 'Claim delta', 480), { id: second, type: 'answer', label: 'Second answer', details: '', position: { x: 1200, y: 300 } }],
          edges: [own(alpha), own(beta), own(gamma), own(delta), { id: crypto.randomUUID(), source: alpha, target: 'answer', relation: 'leads to' }] } });
      // An old map whose points have no position of their own, saved once (so every point has a saved place).
      const old = await post({ question: 'Old map', paperIds: [], subquestions: [], findings: [], answer: '', nextSteps: '',
        canvas: { version: 1, includeLegacy: true, nodes: [{ id: crypto.randomUUID(), type: 'claim', label: 'Old claim', details: '' }, { id: crypto.randomUUID(), type: 'idea', label: 'Old idea', details: '' }], edges: [] } });
      const page = await context.newPage(), errors = [], dialogs = [], failures = [];
      page.setDefaultTimeout(5000);
      page.on('pageerror', error => errors.push(error.message));
      // Leaving a check's unsaved changes is accepted (the next check opens the saved map); every other dialog is
      // recorded and dismissed.
      page.on('dialog', dialog => {
        if (dialog.type() === 'beforeunload') void dialog.accept();
        else { dialogs.push(dialog.message()); void dialog.dismiss(); }
      });
      const story = page.locator('#map-storyline');
      const exact = text => new RegExp('^' + text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$');
      const rowOf = text => story.locator('.storyline-row').filter({ has: page.locator(':scope > .storyline-item .storyline-label', { hasText: exact(text) }) });
      const prompt = key => story.locator(`.storyline-prompt[data-prompt=${key}]`);
      const labels = key => prompt(key).locator('.storyline-items > .storyline-row > .storyline-item .storyline-label').allInnerTexts();
      const focusedKey = () => page.evaluate(() => document.activeElement?.dataset.storylineKey || document.activeElement?.tagName || '');
      const choose = text => rowOf(text).locator(':scope > .storyline-item .storyline-type').click();
      const open = async (id = map.id) => {
        await page.goto(origin + '/research.html?id=' + id);
        await story.locator('.storyline-row').first().waitFor();
        await page.locator('#map-save-state').filter({ hasText: 'Saved privately' }).waitFor();
        dialogs.length = 0;
      };
      const check = async (name, run) => { try { await run(); } catch (error) { failures.push(name + ': ' + error.message.split('\n').slice(0, 6).join(' ')); } };
      const claims = ['Claim alpha', 'Claim beta', 'Claim gamma', 'Claim delta'];
      // A key pressed while an input method is composing: isComposing, or the legacy keyCode 229.
      const composing = (locator, key, init) => locator.evaluate((node, [key, init]) => {
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
        if (init.keyCode && event.keyCode !== init.keyCode) Object.defineProperty(event, 'keyCode', { value: init.keyCode });
        node.dispatchEvent(event);
        return [event.isComposing, event.keyCode];
      }, [key, init]);
      const whileComposing = async locator => {
        for (const init of [{ isComposing: true }, { keyCode: 229 }]) for (const key of ['Escape', 'Enter']) {
          const [isComposing, keyCode] = await composing(locator, key, init);
          assert.ok(isComposing || keyCode === 229, 'the event reads as composing');
        }
      };

      await check('a move next to the map’s working answer is refused in words', async () => {
        await open();
        await choose('Second answer');
        await rowOf('Second answer').getByRole('button', { name: 'Move up', exact: true }).click();
        await page.locator('#map-status').filter({ hasText: MESSAGES.mapLevelFirst }).waitFor();
        assert.deepEqual(errors, []);
        assert.deepEqual(await labels('answer'), ['Working answer', 'Second answer']);
        assert.equal(await page.locator('#map-save-state').innerText(), 'Saved privately', 'a refused move changes nothing');
      });
      await check('deleting the working answer, or a point with a hand-drawn connection, asks first', async () => {
        await open();
        await choose('Working answer');
        await rowOf('Working answer').getByRole('button', { name: 'Delete', exact: true }).click();
        assert.deepEqual(dialogs, ['Delete the working answer “Trees help, but less in a drought.”? Its text is removed.']);
        assert.deepEqual(await labels('answer'), ['Working answer', 'Second answer'], 'dismissed: the answer stays');
        await choose('Claim alpha');
        await rowOf('Claim alpha').getByRole('button', { name: 'Delete', exact: true }).click();
        assert.deepEqual(dialogs.slice(1), ['Delete “Claim alpha”? Its connections are removed too.']);
        assert.deepEqual(await labels('claim'), claims);
      });
      await check('after a delete, focus goes to the next row, or to the add line after the last', async () => {
        await open();
        await choose('Claim beta');
        await rowOf('Claim beta').getByRole('button', { name: 'Delete', exact: true }).click();
        assert.deepEqual(dialogs, [], 'a bare point deletes at once');
        assert.deepEqual(await labels('claim'), ['Claim alpha', 'Claim gamma', 'Claim delta']);
        assert.equal(await focusedKey(), 'prompt:claim/' + gamma);
        await choose('Claim delta');
        await rowOf('Claim delta').getByRole('button', { name: 'Delete', exact: true }).click();
        assert.equal(await focusedKey(), 'add/claim');
      });
      await check('Move to moves only on its button, not when the choice changes', async () => {
        await open();
        await choose('Claim gamma');
        const moveTo = rowOf('Claim gamma').getByRole('combobox', { name: 'Move to…', exact: true });
        await moveTo.selectOption('idea');
        assert.deepEqual(await labels('claim'), claims, 'choosing alone moves nothing');
        await moveTo.focus();
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowUp');
        assert.deepEqual(await labels('claim'), claims, 'arrow keys on the closed list move nothing');
        await moveTo.selectOption('idea');
        await rowOf('Claim gamma').getByRole('button', { name: 'Move', exact: true }).click();
        assert.deepEqual(await labels('claim'), ['Claim alpha', 'Claim beta', 'Claim delta']);
        assert.deepEqual(await labels('idea'), ['Claim gamma']);
        assert.equal(await focusedKey(), 'prompt:claim/' + delta, 'focus goes to the next row');
      });
      await check('Escape and Enter while composing add, clear and cancel nothing', async () => {
        await open();
        const line = prompt('claim').locator('[data-storyline-key="add/claim"]');
        await line.fill('組合中的文字');
        await whileComposing(line);
        assert.equal(await line.inputValue(), '組合中的文字', 'the add line keeps its text');
        assert.deepEqual(await labels('claim'), claims, 'nothing was added');
        await rowOf('Claim delta').locator('.storyline-label').click();
        const edit = prompt('claim').locator('.storyline-edit');
        await edit.fill('Delta 編輯中');
        await whileComposing(edit);
        assert.equal(await edit.count(), 1, 'the edit stays open');
        assert.equal(await edit.inputValue(), 'Delta 編輯中');
        assert.deepEqual(await labels('claim'), ['Claim alpha', 'Claim beta', 'Claim gamma'], 'the open edit is not committed');
        await edit.press('Escape');
        const search = rowOf('Claim delta').getByRole('combobox', { name: 'Add evidence', exact: true });
        await search.fill('證據');
        await whileComposing(search);
        assert.equal(await search.inputValue(), '證據', 'the evidence line keeps its text');
      });
      await check('an emptied edit left by clicking outside the list puts the old text back', async () => {
        await open();
        await rowOf('Claim delta').locator('.storyline-label').click();
        await prompt('claim').locator('.storyline-edit').fill('');
        await page.locator('#map-save-state').click();
        await page.waitForTimeout(100);
        assert.equal(await prompt('claim').locator('.storyline-edit').count(), 0);
        assert.deepEqual(await labels('claim'), claims);
        assert.equal(await page.evaluate(() => Boolean(document.activeElement?.closest('#map-storyline'))), false, 'focus is not pulled back into the list');
        assert.equal(await page.locator('#map-save-state').innerText(), 'Saved privately');
      });
      await check('Tidy up after Undo layout, and on an old map without positions, does not ask', async () => {
        for (const id of [map.id, old.id]) {
          await open(id);
          await showMap(page);
          await page.locator('.research-visual-graph[data-graph-ready=true]').waitFor({ state: 'attached' });
          await page.locator('#map-layout').click();
          await page.locator('#map-status').filter({ hasText: 'Layout optimized' }).waitFor();
          await page.locator('#map-layout-undo').click();
          await page.locator('#map-status').filter({ hasText: 'Previous arrangement restored' }).waitFor();
          await page.locator('#map-layout').click();
          await page.locator('#map-status').filter({ hasText: 'Layout optimized' }).waitFor();
          assert.deepEqual(dialogs, [], 'nothing was placed by hand');
        }
      });
      await check('Ctrl+S with an edit open saves that edit; a half-typed add line is not added', async () => {
        await open();
        await prompt('claim').locator('[data-storyline-key="add/claim"]').fill('Not added yet');
        await rowOf('Claim alpha').locator('.storyline-label').click();
        const edit = prompt('claim').locator('.storyline-edit');
        await edit.fill('Claim alpha, edited before saving');
        const saved = page.waitForResponse(response => new URL(response.url()).pathname === '/api/research/workspaces/' + map.id && response.request().method() === 'PATCH');
        await edit.press('Control+s');
        assert.equal((await saved).status(), 200);
        await page.locator('#map-save-state').filter({ hasText: 'Saved privately' }).waitFor();
        const stored = (await (await context.request.get(origin + '/api/research/workspaces/' + map.id)).json()).data;
        assert.deepEqual(stored.canvas.nodes.filter(n => n.type === 'claim').map(n => n.label), ['Claim alpha, edited before saving', 'Claim beta', 'Claim gamma', 'Claim delta']);
        await page.reload();
        await story.locator('.storyline-row').first().waitFor();
        assert.deepEqual(await labels('claim'), ['Claim alpha, edited before saving', 'Claim beta', 'Claim gamma', 'Claim delta']);
      });
      assert.deepEqual(failures, []);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
  console.log('research storyline browser checks passed');
} finally {
  await browser?.close();
  await new Promise(resolve => app.server.close(resolve));
  await fs.rm(dir, { recursive: true, force: true });
}

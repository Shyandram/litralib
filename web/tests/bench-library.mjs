// Library load benchmark on a synthetic 253-paper library (the size of the current deployment).
// Reports API time/size, browser time until the first paper is visible (the comparable metric for both
// views), and time until 100 papers are in the page.
// Usage: node tests/bench-library.mjs [--view=cards|table]
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { createPaperlibServer } from '../src/server.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const view = (process.argv.find((arg) => arg.startsWith('--view=')) || '').slice(7);
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-bench-'));
const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'bench-test-password' });
const words = 'diffusion super resolution kernel estimation degradation transformer attention prior blind real-world image restoration latent one-step distillation perceptual fidelity benchmark'.split(' ');
const sentence = (seed, length) => Array.from({ length }, (_, index) => words[(seed * 7 + index * 3) % words.length]).join(' ');
let browser;
try {
  const ids = [];
  for (let index = 0; index < 253; index++) {
    const paper = await app.store.create({ title: `${sentence(index, 9)} ${index}`, authors: 'Ada Lovelace and Grace Hopper and Alan Turing', year: String(2018 + (index % 9)), abstract: `${sentence(index, 180)}.`, arxiv: `2401.${String(10000 + index)}`, folders: [['SR', 'Diffusion', 'Kernel'][index % 3]] });
    ids.push(paper.id);
  }
  app.paperAssistant.data.sessions ??= {};
  for (const id of ids.slice(0, 225)) app.paperAssistant.data.sessions[id] = { threadId: '', messages: [], updatedAt: '', pi: { summary: { tldr: sentence(id.length, 45), createdAt: '2026-11-01T00:00:00.000Z' } } };
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const login = await fetch(origin + '/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ username: 'admin', password: 'bench-test-password' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const api = [];
  let bytes = 0;
  for (let run = 0; run < 7; run++) {
    const started = performance.now();
    const body = await (await fetch(origin + '/api/papers', { headers: { Cookie: cookie } })).text();
    api.push(performance.now() - started);
    bytes = Buffer.byteLength(body);
  }
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  const firstVisible = [];
  const render = [];
  for (let run = 0; run < 9; run++) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addCookies([{ name: cookie.split('=')[0], value: cookie.split('=').slice(1).join('='), url: origin }]);
    if (view) await context.addInitScript((choice) => { try { localStorage.setItem('litralib-library-view', choice); } catch {} }, view);
    const page = await context.newPage();
    const started = Date.now();
    await page.goto(origin);
    await page.locator('#paper-list tr[data-paper-id], #paper-cards [data-paper-id]').first().waitFor({ state: 'visible', timeout: 30000 });
    firstVisible.push(Date.now() - started);
    await page.waitForFunction(() => document.querySelectorAll('#paper-list tr[data-paper-id], #paper-cards [data-paper-id]').length >= 100, null, { timeout: 30000 });
    render.push(Date.now() - started);
    await context.close();
  }
  const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
  console.log(JSON.stringify({ papers: 253, view: view || 'default', apiMedianMs: Math.round(median(api)), apiBytes: bytes, firstVisibleMedianMs: median(firstVisible), first100MedianMs: median(render), runs: { api: api.map(Math.round), firstVisible, render } }));
} finally {
  await browser?.close();
  await app.close?.();
  app.server.close();
}

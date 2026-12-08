import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { test, before, after } from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { loadConfig } from '../src/config.mjs';
import { typstReady } from '../src/slides-typst-runner.mjs';
import { renderSlidesTypst } from '../src/slides-typst.mjs';
import { typstFixtures, hostileTitle, cjkTitle, cjkTakeaway } from './fixtures/typst-plans.mjs';
const execute = promisify(execFile);
const MISSING = 'Typst 0.13.1 is not installed: put typst on PATH or set PAPERLIB_TYPST_COMMAND';
let directory, config, fixtures;
const rendered = new Map();
before(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-typst-render-'));
  config = loadConfig({ piSandboxCommand: path.join(directory, 'sandbox'), dataDir: path.join(directory, 'data') });
  await execute('cc', ['-O2', '-Wall', '-Wextra', '-Werror', new URL('../src/pi-sandbox.c', import.meta.url).pathname, '-o', config.piSandboxCommand]);
  fixtures = await typstFixtures();
});
after(async () => { await fs.rm(directory, { recursive: true, force: true }); });

// Each fixture is rendered once; the PDF is kept on disk for pdfinfo / pdftotext.
async function render(name) {
  if (!rendered.has(name)) rendered.set(name, (async () => {
    assert.equal(await typstReady(config), true, MISSING);
    const started = Date.now(), result = await renderSlidesTypst({ ...fixtures[name], createdAt: '2026-12-01T10:00:00Z', config });
    const file = path.join(directory, `${name}.pdf`);
    await fs.writeFile(file, result.pdf);
    return { ...result, file, ms: Date.now() - started };
  })());
  return rendered.get(name);
}
const text = async file => (await execute('pdftotext', [file, '-'], { maxBuffer: 8_000_000 })).stdout.replace(/\s+/g, '');
const NAMES = ['unified', 'cjk-long', 'table-wide', 'figure-wide', 'figure-tall', 'sparse-text', 'equation-jpeg-only', 'every-kind'];

for (const name of NAMES) {
  test(`${name}: renders one 1920x1080 page per slide with one metrics entry each, within the text floors`, async () => {
    const { plan } = fixtures[name], { file, report } = await render(name);
    const { stdout } = await execute('pdfinfo', [file]);
    assert.match(stdout, new RegExp(`Pages:\\s+${plan.length}\\b`));
    assert.match(stdout, /Page size:\s+1920 x 1080 pts/);
    assert.equal(report.length, plan.length);
    assert.deepEqual(report.map(m => m.n), plan.map((_, i) => i));
    for (const [i, m] of report.entries()) {
      assert.equal(m.kind, plan[i].kind, `slide ${i}`);
      for (const key of ['figureShare', 'minText', 'contentFill']) assert.equal(typeof m[key], 'number', `slide ${i} ${key}`);
      for (const key of ['limitedByAspect', 'overflow', 'atMax']) assert.equal(typeof m[key], 'boolean', `slide ${i} ${key}`);
      assert.equal(typeof m.variant, 'string');
      if (name === 'table-wide') { if (!m.overflow) assert.ok(m.minText >= 22, `slide ${i} minText ${m.minText}`); }
      else assert.equal(m.overflow, false, `slide ${i} (${m.kind}/${m.variant}) overflows`);
      if (i > 0) assert.ok(m.minText >= (m.kind === 'results' ? 22 : 24), `slide ${i} (${m.kind}) minText ${m.minText}`);
      if (i && ['unified', 'every-kind'].includes(name)) assert.ok(m.contentFill >= 0.6 || m.atMax, JSON.stringify(m));
      if (m.kind === 'figure') assert.ok(m.figureShare >= 0.55 || m.limitedByAspect, `slide ${i} figure share ${m.figureShare}`);
      if (m.kind === 'results' && m.variant === 'table+figure') assert.ok(m.figureShare >= 0.45 || m.limitedByAspect, `slide ${i} combined share ${m.figureShare}`);
    }
  });
}

test('a table that cannot fit at 22 pt keeps the paper and winning rows and reports overflow', async () => {
  const { plan } = fixtures['table-long'], { file, report } = await render('table-long');
  assert.match((await execute('pdfinfo', [file])).stdout, new RegExp(`Pages:\\s+${plan.length}\\b`));
  const metrics = report[1];
  assert.deepEqual([metrics.variant, metrics.overflow, metrics.minText], ['table', true, 22]);
  const found = await text(file);
  assert.ok(found.includes('Row01restorationmethod'));
  assert.ok(found.includes('Row18restorationmethod'));
  assert.ok(found.includes('Row10restorationmethod'));
  assert.ok(!found.includes('Row17restorationmethod'));
});

test('the unified deck renders in under 5 s', async () => {
  const { ms } = await render('unified');
  assert.ok(ms < 5000, `${ms} ms`);
});

test('figure shapes: the wide and tall figures are limited by aspect and still drawn', async () => {
  for (const name of ['figure-wide', 'figure-tall']) {
    const metrics = (await render(name)).report[1];
    assert.equal(metrics.limitedByAspect, true, name); assert.ok(metrics.figureShare > 0.1, `${name} ${metrics.figureShare}`);
  }
  assert.equal((await render('figure-wide')).report[1].variant, 'figure-below');
  assert.equal((await render('figure-tall')).report[1].variant, 'figure-beside');
});

test('a single short bullet reaches maximum size and reports its natural height', async () => {
  const metrics = (await render('sparse-text')).report[1];
  assert.equal(metrics.variant, 'sparse');
  assert.ok(metrics.contentFill < 0.6 && metrics.atMax, JSON.stringify(metrics));
});

test('the long CJK title is in the PDF text in full', async () => {
  const { file } = await render('cjk-long'), found = await text(file);
  assert.ok(found.includes(cjkTitle), 'content slide title');
  assert.ok(found.includes(fixtures['cjk-long'].plan[0].title), 'cover title');
  // A takeaway longer than two lines at 24 pt is cut at a character with "…"; that is not an overflow.
  assert.ok(found.includes(cjkTakeaway.slice(0, 60)) && !found.includes(cjkTakeaway), 'takeaway is shortened');
  assert.match(found, /…/);
  assert.equal((await render('cjk-long')).report[1].overflow, false);
});

test('a hostile title is drawn as literal text, never evaluated', async () => {
  const { file } = await render('every-kind'), found = await text(file);
  assert.ok(found.includes(hostileTitle.replace(/\s+/g, '')));
  assert.ok(found.includes('$x$*y*#letz=1'));
});

test('every-kind: layouts, combined fallback and source lines', async () => {
  const { file, report } = await render('every-kind'), found = await text(file), byTitle = title => report[fixtures['every-kind'].plan.findIndex(slide => slide.title === title)];
  assert.equal(byTitle('The headline comparison beside its figure').variant, 'table+figure');
  const tooWide = byTitle('A combined table too wide for its figure');
  assert.deepEqual([tooWide.variant, tooWide.figureShare], ['table', 0]);
  assert.equal(byTitle('Ablation of the two components').variant, 'table');
  assert.ok(!found.includes('pagenull'), 'a missing page is left out of the source line');
  assert.ok(found.includes('Source:Figure7/originalpageregion'));
  assert.ok(found.includes('Source:paperpage3/Figure3'));
  assert.equal(report[0].variant, 'cover');
  // The symbols view without a takeaway shows its first bullet there; the walkthrough shows its steps.
  assert.ok((await text((await render('unified')).file)).includes('t=0ispurenoiseandt=1isclean'));
  assert.ok(found.includes('Sampletuniformly.'));
});

test('the report is sorted by n and the PDF starts with %PDF-', async () => {
  const { pdf, report } = await render('unified');
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.deepEqual(report.map(m => m.n), [...report.map(m => m.n)].sort((a, b) => a - b));
});

test('long identifiers wrap within table cells, contribution names and steps', async () => {
  const { file, report } = await render('tokens');
  const { stdout } = await execute('pdftotext', ['-bbox', file, '-']);
  const pages = stdout.split('<page ').slice(2);
  assert.equal(pages.length, 3);
  for (const [i, page] of pages.entries()) {
    const words = [...page.matchAll(/<word xMin="([\d.]+)" yMin="[\d.]+" xMax="([\d.]+)" yMax="[\d.]+">(W+)<\/word>/g)];
    assert.equal(words.map(word => word[3]).join(''), 'W'.repeat(40));
    assert.ok(words.length > 1);
    // The token belongs to the first of four equal table columns or the contribution name column.
    const right = 96 + [1728 / 4, 1728 * .38, (1728 - 3 * 64) / 4][i];
    assert.ok(words.every(word => Number(word[2]) <= right));
    assert.equal(report[i + 1].overflow, false);
  }
});

test('an unreadable equation SVG still produces a Typst deck with its JPEG', async () => {
  const input = structuredClone(fixtures['equation-jpeg-only']);
  const equation = fixtures['equation-jpeg-only'].equations[0];
  input.equations = [{ ...equation, svg: '<svg>truncated' }];
  const { pdf, report } = await renderSlidesTypst({ ...input, config });
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.equal(report.length, input.plan.length);
  assert.ok(report.every(m => !m.overflow));
});

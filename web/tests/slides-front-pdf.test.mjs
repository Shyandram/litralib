import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { thumbnailFixtureJpeg } from './fixtures/thumbnail-jpeg.mjs';
import { renderSlidesPdf, evidenceLayout, layoutEvidence, resultsGeometry } from '../src/slides-pdf.mjs';
import { GeneratedSlidesService } from '../src/generated-slides.mjs';

// Spec 2026-12-01 slides-novelty, task 5: the front slides are drawn, best values are bold,
// and the head-to-head table shares a slide with the image comparison or splits onto two.
const exec = promisify(execFile);
const figure = { page: 7, label: 'Figure 5', caption: 'Figure 5: Visual comparison with state-of-the-art methods.', jpeg: thumbnailFixtureJpeg() };
const cover = { kind: 'cover', title: 'TEASR: one-step real-world super-resolution', bullets: [] };
const contributions = { kind: 'contributions', section: 'Overview', title: 'TEASR adds three parts to one-step diffusion super-resolution', bullets: [], items: [
  { name: 'Self-Adversarial Distillation (SAD)', role: 'Trains the one-step student against its own outputs, so no extra discriminator is needed.' },
  { name: 'Dual-Teacher Consistency (DTC)', role: 'Keeps the student close to two teachers at once, which steadies fine texture.' },
  { name: '', role: 'A timestep-aware refinement that fixes residual artefacts at no extra cost.' },
] };
const novelty = { kind: 'novelty', section: 'Motivation', title: 'Earlier one-step methods trade detail for speed; TEASR keeps both', bullets: [], prior: [
  { name: 'DiT4SR', does: 'Uses a diffusion transformer backbone with many sampling steps.', gap: 'Slow at inference: dozens of steps per image.' },
  { name: 'OSEDiff', does: 'Distils a multi-step model into a single step with VSD.', gap: 'Loses fine texture on real-world inputs.' },
  { name: 'TSD-SR', does: 'Uses target score distillation for one-step SR.', gap: 'Needs a separate discriminator to stay sharp.' },
], thisPaper: 'TEASR distils with its own outputs as adversary and two teachers, keeping detail in one step.' };
const table4 = { context: 'RealSR test set, x4, one-step methods unless stated', columns: ['Method', 'Steps', 'LPIPS ↓', 'MUSIQ ↑'], rows: [
  { cells: ['DiT4SR', '50', '0.3012', '64.12'], sourceQuote: 'DiT4SR 50 0.3012 64.12' },
  { cells: ['OSEDiff', '1', '0.2921', '69.09'], sourceQuote: 'OSEDiff 1 0.2921 69.09' },
  { cells: ['TSD-SR', '1', '0.2743', '71.19'], sourceQuote: 'TSD-SR 1 0.2743 71.19' },
  { cells: ['TEASR (ours)', '1', '0.2542', '70.85'], sourceQuote: 'TEASR 1 0.2542 70.85', self: true },
] };
const table6 = { ...table4, columns: ['Method', 'Steps', 'LPIPS ↓', 'DISTS ↓', 'MUSIQ ↑', 'CLIPIQA ↑'], rows: table4.rows.map((row, i) => ({ ...row, cells: [...row.cells, ['0.2213', '0.2128', '0.2077', '0.1931'][i], ['0.6418', '0.6693', '0.7160', '0.7012'][i]] })) };
const headline = { kind: 'results', role: 'headline', section: 'Evidence', title: 'TEASR has the best LPIPS in one step; TSD-SR keeps a small MUSIQ lead', bullets: ['TEASR is best on LPIPS with one step; TSD-SR is slightly ahead on MUSIQ.'], table: table4, figureIndex: 0, figureNote: 'Look at the window frames: OSEDiff blurs them, TEASR keeps the straight edges.' };
const ablation = { kind: 'results', role: 'ablation', section: 'Evidence', title: 'Each part helps; removing SAD costs the most', bullets: ['Without SAD, LPIPS rises the most.'], table: { context: 'RealSR, x4, ablation', columns: ['Variant', 'LPIPS ↓', 'MUSIQ ↑'], rows: [{ cells: ['w/o SAD', '0.2911', '66.20'], sourceQuote: 'w/o SAD 0.2911 66.20' }, { cells: ['w/o DTC', '0.2704', '68.42'], sourceQuote: 'w/o DTC 0.2704 68.42' }, { cells: ['Full TEASR', '0.2542', '70.85'], sourceQuote: 'Full 0.2542 70.85', self: true }] } };
const text = title => ({ kind: 'text', section: 'Discussion', layout: 'bullets', title, bullets: ['A short, plain, evidence-grounded point.', 'Another point.'], takeaway: 'One implication.' });

const hex = value => Buffer.from(value, 'latin1').toString('hex');
function pageStreams(pdf) {
  const source = pdf.toString('latin1'), streams = [], pattern = /<< \/Filter \/FlateDecode \/Length (\d+) >>\nstream\n/g;
  for (let match; (match = pattern.exec(source));) { const start = match.index + match[0].length; streams.push(zlib.inflateSync(pdf.subarray(start, start + Number(match[1]))).toString('latin1')); }
  return streams;
}
// The font selected for the first drawing of a text value: '/FB' (bold) or '/FR'.
const fontOf = (stream, value) => { const at = stream.indexOf(`<${hex(value)}>`); assert.notEqual(at, -1, value); return stream.slice(0, at).match(/\/F[RB](?=[^/]*$)/)[0]; };
async function pdfText(pdf, run) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-front-pdf-'));
  try { const file = path.join(dir, 'deck.pdf'); await fs.writeFile(file, pdf); return await run(file); }
  finally { await fs.rm(dir, { recursive: true, force: true }); }
}

test('evidenceLayout: a narrow table and a tall enough figure share a slide; otherwise they split', () => {
  assert.equal(evidenceLayout(table4, { width: 800, height: 500 }), 'combined');
  assert.equal(evidenceLayout(table6, { width: 800, height: 500 }), 'split');
  assert.equal(evidenceLayout(table4, { width: 1600, height: 400 }), 'split');
});

test('layoutEvidence splits into two slides and keeps the content limit', () => {
  const plan = [cover, contributions, novelty, { ...headline, table: table6 }, ablation, text('One'), text('Two')];
  const split = layoutEvidence(plan, [figure]);
  assert.equal(split.length, plan.length + 1); assert.ok(split.length - 1 <= 15);
  assert.equal('figureIndex' in split[3], false); assert.equal(split[3].role, 'headline'); assert.equal(split[3].evidenceLayout, undefined);
  assert.deepEqual(split[4], { kind: 'figure', role: 'headline-figure', section: 'Evidence', title: 'What the comparison shows', figureIndex: 0, bullets: [headline.figureNote], context: table6.context });
  assert.deepEqual(split.slice(5), plan.slice(4));
  // A narrow table beside a tall enough figure stays on one slide.
  const combined = layoutEvidence([cover, contributions, novelty, headline, text('One')], [figure]);
  assert.equal(combined.length, 5); assert.equal(combined[3].evidenceLayout, 'combined'); assert.equal(combined[3].figureIndex, 0);
  // A full deck cannot grow past 15 content slides: the evidence shares one slide instead.
  const full = [cover, contributions, novelty, { ...headline, table: table6 }, ...Array.from({ length: 12 }, (_, i) => text(`Slide ${i}`))];
  const capped = layoutEvidence(full, [figure]);
  assert.equal(capped.length, 16); assert.equal(capped[3].evidenceLayout, 'combined');
  assert.doesNotThrow(() => renderSlidesPdf({ plan: capped, figures: [figure], paper: { title: 'TEASR' } }));
  // 15 slides (14 content) still have room for the second evidence slide.
  const room = [cover, contributions, novelty, { ...headline, table: table6 }, ...Array.from({ length: 11 }, (_, i) => text(`Slide ${i}`))];
  assert.equal(room.length, 15); assert.equal(layoutEvidence(room, [figure]).length, 16);
  // Nothing to lay out without a pinned figure.
  const plain = [cover, contributions, { ...headline, figureIndex: undefined }, text('One')];
  assert.deepEqual(layoutEvidence(plain, [figure]), plain);
});

test('a front-slide deck renders', async () => {
  const plan = [cover, contributions, novelty, { ...headline, evidenceLayout: 'combined' }, ablation, text('One'), text('Two')];
  const pdf = renderSlidesPdf({ plan, figures: [figure], paper: { title: 'TEASR' }, createdAt: '2026-12-01' });
  await pdfText(pdf, async file => {
    const words = (await exec('/usr/bin/pdftotext', [file, '-'])).stdout.replace(/\s+/g, ' ');
    for (const expected of ['Self-Adversarial Distillation', 'Falls short:', 'THIS PAPER', 'OSEDiff', 'LPIPS lower', 'MUSIQ higher', contributions.items[2].role, novelty.thisPaper, headline.figureNote]) assert.ok(words.includes(expected), expected);
    assert.match((await exec('/usr/bin/pdfinfo', [file])).stdout, new RegExp(`Pages:\\s+${plan.length}\\b`));
  });
  const streams = pageStreams(pdf);
  // An unnamed contribution shows its role in bold; the combined slide draws the figure, a table-only headline does not.
  assert.match(streams[1], new RegExp(`/FB [\\d.]+ Tf [^<]*<${hex('A timestep-aware')}`));
  assert.match(streams[1], new RegExp(`/FR [\\d.]+ Tf [^<]*<${hex('Trains the')}`));
  assert.match(streams[3], /\/I0 Do/);
  const tableOnly = pageStreams(renderSlidesPdf({ plan: [cover, headline, text('One')], figures: [figure], paper: { title: 'TEASR' } }));
  assert.doesNotMatch(tableOnly[1], /\/I0 Do/);
});

test('best cells are bold', () => {
  const plan = [cover, { ...headline, figureIndex: undefined, figureNote: undefined }, text('One')];
  const [, results] = pageStreams(renderSlidesPdf({ plan, figures: [figure], paper: { title: 'TEASR' } }));
  assert.equal(fontOf(results, '0.2542'), '/FB'); // best LPIPS (lower)
  assert.equal(fontOf(results, '71.19'), '/FB'); // best MUSIQ (higher), held by a rival
  assert.equal(fontOf(results, '0.2921'), '/FR'); assert.equal(fontOf(results, '70.85'), '/FR');
  assert.equal(fontOf(results, 'TSD-SR'), '/FB'); // the method column stays bold
});

test('a figure note under the combined figure is drawn at 10 pt or more, or left out', () => {
  for (const length of [60, 110, 150, 199]) {
    const note = `Look closely ${'at the window frames and edges '.repeat(8)}`.slice(0, length);
    const [, slide] = pageStreams(renderSlidesPdf({ plan: [cover, { ...headline, evidenceLayout: 'combined', figureNote: note }, text('One')], figures: [figure], paper: { title: 'TEASR' } }));
    const sizes = [...slide.matchAll(new RegExp(`/F[RB] ([\\d.]+) Tf [^<]*<${hex('Look closely')}`, 'g'))].map(match => Number(match[1]));
    assert.ok(sizes.every(size => size >= 10), `${length}: ${sizes}`);
    if (length <= 60) assert.equal(sizes.length, 1);
  }
});

test('front slides, tables and the split figure shrink instead of failing at the validator caps', async () => {
  const name = 'N'.repeat(20) + ' Wide Name With Many Capital Words Across The Line ABCDEFGHIJKLMN'.slice(0, 60);
  const role = ('Role words that run long enough to reach the cap of the validator here ').repeat(3).slice(0, 140);
  const capped = { ...contributions, takeaway: 'T'.repeat(30) + ' a takeaway line long enough to need wrapping in the box.', items: Array.from({ length: 4 }, () => ({ name: name.slice(0, 80), role })) };
  const said = 'Words that reach the hundred and ten character cap for what the prior method does and why '.repeat(2).slice(0, 110);
  const wide = { ...novelty, takeaway: 'A takeaway too.', prior: Array.from({ length: 3 }, () => ({ name: name.slice(0, 80), does: said, gap: said })), thisPaper: 'What this paper does differently, written out until it reaches the validator cap of one hundred and sixty chars.. '.repeat(2).slice(0, 160) };
  const cell = 'Cell text that is as long as the table validator allows, 65 chars'.slice(0, 65);
  const huge = { context: 'C'.repeat(160), columns: Array.from({ length: 6 }, () => cell), rows: Array.from({ length: 5 }, (_, i) => ({ cells: Array.from({ length: 6 }, () => cell), sourceQuote: 'q', ...(i ? {} : { self: true }) })) };
  const results = { ...headline, table: huge, bullets: ['R'.repeat(139)], figureNote: 'F'.repeat(200), takeaway: 'A takeaway.' };
  // Combined only when the table fits legibly beside the figure; at the caps it falls back to full width, and nothing overlaps.
  const narrow = { ...huge, columns: huge.columns.slice(0, 4), rows: huge.rows.map(row => ({ ...row, cells: row.cells.slice(0, 4) })) };
  for (const capped of [results, { ...results, table: narrow }]) {
    assert.equal(evidenceLayout(capped.table, { width: 800, height: 500 }, capped), 'split');
    assert.equal(layoutEvidence([cover, contributions, capped, text('One')], [figure])[3].role, 'headline-figure');
    const geometry = resultsGeometry({ ...capped, evidenceLayout: 'combined' }, true);
    assert.equal(geometry.combined, false);
    assert.ok(geometry.tableBottom <= geometry.readingTop && geometry.readingBottom <= geometry.bottom, JSON.stringify(geometry));
  }
  const realistic = resultsGeometry({ ...headline, takeaway: 'A takeaway.', evidenceLayout: 'combined' }, true);
  assert.equal(realistic.combined, true); assert.ok(realistic.table.size >= 11);
  assert.ok(realistic.tableBottom <= realistic.readingTop && realistic.readingBottom <= realistic.bottom, JSON.stringify(realistic));
  assert.equal(evidenceLayout(table4, { width: 800, height: 500 }, { ...headline, takeaway: 'A takeaway.' }), 'combined');
  const plan = [cover, capped, wide, { ...results, evidenceLayout: 'combined' }, { ...results, figureIndex: undefined }, { kind: 'figure', role: 'headline-figure', section: 'Evidence', title: results.title, figureIndex: 0, bullets: [results.figureNote], context: huge.context }, text('One')];
  const pdf = renderSlidesPdf({ plan, figures: [figure], paper: { title: 'TEASR' } });
  await pdfText(pdf, async file => assert.match((await exec('/usr/bin/pdfinfo', [file])).stdout, new RegExp(`Pages:\\s+${plan.length}\\b`)));
});

test('generation lays out the head-to-head evidence before drawing the deck', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-front-generate-'));
  try {
    await fs.writeFile(path.join(dir, 'paper.pdf'), '%PDF-1.4 fixture');
    const paper = { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', title: 'TEASR', pdf: { storedName: 'paper.pdf' } }, summary = { tldr: 'One-step SR.' };
    const assistant = { data: { sessions: { [paper.id]: { pi: { summary } } } }, persist: async () => {} };
    const rows = table6.rows.map(row => ({ ...row, sourceQuote: row.cells.join(' ') }));
    const text = `Table 1: Comparison with state-of-the-art methods on RealSR.\n${rows.map(row => row.sourceQuote).join('\n')}\nWe propose Self-Adversarial Distillation (SAD) for one-step training.`;
    const reply = { slides: [
      { kind: 'contributions', title: contributions.title, items: [{ name: 'Self-Adversarial Distillation (SAD)', role: 'Trains the student against itself.', sourceQuote: 'We propose Self-Adversarial Distillation (SAD) for one-step training.' }, { name: '', role: 'A cheaper refinement step.' }] },
      { kind: 'results', role: 'headline', title: headline.title, bullets: headline.bullets, figureNote: headline.figureNote, table: { ...table6, rows } },
      { kind: 'figure', title: 'The architecture', figureIndex: 0, bullets: ['Read it from left to right.'] },
    ] };
    const figures = [{ page: 2, label: 'Figure 1', caption: 'Overview of TEASR.', jpeg: thumbnailFixtureJpeg() }, { ...figure, role: 'comparison' }];
    const service = new GeneratedSlidesService({ pdfDir: dir }, assistant, { getPaper: () => paper, authorize: () => true, usage: { update: async () => {}, markCallStarted: async () => {} }, figureReader: async () => ({ figures, text }), runner: async () => ({ answer: JSON.stringify(reply), provider: 'test', model: 'test' }) });
    const job = { id: 'job', accountId: 'a', controller: new AbortController(), epoch: 0 };
    await service.execute(job, paper, summary);
    assert.equal(job.status, 'completed', job.error);
    const manifest = assistant.data.sessions[paper.id].pi.generatedSlides;
    assert.deepEqual(manifest.plan.map(slide => slide.role || slide.kind), ['cover', 'contributions', 'headline', 'headline-figure', 'figure']);
    assert.equal(manifest.plan[3].figureIndex, 1); assert.equal(manifest.slideCount, 5);
    assert.match((await exec('/usr/bin/pdfinfo', [path.join(dir, manifest.storedName)])).stdout, /Pages:\s+5\b/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

// A headline table the model mispaired is rejected; the log says which check failed, with paper data only.
test('generation logs why a headline table was rejected, without the source text or credentials', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-front-warn-'));
  const warns = [], warn = console.warn;
  console.warn = (...args) => warns.push(args.join(' '));
  try {
    await fs.writeFile(path.join(dir, 'paper.pdf'), '%PDF-1.4 fixture');
    const paper = { id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', title: 'TEASR', pdf: { storedName: 'paper.pdf' } }, summary = { tldr: 'One-step SR.' };
    const assistant = { data: { sessions: { [paper.id]: { pi: { summary } } } }, persist: async () => {} };
    const text = ['Table 1: Comparison with state-of-the-art methods on RealSR.', 'Methods Step(s) LPIPS↓', 'RealSR', 'OSEDiff', 'TSD-SR', 'TEASR', '1', '1', '1', '0.2921', '0.2743', '0.2542', 'We propose Self-Adversarial Distillation (SAD) for one-step training.', 'We also add Dual-Teacher Consistency (DTC) to steady fine texture.'].join('\n');
    // Two rivals' LPIPS swapped: each row is in the source alone, the columns are not.
    const rows = [{ cells: ['OSEDiff', '1', '0.2743'] }, { cells: ['TSD-SR', '1', '0.2921'] }, { cells: ['TEASR', '1', '0.2542'], self: true }];
    const reply = { slides: [
      { kind: 'contributions', title: contributions.title, items: [{ name: 'Self-Adversarial Distillation (SAD)', role: 'Trains the student against itself.', sourceQuote: 'We propose Self-Adversarial Distillation (SAD) for one-step training.' }, { name: 'Dual-Teacher Consistency (DTC)', role: 'Keeps the student close to two teachers.', sourceQuote: 'We also add Dual-Teacher Consistency (DTC) to steady fine texture.' }] },
      { kind: 'results', role: 'headline', title: headline.title, bullets: ['TEASR is best on LPIPS.'], figureNote: headline.figureNote, table: { context: 'RealSR', columns: ['Method', 'Steps', 'LPIPS lower better'], rows } },
      { kind: 'figure', title: 'The architecture', figureIndex: 0, bullets: ['Read it from left to right.'] },
    ] };
    const figures = [{ page: 2, label: 'Figure 1', caption: 'Overview of TEASR.', jpeg: thumbnailFixtureJpeg() }, { ...figure, role: 'comparison' }];
    const service = new GeneratedSlidesService({ pdfDir: dir }, assistant, { getPaper: () => paper, authorize: () => true, usage: { update: async () => {}, markCallStarted: async () => {} }, figureReader: async () => ({ figures, text }), runner: async () => ({ answer: JSON.stringify(reply), provider: 'test', model: 'fixture-model' }) });
    const job = { id: 'job', accountId: 'a', controller: new AbortController(), epoch: 0 };
    await service.execute(job, paper, summary);
    assert.equal(job.status, 'completed', job.error);
    assert.equal(warns.length, 2, warns.join('\n'));
    assert.equal(warns[1], `slides: typst fallback for paper ${paper.id}: TYPST_UNAVAILABLE`);
    assert.match(warns[0], /^slides: headline table rejected for paper bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb \(fixture-model\): joint region check failed; rows: OSEDiff quote✗ region✓, TSD-SR quote✗ region✓, TEASR quote✗ region✓; columns: Method, Steps, LPIPS lower better$/);
    assert.ok(warns[0].length <= 1500);
    assert.doesNotMatch(warns[0], /We propose|Table 1:|0\.2921/);
  } finally { console.warn = warn; await fs.rm(dir, { recursive: true, force: true }); }
});

test('a prior method without a stated gap gets no empty "Falls short:" label', () => {
  const plan = [cover, { ...novelty, prior: [{ ...novelty.prior[0], gap: '' }, novelty.prior[1]] }, text('One')];
  const [, slide] = pageStreams(renderSlidesPdf({ plan, figures: [figure], paper: { title: 'TEASR' } }));
  assert.equal(slide.split(`<${hex('Falls short:')}`).length - 1, 1);
});

// Final fix F8: the split slide's image comparison uses the content height; nothing drawn overlaps it.
// The renderer never decodes the JPEG, so a fixture with rewritten SOF dimensions stands in for real figure sizes.
const sized = (width, height) => {
  const jpeg = Buffer.from(thumbnailFixtureJpeg());
  for (let at = 2; at < jpeg.length - 9; at++) if (jpeg[at] === 0xff && jpeg[at + 1] === 0xc0) { jpeg.writeUInt16BE(height, at + 5); jpeg.writeUInt16BE(width, at + 7); return jpeg; }
  throw new Error('no SOF0');
};
function splitFigureSlide(size, extra = {}) {
  const slide = { kind: 'figure', role: 'headline-figure', section: 'Evidence', title: 'TEASR leads on perceptual scores but not every fidelity score', figureIndex: 0, bullets: ['Compare TEASR-s1 against SUPIR-s50, OSEDiff-s1 and TSD-SR-s1 on texture naturalness; then see how TEASR improves from 1 to 30 steps.'], context: 'RealSR, x4 super-resolution; TEASR here uses 1 step; metrics from Table 1', ...extra };
  const [, stream] = pageStreams(renderSlidesPdf({ plan: [cover, slide, text('One')], figures: [{ ...figure, jpeg: sized(...size) }], paper: { title: 'TEASR' } }));
  const [, w, h, x, y] = stream.match(/q ([\d.]+) 0 0 ([\d.]+) ([\d.]+) ([\d.]+) cm \/I0 Do Q/).map(Number);
  const image = { left: x, right: x + w, top: 540 - y - h, bottom: 540 - y, height: h };
  // Every text line, taken to run from its start to the right margin.
  const texts = [...stream.matchAll(/\/F[RB] ([\d.]+) Tf 1 0 0 1 ([\d.]+) ([\d.]+) Tm <([0-9a-f]*)>/g)].map(([, size, tx, ty, hexText]) => ({ text: Buffer.from(hexText, 'hex').toString('latin1'), left: Number(tx), top: 540 - Number(ty) - Number(size) * .8, bottom: 540 - Number(ty) + Number(size) * .25 }));
  const overlaps = texts.filter(item => item.left < image.right && item.top < image.bottom && item.bottom > image.top);
  return { image, texts, overlaps };
}

test('the split image comparison fills the content height without overlap', () => {
  // TEASR's Figure 3 crop (721 x 544): the live run drew it about 231 pt tall.
  const teasr = splitFigureSlide([721, 544]);
  assert.deepEqual(teasr.overlaps, []);
  assert.ok(teasr.image.height >= 290, `image ${teasr.image.height.toFixed(1)} pt tall`);
  assert.ok(teasr.image.top >= 150 && teasr.image.bottom <= 482, JSON.stringify(teasr.image));
  for (const expected of ['WHAT TO LOOK AT', 'Compare TEASR', 'RealSR, x4']) assert.ok(teasr.texts.some(item => item.text.startsWith(expected)), expected);
  assert.ok(teasr.texts.some(item => item.text.startsWith('Source: paper page 7')));
  // A wide figure keeps the note underneath and still uses the full width.
  const wide = splitFigureSlide([1800, 500]);
  assert.deepEqual(wide.overlaps, []);
  assert.ok(wide.image.right - wide.image.left >= 850, JSON.stringify(wide.image));
  const label = wide.texts.find(item => item.text === 'WHAT TO LOOK AT');
  assert.ok(label.top >= wide.image.bottom, JSON.stringify({ label, image: wide.image }));
  // A takeaway and a long note at the validator caps still leave everything apart.
  for (const size of [[721, 544], [1800, 500], [300, 900]]) {
    const capped = splitFigureSlide(size, { takeaway: 'A takeaway line.', bullets: ['F'.repeat(40) + ' look here '.repeat(14)], context: 'C '.repeat(80) });
    assert.deepEqual(capped.overlaps, [], String(size));
    assert.ok(capped.image.bottom <= 437, `${size}: ${JSON.stringify(capped.image)}`);
  }
});

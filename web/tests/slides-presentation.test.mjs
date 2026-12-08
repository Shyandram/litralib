import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { teachingPromptCases } from './fixtures/teaching-prompt-cases.mjs';
import { readerSlidesPlan } from './fixtures/reader-pdf.mjs';
import { parseSlidesPlan, normalizeGeneratedSlides, slideTable, SLIDES_TEMPLATE_VERSION } from '../src/generated-slides-state.mjs';
import { slidesPrompt } from '../src/slides-prompt.mjs';
import { fitSlideText, renderSlidesPdf } from '../src/slides-pdf.mjs';

// Deterministic contract cases, not a measurement of live model teaching quality.
const figures = [{ page: 1 }, { page: 2 }];
for (const sample of teachingPromptCases) test(`Presentation contract: ${sample.name}`, () => {
  const raw = JSON.parse(readerSlidesPlan());
  raw.slides[0].speakerNotes = `${sample.task} ${sample.mechanism} ${sample.result}`;
  const source = 'Baseline 75.0. Proposed 80.0.';
  // Spec 2026-12-01 slides-novelty, per-row rule: a grounded table needs this paper's row, so Proposed is self.
  raw.slides.push({ kind: 'results', section: 'Evidence', title: 'Compare measured performance under the same conditions', bullets: ['Interpretation is limited to this synthetic comparison.'], table: { context: 'Synthetic fixture, not a real benchmark', columns: ['System', 'Accuracy (%) — higher is better'], rows: [{ cells: ['Baseline', '75.0'], sourceQuote: 'Baseline 75.0.' }, { cells: ['Proposed', '80.0'], sourceQuote: 'Proposed 80.0.', self: true }] } });
  const plan = parseSlidesPlan(JSON.stringify(raw), {}, figures, { sourceText: source });
  assert.equal(plan[1].speakerNotes, raw.slides[0].speakerNotes);
  // Spec 2026-12-01 slides-novelty: the results slide is promoted to the headline and leads after contributions.
  assert.deepEqual(plan.find(slide => slide.role === 'headline').table, raw.slides.at(-1).table);
  const prompt = slidesPrompt({ savedInsights: { method: [sample.mechanism] }, originalPaperText: source }, 2);
  assert.match(prompt, /speakerNotes/); assert.match(prompt, /assertion/); assert.match(prompt, /sourceQuote/);
  assert.match(prompt, /training.*inference/); assert.match(prompt, /no measured results/i);
});

test('Result tables cannot invent or alter source cells and require original text', () => {
  const raw = JSON.parse(readerSlidesPlan());
  // Spec 2026-12-01 slides-novelty, per-row rule: a grounded table needs this paper's row, so Proposed is self.
  const table = { context: 'Fixture', columns: ['System', 'Score'], rows: [{ cells: ['Baseline', '75'], sourceQuote: 'Baseline 75' }, { cells: ['Proposed', '80'], sourceQuote: 'Proposed 80', self: true }] };
  raw.slides.push({ kind: 'results', title: 'Reported scores', bullets: ['Only the supplied comparison is supported.'], table });
  // An ungrounded table never reaches a slide; the rest of the deck is kept.
  const hasResults = options => parseSlidesPlan(JSON.stringify(raw), {}, figures, options).some(slide => slide.kind === 'results');
  assert.equal(hasResults(), false);
  assert.throws(() => slideTable(table, ''), /table.*source/i);
  table.rows[1].cells[1] = '99';
  assert.equal(hasResults({ sourceText: 'Baseline 75 Proposed 80' }), false);
  assert.throws(() => slideTable(table, 'Baseline 75 Proposed 80'), /table.*source/i);
  table.rows[1].cells[1] = '80';
  // Column-by-column PDF text has no row quote; every cell must still occur verbatim in one table region.
  assert.equal(slideTable(table, 'Method\nBaseline\nProposed\nScore\n75\n80\nTable 1.').verification, 'table-region');
  assert.equal(slideTable(table, 'Baseline 75 Proposed 80').verification, undefined);
  const unquoted = { ...table, rows: table.rows.map(row => ({ ...row, sourceQuote: row.cells.join(' | ') })) };
  assert.throws(() => slideTable(unquoted, `Method Baseline 75 ${'unrelated text '.repeat(500)} Proposed 80`), /table.*source/i);
  assert.doesNotThrow(() => parseSlidesPlan(JSON.stringify(raw), {}, figures, { sourceText: 'Introduction '.repeat(3000) + 'Baseline 75 Proposed 80' }));
});

test('Extra results interpretations move into bounded presenter notes without dropping claims or weakening source checks', () => {
  // Spec 2026-12-01 slides-novelty, per-row rule: a grounded table needs this paper's row, so Proposed is self.
  const table = { context: 'Synthetic fixture', columns: ['System', 'Score'], rows: [{ cells: ['Baseline', '75'], sourceQuote: 'Baseline 75' }, { cells: ['Proposed', '80'], sourceQuote: 'Proposed 80', self: true }] };
  const bullets = ['The comparison supports a bounded improvement.', 'The same protocol is required for comparison.', 'This fixture cannot establish generalization.', 'Check the original experimental conditions.'];
  const raw = JSON.parse(readerSlidesPlan());
  raw.slides.push({ kind: 'results', title: 'Reported scores', bullets: [bullets[0]], speakerNotes: 'Existing presenter explanation.', table });
  // Spec 2026-12-01 slides-novelty: the results slide is promoted to the headline, so it is found by role, not position.
  const headline = slide => slide.role === 'headline';
  for (const count of [1, 2, 3, 4]) {
    raw.slides.at(-1).bullets = bullets.slice(0, count);
    const parsed = parseSlidesPlan(JSON.stringify(raw), {}, figures, { sourceText: 'Baseline 75 Proposed 80' }).find(headline);
    assert.deepEqual(parsed.bullets, [bullets[0]]); assert.deepEqual(parsed.table, table);
    assert.ok(parsed.speakerNotes.startsWith('Existing presenter explanation.'));
    for (const text of bullets.slice(1, count)) assert.ok(parsed.speakerNotes.includes(text));
    if (count === 1) assert.equal(parsed.speakerNotes, 'Existing presenter explanation.');
  }
  raw.slides.at(-1).speakerNotes = undefined;
  assert.ok(parseSlidesPlan(JSON.stringify(raw), {}, figures, { sourceText: 'Baseline 75 Proposed 80' }).find(headline).speakerNotes.includes(bullets[3]));
  assert.equal(parseSlidesPlan(JSON.stringify(raw), {}, figures).some(slide => slide.kind === 'results'), false);
  raw.slides.at(-1).table.rows[1].cells[1] = '99';
  assert.equal(parseSlidesPlan(JSON.stringify(raw), {}, figures, { sourceText: 'Baseline 75 Proposed 80' }).some(slide => slide.kind === 'results'), false);
  raw.slides.at(-1).table.rows[1].cells[1] = '80';
  raw.slides.at(-1).speakerNotes = 'x'.repeat(2600);
  assert.throws(() => parseSlidesPlan(JSON.stringify(raw), {}, figures, { sourceText: 'Baseline 75 Proposed 80' }), /presenter-note limit/);
  raw.slides.at(-1).speakerNotes = '';
  raw.slides.at(-1).bullets = [];
  assert.throws(() => parseSlidesPlan(JSON.stringify(raw), {}, figures, { sourceText: 'Baseline 75 Proposed 80' }), /incomplete slide/);
  raw.slides.at(-1).bullets = [...bullets, 'A fifth point is still invalid.'];
  assert.throws(() => parseSlidesPlan(JSON.stringify(raw), {}, figures, { sourceText: 'Baseline 75 Proposed 80' }), /incomplete slide/);
  const prompt = slidesPrompt({ savedInsights: {} }, 2);
  assert.match(prompt, /For text slides, use 2-3/); assert.match(prompt, /For kind=results, bullets must have exactly one string/);
});

test('Text fitting preserves complete explanations and rejects unreadable overflow rather than ellipsizing', () => {
  for (const length of [80, 140, 220, 300]) {
    const text = ('An operation changes the representation for a reason. '.repeat(10)).slice(0, length);
    const fitted = fitSlideText(text, { width: 400, height: 150, size: 24, minSize: 16 });
    assert.equal(fitted.lines.join(' '), text.trim());
    assert.ok(fitted.size >= 16); assert.ok(fitted.height <= 150);
  }
  assert.throws(() => fitSlideText('word '.repeat(900), { width: 100, height: 30, size: 20, minSize: 16 }), /too much text/i);
});

test('Results PDF retains every numeric cell, and plan/notes survive metadata normalization', async () => {
  const table = { context: 'Synthetic fixture; same evaluation protocol', columns: ['System', 'Accuracy (%) / higher is better'], rows: [{ cells: ['Baseline', '75.0'], sourceQuote: 'Baseline 75.0.' }, { cells: ['Proposed', '80.0'], sourceQuote: 'Proposed 80.0.', self: true }] };
  const content = { kind: 'results', title: 'A controlled comparison supports a specific claim', bullets: ['The synthetic scores do not describe a real paper.'], speakerNotes: 'State the protocol and then explain the bounded comparison.', table };
  const plan = [{ kind: 'cover', title: 'Synthetic table contract', bullets: [] }, content, { kind: 'text', title: 'Interpret only what was measured', bullets: ['Source validation does not establish scientific truth.'], takeaway: 'Do not generalize beyond the stated protocol.' }];
  const pdf = renderSlidesPdf({ plan, figures: [], paper: { title: 'Synthetic table contract' } });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-table-test-'));
  try {
    const file = path.join(dir, 'deck.pdf'); await fs.writeFile(file, pdf);
    const { stdout } = await promisify(execFile)('/usr/bin/pdftotext', ['-layout', file, '-']);
    for (const cell of table.rows.flatMap(row => row.cells)) assert.ok(stdout.includes(cell), cell);
    assert.ok(stdout.includes('Do not generalize beyond the stated protocol.'));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
  const manifest = normalizeGeneratedSlides({ version: 1, templateVersion: SLIDES_TEMPLATE_VERSION, storedName: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa--generated-bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb.pdf', size: pdf.length, slideCount: 3, paperFingerprint: 'a'.repeat(64), summaryFingerprint: 'b'.repeat(64), figures: [{ page: 1 }], plan });
  assert.deepEqual(manifest.plan[1].table, table); assert.equal(manifest.plan[1].speakerNotes, content.speakerNotes);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { displayCell, consistentClaims, slideTable, parseSlidesPlan, SLIDES_TEMPLATE_VERSION } from '../src/generated-slides-state.mjs';
import { layoutEvidence } from '../src/slides-pdf.mjs';
import { thumbnailFixtureJpeg } from './fixtures/thumbnail-jpeg.mjs';

// Spec 2026-12-01 slides-typst, task 2: clean cells, numbers in claims must be on the slide, distinct titles.
test('displayCell cleans extraction noise and keeps clean values', () => {
  assert.equal(displayCell('Separate ?'), 'Separate');
  assert.equal(displayCell('UNIFIED (t dec =-1)'), 'UNIFIED (t dec = −1)');
  assert.equal(displayCell('OSEDiff†'), 'OSEDiff');
  assert.equal(displayCell('*TEASR*'), 'TEASR');
  assert.equal(displayCell('0.2542 '), '0.2542');
  assert.equal(displayCell('SD-Turbo ( 1 step )'), 'SD-Turbo (1 step)');
  assert.equal(displayCell('a = b'), 'a = b');
  assert.equal(displayCell('−0.12'), '−0.12');
  for (const value of ['Separate ?', 'UNIFIED (t dec =-1)', 'OSEDiff†', '*TEASR*', 'SD-Turbo ( 1 step )', '-0.12', '?', '†']) assert.equal(displayCell(displayCell(value)), displayCell(value));
  assert.equal(displayCell('?'), '?');
});

const source = 'Table 1. Comparison. Method Steps FID Separate ? 1 2.08 TEASR 1 2.23 Fig. 2 shows sizes. Error fell by 12 percent on 4 datasets.';
const tableInput = () => ({ context: 'Base', columns: ['Method', 'Steps', 'FID lower'], rows: [
  { cells: ['Separate ?', '1', '2.08'], sourceQuote: 'Separate ? 1 2.08' },
  { cells: ['TEASR', '1', '2.23'], sourceQuote: 'TEASR 1 2.23', self: true },
] });

test('table cells and headings are cleaned after grounding, which still works on the raw text', () => {
  const table = slideTable(tableInput(), source);
  assert.equal(table.rows.length, 2);
  assert.equal(table.rows[0].cells[0], 'Separate');
  assert.equal(table.rows[0].sourceQuote, 'Separate ? 1 2.08');
  assert.deepEqual(table.columns, ['Method', 'Steps', 'FID lower']);
  assert.equal(slideTable({ ...tableInput(), columns: ['Method*', 'Steps', 'FID † lower'] }, source).columns[2], 'FID lower');
});

const figures = [{ page: 1, label: 'Figure 1', caption: 'Fig. 1: Qualitative comparison at 4 sizes' }, { page: 2, label: 'Figure 2', caption: 'Fig. 2: Overview' }];
const results = (extra = {}) => ({ kind: 'results', title: 'Results', section: 'Evidence', layout: 'bullets', takeaway: '', speakerNotes: '', bullets: ['2.08 vs 2.23 on the base size.'], table: slideTable(tableInput(), source), ...extra });
const textSlide = (extra = {}) => ({ kind: 'text', title: 'Method', section: 'Method', layout: 'bullets', bullets: ['A point.'], takeaway: '', speakerNotes: '', ...extra });
const claims = slides => consistentClaims(slides, { figures, sourceText: source });

test('a results reading with a number that is not on the slide is replaced; one on the slide is kept', () => {
  assert.deepEqual(claims([results({ bullets: ['Worse at the smallest size (1.75 vs 1.27).'] })])[0].bullets, ['Bold marks the best value in each column.']);
  // With no best cell to bold (no heading says which way is better) the replacement does not mention bold.
  const plain = results({ bullets: ['Worse at 1.75 vs 1.27.'] }); plain.table = { ...plain.table, columns: ['Method', 'Steps', 'FID'] };
  assert.deepEqual(claims([plain])[0].bullets, ['Values as reported in the paper.']);
  assert.deepEqual(claims([results({ bullets: ['Better at 2.08 vs 2.23.'] })])[0].bullets, ['Better at 2.08 vs 2.23.']);
  // The context, headings and the pinned figure's caption count as evidence.
  assert.deepEqual(claims([results({ figureIndex: 0, bullets: ['At 4 sizes, the base 2.08 holds.'], figureNote: 'Fig. 1 shows 4 sizes.' })])[0].bullets, ['At 4 sizes, the base 2.08 holds.']);
  // A source number that is not on the slide is not enough for a reading.
  assert.deepEqual(claims([results({ bullets: ['Error fell by 12 percent.'] })])[0].bullets, ['Bold marks the best value in each column.']);
});

test('claim numbers are standalone: digits inside names are ignored', () => {
  const note = figureNote => claims([results({ figureIndex: 0, figureNote })])[0].figureNote;
  const capNote = 'Fig. 1: Qualitative comparison at 4 sizes and 40 steps';
  const withCaption = [{ page: 1, label: 'Figure 1', caption: capNote }];
  const kept = value => consistentClaims([results({ figureIndex: 0, figureNote: value })], { figures: withCaption, sourceText: source })[0].figureNote;
  assert.equal(kept('DiT4SR needs 40 steps'), 'DiT4SR needs 40 steps');
  assert.equal(note('DiT4SR is slower'), 'DiT4SR is slower');
  assert.equal(note('ImageNet-1K, QM9, 6B, 256x256, x4 and t1'), 'ImageNet-1K, QM9, 6B, 256x256, x4 and t1');
  assert.equal(kept('DiT4SR needs 41 steps'), capNote);
  assert.equal(note('A 47% gain'), figures[0].caption);
  assert.equal(note('Figure 7 shows it'), figures[0].caption);
  assert.equal(claims([textSlide({ takeaway: 'Trained on ImageNet-1K' })])[0].takeaway, 'Trained on ImageNet-1K');
  assert.equal(claims([textSlide({ takeaway: 'Trained on ImageNet-1K for 99 epochs' })])[0].takeaway, '');
  assert.equal(claims([textSlide({ title: 'DiT4SR at 256x256' })])[0].title, 'DiT4SR at 256x256');
  assert.equal(claims([textSlide({ title: 'DiT4SR at 256x256' })])[0].title, 'DiT4SR at 256x256');
  assert.equal(claims([textSlide({ takeaway: 'Needs 6B parameters and 1K steps' })])[0].takeaway, 'Needs 6B parameters and 1K steps');
});

test('multipliers are claims: 3x, 47x and 2.5\u00d7 need to be in the source', () => {
  assert.equal(claims([textSlide({ title: 'A 3x speedup' })])[0].title, 'Key point');
  assert.equal(claims([textSlide({ title: 'A 3x speedup', takeaway: 'Runs faster at every size' })])[0].title, 'Runs faster at every size');
  assert.equal(claims([textSlide({ takeaway: 'Runs 47x faster' })])[0].takeaway, '');
  assert.equal(claims([textSlide({ takeaway: 'Runs 2.5\u00d7 faster' })])[0].takeaway, '');
  assert.equal(claims([results({ bullets: ['It is 31x faster than the base 2.08.'] })])[0].bullets[0], 'Bold marks the best value in each column.');
  // Present in the source (12 and 4 are), a multiplier is kept; names with digits stay ignored.
  assert.equal(claims([textSlide({ title: 'A 12x speedup on 4x data' })])[0].title, 'A 12x speedup on 4x data');
  assert.equal(claims([textSlide({ takeaway: 'Faster than DiT4SR at 256x256' })])[0].takeaway, 'Faster than DiT4SR at 256x256');
});

test('a figure slide title may cite its own caption', () => {
  const fig = title => ({ kind: 'figure', title, section: 'Evidence', layout: 'bullets', figureIndex: 0, bullets: ['x'], takeaway: '', speakerNotes: '' });
  assert.equal(claims([fig('Figure 1 shows 4 sizes')])[0].title, 'Figure 1 shows 4 sizes');
  assert.equal(claims([fig('Figure 9 shows it')])[0].title, 'What the figure shows');
  assert.equal(claims([textSlide({ title: 'Figure 99 shows it' })])[0].title, 'Key point');
});

test('a takeaway becomes the title only when its numbers are in the source; context counts only for source numbers', () => {
  const slide = results({ title: 'Cuts error by 47%', takeaway: 'Holds at 99 steps', bullets: ['2.08 vs 2.23.'] });
  slide.table = { ...slide.table, context: 'Base, 99 steps' };
  const [checked] = claims([slide]);
  assert.equal(checked.takeaway, '');
  assert.equal(checked.title, 'Results');
  // Present in the figure caption only: kept as a takeaway on the figure slide but not promoted unless the title may cite it.
  const fig = { kind: 'figure', title: 'Cuts error by 47%', section: 'Evidence', layout: 'bullets', figureIndex: 0, bullets: ['x'], takeaway: 'Holds at 4 sizes', speakerNotes: '' };
  assert.equal(claims([fig])[0].title, 'Holds at 4 sizes');
  // On a results slide the caption makes the takeaway valid, but a title is checked against the source: 4 is not in it.
  const onlyCaption = results({ figureIndex: 0, title: 'Cuts error by 47%', takeaway: 'Holds at 4 sizes' });
  const noFour = consistentClaims([onlyCaption], { figures, sourceText: 'Table 1. 2.08 and 2.23.' })[0];
  assert.equal(noFour.takeaway, 'Holds at 4 sizes');
  assert.equal(noFour.title, 'Results');
  // A context number that is also in the source counts; one that is not does not.
  const ctx = results({ bullets: ['Holds at 99.'] }); ctx.table = { ...ctx.table, context: 'Base, 99 steps' };
  assert.deepEqual(consistentClaims([ctx], { figures, sourceText: 'Base 99 steps and 2.08 2.23' })[0].bullets, ['Holds at 99.']);
  assert.deepEqual(claims([ctx])[0].bullets, ['Bold marks the best value in each column.']);
});

test('fallback titles never repeat the previous slide\'s title', () => {
  const out = claims([textSlide({ title: 'Gains 47 points' }), textSlide({ title: 'Gains 48 points' }), textSlide({ title: 'Method' }), textSlide({ title: 'Gains 49 points' })]);
  assert.deepEqual(out.map(slide => slide.title), ['Key point', 'Key point (continued)', 'Method', 'Key point']);
});

test('takeaways are checked against the slide evidence', () => {
  const fig = (takeaway, figureIndex = 1) => ({ kind: 'figure', title: 'Overview', section: 'Evidence', layout: 'bullets', figureIndex, bullets: ['What it shows.'], takeaway, speakerNotes: '' });
  assert.equal(claims([fig('Cuts error by 12 percent')])[0].takeaway, '');
  assert.equal(claims([fig('Spans 4 sizes', 0)])[0].takeaway, 'Spans 4 sizes');
  assert.equal(claims([textSlide({ takeaway: 'Error fell by 12 percent' })])[0].takeaway, 'Error fell by 12 percent');
  assert.equal(claims([textSlide({ takeaway: 'Error fell by 99 percent' })])[0].takeaway, '');
  assert.equal(claims([results({ takeaway: 'Gap of 0.15 here' })])[0].takeaway, '');
  assert.equal(claims([results({ takeaway: 'Base is 2.23 for TEASR' })])[0].takeaway, 'Base is 2.23 for TEASR');
  assert.equal(claims([{ kind: 'diagram', title: 'Flow', bullets: ['x'], takeaway: 'Three of 77 parts' }])[0].takeaway, '');
});

test('a title with a number that is not in the source becomes the takeaway or the kind default', () => {
  assert.equal(claims([textSlide({ title: 'Cuts error by 47%', takeaway: 'Error drops at every size' })])[0].title, 'Error drops at every size');
  assert.equal(claims([textSlide({ title: 'Cuts error by 47%' })])[0].title, 'Key point');
  assert.equal(claims([textSlide({ title: 'Cuts error by 12%' })])[0].title, 'Cuts error by 12%');
  const defaults = { text: 'Key point', figure: 'What the figure shows', results: 'Results', diagram: 'How it works', equation: 'The key equation', contributions: 'What this paper adds', novelty: 'Earlier work vs this paper' };
  for (const [kind, title] of Object.entries(defaults)) assert.equal(claims([{ kind, title: 'Gains 47 points', bullets: [], takeaway: '' }])[0].title, title, kind);
  // A takeaway that was removed for its numbers cannot become the title.
  assert.equal(claims([textSlide({ title: 'Cuts error by 47%', takeaway: 'Down 88 percent' })])[0].title, 'Key point');
});

test('a figure note with a number not in the caption or table is replaced by the caption', () => {
  const caption = figures[0].caption.slice(0, 160);
  assert.equal(claims([results({ figureIndex: 0, figureNote: 'A 31 percent speedup' })])[0].figureNote, caption);
  assert.equal(claims([results({ figureIndex: 0, figureNote: 'Sizes 4 and 2.08' })])[0].figureNote, 'Sizes 4 and 2.08');
});

test('parseSlidesPlan applies the claim rules and cleans the table', () => {
  const src = [
    'We propose TEASR. In summary, our contributions are: we add part one for speed.',
    'Table 1. Comparison. Method Steps FID Separate ? 1 2.08 TEASR 1 2.23',
  ].join('\n');
  const figs = [{ page: 1, label: 'Figure 1', role: 'comparison', caption: 'Fig. 1: Comparison' }, { page: 2, label: 'Figure 2', role: '', caption: 'Fig. 2: Overview' }];
  const slides = [
    { kind: 'contributions', title: 'What this paper adds', items: [{ name: '', role: 'Adds speed.' }, { name: '', role: 'Adds quality.' }] },
    { kind: 'results', role: 'headline', title: 'TEASR wins by 47%', bullets: ['Worse at 1.75 vs 1.27.'], takeaway: 'It wins', table: tableInput() },
    { kind: 'text', title: 'Method', bullets: ['A point.'] },
    { kind: 'figure', title: 'Overview', figureIndex: 1, bullets: ['The overview.'], takeaway: 'A 3 times gain' },
  ];
  const parsed = parseSlidesPlan(JSON.stringify({ slides }), {}, figs, { sourceText: src });
  const headline = parsed.find(slide => slide.role === 'headline');
  assert.equal(headline.table.rows[0].cells[0], 'Separate');
  assert.deepEqual(headline.bullets, ['Bold marks the best value in each column.']);
  assert.equal(headline.title, 'It wins');
  assert.equal(parsed.find(slide => slide.kind === 'figure' && slide.figureIndex === 1).takeaway, '');
});

test('the headline-figure slide made by a split is titled and titles never repeat in a row', () => {
  const figure = { page: 7, label: 'Figure 5', caption: 'Figure 5: Visual comparison.', jpeg: thumbnailFixtureJpeg() };
  const wide = { context: 'Base', columns: ['Method', 'Steps', 'LPIPS', 'DISTS', 'MUSIQ', 'CLIPIQA'], rows: [
    { cells: ['A', '1', '0.1', '0.2', '0.3', '0.4'], sourceQuote: 'A' }, { cells: ['B', '1', '0.2', '0.3', '0.4', '0.5'], sourceQuote: 'B', self: true }] };
  const headline = { kind: 'results', role: 'headline', section: 'Evidence', title: 'B wins', bullets: ['B is better.'], table: wide, figureIndex: 0, figureNote: 'Visual comparison.' };
  const plan = [{ kind: 'cover', title: 'P', bullets: [] }, { kind: 'text', title: 'One', bullets: ['x'] }, headline, { kind: 'text', title: 'Two', bullets: ['y'] }];
  const split = layoutEvidence(plan, [figure]);
  assert.equal(split.length, plan.length + 1);
  const inserted = split.find(slide => slide.role === 'headline-figure');
  assert.equal(inserted.title, 'What the comparison shows');
  split.slice(1).forEach((slide, i, all) => { if (i) assert.notEqual(slide.title, all[i - 1].title); });
});

test('the slide template version is 8', () => assert.equal(SLIDES_TEMPLATE_VERSION, 8));

test('saved split headline and figure titles remain distinct after claim validation', () => {
  const slides = [{ kind: 'results', title: 'A grounded comparison' }, { kind: 'figure', role: 'headline-figure', title: 'A grounded comparison' }];
  assert.deepEqual(consistentClaims(slides).map(s => s.title), ['A grounded comparison', 'What the comparison shows']);
});

test('numbers next to Chinese prose are grounded while model identifiers are retained', () => {
  const grounded = takeaway => consistentClaims([textSlide({ takeaway })], { sourceText: '提升了12.5%，模型為 DiT4SR。' })[0].takeaway;
  assert.equal(grounded('DiT4SR提高99倍'), '');
  assert.equal(grounded('提升９９．５％'), '');
  assert.equal(grounded('DiT4SR提升１２．５％'), 'DiT4SR提升１２．５％');
});

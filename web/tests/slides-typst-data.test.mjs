import test from 'node:test';
import assert from 'node:assert/strict';
import { slidesDeckData } from '../src/slides-typst.mjs';
import { parseSlidesPlan, bestCells } from '../src/generated-slides-state.mjs';
import { jpegDimensions } from '../src/slides-pdf.mjs';
import { readerSlidesPlan } from './fixtures/reader-pdf.mjs';

// A JPEG header with real dimensions is all jpegDimensions reads.
const jpeg = (width, height) => { const b = Buffer.alloc(24); b.writeUInt16BE(0xffd8, 0); b.writeUInt16BE(0xffc0, 2); b.writeUInt16BE(17, 4); b[6] = 8; b.writeUInt16BE(height, 7); b.writeUInt16BE(width, 9); b[11] = 3; return b; };
const figures = [0, 1, 2].map(i => ({ jpeg: jpeg(600 + i * 10, 300 + i * 5), page: i + 1, label: `Figure ${i + 1}`, caption: `Caption ${i + 1}` }));
const paper = { title: 'Research architecture', titleAbbr: 'RA' };
const fixturePlan = () => parseSlidesPlan(readerSlidesPlan(), paper, figures);
const fileNames = result => new Set(result.files.map(file => file.name));
const referenced = value => Array.isArray(value) ? value.flatMap(referenced) : value && typeof value === 'object' ? Object.entries(value).flatMap(([key, item]) => ['file', 'svg', 'jpg'].includes(key) && typeof item === 'string' ? [item] : referenced(item)) : [];

test('the fixture deck is JSON data, sections skip the cover, and every file field names a file', () => {
  const plan = fixturePlan(), result = slidesDeckData({ plan, figures, paper, createdAt: '2026-12-01T10:00:00Z' });
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), result.data);
  assert.equal(result.data.meta.total, plan.length - 1); assert.equal(result.data.meta.createdAt, '2026-12-01'); assert.equal(result.data.meta.shortTitle, 'RA');
  assert.equal(result.data.slides.length, plan.length); assert.equal(result.data.slides[0].kind, 'cover');
  assert.deepEqual(result.data.sections, ['Overview', 'Motivation', 'Method', 'Evidence', 'Discussion']);
  const names = fileNames(result);
  for (const file of result.files) assert.match(file.name, /^(fig|eq|sym|dia)-\d+(-\d+)?\.(jpg|svg)$/);
  const used = referenced(result.data); assert.ok(used.length >= 2);
  for (const name of used) assert.ok(names.has(name), name);
  const figureSlide = result.data.slides.find(slide => slide.kind === 'figure');
  assert.equal(figureSlide.source, 'Source: paper page 1 / Figure 1 / original page region');
  assert.equal(figureSlide.note, figureSlide.bullets[0]); assert.equal(figureSlide.figure.caption, 'Caption 1');
});

test('figure width and height are the JPEG dimensions', () => {
  const result = slidesDeckData({ plan: fixturePlan(), figures, paper, createdAt: '2026-12-01' });
  for (const slide of result.data.slides.filter(item => item.figure)) {
    const size = jpegDimensions(figures[Number(slide.figure.file.match(/\d+/)[0])].jpeg);
    assert.deepEqual([slide.figure.w, slide.figure.h], [size.width, size.height]);
  }
});

const equationPlan = () => [{ kind: 'cover', title: 'T', bullets: [] }, { kind: 'equation', title: 'The loss', section: 'Method', layout: 'bullets', bullets: ['One line.'], equationIndex: 0, equationView: 'symbols' }, { kind: 'equation', title: 'Again', section: 'Method', layout: 'bullets', bullets: ['Two.'], equationIndex: 1, equationView: 'walkthrough' }];
test('equations carry svg and jpg when both exist, only the jpg otherwise; symbols fall back to text', () => {
  const equations = [
    { latex: 'a=b', reference: 'Eq. 1', svg: '<svg/>', jpeg: jpeg(400, 50), symbols: [{ symbol: 'a', meaning: 'the a', svg: '<svg id="a"/>', jpeg: jpeg(20, 20) }, { symbol: '\\lambda', meaning: 'weight' }, { symbol: 'b', meaning: 'the b', jpeg: jpeg(30, 20) }] },
    { latex: 'c=d', reference: 'Eq. 2', jpeg: jpeg(300, 40), symbols: [] },
  ];
  const result = slidesDeckData({ plan: equationPlan(), figures: [], equations, paper, createdAt: '2026-12-01' });
  const [first, second] = result.data.slides.slice(1).map(slide => slide.equation);
  assert.deepEqual([first.svg, first.jpg, first.w, first.h, first.reference, first.view], ['eq-0.svg', 'eq-0.jpg', 400, 50, 'Eq. 1', 'symbols']);
  assert.deepEqual(first.symbols, [{ svg: 'sym-0-0.svg', jpg: 'sym-0-0.jpg', meaning: 'the a', text: null }, { svg: null, jpg: null, meaning: 'weight', text: '\\lambda' }, { svg: null, jpg: 'sym-0-2.jpg', meaning: 'the b', text: null }]);
  assert.deepEqual([second.svg, second.jpg, second.view], [null, 'eq-1.jpg', 'walkthrough']);
  const names = fileNames(result);
  for (const name of ['eq-0.svg', 'eq-0.jpg', 'eq-1.jpg', 'sym-0-0.svg', 'sym-0-0.jpg', 'sym-0-2.jpg']) assert.ok(names.has(name), name);
  assert.equal(result.files.find(file => file.name === 'eq-0.svg').bytes.toString(), '<svg/>');
  assert.ok(!names.has('eq-1.svg'));
  const svgOnly = slidesDeckData({ plan: equationPlan().slice(0, 2), figures: [], equations: [{ reference: 'E', svg: '<svg/>', symbols: [] }], paper, createdAt: '2026-12-01' });
  assert.deepEqual([svgOnly.data.slides[1].equation.w, svgOnly.data.slides[1].equation.h], [null, null]);
  assert.throws(() => slidesDeckData({ plan: equationPlan().slice(0, 2), equations: [{ reference: 'E', symbols: [] }], paper }), /equation evidence/);
});

test('text stays data: Typst syntax in a title is passed unchanged and no .typ file is produced', () => {
  const plan = fixturePlan(), title = 'Why #import "x" and ] #let a = [ matter';
  plan[1] = { ...plan[1], title }; plan[2] = { ...plan[2], bullets: ['A *bold* _claim_ with $x$ and #raw("y")'] };
  const result = slidesDeckData({ plan, figures, paper, createdAt: '2026-12-01' });
  assert.equal(result.data.slides[1].title, title); assert.equal(result.data.slides[2].bullets[0], 'A *bold* _claim_ with $x$ and #raw("y")');
  assert.ok(!result.files.some(file => /\.typ$/.test(file.name)));
});

test('a results slide gives best cells as pairs, one self row, its figure only when combined, and diagrams are files', () => {
  const table = { context: 'Test on X', columns: ['Method', 'PSNR (higher)', 'LPIPS (lower)'], rows: [{ cells: ['Base', '30.1', '0.20'], sourceQuote: 'q' }, { cells: ['Ours', '31.2', '0.15'], sourceQuote: 'q', self: true }, { cells: ['Other', '29.0', '0.30'] }] };
  const base = { kind: 'results', role: 'headline', title: 'Head to head', section: 'Evidence', layout: 'bullets', bullets: ['Ours wins both.'], table, figureIndex: 1, figureNote: 'Look left' };
  const plan = [{ kind: 'cover', title: 'T', bullets: [] }, { ...base, evidenceLayout: 'combined' }, { ...base, evidenceLayout: undefined, figureIndex: undefined }, { kind: 'diagram', title: 'Flow', section: 'Method', layout: 'bullets', bullets: ['Read it.'], diagramIndex: 0 }];
  const result = slidesDeckData({ plan, figures, diagrams: [jpeg(500, 200)], paper, createdAt: '2026-12-01' });
  const [combined, split, diagram] = result.data.slides.slice(1);
  assert.deepEqual(combined.table.best, [...bestCells(table)].map(key => key.split(':').map(Number)));
  assert.ok(combined.table.best.length >= 2);
  assert.equal(combined.table.rows.filter(row => row.self).length, 1); assert.equal(combined.table.rows[1].self, true);
  assert.equal(combined.figure.file, 'fig-1.jpg'); assert.equal(combined.note, 'Look left'); assert.equal(combined.context, 'Test on X'); assert.match(combined.source, /^Source: paper page 2 \/ Figure 2/);
  assert.equal(split.figure, null); assert.equal(split.source, '');
  assert.deepEqual(diagram.diagram, { file: 'dia-0.jpg', w: 500, h: 200 });
  assert.ok(fileNames(result).has('dia-0.jpg'));
});

test('a headline-figure slide has its context and source', () => {
  const plan = [{ kind: 'cover', title: 'T', bullets: [] }, { kind: 'figure', role: 'headline-figure', title: 'What the comparison shows', section: 'Evidence', layout: 'bullets', bullets: ['Look here.'], context: 'On X', figureIndex: 2 }];
  const slide = slidesDeckData({ plan, figures, paper, createdAt: '2026-12-01' }).data.slides[1];
  assert.equal(slide.context, 'On X'); assert.equal(slide.note, 'Look here.'); assert.equal(slide.source, 'Source: paper page 3 / Figure 3 / original page region');
});

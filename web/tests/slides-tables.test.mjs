import test from 'node:test';
import assert from 'node:assert/strict';
import { slideTable, bestCells, parseSlidesPlan } from '../src/generated-slides-state.mjs';
import { slidesPrompt } from '../src/slides-prompt.mjs';

// Column-by-column extraction order, like TEASR's pdftotext Table 1.
const source = 'Table 1. Quantitative comparison. Method Steps PSNR LPIPS FID OSEDiff 1 25.15 0.2921 123.49 TSD-SR 1 24.81 0.2743 114.45 TEASR 1 24.83 0.2542 103.97';
const columns = ['Method', 'Steps', 'PSNR (dB) higher better', 'LPIPS ↓', 'FID lower'];
const make = (psnr = '24.81') => ({
  context: 'Real-world SR',
  columns,
  rows: [
    // Deliberately non-contiguous quotes: the quote check fails, the region check grounds the row.
    { cells: ['OSEDiff', '1', '25.15', '0.2921', '123.49'], sourceQuote: 'OSEDiff 1 25.15 ... 123.49' },
    { cells: ['TSD-SR', '1', psnr, '0.2743', '114.45'], sourceQuote: 'TSD-SR 1 24.81 ... 114.45' },
    { cells: ['TEASR', '1', '24.83', '0.2542', '103.97'], sourceQuote: 'TEASR 1 24.83 0.2542 103.97', self: true }
  ]
});

test('6 columns are accepted, 7 are not', () => {
  const wide = n => ({ context: '', columns: Array.from({ length: n }, (_, i) => `c${i}`), rows: [{ cells: Array.from({ length: n }, (_, i) => `a${i}`), sourceQuote: 'a' }, { cells: Array.from({ length: n }, (_, i) => `b${i}`), sourceQuote: 'b', self: true }] });
  assert.equal(slideTable(wide(6)).columns.length, 6);
  assert.throws(() => slideTable(wide(7)), /columns/);
});

test('grounded rows keep the self flag only on this paper\'s row, and noncontiguous rows pass by region', () => {
  const table = slideTable(make(), source);
  assert.equal(table.rows.length, 3);
  assert.deepEqual(table.rows.map(row => row.self), [undefined, undefined, true]);
  assert.ok(!('self' in table.rows[0]));
  assert.equal(table.verification, 'table-region');
});

test('a row whose numbers are not in the source is dropped, the rest kept', () => {
  const table = slideTable(make('26.00'), source);
  assert.deepEqual(table.rows.map(row => row.cells[0]), ['OSEDiff', 'TEASR']);
  assert.equal(table.verification, 'table-region');
});

test('this paper\'s row is required', () => {
  const none = make(); none.rows.forEach(row => delete row.self);
  assert.throws(() => slideTable(none, source), /this paper's row/);
  const two = make(); two.rows[0].self = true;
  assert.throws(() => slideTable(two, source), /this paper's row/);
});

// Final fix F7: only the headline and ablation tables need this paper's row.
test('other results tables need two grounded rows but no self row', () => {
  const none = make(); none.rows.forEach(row => delete row.self);
  assert.equal(slideTable(none, source, { requireSelf: false }).rows.length, 3);
  const one = make(); one.rows.forEach(row => delete row.self); one.rows[0].cells[2] = '99.99'; one.rows[1].cells[2] = '98.98';
  assert.throws(() => slideTable(one, source, { requireSelf: false }), /at least two source-grounded rows/);
});

test('the headline infers this paper\'s row only from one "ours" or short-title row', () => {
  const none = () => { const table = make(); table.rows.forEach(row => delete row.self); return table; };
  assert.deepEqual(slideTable(none(), source, { inferSelf: true, shortTitle: 'TeaSR' }).rows.map(row => row.self === true), [false, false, true]);
  const ours = none(); ours.rows[2].cells[0] = 'Ours'; const oursSource = source.replace('TEASR 1', 'Ours 1');
  assert.equal(slideTable(ours, oursSource, { inferSelf: true }).rows[2].self, true);
  const twice = none(); twice.rows[0].cells[0] = 'TEASR';
  assert.throws(() => slideTable(twice, source.replace('OSEDiff 1', 'TEASR 1'), { inferSelf: true, shortTitle: 'TEASR' }), /this paper's row/);
  assert.throws(() => slideTable(none(), source, { inferSelf: true, shortTitle: '' }), /this paper's row/);
  assert.throws(() => slideTable(none(), source), /this paper's row/, 'no inference unless asked');
});

test('a table left with only this paper\'s row fails', () => {
  const table = make(); table.rows[0].cells[2] = '99.99'; table.rows[1].cells[2] = '98.98';
  assert.throws(() => slideTable(table, source), /this paper's row/);
});

test('a value moved to another row fails the joint region check, leaving only quote-grounded rows', () => {
  const table = make(); table.rows[1].cells[4] = '103.97';
  assert.throws(() => slideTable(table, source), /this paper's row/);
});

test('without source text only the structural checks run and self is kept as is', () => {
  const table = make(); table.rows.forEach(row => delete row.self);
  assert.equal(slideTable(table).rows.length, 3);
  assert.equal(slideTable(make()).rows[2].self, true);
});

test('bestCells reads directions and first numbers', () => {
  const table = slideTable(make(), source);
  const best = bestCells(table);
  assert.ok(best.has('0:2')); assert.ok(best.has('2:3')); assert.ok(best.has('2:4'));
  assert.equal(best.size, 3);
  assert.ok([...best].every(key => !key.endsWith(':1') && !key.endsWith(':0')));
  const plain = { columns: ['Method', 'PSNR higher'], rows: [{ cells: ['A', 'n/a'] }, { cells: ['B', '24.83 dB'] }, { cells: ['C', '20.1'] }] };
  assert.deepEqual([...bestCells(plain)], ['1:1']);
  const ties = { columns: ['Method', 'FID lower'], rows: [{ cells: ['A', '3.0'] }, { cells: ['B', '3.0'] }, { cells: ['C', '4.5'] }] };
  assert.deepEqual([...bestCells(ties)].sort(), ['0:1', '1:1']);
});

// Final fix F5: pdftotext's minus sign, thousands separators, whole-word directions, and at least two values.
test('bestCells reads − signs and 1,234 numbers, whole-word directions, and needs two values', () => {
  const delta = { columns: ['Method', 'ΔPSNR higher better'], rows: [{ cells: ['A', '−0.31'] }, { cells: ['B', '+0.12'] }, { cells: ['C', '0.00'] }] };
  assert.deepEqual([...bestCells(delta)], ['1:1']);
  const dash = { columns: ['Method', 'Δ lower'], rows: [{ cells: ['A', '–2.5'] }, { cells: ['B', '1.0'] }] };
  assert.deepEqual([...bestCells(dash)], ['0:1']);
  const thousands = { columns: ['Method', 'Throughput (img/s) higher'], rows: [{ cells: ['A', '1,234'] }, { cells: ['B', '987'] }, { cells: ['C', '1,234,567'] }] };
  assert.deepEqual([...bestCells(thousands)], ['2:1']);
  const followers = { columns: ['Method', 'Followers', 'Highest layer', 'FID ↓'], rows: [{ cells: ['A', '10', '3', '5.0'] }, { cells: ['B', '20', '4', '4.0'] }] };
  assert.deepEqual([...bestCells(followers)], ['1:3']);
  const lone = { columns: ['Method', 'PSNR higher'], rows: [{ cells: ['A', 'n/a'] }, { cells: ['B', '24.1'] }, { cells: ['C', '-'] }] };
  assert.deepEqual([...bestCells(lone)], []);
});

// TEASR's Table 1 as pdftotext lists it: method names first, then each column's values in the same order.
const byColumn = [
  'Table 1: Comparison with state-of-the-art methods on RealSR.',
  'Methods Step(s) Model(s) PSNR↑ SSIM↑ LPIPS↓',
  'RealSR', 'StableSR', 'DiffBIR', 'SUPIR', 'DiT4SR', 'OSEDiff', 'TSD-SR', 'TEASR',
  '200', '50', '50', '40', '1', '1', '1', '1',
  '24.70', '24.75', '25.03', '23.50', '25.15', '24.81', '24.83',
  '0.7085 0.3018', '0.7026 0.3636', '0.6967 0.3578', '0.7052 0.3543', '0.7216 0.2921', '0.7174 0.2743', '0.7148 0.2542',
  'We reach the lowest LPIPS (0.2542) with a single step.'
].join('\n');
const teasrColumns = ['Method', 'Steps', 'PSNR higher better', 'LPIPS lower better'];
const teasrRows = (quote = '') => [
  { cells: ['OSEDiff', '1', '25.15', '0.2921'], sourceQuote: quote },
  { cells: ['TSD-SR', '1', '24.81', '0.2743'], sourceQuote: quote },
  { cells: ['TEASR', '1', '24.83', '0.2542'], sourceQuote: quote, self: true }
];
const teasr = rows => ({ context: 'RealSR', columns: teasrColumns, rows });

test('rows with empty or missing quotes ground through the region check against a column-by-column source', () => {
  for (const rows of [teasrRows(''), teasrRows().map(({ sourceQuote, ...row }) => row), teasrRows('   ')]) {
    const table = slideTable(teasr(rows), byColumn);
    assert.equal(table.rows.length, 3);
    assert.equal(table.verification, 'table-region');
    assert.deepEqual(table.rows.map(row => row.sourceQuote), ['', '', '']);
    assert.equal(table.rows[2].self, true);
  }
});

test('a row with a wrong number and an empty quote is dropped, the other empty-quote rows kept', () => {
  const rows = teasrRows(''); rows[1].cells[3] = '0.2999';
  const table = slideTable(teasr(rows), byColumn);
  assert.deepEqual(table.rows.map(row => row.cells[0]), ['OSEDiff', 'TEASR']);
  assert.equal(table.verification, 'table-region');
});

test('an empty quote still needs the numbers in the source, and a misordered pairing fails the joint check', () => {
  const rows = teasrRows(''); rows[0].cells[3] = '0.2743'; rows[1].cells[3] = '0.2921';
  assert.throws(() => slideTable(teasr(rows), byColumn), /at least one other source-grounded row|at least two/);
});

test('without source text an empty quote is accepted; an overlong or non-string quote is still invalid', () => {
  assert.equal(slideTable(teasr(teasrRows(''))).rows.length, 3);
  assert.equal(slideTable(teasr(teasrRows().map(({ sourceQuote, ...row }) => row))).rows[0].sourceQuote, '');
  assert.throws(() => slideTable(teasr(teasrRows('x'.repeat(2001)))), /invalid source row/);
  assert.throws(() => slideTable(teasr(teasrRows(5))), /invalid source row/);
  const short = teasrRows(''); short[0].cells.pop();
  assert.throws(() => slideTable(teasr(short)), /invalid source row/);
});

// Why a table was rejected: the error carries per-row flags and one overall reason.
const rejection = (input, source = byColumn, options) => { try { slideTable(input, source, options); } catch (error) { return error; } assert.fail('expected the table to be rejected'); };

test('a mispaired table says which check failed: rows pass alone, the joint region check fails', () => {
  const rows = teasrRows(''); rows[0].cells[3] = '0.2743'; rows[1].cells[3] = '0.2921';
  const error = rejection(teasr(rows));
  assert.match(error.message, /at least one other source-grounded row/, 'the existing message is kept');
  assert.equal(error.diagnostics.reason, 'joint region check failed');
  assert.deepEqual(error.diagnostics.rows, [{ method: 'OSEDiff', quote: false, region: true }, { method: 'TSD-SR', quote: false, region: true }, { method: 'TEASR', quote: false, region: true }]);
});

test('a row whose number is not in the source shows region false; one grounded row is too few', () => {
  const rows = teasrRows(''); rows[0].cells[3] = '0.2999'; rows[1].cells[2] = '26.00'; rows[2].sourceQuote = 'TEASR 1 24.83 0.2542';
  const error = rejection(teasr(rows), `${byColumn}\nTEASR 1 24.83 0.2542`);
  assert.deepEqual(error.diagnostics.rows.map(row => [row.method, row.quote, row.region]), [['OSEDiff', false, false], ['TSD-SR', false, false], ['TEASR', true, true]]);
  assert.equal(error.diagnostics.reason, 'fewer than 2 rows');
});

test('no self row, several self rows and an ungrounded self row are named', () => {
  const none = teasrRows(''); delete none[2].self;
  assert.equal(rejection(teasr(none)).diagnostics.reason, 'no self row');
  const two = teasrRows(''); two[0].self = true;
  assert.equal(rejection(teasr(two)).diagnostics.reason, 'more than one self row');
  const lost = teasrRows(''); lost[2].cells[2] = '99.99';
  assert.equal(rejection(teasr(lost)).diagnostics.reason, 'self row not grounded');
  assert.equal(slideTable(teasr(none), byColumn, { requireSelf: false }).rows.length, 3, 'a plain results table needs no self row');
});

test('structural failures say so and carry no row flags', () => {
  const error = rejection({ columns: ['Method'], rows: [] });
  assert.match(error.diagnostics.reason, /^structural/);
  assert.deepEqual(error.diagnostics.rows, []);
  const bad = teasrRows(''); bad[1].cells.pop();
  assert.match(rejection(teasr(bad)).diagnostics.reason, /^structural/);
});

// parseSlidesPlan reports a rejected headline or ablation table to onTableRejected, never throwing.
const quotesOf = value => Array.isArray(value) ? value.flatMap(quotesOf) : value && typeof value === 'object' ? Object.entries(value).flatMap(([key, item]) => key === 'sourceQuote' ? [item] : quotesOf(item)) : [];
function planWith(headlineTable, ablationTable) {
  const schema = JSON.parse(slidesPrompt({ savedInsights: { equations: [{ latex: 'x' }] } }, 3).split('SCHEMA JSON:\n')[1].split('\nSOURCE JSON:')[0]);
  const headline = schema.slides.find(slide => slide.role === 'headline'), ablation = schema.slides.find(slide => slide.role === 'ablation');
  const sourceText = `${quotesOf(schema).join('\n')}\n${byColumn}`;
  if (headlineTable !== undefined) headline.table = headlineTable;
  if (ablationTable !== undefined) ablation.table = ablationTable;
  const figures = [{ page: 2, label: 'Figure 1', caption: 'Overview of the method.' }, { page: 5, label: 'Figure 2', caption: 'Pipeline details.' }, { page: 7, label: 'Figure 3', caption: 'Qualitative comparison with state-of-the-art methods.', role: 'comparison' }];
  return options => parseSlidesPlan(JSON.stringify(schema), { title: 'Example' }, figures, { sourceText, equations: [{ latex: 'x' }], ...options });
}

test('onTableRejected hears a mispaired headline table: role, title, reason and per-row flags, no source text', () => {
  const rows = teasrRows(''); rows[0].cells[3] = '0.2743'; rows[1].cells[3] = '0.2921';
  const heard = [];
  const plan = planWith(teasr(rows))({ onTableRejected: info => heard.push(info) });
  assert.equal(heard.length, 1);
  const [info] = heard;
  assert.equal(info.role, 'headline');
  assert.equal(info.title, 'A short sentence on how this paper compares with earlier methods');
  assert.equal(info.reason, 'joint region check failed');
  assert.deepEqual(info.rows.map(row => [row.method, row.quote, row.region]), [['OSEDiff', false, true], ['TSD-SR', false, true], ['TEASR', false, true]]);
  assert.deepEqual(info.columns, teasrColumns);
  assert.doesNotMatch(JSON.stringify(info), /Table 1: Comparison|0\.7085/);
  assert.ok(plan.some(slide => slide.role === 'headline'), 'the deck still carries the headline in words');
});

test('onTableRejected hears a headline table with no self row, and a rejected ablation', () => {
  const none = teasrRows('TEASR 1 24.83 0.2542'); delete none[2].self;
  const heard = [];
  planWith(teasr(none), { context: 'x', columns: ['Variant', 'Score'], rows: [{ cells: ['Full model', '0.9999'], self: true, sourceQuote: '' }, { cells: ['Without it', '0.1111'], sourceQuote: '' }] })({ onTableRejected: info => heard.push(info) });
  assert.deepEqual(heard.map(info => [info.role, info.reason]), [['headline', 'no self row'], ['ablation', 'self row not grounded']]);
});

test('an accepted table is not reported, a missing callback is fine, and a throwing callback never breaks parsing', () => {
  const heard = [];
  planWith(teasr(teasrRows('')))({ onTableRejected: info => heard.push(info) });
  assert.deepEqual(heard, []);
  const rows = teasrRows(''); rows[0].cells[3] = '0.2743'; rows[1].cells[3] = '0.2921';
  assert.ok(planWith(teasr(rows))({}).length > 3);
  assert.ok(planWith(teasr(rows))({ onTableRejected: () => { throw new Error('logger down'); } }).length > 3);
});

// The evidence checker: quotes on their page, numbers inside quotes, formulas, counts and figures.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { checkIssue, evaluateFormula, pdfPages } from '../src/magazine-check.mjs';
import { validateIssue } from '../src/magazine-format.mjs';
import { textPdf } from './fixtures/magazine-pdf.mjs';
import { FIGURE_SHA, makeIssue, makeSources } from './fixtures/magazine-issue.mjs';

const COUNTS = { 'topic:generation': 5, 'topic:restoration': 3 };
const deps = (sources = makeSources(), overrides = {}) => ({
  loadPages: async (ref) => (sources[ref] ? { pages: sources[ref].pages, sha256: sources[ref].sha256 } : null),
  loadAbstract: async (ref) => sources[ref]?.abstract ?? null,
  loadCount: async ({ method }) => COUNTS[method] ?? null,
  hasFigure: async (sha256) => sha256 === FIGURE_SHA,
  ...overrides,
});
const block = (issue, id) => issue.sections.flatMap((item) => item.blocks).find((item) => item.id === id);
const problems = async (change, given = deps()) => {
  const issue = makeIssue();
  change(issue);
  const result = await checkIssue(validateIssue(issue), given);
  assert.equal(result.ok, result.problems.length === 0);
  return result.problems.map(({ code, path: at }) => `${code} ${at}`);
};

test('an issue whose quotes and numbers are all traceable passes', async () => {
  const result = await checkIssue(makeIssue(), deps());
  assert.deepEqual(result.problems, []);
  assert.equal(result.ok, true);
  assert.ok(result.checked.quotes >= 15 && result.checked.numbers >= 10);
});

test('a quote matches across line breaks, hyphenation and typographic dashes', async () => {
  const sources = makeSources();
  sources.R1.pages[1] = 'Results. Harbor restores im-\nages at 31.4 dB on the\nheld–out set. More.';
  assert.deepEqual(await problems(() => {}, deps(sources)), []);
});

test('changed, misplaced, short and unsupported quotes are reported', async () => {
  const quote = (issue) => block(issue, 'res-1').evidence[0];
  assert.deepEqual(await problems((issue) => { quote(issue).quote = 'Harbor improves images at 31.4 dB on the held-out set'; }), ['QUOTE_NOT_FOUND sections[4].blocks[0].evidence[0]']);
  assert.deepEqual(await problems((issue) => { quote(issue).page = 1; }), ['QUOTE_WRONG_PAGE sections[4].blocks[0].evidence[0]']);
  assert.deepEqual(await problems((issue) => { quote(issue).quote = 'at 31.4 dB'; }), ['QUOTE_TOO_SHORT sections[4].blocks[0].evidence[0]']);
  const missing = makeSources();
  delete missing.R7;
  assert.deepEqual(await problems(() => {}, deps(missing)), ['SOURCE_MISSING sections[4].blocks[4].evidence[0]']);
  const changed = makeSources();
  changed.R7.sha256 = 'f'.repeat(64);
  assert.deepEqual(await problems(() => {}, deps(changed)), ['SOURCE_CHANGED sections[4].blocks[4].evidence[0]']);
});

test('a number must appear in the evidence beside it', async () => {
  assert.deepEqual(await problems((issue) => { block(issue, 'res-1').content[0].text = 'The authors report 31.9 dB for Harbor'; }), ['NUMBER_WITHOUT_EVIDENCE sections[4].blocks[0]']);
  assert.deepEqual(await problems((issue) => { block(issue, 'res-1').content[0].text = 'The authors report 31.40 dB for Harbor'; }), ['NUMBER_WITHOUT_EVIDENCE sections[4].blocks[0]']);
  assert.deepEqual(await problems((issue) => { block(issue, 'res-table').rows[1][1].content[0].text = '30.2'; }), ['NUMBER_WITHOUT_EVIDENCE sections[4].blocks[2].rows[1][1]']);
  assert.deepEqual(await problems((issue) => { issue.cover.claim = 'Quality rises by 12%.'; }), ['NUMBER_WITHOUT_EVIDENCE cover.claim']);
  assert.deepEqual(await problems((issue) => { issue.cover.claim = 'Harbor reaches 31.4 dB.'; }), []);
  // Only part of a longer number is not a match: 1.4 is inside 31.4.
  assert.deepEqual(await problems((issue) => { block(issue, 'res-1').content[0].text = 'The authors report 1.4 dB for Harbor'; }), ['NUMBER_WITHOUT_EVIDENCE sections[4].blocks[0]']);
});

test('a quote cannot cut or join a number of the source', async () => {
  const cut = (text, quote) => (issue) => { block(issue, 'gen-1').content[0].text = text; block(issue, 'gen-1').evidence[0].quote = quote; };
  const at = 'sections[2].blocks[1].evidence[0]';
  for (const [text, quote] of [['It holds 6 frames', 'Tidepool keeps a fixed memory of 6'], ['It holds 4 frames', '4 frames during sampling'], ['It holds 4 frames', 'keeps a fixed memory of 6 4 frames during sampling'], ['It holds 6 and 4 frames', 'keeps a fixed memory of 6-4 frames during sampling']]) assert.deepEqual(await problems(cut(text, quote)), [`QUOTE_CUTS_NUMBER ${at}`], quote);
  const decimal = (issue) => { block(issue, 'res-1').content[0].text = 'It reaches 1.4 dB'; block(issue, 'res-1').evidence[0].quote = '1.4 dB on the held-out set'; };
  assert.deepEqual(await problems(decimal), ['QUOTE_CUTS_NUMBER sections[4].blocks[0].evidence[0]']);
  // Cutting between words, or a whole number at either end, is fine.
  assert.deepEqual(await problems(cut('It holds 64 frames', 'Tidepool keeps a fixed memory of 64')), []);
  assert.deepEqual(await problems(cut('It holds 64 frames', '64 frames during sampling')), []);
});

test('a name is a name and a formula works on its inputs', async () => {
  const sources = makeSources();
  sources.R1.abstract = 'Harbor 2.5 is an invented paper with 12 parts.';
  await assert.rejects(problems((issue) => { issue.refs.R1.names = ['12']; }, deps(sources)), { path: 'refs.R1.names[0]' });
  assert.deepEqual(await problems((issue) => { issue.refs.R1.names = ['r 2']; block(issue, 'res-1').content[0].text = 'Harbor 2 reports 31.4 dB'; }, deps(sources)), ['NUMBER_WITHOUT_EVIDENCE sections[4].blocks[0]', 'NAME_NOT_IN_SOURCE refs.R1.names[0]'], 'part of a word is not a name');
  const formula = (text, result) => (issue) => { Object.assign(block(issue, 'res-gap').evidence[0], { formula: text, result }); block(issue, 'res-gap').content[0].text = `The gap is ${result}.`; };
  assert.deepEqual(await problems(formula('a - a + b - b + 97.3', '97.3')), ['FORMULA_MISMATCH sections[4].blocks[1].evidence[0]']);
  assert.deepEqual(await problems(formula('(a - b) / b * 100', '4.3')), []);
});

test('numbers in captions, column headings and section titles are checked too', async () => {
  assert.deepEqual(await problems((issue) => { block(issue, 'res-table').caption = 'Results on 77 scenes'; }), ['NUMBER_WITHOUT_EVIDENCE sections[4].blocks[2]']);
  assert.deepEqual(await problems((issue) => { issue.sections[4].title = 'Gains of 50 percent'; }), ['NUMBER_WITHOUT_EVIDENCE sections[4].title']);
});

test('letters touching a digit and declared method names are not results', async () => {
  const name = (names) => (issue) => { issue.refs.R1.names = names; block(issue, 'res-1').content[0].text = 'Harbor 2.5 handles 3D scenes and reports 31.4 dB'; };
  assert.deepEqual(await problems(name(['Harbor'])), ['NUMBER_WITHOUT_EVIDENCE sections[4].blocks[0]']);
  assert.deepEqual(await problems(name(['Harbor 2.5'])), ['NAME_NOT_IN_SOURCE refs.R1.names[0]']);
  const sources = makeSources();
  sources.R1.abstract = 'We present Harbor 2.5, an invented paper.';
  assert.deepEqual(await problems(name(['Harbor 2.5']), deps(sources)), []);
});

test('units written against a number do not hide it, and years and figure numbers need no quote', async () => {
  const say = (text) => (issue) => { block(issue, 'res-2').content[0].text = text; };
  for (const text of ['It is 4x faster', 'It takes 12ms', 'It has 5M parameters', 'It gains 3dB']) assert.deepEqual(await problems(say(text)), ['NUMBER_WITHOUT_EVIDENCE sections[4].blocks[4]'], text);
  assert.deepEqual(await problems(say('Early priors from 2021, shown in Figure 1 and Table 2, used 3D synthetic data')), []);
  assert.deepEqual(await problems(say('Early priors from 2019 used synthetic data')), ['NUMBER_WITHOUT_EVIDENCE sections[4].blocks[4]']);
  assert.deepEqual(await problems((issue) => { block(issue, 'disclosure').content[0].text = 'Papers dated 1 November to 30 November 2026 were read.'; }), []);
  assert.deepEqual(await problems((issue) => { block(issue, 'disclosure').content[0].text = 'We read 900 papers.'; }), ['NUMBER_WITHOUT_EVIDENCE sections[9].blocks[0]']);
  assert.deepEqual(await problems((issue) => { issue.figures.F1.caption = 'Results over 512 images'; }), ['NUMBER_WITHOUT_EVIDENCE figures.F1.caption']);
});

test('a count can come from the Complete Index', async () => {
  const counted = (issue) => { block(issue, 'disclosure').content[0].text = 'The index lists 8 papers.'; block(issue, 'disclosure').evidence = [{ kind: 'count', source: 'index', method: 'total', value: 8 }]; };
  const seen = [];
  assert.deepEqual(await problems(counted, deps(makeSources(), { loadCount: async (item) => { seen.push(item.source); return item.source === 'index' ? 8 : COUNTS[item.method]; } })), []);
  assert.ok(seen.includes('index'));
});

test('derived values are computed again', async () => {
  assert.equal(evaluateFormula('(a - b) / b * 100', { a: 12, b: 10 }), 20);
  assert.equal(evaluateFormula('-a + 2 * 3', { a: 1 }), 5);
  for (const text of ['process.exit()', 'a b', '1 +', '(a', 'c', 'a ** 2', '']) assert.throws(() => evaluateFormula(text, { a: 1 }), /formula/i);
  assert.throws(() => evaluateFormula('a / 0', { a: 1 }), /formula/i);
  assert.deepEqual(await problems((issue) => { block(issue, 'res-gap').evidence[0].result = '1.4'; block(issue, 'res-gap').content[0].text = 'The gap is 1.4 dB.'; }), ['FORMULA_MISMATCH sections[4].blocks[1].evidence[0]']);
  assert.deepEqual(await problems((issue) => { block(issue, 'res-gap').evidence[0].inputs[0].value = '31.5'; }), ['NUMBER_WITHOUT_EVIDENCE sections[4].blocks[1].evidence[0].inputs[0]', 'FORMULA_MISMATCH sections[4].blocks[1].evidence[0]']);
});

test('counts are counted again and must equal the bar they support', async () => {
  assert.deepEqual(await problems((issue) => { const bar = block(issue, 'overview-chart').bars[0]; bar.value = 6; bar.evidence[0].value = 6; }), ['COUNT_MISMATCH sections[1].blocks[0].bars[0].evidence[0]']);
  assert.deepEqual(await problems((issue) => { block(issue, 'overview-chart').bars[0].value = 6; }), ['NUMBER_WITHOUT_EVIDENCE sections[1].blocks[0].bars[0]']);
});

test('figures must exist, and an abstract quote is checked against the abstract', async () => {
  assert.deepEqual(await problems(() => {}, deps(makeSources(), { hasFigure: async () => false })), ['FIGURE_MISSING figures.F1']);
  const abstract = (text) => (issue) => { block(issue, 'enh-h1').content[0].text = 'Meadow concerns images'; block(issue, 'enh-h1').evidence = [{ kind: 'quote', ref: 'R6', basis: 'abstract', page: null, quote: text }]; };
  assert.deepEqual(await problems(abstract('An invented paper about images')), []);
  assert.deepEqual(await problems(abstract('An invented paper about oranges')), ['QUOTE_NOT_FOUND sections[8].blocks[0].evidence[0]']);
});

test('PDF text is read page by page', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-magazine-pdf-'));
  try {
    await fs.writeFile(path.join(dir, 'a.pdf'), textPdf(['First page words', 'Second page words']));
    const pages = await pdfPages(path.join(dir, 'a.pdf'));
    assert.equal(pages.length, 2);
    assert.match(pages[0], /First page words/);
    assert.match(pages[1], /Second page words/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

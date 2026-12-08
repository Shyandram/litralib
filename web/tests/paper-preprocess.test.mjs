import assert from 'node:assert/strict';
import { test } from 'node:test';
import { preprocessPaperText, estimatedTokens } from '../src/paper-preprocess.mjs';
import { normalizePiState } from '../src/pi-paper.mjs';

test('Local preprocessing removes repeated edge clutter and references, preserving source math/captions and later appendix', () => {
  const raw = Array.from({ length: 4 }, (_, index) => `Conference running header\n${index ? '3 Experiments' : '2 Method'}\nThe source states x = y + 2.\nFigure 1: Exact source caption.\nBody ${index}.\n${index + 1}`).join('\f') + '\nReferences\nCitation junk\nAppendix Additional experiments\nExtra result retained.';
  const result = preprocessPaperText(raw);
  assert.doesNotMatch(result.text, /Conference running header|Citation junk/);
  assert.match(result.text, /x = y \+ 2/); assert.match(result.text, /Figure 1: Exact source caption/);
  assert.match(result.text, /Extra result retained/); assert.ok(result.stats.removedEdgeLines >= 7);
  assert.ok(result.stats.referenceCharacters > 0); assert.equal(result.stats.omitted, false);
});

test('Long papers select across sections rather than lose later results, and stay within both budgets', () => {
  const block = text => Array.from({ length: 70 }, (_, index) => `${text} paragraph ${index}. ${'Original scientific explanation. '.repeat(20)}\n`).join('\n');
  const raw = `Abstract\nA short overview.\n1 Introduction\n${block('BACKGROUND')}\n2 Method\nThe objective is x = y + z.\n${block('METHOD')}\n3 Results\nExact result: baseline 42.1; ours 45.6.\n${block('RESULT')}\n4 Limitations\nThe failure cases are reported here.\nReferences\nDiscard these citations.`;
  const result = preprocessPaperText(raw, { tokenBudget: 3500, maxCharacters: 12_000 });
  assert.ok(result.stats.omitted); assert.ok(result.text.length <= 12_000); assert.ok(estimatedTokens(result.text) <= 3500);
  assert.match(result.text, /The objective is x = y \+ z/); assert.match(result.text, /baseline 42\.1; ours 45\.6/); assert.match(result.text, /failure cases/);
  assert.match(result.text, /Source excerpt: block \d+; Results/); assert.match(result.warning, /not the entire paper/);
  assert.doesNotMatch(result.text, /Discard these citations/);
});

test('Small papers keep exact lines and repeated body prose; Unicode bytes contribute to the estimate', () => {
  const raw = 'A title\nAn author\n\nIntroduction\nA statement.\nA statement.\n\\[x = y + z\\]\nFigure 2: Caption.';
  const result = preprocessPaperText(raw);
  assert.match(result.text, /A statement\.\nA statement\./); assert.match(result.text, /\\\[x = y \+ z\\\]/);
  assert.equal(result.stats.removedEdgeLines, 0); assert.equal(result.stats.omitted, false);
  assert.ok(estimatedTokens('論文'.repeat(50)) > estimatedTokens('ab'.repeat(50)));
  const unicode = preprocessPaperText(Array.from({length: 100}, () => '這是原始論文的敘述。'.repeat(12)).join('\n\n'), { tokenBudget: 1000, maxCharacters: 9000 });
  assert.ok(estimatedTokens(unicode.text) <= 1000);
});

test('Source preprocessing metadata survives normalization without arbitrary fields', () => {
  const summary = { tldr: 'Idea', method: ['Mechanism'], limitations: ['Bound'], source: { kind: 'pdf', preprocessing: { ...preprocessPaperText('Evidence').stats, secret: 'no' } } };
  const state = normalizePiState({ summary });
  assert.equal(state.summary.source.preprocessing.version, 1);
  assert.equal(state.summary.source.preprocessing.secret, undefined);
});

test('Delimited multi-line equations remain a whole source excerpt when selection is needed', () => {
  const equation = '\\[\nx = y + z\n+ a + b\n\\]';
  const raw = `2 Method\n${'Context line.\n'.repeat(100)}${equation}\n${'Another context line.\n'.repeat(100)}\n3 Results\nMeasured result.`;
  const prepared = preprocessPaperText(raw, { tokenBudget: 800, maxCharacters: 2400 });
  assert.ok(prepared.stats.omitted); assert.ok(prepared.text.includes(equation));
  assert.match(prepared.text, /Measured result/);
});

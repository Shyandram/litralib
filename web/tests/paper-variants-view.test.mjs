// The About view's variant helpers: Short derived locally from whichever Default is shown, and the button copy.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GENERAL_KNOWLEDGE_LABEL, noteGenerateLabel, shortNote } from '../public/paper-variants-view.js';

test('shortNote takes tldr and first three results from a summary', () => {
  const summary = { tldr: '  Learns the kernel  of one image. ', method: ['Crop patches.'], results: ['First.', ' Second. ', '', 'Third.', 'Fourth.'] };
  assert.deepEqual(shortNote(summary), { tldr: 'Learns the kernel of one image.', points: ['First.', 'Second.', 'Third.'] });
  assert.deepEqual(shortNote({ tldr: 'Only a summary.', results: 'One result as a string.' }), { tldr: 'Only a summary.', points: ['One result as a string.'] });
  assert.deepEqual(shortNote({ tldr: 'No results.' }), { tldr: 'No results.', points: [] });
});

test('shortNote takes the first point of the first three sections from a note', () => {
  const note = { tldr: 'Kurz gesagt.', sections: [
    { heading: 'Problem', points: ['P1', 'P2'] },
    { heading: 'Method', points: ['M1'] },
    { heading: 'Empty', points: [] },
    { heading: 'Results', points: ['R1', 'R2'] },
  ] };
  assert.deepEqual(shortNote(note), { tldr: 'Kurz gesagt.', points: ['P1', 'M1'] });
  assert.deepEqual(shortNote(null), { tldr: '', points: [] });
});

test('generate buttons name the version and the cost; the general-knowledge label matches the server prompt', () => {
  assert.equal(noteGenerateLabel('long'), 'Write the Long version · 1 AI request');
  assert.equal(noteGenerateLabel('easy'), 'Write the Easy version · 1 AI request');
  assert.equal(noteGenerateLabel('default', 'zh-Hant'), 'Write in 繁體中文 · 1 AI request');
  assert.equal(GENERAL_KNOWLEDGE_LABEL, 'From general knowledge, not this paper; check before citing');
});

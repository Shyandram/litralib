import test from 'node:test';
import assert from 'node:assert/strict';
import { evidenceSummary, reviewAdvice } from '../public/evidence-review.js';
test('Evidence review separates current assessments from outdated/restricted sources and counts papers once', () => {
  const summary = evidenceSummary([
    { paperId: 'a', state: 'current', kind: 'highlight', position: 'supports' },
    {
      paperId: 'a',
      state: 'outdated',
      kind: 'highlight',
      position: 'supports',
    },
    {
      paperId: 'b',
      state: 'restricted',
      kind: 'insight',
      position: 'challenges',
    },
    {
      paperId: 'c',
      state: 'current',
      kind: 'abstract',
      position: 'unresolved',
    },
  ]);
  assert.equal(summary.total, 4);
  assert.equal(summary.papers, 3);
  assert.equal(summary.supports, 1);
  assert.equal(summary.challenges, 0);
  assert.equal(summary.unresolved, 1);
  assert.equal(summary.changed, 2);
  assert.equal(summary.original, 1);
  assert.equal(reviewAdvice(summary).action, 'changed');
});
test('Review prompts prioritize source verification and assessment without implying confidence or a literature gap', () => {
  const empty = evidenceSummary([]);
  assert.equal(reviewAdvice(empty).action, 'gather');
  const one = evidenceSummary([
    {
      paperId: 'a',
      state: 'current',
      kind: 'highlight',
      position: 'unresolved',
    },
  ]);
  assert.equal(reviewAdvice(one).action, 'unresolved');
  assert.equal(
    reviewAdvice({ ...one, unresolved: 0, original: 0 }).action,
    'original',
  );
  assert.equal(reviewAdvice({ ...one, unresolved: 0 }).action, 'challenge');
  assert.equal(
    reviewAdvice({ ...one, unresolved: 0, challenges: 1 }).action,
    'write',
  );
  assert.equal(
    reviewAdvice({ ...one, unresolved: 0, challenges: 1 }, true).action,
    'next',
  );
});

// Reading progress through an issue, estimated from words, so it never needs the whole issue laid out.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { overallProgress } from '../public/magazine-pages.js';

test('issue progress is weighted by the words of each article', () => {
  const sections = [{ id: 'cover', words: 0 }, { id: 'a', words: 100 }, { id: 'b', words: 300 }, { id: 'c', words: 600 }];
  assert.equal(overallProgress(sections, 'cover', 1, 1), 0);
  assert.equal(overallProgress(sections, 'a', 1, 1), 10);
  assert.equal(overallProgress(sections, 'b', 1, 3), 20);
  assert.equal(overallProgress(sections, 'b', 3, 3), 40);
  assert.equal(overallProgress(sections, 'c', 7, 7), 100);
  assert.equal(overallProgress([{ id: 'cover', words: 0 }], 'cover', 1, 1), 0);
});

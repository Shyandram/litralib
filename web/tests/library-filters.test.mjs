import test from 'node:test';
import assert from 'node:assert/strict';
import { activeLibraryFilterCount, EMPTY_LIBRARY_FILTERS, matchesLibraryFilters, normalizeLibraryFilters } from '../public/library-filters.js';

const papers = [
  { id: 'a', year: '2019', readingStatus: 'done', pdf: { storedName: 'a.pdf' } },
  { id: 'b', year: '2024', readingStatus: '', pdf: null },
  { id: 'c', year: '2022', readingStatus: 'want' },
  { id: 'd', year: '', readingStatus: 'reading', pdf: { storedName: 'd.pdf' } },
];
const ids = (filters) => papers.filter((paper) => matchesLibraryFilters(paper, normalizeLibraryFilters(filters))).map((paper) => paper.id);

test('the empty filter matches every paper', () => {
  assert.deepEqual(ids(EMPTY_LIBRARY_FILTERS), ['a', 'b', 'c', 'd']);
  assert.equal(activeLibraryFilterCount(EMPTY_LIBRARY_FILTERS), 0);
});

test('reading status, year range and stored PDF combine', () => {
  assert.deepEqual(ids({ status: 'none' }), ['b']);
  assert.deepEqual(ids({ status: 'want' }), ['c']);
  assert.deepEqual(ids({ yearFrom: '2020' }), ['b', 'c'], 'papers without a year drop out of a year range');
  assert.deepEqual(ids({ yearFrom: '2020', yearTo: '2023' }), ['c']);
  assert.deepEqual(ids({ hasPdf: true }), ['a', 'd']);
  assert.deepEqual(ids({ hasPdf: true, yearTo: '2020' }), ['a']);
  assert.equal(activeLibraryFilterCount(normalizeLibraryFilters({ status: 'done', yearFrom: '2020', yearTo: '2022', hasPdf: true })), 3);
});

test('unknown values are dropped', () => {
  assert.deepEqual(normalizeLibraryFilters({ status: 'hacked', yearFrom: 'abc', yearTo: '2021x', hasPdf: 'yes' }), { status: '', yearFrom: '', yearTo: '2021', hasPdf: true });
});

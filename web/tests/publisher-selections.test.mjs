import test from 'node:test';
import assert from 'node:assert/strict';
import { PublisherSelections } from '../src/publisher-selections.mjs';
import { selectionError } from '../public/publisher-pdf.js';

const paper = { id: 'one', doi: '10.5555/forest' };
const token = { id: 'a', accountId: 'owner' };
const pages = ['A forest study\nhttps://doi.org/10.5555/Forest.\n' + 'The trees grew. '.repeat(20), 'Second page.'];

test('the first page must carry the correct DOI and readable text', () => {
  assert.equal(selectionError(paper.doi, pages), '');
  for (const invalid of [
    [], [null], ['Short'], ['x'.repeat(101) + '\nReferences\n' + paper.doi],
    ['x'.repeat(110), pages[0]], [pages[0].replace('Forest', 'Forest1')],
    ['10.5555/moon\n' + pages[0]], [pages[0].replace('10.5555/Forest', '10.5555/forest:2')],
    [pages[0], 'x'.repeat(2_000_000)], [pages[0], ...Array(1000).fill('')],
  ]) assert.ok(selectionError(paper.doi, invalid));
  assert.ok(selectionError('', pages));
});

test('a PDF selection expires, is scoped to one token and one article, and can be stopped', () => {
  let now = 1000;
  const selections = new PublisherSelections(() => now);
  const grant = selections.share(paper, token.accountId, token.id, pages);
  assert.equal(grant.expiresAt, 301000);
  assert.equal(grant.count, 2);
  assert.deepEqual(selections.read(paper, token, 2), {
    doi: paper.doi, source: 'selected_pdf', format: 'pdf', count: 2, page: 2, text: pages[1], truncated: false,
  });
  assert.throws(() => selections.read(paper, token, 3), { status: 400 });
  for (const wrong of [{ ...token, id: 'other' }, { ...token, accountId: 'other' }])
    assert.throws(() => selections.read(paper, wrong, 1), { status: 404 });
  for (const wrong of [{ ...paper, id: 'two' }, { ...paper, doi: '10.5555/river' }])
    assert.throws(() => selections.read(wrong, token, 1), { status: 404 });
  now = 300999;
  assert.equal(selections.read(paper, token, 1).text, pages[0]);
  now++;
  assert.throws(() => selections.read(paper, token, 1), { status: 404 });
  const next = selections.share(paper, token.accountId, token.id, pages);
  selections.remove(token.accountId, grant.id, paper.id);
  selections.remove(token.accountId, next.id, 'two');
  assert.equal(selections.read(paper, token, 1).text, pages[0]);
  selections.remove(token.accountId, next.id, paper.id);
  assert.throws(() => selections.read(paper, token, 1), { status: 404 });
  selections.share(paper, token.accountId, token.id, pages);
  selections.revokeToken(token.accountId, token.id);
  assert.throws(() => selections.read(paper, token, 1), { status: 404 });
});

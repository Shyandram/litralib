import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookupCrossref } from '../references-api.mjs';
import {
  citationIdentifiers,
  citationLinks,
} from '../public/reference-identifiers.mjs';
const sample = {
  DOI: '10.1234/example',
  title: ['A real record'],
  author: [{ given: 'Ada', family: 'Lovelace' }],
  published: { 'date-parts': [[2024]] },
  'container-title': ['Journal'],
};
test('Citation identifiers generate safe explicit links without treating title searches as verified matches', () => {
  assert.equal(
    citationIdentifiers('See doi:10.1234/example.').doi,
    '10.1234/example',
  );
  assert.equal(
    citationIdentifiers('(10.1234/example(test)).').doi,
    '10.1234/example(test)',
  );
  const ids = citationIdentifiers('arXiv:1706.03762v2 PMID: 123456');
  assert.equal(ids.arxiv, '1706.03762v2');
  assert.equal(ids.pmid, '123456');
  for (const link of citationLinks('javascript:alert(1) 10.1234/example'))
    assert.equal(new URL(link.url).protocol, 'https:');
  assert.ok(
    citationLinks('10.1234/example').some((link) => link.type === 'identifier'),
  );
  assert.equal(
    citationLinks('A paper title').some((link) => link.type === 'identifier'),
    false,
  );
});
test('Crossref lookup uses fixed endpoints and labels exact identifiers separately from candidates', async () => {
  const urls = [];
  const fake = async (url, options) => {
    urls.push(url);
    assert.equal(options.redirect, 'error');
    return new Response(
      JSON.stringify({
        message: url.includes('?') ? { items: [sample] } : sample,
      }),
      { headers: { 'Content-Type': 'application/json' } },
    );
  };
  const exact = await lookupCrossref(
    { doi: '10.1234/example' },
    { fetcher: fake },
  );
  assert.equal(exact.match, 'doi');
  assert.equal(exact.records[0].authors, 'Ada Lovelace');
  assert.match(exact.records[0].url, /^https:\/\/doi.org\//);
  const candidates = await lookupCrossref(
    { query: 'Example title' },
    { fetcher: fake },
  );
  assert.equal(candidates.match, 'candidate');
  for (const url of urls)
    assert.equal(new URL(url).hostname, 'api.crossref.org');
  await assert.rejects(
    lookupCrossref({ url: 'http://127.0.0.1/private' }, { fetcher: fake }),
    { status: 400 },
  );
  await assert.rejects(
    lookupCrossref({ query: 'valid', pdf: '%PDF-' }, { fetcher: fake }),
    { status: 400 },
  );
  const missing = await lookupCrossref(
    { doi: '10.1234/missing' },
    { fetcher: async () => new Response('', { status: 404 }) },
  );
  assert.deepEqual(missing.records, []);
  await assert.rejects(
    lookupCrossref(
      { query: 'test' },
      { fetcher: async () => new Response('', { status: 429 }) },
    ),
    { status: 503 },
  );
  const mismatch = await lookupCrossref(
    { doi: '10.1234/other' },
    { fetcher: fake },
  );
  assert.deepEqual(
    mismatch.records,
    [],
    'A different DOI must never be labeled an exact match',
  );
});

test('Reference HTTP endpoint requires same-origin explicit lookup, rejects file/URL payloads and caches metadata only', async () => {
  const { createReaderServer } = await import('../server.mjs');
  let calls = 0;
  const server = createReaderServer({
    metadataFetch: async () => {
      calls++;
      return new Response(JSON.stringify({ message: sample }));
    },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = (body, origin = base) =>
    fetch(base + '/api/references/lookup', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(origin ? { Origin: origin } : {}),
      },
      body: JSON.stringify(body),
    });
  try {
    assert.equal((await request({ doi: '10.1234/example' }, null)).status, 403);
    assert.equal(
      (await request({ doi: '10.1234/example' }, 'https://other.example'))
        .status,
      403,
    );
    assert.equal((await request({ query: 'title', pdf: '%PDF-' })).status, 400);
    assert.equal(
      (await request({ url: 'http://127.0.0.1/private' })).status,
      400,
    );
    assert.equal(calls, 0);
    for (let i = 0; i < 2; i++) {
      const response = await request({ doi: '10.1234/example' });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).records[0].title, 'A real record');
    }
    assert.equal(calls, 1, 'Repeated metadata requests use the bounded cache');
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

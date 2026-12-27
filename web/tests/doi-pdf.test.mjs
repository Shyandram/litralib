import test from 'node:test';
import assert from 'node:assert/strict';
import { paperDoi, doiPdfs } from '../src/doi-pdf.mjs';
import { allowedOnlinePdfUrl } from '../public/online-sources.js';

const doi = '10.1234/forest.42';
const cvf = 'https://openaccess.thecvf.com/papers/forest.pdf';
const plugins = () => ({ openAlex: { enabled: true, apiKey: 'first' }, semanticScholar: { enabled: true, apiKey: 'second' } });
const lookup = fetcher => Array.fromAsync(doiPdfs(doi, { plugins, fetcher, signal: AbortSignal.timeout(2000) }));

test('DOI recognition accepts publisher permalinks and rejects extra parameters', () => {
  assert.equal(paperDoi({ url: 'https://dl.acm.org/doi/10.1234/Forest.42' }), doi);
  assert.equal(paperDoi({ doi: 'https://doi.org/10.1234/Forest.42' }), doi);
  for (const value of ['10.1234/../local', '10.1234/invalid?key=1', 'https://example.org/10.1234/test']) assert.equal(paperDoi({doi:value}), '');
  assert.ok(!allowedOnlinePdfUrl('https://europepmc.org/articles/PMC35?pdf=render&dest=abc'));
  assert.ok(!allowedOnlinePdfUrl('https://journals.plos.org/plosone/article/file?id=10.1371/journal.pone.0000000&type=printable&x=1'));
});

test('exact DOI, enabled providers, separate credentials and deduplicated public URLs only', async () => {
  const requests = [];
  const urls = await lookup(async (url, options) => {
    requests.push([new URL(url).host, options.headers, options.redirect]);
    return Response.json(requests.length === 1 ? { doi, locations: [
      { is_oa: false, pdf_url: 'https://arxiv.org/pdf/2301.00001' },
      { is_oa: true, pdf_url: 'https://localhost/test.pdf' },
      { is_oa: true, pdf_url: cvf },
    ] } : { externalIds: { DOI: doi.toUpperCase(), ArXiv: '2301.00002' }, openAccessPdf: { url: cvf } });
  });
  assert.deepEqual(urls, [cvf, 'https://arxiv.org/pdf/2301.00002']);
  assert.deepEqual(requests, [
    ['api.openalex.org', { Accept: 'application/json', Authorization: 'Bearer first' }, 'error'],
    ['api.semanticscholar.org', { Accept: 'application/json', 'x-api-key': 'second' }, 'error'],
  ]);
  assert.deepEqual(await lookup(() => Response.json({ doi: '10.1234/other', best_oa_location: { is_oa: true, pdf_url: cvf } })), []);
  await assert.rejects(lookup(() => new Response('', { status: 503 })), { reason: 'lookup-unavailable' });
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Readable } from 'node:stream';
import fs from 'node:fs/promises';
import { neuripsPaperLinks } from '../public/neurips-links.js';
import { onlinePdfSources, onlinePdfByteLimit } from '../public/online-sources.js';
import { piSourceEligibility } from '../public/pi-source.js';
import { extractPaperMetadata, scrapePaperUrl } from '../src/link-metadata.mjs';
import { paperSource } from '../src/pi-sources.mjs';
import { normalizePiState } from '../src/pi-paper.mjs';
import { fetchPublicPdf, OnlinePdfReader } from '../src/online-pdf.mjs';

const abstract = 'https://proceedings.neurips.cc/paper_files/paper/2020/hash/4c5bcfec8584af0d967f1ab10179ca4b-Abstract.html';
const pdf = abstract.replace('/hash/', '/file/').replace('-Abstract.html', '-Paper.pdf');
const html = '<meta name="citation_title" content="Denoising Diffusion Probabilistic Models"><meta name="citation_author" content="Ho, Jonathan"><meta name="citation_author" content="Jain, Ajay"><meta name="citation_author" content="Abbeel, Pieter"><meta name="citation_journal_title" content="Advances in Neural Information Processing Systems"><meta name="citation_volume" content="33"><h2 class="section-label">Abstract</h2><p class="paper-abstract"><p>Original paper abstract &amp; evidence.</p></p>';

test('NeurIPS abstract/PDF links normalize for legacy and tracked proceedings without accepting lookalike hosts', () => {
  assert.deepEqual(neuripsPaperLinks(abstract), { abstractUrl: abstract, pdfUrl: pdf, year: '2020' });
  assert.equal(onlinePdfSources({ url: abstract })[0].url, pdf);
  assert.equal(neuripsPaperLinks(pdf).abstractUrl, abstract);
  const current = abstract.replace('/2020/', '/2024/').replace('-Abstract.html', '-Abstract-Conference.html');
  assert.equal(neuripsPaperLinks(current).pdfUrl, pdf.replace('/2020/', '/2024/').replace('-Paper.pdf', '-Paper-Conference.pdf'));
  assert.ok(neuripsPaperLinks(current.replace('-Conference', '-Datasets_and_Benchmarks')));
  assert.equal(neuripsPaperLinks(abstract.replace('proceedings.neurips.cc/paper_files/paper', 'papers.nips.cc/paper')).year, '2020');
  for (const url of [abstract.replace('proceedings.neurips.cc', 'proceedings.neurips.cc.evil.test'), abstract.replace('https:', 'file:'), abstract.replace('proceedings.neurips.cc', 'user:pass@proceedings.neurips.cc'), abstract.replace('-Abstract.html', '-Abstract-Unknown.html'), abstract.replace('proceedings.neurips.cc', '127.0.0.1'), abstract.replace('/hash/', '/private/')]) assert.equal(neuripsPaperLinks(url), null);
  assert.equal(piSourceEligibility({ url: abstract }), true); assert.equal(piSourceEligibility({ url: pdf }), true);
  assert.equal(piSourceEligibility({ url: 'https://example.org/paper.pdf' }), false);
});

test('NeurIPS metadata uses proceedings type, URL year, authors and original abstract; PDF input indexes its abstract page', async () => {
  const metadata = extractPaperMetadata(html, abstract);
  assert.equal(metadata.title, 'Denoising Diffusion Probabilistic Models'); assert.equal(metadata.type, 'inproceedings'); assert.equal(metadata.year, '2020'); assert.equal(metadata.volume, '33'); assert.match(metadata.authors, /Ho, Jonathan/); assert.equal(metadata.abstract, 'Original paper abstract & evidence.');
  let fetched;
  const result = await scrapePaperUrl(pdf, { resolver: async () => [{ address: '1.1.1.1', family: 4 }], fetcher: async url => { fetched = url.href; return new Response(html, { headers: { 'content-type': 'text/html' } }); } });
  assert.equal(fetched, abstract); assert.equal(result.url, abstract);
});

test('Online PDFs open up to 100 MB from every source, the same bound as paper analysis', async () => {
  const arxiv = 'https://arxiv.org/pdf/1706.03762';
  assert.equal(onlinePdfByteLimit(pdf), 100 * 1024 * 1024); assert.equal(onlinePdfByteLimit(arxiv), 100 * 1024 * 1024);
  const response = size => () => Object.assign(Readable.from([Buffer.from('%PDF-test')]), { statusCode: 200, headers: { 'content-type': 'application/pdf', 'content-length': String(size) } });
  // A 33 MB arXiv PDF (image-heavy papers) used to be refused at 20 MB.
  assert.equal((await fetchPublicPdf(arxiv, { responseImpl: response(33 * 1024 * 1024) })).subarray(0, 5).toString(), '%PDF-');
  assert.equal((await fetchPublicPdf(pdf, { responseImpl: response(33 * 1024 * 1024) })).subarray(0, 5).toString(), '%PDF-');
  await assert.rejects(fetchPublicPdf(arxiv, { responseImpl: response(101 * 1024 * 1024) }), /100 MB/);
  // The viewer reads by byte ranges, so a large PDF must stay cached instead of being fetched again per range.
  let calls = 0;
  const reader = new OnlinePdfReader({ fetchPdf: async () => { calls++; return Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(60 * 1024 * 1024)]); } });
  try {
    assert.ok((await reader.get({ url: arxiv }, 'admin')).length > 60 * 1024 * 1024);
    await reader.get({ url: arxiv }, 'admin');
    assert.equal(calls, 1);
  } finally { reader.close(); }
});

test('Pi reads NeurIPS official PDF text without abstract fallback, persists source kind and removes temporary PDFs', async () => {
  let temporary, destination;
  const result = await paperSource({ url: abstract }, { pdfDir: '/tmp' }, new AbortController().signal, { fetchPdf: async url => { destination = url; return Buffer.from('%PDF-fixture'); }, extract: async filename => { temporary = filename; assert.match(await fs.readFile(filename, 'utf8'), /%PDF/); return 'Original NeurIPS paper text and figure captions.'; } });
  assert.equal(destination, pdf); assert.equal(result.source.kind, 'neurips-pdf'); assert.equal(result.source.url, pdf); assert.match(result.text, /Original NeurIPS/); await assert.rejects(fs.stat(temporary));
  assert.equal(normalizePiState({ summary: { tldr: 'Idea', method: ['Method'], limitations: ['Limit'], source: result.source } }).summary.source.kind, 'neurips-pdf');
  await assert.rejects(paperSource({ url: abstract, abstract: 'Do not fall back to me.' }, { pdfDir: '/tmp' }, new AbortController().signal, { fetchPdf: async () => Buffer.from('<html>Blocked</html>') }), /supported public PDF/);
});

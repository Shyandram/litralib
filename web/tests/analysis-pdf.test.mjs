import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { downloadAnalysisPdf } from '../src/analysis-pdf.mjs';
import { OnlinePdfReader } from '../src/online-pdf.mjs';

const url = 'https://arxiv.org/pdf/1706.03762';
const response = (chunks, headers = {}, statusCode = 200) => Object.assign(Readable.from(chunks), { headers: { 'content-type': 'application/pdf', ...headers }, statusCode });

test('a public redirect cannot repeat a refusal on another host in the same index job', async () => {
  const via = 'https://openreview.net/pdf?id=ForestStudy';
  const target = 'https://api.openreview.net/pdf?id=ForestStudy';
  const refusedHosts = new Set(), calls = [];
  const responseImpl = async link => {
    calls.push(link);
    return link === via ? response([], { location: target }, 302) : response([], {}, 403);
  };
  await assert.rejects(downloadAnalysisPdf(via, { responseImpl, refusedHosts }), { reason: 'access-denied' });
  assert.ok(refusedHosts.has('api.openreview.net'));
  await assert.rejects(downloadAnalysisPdf(via, { responseImpl, refusedHosts }), { reason: 'access-denied' });
  assert.deepEqual(calls, [via, target, via]);
});

test('Analysis streams a PDF over 20 MB to a private file, hashes it, and cleans its lease', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-analysis-test-'));
  let lease;
  try {
    const chunk = Buffer.alloc(1024 * 1024, 32), hash = crypto.createHash('sha256').update('%PDF-');
    for (let n = 0; n < 21; n++) hash.update(chunk);
    lease = await downloadAnalysisPdf(url, { temporaryRoot: directory, responseImpl: async () => response((async function* () { yield Buffer.from('%P'); yield Buffer.from('DF-'); for (let n = 0; n < 21; n++) yield chunk; })()) });
    assert.equal(lease.size, 21 * 1024 * 1024 + 5); assert.equal(lease.sha256, hash.digest('hex'));
    assert.equal((await fs.stat(lease.filename)).mode & 0o777, 0o600); assert.equal((await fs.stat(path.dirname(lease.filename))).mode & 0o777, 0o700);
    await lease.release(); assert.deepEqual(await fs.readdir(directory), []);
  } finally { await lease?.release(); await fs.rm(directory, { recursive: true, force: true }); }
});

test('Analysis rejects declared/streamed oversize, invalid PDFs, private redirects, and aborts without temp leaks', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-analysis-test-'));
  try {
    for (const options of [
      { maxBytes: 8, responseImpl: async () => response([Buffer.from('%PDF-too-big')]) },
      { maxBytes: 8, responseImpl: async () => response([], { 'content-length': '999' }) },
      { responseImpl: async () => response([Buffer.from('bad')]) },
      { responseImpl: async () => response([], { location: 'https://127.0.0.1/private.pdf' }, 302) },
      { responseImpl: async () => response([], { 'content-type': 'text/html' }) },
    ]) { await assert.rejects(downloadAnalysisPdf(url, { temporaryRoot: directory, ...options })); assert.deepEqual(await fs.readdir(directory), []); }
    const controller = new AbortController();
    await assert.rejects(downloadAnalysisPdf(url, { temporaryRoot: directory, signal: controller.signal, responseImpl: async () => response((async function* () { yield Buffer.from('%PDF-'); controller.abort(); yield Buffer.alloc(50); })()) }));
    assert.deepEqual(await fs.readdir(directory), []);
    await assert.rejects(downloadAnalysisPdf(url, { maxBytes: 101 * 1024 * 1024 }), /Invalid analysis/);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('Analysis leases allow one extraction at a time, rate limit, recover after failure, and share shutdown cancellation', async () => {
  let releases = 0, fail = false, capturedSignal;
  const reader = new OnlinePdfReader({ downloadAnalysis: async (_url, { signal }) => { capturedSignal = signal; if (fail) throw Error('Fixture download failure'); return { filename: '/tmp/fixture.pdf', release: async () => { releases++; } }; } });
  const lease = await reader.acquireAnalysisPdf({ url }, 'alice');
  await assert.rejects(reader.acquireAnalysisPdf({ url }, 'bob'), error => error.code === 'ONLINE_PDF_BUSY');
  await lease.release(); await lease.release(); assert.equal(releases, 1);
  fail = true;
  for (let index = 0; index < 5; index++) await assert.rejects(reader.acquireAnalysisPdf({ url }, 'alice'), /Fixture/);
  await assert.rejects(reader.acquireAnalysisPdf({ url }, 'alice'), error => error.code === 'ONLINE_PDF_RATE_LIMIT');
  fail = false; const next = await reader.acquireAnalysisPdf({ url }, 'bob'); reader.close(); assert.equal(capturedSignal.aborted, true); await next.release();
  await assert.rejects(reader.acquireAnalysisPdf({ url }, 'bob'), /shutting down/);
});

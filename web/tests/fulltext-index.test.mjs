import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FullTextIndex } from '../src/fulltext-index.mjs';

async function open(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fulltext-index-'));
  const index = new FullTextIndex({ file: path.join(dir, 'fulltext.sqlite') });
  assert.equal(await index.open(), true);
  t.after(async () => { index.close(); await fs.rm(dir, { recursive: true, force: true }); });
  return { index, dir };
}
const put = (index, paperId, pages) => index.replace(paperId, { source: 'stored', key: `${paperId}:1`, pages, truncated: false });
const ids = (result) => result.results.map((item) => item.paperId);

test('finds a word and reports the page', async (t) => {
  const { index } = await open(t);
  put(index, 'p1', ['Introduction to the topic.', 'We propose deep residual learning for recognition.']);
  const { results } = index.search('residual');
  assert.equal(results.length, 1);
  assert.equal(results[0].paperId, 'p1');
  assert.equal(results[0].page, 2);
  const [start, end] = results[0].snippet.highlights[0];
  assert.equal(results[0].snippet.text.slice(start, end).toLowerCase(), 'residual');
  assert.ok(results[0].snippet.text.length <= 240);
});

test('last word is a prefix', async (t) => {
  const { index } = await open(t);
  put(index, 'p1', ['deep residual learning']);
  assert.deepEqual(ids(index.search('resid')), ['p1']);
  assert.deepEqual(ids(index.search('deep resid')), ['p1']);
  assert.deepEqual(ids(index.search('residual dee')), ['p1']);
  assert.deepEqual(ids(index.search('resid deep')), [], 'only the last word is a prefix');
  assert.deepEqual(ids(index.search('deep re')), [], 'a prefix needs 3 characters');
});

test('words are ANDed across pages', async (t) => {
  const { index } = await open(t);
  put(index, 'both', ['alpha appears here', 'nothing', 'omega appears there']);
  put(index, 'one', ['alpha only']);
  assert.deepEqual(ids(index.search('alpha omega')), ['both']);
  assert.equal(index.search('alpha omega').results[0].matchedPages, 2);
});

test('phrase must be adjacent', async (t) => {
  const { index } = await open(t);
  put(index, 'p1', ['deep residual learning']);
  assert.deepEqual(ids(index.search('"residual deep"')), []);
  assert.deepEqual(ids(index.search('"deep residual"')), ['p1']);
  assert.deepEqual(ids(index.search('"deep residual" learning')), ['p1']);
});

test('user operators are literal and never throw', async (t) => {
  const { index } = await open(t);
  put(index, 'p1', ['a OR b near the NEAR operator with col:x and ^x carets']);
  for (const q of ['NEAR(', 'a OR b', '"unbalanced', '*', '^x', 'col:x', '---', '""', 'AND', 'NOT x', '(', ')']) {
    const result = index.search(q);
    assert.ok(Array.isArray(result.results), q);
  }
  assert.deepEqual(ids(index.search('NEAR(')), ['p1']);
  assert.deepEqual(ids(index.search('col:x')), ['p1']);
});

test('CJK three and two characters', async (t) => {
  const { index } = await open(t);
  put(index, 'zh', ['摘要', '本文提出注意力機制的研究方法']);
  put(index, 'en', ['attention mechanism']);
  assert.deepEqual(ids(index.search('注意力')), ['zh']);
  assert.equal(index.search('注意力').results[0].page, 2);
  assert.deepEqual(ids(index.search('機制')), ['zh']);
  assert.deepEqual(ids(index.search('機制 研究')), ['zh']);
  assert.deepEqual(ids(index.search('注意力 attention')), []);
  const [start, end] = index.search('機制').results[0].snippet.highlights[0];
  assert.equal(index.search('機制').results[0].snippet.text.slice(start, end), '機制');
});

test('best page per paper, capped at 50', async (t) => {
  const { index } = await open(t);
  for (let i = 0; i < 60; i++) put(index, `p${i}`, ['zebra once', 'filler', 'zebra zebra twice']);
  const { results } = index.search('zebra');
  assert.equal(results.length, 50);
  assert.equal(new Set(ids({ results })).size, 50);
  assert.ok(results.every((item) => item.matchedPages === 2));
  assert.equal(index.search('zebra', { limit: 5 }).results.length, 5);
});

test('file and its journal are 0600', async (t) => {
  const { index, dir } = await open(t);
  put(index, 'p1', ['secret text']);
  for (const name of await fs.readdir(dir)) {
    assert.equal((await fs.stat(path.join(dir, name))).mode & 0o777, 0o600, name);
  }
});

test('replace is atomic and mark clears old pages', async (t) => {
  const { index } = await open(t);
  put(index, 'p1', ['old words here']);
  put(index, 'p1', ['new words here']);
  assert.deepEqual(ids(index.search('old')), []);
  assert.deepEqual(ids(index.search('new')), ['p1']);
  index.mark('p1', { source: 'stored', key: 'p1:2', status: 'failed', error: 'failed' });
  assert.deepEqual(ids(index.search('new')), []);
  assert.equal(index.docs().find((row) => row.paperId === 'p1').status, 'failed');
  index.remove('p1');
  assert.deepEqual(index.docs(), []);
});

test('blank pages are no-text and counts add up', async (t) => {
  const { index } = await open(t);
  put(index, 'blank', ['', '  ']);
  put(index, 'text', ['words']);
  index.mark('big', { source: 'stored', key: 'big:1', status: 'too-large', error: 'too-large' });
  assert.equal(index.docs().find((row) => row.paperId === 'blank').status, 'no-text');
  assert.deepEqual(index.counts(), { indexed: 1, noText: 1, failed: 0, tooLarge: 1, total: 3 });
  index.drop();
  assert.deepEqual(index.counts(), { indexed: 0, noText: 0, failed: 0, tooLarge: 0, total: 0 });
});

test('CJK search uses a single stored page body and survives deletion and reopening', async t => {
  const { index } = await open(t);
  put(index, 'river', ['水質資料與流量', '測試流量']);
  assert.equal(index.db.prepare('SELECT body FROM pages_cjk LIMIT 1').get().body, null);
  index.close();
  await index.open();
  assert.deepEqual(ids(index.search('水質資料')), ['river']);
  assert.equal(index.search('流量').results[0].matchedPages, 2);
  assert.equal(index.pageText('river', 1).body, '水質資料與流量');
  put(index, 'river', ['plain words']);
  assert.deepEqual(ids(index.search('水質資料')), []);
  assert.deepEqual(ids(index.search('流量')), []);
  put(index, 'rain', ['降雨量']);
  index.drop();
  assert.deepEqual(ids(index.search('降雨量')), []);
});

test('a legacy CJK table stays readable and writable', async t => {
  const { index } = await open(t);
  index.db.exec(`
    DROP TABLE pages_cjk;
    DROP TABLE pages_words;
    DROP TABLE page_text;
    CREATE VIRTUAL TABLE pages_words USING fts5(body, tokenize = 'unicode61 remove_diacritics 2');
    CREATE VIRTUAL TABLE pages_cjk USING fts5(body, tokenize = 'trigram');
  `);
  index.close();
  await index.open();
  put(index, 'rain', ['降雨量變化']);
  index.close();
  await index.open();
  assert.deepEqual(ids(index.search('降雨')), ['rain']);
  put(index, 'rain', ['降雪量變化']);
  assert.deepEqual(ids(index.search('降雨量')), []);
  assert.deepEqual(ids(index.search('降雪量')), ['rain']);
});

test('a search checks eligibility in rank order until the result limit is filled', async t => {
  const { index } = await open(t);
  for (const id of ['a', 'b', 'c', 'd']) put(index, id, ['tide tide', 'tide']);
  const checked = [];
  const result = index.search('tide', { limit: 1, matchDocument(id) { checked.push(id); return id !== 'a'; } });
  assert.deepEqual(ids(result), ['b']);
  assert.deepEqual(checked, ['a', 'b']);
  assert.equal(result.results[0].matchedPages, 2);
});

test('the best page can change as terms accumulate across a paper', async t => {
  const { index } = await open(t);
  put(index, 'coast', ['tide tide tide', 'wind tide', 'tide wind rain', 'rain']);
  const [hit] = index.search('tide wind rain').results;
  assert.equal(hit.page, 3);
  assert.equal(hit.matchedPages, 4);
  assert.equal(index.search('wind rain tide').results[0].page, 3);
});

test('replacing CJK documents preserves corpus frequencies used by BM25', async t => {
  const { index } = await open(t);
  put(index, 'river', ['水質資料與流量']);
  put(index, 'coast', ['降雨量']);
  put(index, 'lake', ['水位變化']);
  const expected = index.search('水質資料');
  for (let i = 0; i < 6; i++) put(index, 'coast', ['降雨量']);
  assert.deepEqual(index.search('水質資料'), expected);
});

test('a failed page replacement rolls back both indexes and stored text together', async t => {
  const { index } = await open(t);
  put(index, 'pond', ['frog 水質監測']);
  assert.throws(() => put(index, 'pond', ['new 水位監測', null]));
  assert.equal(index.pageText('pond', 1).body, 'frog 水質監測');
  assert.deepEqual(ids(index.search('frog 水質監測')), ['pond']);
  assert.deepEqual(ids(index.search('new')), []);
  index.drop();
  put(index, 'marsh', ['new 水位監測']);
  assert.deepEqual(ids(index.search('frog')), []);
  assert.deepEqual(ids(index.search('水質監測')), []);
  assert.deepEqual(ids(index.search('new 水位監測')), ['marsh']);
  assert.equal(index.db.prepare('SELECT COUNT(*) AS n FROM page_text').get().n, 1);
});

// Drop PDFs into the library: which paper a PDF is, and what happens to it. All papers here are fictional.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { describePdf, hasAuthor, identifyPdf, isPaperTitle } from '../src/pdf-identify.mjs';
import { createPaperlibServer } from '../src/server.mjs';

const page = (title, extra = '') => `Published as a conference paper at FICT 2025\n\n${title}\nInes Halvorsen, Tomas Reyk\nUniversity of Nowhere\n${extra}\nAbstract\nWe study leaves. Earlier work, Counting Pine Needles (doi:10.5555/cited), is extended.\n1 Introduction\nText.`;
const record = (title, more = {}) => ({ title, authors: 'Ines Halvorsen and Tomas Reyk', year: '2025', ...more });

test('Page one gives the arXiv number of its stamp, DOIs and title lines, across line breaks and hyphens', () => {
  const found = describePdf({ text: page('Slow Shadows: Measuring Canopy Light\nwith Moving Sen-\nsors', 'arXiv:2501.01234v2 [cs.CV] 3 Jan 2025'), name: 'x.pdf' });
  assert.equal(found.arxiv, '2501.01234');
  assert.equal(found.stamped, true);
  assert.equal(isPaperTitle(found, 'Slow Shadows: Measuring Canopy Light with Moving Sensors'), true);
  assert.equal(isPaperTitle(found, 'Slow Shadows'), false, 'part of a line is another title');
  assert.equal(isPaperTitle(found, 'Counting Pine Needles'), false, 'a cited title is not this paper');
  const split = describePdf({ text: 'Slow Shadows: Measuring\narXiv:2501.01234v2 [cs.CV] 3 Jan 2025\nCanopy Light\nAbstract\nText', name: 'x.pdf' });
  assert.equal(isPaperTitle(split, 'Slow Shadows: Measuring Canopy Light'), true, 'the stamp may be read out inside the title');
  assert.equal(describePdf({ text: 'No stamp', name: '2502.04321v1.pdf' }).arxiv, '2502.04321');
});

test('Metadata is accepted only when its title is the title on page one', async () => {
  const title = 'Slow Shadows: Measuring Canopy Light';
  const asked = [];
  const lookup = (answers) => async (provider, query) => { asked.push([provider, query]); return answers[provider] ?? []; };
  const providers = ['crossref', 'openAlex', 'arxiv'];
  // The only DOI on the page belongs to a cited paper: its record must not be taken.
  const cited = await identifyPdf(describePdf({ text: page(title), name: 'x.pdf' }), { providers, lookup: lookup({ crossref: [record('Counting Pine Needles', { doi: '10.5555/cited' })] }) });
  assert.equal(cited.match, null);
  assert.equal(cited.candidates[0].title, 'Counting Pine Needles');
  // By arXiv number, empty fields are filled from another record of the same paper.
  const both = await identifyPdf(describePdf({ text: page(title, 'arXiv:2501.01234v2 [cs.CV]\nhttps://doi.org/10.5555/slow'), name: 'x.pdf' }), { providers, lookup: lookup({ crossref: [record(title, { doi: '10.5555/slow', journal: 'Fictional Journal' })], arxiv: [record(title, { arxiv: '2501.01234', abstract: 'We study leaves.' })] }) });
  assert.equal(both.match.doi, '10.5555/slow'); assert.equal(both.match.arxiv, '2501.01234'); assert.equal(both.match.abstract, 'We study leaves.');
  // By title alone, an author must be on the page as well.
  const byTitle = (authors) => identifyPdf(describePdf({ text: page(title), name: 'x.pdf' }), { providers: ['openAlex'], lookup: async (provider, query) => query.title ? [record(title, { authors })] : [] });
  assert.equal((await byTitle('Tomas Reyk')).match.title, title);
  assert.equal((await byTitle('Someone Else')).match, null);
});

test('Journal and submission lines above the title are not searched for as the title', async () => {
  const text = 'Journal of Fictional Studies 15 (2014) 19-58\nSubmitted 11/13; Published 6/14\nSlow Shadows: Measuring Canopy\nLight\nInes Halvorsen\nAbstract\nText.', asked = [];
  await identifyPdf(describePdf({ text, name: 'x.pdf' }), { providers: ['crossref'], lookup: async (provider, query) => { asked.push(query.title); return []; } });
  assert.equal(asked[0], 'Slow Shadows: Measuring Canopy Light');
});

test('An author counts only as a whole name, wherever it first appears in other words', () => {
  const on = (text) => describePdf({ text, name: 'x.pdf' });
  assert.equal(hasAuthor(on('Limited Light\nInes Halvorsen\nAbstract\nReliable.'), 'Bo Li'), false);
  assert.equal(hasAuthor(on('Reliable Light\nBo Li1, Ines Halvorsen†\nAbstract'), 'Bo Li'), true);
  assert.equal(hasAuthor(on('Reliable Light\nInes Halvorsen†\nAbstract'), 'Halvorsen, Ines'), true);
});

test('A candidate found by two searches is offered once', async () => {
  const found = await identifyPdf(describePdf({ text: page('Slow Shadows: Measuring Canopy Light'), name: 'x.pdf' }), { providers: ['crossref'], lookup: async () => [record('Moss', { doi: '10.5555/moss' })] });
  assert.equal(found.match, null); assert.equal(found.candidates.length, 1);
});

test('A failing source does not stop the others', async () => {
  const title = 'Slow Shadows: Measuring Canopy Light';
  const found = await identifyPdf(describePdf({ text: page(title), name: 'x.pdf' }), { providers: ['crossref', 'openAlex'], lookup: async (provider) => { if (provider === 'crossref') throw new Error('down'); return [record(title)]; } });
  assert.equal(found.match.title, title);
});

async function boot(t, { texts = {}, answers = () => [], ...overrides } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-pdf-import-'));
  const lookups = [];
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'pdf-import-password', pdfUploadEnabled: true,
    extractPdfText: async (filename) => { const body = await fs.readFile(filename, 'utf8'); const key = Object.keys(texts).find((name) => body.includes(name)); if (!key) throw new Error('no text'); return { pages: [texts[key]], truncated: false }; },
    lookupMetadata: async (provider, settings, query) => { lookups.push(query); return answers(provider, query); }, ...overrides });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await app.close(); await fs.rm(dir, { recursive: true, force: true }); });
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const login = async (username, password) => (await fetch(origin + '/api/session', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })).headers.get('set-cookie').split(';')[0];
  const admin = await login('admin', 'pdf-import-password');
  const send = async (key, { cookie = admin, name = `${key}.pdf`, body = `%PDF-1.4 ${key}` } = {}) => {
    const response = await fetch(origin + '/api/papers/import-pdf', { method: 'POST', headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/pdf', 'X-File-Name': encodeURIComponent(name) }, body });
    const result = await response.json();
    return { status: response.status, code: result.error?.code, ...result.data };
  };
  return { app, send, login, lookups, files: () => fs.readdir(app.config.pdfDir) };
}
const TITLE = 'Slow Shadows: Measuring Canopy Light';
const source = (provider, query) => provider === 'arxiv' && query.arxiv === '2501.01234' ? [record(TITLE, { arxiv: '2501.01234', abstract: 'We study leaves.' })] : [];

test('A recognised PDF becomes a complete paper; the same PDF again is skipped', async (t) => {
  const { app, send, files } = await boot(t, { texts: { alpha: page(TITLE, 'arXiv:2501.01234v2 [cs.CV]') }, answers: source });
  const first = await send('alpha');
  assert.equal(first.status, 201); assert.equal(first.outcome, 'imported');
  assert.equal(first.paper.title, TITLE); assert.equal(first.paper.year, '2025'); assert.equal(first.paper.abstract, 'We study leaves.'); assert.equal(first.paper.pdf.name, 'alpha.pdf');
  const again = await send('alpha');
  assert.equal(again.status, 200); assert.equal(again.outcome, 'skipped'); assert.equal(again.paper.id, first.paper.id);
  assert.equal(app.store.data.papers.length, 1); assert.equal((await files()).length, 1);
});

test('A paper already in the library without a PDF gets it, without a lookup and without other changes', async (t) => {
  const { app, send, lookups } = await boot(t, { texts: { alpha: page(TITLE) } });
  const existing = await app.store.create({ title: TITLE, authors: 'Halvorsen, I.', year: '2024' });
  const result = await send('alpha');
  assert.equal(result.outcome, 'attached'); assert.equal(result.paper.id, existing.id); assert.equal(result.paper.authors, app.store.get(existing.id).authors); assert.equal(result.paper.year, '2024');
  assert.equal(app.store.get(existing.id).pdf.name, 'alpha.pdf'); assert.equal(app.store.data.papers.length, 1);
  assert.equal(lookups.length, 0);
});

test('A PDF citing a library paper by DOI is not attached to it, and an unrecognised PDF is kept for review', async (t) => {
  const { app, send } = await boot(t, { texts: { alpha: page(TITLE) }, answers: () => [record('Counting Pine Needles', { doi: '10.5555/cited' })] });
  const cited = await app.store.create({ title: 'Counting Pine Needles', doi: '10.5555/cited' });
  const result = await send('alpha', { name: 'my_scan-01.pdf' });
  assert.equal(result.outcome, 'review'); assert.notEqual(result.paper.id, cited.id);
  assert.equal(app.store.get(cited.id).pdf, undefined);
  assert.equal(result.paper.doi ?? '', ''); assert.equal(result.paper.pdf.name, 'my_scan-01.pdf');
  // No readable text at all: still stored, named after the file.
  const scan = await send('unreadable', { name: 'old_scan.pdf' });
  assert.equal(scan.outcome, 'review'); assert.equal(scan.paper.title, 'old scan');
});

test('A PDF waiting for review is skipped when it is dropped again; another file with the same name is not', async (t) => {
  const { app, send } = await boot(t);
  const first = await send('one', { name: 'main.pdf' });
  assert.equal(first.outcome, 'review');
  const again = await send('one', { name: 'renamed.pdf' });
  assert.equal(again.outcome, 'skipped'); assert.equal(again.paper.id, first.paper.id);
  assert.equal((await send('two', { name: 'main.pdf' })).outcome, 'review');
  assert.equal(app.store.data.papers.length, 2);
  const both = await Promise.all([send('three'), send('three')]);
  assert.deepEqual(both.map((item) => item.outcome).sort(), ['review', 'skipped']);
});

test('Two copies sent at once create one paper', async (t) => {
  const { app, send } = await boot(t, { texts: { alpha: page(TITLE, 'arXiv:2501.01234v2 [cs.CV]') }, answers: source });
  const outcomes = (await Promise.all([send('alpha'), send('alpha')])).map((item) => item.outcome).sort();
  assert.deepEqual(outcomes, ['imported', 'skipped']); assert.equal(app.store.data.papers.length, 1);
});

test('Import follows the upload rules: Admin only, PDF content only, uploads enabled', async (t) => {
  const { app, send, login } = await boot(t);
  await app.settingsStore.createAccount({ username: 'pdf-editor', role: 'editor-pro', password: 'pdf-editor-password' });
  assert.equal((await send('alpha', { cookie: await login('pdf-editor', 'pdf-editor-password') })).status, 403);
  assert.equal((await send('alpha', { body: 'not a pdf' })).code, 'INVALID_PDF');
  const closed = await boot(t, { pdfUploadEnabled: false });
  assert.equal((await closed.send('alpha')).code, 'PDF_UPLOAD_DISABLED');
});

test('A failed save leaves neither a file nor a paper', async (t) => {
  const { app, send, files } = await boot(t, { texts: { alpha: page(TITLE, 'arXiv:2501.01234v2 [cs.CV]') }, answers: source });
  const persist = app.store.persist; app.store.persist = async () => { throw new Error('Injected commit failure'); };
  assert.equal((await send('alpha')).status, 500);
  app.store.persist = persist;
  assert.deepEqual(await files().catch(() => []), []); assert.equal(app.store.data.papers.length, 0);
});

test('automatic topics need bibliographic evidence, never a PDF filename alone', async t => {
  const title = 'Fern Paths for Underwater Image Enhancement';
  const { send } = await boot(t, { autoTagImports: true, texts: { alpha: page(title, 'arXiv:2501.01234v2 [cs.CV]') },
    answers: provider => provider === 'arxiv' ? [record(title, { arxiv: '2501.01234' })] : [] });
  const recognized = await send('alpha');
  assert.deepEqual(recognized.paper.folders, ['Underwater Image Enhancement', 'Image Enhancement']);
  const pending = await send('blank', { name: 'image-generation.pdf' });
  assert.deepEqual(pending.paper.folders, []);
});

test('server controls automatic topics on single and batch imports, retaining corrections and permissions', async t => {
  const { app, login } = await boot(t, { autoTagImports: true });
  const origin = 'http://127.0.0.1:' + app.server.address().port;
  async function post(cookie, route, data) {
    const res = await fetch(origin + '/api/' + route, { method: 'POST', headers: { Cookie: cookie, Origin: origin,
      'Content-Type': typeof data === 'string' ? 'text/plain' : 'application/json' }, body: typeof data === 'string' ? data : JSON.stringify(data) });
    assert.ok(res.ok, await res.text());
  }
  for (const role of ['editor', 'user']) {
    const username = 'fern-' + role;
    await app.settingsStore.createAccount({ username, role, password: 'fern-script-password' });
    const cookie = await login(username, 'fern-script-password');
    const row = record(role + ' Image Deblurring for Ferns', { folders: ['Hand picked'], autoTag: true });
    await post(cookie, 'import/json', [row]);
    const paper = app.store.data.papers.at(-1);
    assert.deepEqual(paper.folders, role === 'editor' ? ['Hand picked', 'Deblurring'] : []);
    await app.store.update(paper.id, { folders: [] });
    await post(cookie, 'import/json', [row]);
    assert.deepEqual(app.store.get(paper.id).folders, []);
    await post(cookie, 'papers', record(role + ' Video Generation for Ferns', { autoTag: true }));
    assert.deepEqual(app.store.data.papers.at(-1).folders, role === 'editor' ? ['Video Generation'] : []);
    await post(cookie, 'import/bibtex', '@article{fern, title={' + role + ' Image Editing for Ferns}, author={Tavi Sprig}, year={2025}}');
    assert.deepEqual(app.store.data.papers.at(-1).folders, role === 'editor' ? ['Image Editing'] : []);
  }
  const disabled = await boot(t, { autoTagImports: false });
  const disabledOrigin = 'http://127.0.0.1:' + disabled.app.server.address().port;
  const response = await fetch(disabledOrigin + '/api/papers', {
    method: 'POST', headers: { Origin: disabledOrigin, Cookie: await disabled.login('admin', 'pdf-import-password'), 'Content-Type': 'application/json' },
    body: JSON.stringify(record('Toy Image Editing', { autoTag: true })),
  });
  assert.equal(response.status, 201);
  assert.deepEqual(disabled.app.store.data.papers[0].folders, []);
});

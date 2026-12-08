// Writer project templates in the library: bundled venue kits (with their license) and Admin-uploaded zips, one list
// (hidden ones for the Admin only), the zip Writer pulls over the private channel, and the Admin's upload, edit and
// delete. A file that is not a readable zip, or has no .tex file, is refused and never stored.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { WriterTemplates } from '../src/writer-templates.mjs';
import { SettingsStore } from '../src/settings-store.mjs';
import { readZip, writeZip } from '../src/zip.mjs';

const KITS = path.join(path.dirname(new URL(import.meta.url).pathname), 'fixtures', 'kits');
const wrapped = () => writeZip([
  { name: 'myvenue/main.tex', data: Buffer.from('\\documentclass{article}\n\\begin{document}x\\end{document}\n') },
  { name: 'myvenue/sec/intro.tex', data: Buffer.from('\\section{Intro}') },
  { name: 'myvenue/sty/venue.sty', data: Buffer.from('% sty') },
]);
async function store() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'writer-templates-'));
  const settingsStore = new SettingsStore(path.join(dir, 'settings.json'));
  await settingsStore.initialize();
  return { dir, templates: new WriterTemplates({ settingsStore, dataDir: dir, kitsDir: KITS }), settingsStore };
}

test('an upload is named from the file, hidden until offered, with Overleaf project paths', async () => {
  const { dir, templates } = await store();
  const made = await templates.upload(wrapped(), { name: 'My venue.zip' });
  assert.equal(made.name, 'My venue');
  assert.equal(made.hidden, true);
  assert.equal(made.main, 'main.tex');
  assert.equal(made.compiler, 'pdflatex');
  assert.deepEqual(made.texFiles, ['main.tex', 'sec/intro.tex']);
  assert.ok((await fs.stat(path.join(dir, 'writer-templates', made.id + '.zip'))).isFile());
  assert.equal((await templates.upload(wrapped(), { name: '' })).name, 'Uploaded template');
});

test('hidden templates: listed and zipped for the Admin only', async () => {
  const { templates } = await store();
  const made = await templates.upload(wrapped(), { name: 'Hidden' });
  assert.ok((await templates.list({ admin: true })).some((t) => t.id === made.id));
  assert.ok(!(await templates.list({ admin: false })).some((t) => t.id === made.id));
  await assert.rejects(templates.zip(made.id, { admin: false }), { status: 404, message: 'That template is no longer available.' });
  assert.ok((await templates.zip(made.id, { admin: true })).bytes.length > 0);
  await templates.update(made.id, { hidden: false });
  assert.ok((await templates.list({ admin: false })).some((t) => t.id === made.id));
});

test('update checks every field; kits are read-only; remove deletes the file', async () => {
  const { dir, templates } = await store();
  const made = await templates.upload(wrapped(), { name: 'Edit me' });
  await assert.rejects(templates.update(made.id, { main: 'nope.tex' }), { status: 400 });
  await assert.rejects(templates.update(made.id, { compiler: 'context' }), { status: 400 });
  await assert.rejects(templates.update(made.id, { name: '' }), { status: 400 });
  await assert.rejects(templates.update('kit-demo', { name: 'Mine' }), { status: 403 });
  const changed = await templates.update(made.id, { name: 'Venue 2027', description: 'For 2027.', main: 'sec/intro.tex', compiler: 'xelatex' });
  assert.deepEqual([changed.name, changed.description, changed.main, changed.compiler], ['Venue 2027', 'For 2027.', 'sec/intro.tex', 'xelatex']);
  await templates.remove(made.id);
  await assert.rejects(fs.stat(path.join(dir, 'writer-templates', made.id + '.zip')), { code: 'ENOENT' });
  await assert.rejects(templates.zip(made.id, { admin: true }), { status: 404 });
});

test('a kit lists with its license and zips without template.json, keeping its folders; a kit with no license file is left out', async () => {
  const { templates } = await store();
  const list = await templates.list({ admin: false });
  const kit = list.find((t) => t.id === 'kit-demo');
  assert.equal(kit.kind, 'kit'); assert.equal(kit.venue, 'DEMO'); assert.equal(kit.version, '2026');
  assert.deepEqual(kit.license, { name: 'Demo License', url: 'https://example.org/demo-kit' });
  assert.ok(!list.some((t) => t.id === 'kit-nolicense'));
  const { bytes, main, compiler } = await templates.zip('kit-demo', { admin: false });
  assert.deepEqual([main, compiler], ['main.tex', 'pdflatex']);
  assert.deepEqual(readZip(bytes).map((e) => e.name).sort(), ['LICENSE', 'main.tex', 'sty/demo.sty']);
  assert.equal(list.indexOf(kit), 0, 'kits come first');
});

test('what cannot be a template is refused and not stored', async () => {
  const { dir, templates } = await store();
  await assert.rejects(templates.upload(Buffer.from('nope'), { name: 'x' }), { status: 400, message: 'That file is not a zip archive LitraLib can read.' });
  await assert.rejects(templates.upload(writeZip([{ name: 'a.txt', data: Buffer.from('x') }]), { name: 'x' }), { status: 400, message: 'The zip has no .tex file.' });
  await assert.rejects(templates.upload(Buffer.alloc(50 * 1024 * 1024 + 1), { name: 'x' }), { status: 413 });
  assert.deepEqual(await fs.readdir(path.join(dir, 'writer-templates')).catch(() => []), []);
  assert.deepEqual((await templates.list({ admin: true })).filter((t) => t.kind === 'admin'), []);
});

const SECRET = crypto.randomBytes(32).toString('hex');
test('routes: the Writing page list, the Admin routes and the private list/zip actions', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'writer-templates-http-'));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'templates-admin-password', writingBase: 'https://paperlib.example/writer/', writerSsoSecret: SECRET, writerTemplateKits: KITS });
  try {
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${app.server.address().port}`;
    const req = (url, cookie, method = 'GET', body, type = 'application/json') => fetch(base + url, { method, headers: { Cookie: cookie, Origin: base, 'Content-Type': type }, ...(body === undefined ? {} : { body: type === 'application/json' ? JSON.stringify(body) : body }) });
    const login = async (username, password) => (await req('/api/session', '', 'POST', { username, password })).headers.get('set-cookie').split(';')[0];
    const agent = (body) => fetch(base + '/api/writing/agent', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + SECRET }, body: JSON.stringify(body) });
    const admin = await login('admin', 'templates-admin-password');
    const editor = await app.settingsStore.createAccount({ username: 'tpl-editor', role: 'editor', password: 'tpl-editor-password' });
    const editorCookie = await login('tpl-editor', 'tpl-editor-password');

    assert.equal((await req('/api/admin/writer-templates?name=x.zip', editorCookie, 'POST', wrapped(), 'application/zip')).status, 403);
    const refused = await req('/api/admin/writer-templates?name=x.zip', admin, 'POST', Buffer.from('nope'), 'application/zip');
    assert.equal(refused.status, 400);
    const uploaded = await req('/api/admin/writer-templates?name=Venue.zip', admin, 'POST', wrapped(), 'application/zip');
    assert.equal(uploaded.status, 201);
    const { template } = (await uploaded.json()).data;
    assert.deepEqual(template.texFiles, ['main.tex', 'sec/intro.tex']);

    const visible = async (cookie) => (await (await req('/api/writing/templates', cookie)).json()).data.templates.map((t) => t.id);
    assert.ok(!(await visible(editorCookie)).includes(template.id));
    assert.ok((await visible(admin)).includes(template.id));
    const patched = await req('/api/admin/writer-templates/' + template.id, admin, 'PATCH', { hidden: false, compiler: 'xelatex' });
    assert.equal(patched.status, 200);
    assert.ok((await visible(editorCookie)).includes(template.id));
    assert.ok((await visible(editorCookie)).includes('kit-demo'));

    const listed = await (await agent({ action: 'templates', accountId: editor.id })).json();
    assert.ok(listed.data.templates.some((t) => t.id === template.id));
    const zipped = await agent({ action: 'template-zip', accountId: editor.id, templateId: template.id });
    assert.equal(zipped.status, 200);
    assert.equal(zipped.headers.get('content-type'), 'application/zip');
    assert.equal(decodeURIComponent(zipped.headers.get('x-template-main')), 'main.tex');
    assert.equal(zipped.headers.get('x-template-compiler'), 'xelatex');
    assert.deepEqual(readZip(Buffer.from(await zipped.arrayBuffer())).map((e) => e.name).sort(), ['myvenue/main.tex', 'myvenue/sec/intro.tex', 'myvenue/sty/venue.sty']);
    const gone = await agent({ action: 'template-zip', accountId: editor.id, templateId: crypto.randomUUID() });
    assert.equal(gone.status, 404); assert.equal((await gone.json()).error.code, 'WRITER_TEMPLATE_GONE');

    assert.equal((await req('/api/admin/writer-templates/' + template.id, admin, 'DELETE')).status, 200);
    assert.ok(!(await visible(admin)).includes(template.id));
  } finally { await app.close(); await fs.rm(dir, { recursive: true, force: true }); }
});

test('a zip Writer could not import is refused at upload: too many files, too large unpacked, or a damaged file', async () => {
  const { dir, templates } = await store();
  const main = { name: 'main.tex', data: Buffer.from('\\documentclass{article}') };
  const many = writeZip([main, ...Array.from({ length: 2000 }, (_, i) => ({ name: `figs/${i}.txt`, data: Buffer.from('x') }))]);
  await assert.rejects(templates.upload(many, { name: 'many' }), { status: 400, message: 'The zip has more than 2,000 files. Writer cannot import it.' });
  const ignoredDoNotCount = writeZip([main, ...Array.from({ length: 2000 }, (_, i) => ({ name: `build/${i}.aux`, data: Buffer.from('x') }))]);
  assert.equal((await templates.upload(ignoredDoNotCount, { name: 'ok' })).main, 'main.tex');
  const huge = writeZip([main, { name: 'a.bin', data: Buffer.alloc(151 * 1024 * 1024) }, { name: 'b.bin', data: Buffer.alloc(151 * 1024 * 1024) }]);
  await assert.rejects(templates.upload(huge, { name: 'huge' }), { status: 400, message: 'The zip unpacks to more than 300 MB. Writer cannot import it.' });
  const damaged = Buffer.from(writeZip([main, { name: 'figs/a.png', data: Buffer.from('not really a png') }]));
  const second = damaged.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), damaged.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 4);
  damaged.writeUInt32LE((damaged.readUInt32LE(second + 16) ^ 1) >>> 0, second + 16);
  await assert.rejects(templates.upload(damaged, { name: 'damaged' }), { status: 400, message: 'That file is not a zip archive LitraLib can read.' });
  assert.deepEqual((await fs.readdir(path.join(dir, 'writer-templates'))).length, 1);
});

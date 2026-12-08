import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { test, before, after } from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { validateLatex, mathSegments, plainMath } from '../public/math-policy.js';
import { MathRenderer, safeMathSvg } from '../src/math-renderer.mjs';
import { parsePiSummary, normalizePiState, paperFingerprint } from '../src/pi-paper.mjs';
import { parseSlidesPlan, summaryFingerprint } from '../src/generated-slides-state.mjs';
import { paperInsightsPrompt } from '../src/pi-prompts.mjs';
import { slidesPrompt } from '../src/slides-prompt.mjs';
import { createPaperlibServer } from '../src/server.mjs';
import { OnlinePdfReader } from '../src/online-pdf.mjs';
import { fixtureAnalysisDownload } from './fixtures/analysis-pdf.mjs';
import { createSystemBackup, prepareSystemRestore } from '../src/system-backup.mjs';
import { readerTestPdf, readerSlidesPlan } from './fixtures/reader-pdf.mjs';
import { mathCases, exampleEquation } from './fixtures/math-cases.mjs';
import { jpegDimensions } from '../src/slides-pdf.mjs';
const execute = promisify(execFile);
let directory, config, renderer;
before(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-math-test-'));
  config = { piSandboxCommand: path.join(directory, 'sandbox') };
  await execute('cc', ['-O2', '-Wall', '-Wextra', '-Werror', new URL('../src/pi-sandbox.c', import.meta.url).pathname, '-o', config.piSandboxCommand]);
  renderer = new MathRenderer(config);
});
after(async () => { renderer?.close(); await fs.rm(directory, { recursive: true, force: true }); });
const summary = { tldr: 'Synthetic training example.', method: ['Evaluate a predictor and optimize the parameters.'], limitations: ['No empirical claims are available.'] };

test('Math policy accepts delimiters but rejects executable/link/macro commands and resource abuse', () => {
  assert.equal(validateLatex(String.raw`\frac{a}{b}`), String.raw`\frac{a}{b}`);
  for (const raw of [String.raw`\input{/etc/passwd}`, String.raw`\write18{touch file}`, String.raw`\href{https://example.com}{x}`, String.raw`\includegraphics{file:///etc/passwd}`, String.raw`\require{html}`, String.raw`\def\x{\x}\x`, String.raw`\htmlStyle{color:red}{x}`, '{'.repeat(41) + 'x' + '}'.repeat(41), 'x'.repeat(2001)]) assert.throws(() => validateLatex(raw), undefined, raw);
  const parsed = mathSegments(String.raw`Inline \(x_i\), display \[\frac{a}{b}\], $$y^2$$ and $z_t$; costs $5 and $10.`);
  assert.equal(parsed.filter(item => item.latex).length, 4);
  assert.ok(parsed.filter(item => item.text).map(item => item.text).join('').includes('$5 and $10'));
  assert.throws(() => safeMathSvg('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'));
  assert.throws(() => safeMathSvg('<svg xmlns="http://www.w3.org/2000/svg"><image href="file:///etc/passwd"/></svg>'));
  assert.throws(() => safeMathSvg('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>'));
  assert.throws(() => safeMathSvg('<svg xmlns="http://www.w3.org/2000/svg"><use href=https://example.com/x /></svg>'));
});

for (const sample of mathCases) test(`LaTeX typesetting and grounded structured output: ${sample.name}`, async () => {
  const svg = await renderer.render(sample.latex);
  assert.match(svg, /<path/); assert.doesNotMatch(svg, /<(?:script|image|foreignObject)\b/);
  const equation = exampleEquation(sample.latex);
  const parsed = parsePiSummary(JSON.stringify({ ...summary, equations: [equation] }), { sourceText: equation.sourceQuote });
  assert.equal(parsed.equations[0].latex, sample.latex);
  assert.equal(normalizePiState({ summary: parsed }).summary.equations[0].latex, sample.latex);
  assert.deepEqual(parsePiSummary(JSON.stringify({ ...summary, equations: [equation] }), { sourceText: 'Different source' }).equations, []);
  const prompt = paperInsightsPrompt({ text: equation.sourceQuote }); assert.match(prompt, /source-supported derivation/);
  const deckPrompt = slidesPrompt({ savedInsights: parsed }, 2); assert.match(deckPrompt, /equationView=walkthrough/);
});

test('Math PNG/JPEG is real visual output, cached, bounded, and independent of AI usage', async () => {
  const jpeg = await renderer.jpeg(mathCases[1].latex), size = jpegDimensions(jpeg);
  assert.ok(jpeg.length > 2000, 'Reject a blank white equation image'); assert.ok(size.width > 100); assert.ok(size.width <= 1600);
  const svg = await renderer.render(mathCases[1].latex); assert.equal(await renderer.render(mathCases[1].latex), svg);
  const entries = renderer.cache.size;
  await renderer.render('a+b', { cacheScope: 'alice' }); await renderer.render('a+b', { cacheScope: 'bob' });
  assert.equal(renderer.cache.size, entries + 2, 'Math cache entries must not be shared across accounts');
  for (let i = 0; i < 80; i++) renderer.rateLimit('math-test'); assert.throws(() => renderer.rateLimit('math-test'), error => error.code === 'MATH_RATE_LIMIT');
  const broken = new MathRenderer({ piSandboxCommand: '/missing/sandbox' }); await assert.rejects(broken.render('x'), /isolation is unavailable/); broken.close();
});

test('Equation slides reference saved insights only and retain legacy summary fingerprints', () => {
  const equation = exampleEquation(), raw = JSON.parse(readerSlidesPlan());
  raw.slides.splice(3, 0, { kind: 'equation', equationIndex: 0, title: 'Training objective', bullets: [equation.explanation] });
  const figures = [{ page: 1 }, { page: 2 }];
  const plan = parseSlidesPlan(JSON.stringify(raw), {}, figures, { equations: [equation] });
  assert.equal(plan[4].equationIndex, 0);
  assert.throws(() => parseSlidesPlan(JSON.stringify(raw), {}, figures), /unavailable equation/);
  assert.throws(() => parseSlidesPlan(readerSlidesPlan(), {}, figures, { equations: [equation] }), /omitted/);
  assert.equal(summaryFingerprint(summary), summaryFingerprint({ ...summary, equations: [] }));
  assert.notEqual(summaryFingerprint(summary), summaryFingerprint({ ...summary, equations: [equation] }));
});

test('Math endpoint requires sign-in, denies Visitors and cross-origin calls, uses no AI quota; equation deck survives backup', async () => {
  const dir = path.join(directory, 'api'), equation = exampleEquation();
  const plan = JSON.parse(readerSlidesPlan());
  plan.slides.splice(3, 0, { kind: 'equation', equationIndex: 0, title: 'Training objective', equationView: 'symbols', bullets: [equation.explanation] }, { kind: 'equation', equationIndex: 0, title: 'Compute the objective', equationView: 'walkthrough', bullets: equation.steps });
  const fixtureRead = async () => readerTestPdf({ figures: true });
  const app = await createPaperlibServer({ ...config, dataDir: dir, pdfDir: dir + '/pdfs', password: 'math-admin-password', onlinePdfReader: new OnlinePdfReader({ fetchPdf: fixtureRead, downloadAnalysis: fixtureAnalysisDownload(fixtureRead) }), slidesOptions: { runner: async () => ({ answer: JSON.stringify(plan), provider: 'test', model: 'test' }) } });
  await app.settingsStore.createAccount({ username: 'math-visitor', role: 'visitor', password: 'math-visitor-password' });
  await app.settingsStore.createAccount({ username: 'math-reader', role: 'user', password: 'math-reader-password' });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve)); const origin = `http://127.0.0.1:${app.server.address().port}`;
  const request = (url, cookie = '', method = 'GET', body, originHeader = origin) => fetch(origin + url, { method, headers: { Cookie: cookie, Origin: originHeader, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const login = async (username, password) => { const response = await request('/api/session', '', 'POST', { username, password }); assert.equal(response.status, 200); return response.headers.get('set-cookie').split(';')[0]; };
  try {
    const admin = await login('admin', 'math-admin-password'), visitor = await login('math-visitor', 'math-visitor-password'), user = await login('math-reader', 'math-reader-password');
    const route = '/api/math/render', payload = { latex: equation.latex };
    assert.equal((await request(route, '', 'POST', payload)).status, 401); assert.equal((await request(route, visitor, 'POST', payload)).status, 403);
    assert.equal((await request(route, user, 'POST', payload, 'https://example.com')).status, 403);
    assert.equal((await request(route, user)).status, 405);
    assert.equal((await request(route, user, 'POST', { latex: String.raw`\input{/etc/passwd}` })).status, 400);
    const response = await request(route, user, 'POST', payload); assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store'); assert.match((await response.json()).data.svg, /<path/);
    assert.equal(app.piService.usage.records().length, 0);
    const paper = await app.store.create({ title: 'Synthetic equation paper', arxiv: '1706.03762' });
    app.paperAssistant.data.sessions[paper.id] = { pi: { summary: { ...summary, equations: [equation], fingerprint: paperFingerprint(paper) }, chats: {} } }; await app.paperAssistant.persist();
    const start = await request(`/api/papers/${paper.id}/generated-slides`, admin, 'POST', {}); assert.equal(start.status, 202); const job = (await start.json()).data; await app.slidesService.queue;
    assert.equal(app.slidesService.jobs.get(job.id).status, 'completed', app.slidesService.jobs.get(job.id).error);
    const manifest = app.paperAssistant.data.sessions[paper.id].pi.generatedSlides; assert.equal(manifest.equations[0].latex, equation.latex);
    assert.equal(manifest.plan.filter(slide => slide.kind === 'equation').length, 2); assert.equal(app.piService.usage.records().length, 1);
    const backup = await createSystemBackup(app), restored = prepareSystemRestore(backup, app);
    assert.equal(restored.codexSessions.sessions[paper.id].pi.generatedSlides.equations[0].latex, equation.latex);
    assert.doesNotMatch(JSON.stringify(backup), /\/9j\/|%PDF-|<svg/);
    const text = await execute('/usr/bin/pdftotext', [path.join(dir, 'pdfs', manifest.storedName), '-']); assert.match(text.stdout, /SYMBOLS.*TERMS/); assert.match(text.stdout, /WALK THROUGH/);
    const stat = await fs.stat(path.join(dir, 'pdfs', manifest.storedName)); assert.ok(stat.size < 8 * 1024 * 1024);
  } finally { app.slidesService.invalidate(); await app.slidesService.queue; app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); }
});

test('plainMath shows delimited math as readable text for text-only places', () => {
  assert.equal(plainMath(String.raw`Loss \(\mathcal{L}_{\mathrm{rec}} + \lambda \cdot x^2\) costs $5, \(\alpha \le 0.5\)`), 'Loss L_rec + λ · x^2 costs $5, α ≤ 0.5');
  assert.equal(plainMath('No math here.'), 'No math here.');
});

test('inline math renders the whole expression as one image, not only its first piece', async () => {
  const width = (svg) => Number(svg.match(/viewBox="[-\d.]+ [-\d.]+ ([\d.]+)/)[1]);
  const inline = await renderer.render('x+y', { display: false }), display = await renderer.render('x+y', { display: true });
  assert.equal((inline.match(/<svg/g) || []).length, 1);
  assert.ok(Math.abs(width(inline) - width(display)) < 50, `inline width ${width(inline)} matches display width ${width(display)}`);
});

test('paper-source habits render: \\bm, and a stray alignment & outside an environment', async () => {
  for (const latex of [String.raw`\bm{\psi}_{est}(\bm{y})`, String.raw`\mathbf{z}_N&=\sqrt{\bar{\alpha}_N}\mathbf{z}`, 'R&I', String.raw`\begin{aligned} a &= b \\ c &= d \end{aligned}`]) {
    assert.match(await renderer.render(latex, { display: false }), /^<svg/, latex);
  }
});

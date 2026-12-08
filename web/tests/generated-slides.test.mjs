import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createPaperlibServer } from '../src/server.mjs';
import { paperFingerprint, normalizePiState } from '../src/pi-paper.mjs';
import { parseSlidesPlan, normalizeGeneratedSlides, summaryFingerprint, slideIdentityFingerprint, SLIDES_TEMPLATE_VERSION } from '../src/generated-slides-state.mjs';
import { slidesIdentityCases } from './fixtures/slides-identity-cases.mjs';
import { slidesPrompt } from '../src/slides-prompt.mjs';
import { paperFigureCandidates, chooseFigureCrop, grayImage, extractSlideFigures, extractSlideEvidence } from '../src/slides-figures.mjs';
import { renderSlidesPdf, jpegDimensions } from '../src/slides-pdf.mjs';
import { OnlinePdfReader } from '../src/online-pdf.mjs';
import { createSystemBackup, prepareSystemRestore } from '../src/system-backup.mjs';
import { readerTestPdf, readerSlidesPlan } from './fixtures/reader-pdf.mjs';
import { PI_MODEL, PI_PROVIDER } from '../src/pi-usage.mjs';
import { fixtureAnalysisDownload } from './fixtures/analysis-pdf.mjs';
import { exampleEquation } from './fixtures/math-cases.mjs';
import crypto from 'node:crypto';
import { GeneratedSlidesService } from '../src/generated-slides.mjs';
import { typstReady as checkTypstBinary } from '../src/slides-typst-runner.mjs';

const exec = promisify(execFile);
const summary = { tldr: 'A research architecture for image restoration processes input features into output features.', problem: ['Recover image details without losing structure.'], method: ['The research architecture extracts features.', 'Restoration processes the features.', 'The output features reconstruct the image.', 'Study the original paper for implementation details.'], contributions: ['An image restoration architecture.'], results: ['Quantitative evidence must be checked in the original paper.'], limitations: ['The fixture provides no numerical metrics.'], takeaways: ['Inspect the original figures and test the reported assumptions.'], readingGuide: ['Read Figure 1 and the method section.'], keywords: ['Image restoration'], categoryTags: ['Computer vision'] };

test('Pro slide generation uses selected Haiku/Luna, reuses Pi Claude securely, and shares quota with insights', async () => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'slides-model-choice-'));
  const sandbox=path.join(dir,'sandbox');
  await exec('cc',['-O2','-Wall','-Wextra','-Werror',new URL('../src/pi-sandbox.c',import.meta.url).pathname,'-o',sandbox]);
  const piAgentDir=path.join(dir,'agent');await fs.mkdir(piAgentDir);
  const auth=JSON.stringify({anthropic:{type:'api_key',key:'fixture-slide-pi-key'}});
  await fs.writeFile(path.join(piAgentDir,'auth.json'),auth,{mode:0o600});
  const bytes=readerTestPdf({figures:true});
  const evidence=await extractSlideEvidence(bytes,summary,{piSandboxCommand:sandbox},new AbortController().signal);
  // Reproduce the live Haiku failure shape: a source-grounded table with more
  // than one interpretation bullet. The model itself remains a test double.
  const resultSource = 'Baseline 75.0. Proposed 80.0.';
  evidence.text += '\n' + resultSource;
  const resultsPlan = JSON.parse(readerSlidesPlan());
  // Spec 2026-12-01 slides-novelty, per-row rule: a grounded table needs this paper's row, so Proposed is self.
  resultsPlan.slides.push({ kind: 'results', title: 'A controlled comparison supports a bounded result', bullets: ['Only the reported comparison is supported.', 'Do not extrapolate beyond this protocol.'], speakerNotes: 'Explain the same-protocol comparison.', table: { context: 'Synthetic fixture', columns: ['System', 'Score'], rows: [{ cells: ['Baseline', '75.0'], sourceQuote: 'Baseline 75.0.' }, { cells: ['Proposed', '80.0'], sourceQuote: 'Proposed 80.0.', self: true }] } });
  const calls=[];
  const app=await createPaperlibServer({dataDir:dir,pdfDir:dir+'/pdfs',piAgentDir,piSandboxCommand:sandbox,password:'slides-model-password',
    aiConnectionOptions:{catalog:async()=>[{id:'anthropic',name:'Anthropic',models:[{id:'claude-haiku-5-5',name:'Haiku'}]}]},
    onlinePdfReader:new OnlinePdfReader({fetchPdf:async()=>bytes,downloadAnalysis:fixtureAnalysisDownload(async()=>bytes)}),
    slidesOptions:{figureReader:async()=>evidence,runner:async({config})=>{const selected=config.piConnectionModel();calls.push(selected);if(selected.provider==='anthropic')assert.equal(config.resolvePiConnection().credential.key,'fixture-slide-pi-key');else assert.equal(config.resolvePiConnection(),null);return {...selected,answer:JSON.stringify(resultsPlan)};}},
  });
  try {
    const paper=await app.store.create({title:'Original research architecture',authors:'Ada',arxiv:'1706.03762'});
    app.paperAssistant.data.sessions[paper.id]={pi:{summary:{...summary,fingerprint:paperFingerprint(paper),createdAt:'2026-10-20'}}};
    app.settingsStore.data.piInsightsShared=true;
    await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${app.server.address().port}`;
    const request=(cookie,url,method='GET',body)=>fetch(origin+url,{method,headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
    const route='/api/papers/'+paper.id+'/generated-slides';
    for(const role of ['user-pro','editor-pro','editor','user','visitor']) {
      const account=await app.settingsStore.createAccount({username:role,role,password:'slides-model-user-password'});
      const login=await request('','/api/session','POST',{username:role,password:'slides-model-user-password'});assert.equal(login.status,200);const cookie=login.headers.get('set-cookie').split(';')[0];
      if(!['user-pro','editor-pro'].includes(role)){assert.equal((await request(cookie,route,'POST',{modelChoice:'haiku'})).status,403);continue;}
      for(const choice of ['haiku','luna']) {
        let release;
        if(role==='user-pro'&&choice==='haiku')app.piService.queue=new Promise(resolve=>release=resolve);
        const response=await request(cookie,route,'POST',{modelChoice:choice});assert.equal(response.status,202);
        const job=(await response.json()).data;assert.equal(job.model,choice==='haiku'?'claude-haiku-5-5':PI_MODEL);
        assert.doesNotMatch(JSON.stringify(job),/fixture-slide-pi-key|credential|connection/);
        if(release){
          assert.equal((await request(cookie,route,'POST',{modelChoice:'luna'})).status,409);
          await fs.writeFile(path.join(piAgentDir,'auth.json'),JSON.stringify({anthropic:{type:'api_key',key:'fixture-rotated-slide-key'}}));
          release();
        }
        await app.slidesService.queue;
        assert.equal(app.slidesService.jobs.get(job.id).status,'completed',app.slidesService.jobs.get(job.id).error);
        if(release)await fs.writeFile(path.join(piAgentDir,'auth.json'),auth);
        const manifest=app.paperAssistant.data.sessions[paper.id].pi.generatedSlides;
        assert.equal(manifest.model,job.model);assert.equal(manifest.provider,choice==='haiku'?'anthropic':PI_PROVIDER);
        // Spec 2026-12-01 slides-novelty: the unroled results slide is promoted to the headline, right after contributions.
        assert.equal(manifest.plan[2].role, 'headline');
        assert.deepEqual(manifest.plan[2].bullets, ['Only the reported comparison is supported.']);
        assert.match(manifest.plan[2].speakerNotes, /Do not extrapolate beyond this protocol/);
        assert.match(app.slidesService.metadata(paper).presenterNotes.find(note => note.slide === 2).notes, /Do not extrapolate beyond this protocol/);
        const pdf=await request(cookie,route+'/pdf');assert.equal(pdf.status,200);assert.equal((await pdf.arrayBuffer()).byteLength,manifest.size);
        assert.equal(app.piService.usage.history(account.id)[0].model,job.model);
        assert.equal(app.piService.usage.history(account.id)[0].action,'slides');
      }
      assert.equal(app.piService.usage.overview(account.id).used,2);
      assert.equal((await request(cookie,route,'POST',{modelChoice:'untrusted-model'})).status,400);
      if(role==='user-pro') {
        for(let i=0;i<8;i++)await app.piService.usage.reserve({id:'insight-usage-'+i,action:'summarize'},paper,{accountId:account.id,role});
        for(const modelChoice of ['haiku','luna'])assert.equal((await request(cookie,route,'POST',{modelChoice})).status,429);
        assert.equal(app.piService.usage.overview(account.id).used,10);
      }
    }
    assert.equal(calls.length,4);assert.equal(await fs.readFile(path.join(piAgentDir,'auth.json'),'utf8'),auth);
  } finally {app.slidesService.invalidate();await app.slidesService.queue;app.server.closeAllConnections();await new Promise(resolve=>app.server.close(resolve));await fs.rm(dir,{recursive:true,force:true});}
});

test('Figure discovery requires real figure captions, bounds pages, and rejects invalid coordinates', () => {
  const block = '<block xMin="20" yMin="200" xMax="550" yMax="230"><line><word>Figure</word><word>1:</word><word>Original architecture and restoration features.</word></line></block>';
  const page = `<page width="612" height="792">${block}</page>`;
  const figures = paperFigureCandidates(page.repeat(45));
  assert.equal(figures.length, 40); assert.equal(figures[0].page, 1); assert.equal(figures[0].label, 'Figure 1'); assert.equal(figures[0].cropBottom, 197);
  assert.deepEqual(paperFigureCandidates(page.replace('Figure', 'References')), []);
  assert.deepEqual(paperFigureCandidates(page.replace('1:', '1 shows')), []); // Body references must not masquerade as captions.
  assert.deepEqual(paperFigureCandidates(page.replace('width="612"', 'width="999999"')), []);
  const prose = '<block xMin="20" yMin="40" xMax="550" yMax="100">' + Array.from({ length: 4 }, () => '<line>' + '<word>paragraph</word>'.repeat(10) + '</line>').join('') + '</block>';
  const withProse = paperFigureCandidates(page.replace(block, prose + block));
  assert.equal(withProse[0].cropTop, 106); // Skip preceding body paragraphs, not diagram labels.
  const heading = '<block xMin="20" yMin="40" xMax="550" yMax="60"><line><word>Preprint</word></line></block>';
  assert.equal(paperFigureCandidates(page.replace(block, heading + block).repeat(2))[1].cropTop, 68);
  assert.equal(paperFigureCandidates(page.replace(block, heading.replace('Preprint', 'Input features') + block).repeat(2))[1].cropTop, 0, 'Do not mistake diagram labels for running headings');
});

test('A side caption crops the drawn figure beside it only when the page above the caption is blank', () => {
  // Modelled on KernelGAN page 6: a wrapfigure whose narrow caption sits at the top right.
  const box = (x0, y0, x1, y1, lines) => `<block xMin="${x0}" yMin="${y0}" xMax="${x1}" yMax="${y1}">${lines.map(line => '<line>' + line.split(' ').map(word => `<word>${word}</word>`).join('') + '</line>').join('')}</block>`;
  const body = (y0, y1) => box(108, y0, 505, y1, Array.from({ length: 6 }, () => Array(14).fill('paragraph').join(' ')));
  const caption = box(367, 96, 504, 104, ['Figure 4: Deep linear G: A 6 layer']) + box(367, 106, 505, 164, ['convolutional network without non-', 'linear activations.']);
  const [side] = paperFigureCandidates(`<page width="612" height="792">${caption}${body(199, 386)}</page>`);
  const joined = 'Figure 4: Deep linear G: A 6 layer convolutional network without non- linear activations.';
  assert.equal(side.caption, 'Figure 4: Deep linear G: A 6 layer');
  assert.deepEqual([side.cropTop, side.cropBottom], [0, 93]);
  assert.deepEqual(side.side, { cropTop: 0, cropBottom: 196, cropLeft: 0, cropRight: 363, caption: joined, blank: { left: 367, right: 505, top: 0, bottom: 93 } });
  const rightSide = paperFigureCandidates(`<page width="612" height="792">${box(108, 96, 245, 104, ['Figure 4: Deep linear G: A 6 layer'])}${body(199, 386)}</page>`)[0];
  assert.deepEqual([rightSide.side.cropLeft, rightSide.side.cropRight], [249, 612]);
  // A 612x792 page rendered at 1 px per point, with ink painted in the given rectangles.
  const page = (...rects) => {
    const gray = { width: 612, height: 792, data: Buffer.alloc(612 * 792, 255) };
    for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) gray.data.fill(0, y * 612 + x0, y * 612 + x1);
    return gray;
  };
  assert.deepEqual(chooseFigureCrop(side, page([110, 70, 360, 195])), { cropTop: 0, cropBottom: 196, cropLeft: 0, cropRight: 363, caption: joined });
  // Two figures side by side, each captioned underneath: drawing above the caption keeps the crop above it.
  assert.deepEqual(chooseFigureCrop(side, page([110, 70, 360, 195], [370, 20, 500, 90])), { cropTop: 0, cropBottom: 93 });
  assert.equal(chooseFigureCrop({ ...side, cropBottom: 20 }, page([370, 20, 500, 90])), null, 'Neither crop has the figure');
  assert.deepEqual(chooseFigureCrop(side, null), { cropTop: 0, cropBottom: 93 });
  assert.deepEqual(grayImage(Buffer.concat([Buffer.from('P5\n2 1\n255\n'), Buffer.from([0, 255])])), { width: 2, height: 1, data: Buffer.from([0, 255]) });
  assert.throws(() => grayImage(Buffer.from('P6\n2 1\n255\n')), /could not be measured/);
  // Captions under their figure are never offered a side crop when body text sits beside them.
  const column = box(320, 80, 505, 400, Array.from({ length: 20 }, () => Array(8).fill('paragraph').join(' ')));
  const twoColumn = paperFigureCandidates(`<page width="612" height="792">${column}${box(108, 300, 300, 318, ['Figure 3: A left-column figure caption', 'that wraps onto a second line.'])}</page>`)[0];
  assert.equal(twoColumn.side, undefined); assert.equal(twoColumn.cropBottom, 297);
  const centered = paperFigureCandidates(`<page width="612" height="792">${body(60, 120)}${box(250, 300, 360, 308, ['Figure 2: Overview.'])}</page>`)[0];
  assert.equal(centered.side, undefined); assert.equal(centered.cropBottom, 297);
});

test('Slides keep one cover and at most 15 content slides, with traceable original figures', () => {
  const figures = Array.from({ length: 6 }, (_, i) => ({ page: i + 1, label: `Figure ${i + 1}`, caption: 'Architecture for image restoration and feature processing.' }));
  const plan = parseSlidesPlan(readerSlidesPlan(), { title: 'Research paper', authors: 'Ada' }, figures);
  assert.equal(plan[0].kind, 'cover'); assert.ok(plan.length <= 16);
  assert.equal(plan.filter(slide => slide.kind === 'figure').length, 2);
  assert.equal(plan.filter(slide => slide.kind === 'cover').length, 1);
  assert.throws(() => parseSlidesPlan(readerSlidesPlan(), {}, []));
  const oversized = JSON.parse(readerSlidesPlan()); while (oversized.slides.length < 16) oversized.slides.push(oversized.slides[0]);
  assert.throws(() => parseSlidesPlan(JSON.stringify(oversized), {}, figures), /3 to 15/);
  const invalid = JSON.parse(readerSlidesPlan()); invalid.slides[4].figureIndex = 999;
  assert.throws(() => parseSlidesPlan(JSON.stringify(invalid), {}, figures), /unavailable/);
  assert.throws(() => parseSlidesPlan('not JSON', {}, figures));
  assert.throws(() => jpegDimensions(Buffer.from('not an image')));
  assert.equal(normalizeGeneratedSlides({ storedName: '../../secret.pdf' }), undefined);
  assert.doesNotThrow(() => parseSlidesPlan(JSON.stringify({ ...JSON.parse(readerSlidesPlan()), presentation: null }), {}, figures));
});

for (const sample of slidesIdentityCases) test(`Slide identity grounding: ${sample.name}`, () => {
  const figures = [{ page: 1, caption: 'Architecture' }, { page: 2, caption: 'Evidence' }];
  const raw = readerSlidesPlan({ presentation: { institutions: sample.institutions || [], publication: sample.publication || {} } });
  const plan = parseSlidesPlan(raw, sample.paper, figures, { frontMatterText: sample.frontMatterText || '' });
  if (sample.expectedVenue !== undefined) assert.equal(plan[0].identity.publication.name, sample.expectedVenue);
  if (sample.expectedInstitution !== undefined) assert.equal(plan[0].identity.institutions[0]?.name || '', sample.expectedInstitution);
  assert.equal(plan[3].layout, 'comparison'); assert.equal(plan[4].layout, 'steps');
  assert.ok(plan[4].takeaway); assert.equal(plan[5].section, 'Evidence');
  assert.match(slidesPrompt({ frontMatterText: sample.frontMatterText || '', metadata: sample.paper }, figures.length), /shared|frontMatterText/);
});

test('Original vector figures render offline in the sandbox, producing a real PDF with selectable text', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-slides-render-'));
  try {
    const sandbox = path.join(dir, 'sandbox');
    await exec('cc', ['-O2', '-Wall', '-Wextra', '-Werror', new URL('../src/pi-sandbox.c', import.meta.url).pathname, '-o', sandbox]);
    const evidence = await extractSlideEvidence(readerTestPdf({ figures: true }), summary, { piSandboxCommand: sandbox }, new AbortController().signal);
    const { figures } = evidence;
    assert.ok(evidence.frontMatterText); assert.doesNotMatch(evidence.frontMatterText, /Page 2/);
    assert.equal(figures.length, 3); assert.equal(figures[0].label, 'Figure 1');
    assert.ok(jpegDimensions(figures[0].jpeg).width > 500);
    const plan = parseSlidesPlan(readerSlidesPlan(), { title: 'Research architecture', authors: 'Ada', institution: 'Example University', booktitle: 'Example Vision Conference', year: '2026', doi: '10.1234/example' }, figures);
    const pdf = renderSlidesPdf({ plan, figures, paper: { title: 'Research architecture' }, createdAt: '2026-10-17' });
    const filename = path.join(dir, 'deck.pdf'); await fs.writeFile(filename, pdf);
    const info = await exec('/usr/bin/pdfinfo', [filename]); assert.match(info.stdout, new RegExp(`Pages:\\s+${plan.length}`)); assert.match(info.stdout, /960 x 540/);
    const extracted = await exec('/usr/bin/pdftotext', [filename, '-']); assert.match(extracted.stdout, /Original paper evidence/); assert.match(extracted.stdout, /original page region/); assert.match(extracted.stdout, /Limitations/);
    for (const value of ['Example University', 'Example Vision Conference', '2026', 'doi.org/10.1234/example', 'INSTITUTIONS', 'WHY IT MATTERS', 'Each processing stage']) assert.ok(extracted.stdout.includes(value), value);
    assert.doesNotMatch(pdf.toString('latin1'), /\/JavaScript|\/Launch|\/OpenAction/);
    await assert.rejects(extractSlideFigures(readerTestPdf(), summary, { piSandboxCommand: sandbox }, new AbortController().signal), /No figure captions/);
    await assert.rejects(extractSlideFigures(readerTestPdf({ figures: true }), summary, { piSandboxCommand: '/missing/sandbox' }, new AbortController().signal), /isolation is unavailable/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('Pi slide API enforces insight policy and shared quota, keeps uploads, persists provenance and logs every accepted task', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-slides-api-'));
  const sandbox = path.join(dir, 'sandbox');
  await exec('cc', ['-O2', '-Wall', '-Wextra', '-Werror', new URL('../src/pi-sandbox.c', import.meta.url).pathname, '-o', sandbox]);
  let providerReads = 0;
  let modelCalls = 0, capturedPrompt = '';
  const fixtureRead = async () => { providerReads++; return readerTestPdf({ figures: true }); };
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + '/pdfs', password: 'slides-admin-test-password', piSandboxCommand: sandbox, slidesOptions: { runner: async ({ prompt }) => { modelCalls++; capturedPrompt = prompt; const plan = JSON.parse(readerSlidesPlan()); plan.slides[0].speakerNotes = 'Explain the source-supported mechanism before moving to the next claim.'; return { answer: JSON.stringify(plan), provider: 'test', model: 'test' }; } }, onlinePdfReader: new OnlinePdfReader({ fetchPdf: fixtureRead, downloadAnalysis: fixtureAnalysisDownload(fixtureRead) }) });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const request = (url, cookie = '', method = 'GET', body, extra = {}) => fetch(base + url, { method, headers: { Cookie: cookie, Origin: base, 'Content-Type': 'application/json', ...extra }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const login = async (username, password = 'slides-role-test-password') => { const response = await request('/api/session', '', 'POST', { username, password }); assert.equal(response.status, 200); return response.headers.get('set-cookie').split(';')[0]; };
  try {
    const admin = await login('admin', 'slides-admin-test-password'), cookies = { admin };
    for (const role of ['editor', 'editor-pro', 'user', 'user-pro', 'visitor']) { await app.settingsStore.createAccount({ username: role, role, password: 'slides-role-test-password' }); cookies[role] = await login(role); }
    const paper = await app.store.create({ title: 'Original research architecture', authors: 'Ada', arxiv: '1706.03762' });
    await fs.mkdir(dir + '/pdfs', { recursive: true }); await fs.writeFile(dir + '/pdfs/uploaded.pdf', readerTestPdf());
    paper.slides = { storedName: 'uploaded.pdf', name: 'uploaded.pdf', size: readerTestPdf().length };
    await app.store.persist();
    app.paperAssistant.data.sessions[paper.id] = { threadId: '', messages: [], pi: { summary: { ...summary, fingerprint: paperFingerprint(paper), createdAt: '2026-10-17' }, chats: { admin: [{ role: 'user', content: 'PRIVATE QUESTION', createdAt: '2026-10-17' }] } } };
    await app.paperAssistant.persist();
    const route = `/api/papers/${paper.id}/generated-slides`, library = app.store.snapshot();
    assert.equal((await request(route)).status, 401);
    for (const role of ['user', 'user-pro', 'visitor']) assert.equal((await request(route, cookies[role], 'POST', {})).status, 403);
    const response = await request(route, cookies.editor, 'POST', {}); assert.equal(response.status, 202);
    const job = (await response.json()).data;
    assert.equal((await request(`/api/slides/jobs/${job.id}`, cookies['editor-pro'])).status, 404);
    await app.slidesService.queue;
    assert.equal(app.slidesService.jobs.get(job.id).status, 'completed', app.slidesService.jobs.get(job.id).error);
    const manifest = app.paperAssistant.data.sessions[paper.id].pi.generatedSlides;
    assert.equal(manifest.templateVersion, SLIDES_TEMPLATE_VERSION); assert.equal(manifest.identityFingerprint, slideIdentityFingerprint(paper));
    assert.equal(app.slidesService.metadata(paper).presenterNotes[0].notes, manifest.plan[1].speakerNotes);
    assert.doesNotMatch(JSON.stringify(app.slidesService.metadata(paper)), /PRIVATE QUESTION|storedName/);
    assert.deepEqual(normalizeGeneratedSlides(manifest).plan[0].identity, manifest.plan[0].identity);
    const previousTemplate = { ...manifest }; delete previousTemplate.templateVersion; delete previousTemplate.identityFingerprint;
    assert.equal(normalizeGeneratedSlides(previousTemplate).templateVersion, 1);
    assert.ok(manifest.slideCount <= 16); assert.equal(manifest.figures.length, 3); assert.equal(providerReads, 1);
    assert.ok(normalizePiState(app.paperAssistant.data.sessions[paper.id].pi).generatedSlides);
    assert.equal(app.piService.usage.records().length, 1); assert.equal(app.piService.usage.records()[0].action, 'slides'); assert.equal(modelCalls, 1);
    assert.match(capturedPrompt, /savedInsights/); assert.match(capturedPrompt, /originalPaperText/); assert.doesNotMatch(capturedPrompt, /PRIVATE QUESTION/);
    assert.match(capturedPrompt, /"figures":\[\{"index":0,[^\]]*"role":"[a-z]*","supplementary":(true|false)\}/);
    assert.deepEqual(app.store.snapshot(), library); assert.equal(paper.slides.storedName, 'uploaded.pdf');
    const info = await (await request(route, cookies.editor)).json(); assert.equal(info.data.available, true); assert.equal(info.data.slides.stale, false); assert.doesNotMatch(JSON.stringify(info), /PRIVATE QUESTION|storedName|plan|fingerprint/i);
    assert.equal(info.data.slides.templateUpdateAvailable, false);
    app.paperAssistant.data.sessions[paper.id].pi.generatedSlides = previousTemplate;
    assert.equal(app.slidesService.metadata(paper).templateUpdateAvailable, true);
    app.paperAssistant.data.sessions[paper.id].pi.generatedSlides = manifest;
    paper.journal = 'New venue'; assert.equal(app.slidesService.metadata(paper).stale, true); delete paper.journal;
    const pdf = await request(route + '/pdf', admin); assert.equal(pdf.status, 200); assert.equal(pdf.headers.get('cache-control'), 'no-store'); assert.equal((await pdf.arrayBuffer()).byteLength, manifest.size);
    const range = await request(route + '/pdf', admin, 'GET', undefined, { Range: 'bytes=0-4' }); assert.equal(range.status, 206); assert.equal(await range.text(), '%PDF-');
    assert.equal((await request(route + '/pdf', cookies.visitor)).status, 403);
    assert.equal((await request(route, cookies.visitor)).status, 403);
    app.settingsStore.data.piInsightsShared = true;
    assert.equal((await request(route + '/pdf', cookies.user)).status, 200); assert.equal((await request(route, cookies.user, 'POST', {})).status, 403);
    assert.equal((await (await request(route, cookies.user)).json()).data.slides.presenterNotes[0].notes, manifest.plan[1].speakerNotes);
    app.settingsStore.data.piInsightsShared = false;
    assert.equal((await request(route + '/pdf', cookies.user)).status, 403); assert.equal((await request(route + '/pdf', cookies['user-pro'])).status, 403);
    assert.equal((await request(route, cookies.user)).status, 403);
    paper.title = 'Changed paper'; assert.equal((await request(route, admin, 'POST', {})).status, 409); paper.title = library.papers[0].title;
    const backup = await createSystemBackup(app); assert.equal(backup.includesPdfFiles, false);
    const restored = prepareSystemRestore(backup, app); assert.equal(restored.codexSessions.sessions[paper.id].pi.generatedSlides.storedName, manifest.storedName);
    assert.deepEqual(restored.codexSessions.sessions[paper.id].pi.generatedSlides.plan[0].identity, manifest.plan[0].identity);
    assert.equal(restored.codexSessions.sessions[paper.id].pi.generatedSlides.plan[1].speakerNotes, manifest.plan[1].speakerNotes);
    assert.equal(summaryFingerprint(restored.codexSessions.sessions[paper.id].pi.summary), manifest.summaryFingerprint);
    assert.doesNotMatch(JSON.stringify(backup), /\/9j\/|%PDF-/); // no source/generated PDF or image bytes in JSON
    const originalReader = app.slidesService.figureReader;
    let entered, release;
    const reading = new Promise(resolve => { entered = resolve; });
    app.slidesService.figureReader = async () => { entered(); return new Promise(resolve => { release = resolve; }); };
    const cancelling = (await (await request(route, admin, 'POST', {})).json()).data;
    await reading;
    const duplicate = (await (await request(route, admin, 'POST', {})).json()).data; assert.equal(duplicate.id, cancelling.id);
    assert.equal((await request(`/api/slides/jobs/${cancelling.id}`, cookies.editor, 'DELETE')).status, 404);
    assert.equal((await request(`/api/slides/jobs/${cancelling.id}`, admin, 'DELETE')).status, 200);
    release([]); await app.slidesService.queue;
    assert.equal(app.slidesService.jobs.get(cancelling.id).status, 'cancelled'); assert.equal(app.paperAssistant.data.sessions[paper.id].pi.generatedSlides.storedName, manifest.storedName);
    app.slidesService.figureReader = async () => { throw new Error('Fixture: original figures unavailable'); };
    const failure = (await (await request(route, admin, 'POST', {})).json()).data; await app.slidesService.queue;
    assert.equal(app.slidesService.jobs.get(failure.id).status, 'failed'); assert.equal(app.paperAssistant.data.sessions[paper.id].pi.generatedSlides.storedName, manifest.storedName);
    assert.ok(await fs.stat(dir + '/pdfs/' + manifest.storedName));
    app.slidesService.figureReader = originalReader;
    const repeated = await request(route, admin, 'POST', {}); assert.equal(repeated.status, 202); await app.slidesService.queue;
    const next = app.paperAssistant.data.sessions[paper.id].pi.generatedSlides; assert.notEqual(next.storedName, manifest.storedName); await assert.rejects(fs.stat(dir + '/pdfs/' + manifest.storedName)); assert.ok(await fs.stat(dir + '/pdfs/uploaded.pdf'));
    await fs.rm(dir + '/pdfs/' + next.storedName);
    assert.equal((await (await request(route, admin)).json()).data.available, false); assert.equal((await request(route + '/pdf', admin)).status, 404);
    assert.equal((await request(route, admin, 'POST', {})).status, 429);
    assert.equal(app.piService.usage.records().length, 4); assert.equal(modelCalls, 2);
    assert.deepEqual(app.piService.usage.records().map(record => record.status), ['completed', 'cancelled', 'failed', 'completed']);
    const editorAccount = app.settingsStore.data.accounts.find(account => account.username === 'editor');
    for (let i = 1; i < 5; i++) await app.piService.usage.reserve({ id: `editor-slides-quota-${i}`, action: 'slides' }, paper, { accountId: editorAccount.id, role: 'editor' });
    assert.equal(app.piService.usage.overview(editorAccount.id).used, 5);
    const exhausted = await request(route, cookies.editor, 'POST', {}); assert.equal(exhausted.status, 429); assert.equal((await exhausted.json()).error.code, 'PI_WEEKLY_LIMIT');
  } finally { app.slidesService.invalidate(); await app.slidesService.queue; app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
});

// Task 5: the Typst renderer is used when it is ready and clean; otherwise renderSlidesPdf, with one warning line.
let typstFixture;
const typstFixtureDir = () => typstFixture ??= (async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'slides-typst-service-')), sandbox = path.join(dir, 'sandbox');
  await exec('cc', ['-O2', '-Wall', '-Wextra', '-Werror', new URL('../src/pi-sandbox.c', import.meta.url).pathname, '-o', sandbox]);
  const evidence = await extractSlideEvidence(readerTestPdf({ figures: true }), summary, { piSandboxCommand: sandbox }, new AbortController().signal);
  return { dir, sandbox, evidence };
})();
test.after(async () => { if (typstFixture) await fs.rm((await typstFixture).dir, { recursive: true, force: true }); });
const FAKE_TYPST_PDF = Buffer.from('%PDF-1.7 fake typst deck');
const goodReport = ({ plan }) => plan.map((slide, index) => ({ n: index, kind: slide.kind, variant: 'text', figureShare: 0.456, limitedByAspect: false, minText: 22.349, contentFill: 0.8, atMax: false, overflow: false }));
async function runSlides({ typstRenderer, typstReady = async () => true, equations = [], mathRenderer, config = {}, onJob } = {}) {
  const { dir, sandbox, evidence } = await typstFixtureDir();
  const work = await fs.mkdtemp(path.join(dir, 'run-')), pdfDir = path.join(work, 'pdfs');
  await fs.mkdir(pdfDir); await fs.writeFile(path.join(pdfDir, 'source.pdf'), readerTestPdf({ figures: true }));
  const paper = { id: crypto.randomUUID(), title: 'Original research architecture', authors: 'Ada', arxiv: '1706.03762', pdf: { storedName: 'source.pdf' } };
  const plan = JSON.parse(readerSlidesPlan());
  if (equations.length) plan.slides.splice(3, 0, { kind: 'equation', equationIndex: 0, title: 'Training objective', equationView: 'symbols', bullets: [equations[0].explanation] }, { kind: 'equation', equationIndex: 0, title: 'Compute the objective', equationView: 'walkthrough', bullets: equations[0].steps });
  const pi = { summary: { ...summary, ...(equations.length ? { equations } : {}), fingerprint: paperFingerprint(paper), createdAt: '2026-12-01' } };
  const assistant = { data: { sessions: { [paper.id]: { pi } } }, persist: async () => {} };
  const math = mathRenderer ?? { render: async () => '<svg xmlns="http://www.w3.org/2000/svg"></svg>', jpeg: async () => Buffer.from('jpeg') };
  const service = new GeneratedSlidesService({ pdfDir, piSandboxCommand: sandbox, ...config }, assistant, { getPaper: () => paper, mathRenderer: math, authorize: () => true, figureReader: async () => evidence, runner: async () => ({ answer: JSON.stringify(plan), provider: 'test', model: 'test' }), usage: { update: async () => {}, markCallStarted: async () => {} }, typstReady, typstRenderer });
  const job = { id: crypto.randomUUID(), paperId: paper.id, accountId: 'account-1', status: 'queued', createdAt: new Date().toISOString(), controller: new AbortController(), epoch: 0 };
  onJob?.(job);
  const warnings = [], original = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try { await service.execute(job, structuredClone(paper), structuredClone(pi.summary)); } finally { console.warn = original; }
  const manifest = assistant.data.sessions[paper.id].pi.generatedSlides;
  const stored = manifest ? await fs.readFile(path.join(pdfDir, manifest.storedName)) : null;
  return { job, paper, manifest, stored, warnings: warnings.filter(line => line.includes('typst fallback')), allWarnings: warnings, pdfDir };
}

test('A clean Typst render is stored and recorded with a rounded layout report', async () => {
  let received;
  const run = await runSlides({ typstRenderer: async input => { received = input; return { pdf: FAKE_TYPST_PDF, report: goodReport(input) }; } });
  assert.equal(run.job.status, 'completed', run.job.error);
  assert.deepEqual(run.stored, FAKE_TYPST_PDF); assert.equal(run.manifest.size, FAKE_TYPST_PDF.length);
  assert.equal(run.manifest.renderer, 'typst'); assert.deepEqual(run.warnings, []);
  assert.equal(run.manifest.layoutReport.length, run.manifest.slideCount);
  assert.deepEqual(run.manifest.layoutReport[0], { n: 0, variant: 'text', figureShare: 0.46, minText: 22.35, contentFill: 0.8, atMax: false, overflow: false });
  assert.ok(received.signal && received.config.pdfDir && received.createdAt && received.paper.id);
  assert.equal(run.manifest.createdAt, received.createdAt);
});

test('A Typst failure falls back to the PDF writer with one warning line', async () => {
  const run = await runSlides({ typstRenderer: async () => { throw Object.assign(new Error('compile failed: PRIVATE PAPER TEXT'), { code: 'TYPST_FAILED' }); } });
  assert.equal(run.job.status, 'completed', run.job.error);
  assert.equal(run.manifest.renderer, 'pdf'); assert.equal(run.manifest.layoutReport, undefined);
  assert.equal(run.stored.subarray(0, 5).toString(), '%PDF-'); assert.notDeepEqual(run.stored, FAKE_TYPST_PDF);
  assert.deepEqual(run.warnings, [`slides: typst fallback for paper ${run.paper.id}: TYPST_FAILED`]);
  assert.doesNotMatch(run.warnings[0], /PRIVATE/);
});

test('Any overflow in the layout report falls back and the warning names the slides', async () => {
  const run = await runSlides({ typstRenderer: async input => ({ pdf: FAKE_TYPST_PDF, report: goodReport(input).map(item => [3, 5].includes(item.n) ? { ...item, overflow: true } : item) }) });
  assert.equal(run.job.status, 'completed', run.job.error);
  assert.equal(run.manifest.renderer, 'pdf'); assert.notDeepEqual(run.stored, FAKE_TYPST_PDF);
  assert.equal(run.warnings.length, 1); assert.ok(run.warnings[0].length <= 500);
  assert.equal(run.warnings[0], `slides: typst fallback for paper ${run.paper.id}: TYPST_OVERFLOW; overflow on slides 3, 5`);
});

test('A malformed or oversized Typst result falls back instead of failing the job', async () => {
  const bad = await runSlides({ typstRenderer: async () => ({ pdf: 'not bytes', report: [] }) });
  assert.equal(bad.job.status, 'completed', bad.job.error); assert.equal(bad.manifest.renderer, 'pdf'); assert.equal(bad.warnings.length, 1);
  const huge = await runSlides({ typstRenderer: async input => ({ pdf: Buffer.alloc(8 * 1024 * 1024 + 1), report: goodReport(input) }) });
  assert.equal(huge.job.status, 'completed', huge.job.error); assert.equal(huge.manifest.renderer, 'pdf'); assert.ok(huge.manifest.size < 8 * 1024 * 1024); assert.equal(huge.warnings.length, 1);
});

test('A missing Typst binary uses the PDF writer without calling the Typst renderer', async () => {
  let called = 0;
  const run = await runSlides({ typstReady: checkTypstBinary, config: { typstCommand: path.join(os.tmpdir(), 'no-such-typst-binary') }, typstRenderer: async () => { called++; throw new Error('must not run'); } });
  assert.equal(run.job.status, 'completed', run.job.error); assert.equal(called, 0);
  assert.equal(run.manifest.renderer, 'pdf'); assert.deepEqual(run.warnings, [`slides: typst fallback for paper ${run.paper.id}: TYPST_UNAVAILABLE`]);
});

test('Typst receives equation SVGs per used equation, and null when the SVG cannot be drawn', async () => {
  const equation = exampleEquation(), calls = [];
  const mathRenderer = { render: async (latex, options) => { calls.push({ latex, ...options }); return '<svg xmlns="http://www.w3.org/2000/svg" data-latex="x"></svg>'; }, jpeg: async () => Buffer.from('jpeg') };
  let received;
  const typstRenderer = async input => { received = input; return { pdf: FAKE_TYPST_PDF, report: goodReport(input) }; };
  const run = await runSlides({ typstRenderer, equations: [equation], mathRenderer });
  assert.equal(run.job.status, 'completed', run.job.error); assert.equal(run.manifest.renderer, 'typst');
  const main = calls.find(call => call.latex === equation.latex);
  assert.equal(main.display, true); assert.equal(main.cacheScope, 'account-1'); assert.ok(main.signal instanceof AbortSignal);
  assert.match(received.equations[0].svg, /^<svg/); assert.ok(Buffer.isBuffer(received.equations[0].jpeg));
  assert.ok(received.equations[0].symbols.every(symbol => /^<svg/.test(symbol.svg) && Buffer.isBuffer(symbol.jpeg)));
  const broken = { ...mathRenderer, render: async () => { throw new Error('math busy'); } };
  const degraded = await runSlides({ typstRenderer, equations: [equation], mathRenderer: broken });
  assert.equal(degraded.job.status, 'completed', degraded.job.error); assert.equal(degraded.manifest.renderer, 'typst');
  assert.equal(received.equations[0].svg, null); assert.ok(Buffer.isBuffer(received.equations[0].jpeg));
  assert.ok(received.equations[0].symbols.every(symbol => symbol.svg === null && Buffer.isBuffer(symbol.jpeg)));
});

test('Cancelling during the Typst render cancels the job without a fallback render', async () => {
  for (const error of [Object.assign(new Error('Typst was cancelled.'), { code: 'ABORT_ERR' }), new Error('anything thrown after the abort')]) {
    const holder = {};
    const run = await runSlides({ onJob: job => { holder.job = job; }, typstRenderer: async () => { holder.job.controller.abort(); throw error; } });
    assert.equal(run.job.status, 'cancelled'); assert.equal(run.manifest, undefined); assert.deepEqual(run.allWarnings.filter(line => line.includes('typst')), []);
    assert.deepEqual(await fs.readdir(run.pdfDir), ['source.pdf']);
  }
});

test('normalizeGeneratedSlides keeps the renderer and a bounded layout report and drops bad ones', async () => {
  const run = await runSlides({ typstRenderer: async input => ({ pdf: FAKE_TYPST_PDF, report: goodReport(input) }) });
  const again = normalizeGeneratedSlides(run.manifest);
  assert.equal(again.renderer, 'typst'); assert.deepEqual(again.layoutReport, run.manifest.layoutReport);
  assert.equal(normalizeGeneratedSlides({ ...run.manifest, layoutReport: 'wide' }).layoutReport, undefined);
  assert.equal(normalizeGeneratedSlides({ ...run.manifest, layoutReport: Array.from({ length: 17 }, () => run.manifest.layoutReport[0]) }).layoutReport, undefined);
  assert.equal(normalizeGeneratedSlides({ ...run.manifest, layoutReport: [{ n: 1, variant: 'text', figureShare: 'x', minText: 22, contentFill: 0.8, atMax: false, overflow: false }] }).layoutReport, undefined);
  assert.equal(normalizeGeneratedSlides({ ...run.manifest, renderer: 'latex' }).renderer, undefined);
  const { renderer, layoutReport, ...old } = run.manifest;
  const legacy = normalizeGeneratedSlides(old); assert.equal(legacy.renderer, undefined); assert.equal(legacy.layoutReport, undefined);
});

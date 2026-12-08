import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readerSlidesPlan } from './fixtures/reader-pdf.mjs';
import { parseSlidesPlan, normalizeGeneratedSlides, diagramAsText, slideDiagram, slideTable, SLIDES_TEMPLATE_VERSION, DIAGRAM_EXPLANATION_LIMIT } from '../src/generated-slides-state.mjs';
import { slidesPrompt } from '../src/slides-prompt.mjs';
import { renderSlidesPdf, jpegDimensions } from '../src/slides-pdf.mjs';
import { renderSlideDiagrams, manimAvailable } from '../src/slides-diagrams.mjs';
import { loadConfig } from '../src/config.mjs';

const execute = promisify(execFile);
const figures = [{ page: 1 }, { page: 2 }];
const flow = { type: 'flow', sourceQuote: 'Low-res photo: Estimate the kernel to obtain a Sharper output.', highlight: 1, nodes: [{ label: 'Low-res photo', detail: 'unknown blur' }, { label: 'Estimate the kernel', detail: 'from the image itself' }, { label: 'Sharper output' }] };
const contrast = { type: 'contrast', sourceQuote: 'Assume bicubic and the Real photo differs. Estimate kernel then Use it for SR.', before: { heading: 'Usual training', failAt: 1, nodes: [{ label: 'Assume bicubic' }, { label: 'Real photo differs' }] }, after: { heading: 'This paper', nodes: [{ label: 'Estimate kernel' }, { label: 'Use it for SR' }] } };
const source = flow.sourceQuote + ' ' + contrast.sourceQuote + ' Table 1. Baseline 29.67 dB; Proposed 30.36 dB on the same benchmark.';
const bars = { type: 'bars', metric: 'PSNR (dB)', higherIsBetter: true, items: [{ label: 'Baseline', value: '29.67', sourceQuote: 'Baseline 29.67 dB' }, { label: 'Proposed', value: '30.36', highlight: true, sourceQuote: 'Proposed 30.36 dB' }] };
const mechanism = { type: 'mechanism', relation: 'merge', focus: 'estimate', branches: ['stereo disparity', 'sparse depth'], sourceQuote: 'We combine stereo disparity and sparse depth for the estimate.' };

test('schematic evidence survives storage and fallback, and invented labels or quotes are rejected', () => {
  for (const relation of ['merge', 'split']) {
    const spec = relation === 'split'
      ? { type: 'mechanism', relation, focus: 'network', branches: ['density', 'color'], sourceQuote: 'The network outputs density and color.' }
      : mechanism;
    const slide = parseSlidesPlan(withDiagrams(spec), {}, figures, { sourceText: spec.sourceQuote }).find(item => item.diagram);
    assert.deepEqual(slideDiagram(slide.diagram), spec);
    assert.ok(slide.speakerNotes.includes(spec.sourceQuote));
    assert.deepEqual(diagramAsText(slide).bullets, spec.branches.map(label => relation === 'split' ? `${spec.focus} → ${label}` : `${label} → ${spec.focus}`));
  }
  for (const bad of [{ focus: 'mate' }, { relation: 'loop' }, { sourceQuote: 'Invented quote' }, { branches: ['estimate', 'estimate'] }])
    assert.throws(() => slideDiagram({ ...mechanism, ...bad }, mechanism.sourceQuote));
  const { sourceQuote, ...legacy } = flow;
  assert.throws(() => slideDiagram(legacy, source));
  assert.deepEqual(slideDiagram(legacy), legacy);
});
const withDiagrams = (...diagrams) => {
  const raw = JSON.parse(readerSlidesPlan());
  raw.slides.splice(1, 0, ...diagrams.map((diagram, i) => ({ kind: 'diagram', section: 'Method', title: `Diagram ${i}`, diagram, bullets: ['Read the boxes from left to right.'] })));
  return JSON.stringify(raw);
};

test('Prompt asks for short, simple decks with Manim diagrams', () => {
  const prompt = slidesPrompt({ savedInsights: {} }, 2);
  assert.match(prompt, /6-12 content slides/); assert.match(prompt, /one idea per slide/);
  assert.match(prompt, /kind=diagram/); assert.match(prompt, /type=flow/); assert.match(prompt, /never calculate, convert or infer values/);
});

test('Diagram specs are bounded data, and bars values must match an exact source quote', () => {
  const plan = parseSlidesPlan(withDiagrams(flow, contrast, bars), {}, figures, { sourceText: source });
  assert.deepEqual(plan.filter(slide => slide.kind === 'diagram').map(slide => slide.diagram.type), ['flow', 'contrast', 'bars']);
  const drawn = plan.filter(slide => slide.kind === 'diagram');
  assert.equal(drawn[0].diagram.highlight, 1); assert.equal(drawn[1].diagram.before.failAt, 1);
  assert.throws(() => slideDiagram({ ...flow, nodes: flow.nodes.slice(0, 2) }), /3-4 steps/);
  assert.throws(() => slideDiagram({ ...flow, nodes: [...flow.nodes, { label: 'x'.repeat(29) }] }), /label/);
  assert.throws(() => slideDiagram({ type: 'code', python: 'import os' }), /flow, contrast or bars/);
  assert.throws(() => slideDiagram({ ...bars, items: [bars.items[0], { ...bars.items[1], value: '31.00' }] }, source), /exact quote/);
  assert.throws(() => slideDiagram({ ...bars, items: [bars.items[0], { ...bars.items[1], value: '+1.2 dB' }] }, source), /non-negative number/);
});

test('An ungrounded diagram is dropped rather than failing the deck; more than three is rejected', () => {
  const altered = { ...bars, items: [bars.items[0], { ...bars.items[1], value: '35.00', sourceQuote: 'Proposed 35.00 dB' }] };
  const plan = parseSlidesPlan(withDiagrams(flow, altered), {}, figures, { sourceText: source });
  assert.deepEqual(plan.filter(slide => slide.kind === 'diagram').map(slide => slide.diagram.type), ['flow']);
  assert.throws(() => parseSlidesPlan(withDiagrams(flow, contrast, flow, contrast), {}, figures, { sourceText: source }), /more than three diagrams/);
});

test('A diagram object closed one brace early is repaired; other malformed JSON still fails', () => {
  // gpt-6-luna twice returned `...}]}},"bullets":` for the flow diagram on a live KernelGAN run.
  const early = withDiagrams(flow).replace('"detail":"from the image itself"},{"label":"Sharper output"}]}', '"detail":"from the image itself"},{"label":"Sharper output"}]}}');
  assert.notEqual(early, withDiagrams(flow));
  assert.throws(() => JSON.parse(early));
  const plan = parseSlidesPlan(early, {}, figures, { sourceText: source });
  assert.deepEqual(plan.find(slide => slide.kind === 'diagram').diagram.nodes.map(node => node.label), flow.nodes.map(node => node.label));
  assert.equal(plan.find(slide => slide.kind === 'diagram').bullets[0], 'Read the boxes from left to right.');
  assert.throws(() => parseSlidesPlan(withDiagrams(flow).replace('"bullets":["Read', '"bullets":["Read" "'), {}, figures, { sourceText: source }), SyntaxError);
  // On OSEDiff it also added one more closing brace after the top-level object.
  assert.deepEqual(parseSlidesPlan(early + '}', {}, figures, { sourceText: source }), plan);
  assert.deepEqual(parseSlidesPlan(withDiagrams(flow) + ' }\n}', {}, figures, { sourceText: source }), parseSlidesPlan(withDiagrams(flow), {}, figures, { sourceText: source }));
  assert.throws(() => parseSlidesPlan(withDiagrams(flow) + '{"slides":[]}', {}, figures, { sourceText: source }), SyntaxError);
});

test('A quotation left unescaped inside a string, or a raw line break, is repaired; a missing comma still fails', () => {
  // claude-sonnet-5-5 on eDMD (2026-11-30): insights mention an auxiliary "fake" score model, and the reply
  // failed with "Expected ',' or '}' after property value". Hand-written JSON left those quotes bare.
  const clean = withDiagrams(flow);
  const raw = JSON.parse(clean);
  // slides[0] is the contributions slide (no bullets); the first text slide carries the quotes.
  const target = raw.slides.find(slide => slide.kind === 'text');
  target.bullets[0] = 'DMD trains an auxiliary FAKE score model.';
  target.speakerNotes = 'The FAKE2 model, in turn, tracks the student.LINEBREAKThen we move on.';
  const broken = JSON.stringify(raw).replace('FAKE2', '"fake"').replace('FAKE', '"fake"').replace('LINEBREAK', '\n');
  assert.throws(() => JSON.parse(broken), /after (?:property value|array element)|Bad control character/);
  const plan = parseSlidesPlan(broken, {}, figures, { sourceText: source });
  const first = plan.find(slide => slide.title === target.title);
  assert.equal(first.bullets[0], 'DMD trains an auxiliary "fake" score model.');
  assert.equal(first.speakerNotes, 'The "fake" model, in turn, tracks the student. Then we move on.');
  // Everything else is untouched.
  assert.deepEqual(plan.filter(slide => slide !== first), parseSlidesPlan(clean, {}, figures, { sourceText: source }).filter(slide => slide.title !== first.title));
  // Two strings with no comma between them are not guessed at.
  assert.throws(() => parseSlidesPlan(clean.replace('"bullets":["Read', '"bullets":["Read" "'), {}, figures, { sourceText: source }), SyntaxError);
});

test('Without Manim, diagram content becomes readable text slides', () => {
  const [first, second, third] = parseSlidesPlan(withDiagrams(flow, contrast, bars), {}, figures, { sourceText: source }).filter(slide => slide.kind === 'diagram');
  assert.deepEqual(diagramAsText(first), { ...diagramAsText(first), kind: 'text', layout: 'steps', bullets: ['Low-res photo: unknown blur', 'Estimate the kernel: from the image itself', 'Sharper output'], takeaway: 'Read the boxes from left to right.' });
  assert.equal(diagramAsText(second).layout, 'comparison'); assert.match(diagramAsText(second).bullets[0], /Usual training: Assume bicubic > Real photo differs/);
  assert.deepEqual(diagramAsText(third).bullets, ['Baseline: 29.67 PSNR (dB)', 'Proposed: 30.36 PSNR (dB)']);
  for (const slide of [first, second, third]) assert.equal(diagramAsText(slide).diagram, undefined);
});

test('Manim renders every diagram type offline in the sandbox and the PDF embeds them', async (t) => {
  const config = loadConfig();
  if (!await manimAvailable(config)) return t.skip('Manim Community is not installed for this server.');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-diagram-test-'));
  try {
    const sandbox = path.join(dir, 'sandbox');
    await execute('cc', ['-O2', '-Wall', '-Wextra', '-Werror', new URL('../src/pi-sandbox.c', import.meta.url).pathname, '-o', sandbox]);
    const specs = [flow, contrast, slideDiagram(bars, source), slideDiagram(mechanism, mechanism.sourceQuote)];
    const images = await renderSlideDiagrams(specs, { ...config, piSandboxCommand: sandbox }, AbortSignal.timeout(120_000));
    assert.equal(images.length, 4);
    // Empty margin is trimmed, so each drawing fits within the 1800x600 frame.
    for (const image of images) { const { width, height } = jpegDimensions(image); assert.ok(width <= 1800 && height <= 600 && width > 900 && height > 300, `${width}x${height}`); }
    await assert.rejects(renderSlideDiagrams([{ type: 'flow', nodes: [] }], { ...config, piSandboxCommand: sandbox }, AbortSignal.timeout(60_000)), /could not be drawn/);
    const plan = [{ kind: 'cover', title: 'Diagram contract', bullets: [] }, ...specs.map((diagram, diagramIndex) => ({ kind: 'diagram', title: `A ${diagram.type} diagram explains one idea`, bullets: [`How to read the ${diagram.type} diagram.`], diagram, diagramIndex }))];
    const pdf = renderSlidesPdf({ plan, figures: [], diagrams: images, paper: { title: 'Diagram contract' } });
    const file = path.join(dir, 'deck.pdf'); await fs.writeFile(file, pdf);
    const { stdout } = await execute('/usr/bin/pdftotext', ['-layout', file, '-']);
    for (const type of ['flow', 'contrast', 'bars']) assert.ok(stdout.includes(`How to read the ${type} diagram.`));
    const { stdout: listing } = await execute('/usr/bin/pdfimages', ['-list', file]);
    assert.equal(listing.trim().split('\n').slice(2).length, 4);
    const manifest = normalizeGeneratedSlides({ version: 1, templateVersion: SLIDES_TEMPLATE_VERSION, diagramRenderer: 'manim', storedName: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa--generated-bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb.pdf', size: pdf.length, slideCount: 5, paperFingerprint: 'a'.repeat(64), summaryFingerprint: 'b'.repeat(64), figures: [{ page: 1 }], plan });
    assert.equal(manifest.diagramRenderer, 'manim'); assert.deepEqual(manifest.plan[3].diagram, specs[2]); assert.equal(manifest.plan[3].diagramIndex, 2);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('Generation embeds Manim diagrams, and falls back to text slides when Manim fails', async () => {
  const { GeneratedSlidesService } = await import('../src/generated-slides.mjs');
  const { paperFingerprint } = await import('../src/pi-paper.mjs');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-diagram-service-'));
  try {
    const { stdout: jpegText } = await execute('/usr/bin/convert', ['-size', '90x30', 'xc:#2a78d6', '-type', 'TrueColor', 'jpg:-'], { encoding: 'latin1' });
    const jpeg = Buffer.from(jpegText, 'latin1');
    const paper = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', title: 'Diagram service fixture', authors: 'Ada Example', arxiv: '2401.00001' };
    const summary = { tldr: 'Fixture', method: ['Estimate, then restore.'], limitations: ['Fixture only.'], fingerprint: paperFingerprint(paper), createdAt: '2026-10-30T00:00:00.000Z' };
    const run = async (diagramRenderer) => {
      const assistant = { data: { sessions: { [paper.id]: { pi: { summary: structuredClone(summary), chats: {} } } } }, persist: async () => {} };
      const service = new GeneratedSlidesService({ pdfDir: dir }, assistant, {
        getPaper: () => paper, authorize: () => true, usage: { update: async () => {}, markCallStarted: async () => {} }, diagramRenderer,
        onlinePdfReader: { get: async () => Buffer.from('%PDF-1.4 fixture') },
        figureReader: async () => ({ figures: [{ page: 1, label: 'Figure 1', caption: 'Fixture figure.', jpeg }, { page: 2, label: 'Figure 2', caption: 'Second fixture figure.', jpeg }], text: source, frontMatterText: '' }),
        runner: async () => ({ provider: 'anthropic', model: 'fixture', answer: withDiagrams(flow, bars) }),
      });
      const job = { id: 'job', accountId: 'admin', status: 'queued', controller: new AbortController(), epoch: service.epoch };
      await service.execute(job, structuredClone(paper), structuredClone(summary));
      assert.equal(job.status, 'completed', job.error);
      return assistant.data.sessions[paper.id].pi.generatedSlides;
    };
    let calls = 0;
    const drawn = await run(async (specs) => { calls++; assert.deepEqual(specs.map(spec => spec.type), ['flow', 'bars']); return specs.map(() => jpeg); });
    assert.equal(calls, 1); assert.equal(drawn.diagramRenderer, 'manim');
    assert.deepEqual(drawn.plan.filter(slide => slide.kind === 'diagram').map(slide => slide.diagramIndex), [0, 1]);
    const fallback = await run(async () => { throw new Error('Manim unavailable'); });
    assert.equal(fallback.diagramRenderer, undefined); assert.equal(fallback.plan.some(slide => slide.kind === 'diagram'), false);
    assert.ok(fallback.plan.some(slide => slide.layout === 'steps' && slide.bullets[1] === 'Estimate the kernel: from the image itself'));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('Column-major grounding keeps each value in its own row', () => {
  const columnMajor = 'Method\nBaseline\nProposed\nPSNR\n29.67\n30.36\nTable 1.';
  const swapped = 'Method\nBaseline\nProposed\nPSNR\n30.36\n29.67\nTable 1.';
  // Spec 2026-12-01 slides-novelty, per-row rule: a grounded table needs this paper's row, so Proposed is self.
  const table = { context: 'Fixture', columns: ['Method', 'PSNR'], rows: [{ cells: ['Baseline', '29.67'], sourceQuote: 'Baseline | 29.67' }, { cells: ['Proposed', '30.36'], sourceQuote: 'Proposed | 30.36', self: true }] };
  assert.equal(slideTable(table, columnMajor).verification, 'table-region');
  assert.throws(() => slideTable(table, swapped), /table.*source/i);
  const unquoted = { ...bars, items: bars.items.map(item => ({ ...item, sourceQuote: `${item.label} | ${item.value}` })) };
  assert.equal(slideDiagram(unquoted, columnMajor).items.length, 2);
  assert.throws(() => slideDiagram(unquoted, swapped), /exact quote/);
});

test('Diagram explanations at the limit always fit, with and without Manim; longer ones drop only that slide', async () => {
  const { stdout } = await execute('/usr/bin/convert', ['-size', '1800x600', 'xc:#e9f1fb', '-type', 'TrueColor', 'jpg:-'], { encoding: 'latin1', maxBuffer: 8 * 1024 * 1024 });
  const jpeg = Buffer.from(stdout, 'latin1'), longest = 'Read each row left to right and compare where the usual pipeline breaks with the step this paper adds, then follow the output it gives. '.repeat(2).slice(0, DIAGRAM_EXPLANATION_LIMIT);
  for (const diagram of [flow, contrast, slideDiagram(bars, source)]) for (const takeaway of ['', 'A takeaway that uses most of its strip to state one distinct implication for the reader here.']) {
    const slide = { kind: 'diagram', title: 'A diagram slide with the longest allowed explanation', bullets: [longest], takeaway, diagram, diagramIndex: 0 };
    const cover = { kind: 'cover', title: 'Overflow contract', bullets: [] }, closing = { kind: 'text', title: 'Close', bullets: ['Done.'] };
    assert.doesNotThrow(() => renderSlidesPdf({ plan: [cover, slide, closing], figures: [], diagrams: [jpeg], paper: { title: 'Overflow contract' } }));
    assert.doesNotThrow(() => renderSlidesPdf({ plan: [cover, diagramAsText(slide), closing], figures: [], paper: { title: 'Overflow contract' } }));
  }
  const raw = JSON.parse(withDiagrams(flow, contrast));
  raw.slides[1].bullets = [longest + 'x'];
  assert.deepEqual(parseSlidesPlan(JSON.stringify(raw), {}, figures, { sourceText: source }).filter(slide => slide.kind === 'diagram').map(slide => slide.diagram.type), ['contrast']);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSlidesPlan, normalizeGeneratedSlides, hasComparisonTable, SLIDES_TEMPLATE_VERSION } from '../src/generated-slides-state.mjs';
import { readerSlidesPlan } from './fixtures/reader-pdf.mjs';

// TEASR-like source: contributions list, the main comparison table (column-by-column order, as Task 2) and related work.
const tableText = 'Table 1: Quantitative comparison with state-of-the-art methods on RealSR. Method Steps PSNR LPIPS FID OSEDiff 1 25.15 0.2921 123.49 TSD-SR 1 24.81 0.2743 114.45 TEASR 1 24.83 0.2542 103.97';
const source = [
  'Abstract. We present TEASR, an any-step real-world super-resolution model.',
  'In summary, our contributions are as follows: – We propose TEASR, which supports any number of sampling steps. – We introduce Self-Adversarial Distillation (SAD) to train a one-step student. – We design a Decoupled Timestep Condition (DTC) for the diffusion transformer. – We add Time-Aware Rectification (TAR) to correct the sampling trajectory.',
  'Related work. Diffusion super-resolution includes DiT4SR, a multi-step transformer, and one-step methods such as OSEDiff and TSD-SR that distill a large teacher.',
  tableText,
].join('\n');
const plainSource = source.replace(tableText, 'The model runs on RealSR. Method Steps PSNR LPIPS FID OSEDiff 1 25.15 0.2921 123.49 TSD-SR 1 24.81 0.2743 114.45 TEASR 1 24.83 0.2542 103.97');
const figures = [
  { page: 1, label: 'Figure 1', role: 'comparison', supplementary: false, caption: 'Fig. 1: Qualitative comparison of our any-step TEASR' },
  { page: 6, label: 'Figure 2', role: '', supplementary: false, caption: 'Fig. 2: Overview of the TEASR framework' },
  { page: 11, label: 'Figure 3', role: 'comparison', supplementary: false, caption: 'Fig. 3: Qualitative comparison with state-of-the-art methods' },
];
const plan = slides => JSON.stringify({ slides });

const contributions = (tarQuote = 'We add Time-Aware Rectification (TAR) to correct the sampling trajectory') => ({
  kind: 'contributions', title: 'What this paper adds', items: [
    { name: 'Self-Adversarial Distillation (SAD)', role: 'Trains a one-step student against itself.', sourceQuote: 'We introduce Self-Adversarial Distillation (SAD) to train a one-step student' },
    { name: 'Decoupled Timestep Condition (DTC)', role: 'Separates the timestep signal so any step count works.', sourceQuote: 'We design a Decoupled Timestep Condition (DTC)' },
    { name: 'Time-Aware Rectification (TAR)', role: 'Corrects the sampling trajectory.', sourceQuote: tarQuote },
  ],
});
const novelty = (name = 'OSEDiff') => ({
  kind: 'novelty', title: 'Earlier work vs this paper', bullets: [], thisPaper: 'TEASR serves any step count from one model.',
  prior: [
    { name, does: 'Distills a large teacher into one step.', gap: 'Fixed to one step.', sourceQuote: 'one-step methods such as OSEDiff and TSD-SR that distill a large teacher' },
    { name: 'DiT4SR', does: 'Runs a multi-step transformer.', gap: 'Slow at inference.', sourceQuote: 'DiT4SR, a multi-step transformer' },
  ],
});
const table = (fid = '103.97') => ({
  context: 'RealSR, 1 step', columns: ['Method', 'Steps', 'LPIPS ↓', 'FID ↓'],
  rows: [
    { cells: ['OSEDiff', '1', '0.2921', '123.49'], sourceQuote: 'OSEDiff 1 25.15 0.2921 123.49' },
    { cells: ['TSD-SR', '1', '0.2743', '114.45'], sourceQuote: 'TSD-SR 1 24.81 0.2743 114.45' },
    { cells: ['TEASR', '1', '0.2542', fid], sourceQuote: 'TEASR 1 24.83 0.2542 103.97', self: true },
  ],
});
const headline = (extra = {}) => ({ kind: 'results', role: 'headline', title: 'TEASR beats one-step rivals on RealSR', bullets: ['TEASR has the best LPIPS and FID.'], table: table(), ...extra });
const text = title => ({ kind: 'text', title, bullets: [`${title} explained.`] });
const figure = (figureIndex, title = `Figure ${figureIndex}`) => ({ kind: 'figure', title, figureIndex, bullets: ['What the figure shows.'] });

test('front slides are moved after the cover in order', () => {
  const parsed = parseSlidesPlan(plan([text('Problem'), figure(1), headline(), novelty(), contributions(), text('Method'), text('Limits')]), {}, figures, { sourceText: source });
  assert.deepEqual(parsed.map(slide => slide.kind).slice(0, 4), ['cover', 'contributions', 'novelty', 'results']);
  assert.deepEqual(parsed.slice(4).map(slide => slide.title), ['Problem', 'Figure 1', 'Method', 'Limits']);
  const [, adds, prior, evidence] = parsed;
  assert.equal(adds.section, 'Overview'); assert.deepEqual(adds.bullets, []);
  assert.equal(prior.section, 'Motivation'); assert.deepEqual(prior.bullets, []); assert.equal(prior.thisPaper, 'TEASR serves any step count from one model.');
  assert.equal(evidence.role, 'headline'); assert.equal(evidence.section, 'Evidence'); assert.deepEqual(evidence.bullets, ['TEASR has the best LPIPS and FID.']);
});

test('contribution names need a quote', () => {
  const parsed = parseSlidesPlan(plan([contributions('We add Time-Aware Rectification (TAR) to fix everything'), headline(), text('Method'), figure(1)]), {}, figures, { sourceText: source });
  const adds = parsed.find(slide => slide.kind === 'contributions');
  assert.deepEqual(adds.items.map(item => item.name), ['Self-Adversarial Distillation (SAD)', 'Decoupled Timestep Condition (DTC)', '']);
  assert.equal(adds.items[2].role, 'Corrects the sampling trajectory.');
  assert.ok(adds.items.every(item => !('sourceQuote' in item)));
});

test('a contributions slide needs 2 or more contributions (the first 4 are kept); bullets may be omitted', () => {
  const one = contributions(); one.items = one.items.slice(0, 1);
  assert.throws(() => parseSlidesPlan(plan([one, headline(), text('Method'), figure(1)]), {}, figures, { sourceText: source }), /^Error: Pi returned a contributions slide with fewer than 2 contributions\. Please retry\.$/);
  // Final fix F3: five contributions are repaired to the first four, not rejected.
  const five = contributions(); five.items = [...five.items, ...five.items.slice(0, 2).map(item => ({ ...item, role: `Again: ${item.role}` }))];
  assert.deepEqual(parseSlidesPlan(plan([five, headline(), text('Method'), figure(1)]), {}, figures, { sourceText: source })[1].items.map(item => item.role), five.items.slice(0, 4).map(item => item.role));
  // Items without a role are not contributions: one left is too few.
  const empty = contributions(); empty.items[0].role = ' '; empty.items[1].role = '';
  assert.throws(() => parseSlidesPlan(plan([empty, headline(), text('Method'), figure(1)]), {}, figures, { sourceText: source }), /fewer than 2 contributions/);
  const roleless = contributions(); roleless.items[0].role = '';
  assert.equal(parseSlidesPlan(plan([roleless, headline(), text('Method'), figure(1)]), {}, figures, { sourceText: source })[1].items.length, 2);
  const noBullets = contributions(); delete noBullets.bullets;
  assert.deepEqual(parseSlidesPlan(plan([noBullets, headline(), text('Method'), figure(1)]), {}, figures, { sourceText: source })[1].bullets, []);
});

test('prior names need a quote', () => {
  const parsed = parseSlidesPlan(plan([contributions(), novelty('FooSR'), headline(), text('Method'), figure(1)]), {}, figures, { sourceText: source });
  const prior = parsed.find(slide => slide.kind === 'novelty').prior;
  assert.deepEqual(prior.map(item => item.name), ['Usual approach', 'DiT4SR']);
  assert.deepEqual(prior[1], { name: 'DiT4SR', does: 'Runs a multi-step transformer.', gap: 'Slow at inference.' });
});

// Final fix F2: teasr.txt lines 120-128 as pdftotext prints them, with line-end hyphenation ("teach-\n ers", "frame-\n work").
const teasrContributions = "    To summarize, our contributions are as follows:\n – We propose TEASR, a training-efficient any-step SR method that utilizes\n   Self-Adversarial Distillation(SAD) to eliminate the need for auxiliary teach-\n   ers or discriminators during training. As a core refinement within this frame-\n   work, we introduce Time-Aware Rectification(TAR) to adaptively weight the\n   distillation signals, ensuring the restoration results are more precisely aligned\n   with the real data distribution.\n – We introduce a dual-branch DiT architecture with Decoupled Timestep\n   Condition(DTC). This design decouples the two timesteps from the self-\n";
const teasrSource = [teasrContributions, 'By making the noise branch conditioned on the current timestep tcur and the condition branch\nconditioned on the target timestep ttar , TEASR preserves fine-grained noise-level', source].join('\n');
const named = (...items) => ({ kind: 'contributions', title: 'What this paper adds', items: items.map(([name, sourceQuote], i) => ({ name, role: `Role ${i}.`, sourceQuote })) });
const namesOf = (slides, sourceText = teasrSource) => parseSlidesPlan(plan([slides, headline(), text('Method'), figure(1)]), {}, figures, { sourceText })[1].items.map(item => item.name);

test('names ground across line-end hyphenation and a space before "("', () => {
  const sad = 'utilizes Self-Adversarial Distillation (SAD) to eliminate the need for auxiliary teachers or discriminators during training';
  const tar = 'As a core refinement within this framework, we introduce Time-Aware Rectification (TAR) to adaptively weight the distillation signals';
  const dtc = 'We introduce a dual-branch DiT architecture with Decoupled Timestep Condition(DTC).';
  assert.deepEqual(namesOf(named(['Self-Adversarial Distillation (SAD)', sad], ['Time-Aware Rectification (TAR)', tar], ['Decoupled Timestep Condition (DTC)', dtc], ['TAR', tar])), ['Self-Adversarial Distillation (SAD)', 'Time-Aware Rectification (TAR)', 'Decoupled Timestep Condition (DTC)', 'TAR']);
  // The plain quote check alone (table cells keep it) would have failed both hyphen-broken sentences.
  assert.deepEqual(namesOf(named(['Self-Adversarial Distillation(SAD)', 'Self-Adversarial Distillation(SAD) to eliminate the need for auxiliary teachers'], ['Time-Aware Rectification(TAR)', 'within this framework, we introduce Time-Aware Rectification(TAR)'])), ['Self-Adversarial Distillation(SAD)', 'Time-Aware Rectification(TAR)']);
});

test('a name must be a whole word of its quote, cased as printed, and the quote must be in the source', () => {
  const target = 'conditioned on the target timestep ttar';
  assert.deepEqual(namesOf(named(['TAR', target], ['Self-adversarial distillation (SAD)', 'utilizes Self-Adversarial Distillation(SAD) to eliminate'], ['SA', 'utilizes Self-Adversarial Distillation(SAD) to eliminate'], ['DTC', 'with Decoupled Timestep Condition(DTC) for every step'])), ['', '', '', '']);
  // Prior names use the same matcher.
  const novel = { ...novelty(), prior: [{ name: 'TAR', does: 'Weights signals.', gap: 'Unknown.', sourceQuote: target }, { name: 'DiT4SR', does: 'Runs a multi-step transformer.', gap: 'Slow at inference.', sourceQuote: 'DiT4SR, a multi-step transformer' }] };
  const parsed = parseSlidesPlan(plan([contributions(), novel, headline(), text('Method'), figure(1)]), {}, figures, { sourceText: teasrSource });
  assert.deepEqual(parsed[2].prior.map(item => item.name), ['Usual approach', 'DiT4SR']);
});

// Ruling 16: the quote must match the source in its own casing, so a split, re-cased word cannot ground a name.
test('a re-cased or split word of the source never grounds a name', () => {
  const loophole = 'The condition branch is conditioned on the target timestep. We use a sad trick for training.';
  const grounded = (name, quote) => namesOf(named([name, quote], ['filler', 'x']), loophole)[0];
  assert.equal(grounded('TAR', 'conditioned on the TAR get timestep'), '');
  assert.equal(grounded('TAR-get', 'conditioned on the TAR-get timestep'), '');
  assert.equal(grounded('SAD', 'We use a SAD trick.'), '');
  // The same quotes in the paper's own casing still ground.
  assert.equal(grounded('target', 'conditioned on the target timestep'), 'target');
  assert.equal(grounded('sad', 'We use a sad trick'), 'sad');
});

// Final fix F3: overlong text is shortened at a word boundary, never dropped; duplicate "Usual approach" rows merge.
test('overlong roles, does, gap and thisPaper are shortened, not dropped', () => {
  const long = 'Trains a one-step student against its own outputs so that no auxiliary teacher or discriminator has to be kept in memory during training at all';
  assert.ok(long.length > 140);
  const adds = contributions(); adds.items[1].role = long;
  const novel = novelty(); novel.prior[0].does = long; novel.prior[1].gap = long; novel.thisPaper = `${long}, and it serves every step count from one model.`;
  novel.prior.push({ name: 'FooSR', does: 'Something else.', gap: 'Also short.', sourceQuote: 'not in the paper' }, { name: 'BarSR', does: 'Another one.', gap: 'Short.', sourceQuote: 'not in the paper either' });
  const parsed = parseSlidesPlan(plan([adds, novel, headline(), text('Method'), figure(1)]), {}, figures, { sourceText: source });
  const role = parsed[1].items[1].role, prior = parsed[2].prior;
  assert.equal(parsed[1].items.length, 3);
  assert.ok(role.length <= 140 && role.endsWith('…') && long.startsWith(role.slice(0, -1)) && long[role.length - 1] === ' ', role);
  assert.ok(prior[0].does.length <= 110 && prior[0].does.endsWith('…'), prior[0].does);
  assert.ok(prior[1].gap.length <= 110 && prior[1].gap.endsWith('…'), prior[1].gap);
  assert.ok(parsed[2].thisPaper.length <= 160 && parsed[2].thisPaper.endsWith('…'), parsed[2].thisPaper);
  assert.deepEqual(prior.map(item => item.name), ['OSEDiff', 'DiT4SR', 'Usual approach']);
  // The shortened text survives the manifest round trip unchanged.
  const base = { version: 1, templateVersion: 7, storedName: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa--generated-bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb.pdf', size: 100, slideCount: parsed.length, paperFingerprint: 'a'.repeat(64), summaryFingerprint: 'b'.repeat(64), figures: [{ page: 1 }, { page: 6 }, { page: 11 }] };
  const round = normalizeGeneratedSlides({ ...base, plan: parsed });
  assert.deepEqual(round.plan[1].items, parsed[1].items); assert.deepEqual(round.plan[2].prior, parsed[2].prior); assert.equal(round.plan[2].thisPaper, parsed[2].thisPaper);
});

test('the comparison figure is pinned and its own figure slide dropped', () => {
  const parsed = parseSlidesPlan(plan([contributions(), headline({ figureIndex: 0 }), figure(2, 'Visual comparison'), figure(1), text('Method')]), {}, figures, { sourceText: source });
  const evidence = parsed.find(slide => slide.role === 'headline');
  assert.equal(evidence.figureIndex, 2);
  assert.equal(evidence.figureNote, 'Fig. 3: Qualitative comparison with state-of-the-art methods');
  assert.equal(parsed.some(slide => slide.title === 'Visual comparison'), false);
  assert.equal(parsed.filter(slide => slide.kind === 'figure').length, 1);
  // The model's own note is kept, up to 200 characters.
  assert.equal(parseSlidesPlan(plan([contributions(), headline({ figureNote: 'SUPIR, DiT4SR, OSEDiff and TSD-SR beside TEASR.' }), figure(1), text('Method')]), {}, figures, { sourceText: source })[2].figureNote, 'SUPIR, DiT4SR, OSEDiff and TSD-SR beside TEASR.');
  // Pinned figure counts toward the two distinct original figures.
  assert.doesNotThrow(() => parseSlidesPlan(plan([contributions(), headline(), figure(2), figure(1), text('Method')]), {}, figures, { sourceText: source }));
  // Without role fields nothing is pinned.
  const plainFigures = figures.map(({ page, label, caption }) => ({ page, label, caption }));
  const unpinned = parseSlidesPlan(plan([contributions(), headline(), figure(2), figure(1), text('Method')]), {}, plainFigures, { sourceText: plainSource });
  assert.equal('figureIndex' in unpinned[2], false); assert.equal('figureNote' in unpinned[2], false);
  assert.equal(unpinned.filter(slide => slide.kind === 'figure').length, 2);
});

test('a headline whose table fails becomes a figure slide', () => {
  const broken = headline({ table: table('99.99') }); broken.table.rows.forEach(row => { row.cells[3] = '99.99'; });
  const parsed = parseSlidesPlan(plan([contributions(), broken, figure(2), figure(1), text('Method')]), {}, figures, { sourceText: source });
  assert.deepEqual(parsed.map(slide => slide.kind).slice(0, 3), ['cover', 'contributions', 'figure']);
  assert.deepEqual({ ...parsed[2], speakerNotes: undefined }, { kind: 'figure', role: 'headline', title: 'TEASR beats one-step rivals on RealSR', figureIndex: 2, bullets: ['TEASR has the best LPIPS and FID.'], section: 'Evidence', layout: 'bullets', takeaway: '', speakerNotes: undefined });
  assert.equal(parsed.filter(slide => slide.figureIndex === 2).length, 1);
  // Without a comparison figure it is a text slide.
  const plainFigures = figures.map(({ page, label, caption }) => ({ page, label, caption }));
  const asText = parseSlidesPlan(plan([contributions(), broken, figure(2), figure(1), text('Method')]), {}, plainFigures, { sourceText: source })[2];
  assert.equal(asText.kind, 'text'); assert.equal(asText.role, 'headline'); assert.equal('figureIndex' in asText, false);
});

// Final fix F6: a failed table's reading keeps only numbers found in the source, and is cut at a word boundary.
test('a failed headline keeps its reading only when every number in it is in the source', () => {
  const failed = bullet => { const broken = headline({ bullets: [bullet] }); broken.table.rows.forEach(row => { row.cells[3] = '99.99'; }); return broken; };
  const reading = (bullet, figs = figures) => parseSlidesPlan(plan([contributions(), failed(bullet), figure(1), figure(0), text('Method')]), {}, figs, { sourceText: source })[2].bullets;
  const neutral = ["See the paper's comparison table and figure."];
  assert.deepEqual(reading('TEASR reaches 0.2542 LPIPS and 103.97 FID in 1 step.'), ['TEASR reaches 0.2542 LPIPS and 103.97 FID in 1 step.']);
  assert.deepEqual(reading('TEASR reaches 99.99 FID.'), neutral);
  assert.deepEqual(reading('TEASR reaches 0.25 LPIPS.'), neutral, 'a prefix of 0.2542 is not a source number');
  const plainFigures = figures.map(({ page, label, caption }) => ({ page, label, caption }));
  assert.deepEqual(reading('TEASR reaches 99.99 FID.', plainFigures), neutral);
  const long = `TEASR is ${'clearly ahead of the one-step rivals on perceptual quality '.repeat(10)}overall.`;
  assert.ok(long.length > 500 && long.length < 900);
  const [cut] = reading(long);
  assert.ok(cut.length <= 500 && cut.endsWith('…') && long[cut.length - 1] === ' ', cut);
});

test('a results slide without a role is promoted to headline; ablation stays put and is dropped quietly when ungrounded', () => {
  const unroled = headline(); delete unroled.role;
  const ablation = { ...headline(), role: 'ablation', title: 'Ablation' }; ablation.table = table(); ablation.table.rows[0].cells[3] = '1.00'; ablation.table.rows[1].cells[3] = '2.00';
  const parsed = parseSlidesPlan(plan([contributions(), text('Method'), figure(1), ablation, unroled]), {}, figures, { sourceText: source });
  assert.equal(parsed[2].role, 'headline'); assert.equal(parsed[2].figureIndex, 2);
  assert.equal(parsed.some(slide => slide.title === 'Ablation'), false);
  // A second headline is a duplicate and is dropped.
  const twice = parseSlidesPlan(plan([contributions(), headline(), text('Method'), figure(1), { ...headline(), title: 'Again' }, { ...contributions(), title: 'More' }]), {}, figures, { sourceText: source });
  assert.equal(twice.filter(slide => slide.role === 'headline').length, 1); assert.equal(twice.filter(slide => slide.kind === 'contributions').length, 1);
});

// Final fix F1: a paper that compares against nothing gets the prompt's kind=text, role=headline slide.
const noComparison = (extra = {}) => ({ kind: 'text', role: 'headline', title: 'There is no head-to-head comparison with earlier methods', bullets: ['The paper reports no comparison with earlier methods.', 'Its evidence is the dataset itself.'], ...extra });
const datasetSource = plainSource.replace('The model runs on RealSR.', 'Table 1: Comparison with existing datasets on size and resolution. RealSR 100 images.');

test('a text headline leads slot 3 and carries the pinned comparison figure', () => {
  for (const sourceText of [plainSource, datasetSource, source]) {
    const parsed = parseSlidesPlan(plan([text('Problem'), noComparison(), novelty(), contributions(), figure(1), text('Method')]), {}, figures, { sourceText });
    assert.deepEqual(parsed.map(slide => slide.kind).slice(0, 4), ['cover', 'contributions', 'novelty', 'figure']);
    const evidence = parsed[3];
    assert.equal(evidence.role, 'headline'); assert.equal(evidence.section, 'Evidence'); assert.equal(evidence.figureIndex, 2);
    assert.deepEqual(evidence.bullets, ['The paper reports no comparison with earlier methods.']);
    assert.match(evidence.speakerNotes, /Its evidence is the dataset itself\./);
    assert.deepEqual(parsed.slice(4).map(slide => slide.title), ['Problem', 'Figure 1', 'Method']);
  }
  // Without a comparison figure it stays a text slide, its bullets intact.
  const plainFigures = figures.map(({ page, label, caption }) => ({ page, label, caption }));
  const asText = parseSlidesPlan(plan([contributions(), novelty(), noComparison(), figure(1), figure(0), text('Method')]), {}, plainFigures, { sourceText: plainSource })[3];
  assert.equal(asText.kind, 'text'); assert.equal(asText.role, 'headline'); assert.equal(asText.section, 'Evidence'); assert.equal(asText.bullets.length, 2); assert.equal('figureIndex' in asText, false);
  // A later second headline of either kind is a duplicate.
  const twice = parseSlidesPlan(plan([contributions(), noComparison(), figure(1), noComparison({ title: 'Again' })]), {}, figures, { sourceText: plainSource });
  assert.equal(twice.filter(slide => slide.role === 'headline').length, 1); assert.equal(twice.some(slide => slide.title === 'Again'), false);
  // An explicit results headline wins over a text headline.
  const both = parseSlidesPlan(plan([contributions(), noComparison(), figure(1), headline()]), {}, figures, { sourceText: source });
  assert.equal(both[2].kind, 'results'); assert.equal(both.some(slide => slide.title === noComparison().title), false);
});

test('a text headline turned into a figure slide never fails on its notes', () => {
  const notes = 'n'.repeat(2590);
  const parsed = parseSlidesPlan(plan([contributions(), novelty(), noComparison({ speakerNotes: notes }), figure(1), text('Method')]), {}, figures, { sourceText: plainSource });
  assert.deepEqual(parsed[3].bullets, ['The paper reports no comparison with earlier methods.']); assert.equal(parsed[3].speakerNotes, notes);
});

test('the pinned figure counts toward the figure minimum only when a slide shows it', () => {
  // One model figure plus the pinned figure on the text headline: two distinct figures.
  assert.doesNotThrow(() => parseSlidesPlan(plan([contributions(), novelty(), noComparison(), figure(1), text('Method')]), {}, figures, { sourceText: plainSource }));
  // With no headline nothing shows the pinned figure, so one model figure is not enough.
  assert.throws(() => parseSlidesPlan(plan([contributions(), novelty(), figure(1), text('Method')]), {}, figures, { sourceText: plainSource }), /not include enough original paper figures/);
});

test('an unroled benchmark table without this paper\'s row is not promoted over the model\'s own headline', () => {
  const benchmark = { kind: 'results', title: 'Existing methods on the new benchmark', bullets: ['OSEDiff scores higher than TSD-SR.'], table: { context: 'RealSR', columns: ['Method', 'LPIPS ↓'], rows: [
    { cells: ['OSEDiff', '0.2921'], sourceQuote: 'OSEDiff 1 25.15 0.2921 123.49' }, { cells: ['TSD-SR', '0.2743'], sourceQuote: 'TSD-SR 1 24.81 0.2743 114.45' }] } };
  const parsed = parseSlidesPlan(plan([contributions(), novelty(), benchmark, noComparison(), figure(1), text('Method')]), {}, figures, { sourceText: plainSource });
  assert.equal(parsed[3].role, 'headline'); assert.equal(parsed[3].title, noComparison().title);
  const kept = parsed.find(slide => slide.title === benchmark.title);
  assert.equal(kept.kind, 'results'); assert.equal('role' in kept, false); assert.equal(kept.table.rows.length, 2);
  // With no headline at all in a comparison-free paper the benchmark stays an ordinary results slide.
  const alone = parseSlidesPlan(plan([contributions(), novelty(), benchmark, figure(1), figure(0), text('Method')]), {}, figures, { sourceText: plainSource });
  assert.equal(alone.some(slide => slide.role === 'headline'), false);
  assert.equal(alone.find(slide => slide.title === benchmark.title).table.rows.length, 2);
});

test('the headline infers this paper\'s row from "ours" or the short title; other tables need no self row', () => {
  const unflagged = headline(); unflagged.table.rows.forEach(row => delete row.self);
  const parsed = parseSlidesPlan(plan([contributions(), unflagged, figure(1), text('Method')]), { titleAbbr: 'teasr' }, figures, { sourceText: source });
  assert.equal(parsed[2].kind, 'results'); assert.deepEqual(parsed[2].table.rows.map(row => row.self === true), [false, false, true]);
  // Without a short title nothing can be inferred: the headline falls back to the image comparison.
  assert.equal(parseSlidesPlan(plan([contributions(), unflagged, figure(1), text('Method')]), {}, figures, { sourceText: source })[2].kind, 'figure');
  // A later results table without a self row is kept.
  const other = { ...headline(), role: undefined, title: 'Rivals only' }; other.table.rows = other.table.rows.slice(0, 2).map(({ self, ...row }) => row);
  const kept = parseSlidesPlan(plan([contributions(), headline(), figure(1), other]), {}, figures, { sourceText: source }).find(slide => slide.title === 'Rivals only');
  assert.equal(kept.table.rows.length, 2);
});

test('no contributions slide is rejected', () => {
  assert.throws(() => parseSlidesPlan(plan([headline(), text('Method'), figure(1), text('Limits')]), {}, figures, { sourceText: source }), error => /contributions/.test(error.message) && error.message.endsWith('Please retry; a different model may help.'));
});

test('no headline with a comparison table in the source is rejected', () => {
  const slides = [contributions(), novelty(), text('Method'), figure(1), figure(2)];
  assert.throws(() => parseSlidesPlan(plan(slides), {}, figures, { sourceText: source }), /^Error: Pi left out the head-to-head comparison with earlier methods\. Please retry; a different model may help\.$/);
  assert.doesNotThrow(() => parseSlidesPlan(plan(slides), {}, figures, { sourceText: plainSource }));
});

test('hasComparisonTable', () => {
  assert.equal(hasComparisonTable(source), true);
  assert.equal(hasComparisonTable(plainSource), false);
  assert.equal(hasComparisonTable('Table 2. Results versus prior work'), true);
  assert.equal(hasComparisonTable('See Table 1: training settings.\nWe compare later.'), false);
  // Final fix F1: the caption must also name other methods; a caption may wrap over lines.
  assert.equal(hasComparisonTable('Table 1: Comparison with existing datasets on size and resolution.'), false);
  assert.equal(hasComparisonTable('Table 2: Inference efficiency comparison.\n\n   Method     Backbone     Param.'), false);
  assert.equal(hasComparisonTable('Table 1: Quantitative comparison with state-of-the-\nart methods on both synthetic\nand real-world benchmarks.'), true);
  assert.equal(hasComparisonTable('Table 3. State-of-the-art comparison on DIV2K.'), true);
  assert.equal(hasComparisonTable('Table 4: Comparison with previous methods.'), true);
  // Ruling 16: common caption phrasings.
  for (const caption of ['Table 2: Comparison with state of the art methods', 'Table 3: Comparison with baselines', 'Table 1: Quantitative comparison with other SR methods', 'Table 4: Comparisons with prior arts', 'Table 1: Quantitative comparison with state-of-the-art methods on both synthetic']) assert.equal(hasComparisonTable(caption), true, caption);
  assert.equal(hasComparisonTable('Table 1: Comparison with existing datasets'), false);
});

test('v5 manifest normalizes and is flagged', () => {
  const base = { version: 1, storedName: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa--generated-bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb.pdf', size: 100, slideCount: 4, paperFingerprint: 'a'.repeat(64), summaryFingerprint: 'b'.repeat(64), figures: [{ page: 1 }, { page: 6 }, { page: 11 }] };
  const old = [{ kind: 'cover', title: 'Paper', bullets: [] }, { kind: 'text', title: 'One', bullets: ['a'] }, { kind: 'figure', title: 'Two', bullets: ['b'], figureIndex: 0 }, { kind: 'text', title: 'Three', bullets: ['c'] }];
  const v5 = normalizeGeneratedSlides({ ...base, templateVersion: 5, plan: old });
  assert.equal(SLIDES_TEMPLATE_VERSION, 8); assert.equal(v5.templateVersion, 5); assert.ok(v5.templateVersion < SLIDES_TEMPLATE_VERSION);
  assert.deepEqual(v5.plan.map(slide => Object.keys(slide).sort()), [
    ['bullets', 'kind', 'layout', 'section', 'speakerNotes', 'takeaway', 'title'], ['bullets', 'kind', 'layout', 'section', 'speakerNotes', 'takeaway', 'title'],
    ['bullets', 'figureIndex', 'kind', 'layout', 'section', 'speakerNotes', 'takeaway', 'title'], ['bullets', 'kind', 'layout', 'section', 'speakerNotes', 'takeaway', 'title'],
  ]);
  // A parsed current-version plan round-trips, with Task 5's layout fields.
  const parsed = parseSlidesPlan(plan([contributions(), novelty(), headline(), text('Method'), figure(1)]), {}, figures, { sourceText: source });
  parsed[3].evidenceLayout = 'combined';
  parsed.splice(4, 0, { kind: 'figure', role: 'headline-figure', title: 'Image comparison', bullets: ['x'], figureIndex: 2, context: 'RealSR, 1 step' });
  const v6 = normalizeGeneratedSlides({ ...base, templateVersion: 7, slideCount: parsed.length, plan: parsed });
  assert.equal(v6.templateVersion, 7);
  assert.deepEqual(v6.plan[1].items, parsed[1].items);
  assert.deepEqual(v6.plan[2].prior, parsed[2].prior); assert.equal(v6.plan[2].thisPaper, parsed[2].thisPaper);
  assert.equal(v6.plan[3].role, 'headline'); assert.equal(v6.plan[3].figureIndex, 2); assert.equal(v6.plan[3].figureNote, parsed[3].figureNote); assert.equal(v6.plan[3].evidenceLayout, 'combined');
  assert.deepEqual(v6.plan[3].table, parsed[3].table);
  assert.equal(v6.plan[4].role, 'headline-figure'); assert.equal(v6.plan[4].context, 'RealSR, 1 step');
  // Caps hold and unknown values are left out.
  const long = structuredClone(parsed); long[1].items[0].role = 'r'.repeat(300); long[2].thisPaper = 't'.repeat(300); long[3].role = 'other'; long[3].evidenceLayout = 'split';
  const capped = normalizeGeneratedSlides({ ...base, templateVersion: 7, slideCount: long.length, plan: long });
  assert.equal(capped.plan[1].items[0].role.length, 140); assert.equal(capped.plan[2].thisPaper.length, 160);
  assert.equal('role' in capped.plan[3], false); assert.equal('evidenceLayout' in capped.plan[3], false);
});

test('fixture plan still parses', () => {
  const twoFigures = [{ page: 1 }, { page: 2 }];
  const parsed = parseSlidesPlan(readerSlidesPlan(), {}, twoFigures);
  assert.equal(parsed[1].kind, 'contributions');
  assert.equal(parsed[1].items.length, 2);
});

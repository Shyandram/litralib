import fs from 'node:fs/promises';
import { runWithTokenUsage } from './pi-usage.mjs';
import { constants } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { canGeneratePi } from '../public/pi-permissions.js';
import { onlinePdfSources } from '../public/online-sources.js';
import { paperFingerprint, runPiWorker } from './pi-paper.mjs';
import { normalizeGeneratedSlides, summaryFingerprint, parseSlidesPlan, slideIdentityFingerprint, diagramAsText, SLIDES_TEMPLATE_VERSION } from './generated-slides-state.mjs';
import { renderSlideDiagrams } from './slides-diagrams.mjs';
import { slidesPrompt } from './slides-prompt.mjs';
import { normalizePaperEquations } from './paper-equations.mjs';
import { extractSlideEvidence } from './slides-figures.mjs';
import { assertPiSandbox } from './pi-sandbox.mjs';
import { renderSlidesPdf, layoutEvidence } from './slides-pdf.mjs';
import { renderSlidesTypst } from './slides-typst.mjs';
import { typstReady as typstReadyDefault } from './slides-typst-runner.mjs';
import { preprocessPaperText } from './paper-preprocess.mjs';

const fail = (message, status = 400, code = 'SLIDES_GENERATION_REJECTED') => Object.assign(new Error(message), { status, code });
export class GeneratedSlidesService {
  constructor(config, assistant, { getPaper, onlinePdfReader, mathRenderer, authorize, figureReader = extractSlideEvidence, diagramRenderer = renderSlideDiagrams, runner = runPiWorker, usage, schedule = work => work(), typstRenderer = renderSlidesTypst, typstReady = typstReadyDefault } = {}) {
    this.config = config; this.assistant = assistant; this.getPaper = getPaper; this.onlinePdfReader = onlinePdfReader; this.authorize = authorize; this.figureReader = figureReader; this.diagramRenderer = diagramRenderer;
    this.typstRenderer = typstRenderer; this.typstReady = typstReady;
    this.runner = runner; this.usage = usage; this.schedule = schedule;
    this.mathRenderer = mathRenderer;
    this.jobs = new Map(); this.queue = Promise.resolve(); this.startQueue = Promise.resolve(); this.attempts = new Map(); this.epoch = 0;
    this.jobConfigs = new WeakMap();
  }
  metadata(paper) {
    const pi = this.assistant.data?.sessions?.[paper.id]?.pi, manifest = normalizeGeneratedSlides(pi?.generatedSlides);
    if (!manifest) return null;
    const { storedName, plan, identityFingerprint, paperFingerprint: fingerprint, summaryFingerprint: summaryHash, ...safe } = manifest;
    return { ...safe, presenterNotes: plan.flatMap((slide, index) => index && slide.speakerNotes ? [{ slide: index, title: slide.title, notes: slide.speakerNotes }] : []), templateUpdateAvailable: manifest.templateVersion < SLIDES_TEMPLATE_VERSION, stale: Boolean(manifest.identityFingerprint && manifest.identityFingerprint !== slideIdentityFingerprint(paper)) || fingerprint !== paperFingerprint(paper) || summaryHash !== summaryFingerprint(pi.summary), figures: safe.figures.map(({ page, label, caption, rendering }) => ({ page, label, caption, rendering })) };
  }
  publicJob(job) { const { controller, epoch, ...safe } = job; return structuredClone(safe); }
  start(paper, identity, input = {}) {
    const task = this.startQueue.catch(() => {}).then(() => this.enqueue(paper, identity, input));
    this.startQueue = task.catch(() => {}); return task;
  }
  async enqueue(paper, identity, input) {
    if (this.paused) throw fail('Slides generation is paused during restore.', 503);
    if (!canGeneratePi(identity.role) || !this.authorize(identity.accountId)) throw fail('Slides generation requires permission to generate Paper insights.', 403);
    const chosen = await this.config.resolvePiModelChoice?.(input?.modelChoice, identity);
    const pi = this.assistant.data?.sessions?.[paper.id]?.pi;
    if (!pi?.summary) throw fail('Generate Paper insights before creating slides.', 409, 'SLIDES_INSIGHTS_REQUIRED');
    if (pi.summary.fingerprint !== paperFingerprint(paper)) throw fail('Paper insights are out of date. Regenerate insights before creating slides.', 409, 'SLIDES_INSIGHTS_STALE');
    if (!paper.pdf?.storedName && !onlinePdfSources(paper).length) throw fail('Attach the original paper PDF or add a supported public paper source.', 400, 'SLIDES_SOURCE_REQUIRED');
    await assertPiSandbox(this.config);
    const pending = [...this.jobs.values()].filter(job => ['queued', 'running'].includes(job.status));
    const duplicate = pending.find(job => job.paperId === paper.id);
    if (duplicate) { if (duplicate.accountId === identity.accountId && (!chosen || duplicate.model === chosen.model && duplicate.provider === chosen.provider)) return this.publicJob(duplicate); throw fail('Slides for this paper are already being generated. Wait before changing models.', 409); }
    const now = Date.now(), recent = (this.attempts.get(identity.accountId) || []).filter(time => now - time < 60_000);
    if (recent.length >= 3 || pending.length >= 4) throw fail('Slides generation is busy. Please wait a minute and retry.', 429);
    for (const [key, times] of this.attempts) if (!times.some(time => now - time < 60_000)) this.attempts.delete(key);
    this.attempts.set(identity.accountId, [...recent, now]);
    for (const [id, job] of this.jobs) if (!['queued', 'running'].includes(job.status) && now - Date.parse(job.createdAt) > 3_600_000) this.jobs.delete(id);
    while (this.jobs.size >= 100) { const old = [...this.jobs.values()].find(job => !['queued', 'running'].includes(job.status)); if (!old) break; this.jobs.delete(old.id); }
    const job = { id: crypto.randomUUID(), paperId: paper.id, accountId: identity.accountId, action: 'slides', status: 'queued', createdAt: new Date().toISOString(), controller: new AbortController(), epoch: this.epoch };
    if (chosen) {
      job.provider = chosen.provider;
      job.model = chosen.model;
      const connection = structuredClone(chosen.connection);
      this.jobConfigs.set(job, { ...this.config, piProvider: chosen.provider, piModel: chosen.model, resolvePiConnection: () => structuredClone(connection), piConnectionModel: () => ({provider:chosen.provider, model:chosen.model}) });
    }
    await this.usage.reserve(job, paper, identity);
    if (job.epoch !== this.epoch || !this.authorize(identity.accountId)) { await this.usage.update(job.id, 'cancelled'); throw fail('Pi access changed while queuing slides.', 409); }
    this.jobs.set(job.id, job);
    this.queue = this.queue.catch(() => {}).then(() => this.schedule(() => this.execute(job, structuredClone(paper), structuredClone(pi.summary))));
    return this.publicJob(job);
  }
  get(id, identity) { const job = this.jobs.get(id); return job && canGeneratePi(identity.role) && this.authorize(identity.accountId) && (identity.role === 'admin' || job.accountId === identity.accountId) ? this.publicJob(job) : null; }
  async cancel(id, identity) { if (!this.get(id, identity)) return null; const job = this.jobs.get(id); if (['queued', 'running'].includes(job.status)) { job.status = 'cancelled'; job.controller.abort(); await this.usage.update(job.id, 'cancelled'); } return this.publicJob(job); }
  invalidate(paperId) { if (!paperId) this.epoch++; for (const job of this.jobs.values()) if ((!paperId || job.paperId === paperId) && ['queued', 'running'].includes(job.status)) { job.status = 'cancelled'; job.controller.abort(); } }
  async originalPdf(paper, job) {
    const name = paper.pdf?.storedName;
    if (name && path.basename(name) === name) {
      let handle;
      try {
        handle = await fs.open(path.join(this.config.pdfDir, name), constants.O_RDONLY | constants.O_NOFOLLOW);
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size >= 10 * 1024 * 1024) throw fail('The original paper attachment is not a supported PDF.');
        return { bytes: await handle.readFile(), sourceKind: 'pdf', sourceUrl: '' };
      } catch (error) { if (!['ENOENT', 'ELOOP'].includes(error.code)) throw error; }
      finally { await handle?.close(); }
    }
    const sources = onlinePdfSources(paper), source = sources.find(item => item.id === 'arxiv') || sources[0];
    if (!source) throw fail('The original paper PDF is missing. Attach it again.');
    if (this.onlinePdfReader.acquireAnalysisPdf) {
      const lease = await this.onlinePdfReader.acquireAnalysisPdf(source, job.accountId, job.controller.signal);
      try { job.controller.signal.throwIfAborted(); return { ...lease, sourceKind: 'online', sourceUrl: source.url }; }
      catch (error) { await lease.release(); throw error; }
    }
    const bytes = await this.onlinePdfReader.get(source, job.accountId);
    job.controller.signal.throwIfAborted();
    return { bytes, sourceKind: 'online', sourceUrl: source.url };
  }
  async execute(job, paper, summary) {
    let written = '', committed = false;
    const allowed = () => !job.controller.signal.aborted && job.epoch === this.epoch && this.authorize(job.accountId);
    try {
      if (!allowed()) { job.status = 'cancelled'; return; }
      job.status = 'running'; job.stage = 'Reading original paper';
      await this.usage.update(job.id, 'running');
      const original = await this.originalPdf(paper, job);
      const { bytes, sourceKind, sourceUrl } = original;
      job.stage = 'Extracting original figures and captions';
      let evidence;
      try { evidence = await this.figureReader(original.filename || bytes, summary, this.config, AbortSignal.any([job.controller.signal, AbortSignal.timeout(180_000)])); }
      finally { await original.release?.(); }
      const figures = Array.isArray(evidence) ? evidence : evidence.figures;
      if (!figures.length) throw fail('No original paper figures were available. Text-only slides were not created.');
      if (!allowed()) { job.status = 'cancelled'; return; }
      job.stage = 'Pi is writing the slide narrative and figure explanations';
      const prepared = preprocessPaperText(evidence.text || '', { tokenBudget: 20_000, maxCharacters: 72_000, terms: [...(summary.keywords || []), ...(summary.categoryTags || [])] });
      const context = { metadata: { title: paper.title, authors: paper.authors, institution: paper.institution, year: paper.year, journal: paper.journal, booktitle: paper.booktitle, doi: paper.doi, arxiv: paper.arxiv }, frontMatterText: String(evidence.frontMatterText || '').slice(0, 12_000), savedInsights: summary, originalPaperText: prepared.text, sourcePreprocessing: { ...prepared.stats, warning: prepared.warning, figureExtractionPageLimit: 40 }, figures: figures.map(({ label, page, caption, role, supplementary }, index) => ({ index, label, page, caption, role: role || '', supplementary: Boolean(supplementary) })) };
      const prompt = slidesPrompt(context, figures.length);
      const result = await runWithTokenUsage(this.usage, job.id, () => this.runner({ prompt, config: this.jobConfigs.get(job) ?? this.config, signal: job.controller.signal }));
      if (!allowed()) { job.status = 'cancelled'; return; }
      job.stage = 'Validating source-grounded slide plan';
      const equations = normalizePaperEquations(summary.equations);
      let plan;
      // A rejected table leaves no trace in the deck; this line says which check failed (paper data only, no source text).
      const tableRejected = ({ role, reason, rows, columns }) => console.warn(`slides: ${role} table rejected for paper ${paper.id} (${result.model || 'model'}): ${reason}; rows: ${rows.map(row => `${row.method} quote${row.quote ? '✓' : '✗'} region${row.region ? '✓' : '✗'}`).join(', ') || 'none checked'}; columns: ${columns.join(', ')}`.slice(0, 1500));
      try { plan = parseSlidesPlan(result.answer, paper, figures, { frontMatterText: context.frontMatterText, equations, sourceText: context.originalPaperText, onTableRejected: tableRejected }); }
      catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        // The reply is not stored; the text around the break is what a later fix needs.
        const at = Number(/position (\d+)/.exec(error.message)?.[1]), answer = String(result.answer || '');
        console.warn(`slides: unreadable plan JSON from ${result.model || 'model'} (${error.message})${Number.isFinite(at) ? `: …${JSON.stringify(answer.slice(Math.max(0, at - 160), at + 80))}…` : ''}`);
        throw fail(`Pi returned slide data that could not be read (${error.message}). Please retry; a different model may help.`, 502, 'SLIDES_PLAN_UNREADABLE');
      }
      // Measured, not chosen by the model: the head-to-head table and image comparison share a slide or split.
      plan = layoutEvidence(plan, figures);
      const createdAt = new Date().toISOString();
      const drawn = plan.filter(slide => slide.kind === 'diagram');
      let diagrams = [], diagramRenderer = '';
      if (drawn.length) {
        job.stage = 'Drawing explanatory diagrams with Manim';
        try {
          diagrams = await this.diagramRenderer(drawn.map(slide => slide.diagram), this.config, job.controller.signal);
          drawn.forEach((slide, index) => { slide.diagramIndex = index; });
          diagramRenderer = 'manim';
        } catch (error) {
          if (job.controller.signal.aborted) throw error;
          // Without Manim the deck still carries the same content as text slides.
          for (const [index, slide] of plan.entries()) if (slide.kind === 'diagram') plan[index] = diagramAsText(slide);
        }
      }
      job.stage = 'Building PDF slides';
      const renderedEquations = [];
      for (const [index, equation] of equations.entries()) {
        if (!plan.some(slide => slide.equationIndex === index)) { renderedEquations.push(equation); continue; }
        const jpeg = await this.mathRenderer.jpeg(equation.latex, job.controller.signal, job.accountId), symbols = [];
        for (const symbol of equation.symbols) symbols.push({ ...symbol, jpeg: await this.mathRenderer.jpeg(symbol.symbol, job.controller.signal, job.accountId) });
        renderedEquations.push({ ...equation, jpeg, symbols });
      }
      // Typst draws the deck when it can; any trouble with it (never a cancel) leaves the old PDF writer to do the job.
      let pdf, renderer = 'pdf', layoutReport;
      const fallback = (code, extra = '') => console.warn(`slides: typst fallback for paper ${paper.id}: ${code}${extra}`.slice(0, 500));
      const ready = await this.typstReady(this.config);
      job.controller.signal.throwIfAborted();
      if (ready) {
        try {
          const typstEquations = await this.withEquationSvgs(renderedEquations, plan, job);
          const rendered = await this.typstRenderer({ plan, figures, equations: typstEquations, diagrams, paper, createdAt, config: this.config, signal: job.controller.signal });
          const overflowed = Array.isArray(rendered?.report) ? rendered.report.filter(item => item?.overflow !== false).map(item => item?.n) : null;
          if (!Buffer.isBuffer(rendered?.pdf) || !rendered.pdf.length || !overflowed || rendered.report.length !== plan.length) throw Object.assign(new Error('Typst returned no usable result.'), { code: 'TYPST_FAILED' });
          if (overflowed.length) throw Object.assign(new Error('Typst slides overflow.'), { code: 'TYPST_OVERFLOW', slides: overflowed });
          if (rendered.pdf.length > 8 * 1024 * 1024) throw Object.assign(new Error('Typst slides are too large.'), { code: 'TYPST_TOO_LARGE' });
          pdf = rendered.pdf; renderer = 'typst'; layoutReport = rendered.report;
        } catch (error) {
          if (job.controller.signal.aborted || error?.code === 'ABORT_ERR') throw error;
          const code = /^[A-Z_]{3,40}$/.test(error?.code || '') ? error.code : 'TYPST_FAILED';
          fallback(code, code === 'TYPST_OVERFLOW' && error.slides ? `; overflow on slides ${error.slides.slice(0, 16).join(', ')}` : '');
        }
      } else fallback('TYPST_UNAVAILABLE');
      job.controller.signal.throwIfAborted();
      if (!pdf) pdf = renderSlidesPdf({ plan, figures, equations: renderedEquations, diagrams, paper, createdAt });
      if (pdf.length > 8 * 1024 * 1024) throw fail('Generated slides exceed the 8 MB limit.');
      const storedName = `${paper.id}--generated-${crypto.randomUUID()}.pdf`;
      const manifest = normalizeGeneratedSlides({ version: 1, templateVersion: SLIDES_TEMPLATE_VERSION, identityFingerprint: slideIdentityFingerprint(paper), provider: result.provider, model: result.model, storedName, name: 'generated-slides.pdf', size: pdf.length, slideCount: plan.length, createdAt, paperFingerprint: paperFingerprint(paper), summaryFingerprint: summaryFingerprint(summary), sourceKind, sourceUrl, sourceSha256: original.sha256 || crypto.createHash('sha256').update(bytes).digest('hex'), preprocessing: prepared.stats, renderer, ...(layoutReport ? { layoutReport } : {}), ...(diagramRenderer ? { diagramRenderer } : {}), figures, equations, plan });
      if (!manifest) throw fail('The generated slides could not be validated.');
      if (!allowed()) { job.status = 'cancelled'; return; }
      await fs.mkdir(this.config.pdfDir, { recursive: true });
      written = path.join(this.config.pdfDir, storedName);
      await fs.writeFile(written, pdf, { mode: 0o600, flag: 'wx' });
      const current = this.getPaper(paper.id), entry = this.assistant.data.sessions[paper.id];
      if (!allowed()) { job.status = 'cancelled'; return; }
      if (!current || paperFingerprint(current) !== manifest.paperFingerprint || slideIdentityFingerprint(current) !== manifest.identityFingerprint || summaryFingerprint(entry?.pi?.summary) !== manifest.summaryFingerprint) throw fail('Paper or insights changed while generating slides. Please retry.');
      const previous = entry.pi.generatedSlides;
      entry.pi.generatedSlides = manifest;
      try { await this.assistant.persist(); committed = true; }
      catch (error) { if (entry.pi.generatedSlides === manifest) { if (previous) entry.pi.generatedSlides = previous; else delete entry.pi.generatedSlides; } throw error; }
      if (previous?.storedName && previous.storedName !== storedName && normalizeGeneratedSlides(previous)) await fs.rm(path.join(this.config.pdfDir, previous.storedName), { force: true }).catch(() => {});
      job.status = 'completed'; job.stage = 'Ready'; job.slides = this.metadata(current);
    } catch (error) { job.status = job.controller.signal.aborted ? 'cancelled' : 'failed'; if (job.status === 'failed') job.error = String(error.message || 'Slides generation failed.').slice(0, 500); }
    finally { this.jobConfigs.delete(job); if (written && !committed) await fs.rm(written, { force: true }).catch(() => {}); job.finishedAt = new Date().toISOString(); await this.usage.update(job.id, job.status).catch(() => { job.status = 'failed'; job.error = 'Could not save the Pi slide-generation usage receipt.'; }); }
  }
  // Typst draws equations from SVG; a formula whose SVG cannot be made keeps only its JPEG (and Typst falls back to that).
  async withEquationSvgs(equations, plan, job) {
    const draw = async (latex, display) => {
      try { return await this.mathRenderer.render(latex, { display, signal: job.controller.signal, cacheScope: job.accountId }); }
      catch (error) { if (job.controller.signal.aborted) throw error; return null; }
    };
    const out = [];
    for (const [index, equation] of equations.entries()) {
      if (!equation.jpeg || !plan.some(slide => slide.equationIndex === index)) { out.push(equation); continue; }
      const svg = await draw(equation.latex, true), symbols = [];
      for (const symbol of equation.symbols) symbols.push({ ...symbol, svg: await draw(symbol.symbol, false) });
      out.push({ ...equation, svg, symbols });
    }
    return out;
  }
  async removePaper(paperId) { this.invalidate(paperId); const manifest = normalizeGeneratedSlides(this.assistant.data?.sessions?.[paperId]?.pi?.generatedSlides); if (manifest) await fs.rm(path.join(this.config.pdfDir, manifest.storedName), { force: true }); }
}

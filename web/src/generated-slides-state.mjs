import crypto from 'node:crypto';
import { doiUrl, officialPaperUrl } from '../public/paper-links.js';
import { piArxivId } from '../public/pi-source.js';
import { normalizePaperEquations } from './paper-equations.mjs';
import { normalizePreprocessing } from './paper-preprocess.mjs';

export const SLIDES_CONTENT_LIMIT = 15;
export const SLIDES_FIGURE_LIMIT = 6;
export const SLIDES_TEMPLATE_VERSION = 8;
export const DIAGRAM_EXPLANATION_LIMIT = 160;
export const cleanSlideText = (value, limit = 2000) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit) : '';
// The best head-to-head figure: a main-paper one naming other methods, then any main one, then any comparison; page order breaks ties.
export function pickComparisonFigure(figures) {
  const comparison = figures.map((figure, index) => ({ figure, index })).filter(({ figure }) => figure.role === 'comparison').sort((a, b) => a.figure.page - b.figure.page || a.index - b.index);
  const named = ({ figure }) => /state-of-the-art|\bSOTA\b|existing|previous|other methods/i.test(figure.caption || '');
  return (comparison.find(item => !item.figure.supplementary && named(item)) || comparison.find(item => !item.figure.supplementary) || comparison[0])?.index ?? -1;
}
// Judged on the text the model received: a table whose caption (up to three lines of one paragraph) is a comparison
// and names other methods means earlier methods are measured. "Comparison with existing datasets" is not one.
const OTHER_METHODS = /state[-\s]of[-\s]the[-\s]art|\bSOTA\b|\bbaselines\b|\b(?:existing|other|previous|prior|competing|recent|baseline)s?\s+(?:\w+\s+)?(?:methods?|approaches|works?|models|baselines|arts?)\b/i;
export function hasComparisonTable(text) {
  for (const match of String(text || '').matchAll(/^[ \t]*Table\s+\d+[:.]([^\n]*(?:\n(?![ \t]*\n)[^\n]*){0,2})/gim)) {
    const caption = match[1].replace(/-[ \t]*\n\s*/g, '-').replace(/\s+/g, ' ').slice(0, 300);
    if (/compar|versus|\bvs\b/i.test(caption) && OTHER_METHODS.test(caption)) return true;
  }
  return false;
}
// Cuts at a word boundary and marks the cut, staying within the limit; a single overlong word is cut hard.
export function shortenSlideText(value, limit) {
  const text = cleanSlideText(value);
  if (text.length <= limit) return text;
  let head = text.slice(0, limit - 1);
  const space = head.lastIndexOf(' ');
  if (text[limit - 1] !== ' ' && space > limit / 2) head = head.slice(0, space);
  return `${head.replace(/[\s,;:.\u2013\u2014-]+$/, '')}\u2026`;
}
const comparable = (value, limit = 20_000) => cleanSlideText(value, limit).normalize('NFKC').toLowerCase();
const sections = ['Overview', 'Motivation', 'Method', 'Evidence', 'Discussion'];
// PDF text often lists a table column by column, so a row is never one contiguous
// quote. Cells are then grounded when every column occurs verbatim, in row order,
// within one local region of the source: numbers stay copied, never invented, and
// a value cannot silently move to another row.
const REGION = 3000;
function inOrder(region, column) {
  for (let at = -1, i = 0; i < column.length; i++) if ((at = region.indexOf(column[i], at + 1)) === -1) return false;
  return true;
}
export function cellsInRegion(sourceText, columns) {
  const source = comparable(sourceText, 120_000), wanted = columns.map(column => column.map(cell => comparable(cell)));
  if (!wanted.length || wanted.some(column => !column.length || column.some(cell => !cell))) return false;
  const anchor = wanted.flat().sort((a, b) => b.length - a.length)[0];
  for (let at = source.indexOf(anchor); at !== -1; at = source.indexOf(anchor, at + 1)) {
    const region = source.slice(Math.max(0, at - REGION), at + REGION);
    if (wanted.every(column => inOrder(region, column))) return true;
  }
  return false;
}
const quoted = (sourceText, quote, cells) => comparable(sourceText, 120_000).includes(comparable(quote)) && cells.every(cell => comparable(quote).includes(comparable(cell)));
// Front-slide names: whole or nothing. Prose (role, does, gap, thisPaper) is shortened at a word boundary instead.
const shortText = (value, limit) => { const text = cleanSlideText(value); return text.length <= limit ? text : ''; };
// Contribution and prior names only (table cells keep quoted()). The quote must be in the source once whitespace and
// hyphens are ignored (casing kept, so a split re-cased word never grounds a name), as pdftotext breaks words at line ends ("teach-\n ers"); the name must then be a whole word of
// the quote, cased as printed, with a space before "(" ignored ("Distillation (SAD)" = "Distillation(SAD)").
const squash = value => String(value).normalize('NFKC').replace(/[\s\-\u2010\u2011\u2013]+/g, '');
const tight = value => cleanSlideText(value, 2000).normalize('NFKC').replace(/\s+\(/g, '(');
function nameInQuote(name, quote) {
  const word = /[\p{L}\p{N}]/u;
  for (let at = quote.indexOf(name); at !== -1; at = quote.indexOf(name, at + 1)) if (!word.test(quote[at - 1] ?? '') && !word.test(quote[at + name.length] ?? '')) return true;
  return false;
}
function nameGrounding(sourceText) {
  const source = squash(String(sourceText || '').slice(0, 120_000));
  return item => {
    const name = shortText(item?.name, 80), quote = cleanSlideText(item?.sourceQuote, 2000);
    return name && quote && squash(quote) && source.includes(squash(quote)) && nameInQuote(tight(name), tight(quote)) ? name : '';
  };
}
function contributionItems(slide, groundedName) {
  const items = (Array.isArray(slide.items) ? slide.items : []).map(item => ({ name: groundedName(item), role: shortenSlideText(item?.role, 140) })).filter(item => item.role);
  if (items.length < 2) throw new Error('Pi returned a contributions slide with fewer than 2 contributions. Please retry.');
  return items.slice(0, 4);
}
// Ungrounded prior names read "Usual approach"; only the first such row is kept.
const priorItems = (slide, groundedName) => (Array.isArray(slide.prior) ? slide.prior : []).map(item => ({ name: groundedName(item) || 'Usual approach', does: shortenSlideText(item?.does, 110), gap: shortenSlideText(item?.gap, 110) })).filter(item => item.does && item.gap).filter((item, i, all) => item.name !== 'Usual approach' || all.findIndex(other => other.name === 'Usual approach') === i).slice(0, 3);
const retry = message => new Error(`${message} Please retry; a different model may help.`);
// This paper's row, when the model forgot the flag: the one row whose method cell says "ours" or is the paper's short title.
const selfCandidate = (row, shortTitle) => { const method = cleanSlideText(row?.cells?.[0]).normalize('NFKC'); return /\bours\b/i.test(method) || Boolean(shortTitle && method.toLowerCase() === shortTitle.toLowerCase()); };
const inferableSelf = (rows, shortTitle) => rows.filter(row => selfCandidate(row, shortTitle)).length === 1;
// Headline and ablation tables need exactly one row of this paper (requireSelf); other results tables only two grounded rows.
export function slideTable(input, sourceText, { requireSelf = true, inferSelf = false, shortTitle = '' } = {}) {
  // Every rejection carries diagnostics ({ reason, rows: [{ method, quote, region }] }) so a log can say why; the messages are unchanged.
  const reject = (message, reason, rows = []) => Object.assign(new Error(message), { diagnostics: { reason, rows } });
  if (!input || !Array.isArray(input.columns) || input.columns.length < 2 || input.columns.length > 6 || input.columns.some(cell => typeof cell !== 'string' || !cell.trim() || cell.length > 65) || !Array.isArray(input.rows) || input.rows.length < 2 || input.rows.length > 5) throw reject('The results table needs 2-6 columns and 2-5 source-grounded rows.', 'structural: columns or row count');
  let rows = input.rows.map((row, at) => {
    if (!Array.isArray(row?.cells) || row.cells.length !== input.columns.length || row.cells.some(cell => typeof cell !== 'string' || !cell.trim() || cell.length > 65)) throw reject('The results table has an invalid source row.', `structural: row ${at + 1} cells`);
    // A missing or empty quote is '': the row then grounds through the region check only.
    if (!(row.sourceQuote == null || typeof row.sourceQuote === 'string' && row.sourceQuote.length <= 2000)) throw reject('The results table has an invalid source row.', `structural: row ${at + 1} quote`);
    return { cells: row.cells.map(cell => cleanSlideText(cell, 65)), sourceQuote: cleanSlideText(row.sourceQuote, 2000), ...(row.self === true ? { self: true } : {}) };
  });
  if (inferSelf && !rows.some(row => row.self) && inferableSelf(rows, shortTitle)) rows.find(row => selfCandidate(row, shortTitle)).self = true;
  let verification = input.verification === 'table-region' ? 'table-region' : '';
  if (sourceText !== undefined) {
    // Grounding is per row: an exact quote keeps a row; otherwise its cells may be found in order
    // in one source region, and the kept rows must then agree column by column.
    verification = '';
    const all = rows, selfInput = all.filter(row => row.self).length, byQuote = rows.map(row => Boolean(row.sourceQuote) && quoted(sourceText, row.sourceQuote, row.cells));
    let viaRegion = false;
    if (!byQuote.every(Boolean)) {
      const kept = rows.filter((row, i) => byQuote[i] || cellsInRegion(sourceText, row.cells.map(cell => [cell])));
      viaRegion = kept.some(row => !byQuote[rows.indexOf(row)]);
      if (viaRegion && cellsInRegion(sourceText, input.columns.map((_, column) => kept.map(row => row.cells[column])))) verification = 'table-region';
      rows = viaRegion && !verification ? rows.filter((row, i) => byQuote[i]) : kept;
    }
    const failed = (message, reason) => reject(message, reason, all.map((row, i) => ({ method: cleanSlideText(row.cells[0], 65), quote: byQuote[i], region: cellsInRegion(sourceText, row.cells.map(cell => [cell])) })));
    // When the joint check fails the reason is 'joint region check failed' even if the self row was also ungrounded; the per-row flags show it.
    const joint = viaRegion && !verification, kept = rows.filter(row => row.self).length;
    if (requireSelf && (kept !== 1 || rows.length < 2)) throw failed('The comparison table needs this paper\'s row and at least one other source-grounded row.', !selfInput ? 'no self row' : kept > 1 ? 'more than one self row' : joint ? 'joint region check failed' : !kept ? 'self row not grounded' : 'fewer than 2 rows');
    if (rows.length < 2) throw failed('The results table needs at least two source-grounded rows.', joint ? 'joint region check failed' : 'fewer than 2 rows');
  }
  // Grounding used the raw text; the slide shows cleaned cells (the numbers are untouched, so bestCells and the number rules still work).
  return { context: cleanSlideText(input.context, 160), columns: input.columns.map(cell => displayCell(cleanSlideText(cell, 65))), rows: rows.map(row => ({ ...row, cells: row.cells.map(displayCell) })), ...(verification ? { verification } : {}) };
}
// A table cell as shown: extraction noise (a stray "?", footnote marks, markdown stars, loose spaces) is removed and a
// minus sign is a real minus. A cell that would become empty stays as it was. Idempotent.
export function displayCell(value) {
  const text = String(value ?? '').normalize('NFC');
  const clean = text
    .replace(/[*\u2217\u22C6\u2020\u2021\u00A7\u00B6]/g, '')
    .replace(/\s*\?+\s*$/, '')
    .replace(/(?<![<>!=])\s*=\s*(?!=)/g, ' = ')
    .replace(/(^|[\s(=])-(?=\d)/g, '$1\u2212')
    .replace(/\(\s+/g, '(').replace(/\s+\)/g, ')')
    .replace(/\s+/g, ' ').trim();
  return clean || text.trim();
}
// Numbers as pdftotext prints them: a minus sign or en dash is "-", and "1,234" is 1234.
const plainNumbers = value => String(value ?? '').replace(/[０-９．]/gu, c => c.normalize('NFKC')).replace(/[\u2212\u2013]/g, '-').replace(/(?<=\d),(?=\d{3}(?!\d))/g, '');
// Unsigned number tokens, compared as values ("24.80" = "24.8"), never as substrings ("0.25" is not "0.2542").
const numberTokens = value => (plainNumbers(value).match(/\d+(?:\.\d+)?/g) || []).map(token => String(Number(token)));
// Table cells that win their column: the heading says which way is better, ties all win; one value alone wins nothing.
export function bestCells(table) {
  const best = new Set();
  table.columns.forEach((heading, column) => {
    const higher = /\bhigher\b|↑/i.test(heading), lower = /\blower\b|↓/i.test(heading);
    if (higher === lower) return;
    const values = table.rows.map((row, index) => ({ index, value: Number(plainNumbers(row.cells[column]).match(/[-+]?\d+(?:\.\d+)?/)?.[0]) })).filter(item => Number.isFinite(item.value));
    if (values.length < 2) return;
    const top = (higher ? Math.max : Math.min)(...values.map(item => item.value));
    values.filter(item => item.value === top).forEach(item => best.add(`${item.index}:${column}`));
  });
  return best;
}
// Diagram specs are data for fixed Manim templates: short labels, bounded shapes,
// and (for bars) reported values grounded in the source exactly like result tables.
const diagramText = (value, limit, what) => {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > limit) throw new Error(`The diagram ${what} must be short text (up to ${limit} characters).`);
  return cleanSlideText(value, limit);
};
const diagramNodes = (value, low, high) => {
  if (!Array.isArray(value) || value.length < low || value.length > high) throw new Error(`A diagram row needs ${low}-${high} steps.`);
  return value.map(node => ({ label: diagramText(node?.label, 28, 'label'), ...(node?.detail ? { detail: diagramText(node.detail, 64, 'detail') } : {}) }));
};
const diagramIndex = (value, count) => Number.isInteger(value) && value >= 0 && value < count ? value : -1;
// Stored plans predate schematic citations. New plans must tie every named node
// to the same passage, so unrelated matches elsewhere cannot justify an edge.
function diagramEvidence(input, labels, sourceText) {
  if (sourceText === undefined && input.sourceQuote === undefined && input.type !== 'mechanism') return {};
  const sourceQuote = diagramText(input.sourceQuote, 1200, 'source quote');
  const normalize = text => text.normalize('NFKC').replace(/-\s*\n\s*/g, '-').replace(/\s+/g, ' ').trim().toLowerCase();
  const passage = normalize(sourceQuote);
  if (!labels.every(label => nameInQuote(normalize(label), passage)) ||
      (sourceText !== undefined && !normalize(sourceText).includes(passage))) throw new Error('Diagram labels must match the cited paper passage.');
  return { sourceQuote };
}
export function slideDiagram(input, sourceText) {
  if (input?.type === 'mechanism') {
    if (!['merge', 'split'].includes(input.relation) || !Array.isArray(input.branches) || input.branches.length !== 2) throw new Error('A mechanism needs a merge or split with two branches.');
    const focus = diagramText(input.focus, 40, 'focus');
    const branches = input.branches.map(label => diagramText(label, 40, 'branch'));
    const labels = [focus, ...branches];
    if (new Set(labels.map(label => label.toLowerCase())).size !== 3) throw new Error('Mechanism labels must be distinct.');
    return { type: 'mechanism', relation: input.relation, focus, branches, ...diagramEvidence(input, labels, sourceText) };
  }
  if (input?.type === 'flow') {
    const nodes = diagramNodes(input.nodes, 3, 4);
    return { type: 'flow', ...diagramEvidence(input, nodes.map(n => n.label), sourceText), nodes, highlight: diagramIndex(input.highlight, nodes.length) };
  }
  if (input?.type === 'contrast') {
    const before = diagramNodes(input.before?.nodes, 2, 4), after = diagramNodes(input.after?.nodes, 2, 4);
    return { type: 'contrast', ...diagramEvidence(input, [...before, ...after].map(n => n.label), sourceText), before: { heading: diagramText(input.before.heading, 40, 'heading'), nodes: before, failAt: diagramIndex(input.before.failAt, before.length) }, after: { heading: diagramText(input.after.heading, 40, 'heading'), nodes: after } };
  }
  if (input?.type === 'bars') {
    if (!Array.isArray(input.items) || input.items.length < 2 || input.items.length > 4) throw new Error('A bars diagram needs 2-4 reported values.');
    const items = input.items.map(item => {
      const label = diagramText(item?.label, 28, 'label'), value = diagramText(item?.value, 16, 'value');
      if (!/^\d[\d,]*(?:\.\d+)?$/.test(value)) throw new Error('A bars diagram value must be a reported non-negative number.');
      if (typeof item.sourceQuote !== 'string' || !item.sourceQuote.trim() || item.sourceQuote.length > 2000) throw new Error('Each bars diagram value needs an exact source quote.');
      return { label, value, highlight: item.highlight === true, sourceQuote: cleanSlideText(item.sourceQuote, 2000) };
    });
    if (sourceText !== undefined && !items.every(item => quoted(sourceText, item.sourceQuote, [item.label, item.value])) && !cellsInRegion(sourceText, [items.map(item => item.label), items.map(item => item.value)])) throw new Error('Bars diagram values must match an exact quote from the original source.');
    return { type: 'bars', metric: diagramText(input.metric, 40, 'metric'), higherIsBetter: typeof input.higherIsBetter === 'boolean' ? input.higherIsBetter : null, items };
  }
  throw new Error('A diagram must be a mechanism, flow, contrast or bars diagram.');
}
export function diagramSourceLine(slide) {
  const quote = slide.diagram?.sourceQuote;
  return quote ? 'Redrawn from paper: “' + shortenSlideText(quote, 95) + '”' : '';
}
// Without Manim the same content still reads as a plain text slide.
export function diagramAsText(slide) {
  const { diagram } = slide, line = node => node.detail ? `${node.label}: ${node.detail}` : node.label;
  const text = { ...slide, kind: 'text', takeaway: slide.takeaway || slide.bullets[0] };
  delete text.diagram; delete text.diagramIndex;
  if (diagram.type === 'mechanism') {
    const bullets = diagram.branches.map(label => diagram.relation === 'merge' ? `${label} → ${diagram.focus}` : `${diagram.focus} → ${label}`);
    return { ...text, layout: 'bullets', bullets };
  }
  if (diagram.type === 'flow') return { ...text, layout: 'steps', bullets: diagram.nodes.map(line) };
  if (diagram.type === 'contrast') return { ...text, layout: 'comparison', bullets: [`${diagram.before.heading}: ${diagram.before.nodes.map(node => node.label).join(' > ')}`, `${diagram.after.heading}: ${diagram.after.nodes.map(node => node.label).join(' > ')}`] };
  return { ...text, layout: 'bullets', bullets: diagram.items.map(item => `${item.label}: ${item.value} ${diagram.metric}`) };
}
function normalizeIdentity(input = {}) {
  return {
    authors: cleanSlideText(input.authors, 1200),
    institutions: (Array.isArray(input.institutions) ? input.institutions : []).slice(0, 6).filter(item => item && typeof item === 'object').map(item => ({ name: cleanSlideText(item.name, 160), source: item.source === 'metadata' ? 'metadata' : 'paper-front-matter', evidence: cleanSlideText(item.evidence, 500) })).filter(item => item.name),
    publication: { name: cleanSlideText(input.publication?.name, 240), year: cleanSlideText(input.publication?.year, 20), source: ['metadata', 'paper-front-matter'].includes(input.publication?.source) ? input.publication.source : 'unverified', evidence: cleanSlideText(input.publication?.evidence, 500) },
    url: cleanSlideText(input.url, 500),
  };
}
export function slidePaperIdentity(paper = {}, proposed = {}, frontMatterText = '') {
  proposed = proposed && typeof proposed === 'object' ? proposed : {};
  const front = comparable(frontMatterText);
  const grounded = (name, evidence) => Boolean(name && evidence && front.includes(comparable(name)) && front.includes(comparable(evidence)) && comparable(evidence).includes(comparable(name)));
  const institutions = [];
  if (cleanSlideText(paper.institution)) institutions.push({ name: cleanSlideText(paper.institution, 160), source: 'metadata', evidence: '' });
  for (const item of Array.isArray(proposed.institutions) ? proposed.institutions.slice(0, 6) : []) {
    const name = cleanSlideText(item?.name, 160), evidence = cleanSlideText(item?.evidence, 500);
    if (grounded(name, evidence) && !institutions.some(existing => comparable(existing.name) === comparable(name))) institutions.push({ name, source: 'paper-front-matter', evidence });
  }
  const venue = [paper.booktitle, paper.journal].map(value => cleanSlideText(value, 240)).find(value => value && !/\barxiv\b/i.test(value));
  const candidate = proposed.publication || {}, name = cleanSlideText(candidate.name, 240), evidence = cleanSlideText(candidate.evidence, 500);
  const year = /^(?:19|20)\d{2}$/.test(candidate.year) && comparable(evidence).includes(candidate.year) ? candidate.year : '';
  let publication = { name: venue || '', year: cleanSlideText(paper.year, 20), source: venue ? 'metadata' : 'unverified', evidence: '' };
  if (!venue && grounded(name, evidence)) publication = { name, year: publication.year || year, source: 'paper-front-matter', evidence };
  else if (!venue && piArxivId(paper)) publication = { ...publication, name: 'arXiv preprint', source: 'metadata' };
  const arxiv = piArxivId(paper);
  return normalizeIdentity({ authors: paper.authors, institutions, publication, url: doiUrl(paper.doi) || officialPaperUrl(paper) || (arxiv ? `https://arxiv.org/abs/${arxiv}` : '') });
}
export function slideIdentityFingerprint(paper) {
  return crypto.createHash('sha256').update(JSON.stringify(['authors', 'institution', 'booktitle', 'journal', 'year'].map(field => cleanSlideText(paper[field])))).digest('hex');
}
export function summaryFingerprint(summary) {
  const fields = ['problem', 'method', 'contributions', 'results', 'limitations', 'takeaways', 'readingGuide', 'keywords', 'categoryTags'];
  const canonical = [cleanSlideText(summary?.tldr, 2000), ...fields.map(field => (Array.isArray(summary?.[field]) ? summary[field] : []).map(value => cleanSlideText(value, 3000))), cleanSlideText(summary?.createdAt, 50)];
  const equations = normalizePaperEquations(summary?.equations); if (equations.length) canonical.push(equations);
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}
const optional = (key, value) => value ? { [key]: value } : {};
// What the Typst renderer measured per slide; anything that is not a short list of plain numbers is dropped.
const round2 = value => Math.round(value * 100) / 100;
function normalizeLayoutReport(value) {
  if (!Array.isArray(value) || !value.length || value.length > 16) return undefined;
  const report = [];
  for (const item of value) {
    if (!item || !Number.isInteger(item.n) || item.n < 0 || item.n > SLIDES_CONTENT_LIMIT || typeof item.overflow !== 'boolean' || !['figureShare', 'minText', 'contentFill'].every(key => Number.isFinite(item[key]))) return undefined;
    report.push({ n: item.n, variant: cleanSlideText(item.variant, 40), figureShare: round2(item.figureShare), minText: round2(item.minText), contentFill: round2(item.contentFill), ...(typeof item.atMax === 'boolean' ? { atMax: item.atMax } : {}), overflow: item.overflow });
  }
  return report;
}
export function normalizeGeneratedSlides(input) {
  if (!input || input.version !== 1 || !/^[a-f0-9-]{36}--generated-[a-f0-9-]{36}\.pdf$/.test(input.storedName || '') || !Number.isInteger(input.slideCount) || input.slideCount < 3 || input.slideCount > SLIDES_CONTENT_LIMIT + 1 || !Number.isSafeInteger(input.size) || input.size <= 0 || input.size > 8 * 1024 * 1024 || !/^[a-f0-9]{64}$/.test(input.paperFingerprint || '') || !/^[a-f0-9]{64}$/.test(input.summaryFingerprint || '')) return undefined;
  const figures = (Array.isArray(input.figures) ? input.figures : []).slice(0, SLIDES_FIGURE_LIMIT).filter(item => Number.isInteger(item?.page) && item.page >= 1 && item.page <= 40).map(item => ({ page: item.page, label: cleanSlideText(item.label, 80), caption: cleanSlideText(item.caption, 1600), rendering: 'original-page-region' }));
  if (!figures.length) return undefined;
  const equations = normalizePaperEquations(input.equations);
  let plan;
  try {
    plan = (Array.isArray(input.plan) ? input.plan : []).slice(0, 16).map(item => ({
      title: cleanSlideText(item.title, 250), kind: ['cover', 'text', 'figure', 'equation', 'results', 'diagram', 'contributions', 'novelty'].includes(item.kind) ? item.kind : 'text',
      section: sections.includes(item.section) ? item.section : 'Overview', layout: ['steps', 'comparison'].includes(item.layout) ? item.layout : 'bullets',
      takeaway: cleanSlideText(item.takeaway, 180), speakerNotes: cleanSlideText(item.speakerNotes, 2600),
      ...(item.kind === 'cover' && item.identity ? { identity: normalizeIdentity(item.identity) } : {}),
      bullets: (Array.isArray(item.bullets) ? item.bullets : []).slice(0, 4).map(value => cleanSlideText(value, 900)).filter(Boolean),
      ...(item.kind === 'results' ? { table: slideTable(item.table) } : {}),
      ...(item.kind === 'diagram' ? { diagram: slideDiagram(item.diagram), ...(Number.isInteger(item.diagramIndex) && item.diagramIndex >= 0 && item.diagramIndex < 4 ? { diagramIndex: item.diagramIndex } : {}) } : {}),
      ...(item.kind === 'equation' && Number.isInteger(item.equationIndex) && item.equationIndex >= 0 && item.equationIndex < equations.length ? { equationIndex: item.equationIndex, equationView: item.equationView === 'walkthrough' ? 'walkthrough' : 'symbols' } : {}),
      ...(Number.isInteger(item.figureIndex) && item.figureIndex >= 0 && item.figureIndex < figures.length ? { figureIndex: item.figureIndex } : {}),
      ...(item.kind === 'contributions' ? { items: (Array.isArray(item.items) ? item.items : []).slice(0, 4).map(entry => ({ name: cleanSlideText(entry?.name, 80), role: cleanSlideText(entry?.role, 140) })).filter(entry => entry.role) } : {}),
      ...(item.kind === 'novelty' ? { prior: (Array.isArray(item.prior) ? item.prior : []).slice(0, 3).map(entry => ({ name: cleanSlideText(entry?.name, 80), does: cleanSlideText(entry?.does, 110), gap: cleanSlideText(entry?.gap, 110) })), thisPaper: cleanSlideText(item.thisPaper, 160) } : {}),
      ...(['headline', 'ablation', 'headline-figure'].includes(item.role) ? { role: item.role } : {}),
      ...(item.kind === 'results' ? optional('figureNote', cleanSlideText(item.figureNote, 200)) : {}),
      ...(item.kind === 'results' && item.evidenceLayout === 'combined' ? { evidenceLayout: 'combined' } : {}),
      ...(item.kind === 'figure' ? optional('context', cleanSlideText(item.context, 160)) : {}),
    }));
  } catch { return undefined; }
  const preprocessing = normalizePreprocessing(input.preprocessing), layoutReport = normalizeLayoutReport(input.layoutReport);
  return { version: 1, generator: 'pi', templateVersion: Number.isInteger(input.templateVersion) && input.templateVersion >= 1 && input.templateVersion <= SLIDES_TEMPLATE_VERSION ? input.templateVersion : 1, provider: cleanSlideText(input.provider, 100), model: cleanSlideText(input.model, 100), storedName: input.storedName, name: cleanSlideText(input.name, 150) || 'generated-slides.pdf', size: input.size, slideCount: input.slideCount, contentSlides: input.slideCount - 1, createdAt: cleanSlideText(input.createdAt, 50), paperFingerprint: input.paperFingerprint, identityFingerprint: /^[a-f0-9]{64}$/.test(input.identityFingerprint || '') ? input.identityFingerprint : '', summaryFingerprint: input.summaryFingerprint, sourceKind: ['pdf', 'online'].includes(input.sourceKind) ? input.sourceKind : 'pdf', sourceUrl: cleanSlideText(input.sourceUrl, 500), sourceSha256: cleanSlideText(input.sourceSha256, 64), ...(preprocessing ? { preprocessing } : {}), ...(input.diagramRenderer === 'manim' ? { diagramRenderer: 'manim' } : {}), ...(['typst', 'pdf'].includes(input.renderer) ? { renderer: input.renderer } : {}), ...(layoutReport ? { layoutReport } : {}), figures, equations, plan };
}

// Some models close a nested diagram object one brace early (`...}]}},"bullets":`), leaving the slide's
// remaining keys inside the slides array, and may add closing braces after the top-level object. Drop
// only those stray braces and reparse; validation still applies.
// Models writing JSON by hand also leave a quotation from the paper unescaped (an auxiliary "fake" score
// model) or break a line inside a string. A quote is kept as the end of its string only when what follows
// can come after a string (, : } ] or another string); a quote followed by a word is escaped. Two strings
// with no comma between them still fail rather than being merged.
const AFTER_COMMA = /^(?:["{[\-\d\]}]|(?:true|false|null)\s*[,}\]])/;
export function escapeStrayQuotes(text) {
  let out = '', inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (!inString) { out += c; if (c === '"') inString = true; continue; }
    if (c === '\\') { out += c + (text[i + 1] ?? ''); i++; continue; }
    if (c === '\n' || c === '\r' || c === '\t') { out += { '\n': '\\n', '\r': '\\r', '\t': '\\t' }[c]; continue; }
    if (c !== '"') { out += c; continue; }
    let j = i + 1; while (/\s/.test(text[j] ?? '')) j++;
    let closes = j >= text.length || ':}]"'.includes(text[j]);
    if (text[j] === ',') { let k = j + 1; while (/\s/.test(text[k] ?? '')) k++; closes = k >= text.length || AFTER_COMMA.test(text.slice(k, k + 8)); }
    if (closes) { out += c; inString = false; } else out += '\\"';
  }
  return out;
}

export function parsePlanJson(text) {
  try { return repairBraces(text); } catch (error) {
    const escaped = escapeStrayQuotes(text);
    if (escaped === text) throw error;
    try { return repairBraces(escaped); } catch { throw error; }
  }
}

function repairBraces(text) {
  for (let repairs = 0; ; repairs++) {
    try { return JSON.parse(text); } catch (error) {
      const position = Number(/at position (\d+)/.exec(error.message)?.[1]);
      if (repairs < 4 && /after JSON/.test(error.message) && /^[\s}]+$/.test(text.slice(position))) { text = text.slice(0, position); continue; }
      const stray = repairs < 4 && text[position] === ':' ? /\}(\s*,\s*"(?:[^"\\]|\\.)*"\s*)$/.exec(text.slice(0, position)) : null;
      if (!stray) throw error;
      text = text.slice(0, stray.index) + text.slice(stray.index + 1);
    }
  }
}

// Numbers a claim makes: a digit run (with optional decimal) touching no letter or digit on either side, or a multiplier
// ("3x", "2.5x") not followed by a letter or digit. Digits inside names (DiT4SR, ImageNet-1K, 256x256, 6B, x4) are not claims.
// CJK prose normally has no spaces between words and numbers.
const claimNumbers = value => [...plainNumbers(value).replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu, ' ').matchAll(/(?<![\p{L}\d]|\d\.)(\d+(?:\.\d+)?)(?:(?![\p{L}\d]|\.\d)|[xX](?![\p{L}\d]))/gu)].map(match => String(Number(match[1])));
const KIND_TITLES = { text: 'Key point', figure: 'What the figure shows', results: 'Results', diagram: 'How it works', equation: 'The key equation', contributions: 'What this paper adds', novelty: 'Earlier work vs this paper' };
// A number in a claim must be on the slide (or, for slides without that evidence, in the source). Readings and figure
// notes are checked against what the slide shows; takeaways against the same; titles against the source (a figure's
// title also against its caption). A takeaway becomes a title only when the source (or caption) has its numbers.
// The table context is the model's own words, so it vouches only for numbers that are also in the source.
// A replaced title that repeats the previous slide's gets " (continued)". Pure: returns new slides.
export function consistentClaims(slides, { figures = [], sourceText = '' } = {}) {
  // Evidence is read leniently (every digit run); a claim counts only its own numbers.
  const tokens = (...values) => new Set(values.flatMap(value => numberTokens(value)));
  const within = (value, evidence) => claimNumbers(value).every(token => evidence.has(token));
  const sourceNumbers = tokens(sourceText);
  const out = [];
  for (const slide of slides) {
    const caption = Number.isInteger(slide.figureIndex) ? figures[slide.figureIndex]?.caption : '';
    const sourceTitle = slide.kind === 'figure' ? tokens(sourceText, caption) : sourceNumbers;
    const evidence = slide.kind === 'results' && slide.table ? tokens(...slide.table.rows.flatMap(row => [...row.cells, row.sourceQuote]), ...slide.table.columns, caption, ...numberTokens(slide.table.context).filter(token => sourceNumbers.has(token)))
      : slide.kind === 'figure' ? tokens(caption) : null;
    let result = slide;
    const set = fields => { result = { ...result, ...fields }; };
    if (evidence && slide.kind === 'results' && slide.bullets?.[0] !== undefined && !within(slide.bullets[0], evidence)) set({ bullets: [bestCells(slide.table).size ? 'Bold marks the best value in each column.' : 'Values as reported in the paper.', ...slide.bullets.slice(1)] });
    if (evidence && slide.kind === 'results' && slide.figureNote && !within(slide.figureNote, evidence)) {
      const replacement = cleanSlideText(caption, 160);
      if (replacement) set({ figureNote: replacement }); else { const { figureNote, ...rest } = result; result = rest; }
    }
    if (slide.takeaway && !within(slide.takeaway, evidence || sourceNumbers)) set({ takeaway: '' });
    if (!within(slide.title, sourceTitle)) {
      let title = result.takeaway && result.takeaway.length <= 160 && within(result.takeaway, sourceTitle) ? result.takeaway : KIND_TITLES[slide.kind] || slide.title;
      if (title === out.at(-1)?.title) title = `${title} (continued)`;
      set({ title });
    }
    if (result.title === out.at(-1)?.title) {
      const title = result.role === 'headline-figure' ? 'What the comparison shows' : KIND_TITLES[result.kind] || 'Key point';
      set({ title: title === result.title ? title + ' (continued)' : title });
    }
    out.push(result);
  }
  return out;
}

// onTableRejected(info) hears each rejected headline or ablation table ({ role, title, reason, rows, columns }, no source text); it may not break parsing.
export function parseSlidesPlan(raw, paper, figures, { frontMatterText = '', equations = [], sourceText = '', onTableRejected } = {}) {
  if (typeof raw !== 'string' || raw.length > 90_000) throw new Error('Pi returned an invalid slide plan.');
  const value = parsePlanJson(raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
  if (!Array.isArray(value?.slides) || value.slides.length < 3 || value.slides.length > SLIDES_CONTENT_LIMIT) throw new Error('Pi must return 3 to 15 content slides, excluding the cover.');
  const used = new Set(), usedEquations = new Map();
  let diagrams = 0;
  // The first contributions, novelty and headline slides lead the deck; later ones of those kinds are dropped.
  // The headline is the model's own (a results slide, else the text slide of a paper that compares against nothing).
  // A model that forgets the role gets a results slide promoted: one with this paper's row, or, when the source has
  // a comparison table, the first non-ablation one. A benchmark of other methods alone is not promoted otherwise.
  const first = test => value.slides.findIndex(test);
  const shortTitle = cleanSlideText(paper?.titleAbbr, 80).normalize('NFKC');
  const explicitHeadline = slide => ['results', 'text'].includes(slide?.kind) && slide.role === 'headline';
  const unroled = slide => slide?.kind === 'results' && slide.role !== 'ablation';
  const withSelf = slide => Array.isArray(slide.table?.rows) && (slide.table.rows.some(row => row?.self === true) || inferableSelf(slide.table.rows, shortTitle));
  const headlineAt = [first(slide => slide?.kind === 'results' && slide.role === 'headline'), first(explicitHeadline), first(slide => unroled(slide) && withSelf(slide)), hasComparisonTable(sourceText) ? first(unroled) : -1].find(index => index !== -1) ?? -1;
  const front = [first(slide => slide?.kind === 'contributions'), first(slide => slide?.kind === 'novelty'), headlineAt].filter(index => index !== -1);
  const pinned = pickComparisonFigure(figures), groundedName = nameGrounding(sourceText);
  // The PDF has room for one interpretation on a results or figure slide; further commentary moves to the notes.
  // A text headline the app turns into a figure slide is never rejected for it: what does not fit stays out.
  const oneBullet = (result, label, { strict = true } = {}) => {
    if (result.bullets.length <= 1) return;
    let notes = [result.speakerNotes, `${label}:\n${result.bullets.slice(1).join('\n')}`].filter(Boolean).join('\n\n');
    if (notes.length > 2600 && !strict) notes = result.speakerNotes;
    if (notes.length > 2600) throw new Error('Results commentary exceeds the presenter-note limit. Shorter commentary is required; existing slides were kept.');
    result.speakerNotes = notes;
    result.bullets = result.bullets.slice(0, 1);
  };
  // A headline without a table (its table failed, or the paper compares against nothing) shows the pinned image
  // comparison when there is one, so the pinned figure is on a slide whenever it is counted; otherwise it is text.
  // A failed table's reading may repeat its miscopied numbers: it stays only if every number in it is in the source.
  let sourceNumbers;
  const groundedReading = reading => { sourceNumbers ??= new Set(numberTokens(sourceText)); return numberTokens(reading).every(token => sourceNumbers.has(token)) ? reading : 'See the paper\'s comparison table and figure.'; };
  const evidenceOnly = (result, failedTable) => {
    if (failedTable) result = { ...result, bullets: [shortenSlideText(groundedReading(result.bullets[0]), 500)] };
    return pinned >= 0 ? { ...result, kind: 'figure', layout: 'bullets', figureIndex: pinned, bullets: [shortenSlideText(result.bullets[0], 500)] } : { ...result, kind: 'text' };
  };
  const mapped = value.slides.map((slide, index) => {
    if (!front.includes(index) && (['contributions', 'novelty'].includes(slide?.kind) || explicitHeadline(slide))) return null;
    // Contributions and novelty carry their content in items / prior / thisPaper, not bullets.
    const exempt = ['contributions', 'novelty'].includes(slide?.kind), bullets = exempt ? [] : slide?.bullets;
    if (!['text', 'figure', 'equation', 'results', 'diagram', 'contributions', 'novelty'].includes(slide?.kind) || typeof slide.title !== 'string' || !slide.title.trim() || slide.title.length > 160 || !Array.isArray(bullets) || (!exempt && !bullets.length) || bullets.length > 4 || bullets.some(text => typeof text !== 'string' || !text.trim() || text.length > 900) || (slide.speakerNotes !== undefined && (typeof slide.speakerNotes !== 'string' || slide.speakerNotes.length > 2600))) throw new Error('Pi returned an incomplete slide. Please retry.');
    const result = { kind: slide.kind, title: cleanSlideText(slide.title, 160), bullets: bullets.map(text => cleanSlideText(text, 900)), section: sections.includes(slide.section) ? slide.section : ['figure', 'results'].includes(slide.kind) ? 'Evidence' : 'Overview', layout: ['steps', 'comparison'].includes(slide.layout) && bullets.length >= 2 ? slide.layout : 'bullets', takeaway: cleanSlideText(slide.takeaway, 180), speakerNotes: cleanSlideText(slide.speakerNotes, 2600) };
    if (slide.kind === 'contributions') Object.assign(result, { section: 'Overview', items: contributionItems(slide, groundedName) });
    if (slide.kind === 'novelty') {
      // Optional: a slide with no usable prior row or no "this paper" line is dropped, not the deck.
      const prior = priorItems(slide, groundedName), thisPaper = shortenSlideText(slide.thisPaper, 160);
      if (!prior.length || !thisPaper) return null;
      Object.assign(result, { section: 'Motivation', prior, thisPaper });
    }
    if (slide.kind === 'text' && index === headlineAt) {
      Object.assign(result, { role: 'headline', section: 'Evidence' });
      if (pinned >= 0) oneBullet(result, 'Additional points', { strict: false });
      return evidenceOnly(result, false);
    }
    if (slide.kind === 'results') {
      const headline = index === headlineAt;
      if (headline) result.role = 'headline'; else if (slide.role === 'ablation') result.role = 'ablation';
      // Ungrounded numbers never reach a slide; the rest of the deck is kept. The headline survives in words.
      try { result.table = slideTable(slide.table, sourceText, { requireSelf: Boolean(result.role), inferSelf: headline, shortTitle }); }
      catch (error) {
        if (result.role && typeof onTableRejected === 'function') {
          const columns = Array.isArray(slide.table?.columns) ? slide.table.columns.slice(0, 8).map(cell => cleanSlideText(cell, 65)) : [];
          try { onTableRejected({ role: result.role, title: result.title, reason: error.diagnostics?.reason || 'unknown', rows: error.diagnostics?.rows || [], columns }); } catch { /* a logger must not cost the deck */ }
        }
        if (!headline) return null;
      }
      result.section = 'Evidence';
      // Preserve additional model commentary in notes without another AI call,
      // dropping claims, weakening source checks, or crowding the projected slide.
      oneBullet(result, 'Additional results interpretation');
      result.layout = 'bullets';
      if (!result.table) return evidenceOnly(result, true);
      // The app, not the model, pins the paper's head-to-head image comparison beside the headline table.
      if (headline && pinned >= 0) Object.assign(result, { figureIndex: pinned, figureNote: shortText(slide.figureNote, 200) || cleanSlideText(figures[pinned].caption, 160) });
    }
    if (slide.kind === 'figure') {
      if (!Number.isInteger(slide.figureIndex) || !figures[slide.figureIndex] || used.has(slide.figureIndex) || slide.bullets.length !== 1 || slide.bullets[0].length > 500) throw new Error('Pi referenced an unavailable/repeated figure or returned an overlong figure explanation.');
      used.add(slide.figureIndex); result.figureIndex = slide.figureIndex;
    }
    if (slide.kind === 'diagram') {
      if (++diagrams > 3) throw new Error('Pi returned more than three diagrams. Please retry.');
      // An ungrounded, malformed or over-explained diagram is dropped, not the whole deck.
      if (slide.bullets.length !== 1 || slide.bullets[0].length > DIAGRAM_EXPLANATION_LIMIT) return null;
      try { result.diagram = slideDiagram(slide.diagram, sourceText); } catch { return null; }
      if (result.diagram.sourceQuote) result.speakerNotes = [result.speakerNotes, 'Paper excerpt: ' + result.diagram.sourceQuote].filter(Boolean).join('\n');
      result.layout = 'bullets';
    }
    if (slide.kind === 'equation') {
      const index = slide.equationIndex, count = usedEquations.get(index) || 0;
      if (!Number.isInteger(index) || index < 0 || !equations[index] || count >= 2) throw new Error('Pi referenced an unavailable equation or repeated it more than twice.');
      usedEquations.set(index, count + 1); result.equationIndex = index;
      result.equationView = slide.equationView === 'walkthrough' ? 'walkthrough' : 'symbols';
      result.section = 'Method';
      if (result.equationView === 'walkthrough' && result.bullets.length > 3) throw new Error('An equation walkthrough needs at most three readable steps.');
    }
    return result;
  });
  // The evidence slide already shows the pinned figure, so a model figure slide repeating it goes.
  const shown = mapped[headlineAt]?.figureIndex;
  const slides = [...front.map(index => mapped[index]), ...mapped.filter((_, index) => !front.includes(index))].filter(slide => slide && !(slide.kind === 'figure' && slide.role !== 'headline' && slide.figureIndex === shown));
  if (!slides.some(slide => slide.kind === 'contributions')) throw retry('Pi left out the slide naming the paper\'s contributions.');
  if (!slides.some(slide => slide.role === 'headline') && hasComparisonTable(sourceText)) throw retry('Pi left out the head-to-head comparison with earlier methods.');
  if (slides.length < 3) throw new Error('Pi must return 3 to 15 content slides, excluding the cover.');
  if (new Set(slides.map(slide => slide.figureIndex).filter(Number.isInteger)).size < Math.min(2, figures.length)) throw new Error('Pi did not include enough original paper figures. Please retry.');
  if (equations.length && !usedEquations.size) throw new Error('Pi omitted all saved key equations. Please retry.');
  const identity = slidePaperIdentity(paper, value.presentation, frontMatterText);
  return [{ kind: 'cover', title: cleanSlideText(paper.title, 250), bullets: [], identity }, ...consistentClaims(slides, { figures, sourceText })];
}

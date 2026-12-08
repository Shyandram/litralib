// Deterministic, local-only selection. Token counts are estimates, not a model
// tokenizer. Keep original lines: equations and evidence must not be paraphrased.
export const PAPER_PREPROCESS_VERSION = 1;
export const estimatedTokens = text => Math.ceil(Buffer.byteLength(text, 'utf8') / 3);
export function normalizePreprocessing(input) {
  if (input?.version !== PAPER_PREPROCESS_VERSION) return undefined;
  const keys = ['version', 'inputCharacters', 'outputCharacters', 'estimatedTokens', 'tokenBudget', 'removedEdgeLines', 'referenceCharacters', 'totalChunks', 'selectedChunks', 'pages'];
  return { ...Object.fromEntries(keys.map(key => [key, Math.max(0, Math.min(10_000_000, Math.floor(Number(input[key]) || 0)))])), omitted: Boolean(input.omitted) };
}
const heading = line => {
  const text = line.trim();
  if (!text || text.length > 110) return null;
  const title = text.replace(/^(?:(?:\d+(?:\.\d+)*\.?|[IVX]+\.|[A-Z](?:\.\d+)*\.?)\s+)/, '');
  if (/^(?:abstract|introduction|background|related work|preliminaries|problem formulation|method(?:s|ology)?|approach|proposed .+|model(?: architecture)?|architecture|training|implementation(?: details)?|experiments?(?: and .+)?|experimental .+|results?(?: and .+)?|evaluation|ablation(?: studies| study)?|discussion|limitations?|conclusions?(?: and .+)?|references|bibliography|acknowledg(?:e)?ments?|appendix(?: .+)?|supplement(?:ary)?(?: .+)?|proof(?: .+)?|additional .+)$/i.test(title)) return title;
  // Numbered subsection titles, not ordinary prose beginning with a number.
  if (/^(?:\d+(?:\.\d+)*\.?|[A-Z](?:\.\d+)*\.?)\s+[A-Z]/.test(text) && !/[.!?;]$/.test(title) && title.split(/\s+/).length <= 10) return title;
  return null;
};
const referenceHeading = title => /^(?:references|bibliography|acknowledg(?:e)?ments?)$/i.test(title);
const weight = title => /method|approach|model|architecture|training|formulation/i.test(title) ? 6
  : /result|experiment|evaluation|ablation|limitation|discussion/i.test(title) ? 5
  : /abstract|conclusion/i.test(title) ? 4 : /appendix|supplement|proof|additional/i.test(title) ? 2 : 3;

export function preprocessPaperText(raw, { tokenBudget = 24_000, maxCharacters = 90_000, terms = [] } = {}) {
  if (!Number.isFinite(tokenBudget) || tokenBudget < 100 || !Number.isFinite(maxCharacters) || maxCharacters < 300) throw new Error('Invalid paper text budget.');
  const input = String(raw || '').replace(/\r\n?/g, '\n');
  const pages = input.split('\f');
  // Only remove repeated *edge* lines across at least three pages. Never remove
  // captions, math, section headings, or repeated prose from the page body.
  const edgeKey = line => {
    const value = line.trim();
    if (!value || value.length > 160 || heading(value) || /[.!?]$/.test(value) || /[=\\∑∫]|^(?:fig(?:ure)?\.?|table)\s*\d/i.test(value)) return '';
    return /^\d+$/.test(value) ? '#page-number' : value;
  };
  const edges = new Map();
  const pageLines = pages.map(page => page.split('\n'));
  for (const lines of pageLines) {
    const nonempty = lines.map((line, index) => line.trim() ? index : -1).filter(index => index >= 0);
    const keys = new Set([...nonempty.slice(0, 2), ...nonempty.slice(-2)].map(index => edgeKey(lines[index])).filter(Boolean));
    for (const key of keys) edges.set(key, (edges.get(key) || 0) + 1);
  }
  let removedEdgeLines = 0, referenceCharacters = 0, section = 'Front matter', references = false;
  const chunks = []; let buffer = [], length = 0, units = 0, chunkPage = 1, mathEnd = '';
  const chunkTokenTarget = Math.min(800, Math.floor(tokenBudget / 4));
  const flush = () => { const text = buffer.join('\n').trim(); if (text) chunks.push({ text, section, page: chunkPage, index: chunks.length }); buffer = []; length = 0; units = 0; };
  pageLines.forEach((lines, pageIndex) => {
    flush(); chunkPage = pageIndex + 1;
    const nonempty = lines.map((line, index) => line.trim() ? index : -1).filter(index => index >= 0);
    const edgeIndices = new Set([...nonempty.slice(0, 2), ...nonempty.slice(-2)]);
    for (const [index, line] of lines.entries()) {
      const key = edgeIndices.has(index) && edgeKey(line);
      if (pages.length >= 3 && key && edges.get(key) >= Math.max(3, Math.ceil(pages.length * .6))) { removedEdgeLines++; continue; }
      const title = mathEnd ? null : heading(line);
      if (title) { flush(); section = title; references = referenceHeading(title); }
      if (references) { referenceCharacters += line.length + 1; continue; }
      const startMath = !mathEnd && (line.includes('\\[') ? ['\\[', '\\]'] : line.includes('$$') ? ['$$', '$$'] : line.match(/\\begin\{(equation\*?|align\*?|gather\*?)\}/) ? [line.match(/\\begin\{[^}]+\}/)[0], line.match(/\\begin\{[^}]+\}/)[0].replace('begin', 'end')] : null);
      if (startMath) { flush(); mathEnd = startMath[1]; }
      const lineUnits = estimatedTokens(line) + 1;
      if (!mathEnd && buffer.length && (units + lineUnits > chunkTokenTarget || length >= 1800 && (!line.trim() || length + line.length > 2400))) flush();
      buffer.push(line); length += line.length + 1; units += lineUnits;
      if (mathEnd && (startMath ? line.slice(line.indexOf(startMath[0]) + startMath[0].length) : line).includes(mathEnd)) { mathEnd = ''; flush(); }
    }
  }); flush();
  const cleanText = chunks.map(chunk => chunk.text).join('\n\n');
  let text = cleanText, selected = chunks;
  const within = value => value.length <= maxCharacters && estimatedTokens(value) <= tokenBudget;
  if (!within(cleanText)) {
    const keywords = [...new Set(terms.filter(term => typeof term === 'string' && term.length >= 4).slice(0, 80).map(term => term.toLowerCase()))];
    const groups = new Map();
    for (const chunk of chunks) {
      const group = groups.get(chunk.section) || []; groups.set(chunk.section, group);
      chunk.score = weight(chunk.section) + (/\\\[|\\\(|[=∑∫]/.test(chunk.text) ? 2 : 0) + (/\b(?:Figure|Fig\.|Table)\s*\d/i.test(chunk.text) ? 2 : 0)
        + Math.min(3, keywords.filter(term => chunk.text.toLowerCase().includes(term)).length);
      group.push(chunk);
    }
    // Breadth first: one excerpt per section before filling high-value sections.
    // Within sections prefer methods/results/math/captions; retain source order
    // in the final output. No unbounded prefix truncation of a long paper.
    const orderedGroups = [...groups.values()].sort((a, b) => weight(b[0].section) - weight(a[0].section));
    const order = orderedGroups.map(group => group[0]);
    const firstChunks = new Set(order);
    const remaining = chunks.filter(chunk => !firstChunks.has(chunk)).sort((a, b) => b.score - a.score || a.index - b.index);
    const kept = []; let usedCharacters = 0, usedTokens = 0;
    for (const chunk of [...order, ...remaining]) {
      const marked = `[Source excerpt: ${pages.length > 1 ? `page ${chunk.page}` : `block ${chunk.index + 1}`}; ${chunk.section}]\n${chunk.text}`;
      const characters = marked.length + 2, tokens = estimatedTokens(marked) + 1;
      if (usedCharacters + characters > maxCharacters || usedTokens + tokens > tokenBudget) continue;
      kept.push(chunk); usedCharacters += characters; usedTokens += tokens;
    }
    selected = kept.sort((a, b) => a.index - b.index);
    text = selected.map(chunk => `[Source excerpt: ${pages.length > 1 ? `page ${chunk.page}` : `block ${chunk.index + 1}`}; ${chunk.section}]\n${chunk.text}`).join('\n\n');
    if (!text) throw new Error('The paper text has no safely selectable excerpts within the analysis budget.');
  }
  const omitted = selected.length < chunks.length;
  const stats = { version: PAPER_PREPROCESS_VERSION, inputCharacters: input.length, outputCharacters: text.length, estimatedTokens: estimatedTokens(text), tokenBudget, removedEdgeLines, referenceCharacters, totalChunks: chunks.length, selectedChunks: selected.length, pages: pages.length, omitted };
  return { text, stats, warning: omitted ? 'Analysis uses locally selected source excerpts, not the entire paper. Missing details must not be inferred.' : '' };
}

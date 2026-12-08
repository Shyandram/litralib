import fs from 'node:fs/promises';
import { constants, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { assertPiSandbox, sandboxArgs, sandboxEnvironment } from './pi-sandbox.mjs';
import { cleanSlideText, pickComparisonFigure, SLIDES_FIGURE_LIMIT } from './generated-slides-state.mjs';
import { jpegDimensions } from './slides-pdf.mjs';
import { ANALYSIS_PDF_MAX_BYTES } from './analysis-pdf.mjs';

const execute = promisify(execFile);
const decode = text => text.replace(/&#(x[\da-f]+|\d+);|&(amp|lt|gt|quot|apos);/gi, (raw, number, name) => {
  if (name) return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[name.toLowerCase()];
  const value = number[0].toLowerCase() === 'x' ? parseInt(number.slice(1), 16) : Number(number);
  return value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : '';
});
const attribute = (text, name) => Number(text.match(new RegExp(`\\b${name}="([\\d.]+)"`))?.[1]);
// A side caption (e.g. a wrapfigure) is a narrow caption with one side free of body text. Text alone
// cannot tell an empty side from an image, so this only proposes a crop of that side, plus the region
// above the caption that must be blank paper; chooseFigureCrop decides from the rendered page.
function sideCaptionCrop(blocks, prose, group, { width, height, cropTop, caption: text }) {
  const box = item => ({ xMin: attribute(item[1], 'xMin'), yMin: attribute(item[1], 'yMin'), xMax: attribute(item[1], 'xMax'), yMax: attribute(item[1], 'yMax') });
  const caption = group.map(box).reduce((a, b) => ({ xMin: Math.min(a.xMin, b.xMin), yMin: Math.min(a.yMin, b.yMin), xMax: Math.max(a.xMax, b.xMax), yMax: Math.max(a.yMax, b.yMax) }));
  const all = blocks.map(box).filter(item => Object.values(item).every(Number.isFinite));
  if (!all.length || caption.xMax - caption.xMin > width * .45) return null;
  const textLeft = Math.min(...all.map(item => item.xMin)), textRight = Math.max(...all.map(item => item.xMax));
  // Any text beside the caption (body, equations, headings, table cells) means another column, not a figure.
  const beside = (x0, x1) => x1 - x0 >= width * .25 && !all.some(item => item.xMax > x0 && item.xMin < x1 && item.yMax > caption.yMin && item.yMin < caption.yMax);
  const left = beside(textLeft, caption.xMin - 4), right = beside(caption.xMax + 4, textRight);
  if (left === right) return null;
  const [cropLeft, cropRight] = left ? [0, caption.xMin - 4] : [caption.xMax + 4, width];
  const across = item => item.xMax > cropLeft && item.xMin < cropRight;
  const above = prose.map(box).filter(item => across(item) && item.yMax <= caption.yMin + 2).map(item => item.yMax + 6);
  const below = all.filter(item => across(item) && item.yMin >= caption.yMax).map(item => item.yMin - 3);
  const top = Math.max(cropTop, ...above), bottom = Math.min(height, ...below);
  // The blank check covers the caption's own column from the usual crop top, never just a sliver.
  return bottom - top >= 30 && caption.yMin - 3 - cropTop >= 15 ? { cropTop: top, cropBottom: bottom, cropLeft, cropRight, caption: text, blank: { left: caption.xMin, right: caption.xMax, top: cropTop, bottom: caption.yMin - 3 } } : null;
}
// The side crop wins only when the page is blank above the caption and drawn beside it; otherwise
// the caption is under its figure (e.g. two figures side by side) and keeps the crop above it.
export function chooseFigureCrop(candidate, gray) {
  const below = candidate.cropBottom - candidate.cropTop >= 30 ? { cropTop: candidate.cropTop, cropBottom: candidate.cropBottom } : null;
  const { side } = candidate;
  if (!side || !gray) return below;
  const scale = gray.width / candidate.width;
  const ink = ({ left, right, top, bottom }) => {
    const x0 = Math.max(0, Math.floor(left * scale)), x1 = Math.min(gray.width, Math.ceil(right * scale)), y0 = Math.max(0, Math.floor(top * scale)), y1 = Math.min(gray.height, Math.ceil(bottom * scale));
    let dark = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (gray.data[y * gray.width + x] < 160) dark++;
    return (x1 - x0) * (y1 - y0) > 0 ? dark / ((x1 - x0) * (y1 - y0)) : 0;
  };
  const drawn = ink({ left: side.cropLeft, right: side.cropRight, top: side.cropTop, bottom: side.cropBottom });
  return ink(side.blank) < .002 && drawn >= .01 ? { cropTop: side.cropTop, cropBottom: side.cropBottom, cropLeft: side.cropLeft, cropRight: side.cropRight, caption: side.caption } : below;
}
export function grayImage(bytes) {
  const header = bytes.subarray(0, 64).toString('latin1').match(/^P5\s+(\d+)\s+(\d+)\s+255\s/);
  if (!header) throw new Error('The paper page could not be measured.');
  const width = Number(header[1]), height = Number(header[2]), data = bytes.subarray(header[0].length);
  if (data.length < width * height) throw new Error('The paper page could not be measured.');
  return { width, height, data };
}
// A figure's job in the story: a head-to-head comparison with other methods, or an ablation ('' otherwise).
export const figureRole = caption => /ablation/i.test(caption) ? 'ablation' : /(qualitative|visual|visual\s+quality)\s+comparison|comparisons?\s+(with|to|against)|compared\s+(with|to)|state-of-the-art|\bSOTA\b|\bversus\b|\bvs\.?\s/i.test(caption) ? 'comparison' : '';
// Papers reuse "Figure 1" in the supplement: a label that already appeared on an earlier page is a supplementary duplicate.
export function markSupplementary(candidates) {
  const first = new Map();
  for (const item of candidates) if (!first.has(item.label) || item.page < first.get(item.label)) first.set(item.label, item.page);
  return candidates.map(item => ({ ...item, supplementary: item.page > first.get(item.label) }));
}
export function paperFigureCandidates(xml) {
  const figures = []; let pageNumber = 0;
  for (const page of xml.matchAll(/<page\b([^>]*)>([\s\S]*?)<\/page>/g)) {
    pageNumber++; if (pageNumber > 40) break;
    const width = attribute(page[1], 'width'), height = attribute(page[1], 'height');
    if (![width, height].every(n => Number.isFinite(n) && n > 0 && n < 20_000)) continue;
    const blocks = [...page[2].matchAll(/<block\b([^>]*)>([\s\S]*?)<\/block>/g)];
    const prose = blocks.filter(block => {
      const words = [...block[2].matchAll(/<word\b/g)].length, lines = [...block[2].matchAll(/<line\b/g)].length;
      return lines >= 3 && words >= 32 && words / lines >= 6 && attribute(block[1], 'xMax') - attribute(block[1], 'xMin') >= width * .28;
    });
    const wordsOf = block => [...block[2].matchAll(/<word\b[^>]*>([\s\S]*?)<\/word>/g)].map(match => decode(match[1].replace(/<[^>]*>/g, '')));
    for (const [index, block] of blocks.entries()) {
      // A side caption's later lines can be separate blocks directly beneath it at the same indent.
      const group = [block];
      for (const next of blocks.slice(index + 1)) {
        const last = group.at(-1)[1];
        if (Math.abs(attribute(next[1], 'xMin') - attribute(last, 'xMin')) > 6 || attribute(next[1], 'xMax') > attribute(block[1], 'xMax') + 12 || !(attribute(next[1], 'yMin') - attribute(last, 'yMax') <= 6 && attribute(next[1], 'yMin') >= attribute(last, 'yMax') - 1) || /^(?:Figure|Fig\.|Table)\s*\d/i.test(wordsOf(next).join(' '))) break;
        group.push(next);
      }
      const caption = cleanSlideText(wordsOf(block).join(' '), 1600), match = caption.match(/^(?:Figure|Fig\.)\s*(\d+[a-z]?|[A-Z]\d*)\s*[:.\-]\s+/i);
      if (!match || caption.length < match[0].length + 4) continue;
      const yMax = attribute(block[1], 'yMax');
      if (!Number.isFinite(yMax) || yMax <= 0 || yMax > height) continue;
      const yMin = attribute(block[1], 'yMin');
      const preceding = prose.map(item => attribute(item[1], 'yMax')).filter(bottom => Number.isFinite(bottom) && bottom + 65 < yMin);
      // Remove running page headings, not diagram labels. Original graphics are
      // still page regions: no invented figure reconstruction or panel cropping.
      const headings = blocks.filter(item => /^(?:preprint\b|arxiv\b|accepted\s+(?:at|for)\b|proceedings\b)/i.test(cleanSlideText([...item[2].matchAll(/<word\b[^>]*>([\s\S]*?)<\/word>/g)].map(word => decode(word[1])).join(' ')))).map(item => attribute(item[1], 'yMax')).filter(bottom => bottom > 0 && bottom < height * .09 && bottom + 65 < yMin);
      const cropTop = preceding.length ? Math.max(...preceding) + 6 : pageNumber > 1 && headings.length ? Math.max(...headings) + 8 : 0;
      const cropBottom = Number.isFinite(yMin) ? yMin - 3 : Math.min(height, yMax + 12);
      // Joined lines are trusted only for a side caption, whose column holds nothing else.
      const side = sideCaptionCrop(blocks, prose, group, { width, height, cropTop, caption: cleanSlideText(group.flatMap(wordsOf).join(' '), 1600) });
      if (!side && cropBottom - cropTop < 30) continue;
      figures.push({ page: pageNumber, label: `Figure ${match[1]}`, caption, role: figureRole(caption), width, height, cropTop, cropBottom, ...(side ? { side } : {}) });
    }
  }
  return markSupplementary(figures);
}
// Ranks caption candidates by overlap with the insight's own words; Figure 1 (usually the overview) gets a lead.
// Slides also favour comparison figures; the paper page's key figure (keyFigureOrder) does not.
export function rankPaperFigures(candidates, summary, { comparisonBonus = true } = {}) {
  const terms = new Set([summary.tldr, ...(summary.method || []), ...(summary.results || [])].join(' ').toLowerCase().match(/[a-z][a-z-]{4,}/g) || []);
  const bonus = item => (item.label === 'Figure 1' && !item.supplementary ? 3 : 0) - (item.supplementary ? 5 : 0) + (comparisonBonus && item.role === 'comparison' ? (/state-of-the-art|\bSOTA\b|existing|previous|other methods/i.test(item.caption) ? 4 : 2) : 0);
  return candidates.map(item => ({ ...item, score: [...terms].filter(term => item.caption.toLowerCase().includes(term)).length + bonus(item) })).sort((a, b) => b.score - a.score || a.page - b.page);
}
// The head-to-head comparison and the ablation are reserved first (comparison wins a shared page), then the rest fill by rank.
export function selectPaperFigures(candidates, summary) {
  const ranked = rankPaperFigures(candidates, summary);
  const used = new Set(), selected = [];
  const take = item => { if (!item || used.has(item.page) || selected.length === SLIDES_FIGURE_LIMIT) return; used.add(item.page); selected.push(item); };
  const inPageOrder = [...ranked].sort((a, b) => a.page - b.page);
  take(inPageOrder[pickComparisonFigure(inPageOrder)]);
  take(ranked.find(item => item.role === 'ablation' && !used.has(item.page)));
  // A page region can contain several figures: avoid repeating the same original page.
  for (const item of ranked) take(item);
  return selected.sort((a, b) => a.page - b.page);
}
// The overview shows one figure: the one the insight's reading guide names first, otherwise the best ranked.
export function keyFigureOrder(candidates, summary) {
  const ranked = rankPaperFigures(candidates, summary, { comparisonBonus: false });
  const guide = (Array.isArray(summary.readingGuide) ? summary.readingGuide : [summary.readingGuide]).join(' ');
  const named = guide.match(/\bFig(?:ure|\.)\s*(\d+[a-z]?)/i)?.[1];
  const index = named ? ranked.findIndex(item => item.label.toLowerCase() === `figure ${named}`.toLowerCase()) : -1;
  return index > 0 ? [ranked[index], ...ranked.slice(0, index), ...ranked.slice(index + 1)] : ranked;
}

// Copies the PDF into a private temporary directory and returns a runner for the offline sandbox.
async function figureWorkspace(source, config, signal) {
  await assertPiSandbox(config); signal.throwIfAborted();
  if (typeof source !== 'string' && (!Buffer.isBuffer(source) || source.length > ANALYSIS_PDF_MAX_BYTES || source.subarray(0, 5).toString() !== '%PDF-')) throw new Error('A readable original paper PDF is required.');
  const workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-slide-figures-'));
  try {
    await fs.chmod(workdir, 0o700);
    const input = path.join(workdir, 'paper.pdf');
    if (typeof source === 'string') {
      const handle = await fs.open(source, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const stat = await handle.stat(), magic = Buffer.alloc(5);
        await handle.read(magic, 0, 5, 0);
        if (!stat.isFile() || stat.size > ANALYSIS_PDF_MAX_BYTES || magic.toString() !== '%PDF-') throw new Error('A readable original paper PDF is required.');
        await pipeline(handle.createReadStream({ start: 0, autoClose: false }), createWriteStream(input, { flags: 'wx', mode: 0o600 }), { signal });
      } finally { await handle.close(); }
    } else await fs.writeFile(input, source, { mode: 0o600 });
    const support = [];
    for (const item of ['/usr/share/poppler', '/usr/share/fonts', '/etc/fonts', '/etc/ImageMagick-6']) if (await fs.stat(item).catch(() => null)) support.push(item);
    const run = async (executable, arguments_) => {
      const args = await sandboxArgs({ executable, readable: support, writable: [workdir], offline: true });
      try { return await execute('/usr/bin/prlimit', ['--as=805306368', '--cpu=25', '--fsize=8388608', '--nofile=64', '--', config.piSandboxCommand, ...args, executable, ...arguments_], { cwd: workdir, env: sandboxEnvironment(workdir), timeout: 25_000, maxBuffer: 12 * 1024 * 1024, signal, killSignal: 'SIGKILL' }); }
      catch { signal.throwIfAborted(); throw new Error('The paper PDF could not be processed safely. Use a readable, unencrypted PDF.'); }
    };
    return { workdir, input, run, close: () => fs.rm(workdir, { recursive: true, force: true }) };
  } catch (error) { await fs.rm(workdir, { recursive: true, force: true }); throw error; }
}
// Renders one candidate as an original page region (JPEG), or null when neither crop holds the figure.
async function renderFigureCrop({ workdir, input, run }, candidate, index) {
  const prefix = path.join(workdir, `figure-${index}`), scale = 1600 / Math.max(candidate.width, candidate.height);
  let gray = null;
  if (candidate.side) {
    await run('/usr/bin/pdftoppm', ['-f', String(candidate.page), '-l', String(candidate.page), '-singlefile', '-scale-to', '500', '-gray', '-hide-annotations', input, prefix + '-page']);
    gray = grayImage(await fs.readFile(prefix + '-page.pgm'));
  }
  const crop = chooseFigureCrop(candidate, gray);
  if (!crop) return null;
  const cropY = Math.floor(crop.cropTop * scale), cropHeight = Math.ceil((crop.cropBottom - crop.cropTop) * scale);
  const cropX = crop.cropLeft === undefined ? [] : ['-x', String(Math.floor(crop.cropLeft * scale)), '-W', String(Math.ceil((crop.cropRight - crop.cropLeft) * scale))];
  await run('/usr/bin/pdftoppm', ['-f', String(candidate.page), '-l', String(candidate.page), '-singlefile', '-scale-to', '1600', '-y', String(cropY), '-H', String(cropHeight), ...cropX, '-hide-annotations', '-jpeg', '-jpegopt', 'quality=85', input, prefix]);
  // Trim only uniform outside margins of the already-rasterized region.
  // Never send a PDF to ImageMagick or remove internal panels/labels.
  await run('/usr/bin/convert', ['-limit', 'memory', '64MiB', '-limit', 'disk', '0', prefix + '.jpg', '-fuzz', '1%', '-trim', '+repage', '-bordercolor', 'white', '-border', '8', '-colorspace', 'sRGB', '-type', 'TrueColor', '-quality', '92', prefix + '-trimmed.jpg']);
  const jpeg = await fs.readFile(prefix + '-trimmed.jpg'); jpegDimensions(jpeg);
  if (jpeg.length > 900_000) throw new Error('A paper figure exceeds the safe rendering limit.');
  return { page: candidate.page, label: candidate.label, caption: crop.caption || candidate.caption, role: candidate.role || '', supplementary: Boolean(candidate.supplementary), rendering: 'original-page-region', jpeg };
}

// One original figure for the paper page overview, or null when the first 40 pages have no figure caption.
export async function extractKeyFigure(source, summary, config, signal = AbortSignal.timeout(90_000)) {
  const workspace = await figureWorkspace(source, config, signal);
  try {
    const { stdout } = await workspace.run('/usr/bin/pdftotext', ['-f', '1', '-l', '40', '-bbox-layout', workspace.input, '-']);
    for (const [index, candidate] of keyFigureOrder(paperFigureCandidates(stdout), summary).slice(0, 3).entries()) {
      signal.throwIfAborted();
      const figure = await renderFigureCrop(workspace, candidate, index);
      if (figure) return figure;
    }
    return null;
  } finally { await workspace.close(); }
}

// The paper's figures gallery: every caption candidate once per (page, label), in page order (reading order on a page).
export const PAPER_FIGURE_LIMIT = 12;
export function paperFigureList(candidates) {
  const seen = new Set();
  return candidates.map((item, index) => ({ item, index })).sort((a, b) => a.item.page - b.item.page || a.index - b.index)
    .map(({ item }) => item).filter((item) => { const key = `${item.page}\n${item.label}`; if (seen.has(key)) return false; seen.add(key); return true; });
}
// Renders the gallery's candidates in order until 12 are rendered. A candidate without a figure region (null) is
// skipped; any crop error (sandbox limit, timeout, crash, size limit) fails the whole gallery, so it is reported as
// unavailable and retried later instead of being cached as "no figures" or as a partial gallery.
export async function collectPaperFigures(candidates, renderCrop, signal) {
  const figures = [];
  for (const [index, candidate] of candidates.entries()) {
    signal.throwIfAborted();
    const figure = await renderCrop(candidate, index);
    if (figure) figures.push(figure);
    if (figures.length === PAPER_FIGURE_LIMIT) break;
  }
  return figures;
}
// Up to 12 original figure regions from the first 40 pages, in page order; [] when the PDF has no figure caption.
export async function extractPaperFigures(source, config, signal = AbortSignal.timeout(180_000)) {
  const workspace = await figureWorkspace(source, config, signal);
  try {
    const { stdout } = await workspace.run('/usr/bin/pdftotext', ['-f', '1', '-l', '40', '-bbox-layout', workspace.input, '-']);
    return await collectPaperFigures(paperFigureList(paperFigureCandidates(stdout)), (candidate, index) => renderFigureCrop(workspace, candidate, index), signal);
  } finally { await workspace.close(); }
}

export async function extractSlideEvidence(source, summary, config, signal) {
  const workspace = await figureWorkspace(source, config, signal);
  try {
    const { stdout } = await workspace.run('/usr/bin/pdftotext', ['-f', '1', '-l', '40', '-bbox-layout', workspace.input, '-']);
    const candidates = selectPaperFigures(paperFigureCandidates(stdout), summary);
    if (!candidates.length) throw Object.assign(new Error('No figure captions were found in the first 40 paper pages. Use a text-readable original PDF containing figures; image-only scans and text-only papers are not supported yet.'), { code: 'SLIDES_FIGURES_REQUIRED' });
    const figures = [];
    for (const [index, candidate] of candidates.entries()) {
      signal.throwIfAborted();
      const figure = await renderFigureCrop(workspace, candidate, index);
      if (figure) figures.push(figure);
    }
    // Keep page and line boundaries for local section selection; do not truncate
    // before selection or collapse the whole paper into one unselectable line.
    const text = [...stdout.matchAll(/<page\b[^>]*>([\s\S]*?)<\/page>/g)].map(page => [...page[1].matchAll(/<line\b[^>]*>([\s\S]*?)<\/line>/g)].map(line => [...line[1].matchAll(/<word\b[^>]*>([\s\S]*?)<\/word>/g)].map(match => decode(match[1].replace(/<[^>]*>/g, ''))).join(' ')).join('\n')).join('\f');
    const firstPage = stdout.match(/<page\b[^>]*>([\s\S]*?)<\/page>/)?.[1] || '';
    const firstPageText = cleanSlideText([...firstPage.matchAll(/<word\b[^>]*>([\s\S]*?)<\/word>/g)].map(match => decode(match[1].replace(/<[^>]*>/g, ''))).join(' '), 12_000);
    // Affiliations must come from front matter, never references or slide text.
    const frontMatterText = firstPageText.split(/\babstract\b|\b1\.?\s+introduction\b/i)[0];
    return { figures, text, frontMatterText };
  } finally { await workspace.close(); }
}
export async function extractSlideFigures(...args) { return (await extractSlideEvidence(...args)).figures; }

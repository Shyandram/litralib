// Offline acceptance on an existing manifest and its original paper. No model call.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { parseArgs, promisify } from 'node:util';
import { loadConfig } from '../src/config.mjs';
import { normalizeGeneratedSlides, consistentClaims, displayCell, diagramAsText } from '../src/generated-slides-state.mjs';
import { extractPaperFigures, grayImage } from '../src/slides-figures.mjs';
import { manimAvailable, renderSlideDiagrams } from '../src/slides-diagrams.mjs';
import { MathRenderer } from '../src/math-renderer.mjs';
import { renderSlidesPdf, layoutEvidence } from '../src/slides-pdf.mjs';
import { renderSlidesTypst } from '../src/slides-typst.mjs';
import { sandboxArgs, sandboxEnvironment } from '../src/pi-sandbox.mjs';

const run = promisify(execFile);
const { values } = parseArgs({ options: { manifest: { type: 'string' }, pdf: { type: 'string' }, out: { type: 'string' } } });
if (!values.manifest || !values.pdf || !values.out) throw new Error('Usage: node tests/slides-typst-rerender.mjs --manifest FILE --pdf FILE --out DIR');
const config = loadConfig();

async function paperText(pdf, tmp) {
  const executable = '/usr/bin/pdftotext';
  const args = await sandboxArgs({ executable, readable: [pdf, '/usr/share/poppler', '/usr/share/fonts', '/etc/fonts'], offline: true });
  const { stdout } = await run('/usr/bin/prlimit', ['--as=805306368', '--cpu=25', '--', config.piSandboxCommand, ...args, executable, '-f', '1', '-l', '40', pdf, '-'], { cwd: tmp, env: sandboxEnvironment(tmp), maxBuffer: 12_000_000, timeout: 30_000 });
  return stdout;
}

async function inputs(manifest, pdf, tmp) {
  const available = await extractPaperFigures(pdf, config);
  const figures = manifest.figures.map(({ page, label }) => {
    const match = available.find(figure => figure.page === page && figure.label === label);
    if (!match) throw new Error('Missing ' + label + ' on page ' + page);
    return match;
  });
  const [cover, ...content] = manifest.plan;
  for (const { table } of content) {
    if (!table) continue;
    table.columns = table.columns.map(displayCell);
    for (const row of table.rows) row.cells = row.cells.map(displayCell);
  }
  const grounded = consistentClaims(content, { figures, sourceText: await paperText(pdf, tmp) });
  let plan = layoutEvidence([cover, ...grounded], figures);
  const drawings = plan.filter(slide => slide.kind === 'diagram');
  let diagrams = [];
  if (drawings.length && await manimAvailable(config)) {
    diagrams = await renderSlideDiagrams(drawings.map(slide => slide.diagram), config);
    drawings.forEach((slide, i) => { slide.diagramIndex = i; });
  } else if (drawings.length) {
    plan = plan.map(slide => slide.kind === 'diagram' ? diagramAsText(slide) : slide);
    console.warn('Manim unavailable: used the service text fallback for ' + drawings.length + ' diagram(s).');
  }
  const equations = structuredClone(manifest.equations);
  const math = new MathRenderer(config);
  const cacheScope = 'acceptance';
  try {
    for (const i of new Set(plan.filter(slide => slide.kind === 'equation').map(slide => slide.equationIndex))) {
      const eq = equations[i];
      eq.jpeg = await math.jpeg(eq.latex, undefined, cacheScope);
      eq.svg = await math.render(eq.latex, { display: true, cacheScope }).catch(() => null);
      for (const symbol of eq.symbols) {
        symbol.jpeg = await math.jpeg(symbol.symbol, undefined, cacheScope);
        symbol.svg = await math.render(symbol.symbol, { display: false, cacheScope }).catch(() => null);
      }
    }
  } finally { math.close(); }
  return { plan, figures, equations, diagrams, paper: { title: cover.title }, createdAt: manifest.createdAt, config };
}

function blankRows(bytes) {
  const { width, height, data } = grayImage(bytes);
  const left = Math.ceil(.04 * width), right = Math.ceil(.96 * width);
  const top = Math.ceil(.22 * height), bottom = Math.ceil(.90 * height);
  let blank = 0;
  for (let y = top; y < bottom; y++) {
    let dark = 0;
    for (let x = left; x < right; x++) if (data[y * width + x] < 235) dark++;
    if (dark < .01 * (right - left)) blank++;
  }
  return blank / (bottom - top);
}

async function inspectPdf(name, bytes, out, tmp) {
  const pdf = path.join(out, name + '.pdf');
  await fs.writeFile(pdf, bytes);
  const prefix = path.join(tmp, name);
  await run('pdftoppm', ['-gray', '-r', '30', pdf, prefix]);
  await run('pdftoppm', ['-png', '-r', '40', pdf, prefix]);
  const pages = (await fs.readdir(tmp)).filter(file => file.startsWith(name + '-') && file.endsWith('.pgm')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const blankRowShares = [];
  for (const file of pages) blankRowShares.push(blankRows(await fs.readFile(path.join(tmp, file))));
  const sorted = [...blankRowShares].sort((a, b) => a - b);
  const medianBlankRowShare = (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
  const pngs = pages.map(file => path.join(tmp, file.replace(/\.pgm$/, '.png')));
  await run('montage', [...pngs, '-tile', '3x', '-geometry', '440x248+4+4', '-background', '#dddddd', path.join(out, name + '-sheet.png')]);
  return { pages: pages.length, blankRowShares, medianBlankRowShare };
}

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'slides-accept-'));
try {
  const pdf = path.join(tmp, 'input.pdf'), saved = path.join(tmp, 'manifest.json');
  await fs.copyFile(values.manifest, saved);
  await fs.copyFile(values.pdf, pdf);
  const manifest = normalizeGeneratedSlides(JSON.parse(await fs.readFile(saved, 'utf8')));
  if (!manifest || manifest.plan.length !== manifest.slideCount) throw new Error('Invalid saved slide manifest.');
  const digest = createHash('sha256').update(await fs.readFile(pdf)).digest('hex');
  if (manifest.sourceSha256 && manifest.sourceSha256 !== digest) throw new Error('Original PDF checksum differs from the saved manifest.');
  const input = await inputs(manifest, pdf, tmp);
  const { plan } = input;
  const rendered = await renderSlidesTypst(input);
  const out = path.resolve(values.out);
  await fs.mkdir(out, { recursive: true });
  const typst = await inspectPdf('typst', rendered.pdf, out, tmp);
  const old = await inspectPdf('old', renderSlidesPdf(input), out, tmp);
  const { report } = rendered;
  const checks = {
    allTypst: typst.pages === plan.length && report.length === plan.length && report.every((m, i) => m.n === i && m.kind === plan[i].kind),
    noOverflow: report.every(m => !m.overflow),
    figureShare: report.every(m => m.kind !== 'figure' || m.limitedByAspect || m.figureShare >= .55),
    blankRows: typst.medianBlankRowShare <= .28,
    textFloor: report.every(m => m.minText >= (['cover', 'results'].includes(m.kind) ? 22 : 24)),
    distinctTitles: plan.every((s, i) => !i || s.title.trim().toLowerCase() !== plan[i - 1].title.trim().toLowerCase()),
    cleanCells: plan.every(({ table }) => !table || [...table.columns, ...table.rows.flatMap(row => row.cells)].every(cell => !/\?\s*$/.test(cell))),
  };
  await fs.writeFile(path.join(out, 'metrics.json'), JSON.stringify({ sourceSha256: digest, report, typst, old, checks }, null, 2));
  for (const [name, passed] of Object.entries(checks)) console.log((passed ? 'PASS ' : 'FAIL ') + name);
  console.log('Median blank-row share: Typst ' + typst.medianBlankRowShare.toFixed(3) + ', old ' + old.medianBlankRowShare.toFixed(3));
  if (Object.values(checks).includes(false)) process.exitCode = 1;
} finally { await fs.rm(tmp, { recursive: true, force: true }); }

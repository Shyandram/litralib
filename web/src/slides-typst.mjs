import fs from 'node:fs/promises';
import path from 'node:path';
import { bestCells, diagramSourceLine } from './generated-slides-state.mjs';
import { jpegDimensions } from './slides-pdf.mjs';
import { withTypstRoot, compileTypst, queryTypst } from './slides-typst-runner.mjs';

const TEMPLATE = new URL('./slides-typst/deck.typ', import.meta.url);
const METRIC_NUMBERS = ['n', 'figureShare', 'minText', 'contentFill'];

// Draws the deck with the static template: deck.typ, deck.json and the image files go into a private root, Typst
// compiles it, and a query reads back the one <slide-metrics> entry each page placed.
export async function renderSlidesTypst({ plan, figures, equations, diagrams, paper, createdAt, config, signal }) {
  const { data, files } = slidesDeckData({ plan, figures, equations, diagrams, paper, createdAt });
  const template = await fs.readFile(TEMPLATE);
  return withTypstRoot(async root => {
    await fs.writeFile(path.join(root, 'deck.typ'), template);
    await fs.writeFile(path.join(root, 'deck.json'), JSON.stringify(data));
    for (const file of files) await fs.writeFile(path.join(root, path.basename(file.name)), file.bytes);
    let pdf;
    try {
      pdf = await compileTypst({ root, config, signal });
    } catch (error) {
      if (error.code !== 'TYPST_FAILED' || signal?.aborted) throw error;
      // A decoder can reject even a sanitised SVG. Retry once with the paired
      // JPEGs, leaving assets that have no alternative in their original format.
      const alternatives = data.slides.flatMap(({ equation }) => equation ? [equation, ...equation.symbols] : []).filter(asset => asset.svg && asset.jpg);
      if (!alternatives.length) throw error;
      for (const asset of alternatives) asset.svg = null;
      await fs.writeFile(path.join(root, 'deck.json'), JSON.stringify(data));
      pdf = await compileTypst({ root, config, signal });
    }
    const metrics = await queryTypst({ root, selector: '<slide-metrics>', config, signal });
    const valid = Array.isArray(metrics) && metrics.length === plan.length
      && new Set(metrics.map(item => item?.n)).size === plan.length
      && metrics.every(item => item && METRIC_NUMBERS.every(key => Number.isFinite(item[key]))
        && Number.isInteger(item.n) && item.kind === plan[item.n]?.kind && typeof item.kind === 'string'
        && typeof item.variant === 'string' && ['overflow', 'limitedByAspect', 'atMax'].every(key => typeof item[key] === 'boolean'));
    if (!valid) throw Object.assign(new Error('Typst returned incomplete slide metrics.'), { code: 'TYPST_FAILED' });
    const report = metrics.map(({ n, kind, variant, figureShare, limitedByAspect, minText, contentFill, atMax, overflow }) => ({ n, kind, variant, figureShare, limitedByAspect: limitedByAspect === true, minText, contentFill, atMax: atMax === true, overflow: overflow !== false }));
    return { pdf, report: report.sort((a, b) => a.n - b.n) };
  });
}

// The data a static Typst template reads with json(): every string is passed through as data (the builder never writes
// Typst syntax), and every image is a separate file named by the data that uses it.
export function slidesDeckData({ plan, figures = [], equations = [], diagrams = [], paper = {}, createdAt }) {
  if (!Array.isArray(plan) || plan.length < 2) throw new Error('A deck needs a cover and at least one content slide.');
  const files = new Map();
  const addFile = (name, bytes) => { if (!files.has(name)) files.set(name, Buffer.isBuffer(bytes) ? bytes : Buffer.from(String(bytes))); return name; };
  const figureData = index => {
    const figure = figures[index];
    if (!figure) throw new Error('A slide references missing paper evidence.');
    const { width, height } = jpegDimensions(figure.jpeg);
    return { file: addFile(`fig-${index}.jpg`, figure.jpeg), w: width, h: height, caption: figure.caption ?? '', page: figure.page ?? null, label: figure.label ?? '' };
  };
  const equationData = (slide) => {
    const equation = equations[slide.equationIndex], at = slide.equationIndex;
    if (!equation || (!equation.svg && !equation.jpeg)) throw new Error('A slide references missing equation evidence.');
    const size = equation.jpeg ? jpegDimensions(equation.jpeg) : null;
    const symbols = (equation.symbols || []).map((symbol, i) => {
      const svg = symbol.svg ? addFile(`sym-${at}-${i}.svg`, symbol.svg) : null, jpg = symbol.jpeg ? addFile(`sym-${at}-${i}.jpg`, symbol.jpeg) : null;
      return { svg, jpg, meaning: symbol.meaning ?? '', text: svg || jpg ? null : String(symbol.symbol ?? '') };
    });
    return {
      svg: equation.svg ? addFile(`eq-${at}.svg`, equation.svg) : null, jpg: equation.jpeg ? addFile(`eq-${at}.jpg`, equation.jpeg) : null,
      w: size?.width ?? null, h: size?.height ?? null, reference: equation.reference ?? '', view: slide.equationView === 'walkthrough' ? 'walkthrough' : 'symbols', symbols,
    };
  };
  const diagramData = index => {
    const jpeg = diagrams[index];
    if (!jpeg) throw new Error('A slide references a missing diagram.');
    const { width, height } = jpegDimensions(jpeg);
    return { file: addFile(`dia-${index}.jpg`, jpeg), w: width, h: height };
  };
  const tableData = table => ({
    columns: table.columns, rows: table.rows.map(row => ({ cells: row.cells, self: row.self === true })),
    best: [...bestCells(table)].map(key => key.split(':').map(Number)),
  });
  const slides = plan.map((slide, at) => {
    const results = slide.kind === 'results', headlineFigure = slide.kind === 'figure' && slide.role === 'headline-figure';
    // A results slide shows its figure only in the combined layout; any other pinned figure has its own slide.
    const showsFigure = slide.kind === 'figure' || (results && slide.evidenceLayout === 'combined' && Boolean(figures[slide.figureIndex]));
    const figure = showsFigure ? figureData(slide.figureIndex) : null;
    return {
      n: at, kind: slide.kind, role: slide.role ?? '', layout: slide.layout ?? 'bullets', section: slide.section ?? 'Overview',
      title: slide.title ?? '', takeaway: slide.takeaway ?? '', bullets: slide.bullets ?? [], speakerFree: true,
      figure,
      note: slide.kind === 'figure' ? slide.bullets?.[0] ?? '' : results ? slide.figureNote ?? '' : '',
      context: headlineFigure ? slide.context ?? '' : results ? slide.table?.context ?? '' : '',
      table: results ? (slide.table?.rows?.length ? tableData(slide.table) : (() => { throw new Error('A results slide is missing its source-grounded table.'); })()) : null,
      equation: slide.kind === 'equation' ? equationData(slide) : null,
      diagram: slide.kind === 'diagram' ? diagramData(slide.diagramIndex) : null,
      items: slide.items ?? [], prior: slide.prior ?? [], thisPaper: slide.thisPaper ?? '',
      identity: slide.identity ?? null,
      source: figure ? `Source: paper page ${figure.page} / ${figure.label} / original page region` : diagramSourceLine(slide),
    };
  });
  const sections = [...new Set(slides.slice(1).map(slide => slide.section))];
  return {
    data: { meta: { title: paper.title ?? plan[0].title ?? '', shortTitle: paper.titleAbbr ?? '', createdAt: String(createdAt || '').slice(0, 10), total: plan.length - 1 }, sections, slides },
    files: [...files].map(([name, bytes]) => ({ name, bytes })),
  };
}

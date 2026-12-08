import zlib from 'node:zlib';
import { bestCells, diagramSourceLine, SLIDES_CONTENT_LIMIT } from './generated-slides-state.mjs';

// A small, data-only PDF writer: no HTML, JavaScript, remote fonts, or executable content.
function latin(text) {
  const greek = { α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ε: 'epsilon', θ: 'theta', λ: 'lambda', μ: 'mu', π: 'pi', σ: 'sigma', τ: 'tau', φ: 'phi', ω: 'omega', Δ: 'Delta', Σ: 'Sigma' };
  return String(text || '').normalize('NFKC').replace(/[αβγδεθλμπστφωΔΣ]/g, c => greek[c]).replace(/\s*↑/g, ' higher').replace(/\s*↓/g, ' lower').replace(/[–—−]/g, '-').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/…/g, '...').replace(/≤/g, '<=').replace(/≥/g, '>=').replace(/×/g, 'x').replace(/→/g, '->').replace(/[^\x20-\x7e\xa0-\xff]/g, '?');
}
function pdfText(text) { return Buffer.from(latin(text), 'latin1').toString('hex'); }
function measure(text, size) {
  return [...latin(text)].reduce((width, c) => width + (/[ilI.,'!:;]/.test(c) ? .27 : /[MW@%]/.test(c) ? .9 : /[A-Z]/.test(c) ? .7 : c === ' ' ? .29 : .56), 0) * size;
}
export function wrapSlideText(text, width, size, maxLines = 8) {
  const words = latin(text).split(/\s+/), lines = []; let line = '';
  for (let word of words) {
    while (measure(word, size) > width) { if (line) { lines.push(line); line = ''; } const part = Math.max(1, Math.floor(width / (size * .9))); lines.push(word.slice(0, part)); word = word.slice(part); }
    if (line && measure(line + ' ' + word, size) > width) { lines.push(line); line = word; } else line += (line ? ' ' : '') + word;
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) { lines.length = maxLines; lines[maxLines - 1] = lines[maxLines - 1].replace(/\s+\S*$/, '') + '...'; }
  return lines;
}
// Core slide content is never ellipsized. Shrink within a readable range or fail
// the new generation, keeping the previous PDF intact.
export function fitSlideText(value, { width, height, size = 24, minSize = 18 }) {
  for (let candidate = size; candidate >= minSize; candidate -= .5) {
    const lines = wrapSlideText(value, width, candidate, Infinity), used = lines.length * candidate * 1.25;
    if (used <= height) return { lines, size: candidate, height: used };
  }
  throw new Error('This slide contains too much text to present legibly. Shorter points are required; existing slides were kept.');
}
export function jpegDimensions(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8) throw new Error('The figure renderer did not return a JPEG.');
  for (let offset = 2; offset + 9 < bytes.length;) {
    if (bytes[offset++] !== 0xff) continue;
    const marker = bytes[offset++];
    if ([0xd8, 0xd9].includes(marker)) continue;
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length) break;
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      const height = bytes.readUInt16BE(offset + 3), width = bytes.readUInt16BE(offset + 5), channels = bytes[offset + 7];
      if (width < 1 || height < 1 || width > 2000 || height > 2000 || channels !== 3) throw new Error('Unsupported figure dimensions.');
      return { width, height };
    }
    offset += length;
  }
  throw new Error('Invalid figure image.');
}
// Front slides and tables shrink rather than fail: the parts of a stack scale down together to their
// floors (body text 11 pt). Only text that cannot fit even then goes lower, to 8 pt, instead of overlapping
// or throwing. Text slides keep the stricter rule above.
function stackLayout(parts, width, height) {
  const lay = (scale, below = 0) => {
    const laid = parts.filter(part => part.value).map(part => {
      const floor = part.floor ?? 11, size = Math.max(8, Math.max(floor, Math.floor(part.size * scale * 2) / 2) - below);
      return { ...part, floor, size, space: (part.space || 0) * Math.max(.5, scale), lines: wrapSlideText(part.value, width, size, Infinity) };
    });
    return { parts: laid, height: laid.reduce((sum, part, i) => sum + (i ? part.space : 0) + part.lines.length * part.size * 1.25, 0) };
  };
  for (let scale = 1; ; scale -= .025) {
    const laid = lay(scale);
    if (laid.height <= height) return laid;
    if (laid.parts.every(part => part.size === part.floor)) for (let below = .5; ; below += .5) { const lower = lay(scale, below); if (lower.height <= height || lower.parts.every(part => part.size === 8)) return lower; }
  }
}
// One font size for every body cell: the largest that fits with no cell wrapping, else the largest that fits.
// Only an implausibly wordy table goes below 11 pt: to 8 pt, then 6 pt as a last resort rather than overlap
// what follows. `legible` says it fits at 11 pt or more. Spare height opens the rows up a little.
function tableLayout(table, width, height) {
  const layout = sizedTable(table, width, height), extra = Math.max(0, Math.min(16, (height - layout.height) / layout.rows.length));
  return { ...layout, legible: layout.height <= height && layout.size >= 11, rowHeights: layout.rowHeights.map(value => value + extra), height: layout.height + extra * layout.rows.length };
}
function sizedTable(table, width, height) {
  const inner = width / table.columns.length - 18, wrap = (value, size) => wrapSlideText(value, inner, size, Infinity);
  const attempt = size => {
    const head = Math.round(size * 1.7) / 2, pad = Math.min(12, size * .75), header = table.columns.map(label => wrap(label, head)), rows = table.rows.map(row => row.cells.map(cell => wrap(cell, size)));
    const headerHeight = Math.max(...header.map(lines => lines.length)) * head * 1.25 + pad + 2, rowHeights = rows.map(cells => Math.max(...cells.map(lines => lines.length)) * size * 1.25 + pad);
    return { size, head, header, rows, headerHeight, rowHeights, height: headerHeight + rowHeights.reduce((sum, value) => sum + value, 0) };
  };
  for (let size = 20; size >= 13; size -= .5) { const layout = attempt(size); if (layout.height <= height && layout.rows.every(cells => cells.every(lines => lines.length === 1))) return layout; }
  for (let size = 20; ; size -= .5) { const layout = attempt(size); if (layout.height <= height || size <= 6) return layout; }
}
// Where a results slide's parts go. The renderer draws exactly this, and layoutEvidence measures with it.
// Combined: table in the left 500 pt, the image comparison beside it in a 356 pt box, the reading underneath at
// full width. It holds only when the table fits there at 11 pt or more; otherwise the table takes the full width.
export function resultsGeometry(slide, withFigure = false) {
  const bottom = slide.takeaway ? 437 : 482, reading = stackLayout([{ value: slide.bullets?.[0], size: 18, floor: 12 }], 876, 50);
  const place = combined => {
    const width = combined ? 500 : 876, context = stackLayout([{ value: slide.table.context, size: 15, floor: 11, gray: .3 }], width, 40), top = 150 + (context.height ? context.height + 8 : 0);
    const boxHeight = combined ? Math.min(300, bottom - 150 - reading.height - 14) : 0;
    const table = tableLayout(slide.table, width, combined ? 150 + boxHeight - top : bottom - top - reading.height - 16), tableBottom = top + table.height;
    const readingTop = combined ? 150 + boxHeight + 14 : tableBottom + 16;
    return { combined, bottom, width, context, top, table, tableBottom, boxHeight, reading, readingTop, readingBottom: readingTop + reading.height };
  };
  const combined = withFigure && place(true);
  return combined && combined.table.legible ? combined : place(false);
}
// The headline table and the paper's image comparison share one slide when both stay legible: the figure keeps
// at least 180 pt of height in its 356x300 box, and the table fits beside it at 11 pt or more.
export const evidenceLayout = (table, { width, height }, slide = { table }) => table.columns.length <= 4 && height * Math.min(356 / width, 300 / height) >= 180 && resultsGeometry({ ...slide, table }, true).combined ? 'combined' : 'split';
export function layoutEvidence(plan, figures) {
  const at = plan.findIndex(slide => slide.kind === 'results' && slide.role === 'headline' && Number.isInteger(slide.figureIndex));
  if (at === -1) return plan;
  const slide = plan[at];
  let size; try { size = jpegDimensions(figures[slide.figureIndex]?.jpeg); } catch { return plan; }
  // A second slide must not take the deck past the content limit; the renderer then drops the figure if the table needs the room.
  if (plan.length > SLIDES_CONTENT_LIMIT || evidenceLayout(slide.table, size, slide) === 'combined') return plan.with(at, { ...slide, evidenceLayout: 'combined' });
  const { figureIndex, figureNote, ...results } = slide;
  return [...plan.slice(0, at), results, { kind: 'figure', role: 'headline-figure', section: 'Evidence', title: slide.title === 'What the comparison shows' ? 'What the comparison shows (continued)' : 'What the comparison shows', figureIndex, bullets: [figureNote].filter(Boolean), context: slide.table.context }, ...plan.slice(at + 1)];
}
export function renderSlidesPdf({ plan, figures, equations = [], diagrams = [], paper, createdAt }) {
  if (!Array.isArray(plan) || plan.length < 3 || plan.length > 16) throw new Error('A deck must contain a cover and at most 15 content slides.');
  const objects = [], add = value => (objects.push(Buffer.isBuffer(value) ? value : Buffer.from(value, 'latin1')), objects.length);
  const stream = (dictionary, bytes) => Buffer.concat([Buffer.from(`<< ${dictionary} /Length ${bytes.length} >>\nstream\n`), bytes, Buffer.from('\nendstream')]);
  const catalog = add(''), pages = add('');
  const regular = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'), bold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const addImage = jpeg => { const size = jpegDimensions(jpeg); return { ...size, id: add(stream(`/Type /XObject /Subtype /Image /Width ${size.width} /Height ${size.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, jpeg)) }; };
  const imageIds = figures.map(figure => addImage(figure.jpeg)), equationIds = equations.map(equation => equation.jpeg ? addImage(equation.jpeg) : null);
  const diagramIds = diagrams.map(jpeg => addImage(jpeg));
  const symbolIds = equations.map(equation => equation.symbols.map(symbol => symbol.jpeg ? addImage(symbol.jpeg) : null));
  const children = [];
  for (const [index, slide] of plan.entries()) {
    const commands = ['1 1 1 rg 0 0 960 540 re f'];
    const text = (value, x, top, size = 20, heavy = false, gray = .1) => commands.push(`${gray} g BT /${heavy ? 'FB' : 'FR'} ${size} Tf 1 0 0 1 ${x} ${540 - top} Tm <${pdfText(value)}> Tj ET`);
    const lines = (value, x, top, width, size, max = 8, heavy = false) => { const wrapped = wrapSlideText(value, width, size, max); wrapped.forEach((line, i) => text(line, x, top + i * size * 1.35, size, heavy)); return wrapped.length * size * 1.35; };
    const fit = (value, x, top, width, height, size = 24, minSize = 18, heavy = false) => {
      const fitted = fitSlideText(value, { width, height, size, minSize });
      fitted.lines.forEach((line, i) => text(line, x, top + i * fitted.size * 1.25, fitted.size, heavy));
      return fitted.height;
    };
    const rectangle = (x, top, width, height, gray = .96) => commands.push(`${gray} g ${x} ${540 - top - height} ${width} ${height} re f`);
    const bottom = slide.takeaway ? 437 : 482;
    // Draws a stackLayout from its top edge; returns each part's extent.
    const stack = (laid, x, top) => {
      let y = top;
      return laid.parts.map((part, i) => {
        const start = y += i ? part.space || 0 : 0;
        part.lines.forEach((line, j) => text(line, x, y + part.size * .8 + j * part.size * 1.25, part.size, part.heavy, part.gray ?? .1));
        y += part.lines.length * part.size * 1.25;
        return { ...part, top: start, bottom: y };
      });
    };
    const source = figure => lines(`Source: paper page ${figure.page} / ${figure.label} / original page region. ${figure.caption}`, 42, 493, 876, 9, 1);
    // A figure centred in a light box; a short note goes under it only when that leaves the figure legible.
    const figureBox = (index, x, top, width, height, note = '') => {
      const image = imageIds[index], fitScale = room => Math.min((width - 12) / image.width, room / image.height), full = fitScale(height - 12);
      let caption = note ? stackLayout([{ value: note, size: 11, floor: 10, gray: .3 }], width - 16, 40) : null;
      if (caption && (caption.height > 40 || caption.parts.some(part => part.size < part.floor))) caption = null;
      let scale = caption ? fitScale(height - 18 - caption.height) : full;
      if (caption && image.height * scale < Math.min(180, image.height * full)) { caption = null; scale = full; }
      const w = image.width * scale, h = image.height * scale, imageTop = top + (height - h - (caption ? caption.height + 6 : 0)) / 2;
      rectangle(x, top, width, height, .975);
      commands.push(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${(x + (width - w) / 2).toFixed(2)} ${(540 - imageTop - h).toFixed(2)} cm /I${index} Do Q`);
      if (caption) stack(caption, x + 8, imageTop + h + 6);
    };
    const table = (value, layout, x, top, width) => {
      const best = bestCells(value), column = width / value.columns.length;
      const cell = (wrapped, size, left, rowTop, rowHeight, heavy) => wrapped.forEach((line, i) => text(line, left + 9, rowTop + (rowHeight - wrapped.length * size * 1.25) / 2 + size * .95 + i * size * 1.25, size, heavy));
      rectangle(x, top, width, layout.headerHeight, .87);
      layout.header.forEach((wrapped, c) => cell(wrapped, layout.head, x + c * column, top, layout.headerHeight, true));
      let y = top + layout.headerHeight;
      for (const [r, cells] of layout.rows.entries()) {
        const height = layout.rowHeights[r];
        rectangle(x, y, width, height, r % 2 ? .95 : .985);
        // The method column stays bold; so does the best value of each metric.
        cells.forEach((wrapped, c) => cell(wrapped, layout.size, x + c * column, y, height, c === 0 || best.has(`${r}:${c}`)));
        y += height;
      }
      return y;
    };
    text(slide.kind === 'cover' ? 'LitraLib / RESEARCH PRESENTATION' : `${String(slide.section || 'Overview').toUpperCase()} / PAPER INSIGHTS`, 42, 30, 10, true, .4);
    commands.push('.85 G 42 492 m 918 492 l S');
    if (slide.kind === 'cover') {
      if (slide.identity) {
        const identity = slide.identity;
        text('THE PAPER', 60, 82, 11, true, .4);
        lines(slide.title, 60, 122, 830, 30, 4, true);
        text('AUTHORS', 60, 277, 9, true, .4);
        lines(identity.authors || 'Authors not recorded', 60, 298, 830, 13, 3);
        text('INSTITUTIONS', 60, 362, 9, true, .4);
        const institutions = identity.institutions.map(item => item.name).join(' ; ');
        lines(institutions || 'Affiliations not verified in the supplied source', 60, 382, 830, institutions.length > 240 ? 10 : 12, 3);
        text('VENUE / JOURNAL', 60, 438, 9, true, .4);
        lines([identity.publication.name || 'Publication venue not verified', identity.publication.year].filter(Boolean).join(' | '), 60, 459, 830, 13, 2, true);
        if (identity.url) lines(identity.url, 60, 495, 830, 9, 1);
      } else {
        const used = lines(slide.title, 60, 125, 820, 34, 4, true);
        let top = Math.min(320, 145 + used);
        for (const item of slide.bullets) top += lines(item, 60, top, 820, 16, 3) + 18;
      }
    } else {
      fit(slide.title, 42, 84, 876, 72, 30, 20, true);
      if (slide.kind === 'equation') {
        const equation = equations[slide.equationIndex], image = equationIds[slide.equationIndex];
        if (!equation || !image) throw new Error('A slide references missing equation evidence.');
        const scale = Math.min(830 / image.width, 110 / image.height), w = image.width * scale, h = image.height * scale;
        commands.push(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${(480 - w / 2).toFixed(2)} ${(540 - 135 - (110 - h) / 2 - h).toFixed(2)} cm /E${slide.equationIndex} Do Q`);
        text(equation.reference, 42, 267, 10, false, .4);
        if (slide.equationView === 'walkthrough') {
          text('WALK THROUGH THE EQUATION', 42, 296, 10, true, .4);
          const size = slide.bullets.length >= 3 ? 14 : 16; let top = 316;
          for (const [i, item] of slide.bullets.slice(0, 3).entries()) {
            text(String(i + 1).padStart(2, '0'), 45, top, 11, true, .4);
            top += fit(item, 86, top, 815, Math.min(40, (429 - top) / (slide.bullets.length - i)), size + 2, 14) + 8;
          }
        } else {
          text('SYMBOLS / TERMS AND THEIR ROLES', 42, 296, 10, true, .4);
          const symbolText = value => String(value).replace(/\\(?:[()[\]])/g, '').replace(/\\([a-zA-Z]+)/g, '$1').replace(/[{}]/g, '');
          for (const [i, symbol] of equation.symbols.entries()) {
            const x = 42 + (i % 2) * 447, top = 320 + Math.floor(i / 2) * 30;
            const image = symbolIds[slide.equationIndex]?.[i];
            if (image) {
              const scale = Math.min(70 / image.width, 21 / image.height), w = image.width * scale, h = image.height * scale;
              commands.push(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x} ${(540 - top + 15 - h).toFixed(2)} cm /S${slide.equationIndex}_${i} Do Q`);
              fit(symbol.meaning, x + 85, top, 335, 29, 14, 11);
            } else fit(`${symbolText(symbol.symbol)}: ${symbol.meaning}`, x, top, 420, 29, 14, 11);
          }
        }
      } else if (slide.kind === 'figure' && slide.role === 'headline-figure') {
        // The second half of a split head-to-head: the image comparison as large as the content area allows. The note
        // goes beside it (at least 260 pt wide) when that leaves the image larger, as for a figure that is not wide;
        // otherwise the image takes the full width and the note sits underneath.
        const figure = figures[slide.figureIndex], image = imageIds[slide.figureIndex], note = slide.bullets[0];
        if (!figure || !image) throw new Error('A slide references missing paper evidence.');
        const context = stackLayout([{ value: slide.context, size: 11, floor: 10, gray: .4 }], 876, 28), top = 150 + (context.height ? context.height + 6 : 0);
        const scaleIn = (width, height) => Math.min((width - 12) / image.width, (height - 12) / image.height);
        const look = stackLayout([{ value: note, size: 18, floor: 12 }], 876, 50), lookTop = bottom - look.height, belowBottom = look.height ? lookTop - 16 : bottom;
        const besideScale = scaleIn(876 - 260 - 24, bottom - top);
        stack(context, 42, 150);
        if (look.height && besideScale > scaleIn(876, belowBottom - top)) {
          const boxWidth = image.width * besideScale + 12, noteLeft = 42 + boxWidth + 24, noteWidth = 876 - boxWidth - 24;
          figureBox(slide.figureIndex, 42, top, boxWidth, bottom - top);
          text('WHAT TO LOOK AT', noteLeft, top + 9, 9, true, .4);
          stack(stackLayout([{ value: note, size: 18, floor: 12 }], noteWidth, bottom - top - 18), noteLeft, top + 18);
        } else {
          figureBox(slide.figureIndex, 42, top, 876, belowBottom - top);
          if (look.height) { text('WHAT TO LOOK AT', 42, lookTop - 6, 9, true, .4); stack(look, 42, lookTop); }
        }
        source(figure);
      } else if (slide.kind === 'figure') {
        const figure = figures[slide.figureIndex], image = imageIds[slide.figureIndex];
        if (!figure || !image) throw new Error('A slide references missing paper evidence.');
        const wide = image.width / image.height >= 2.6, areaWidth = wide ? 876 : 600, areaHeight = wide ? 210 : 265;
        const scale = Math.min(areaWidth / image.width, areaHeight / image.height), w = image.width * scale, h = image.height * scale;
        rectangle(42, 150, areaWidth, areaHeight + 10, .975);
        commands.push(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${(42 + (areaWidth - w) / 2).toFixed(2)} ${(540 - 155 - (areaHeight - h) / 2 - h).toFixed(2)} cm /I${slide.figureIndex} Do Q`);
        if (wide) {
          text('WHY IT MATTERS', 42, 385, 9, true, .4);
          fit(slide.bullets[0], 42, 408, 876, 44, 20, 16);
        } else {
          text('WHY IT MATTERS', 669, 158, 10, true, .4);
          fit(slide.bullets[0], 669, 187, 245, 237, 21, 16);
        }
        // A compact source caption is intentionally abbreviated; full caption is
        // retained in authenticated provenance, not competing with the explanation.
        source(figure);
      } else if (slide.kind === 'diagram') {
        const image = diagramIds[slide.diagramIndex];
        if (!image) throw new Error('A slide references a missing diagram.');
        // Manim draws the diagram with its own labels; the slide adds one sentence on how to read it.
        // The explanation keeps its full text; the drawing shrinks to leave it room.
        const bottom = slide.takeaway ? 438 : 482, explanation = fitSlideText(slide.bullets[0], { width: 876, height: 70, size: 20, minSize: 15 });
        const scale = Math.min(876 / image.width, 248 / image.height, (bottom - 140 - 24 - explanation.height) / image.height), w = image.width * scale, h = image.height * scale;
        commands.push(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${(42 + (876 - w) / 2).toFixed(2)} ${(540 - 140 - h).toFixed(2)} cm /D${slide.diagramIndex} Do Q`);
        explanation.lines.forEach((line, i) => text(line, 42, 140 + h + 24 + explanation.size + i * explanation.size * 1.25, explanation.size));
      } else if (slide.kind === 'results') {
        if (!slide.table?.rows?.length) throw new Error('A results slide is missing its source-grounded table.');
        // A pinned figure without the combined layout is shown on its own slide, so this one draws the table only;
        // a combined table that no longer fits legibly takes the full width and the figure is left out, never overlapped.
        const geometry = resultsGeometry(slide, slide.evidenceLayout === 'combined' && Boolean(figures[slide.figureIndex] && imageIds[slide.figureIndex]));
        stack(geometry.context, 42, 150);
        if (geometry.combined) {
          figureBox(slide.figureIndex, 562, 150, 356, geometry.boxHeight, slide.figureNote);
          source(figures[slide.figureIndex]);
        }
        table(slide.table, geometry.table, 42, geometry.top, geometry.width);
        stack(geometry.reading, 42, geometry.readingTop);
      } else if (slide.kind === 'contributions') {
        // 2-3 cards in a row, 4 as a 2x2 grid: the name in bold, then its role. An unnamed point shows its role in bold.
        const count = slide.items.length, columns = count === 4 ? 2 : count, rows = Math.ceil(count / columns);
        const width = (876 - 18 * (columns - 1)) / columns, height = (bottom - 155 - 14 * (rows - 1)) / rows;
        for (const [i, item] of slide.items.entries()) {
          const x = 42 + (i % columns) * (width + 18), top = 155 + Math.floor(i / columns) * (height + 14);
          rectangle(x, top, width, height); rectangle(x, top, 4, height, .3);
          text(String(i + 1).padStart(2, '0'), x + 20, top + 25, 11, true, .4);
          const parts = item.name ? [{ value: item.name, size: 24, floor: 13, heavy: true }, { value: item.role, size: 18, floor: 11, space: 10, gray: .25 }] : [{ value: item.role, size: 20, floor: 12, heavy: true }];
          stack(stackLayout(parts, width - 38, height - 48), x + 20, top + 36);
        }
      } else if (slide.kind === 'novelty') {
        // Left: what each named earlier method does and where it falls short. Right, on a dark panel: this paper.
        const parts = slide.prior.flatMap((item, block) => [{ value: item.name, size: 22, floor: 12, heavy: true, space: 20, block }, { value: item.does, size: 18, floor: 11, space: 4, block }, { value: item.gap && `Falls short: ${item.gap}`, size: 18, floor: 11, space: 4, gray: .35, block }]);
        const drawn = stack(stackLayout(parts, 520, bottom - 158), 62, 158);
        for (const block of new Set(drawn.map(part => part.block))) {
          const extent = drawn.filter(part => part.block === block);
          rectangle(42, extent[0].top, 4, extent.at(-1).bottom - extent[0].top, .3);
        }
        rectangle(598, 150, 320, bottom - 150, .2);
        text('THIS PAPER', 622, 182, 11, true, .75);
        stack(stackLayout([{ value: slide.thisPaper, size: 22, floor: 13, heavy: true, gray: 1 }], 272, bottom - 150 - 64), 622, 198);
      } else {
        const count = slide.bullets.length;
        if (slide.layout === 'steps' && count >= 2) {
          const width = (876 - 18 * (count - 1)) / count;
          for (const [i, item] of slide.bullets.entries()) {
            const x = 42 + i * (width + 18), size = count >= 4 ? 21 : 24;
            rectangle(x, 155, width, 270); text(String(i + 1).padStart(2, '0'), x + 18, 190, 20, true, .4);
            fit(item, x + 18, 229, width - 36, 195, size, 17);
            if (i < count - 1) text('>', x + width + 4, 285, 13, true, .4);
          }
        } else if (slide.layout === 'comparison' && count >= 2) {
          const rows = Math.ceil(count / 2), height = (270 - 14 * (rows - 1)) / rows;
          for (const [i, item] of slide.bullets.entries()) {
            const x = 42 + (i % 2) * 447, top = 155 + Math.floor(i / 2) * (height + 14), size = rows === 2 ? 22 : 27;
            rectangle(x, top, 429, height, i % 2 ? .93 : .97);
            fit(item, x + 23, top + 36, 383, height - 37, size, 17);
          }
        } else {
          const size = count === 4 ? 24 : count === 3 ? 26 : 30, height = (270 - 15 * (count - 1)) / count;
          for (const [i, item] of slide.bullets.entries()) {
            const top = 155 + i * (height + 15);
            rectangle(42, top + 2, 3, Math.min(height - 2, 45), .25);
            text(String(i + 1).padStart(2, '0'), 59, top + 22, 11, true, .4);
            fit(item, 100, top + 24, 800, height, size, 18);
          }
        }
      }
      const takeaway = slide.takeaway || (slide.kind === 'equation' && slide.equationView !== 'walkthrough' ? slide.bullets[0] : '');
      if (takeaway) { rectangle(42, 447, 876, 35, .9); fit(takeaway, 55, 463, 850, 35, 15, 12, true); }
    }
    const footer = index ? `${index} / ${plan.length - 1}` : 'Cover';
    text(`${footer}  |  ${diagramSourceLine(slide) || 'Generated research presentation / verify against the paper'}`, 42, 521, 9, false, .4);
    text(String(createdAt || '').slice(0, 10), 852, 521, 9, false, .4);
    if (index) commands.push(`.2 g 42 6 ${(876 * index / (plan.length - 1)).toFixed(2)} 2 re f`);
    const content = add(stream('/Filter /FlateDecode', zlib.deflateSync(Buffer.from(commands.join('\n'), 'latin1'))));
    const xobjects = [...imageIds.map((image, i) => `/I${i} ${image.id} 0 R`), ...equationIds.flatMap((image, i) => image ? [`/E${i} ${image.id} 0 R`] : []), ...diagramIds.map((image, i) => `/D${i} ${image.id} 0 R`), ...symbolIds.flatMap((symbols, e) => symbols.flatMap((image, i) => image ? [`/S${e}_${i} ${image.id} 0 R`] : []))].join(' ');
    children.push(add(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 960 540] /Resources << /Font << /FR ${regular} 0 R /FB ${bold} 0 R >> /XObject << ${xobjects} >> >> /Contents ${content} 0 R >>`));
  }
  objects[catalog - 1] = Buffer.from(`<< /Type /Catalog /Pages ${pages} 0 R >>`);
  objects[pages - 1] = Buffer.from(`<< /Type /Pages /Count ${children.length} /Kids [${children.map(id => `${id} 0 R`).join(' ')}] >>`);
  const info = add(`<< /Title <${pdfText(paper.title)}> /Producer (LitraLib Slides generator) /Subject (Based on saved insights and original paper figures) >>`);
  const chunks = [Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1')], offsets = [0]; let length = chunks[0].length;
  for (const [i, object] of objects.entries()) { offsets.push(length); const chunk = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), object, Buffer.from('\nendobj\n')]); chunks.push(chunk); length += chunk.length; }
  chunks.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${length}\n%%EOF\n`));
  return Buffer.concat(chunks);
}

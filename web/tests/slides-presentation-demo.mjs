// Render an explicitly fictional layout preview without calling Pi or touching production data.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readerSlidesPlan, readerTestPdf } from './fixtures/reader-pdf.mjs';
import { extractSlideEvidence } from '../src/slides-figures.mjs';
import { parseSlidesPlan } from '../src/generated-slides-state.mjs';
import { renderSlidesPdf } from '../src/slides-pdf.mjs';
import { MathRenderer } from '../src/math-renderer.mjs';
import { exampleEquation } from './fixtures/math-cases.mjs';
const execute = promisify(execFile);
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-slide-demo-'));
try {
  const sandbox = path.join(temporary, 'sandbox');
  await execute('cc', ['-O2', '-Wall', '-Wextra', '-Werror', new URL('../src/pi-sandbox.c', import.meta.url).pathname, '-o', sandbox]);
  const paper = { title: 'DEMONSTRATION: an image-restoration research talk', authors: 'Ada Example; Lin Example (fictional authors)', institution: 'Example University (fictional institution)', booktitle: 'Example Vision Conference (fictional venue)', year: '2026' };
  const evidence = await extractSlideEvidence(readerTestPdf({ figures: true }), { tldr: 'Image restoration and feature processing', method: [], results: [] }, { piSandboxCommand: sandbox }, new AbortController().signal);
  const equation = exampleEquation(), raw = JSON.parse(readerSlidesPlan());
  raw.slides.splice(3, 0, { kind: 'equation', title: 'An illustrative training objective', equationIndex: 0, equationView: 'symbols', bullets: [equation.explanation] }, { kind: 'equation', title: 'Walk through the computation', equationIndex: 0, equationView: 'walkthrough', bullets: equation.steps });
  const equations = [equation], plan = parseSlidesPlan(JSON.stringify(raw), paper, evidence.figures, { ...evidence, equations });
  const math = new MathRenderer({ piSandboxCommand: sandbox });
  try {
    const symbols = []; for (const symbol of equation.symbols) symbols.push({ ...symbol, jpeg: await math.jpeg(symbol.symbol) });
    equations[0] = { ...equation, jpeg: await math.jpeg(equation.latex), symbols };
  } finally { math.close(); }
  plan[1].title = 'A readable talk starts with one message';
  plan[1].bullets = ['This is a layout demonstration using fictional metadata and synthetic source figures, not a real paper summary.'];
  plan[1].takeaway = 'Production decks use Pi and verified paper evidence; this preview makes no model call.';
  const output = new URL('../docs/examples/slides-presentation-demo.pdf', import.meta.url).pathname;
  await fs.mkdir(path.dirname(output), { recursive: true });
  await fs.writeFile(output, renderSlidesPdf({ plan, figures: evidence.figures, equations, paper, createdAt: new Date().toISOString() }));
  console.log(JSON.stringify({ output, pages: plan.length, fictionalPreview: true, modelCalls: 0, quotaUsed: 0 }));
} finally { await fs.rm(temporary, { recursive: true, force: true }); }

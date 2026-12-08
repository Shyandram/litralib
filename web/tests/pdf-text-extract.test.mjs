import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.mjs';
import { assertPiSandbox } from '../src/pi-sandbox.mjs';
import { extractPdfText } from '../src/pi-sources.mjs';
import { readerTestPdf } from './fixtures/reader-pdf.mjs';

// One page, two text columns of three lines each, the way conference papers are set.
function twoColumnPdf() {
  const lines = (x, words) => words.map((text, i) => `BT /F1 11 Tf ${x} ${700 - i * 14} Td (${text}) Tj ET`).join('\n');
  const content = `${lines(50, ['left column starts a sentence', 'that wraps onto the next', 'line of the same column'])}\n${lines(320, ['right column has other', 'words about unrelated', 'matters entirely'])}`;
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let pdf = '%PDF-1.4\n'; const offsets = [];
  for (const [index, object] of objects.entries()) { offsets.push(Buffer.byteLength(pdf)); pdf += `${index + 1} 0 obj\n${object}\nendobj\n`; }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.map((n) => String(n).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pdf-text-extract-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const config = loadConfig({ dataDir: dir, pdfDir: path.join(dir, 'pdfs') });
  const filename = path.join(dir, 'paper.pdf');
  await fs.writeFile(filename, readerTestPdf());
  const sandboxed = await assertPiSandbox(config).then(() => true, () => false);
  return { config, filename, sandboxed };
}

test('splits pages', async (t) => {
  const { config, filename, sandboxed } = await fixture(t);
  if (!sandboxed) return t.skip('pi-sandbox unavailable');
  const { pages, truncated } = await extractPdfText(filename, { config });
  assert.ok(pages.length >= 2, `pages: ${pages.length}`);
  assert.match(pages[0], /LitraLib Reader Example Page 1/);
  assert.match(pages[1], /LitraLib Reader Example Page 2/);
  assert.equal(truncated, false);
});

test('reports sandbox', async (t) => {
  const { config, filename } = await fixture(t);
  await assert.rejects(extractPdfText(filename, { config: { ...config, piSandboxCommand: '/nonexistent/pi-sandbox' } }), { reason: 'sandbox' });
});

test('reports timeout', async (t) => {
  const { config, filename, sandboxed } = await fixture(t);
  if (!sandboxed) return t.skip('pi-sandbox unavailable');
  await assert.rejects(extractPdfText(filename, { config, timeoutMs: 1 }), { reason: 'timeout' });
});

test('reports a file that is not a PDF as failed', async (t) => {
  const { config, filename, sandboxed } = await fixture(t);
  if (!sandboxed) return t.skip('pi-sandbox unavailable');
  await fs.writeFile(filename, 'not a pdf at all');
  await assert.rejects(extractPdfText(filename, { config }), { reason: 'failed' });
});

test('two-column pages keep each column in reading order', async (t) => {
  const { config, filename, sandboxed } = await fixture(t);
  if (!sandboxed) return t.skip('pi-sandbox unavailable');
  await fs.writeFile(filename, twoColumnPdf());
  const { pages } = await extractPdfText(filename, { config });
  assert.match(pages[0], /left column starts a sentence\s+that wraps onto the next\s+line of the same column/);
});

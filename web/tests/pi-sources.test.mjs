import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { piArxivId, piSourceEligibility } from "../public/pi-source.js";
import { formatCitation } from "../public/citations.js";
import { arxivHtmlText, paperSource } from "../src/pi-sources.mjs";
import { OnlinePdfReader } from "../src/online-pdf.mjs";
import { fixtureAnalysisDownload } from './fixtures/analysis-pdf.mjs';

const html = '<html><nav>Ignored</nav><article class="ltx_document"><h1>Paper</h1><section class="ltx_section"><p class="ltx_para">Evidence &amp; results.</p><math alttext="x &lt; y"><mi>duplicate</mi></math><figcaption>Figure 1: Measured result.</figcaption><script>Untrusted script</script></section></article></html>';

test("Pi accepts validated arXiv IDs/URLs/DOIs and paper PDFs, never slides or metadata alone", () => {
  assert.equal(piArxivId({ url: "https://arxiv.org/html/2601.12345v2" }), "2601.12345v2");
  assert.equal(piArxivId({ doi: "10.48550/arXiv.2601.12345" }), "2601.12345");
  assert.equal(piSourceEligibility({ pdf: { storedName: "paper.pdf" } }), true);
  assert.equal(piSourceEligibility({ slides: { storedName: "slides.pdf" }, abstract: "Metadata" }), false);
  assert.equal(piSourceEligibility({ url: "https://example.com/html/2601.12345" }), false);
  assert.equal(piSourceEligibility({ arxiv: "../private" }), false);
});

test("arXiv extraction preserves paper text, equations and captions, excluding scripts and navigation", () => {
  const text = arxivHtmlText(html);
  assert.match(text, /Evidence & results/); assert.match(text, /x < y/); assert.match(text, /Figure 1/);
  assert.doesNotMatch(text, /Ignored|Untrusted script|duplicate/);
  assert.throws(() => arxivHtmlText('<main>Rate limited</main>'), /readable article HTML/);
});

test("Pi falls back to arXiv HTML, rejects unavailable or off-host content without abstract fallback", async () => {
  const calls = [];
  const fetchPdf = async () => { throw new Error("PDF is unavailable."); };
  const result = await paperSource({ arxiv: "2601.12345", abstract: "Must not be used as fallback" }, { pdfDir: "/tmp" }, new AbortController().signal, { fetchPdf, fetchImpl: async (url) => { calls.push(url); return new Response(html, { headers: { "Content-Type": "text/html" } }); } });
  assert.equal(result.source.kind, "arxiv-html");
  assert.deepEqual(calls, ["https://arxiv.org/html/2601.12345"]);
  assert.doesNotMatch(result.text, /Must not be used as fallback/);
  await assert.rejects(paperSource({ arxiv: "2601.12345" }, { pdfDir: "/tmp" }, new AbortController().signal, { fetchPdf, fetchImpl: async () => new Response("Unavailable", { status: 404 }) }), /HTML is unavailable/);
  await assert.rejects(paperSource({ arxiv: "2601.12345" }, { pdfDir: "/tmp" }, new AbortController().signal, { fetchPdf, fetchImpl: async () => new Response(null, { status: 302, headers: { Location: "http://127.0.0.1/private" } }) }), /Unexpected arXiv/);
});

test("Pi includes readable uploaded slides with the paper and warns about unreadable slides", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "paperlib-pi-sources-"));
  try {
    await fs.writeFile(path.join(dir, "paper.pdf"), "%PDF-test");
    await fs.writeFile(path.join(dir, "slides.pdf"), "%PDF-test");
    const paper = { pdf: { storedName: "paper.pdf" }, slides: { storedName: "slides.pdf" } };
    const result = await paperSource(paper, { pdfDir: dir }, new AbortController().signal, { extract: async (file) => file.endsWith("slides.pdf") ? "Slide evidence" : "Paper evidence", fetchImpl: async () => { throw new Error("Should not fetch"); } });
    assert.equal(result.source.kind, "pdf"); assert.equal(result.source.slidesIncluded, true);
    assert.match(result.text, /Paper evidence/); assert.match(result.text, /SUPPLEMENTARY PRESENTATION SLIDES/); assert.match(result.text, /Slide evidence/);
    const unreadable = await paperSource(paper, { pdfDir: dir }, new AbortController().signal, { extract: async (file) => file.endsWith("slides.pdf") ? "" : "Paper evidence" });
    assert.equal(unreadable.source.slidesIncluded, false); assert.match(unreadable.source.warning, /could not be read/);
    await assert.rejects(paperSource({ slides: paper.slides }, { pdfDir: dir }, new AbortController().signal), /Slides alone/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("IEEE citation uses initials, journal/conference details, DOI and et al for more than six authors", () => {
  const paper = { title: "Test paper", authors: "Ada Lovelace; Alan Turing", journal: "Journal", volume: "2", number: "3", pages: "10--20", year: "2026", doi: "10.1234/test" };
  assert.equal(formatCitation(paper, "ieee"), '[1] A. Lovelace and A. Turing, “Test paper,” Journal, vol. 2, no. 3, pp. 10-20, 2026, doi: 10.1234/test.');
  assert.match(formatCitation({ ...paper, journal: "", booktitle: "Conference" }, "ieee"), /in Conference/);
  assert.match(formatCitation({ ...paper, authors: "A Smith; B Jones; C Miller; D Wilson; E Chen; F Wang; G Kim" }, "ieee"), /A\. Smith et al\./);
});

test('Pi analysis leases clean files after success, extraction failure and cancellation without using the RAM reader', async () => {
  const reader = new OnlinePdfReader({ fetchPdf: async () => { throw Error('RAM reader must not be used'); }, downloadAnalysis: fixtureAnalysisDownload(async () => Buffer.from('%PDF-fixture')) });
  const paper = { url: 'https://openreview.net/forum?id=fixture' };
  let filename;
  try {
    const result = await paperSource(paper, { pdfDir: '/tmp' }, new AbortController().signal, { onlinePdfReader: reader, accountId: 'fixture', extract: async file => { filename = file; return '2 Method\nExact readable evidence.'; } });
    assert.equal(result.source.preprocessing.version, 1); assert.equal(reader.totalBytes, 0); assert.equal(reader.analysisBusy, false);
    await assert.rejects(fs.stat(filename));
    await assert.rejects(paperSource(paper, { pdfDir: '/tmp' }, new AbortController().signal, { onlinePdfReader: reader, accountId: 'fixture', extract: async file => { filename = file; throw Error('Fixture extraction error'); } }), /Fixture extraction error/);
    await assert.rejects(fs.stat(filename)); assert.equal(reader.analysisBusy, false);
    const controller = new AbortController();
    await assert.rejects(paperSource(paper, { pdfDir: '/tmp' }, controller.signal, { onlinePdfReader: reader, accountId: 'fixture', extract: async file => { filename = file; controller.abort(); throw controller.signal.reason; } }), error => error.name === 'AbortError');
    await assert.rejects(fs.stat(filename)); assert.equal(reader.analysisBusy, false);
  } finally { reader.close(); }
});

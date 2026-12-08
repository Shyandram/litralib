import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import os from "node:os";
import { sandboxArgs, sandboxEnvironment, assertPiSandbox } from "./pi-sandbox.mjs";
import { piArxivId, piSourceEligibility } from "../public/pi-source.js";
import { neuripsPaperLinks } from "../public/neurips-links.js";
import { onlinePdfSources, onlinePdfByteLimit } from "../public/online-sources.js";
import { downloadAnalysisPdf } from "./analysis-pdf.mjs";
import { preprocessPaperText } from "./paper-preprocess.mjs";

function decodeEntities(text) {
  const names = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "-", mdash: "-", minus: "-", times: "×", le: "≤", ge: "≥" };
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    if (entity[0] !== "#") return names[entity.toLowerCase()] ?? match;
    const code = entity[1].toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "";
  });
}

export function arxivHtmlText(html) {
  // Only accept the converted article, never an abstract, challenge or error page.
  const article = html.match(/<article\b[^>]*class=["'][^"']*\bltx_document\b[^"']*["'][^>]*>([\s\S]*?)<\/article\s*>/i)
    ?? html.match(/<main\b[^>]*>([\s\S]*?)<\/main\s*>/i);
  if (!article || !/\bltx_(?:section|para|paragraph|abstract)\b/.test(article[1])) throw new Error("The arXiv page does not contain readable article HTML. Attach a paper PDF instead.");
  const text = article[1]
    .replace(/<(script|style|nav|noscript|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<!--[^]*?-->/g, " ")
    .replace(/<math\b[^>]*alttext=["']([^"']*)["'][^>]*>[\s\S]*?<\/math\s*>/gi, (_match, formula) => ` \\[${formula}\\] `)
    .replace(/<\/(?:p|div|section|h[1-6]|figcaption|tr|li|table)\s*>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return decodeEntities(text).replace(/[\t ]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

async function storedPdfText(reference, config, signal, extract) {
  const name = reference?.storedName;
  if (typeof name !== "string" || !name || path.basename(name) !== name) return "";
  const filename = path.join(config.pdfDir, name);
  const stat = await fs.lstat(filename).catch(() => null);
  if (!stat?.isFile() || stat.isSymbolicLink() || stat.size >= 10 * 1024 * 1024) return "";
  return extract(filename, signal);
}

// Runs pdftotext in the Pi sandbox with fixed resource limits; resolves { error, stdout } and never rejects
// once the sandbox check has passed.
async function sandboxedPdftotext(filename, { signal, config, timeoutMs = 30_000, layout = true }) {
  await assertPiSandbox(config);
  const workdir = await fs.mkdtemp(path.join(os.tmpdir(), "paperlib-pdf-isolated-"));
  try {
    await fs.chmod(workdir, 0o700);
    const readable = [filename];
    for (const item of ["/usr/share/poppler", "/usr/share/fonts", "/etc/fonts"]) if (await fs.stat(item).catch(() => null)) readable.push(item);
    const args = await sandboxArgs({ executable: "/usr/bin/pdftotext", readable, writable: [workdir], offline: true });
    return await new Promise(resolve => {
      execFile("/usr/bin/prlimit", ["--as=805306368", "--cpu=30", "--fsize=8388608", "--nofile=64", "--", config.piSandboxCommand, ...args, "/usr/bin/pdftotext", ...(layout ? ["-layout"] : []), filename, "-"], { cwd: workdir, env: sandboxEnvironment(workdir), encoding: "utf8", maxBuffer: 8 * 1024 * 1024, timeout: timeoutMs, signal, killSignal: "SIGKILL" }, (error, stdout) => resolve({ error, stdout }));
    });
  } finally { await fs.rm(workdir, { recursive: true, force: true }); }
}

export async function extractPdf(filename, signal, config) {
  const { error, stdout } = await sandboxedPdftotext(filename, { signal, config });
  return error ? "" : stdout.trim();
}

const PDF_TEXT_LIMIT = 2_000_000;
const extractFailure = (reason, message) => Object.assign(new Error(message), { reason });

// For the full-text index: pages split on form feeds, at most 2,000,000 characters, and a reason on failure
// ('sandbox' | 'timeout' | 'too-large' | 'failed') instead of an empty string. Without -layout, pdftotext reads
// each column of a two-column page in order instead of interleaving their lines, so phrases and snippets hold.
export async function extractPdfText(filename, { signal, config, timeoutMs = 30_000 } = {}) {
  let result;
  try { result = await sandboxedPdftotext(filename, { signal, config, timeoutMs, layout: false }); }
  catch (error) {
    if (error.code === "PI_SANDBOX_UNAVAILABLE") throw extractFailure("sandbox", error.message);
    throw extractFailure("failed", "Could not prepare PDF text extraction.");
  }
  const { error, stdout } = result;
  if (error) {
    if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" || error.signal === "SIGXFSZ") throw extractFailure("too-large", "The PDF text exceeds the extraction limit.");
    if ((error.killed && !signal?.aborted) || error.signal === "SIGXCPU") throw extractFailure("timeout", "PDF text extraction timed out.");
    throw extractFailure("failed", "The PDF text could not be read.");
  }
  const raw = stdout.split("\f");
  if (raw.length && !raw.at(-1).trim()) raw.pop();
  const pages = [];
  let used = 0, truncated = false;
  for (const page of raw) {
    const text = page.replace(/[ \t]+\n/g, "\n").trim();
    if (used + text.length > PDF_TEXT_LIMIT) { pages.push(text.slice(0, PDF_TEXT_LIMIT - used)); truncated = true; break; }
    pages.push(text);
    used += text.length;
  }
  return { pages, truncated };
}

async function readArxivHtml(identifier, signal, fetchImpl) {
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
  let url = new URL(`https://arxiv.org/html/${identifier}`);
  for (let redirects = 0; redirects <= 3; redirects++) {
    // Every redirect must stay on the fixed public arXiv article host/path.
    if (url.protocol !== "https:" || url.hostname !== "arxiv.org" || url.port || url.username || url.password || !url.pathname.startsWith("/html/")) throw new Error("Unexpected arXiv HTML redirect.");
    const response = await fetchImpl(url.href, { redirect: "manual", signal: timeout });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location"); await response.body?.cancel();
      if (!location) throw new Error("Invalid arXiv redirect.");
      url = new URL(location, url); continue;
    }
    if (!response.ok || !response.headers.get("content-type")?.includes("text/html") || Number(response.headers.get("content-length")) > 4 * 1024 * 1024) throw new Error("arXiv HTML is unavailable. Attach a paper PDF to use Pi.");
    const chunks = []; let size = 0;
    for await (const chunk of response.body) { size += chunk.length; if (size > 4 * 1024 * 1024) throw new Error("arXiv HTML exceeds the reading size limit. Attach a paper PDF instead."); chunks.push(chunk); }
    return { text: arxivHtmlText(Buffer.concat(chunks).toString("utf8")), url: url.href };
  }
  throw new Error("Too many arXiv HTML redirects. Attach a paper PDF instead.");
}

export async function paperSource(paper, config, signal, { onlinePdfReader, accountId, fetchImpl = fetch, fetchPdf, extract = (filename, abort) => extractPdf(filename, abort, config) } = {}) {
  if (!piSourceEligibility(paper)) throw new Error("Pi requires a supported online paper or an attached paper PDF. Slides alone are not sufficient.");
  let text = await storedPdfText(paper.pdf, config, signal, extract);
  let kind = "pdf", url = "";
  const failures = [];
  if (!text) {
    // Analysis streams to private temporary disk; the viewer keeps its smaller
    // RAM cache. Injected legacy readers remain supported for deterministic tests.
    for (const source of onlinePdfSources(paper)) {
      signal.throwIfAborted();
      let temporary, lease;
      try {
        let filename;
        if (onlinePdfReader?.acquireAnalysisPdf || (!onlinePdfReader && !fetchPdf)) {
          lease = onlinePdfReader ? await onlinePdfReader.acquireAnalysisPdf(source, accountId, signal) : await downloadAnalysisPdf(source.url, { signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]) });
          filename = lease.filename;
        } else {
          const bytes = onlinePdfReader ? await onlinePdfReader.get(source, accountId) : await fetchPdf(source.url, signal);
          if (!Buffer.isBuffer(bytes) || bytes.length > onlinePdfByteLimit(source.url) || bytes.subarray(0, 5).toString() !== '%PDF-') throw new Error(`${source.label} did not return a supported public PDF.`);
          temporary = await fs.mkdtemp(path.join(os.tmpdir(), "litralib-agent-pdf-"));
          await fs.chmod(temporary, 0o700);
          filename = path.join(temporary, "paper.pdf"); await fs.writeFile(filename, bytes, { mode: 0o600 });
        }
        signal.throwIfAborted();
        text = await extract(filename, signal);
        if (!text.trim()) throw new Error(`${source.label} PDF has no readable full text.`);
        url = source.url; kind = source.id === "arxiv" ? "arxiv-pdf" : neuripsPaperLinks(source.url) ? "neurips-pdf" : "online-pdf";
        break;
      } catch (error) { signal.throwIfAborted(); failures.push(error.message); text = ""; }
      finally { await lease?.release(); if (temporary) await fs.rm(temporary, { recursive: true, force: true }); }
    }
    if (!text && piArxivId(paper)) {
      try { ({ text, url } = await readArxivHtml(piArxivId(paper), signal, fetchImpl)); kind = "arxiv-html"; }
      catch (error) { signal.throwIfAborted(); failures.push(error.message); }
    }
  }
  if (!text.trim()) throw new Error(`${failures.join(" ")} The paper has no readable full text. Attach a readable paper PDF.`.trim());
  const prepared = preprocessPaperText(text);
  const paperText = prepared.text;
  const warning = [];
  if (prepared.warning) warning.push(prepared.warning);
  let truncated = prepared.stats.omitted;
  const slidesText = await storedPdfText(paper.slides, config, signal, extract);
  const slidesIncluded = Boolean(slidesText.trim());
  if (paper.slides && !slidesIncluded) warning.push("Attached slides could not be read; the analysis uses the paper only.");
  const preparedSlides = slidesIncluded ? preprocessPaperText(slidesText, { tokenBudget: 6000, maxCharacters: 18_000 }) : null;
  if (preparedSlides?.stats.omitted) { truncated = true; warning.push("Presentation slides use selected excerpts."); }
  const combined = `${paperText}${slidesIncluded ? `\n\nSUPPLEMENTARY PRESENTATION SLIDES (not the paper's own claims):\n${preparedSlides.text}` : ""}`;
  return { text: combined, source: { kind, url, truncated, characters: combined.length, warning: warning.join(" "), slidesIncluded, slidesCharacters: preparedSlides?.text.length || 0, preprocessing: prepared.stats } };
}

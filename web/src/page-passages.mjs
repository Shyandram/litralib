import crypto from 'node:crypto';
import { researchTerms } from '../public/paper-similarity.js';
import { chunks } from './research-graph.mjs';

// Passages of the papers' own PDF pages for a question, from the full-text index. No model request.
// SQLite picks the pages that share the question's words (any of them, best bm25 first); only those pages are
// split into sentence groups and ranked, so the cost follows the page limit and not the size of the library.
export const PAGE_LIMIT = 60;
export const PASSAGES_PER_PAPER = 3;
const TERM_LIMIT = 40;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const hash = (value) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const version = (page) => hash(['page', page.source, page.key, page.page, page.body]);

// "rates" and "rate" are one word here: a question rarely repeats the page's grammatical number.
const fold = (word) => word.length > 4 && word.endsWith('ies') ? `${word.slice(0, -3)}y` : word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word;
const spellings = (word) => [...new Set([word, `${word}s`, ...(word.endsWith('y') ? [`${word.slice(0, -1)}ies`] : [])])];

// A piece of a reference list: its titles match almost any question but say nothing about the paper itself.
// Judged per passage, so an appendix printed after the references is kept.
export function isBibliography(text) {
  const signs = text.match(/\barXiv(?: preprint|:)|\bIn (?:Proceedings|Proc\.|Advances)|\bpp?\. ?\d|\bpages \d|\bdoi\b|https?:|\b(?:19|20)\d\d[a-z]?[.),]|\bet al\.,? (?:In|\d)|\[\d+\] \p{Lu}/gu)?.length ?? 0;
  return signs >= 4 && signs * 130 >= text.length;
}

// When a long paper dominates the shortlist, replace its lowest-ranked surplus pages
// with the best matches from missing papers. Keep the same budget for passage scoring.
function candidatePages(index, words, ids) {
  const pages = index.pagesMatching(words, ids, PAGE_LIMIT);
  if (pages.length < PAGE_LIMIT || ids.length < 2) return pages;
  const seen = new Map(), surplus = [];
  for (const [i, page] of pages.entries()) {
    const count = (seen.get(page.paperId) ?? 0) + 1;
    seen.set(page.paperId, count);
    if (count > PASSAGES_PER_PAPER) surplus.push(i);
  }
  const missing = ids.filter(id => !seen.has(id));
  if (!surplus.length || !missing.length) return pages;
  for (const page of index.pagesMatching(words, missing, surplus.length, { distinctPapers: true })) {
    pages[surplus.pop()] = page;
  }
  return pages;
}

export class PagePassages {
  // index: () => the open FullTextIndex or null. sameDocument(paper, doc): the indexed text is of the PDF the
  // reader opens, so a page number leads to that page.
  constructor({ index, sameDocument }) { Object.assign(this, { index, sameDocument }); }

  // papers: the papers this question may read; the caller has checked who is asking. Best passage first.
  // The index is derived data: when it cannot be read, the question is answered from the other sources.
  find(question, papers, limit = 18) {
    try { return this.search(question, papers, limit); }
    catch (error) { console.error('PDF page passages could not be read:', error.message); return []; }
  }

  search(question, papers, limit) {
    const index = this.index();
    const terms = [...new Set(researchTerms(question).filter((word) => !CJK.test(word)).map(fold))].slice(0, TERM_LIMIT);
    if (!index?.db || !terms.length) return [];
    const docs = new Map(index.scopedDocs(papers.map(paper => paper.id)).map(doc => [doc.paperId, doc]));
    const eligible = papers.filter((paper) => docs.get(paper.id)?.status === 'indexed' && this.sameDocument(paper, docs.get(paper.id)));
    const words = terms.map((term) => ({ term, spellings: spellings(term) }));
    const pages = candidatePages(index, words.flatMap(word => word.spellings), eligible.map(paper => paper.id));
    if (!pages.length) return [];
    const { total, counts } = index.pageFrequencies(words.map((word) => word.spellings));
    const idf = new Map(terms.map((term, i) => [term, Math.log(1 + (total - counts[i] + 0.5) / (counts[i] + 0.5))]));
    const passages = pages.flatMap((page) => chunks(page.body).filter((snippet) => !isBibliography(snippet)).map((snippet) => {
      const found = new Map(), all = researchTerms(snippet);
      for (const word of all.map(fold)) if (idf.has(word)) found.set(word, (found.get(word) ?? 0) + 1);
      return { page, snippet, found, length: all.length };
    })).filter((passage) => passage.found.size);
    const average = passages.reduce((sum, passage) => sum + passage.length, 0) / Math.max(1, passages.length);
    for (const passage of passages) {
      passage.score = [...passage.found].reduce((sum, [term, tf]) => sum + idf.get(term) * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * passage.length / average)), 0);
    }
    passages.sort((a, b) => b.score - a.score || a.page.paperId.localeCompare(b.page.paperId) || a.page.page - b.page.page);
    const perPaper = new Map(), result = [];
    for (const { page, snippet, score } of passages) {
      const used = perPaper.get(page.paperId) ?? 0;
      if (used >= PASSAGES_PER_PAPER) continue;
      perPaper.set(page.paperId, used + 1);
      result.push({ paperId: page.paperId, page: page.page, snippet, score, version: version(page) });
      if (result.length >= limit) break;
    }
    return result;
  }

  // Whether a passage found earlier still comes from the same page of the same document.
  current(paper, page, found) {
    let text = null;
    try { text = this.index()?.db ? this.index().pageText(paper.id, page) : null; } catch { return false; }
    return Boolean(text && this.sameDocument(paper, text) && version(text) === found);
  }
}

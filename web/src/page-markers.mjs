import { overviewSections } from "../public/paper-overview.js";

// "[p.N]" markers for the paper page overview, found locally: each overview paragraph is matched to the
// paper's indexed page text by weighted word overlap. A page is named only when it clearly wins: enough of
// the paragraph's distinctive words, above a threshold, and ahead of the next page by a margin. No model
// request; insights are paraphrases, so many paragraphs honestly get no marker.

const STOPWORDS = new Set(`about above across after again against also among an and another any are around as at be because been before
being below between both but by can cannot could did does doing done down during each either even every few for from further had has have
having here how however if in into is it its itself just less like made make makes many may more most much must near need needs no nor not
now of off often on once one only onto or other others otherwise our ours out over own per rather same several should since so some such than
that the their them themselves then there therefore these they this those though through thus to too toward under until up upon use used uses
using very via was we were what when where whether which while who whose why will with within without would yet you your paper papers method
methods approach approaches propose proposed proposes show shows shown result results work works based new also first second third well way
ways allow allows given give gives able still across instead whereas compared compare against two three four five model models`.split(/\s+/));

// Lower-case words (light plural folding) and decimal numbers such as 28.4, which pin results to a table page.
export function pageTerms(text) {
  const terms = new Set();
  for (const raw of String(text ?? "").toLowerCase().normalize("NFKC").match(/\d+\.\d+|[a-z][a-z0-9]*(?:-[a-z0-9]+)*/g) ?? []) {
    if (/^\d/.test(raw)) { terms.add(raw); continue; }
    if (raw.length < 3 || STOPWORDS.has(raw)) continue;
    const word = raw.length > 4 && raw.endsWith("ies") ? `${raw.slice(0, -3)}y` : raw.length > 3 && raw.endsWith("s") && !raw.endsWith("ss") ? raw.slice(0, -1) : raw;
    if (!STOPWORDS.has(word)) terms.add(word);
  }
  return terms;
}

export const PAGE_MATCH = Object.freeze({ threshold: 0.4, margin: 0.12, minTerms: 4, minKnownTerms: 5 });

// pages: [{ page, body }]. Returns, for each paragraph, the page number that clearly matches it, or 0.
export function matchPages(paragraphs, pages, options = {}) {
  const { threshold, margin, minTerms, minKnownTerms } = { ...PAGE_MATCH, ...options };
  const sets = pages.map((item) => ({ page: item.page, terms: pageTerms(item.body) }));
  const df = new Map();
  for (const { terms } of sets) for (const term of terms) df.set(term, (df.get(term) ?? 0) + 1);
  const idf = (term) => Math.log((sets.length + 1) / ((df.get(term) ?? 0) + 0.5));
  return paragraphs.map((paragraph) => {
    const known = [...pageTerms(paragraph)].filter((term) => df.has(term));
    if (known.length < minKnownTerms || sets.length === 0) return 0;
    const total = known.reduce((sum, term) => sum + idf(term), 0);
    const scored = sets.map(({ page, terms }) => {
      const hits = known.filter((term) => terms.has(term));
      return { page, hits: hits.length, score: hits.reduce((sum, term) => sum + idf(term), 0) / total };
    }).sort((a, b) => b.score - a.score || a.page - b.page);
    const [best, next = { score: 0 }] = scored;
    return best.hits >= minTerms && best.score >= threshold && best.score - next.score >= margin ? best.page : 0;
  });
}

// Markers for exactly the paragraphs the page shows (same sections and cleaning): { field: [page or 0, ...] }.
export function overviewPageMarkers(summary, pages, options) {
  const sections = overviewSections(summary);
  const found = matchPages(sections.flatMap((section) => section.paragraphs), pages, options);
  let position = 0;
  return Object.fromEntries(sections.map((section) => [section.field, section.paragraphs.map(() => found[position++])]));
}

// The indexed pages that best match a question (IDF-weighted shared terms), best first; pages sharing no
// term are left out. Used to bring passages of other library papers into a Pi question.
export function rankPages(question, pages, limit = 3) {
  const wanted = pageTerms(question);
  if (!wanted.size || !pages.length) return [];
  const sets = pages.map((item) => ({ item, terms: pageTerms(item.body) }));
  const df = new Map();
  for (const { terms } of sets) for (const term of terms) df.set(term, (df.get(term) ?? 0) + 1);
  const idf = (term) => Math.log((sets.length + 1) / ((df.get(term) ?? 0) + 0.5));
  return sets.map(({ item, terms }) => ({ item, score: [...wanted].reduce((sum, term) => sum + (terms.has(term) ? idf(term) : 0), 0) }))
    .filter((entry) => entry.score > 0).sort((a, b) => b.score - a.score || a.item.page - b.item.page).slice(0, limit).map((entry) => entry.item);
}

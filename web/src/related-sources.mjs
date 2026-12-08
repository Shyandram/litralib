// The library papers a question is about, as Ask with @ papers and the Writer Agent see them: each paper's abstract,
// its insights where this account may read them (ResearchWorkspaces.context decides), and the indexed pages that best
// match the question (never private notes or highlights). A paper no longer in the library is null.
import { rankPages } from "./page-markers.mjs";

// This account's own text highlights on a paper, in page order, at most 20: { page, quote, comment }.
function ownHighlights(paper, identity) {
  return (paper.readerAnnotationsByOwner?.[identity?.accountId] ?? []).filter((item) => item?.kind === "highlight" && typeof item.quote === "string" && item.quote.trim() && Number.isInteger(item.page))
    .sort((a, b) => a.page - b.page || (a.rects?.[0]?.y || 0) - (b.rects?.[0]?.y || 0)).slice(0, 20)
    .map((item) => ({ page: item.page, quote: item.quote.replace(/\s+/g, " ").trim().slice(0, 1200), comment: String(item.comment ?? "").trim().slice(0, 600) }));
}

export function createRelatedSources({ getPaper, research, pageTexts }) {
  // highlights: also the asking account's own highlights on each paper (page, passage, its comment), for the Writer Agent.
  return (ids, identity, question, { highlights = false } = {}) => ids.map((id) => {
    const paper = getPaper(id), context = paper ? research.context(id, identity) : null;
    if (!context) return null;
    const insights = ["current", "outdated"].includes(context.status) ? Object.fromEntries(["problem", "method", "results", "limitations"].map((field) => [field, context.fields[field] ?? []])) : null;
    const pages = pageTexts(paper)?.pages ?? [];
    return { title: paper.title, authors: paper.authors, year: String(paper.year ?? ""), abstract: context.fields.abstract[0] ?? "",
      ...(insights ? { insights, insightsOutdated: context.status === "outdated" } : {}),
      passages: rankPages(question, pages, 3).map((page) => ({ page: page.page, text: page.body.slice(0, 2500) })),
      ...(highlights ? { highlights: ownHighlights(paper, identity) } : {}) };
  });
}

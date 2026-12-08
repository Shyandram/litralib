export function piArxivId(paper = {}) {
  for (const raw of [paper.arxiv, paper.url, paper.doi]) {
    if (typeof raw !== "string") continue;
    const value = raw.trim()
      .replace(/^arxiv:\s*/i, "")
      .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
      .replace(/^10\.48550\/arxiv\./i, "")
      .replace(/^https?:\/\/(?:www\.|export\.)?arxiv\.org\/(?:abs|pdf|html)\//i, "")
      .replace(/[?#].*$/, "").replace(/\.pdf$/i, "");
    if (/^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z-]+)?\/\d{7})(?:v\d+)?$/i.test(value)) return value;
  }
  return "";
}

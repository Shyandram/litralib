import { onlinePdfSources } from "./online-sources.js?v=0.24.0-reader-agent-1";
export { piArxivId } from "./arxiv-id.js?v=0.24.0-reader-agent-1";

export function piSourceEligibility(paper = {}) {
  return Boolean((typeof paper.pdf?.storedName === "string" && paper.pdf.storedName) || onlinePdfSources(paper).length);
}

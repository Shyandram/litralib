// Validate in the browser before sending text and again on the server.
// A matching DOI helps catch file mixups. It does not establish publisher provenance.
export const maxCharacters = 2_000_000;
export const maxPages = 1000;

export function selectionError(doi, pages) {
  if (!Array.isArray(pages) || !pages.length || pages.length > maxPages ||
      !pages.every(page => typeof page === 'string') ||
      pages.reduce((total, page) => total + page.length, 0) > maxCharacters) {
    return 'Select a PDF with at most 1,000 pages and 2 million characters.';
  }
  if (!pages.some(page => page.trim().length > 100)) return 'This PDF has no readable article text.';
  const first = pages[0].split(/^\s*(?:references|bibliography)\s*$/im, 1)[0].slice(0, 16000);
  const found = first.match(/\b10\.\d{4,9}\/[-a-z0-9._;()/:+]+/i)?.[0]?.toLowerCase();
  if (!doi || !found || (found !== doi && found.replace(/[),.;]+$/, '') !== doi)) {
    return 'The first page must show the same DOI as the saved paper.';
  }
  return '';
}

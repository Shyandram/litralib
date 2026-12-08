export function citationIdentifiers(text) {
  const source = String(text || '');
  let doi =
    source
      .match(/\b10\.\d{4,9}\/[A-Z0-9._;()/:+-]+/i)?.[0]
      .replace(/[.,;:]+$/, '') || '';
  while (
    doi.endsWith(')') &&
    (doi.match(/\)/g) || []).length > (doi.match(/\(/g) || []).length
  )
    doi = doi.slice(0, -1);
  const arxiv =
    source.match(
      /(?:arxiv\s*:\s*|arxiv\.org\/(?:abs|pdf)\/)(\d{4}\.\d{4,5}(?:v\d+)?|[a-z.-]+\/\d{7}(?:v\d+)?)/i,
    )?.[1] || '';
  const pmid = source.match(/\bPMID\s*:?\s*(\d{1,9})\b/i)?.[1] || '';
  return { doi, arxiv, pmid };
}
export function citationLinks(text) {
  const ids = citationIdentifiers(text),
    links = [];
  if (ids.doi)
    links.push({
      label: 'Open DOI / publisher',
      url: `https://doi.org/${encodeURIComponent(ids.doi).replaceAll(
        '%2F',
        '/',
      )}`,
      type: 'identifier',
    });
  if (ids.arxiv)
    links.push({
      label: 'Open arXiv',
      url: `https://arxiv.org/abs/${ids.arxiv}`,
      type: 'identifier',
    });
  if (ids.pmid)
    links.push({
      label: 'Open PubMed',
      url: `https://pubmed.ncbi.nlm.nih.gov/${ids.pmid}/`,
      type: 'identifier',
    });
  const query = String(text || '')
    .trim()
    .slice(0, 1000);
  if (query)
    links.push(
      {
        label: 'Search Crossref',
        url: `https://search.crossref.org/?q=${encodeURIComponent(query)}`,
        type: 'search',
      },
      {
        label: 'Search Semantic Scholar',
        url: `https://www.semanticscholar.org/search?q=${encodeURIComponent(
          query,
        )}&sort=relevance`,
        type: 'search',
      },
      {
        label: 'Search Google Scholar',
        url: `https://scholar.google.com/scholar?q=${encodeURIComponent(
          query,
        )}`,
        type: 'search',
      },
    );
  return links;
}

import { allowedOnlinePdfUrl, onlinePdfSources } from '../public/online-sources.js';

export function paperDoi(paper) {
  const value = paper?.doi?.trim?.() || paper?.url || '';
  if (typeof value !== 'string' || value.length > 350) return '';
  const doi = value.trim().replace(/^https?:\/\/(?:(?:dx\.)?doi\.org\/|dl\.acm\.org\/doi\/(?:pdf\/)?|link\.springer\.com\/(?:article|chapter)\/)|^doi:\s*/i, '').toLowerCase();
  return /^10\.\d{4,9}\/[-a-z0-9._;()/:+]{1,300}$/.test(doi) && !/\/\.{1,2}(?:\/|$)/.test(doi) ? doi : '';
}

function openAlexUrls(work, doi) {
  if (paperDoi(work) !== doi) return [];
  const urls = [];
  const plos = /^10\.1371\/journal\.(pone|pbio|pmed|pcbi|pgen|ppat|pntd)\.\d+$/.exec(doi);
  if (plos) {
    const journal = { pone: 'plosone', pbio: 'plosbiology', pmed: 'plosmedicine', pcbi: 'ploscompbiol', pgen: 'plosgenetics', ppat: 'plospathogens', pntd: 'plosntds' }[plos[1]];
    urls.push('https://journals.plos.org/' + journal + '/article/file?id=' + doi + '&type=printable');
  }
  for (const location of [work.best_oa_location, ...(Array.isArray(work.locations) ? work.locations : [])]) {
    if (location?.is_oa !== true) continue;
    urls.push(location.pdf_url);
    const landing = location.landing_page_url;
    if (typeof landing !== 'string') continue;
    const pmc = /^https?:\/\/pmc\.ncbi\.nlm\.nih\.gov\/articles\/(PMC\d+)\/?$/i.exec(landing);
    if (pmc) urls.push('https://europepmc.org/articles/' + pmc[1].toUpperCase() + '?pdf=render');
    else urls.push(...onlinePdfSources({ url: landing }).map(source => source.url));
  }
  return urls;
}

function semanticUrls(work, doi) {
  if (paperDoi({ doi: work?.externalIds?.DOI }) !== doi) return [];
  return [work.openAccessPdf?.url, ...onlinePdfSources({ arxiv: work.externalIds.ArXiv }).map(source => source.url)];
}

const providers = [
  {
    name: 'openAlex', urls: openAlexUrls,
    endpoint: doi => 'https://api.openalex.org/works/https://doi.org/' + doi + '?select=doi,best_oa_location,locations',
    auth: key => ({ Authorization: 'Bearer ' + key }),
  },
  {
    name: 'semanticScholar', urls: semanticUrls,
    endpoint: doi => 'https://api.semanticscholar.org/graph/v1/paper/DOI:' + doi + '?fields=openAccessPdf,externalIds',
    auth: key => ({ 'x-api-key': key }),
  },
];

// Query enabled metadata services only. Credentials stay on the fixed API host.
// Yield lazily so a successful download needs no second provider request.
export async function* doiPdfs(doi, { plugins, signal, fetcher = fetch }) {
  const seen = new Set();
  let unavailable = false;
  for (const provider of providers) {
    signal.throwIfAborted();
    const plugin = plugins()[provider.name];
    if (!plugin?.enabled) continue;
    let candidates;
    try {
      const response = await fetcher(provider.endpoint(doi), {
        signal: AbortSignal.any([signal, AbortSignal.timeout(9000)]), redirect: 'error',
        headers: { Accept: 'application/json', ...(plugin.apiKey ? provider.auth(plugin.apiKey) : {}) },
      });
      if (response.status === 404) { await response.body?.cancel(); continue; }
      if (!response.ok) { await response.body?.cancel(); throw new Error('Lookup failed'); }
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        if ((size += chunk.length) > 2_000_000) throw new Error('Oversize metadata');
        chunks.push(chunk);
      }
      candidates = provider.urls(JSON.parse(Buffer.concat(chunks).toString()), doi);
    } catch {
      signal.throwIfAborted();
      unavailable = true;
      continue;
    }
    let count = 0;
    for (const url of candidates) {
      if (typeof url !== 'string' || seen.has(url) || !allowedOnlinePdfUrl(url)) continue;
      seen.add(url);
      yield url;
      if (++count === 2) break;
    }
  }
  if (!seen.size && unavailable) throw Object.assign(new Error('Metadata service unavailable'), { reason: 'lookup-unavailable' });
}

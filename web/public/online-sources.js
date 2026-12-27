import { piArxivId } from './arxiv-id.js?v=0.24.0-reader-agent-1';
import { openReviewPaperUrl } from './openreview-links.js?v=0.22.0';
import { neuripsPaperLinks } from './neurips-links.js?v=0.23.0';

const pdfHosts = new Map([
  ['openaccess.thecvf.com','CVF'], ['ecva.net','ECVA'], ['www.ecva.net','ECVA'],
  ['aclanthology.org','ACL Anthology'], ['proceedings.mlr.press','PMLR'],
  ['proceedings.neurips.cc','NeurIPS'], ['papers.nips.cc','NeurIPS'],
]);
export function allowedOnlinePdfUrl(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash || url.href.length > 1800) return false;
    if (['arxiv.org','www.arxiv.org','export.arxiv.org'].includes(url.hostname)) return !url.search && /^\/pdf\/(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z-]+)?\/\d{7})(?:v\d+)?(?:\.pdf)?$/i.test(url.pathname);
    if (['openreview.net','api.openreview.net','api2.openreview.net'].includes(url.hostname)) return url.pathname === '/pdf' && /^[A-Za-z0-9_-]{1,128}$/.test(url.searchParams.get('id') || '') && [...url.searchParams.keys()].length === 1;
    if (url.hostname === 'europepmc.org') return /^\/articles\/PMC[0-9]{1,12}$/.test(url.pathname) && url.search === '?pdf=render';
    if (url.hostname === 'journals.plos.org') return /^\/plos[a-z]+\/article\/file$/.test(url.pathname) && /^\?id=10\.1371\/journal\.[a-z]+\.\d+&type=printable$/.test(url.search);
    return pdfHosts.has(url.hostname) && !url.search && /\.pdf$/i.test(url.pathname);
  } catch { return false; }
}
export function onlinePdfSources(paper = {}) {
  const sources = [];
  try {
    const url = new URL(paper.url);
    if (url.protocol === 'http:' && (pdfHosts.has(url.hostname) || /^(?:www\.|api2?\.)?openreview\.net$/.test(url.hostname))) url.protocol = 'https:';
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port) {
      url.hash = ''; url.search = '';
      const review = openReviewPaperUrl(paper.url);
      let label = pdfHosts.get(url.hostname);
      if (review) {
        const forum = new URL(review); url.href = 'https://openreview.net/pdf?id=' + encodeURIComponent(forum.searchParams.get('id')); label = 'OpenReview';
      } else if (url.hostname === 'openaccess.thecvf.com' && /\/html\/[^/]+\.html$/i.test(url.pathname)) {
        url.pathname = url.pathname.replace('/html/','/papers/').replace(/\.html$/i,'.pdf');
      } else if (url.hostname === 'aclanthology.org' && /^\/[a-z0-9][a-z0-9.-]*\/?$/i.test(url.pathname) && !/\.pdf$/i.test(url.pathname)) {
        url.pathname = url.pathname.replace(/\/$/,'') + '.pdf';
      } else if (url.hostname === 'proceedings.mlr.press' && /^\/v\d+\/[^/]+\.html$/.test(url.pathname)) {
        const slug = url.pathname.split('/').pop().replace(/\.html$/,''); url.pathname = url.pathname.replace(/[^/]+\.html$/, `${slug}/${slug}.pdf`);
      } else if (neuripsPaperLinks(url.href)) {
        url.href = neuripsPaperLinks(url.href).pdfUrl;
      }
      if (label && allowedOnlinePdfUrl(url.href)) sources.push({ id: 'official', label, url: url.href });
    }
  } catch {}
  const arxiv = piArxivId(paper);
  if (arxiv) sources.push({ id: 'arxiv', label: 'arXiv', url: `https://arxiv.org/pdf/${arxiv}` });
  // The server only supplies this URL after a verified download. Prefer the indexed edition.
  const resolved = paper.resolvedPdfUrl;
  if (resolved && allowedOnlinePdfUrl(resolved)) {
    const host = new URL(resolved).hostname;
    const arxiv = host === 'arxiv.org' || host.endsWith('.arxiv.org');
    const id = arxiv ? 'arxiv' : 'official';
    const label = arxiv ? 'arXiv' : pdfHosts.get(host) || host;
    return [{ id, label, url: resolved }, ...sources.filter(source => source.id !== id)];
  }
  return sources;
}
// Image-heavy papers often pass 20-50 MB; reading allows the same 100 MB bound as paper analysis, with time to fetch it.
export function onlinePdfByteLimit(_raw) { return 100 * 1024 * 1024; }
// The public tunnel gives up after about 100 s, and the whole PDF is fetched before the first byte goes out.
export function onlinePdfTimeoutMs(_raw) { return 90_000; }

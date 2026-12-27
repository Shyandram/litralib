import { paperDoi } from './doi-pdf.mjs';

const sites = new Map([
  ['ieeexplore.ieee.org', /^\/document\/\d+\/?$/],
  ['dl.acm.org', /^\/doi\/10\.1145\/[\w.-]+$/],
  ['link.springer.com', /^\/(?:chapter|article)\/10\.\d+\/[\w.()-]+$/],
  ['www.nature.com', /^\/articles\/[\w.-]+$/],
  ['www.sciencedirect.com', /^\/science\/article\/pii\/[a-z0-9]+$/i],
  ['journals.plos.org', /^\/plos[a-z]+\/article$/],
  ['onlinelibrary.wiley.com', /^\/doi\/10\.\d+\/[\w.-]+$/],
]);

export function publisherUrl(raw) {
  try {
    if (typeof raw !== 'string' || raw.length > 1500) return '';
    const u = new URL(raw);
    if (!['http:', 'https:'].includes(u.protocol) || u.port || u.username || u.password) return '';
    if (u.hostname === 'linkinghub.elsevier.com' && /^\/retrieve\/pii\/[a-z0-9]+$/i.test(u.pathname)) {
      return 'https://www.sciencedirect.com/science/article/pii/' + u.pathname.split('/').pop();
    }
    if (['sciencedirect.com', 'nature.com'].includes(u.hostname)) u.hostname = 'www.' + u.hostname;
    if (u.hostname === 'www.sciencedirect.com') {
      u.pathname = u.pathname.replace(/^\/science\/article\/abs\/pii\//, '/science/article/pii/')
        .replace(/^(\/science\/article\/pii\/[a-z0-9]+)(?:\/pdfft)?\/?$/i, '$1');
    }
    if (u.hostname === 'www.nature.com') {
      u.pathname = u.pathname.replace(/\.pdf$/i, '');
    }
    if (u.hostname === 'link.springer.com') {
      u.pathname = u.pathname.replace(/^(\/content\/pdf\/10\.\d+)%2f/i, '$1/')
        .replace(/^\/content\/pdf\/(10\.\d+\/[\w.()-]+)\.pdf$/i, '/$1');
    }
    if (u.hostname === 'link.springer.com' && /^\/10\.\d+\//.test(u.pathname)) {
      u.pathname = (u.pathname.includes('_') ? '/chapter' : '/article') + u.pathname;
    }
    if (!sites.get(u.hostname)?.test(u.pathname)) return '';
    const url = 'https://' + u.hostname + u.pathname.replace(/\/$/, '');
    if (u.hostname !== 'journals.plos.org') return url;
    const id = u.searchParams.get('id');
    return /^10\.1371\/journal\.[a-z]+\.\d+$/.test(id) ? url + '?id=' + id : '';
  } catch { return ''; }
}

// Send only a recognized DOI or a normalized public article URL to a device.
// A saved DOI takes precedence over an unrelated or unverifiable link.
export function publisherReference(paper) {
  const url = publisherUrl(paper.url);
  const fromUrl = url && paperDoi({ url });
  const doi = paperDoi(paper) || fromUrl;
  if (!url && !/^10\.(1109|1145|1007|1016|1038|1002|1111|1371|1186)\//.test(doi)) return null;
  return { doi, url: !doi || fromUrl === doi ? url : '' };
}

// These are links for the reader to follow. No library request runs on the server.
export function publisherLinks(paper, config) {
  const doi = paperDoi(paper);
  if (!doi) return {};
  const links = {};
  const id = config.libKeyId;
  if (typeof id === 'string' && /^[1-9]\d{0,9}$/.test(id)) {
    links.libKeyUrl = 'https://libkey.io/libraries/' + id + '/' + doi.split('/').map(encodeURIComponent).join('/');
  }
  if (config.openUrlResolver) {
    try {
      const url = new URL(config.openUrlResolver);
      if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) {
        url.search = new URLSearchParams({
          url_ver: 'Z39.88-2004', rft_id: 'info:doi/' + doi, 'rft.genre': 'article', rfr_id: 'info:sid/LitraLib',
        });
        links.libraryUrl = url.href;
      }
    } catch { /* An invalid optional resolver must not prevent the publisher link. */ }
  }
  return links;
}

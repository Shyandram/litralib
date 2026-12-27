export function paperDoi(paper) {
  const value = paper?.doi?.trim?.() || paper?.url || '';
  if (typeof value !== 'string' || value.length > 350) return '';
  const doi = value.trim().replace(/^https?:\/\/(?:(?:dx\.)?doi\.org\/|dl\.acm\.org\/doi\/(?:pdf\/)?|link\.springer\.com\/(?:article|chapter)\/)|^doi:\s*/i, '').toLowerCase();
  return /^10\.\d{4,9}\/[-a-z0-9._;()/:+]{1,300}$/.test(doi) && !/\/\.{1,2}(?:\/|$)/.test(doi) ? doi : '';
}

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

// Choose the public target locally. No preflight or publisher request on the library host.
// A saved DOI takes precedence over an unrelated or unverifiable link.
export function publisherReference(paper) {
  const url = publisherUrl(paper.url);
  const fromUrl = url && paperDoi({ url });
  const doi = paperDoi(paper) || fromUrl;
  if (!url && !/^10\.(1109|1145|1007|1016|1038|1002|1111|1371|1186)\//.test(doi)) return null;
  return { doi, url: !doi || fromUrl === doi ? url : '' };
}

// Share only the public link configuration with signed-in browsers.
export function institutionalSettings(config = {}) {
  const result = {};
  const domain = config.openAthensDomain;
  if (typeof domain === 'string' && domain.length <= 253 &&
      /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(domain)) {
    result.openAthensDomain = domain.toLowerCase();
  }
  if (typeof config.libKeyId === 'string' && /^[1-9]\d{0,9}$/.test(config.libKeyId)) result.libKeyId = config.libKeyId;
  if (config.openUrlResolver) {
    try {
      const url = new URL(config.openUrlResolver);
      if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) {
        result.openUrlResolver = url.origin + url.pathname;
      }
    } catch { /* An invalid optional resolver must not prevent the publisher link. */ }
  }
  return result;
}

// Use a public DOI when available. Older bookmarks can have just an article URL.
export function publisherLinks(paper, config) {
  const doi = paperDoi(paper);
  const { libKeyId, openUrlResolver, openAthensDomain } = institutionalSettings(config);
  const links = {};
  if (!doi) {
    const url = publisherUrl(paper?.url);
    if (openAthensDomain && url && !url.startsWith('https://journals.plos.org/')) {
      links.institutionUrl = 'https://go.openathens.net/redirector/' + openAthensDomain + '?url=' + encodeURIComponent(url);
    }
    return links;
  }
  if (libKeyId) links.libKeyUrl = 'https://libkey.io/libraries/' + libKeyId + '/' + doi.split('/').map(encodeURIComponent).join('/');
  if (openUrlResolver) {
    const url = new URL(openUrlResolver);
    url.search = new URLSearchParams({
      url_ver: 'Z39.88-2004', rft_id: 'info:doi/' + doi, 'rft.genre': 'article', rfr_id: 'info:sid/LitraLib',
    });
    links.libraryUrl = url.href;
  }
  return links;
}

import { readJson, apiError } from './annotation-api.mjs';
const DOI = /^10\.\d{4,9}\/[^\s<>"#?]{1,450}$/i;
export async function lookupCrossref(input, { fetcher = fetch } = {}) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).length !== 1 ||
    !['doi', 'query'].includes(Object.keys(input)[0])
  )
    throw apiError(400, 'Provide a DOI or citation query only.');
  const exact = Object.hasOwn(input, 'doi');
  const value = input[exact ? 'doi' : 'query'];
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > (exact ? 500 : 2000) ||
    (exact && !DOI.test(value.trim()))
  )
    throw apiError(400, 'Invalid DOI or citation text.');
  const url = exact
    ? `https://api.crossref.org/works/${encodeURIComponent(value.trim())}`
    : `https://api.crossref.org/works?${new URLSearchParams({
        'query.bibliographic': value.trim(),
        rows: '5',
        select: 'DOI,title,author,published,container-title',
      })}`;
  const response = await fetcher(url, {
    headers: { Accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  if (response.status === 404)
    return {
      match: exact ? 'doi' : 'candidate',
      provider: 'Crossref',
      records: [],
    };
  if (!response.ok)
    throw apiError(
      503,
      response.status === 429
        ? 'Crossref is rate-limiting requests. Try again later.'
        : 'Crossref is temporarily unavailable.',
    );
  if (Number(response.headers.get('content-length')) > 1024 * 1024)
    throw apiError(502, 'The database response is too large.');
  let size = 0,
    chunks = [];
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 1024 * 1024)
      throw apiError(502, 'The database response is too large.');
    chunks.push(Buffer.from(chunk));
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw apiError(502, 'Crossref returned an invalid response.');
  }
  const items = exact ? [payload.message] : payload.message?.items || [];
  const records = items.slice(0, 5).flatMap((item) => {
    if (
      !item ||
      typeof item.DOI !== 'string' ||
      !DOI.test(item.DOI) ||
      !Array.isArray(item.title) ||
      typeof item.title[0] !== 'string' ||
      (exact && item.DOI.toLowerCase() !== value.trim().toLowerCase())
    )
      return [];
    return [
      {
        doi: item.DOI,
        title: item.title[0].slice(0, 1000),
        authors: (Array.isArray(item.author) ? item.author : [])
          .slice(0, 8)
          .map((author) =>
            [author.given, author.family]
              .filter((value) => typeof value === 'string')
              .join(' '),
          )
          .join('; ')
          .slice(0, 1000),
        year: String(item.published?.['date-parts']?.[0]?.[0] || ''),
        venue: String(item['container-title']?.[0] || '').slice(0, 500),
        url: `https://doi.org/${encodeURIComponent(item.DOI).replaceAll(
          '%2F',
          '/',
        )}`,
      },
    ];
  });
  return { match: exact ? 'doi' : 'candidate', provider: 'Crossref', records };
}
export function referencesApi({ fetcher = fetch } = {}) {
  const rates = new Map(),
    cache = new Map();
  return async (request, response, pathname) => {
    if (pathname !== '/api/references/lookup') return false;
    const send = (status, value) => {
      response.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      response.end(JSON.stringify(value));
    };
    try {
      if (request.method !== 'POST') throw apiError(405, 'Use POST.');
      let origin;
      try {
        origin = new URL(request.headers.origin);
      } catch {
        throw apiError(403, 'A same-origin request is required.');
      }
      if (
        !['http:', 'https:'].includes(origin.protocol) ||
        origin.host !== request.headers.host ||
        request.headers['sec-fetch-site'] === 'cross-site'
      )
        throw apiError(403, 'Cross-origin lookup is not allowed.');
      const now = Date.now(),
        address = request.socket.remoteAddress || 'unknown';
      for (const [key, value] of rates)
        if (now - value.start > 60000) rates.delete(key);
      const rate = rates.get(address) || { start: now, count: 0 };
      rates.set(address, rate);
      if (++rate.count > 30 || rates.size > 1000)
        throw apiError(429, 'Too many database lookups. Retry in a minute.');
      const input = await readJson(request),
        key = JSON.stringify(input),
        saved = cache.get(key);
      if (saved && now - saved.time < 15 * 60 * 1000) {
        send(200, saved.result);
        return true;
      }
      const result = await lookupCrossref(input, { fetcher });
      if (cache.size >= 128) cache.delete(cache.keys().next().value);
      cache.set(key, { time: now, result });
      send(200, result);
    } catch (error) {
      send(error.status || 503, {
        error: error.status
          ? error.message
          : 'Cannot reach Crossref from this server. Check network access or use the database search links.',
      });
    }
    return true;
  };
}

// A writing origin may be hosted below a fixed mount path. Keep validation here
// so API routes and handoffs cannot accidentally drop that path with a leading /.
export function writingBase(value) {
  if (value === undefined || value === null || value === '') return '';
  const message = 'PAPERLIB_WRITING_URL must be an HTTPS base URL (or loopback HTTP), with a plain path and no credentials, query or fragment.';
  if (typeof value !== 'string') throw new Error(message);
  const match = /^https?:\/\/[^/\\?#]+(\/[A-Za-z0-9._~/-]*)?$/i.exec(value);
  if (!match) throw new Error(message);
  const pathname = match[1] || '/';
  if (pathname !== '/' && pathname.replace(/^\/|\/$/g, '').split('/').some(part => !part || part === '.' || part === '..')) throw new Error(message);
  const url = new URL(value);
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (!(url.protocol === 'https:' || (local && url.protocol === 'http:')) || url.username || url.password || url.search || url.hash) throw new Error(message);
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url.href;
}

// Preserve the origin-only contract for older callers/configuration.
export function writingOrigin(value) {
  const base = writingBase(value);
  if (!base) return '';
  const url = new URL(base);
  if (url.pathname !== '/') throw new Error('PAPERLIB_WRITING_ORIGIN must be an HTTPS origin, or loopback HTTP for local development.');
  return url.origin;
}

export function writingOpenUrl(value, sources = {}) {
  const base = writingBase(value);
  if (!base) return '';
  const open = new URL('litralib/open', base);
  for (const key of ['paper', 'map']) {
    const id = sources[key];
    if (id === undefined || id === null || id === '') continue;
    if (typeof id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)) throw new Error('Invalid writing source.');
    open.searchParams.set(key, id);
  }
  return open.href;
}

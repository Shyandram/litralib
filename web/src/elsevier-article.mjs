import { SaxesParser } from 'saxes';
import { requestPublicHttps } from './public-https.mjs';

// Read native XML only. A successful API response can contain just metadata.
function articleBody(xml, pii) {
  const parser = new SaxesParser({ xmlns: true });
  const path = [];
  let id = '', body = '', depth = 0;
  parser.on('doctype', () => { throw new Error('Unexpected DTD'); });
  parser.on('opentag', ({ local }) => {
    path.push(local);
    if (path.length > 100 || path[0] !== 'full-text-retrieval-response') throw new Error('Unexpected article XML');
    if (!depth && path[1] === 'originalText' && local === 'body') depth = path.length;
  });
  const text = value => {
    if (path.length === 3 && path[1] === 'coredata' && path[2] === 'pii') id += value;
    if (depth) body += value;
  };
  parser.on('text', text);
  parser.on('cdata', text);
  parser.on('closetag', ({ local }) => {
    if (depth && ['para', 'section-title', 'section'].includes(local)) body += '\n';
    if (depth === path.length) depth = 0;
    path.pop();
  });
  parser.write(xml).close();
  if (id.replace(/[-()\s]/g, '').toUpperCase() !== pii.toUpperCase()) return null;
  const content = body.trim().replace(/[ \t]+/g, ' ').replace(/\n\s*\n/g, '\n\n');
  return content.length >= 2500 ? { type: 'text/plain', format: 'xml', bytes: Buffer.from(content) } : null;
}

export async function elsevierArticle(url, apiKey, signal, request = requestPublicHttps) {
  const pii = /^https:\/\/www\.sciencedirect\.com\/science\/article\/pii\/([a-z0-9]{1,64})$/i.exec(url)?.[1];
  if (!pii || !apiKey) return null;
  const endpoint = new URL('https://api.elsevier.com/content/article/pii/' + pii + '?view=FULL');
  const limit = 10 * 1024 * 1024;
  let res;
  try {
    res = await request(endpoint, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      headers: { Accept: 'text/xml', 'X-ELS-APIKey': apiKey },
    });
    if (res.statusCode !== 200 || !/^(?:text|application)\/xml\b/i.test(res.headers['content-type']) ||
        Number(res.headers['content-length']) > limit) return null;
    const chunks = [];
    let size = 0;
    for await (const chunk of res) {
      if ((size += chunk.length) > limit) return null;
      chunks.push(chunk);
    }
    return articleBody(Buffer.concat(chunks).toString(), pii);
  } catch {
    // Do not expose upstream payloads, headers or errors to clients.
    signal.throwIfAborted();
    return null;
  } finally { res?.destroy(); }
}

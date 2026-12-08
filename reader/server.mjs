import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { annotationApi } from './annotation-api.mjs';
import { researchApi } from './research-api.mjs';
import { referencesApi } from './references-api.mjs';
const root = path.resolve(fileURLToPath(new URL('./public/', import.meta.url)));
const vendor = path.resolve(
  fileURLToPath(
    new URL('../web/public/vendor/pdfjs-6.4.299/', import.meta.url),
  ),
);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.mjs': 'text/javascript',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.bcmap': 'application/octet-stream',
  '.ttf': 'font/ttf',
  '.pfb': 'application/octet-stream',
};
export function createReaderServer({
  metadataFetch = fetch,
  dataDir = process.env.PAPER_READER_DATA_DIR ||
    fileURLToPath(new URL('./data.local/', import.meta.url)),
} = {}) {
  const api = annotationApi({ dataDir });
  const research = researchApi({ dataDir });
  const references = referencesApi({ fetcher: metadataFetch });
  return http.createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(
        new URL(request.url, 'http://localhost').pathname,
      );
      if (await api(request, response, pathname)) return;
      if (await research(request, response, pathname)) return;
      if (await references(request, response, pathname)) return;
      if (!['GET', 'HEAD'].includes(request.method)) {
        response.writeHead(405, { Allow: 'GET, HEAD' });
        response.end();
        return;
      }
      const sharedFiles = {
        '/shared/evidence-review.js': 'evidence-review.js',
        '/shared/evidence-review.css': 'evidence-review.css',
      };
      if (Object.hasOwn(sharedFiles, pathname)) {
        const bytes = await fs.readFile(
          new URL('../web/public/' + sharedFiles[pathname], import.meta.url),
        );
        response.writeHead(200, {
          'Content-Type': types[path.extname(pathname)],
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-cache',
        });
        response.end(request.method === 'HEAD' ? undefined : bytes);
        return;
      }
      const external = pathname.startsWith('/vendor/');
      const base = external ? vendor : root;
      const target = path.resolve(
        base,
        external
          ? pathname.slice('/vendor/'.length)
          : pathname === '/'
          ? 'index.html'
          : pathname.slice(1),
      );
      if (!target.startsWith(base + path.sep) && target !== base)
        throw new Error('Not found');
      const bytes = await fs.readFile(target);
      response.writeHead(200, {
        'Content-Type':
          types[path.extname(target)] || 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy':
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
        'Cache-Control': 'no-cache',
      });
      response.end(request.method === 'HEAD' ? undefined : bytes);
    } catch {
      response.writeHead(404);
      response.end('Not found');
    }
  });
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = createReaderServer();
  server.listen(
    Number(process.env.PORT || 3212),
    process.env.HOST || '127.0.0.1',
    () =>
      console.log(`Paper Reader listening on port ${server.address().port}`),
  );
}

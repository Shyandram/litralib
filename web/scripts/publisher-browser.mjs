// Single-user Firefox helper. Run under a dedicated display, outside the web service.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PublisherBrowser, publisherUrl } from '../src/publisher-reader.mjs';

const socket = process.env.LITRALIB_PUBLISHER_SOCKET;
if (!socket || !path.isAbsolute(socket)) throw new Error('Set LITRALIB_PUBLISHER_SOCKET to an absolute socket path');
process.umask(0o077);
const dir = await fs.stat(path.dirname(socket));
if (!dir.isDirectory() || dir.uid !== process.getuid() || (dir.mode & 0o077)) throw new Error('Use a private socket directory (0700)');
const browser = new PublisherBrowser({ domain: process.env.LITRALIB_OPENATHENS_DOMAIN, driver: process.env.GECKODRIVER });
let busy = false, timer;
const server = http.createServer(async (req, res) => {
  const fail = status => { res.writeHead(status); res.end(); };
  if (req.method !== 'POST' || req.url !== '/read') return fail(404);
  const target = publisherUrl(req.headers['x-article-url']);
  if (!target || target !== req.headers['x-article-url']) return fail(400);
  if (busy) return fail(429);
  busy = true;
  clearTimeout(timer);
  try {
    const doc = await browser.read(target);
    if (!doc) return fail(422);
    if (doc.error) return fail(doc.error);
    res.writeHead(200, { 'Content-Type': doc.type, 'Content-Length': doc.bytes.length });
    res.end(doc.bytes);
  } catch {
    await browser.close();
    fail(502);
  } finally {
    busy = false;
    timer = setTimeout(async () => { busy = true; try { await browser.close(); } finally { busy = false; } }, 300_000);
  }
});
server.listen(socket);
process.once('SIGTERM', async () => {
  server.close();
  await browser.close();
  process.exit(0);
});

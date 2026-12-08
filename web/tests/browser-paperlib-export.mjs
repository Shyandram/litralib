// More, Export all to Paperlib reaches desktop Paperlib's local socket (ws://127.0.0.1:21992) past the page's own
// security policy, sends each paper and reports the count. A stand-in desktop Paperlib answers on that port.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');

// A minimal WebSocket server: handshake, read masked text frames, answer each import with "successful".
const received = [];
const desktop = http.createServer((request, response) => { response.writeHead(426); response.end(); });
desktop.on('upgrade', (request, socket) => {
  const accept = crypto.createHash('sha1').update(request.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  let buffer = Buffer.alloc(0);
  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      if (buffer.length < 2) return;
      const opcode = buffer[0] & 0x0f;
      let length = buffer[1] & 0x7f, offset = 2;
      if (length === 126) { if (buffer.length < 4) return; length = buffer.readUInt16BE(2); offset = 4; }
      else if (length === 127) { if (buffer.length < 10) return; length = Number(buffer.readBigUInt64BE(2)); offset = 10; }
      if (buffer.length < offset + 4 + length) return;
      const mask = buffer.subarray(offset, offset + 4), payload = Buffer.from(buffer.subarray(offset + 4, offset + 4 + length)).map((byte, i) => byte ^ mask[i % 4]);
      buffer = buffer.subarray(offset + 4 + length);
      if (opcode === 8) { socket.end(); return; }
      if (opcode !== 1) continue;
      const message = JSON.parse(payload.toString('utf8'));
      received.push(message);
      const reply = Buffer.from(JSON.stringify({ id: message.id, value: 'successful' }));
      socket.write(Buffer.concat([Buffer.from([0x81, reply.length]), reply]));
    }
  });
  socket.on('error', () => {});
});
await new Promise((resolve, reject) => {
  desktop.once('error', (error) => reject(error.code === 'EADDRINUSE' ? new Error('Port 21992 is in use (desktop Paperlib is running?): quit it to run this test.') : error));
  desktop.listen(21992, '127.0.0.1', resolve);
});

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'paperlib-export-'));
const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + '/pdfs', password: 'paperlib-export-password' });
let browser;
try {
  await app.store.create({ title: 'Drought and cooling', authors: 'Ada Lin', year: '2025', doi: '10.1000/cooling' });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  assert.equal((await context.request.post(origin + '/api/session', { headers: { Origin: origin }, data: { username: 'admin', password: 'paperlib-export-password' } })).status(), 200);
  const page = await context.newPage(), errors = [], blocked = [];
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (/Content Security Policy|connect-src/i.test(message.text())) blocked.push(message.text()); });
  await page.goto(origin + '/');
  await page.locator('#top-command-menu > summary').click();
  await page.locator('#desktop-paperlib-button').click();
  await page.getByText('Added 1 paper to desktop Paperlib').first().waitFor();
  assert.deepEqual(blocked, [], 'the security policy lets the page reach desktop Paperlib');
  assert.equal(received.length, 1);
  assert.match(JSON.stringify(received[0]), /Drought and cooling/);
  assert.deepEqual(errors, []);
  console.log('PAPERLIB EXPORT BROWSER PASSED');
} finally {
  await browser?.close();
  await new Promise((resolve) => app.server.close(resolve));
  await new Promise((resolve) => desktop.close(resolve));
  await fs.rm(dir, { recursive: true, force: true });
}

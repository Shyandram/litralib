import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReaderServer } from '../server.mjs';
test('Standalone reader serves its UI and local PDF.js, with no upload API or checkout file access', async () => {
  const server = createReaderServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const page = await fetch(base);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Stay with/);
    assert.match(
      page.headers.get('content-security-policy'),
      /connect-src 'self'/,
    );
    for (const asset of [
      '/app.mjs',
      '/store.mjs',
      '/style.css',
      '/vendor/pdf.min.mjs',
      '/vendor/pdf.worker.min.mjs',
      '/vendor/pdf_viewer.mjs',
    ])
      assert.equal((await fetch(base + asset)).status, 200, asset);
    assert.equal(
      (
        await fetch(base + '/api/papers/upload', {
          method: 'POST',
          body: 'PDF bytes',
        })
      ).status,
      405,
    );
    for (const forbidden of [
      '/server.mjs',
      '/%2e%2e%2fpackage.json',
      '/vendor/%2e%2e%2f%2e%2e%2fsrc/server.mjs',
    ])
      assert.equal((await fetch(base + forbidden)).status, 404, forbidden);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

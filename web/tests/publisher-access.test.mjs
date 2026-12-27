import test from 'node:test';
import assert from 'node:assert/strict';
import { publisherUrl, publisherTarget } from '../src/publisher-reader.mjs';
import { PublisherAccess } from '../src/publisher-access.mjs';
import { AgentTokens } from '../src/agent-tokens.mjs';

const url = 'https://ieeexplore.ieee.org/document/12345678';
test('publisher targets accept only canonical article pages, upgrading DOI redirects to HTTPS', async () => {
  for (const bad of [url.replace('ieee.org', 'ieee.org.example.com'), 'https://example.com/document/123', 'https://localhost/a', 'https://dl.acm.org/login', url.replace('https://','https://test@'), url + '/extra', url.replace('.org/', '.org:9999/')])
    assert.equal(publisherUrl(bad), '');
  assert.equal(publisherUrl('http://link.springer.com/10.1007/example_3'), 'https://link.springer.com/chapter/10.1007/example_3');
  assert.equal(publisherUrl('https://link.springer.com/10.1007/example'), 'https://link.springer.com/article/10.1007/example');
  assert.equal(publisherUrl(url + '/?session=private'), url);
  assert.equal(await publisherTarget({ doi: '10.1234/forest' }, undefined, async target => {
    assert.equal(target.href, 'https://doi.org/10.1234/forest');
    return { destroy() {}, statusCode: 302, headers: { location: url.replace('https:', 'http:') } };
  }), url);
});

test('publisher reader coalesces requests, extracts once, cleans up and separates editions', async () => {
  let downloads = 0, extracts = 0, temporary;
  const access = new PublisherAccess({}, {
    resolve: () => url,
    download: async () => { downloads++; return { type: 'application/pdf', bytes: Buffer.from('%PDF-example') }; },
    extract: async filename => { temporary = filename; extracts++; return { pages: ['Forest study', 'Rainfall'] }; },
  });
  const paper = { id: 'one', doi: '10.1234/forest' };
  const [first, second] = await Promise.all([access.read(paper, 1), access.read(paper, 2)]);
  assert.equal(first.text, 'Forest study');
  assert.equal(second.text, 'Rainfall');
  assert.equal(extracts, 1);
  assert.equal(downloads, 1);
  await assert.rejects((await import('node:fs/promises')).access(temporary));
  await assert.rejects(access.read(paper, 3), { status: 400 });
  await access.get({ ...paper, doi: '10.1234/rainfall' });
  assert.equal(downloads, 2);
});

test('publisher reading cannot be granted to members or without library access', async () => {
  const tokens = new AgentTokens({});
  await assert.rejects(tokens.create({ role: 'user' }, { name: 'Sample', scopes: ['library:read','publisher:read'] }), { status: 403 });
  await assert.rejects(tokens.create({ role: 'admin' }, { name: 'Sample', scopes: ['publisher:read'] }), { status: 403 });
});

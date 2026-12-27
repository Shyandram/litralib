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
  assert.equal(publisherUrl('https://link.springer.com/content/pdf/10.1007/example_3.pdf?session=private'), 'https://link.springer.com/chapter/10.1007/example_3');
  assert.equal(publisherUrl('https://www.nature.com/articles/forest.pdf'), 'https://www.nature.com/articles/forest');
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

test('publisher outages expire per host and never block an unrelated article', async () => {
  let now = 1000, downloads = 0;
  const access = new PublisherAccess({}, {
    resolve: paper => paper.url, now: () => now,
    download: async () => {
      if (!downloads++) throw Object.assign(new Error('Unavailable'), { status: 422, code: 'PUBLISHER_OUTAGE' });
      return { type: 'text/plain', bytes: Buffer.from('Forest study') };
    },
  });
  const first = { id: 'first', url: 'https://www.nature.com/articles/forest' };
  const second = { id: 'second', url: 'https://www.nature.com/articles/moon' };
  await assert.rejects(access.get(first), { code: 'PUBLISHER_OUTAGE', details: { url: first.url, retryAfterSeconds: 60 } });
  now += 59000;
  await assert.rejects(access.get(second), { code: 'PUBLISHER_OUTAGE', details: { url: second.url, retryAfterSeconds: 1 } });
  assert.equal((await access.read({ id: 'third', url }, 1)).text, 'Forest study');
  assert.equal(downloads, 2);
  now += 1000;
  assert.equal((await access.get(second)).url, second.url);
  assert.equal(downloads, 3);
});

test('an explicit human verification screen terminates browser polling immediately', async () => {
  const { PublisherBrowser } = await import('../src/publisher-reader.mjs');
  const { runInNewContext } = await import('node:vm');
  const browser = new PublisherBrowser({});
  const target = publisherUrl('https://www.sciencedirect.com/science/article/abs/pii/S012345678900001X?session=private');
  assert.equal(target, 'https://www.sciencedirect.com/science/article/pii/S012345678900001X');
  browser.start = browser.command = async () => {};
  let polls = 0;
  browser.js = async script => {
    polls++;
    return runInNewContext('(function(){' + script + '})()', {
      document: { title: 'Are you a robot?', body: { innerText: 'Please complete the captcha challenge' } },
      location: { href: target },
    });
  };
  assert.deepEqual(await browser.read(target), { error: 428 });
  assert.equal(polls, 1);
});

test('ScienceDirect requests only the matching official body with API access', async () => {
  const { Readable } = await import('node:stream');
  const { elsevierArticle } = await import('../src/elsevier-article.mjs');
  const target = 'https://www.sciencedirect.com/science/article/pii/S012345678900001X';
  const key = 'test-only';
  const signal = new AbortController().signal;
  const article = '<originalText><article><body><para>' + 'Forest study. '.repeat(250) + '</para></body></article></originalText>';
  const xml = '<full-text-retrieval-response><coredata><pii>S0123-4567(89)00001-X</pii><abstract>Summary</abstract></coredata>' + article + '</full-text-retrieval-response>';
  let requests = 0;
  const mock = (data, statusCode = 200) => async (endpoint, { headers }) => {
    requests++;
    assert.equal(endpoint.href, 'https://api.elsevier.com/content/article/pii/S012345678900001X?view=FULL');
    assert.deepEqual(headers, { Accept: 'text/xml', 'X-ELS-APIKey': key });
    return Object.assign(Readable.from([Buffer.from(data)]), { statusCode, headers: { 'content-type': 'text/xml; charset=utf-8', location: url } });
  };
  assert.equal(await elsevierArticle(url, key, signal, mock(xml)), null);
  assert.equal(await elsevierArticle(target, '', signal, mock(xml)), null);
  assert.equal(requests, 0);
  assert.equal(await elsevierArticle(target, key, signal, mock(xml, 302)), null);
  assert.equal(requests, 1);
  for (const invalid of [xml.replace(article, ''), xml.replace('00001', '00002'), '<html>Sign in</html>', '<!DOCTYPE article>' + xml, xml.slice(0, -5)]) {
    assert.equal(await elsevierArticle(target, key, signal, mock(invalid)), null);
  }
  const access = new PublisherAccess({ elsevierApiKey: key }, {
    api: (...args) => elsevierArticle(...args, mock(xml)),
    download: () => assert.fail('A verified body needs no browser'),
  });
  const page = await access.read({ id: 'forest', url: target }, 1);
  assert.equal(page.format, 'xml');
  assert.equal(page.text, 'Forest study. '.repeat(250).trim());
  const fallback = new PublisherAccess({ elsevierApiKey: key }, {
    api: (...args) => elsevierArticle(...args, mock(xml, 403)),
    download: async () => ({ type: 'text/plain', bytes: Buffer.from('Verified browser article') }),
  });
  assert.equal((await fallback.read({ id: 'forest', url: target }, 1)).text, 'Verified browser article');
});

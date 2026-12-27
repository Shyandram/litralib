import test from 'node:test';
import assert from 'node:assert/strict';
import { institutionalSettings, publisherLinks, publisherReference } from '../public/publisher-links.js';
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
  const target = 'https://www.nature.com/articles/forest';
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

test('explicit refusals stop at once and a persistent waiting screen has a short limit', async () => {
  const { PublisherBrowser } = await import('../src/publisher-reader.mjs');
  const { runInNewContext } = await import('node:vm');
  const target = 'https://dl.acm.org/doi/10.1145/1234567';
  await Promise.all([
    ['Access denied', 200, 403, 1], ['Forbidden', 403, 403, 1], ['Request rejected', 418, 403, 1],
    ['Verify you are human', 403, 428, 1], ['Just a moment...', 403, 428, 4],
  ].map(async ([title, status, error, limit]) => {
    const browser = new PublisherBrowser({});
    browser.start = browser.command = async () => {};
    let polls = 0;
    browser.js = async script => {
      polls++;
      assert.ok(polls <= limit);
      return runInNewContext('(function(){' + script + '})()', {
        document: { title, body: { innerText: '' } }, location: new URL(target),
        performance: { getEntriesByType: () => [{ responseStatus: status }] },
      });
    };
    assert.deepEqual(await browser.read(target), { error });
    assert.equal(polls, limit);
  }));
});

test('browser links use normalized public data without exposing service credentials', () => {
  const settings = { openUrlResolver: 'https://library.example.org/openurl', libKeyId: '123456' };
  assert.deepEqual(institutionalSettings({ ...settings, elsevierApiKey: 'private', publisherSocket: 'local' }), settings);
  assert.deepEqual(institutionalSettings({ openUrlResolver: 'https://library.example.org/?token=private', libKeyId: 'bad' }), {});
  assert.deepEqual(publisherReference({ url: url + '?tracking=private' }), { doi: '', url });
  const openAthensDomain = 'CAMPUS.EXAMPLE.EDU';
  assert.deepEqual(publisherLinks({ url: url + '?session=private' }, { openAthensDomain }), {
    institutionUrl: 'https://go.openathens.net/redirector/campus.example.edu?url=' + encodeURIComponent(url),
  });
  for (const invalid of ['host/path', 'example.edu?token=private', 'private@example.edu', '127.0.0.1', '.domain.edu']) {
    assert.deepEqual(institutionalSettings({ openAthensDomain: invalid }), {});
  }
  assert.deepEqual(publisherLinks({ url: 'https://example.com/' }, { openAthensDomain }), {});
  const acm = 'https://dl.acm.org/doi/10.1145/1234567';
  assert.deepEqual(publisherReference({ url: acm + '?secret=private' }), { doi: '10.1145/1234567', url: acm });
  assert.deepEqual(publisherReference({ doi: '10.1145/999', url: acm }), { doi: '10.1145/999', url: '' });
  assert.equal(publisherReference({ url: 'https://example.org/document/123' }), null);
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
    download: () => assert.fail('A missing entitlement must not start a website request'),
  });
  await assert.rejects(fallback.read({ id: 'forest', url: target }, 1),
    { code: 'PUBLISHER_BROWSER_REQUIRED', details: { url: target } });
});

test('institution links use only a validated DOI and the configured public resolver', () => {
  const config = { openUrlResolver: 'https://library.example.com/find?', libKeyId: '123456' };
  const paper = { doi: '10.5555/forest:a+b/part', url: 'https://example.com/?session=private', note: 'private' };
  const links = publisherLinks(paper, config);
  const library = new URL(links.libraryUrl);
  assert.equal(library.origin + library.pathname, 'https://library.example.com/find');
  assert.deepEqual(Object.fromEntries(library.searchParams), {
    url_ver: 'Z39.88-2004', rft_id: 'info:doi/' + paper.doi, 'rft.genre': 'article', rfr_id: 'info:sid/LitraLib',
  });
  assert.equal(links.libKeyUrl, 'https://libkey.io/libraries/123456/10.5555/forest%3Aa%2Bb/part');
  for (const openUrlResolver of ['bad', 'http://example.com', 'https://test@example.com', 'https://example.com/?ticket=private', 'https://example.com/#fragment']) {
    assert.deepEqual(publisherLinks(paper, { openUrlResolver, libKeyId: '12/../3' }), {});
  }
  assert.deepEqual(publisherLinks(paper, {}), {});
  assert.deepEqual(publisherLinks({ doi: '10.5555/forest?private=1' }, config), {});
});

test('ScienceDirect without API entitlement gives a human link without starting Firefox', async () => {
  const { PublisherBrowser } = await import('../src/publisher-reader.mjs');
  const target = publisherUrl('https://www.sciencedirect.com/science/article/abs/pii/S012345678900001X?session=private');
  assert.equal(target, 'https://www.sciencedirect.com/science/article/pii/S012345678900001X');
  const browser = new PublisherBrowser({});
  browser.start = () => assert.fail('No browser');
  assert.deepEqual(await browser.read(target), { error: 428 });
  let resolutions = 0, now = 0;
  const config = { openUrlResolver: 'https://library.example.com/find', libKeyId: '123456' };
  const access = new PublisherAccess(config, {
    now: () => now, resolve: () => { resolutions++; return target; },
    api: () => assert.fail('No API key'), download: () => assert.fail('No website request'),
  });
  const paper = { id: 'forest', doi: '10.1016/forest' };
  for (now of [0, 59000, 60000]) {
    await assert.rejects(access.read(paper, 1), {
      code: 'PUBLISHER_BROWSER_REQUIRED', status: 422, details: { url: target, ...publisherLinks(paper, config) },
    });
  }
  assert.equal(resolutions, 2);
  await assert.rejects(access.get({ ...paper, doi: '10.1016/river' }), { code: 'PUBLISHER_BROWSER_REQUIRED' });
  assert.equal(resolutions, 3);
});

test('the campus link remains available when DOI resolution fails', async () => {
  const paper = { id: 'one', doi: '10.5555/forest' };
  const config = { openUrlResolver: 'https://library.example.org/openurl' };
  for (const resolve of [async () => '', async () => { throw new Error('upstream details'); }]) {
    const access = new PublisherAccess(config, { resolve, download: () => assert.fail('No target') });
    await assert.rejects(access.get(paper), {
      code: 'PUBLISHER_UNAVAILABLE', details: { url: 'https://doi.org/10.5555/forest', ...publisherLinks(paper, config) },
    });
  }
});

test('coalesced failures share the same safe message and links', async () => {
  const access = new PublisherAccess({}, {
    resolve: () => url, download: async () => { throw new Error('local socket details'); },
  });
  const paper = { id: 'forest' };
  const failures = await Promise.allSettled([access.get(paper), access.get(paper)]);
  for (const { reason } of failures) {
    assert.equal(reason.code, 'PUBLISHER_UNAVAILABLE');
    assert.doesNotMatch(reason.message, /socket details/);
    assert.deepEqual(reason.details, { url });
  }
});

test('Springer and Nature exclude previews, unrelated PDFs and long abstracts', async () => {
  const { PublisherBrowser } = await import('../src/publisher-reader.mjs');
  const { runInNewContext } = await import('node:vm');
  const browser = new PublisherBrowser({});
  browser.start = browser.command = async () => {};
  const target = 'https://link.springer.com/article/10.1007/forest';
  const pdf = 'https://link.springer.com/content/pdf/10.1007%2Fforest.pdf';
  assert.equal(publisherUrl(pdf), target);
  assert.equal(publisherUrl(pdf.replace('%2F', '%2F..%2F')), '');
  let document, downloads = 0;
  browser.js = async (script, link) => {
    if (link) {
      downloads++;
      assert.equal(link, pdf);
      return Buffer.from('%PDF-sample').toString('base64');
    }
    return runInNewContext('(function(){' + script + '})()', {
      document, location: new URL(target), URL, performance: { getEntriesByType: () => [{ responseStatus: 200 }] },
    });
  };
  const section = title => ({
    dataset: { title }, innerText: title + '\n' + 'Methods and results. '.repeat(180),
    getClientRects: () => [1], querySelector: () => ({}),
  });
  const blocks = [section('Abstract'), section('References')];
  const meta = { content: pdf.replace('forest', 'river') };
  document = { title: 'Forest', body: { innerText: 'This is a preview of subscription content' },
    querySelector: () => meta, querySelectorAll: () => blocks };
  assert.equal(await browser.read(target), null);
  document.body.innerText = 'Forest';
  assert.equal(await browser.read(target), null);
  blocks.push(section('Introduction'));
  const body = await browser.read(target);
  assert.equal(body.bytes.toString(), blocks[2].innerText.trim());
  assert.equal(downloads, 0);
  meta.content = pdf;
  assert.equal((await browser.read(target)).type, 'application/pdf');
  assert.equal(downloads, 1);
});

test('URL-only records get institutional links on demand without changing the paper', async () => {
  const target = 'https://www.sciencedirect.com/science/article/pii/S012345678900001X';
  const paper = Object.freeze({ id: 'one', url: target + '?session=private', note: 'private' });
  const config = { libKeyId: '123456' };
  const calls = [];
  const metadata = async link => { calls.push(link); return { doi: '10.1016/forest' }; };
  const enabled = new PublisherAccess(config, { metadata });
  await assert.rejects(enabled.get(paper), {
    code: 'PUBLISHER_BROWSER_REQUIRED',
    details: { url: target, libKeyUrl: 'https://libkey.io/libraries/123456/10.1016/forest' },
  });
  const disabled = new PublisherAccess({}, { metadata });
  await assert.rejects(disabled.get(paper), { details: { url: target } });
  const down = new PublisherAccess(config, { metadata() { throw new Error('Registry unavailable'); } });
  await assert.rejects(down.get(paper), { code: 'PUBLISHER_BROWSER_REQUIRED', details: { url: target } });
  assert.deepEqual(calls, [target]);
  assert.equal(paper.doi, undefined);
});

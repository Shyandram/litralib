import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { isPrivateAddress, pinnedMetadataFetch, scrapePaperUrl } from '../src/link-metadata.mjs';
const resolver = async () => [{address:'93.184.216.34',family:4}];

test('metadata rejects private and mapped IPv6 destinations', async () => {
  for (const address of ['127.0.0.1','::1','::ffff:7f00:1','::ffff:127.0.0.1','fc00::1','fe80::1','192.168.0.1']) {
    assert.equal(isPrivateAddress(address),true,address);
    await assert.rejects(scrapePaperUrl('https://paper.example', {resolver:async()=>[{address,family:address.includes(':')?6:4}]}),{code:'PRIVATE_URL_BLOCKED'});
  }
});

test('metadata sockets use validated DNS addresses while retaining the original TLS hostname', async () => {
  let lookups=0;
  const response=await pinnedMetadataFetch('https://paper.example/page', {resolver:async()=>{lookups++;return resolver();}, requestImpl:(url,options,callback)=>{
    assert.equal(url.hostname,'paper.example'); assert.equal(options.agent,false);
    options.lookup('paper.example',{},(error,address,family)=>{assert.equal(error,null);assert.equal(address,'93.184.216.34');assert.equal(family,4);});
    options.lookup('paper.example',{all:true},(error,addresses)=>{assert.deepEqual(addresses,[{address:'93.184.216.34',family:4}]);});
    const req=new EventEmitter(); req.end=()=>{const res=new PassThrough();res.statusCode=200;res.headers={'content-type':'text/html'};callback(res);res.end('<title>Pinned</title>');};return req;
  }});
  assert.equal(lookups,1); assert.equal(await response.text(),'<title>Pinned</title>');
});

test('a redirect to a private address is blocked and the previous body is cancelled', async () => {
  let cancelled=false;
  await assert.rejects(scrapePaperUrl('https://paper.example', {resolver:async host=>host==='internal.example'?[{address:'127.0.0.1',family:4}]:resolver(),fetcher:async()=>new Response(new ReadableStream({cancel(){cancelled=true;}}),{status:302,headers:{location:'http://internal.example'}})}),{code:'PRIVATE_URL_BLOCKED'});
  assert.equal(cancelled,true);
});

test('a public preflight cannot authorize a later private DNS answer', async () => {
  let lookups=0;
  await assert.rejects(scrapePaperUrl('https://rebinding.example', {resolver:async()=>{
    lookups++;
    return [{address:lookups===1?'93.184.216.34':'127.0.0.1',family:4}];
  }}),{code:'PRIVATE_URL_BLOCKED'});
  assert.equal(lookups,2);
});

test('oversized metadata bodies are cancelled before parsing', async () => {
  let cancelled=false;
  await assert.rejects(scrapePaperUrl('https://paper.example',{resolver,maximumBytes:10,fetcher:async()=>new Response(new ReadableStream({
    start(controller){controller.enqueue(new Uint8Array(11));}, cancel(){cancelled=true;}
  }),{headers:{'content-type':'text/html'}})}),{code:'PAGE_TOO_LARGE'});
  assert.equal(cancelled,true);
});

test('the metadata deadline covers stalled DNS, headers and response bodies', async () => {
  // AbortSignal.timeout is unref'd; keep the test alive while simulating hung transports.
  const keepAlive=setTimeout(()=>{},2000);
  try {
    for (const options of [
      {resolver:()=>new Promise(()=>{})},
      {resolver,fetcher:()=>new Promise(()=>{})},
      {resolver,fetcher:async()=>new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('<title>partial'));}}),{headers:{'content-type':'text/html'}})},
    ]) await assert.rejects(scrapePaperUrl('https://paper.example',{...options,timeoutMs:30}),{code:'LINK_SCRAPE_TIMEOUT'});
  } finally {clearTimeout(keepAlive);}
});

test('a ScienceDirect link or redirect uses registry metadata without fetching the website', async () => {
  const target = 'https://www.sciencedirect.com/science/article/pii/S012345678900001X';
  const paper = { doi: '10.1016/forest', title: 'Autumn canopy study', url: target };
  const calls = [];
  const fetcher = async url => {
    calls.push(url.hostname);
    return new Response(null, { status: 302, headers: { location: target } });
  };
  await assert.rejects(scrapePaperUrl(target, { resolver, fetcher }), { code: 'PAPER_ACCESS_BLOCKED' });
  assert.deepEqual(calls, []);
  const options = { resolver, fetcher, publisherMetadata: async href => href === target ? paper : null };
  assert.deepEqual(await scrapePaperUrl(target, options), paper);
  assert.deepEqual(await scrapePaperUrl('https://example.org/article', options), paper);
  assert.deepEqual(calls, ['example.org']);
});

test('a registry import requires the DOI or PII and canonical publisher URL to agree', async () => {
  const { publisherMetadata } = await import('../src/metadata-plugins.mjs');
  const pii = 'S012345678900002X';
  const target = 'https://www.sciencedirect.com/science/article/pii/' + pii;
  const input = target + '/pdfft?ticket=private';
  const record = { title: ['A forest study'], DOI: '10.1016/forest', 'alternative-id': [pii],
    resource: { primary: { URL: 'https://linkinghub.elsevier.com/retrieve/pii/' + pii } } };
  const settings = { enabled: true };
  const mock = (item, total = 1) => async (url, init) => {
    const endpoint = new URL(url);
    assert.equal(endpoint.origin + endpoint.pathname, 'https://api.crossref.org/works');
    assert.deepEqual(Object.fromEntries(endpoint.searchParams), { filter: 'alternative-id:' + pii, rows: '2' });
    assert.equal(init.redirect, 'error');
    return { message: { 'total-results': total, items: [item] } };
  };
  assert.equal(await publisherMetadata({ enabled: false }, input, () => assert.fail('Disabled')), null);
  assert.equal(await publisherMetadata(settings, 'https://example.com/' + pii, () => assert.fail('Wrong host')), null);
  assert.equal(await publisherMetadata(settings, input, mock(record, 2)), null);
  assert.equal(await publisherMetadata(settings, input, mock({ ...record, 'alternative-id': ['other'] })), null);
  assert.equal(await publisherMetadata(settings, input, mock({ ...record, resource: {} })), null);
  const match = await publisherMetadata(settings, input, mock(record));
  assert.equal(match.doi, record.DOI);
  assert.equal(match.url, target);
  match.title = 'Changed locally';
  assert.equal((await publisherMetadata(settings, target, () => assert.fail('Missing cache'))).title, 'A forest study');
  for (const [url, DOI, landing] of [
    ['https://www.nature.com/articles/forest.pdf', '10.1038/forest', 'http://www.nature.com/articles/forest'],
    ['https://link.springer.com/content/pdf/10.1007/autumn.pdf', '10.1007/autumn', 'http://link.springer.com/10.1007/autumn'],
  ]) {
    const source = { title: ['Fictional article'], DOI, resource: { primary: { URL: landing } } };
    assert.equal(await publisherMetadata(settings, url, async () => ({ message: { ...source, DOI: '10.5555/other' } })), null);
    const result = await publisherMetadata(settings, url, async endpoint => {
      assert.equal(endpoint, 'https://api.crossref.org/works/' + encodeURIComponent(DOI));
      return { message: source };
    });
    assert.equal(result.doi, DOI);
  }
});

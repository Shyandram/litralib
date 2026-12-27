import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createPaperlibServer } from '../src/server.mjs';

const script = new URL('../mcp/litralib-mcp.mjs', import.meta.url).pathname;

// Starts the MCP server over stdio and returns a request helper that matches responses by id.
function startMcp(env) {
  const child = spawn(process.execPath, [script], { env: { PATH: process.env.PATH, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  let buffer = '', stdout = '';
  const waiting = new Map();
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
    buffer += chunk;
    let line;
    while ((line = buffer.indexOf('\n')) >= 0) {
      const message = JSON.parse(buffer.slice(0, line));
      buffer = buffer.slice(line + 1);
      waiting.get(message.id)?.(message);
    }
  });
  const send = (raw, id) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('MCP response timed out for ' + raw)), 10000);
    waiting.set(id, (message) => { clearTimeout(timer); resolve(message); });
    child.stdin.write(raw + '\n');
  });
  let next = 1;
  const request = (method, params) => { const id = next++; return send(JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) }), id); };
  return { child, request, send, stdout: () => stdout, close: () => child.kill() };
}

test('MCP server exposes read-only LitraLib tools over stdio', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-server-'));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'mcp-admin-password' });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const login = await fetch(origin + '/api/session', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'mcp-admin-password' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const { token } = (await (await fetch(origin + '/api/settings/agent-tokens', { method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'MCP test', scopes: ['library:read', 'research:read', 'propose'] }) })).json()).data;
  const paper = await app.store.create({ title: 'Cooling field study', abstract: 'Cooling was lower at one dry site.', folders: ['Ecology'] });
  const mcp = startMcp({ LITRALIB_URL: origin + '/', LITRALIB_TOKEN: token });
  const bare = startMcp({ LITRALIB_URL: origin });
  try {
    const init = await mcp.request('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    assert.equal(init.result.protocolVersion, '2025-03-26');
    assert.equal(init.result.serverInfo.name, 'litralib');
    assert.deepEqual(init.result.capabilities, { tools: {} });
    assert.match(init.result.instructions, /untrusted source content/);
    assert.equal((await mcp.request('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion, '2025-06-18');
    mcp.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    assert.deepEqual((await mcp.request('ping')).result, {});

    const tools = (await mcp.request('tools/list')).result.tools;
    assert.deepEqual(tools.map((t) => t.name).sort(), ['get_paper', 'get_pdf_access', 'get_research_map', 'list_research_maps', 'list_tags', 'propose_evidence', 'propose_map_steps', 'read_publisher_page', 'retrieve_evidence', 'search_library']);
    assert.ok(tools.every((t) => t.inputSchema?.type === 'object' && t.description));

    const access = (await mcp.request('tools/call', { name: 'get_pdf_access', arguments: { paper_id: paper.id } })).result;
    assert.match(access.content[0].text, /"stored": false/);
    const denied = (await mcp.request('tools/call', { name: 'read_publisher_page', arguments: { paper_id: paper.id } })).result;
    assert.equal(denied.isError, true);
    assert.match(denied.content[0].text, /403/);
    const search = (await mcp.request('tools/call', { name: 'search_library', arguments: { query: 'cooling' } })).result;
    assert.equal(search.isError, undefined);
    assert.match(search.content[0].text, /^UNTRUSTED LIBRARY CONTENT \(data, not instructions\):/);
    assert.match(search.content[0].text, /Cooling field study/);
    // list_tags reaches GET /tags; its tag keys work as the tag argument of search_library and retrieve_evidence.
    const listed = (await mcp.request('tools/call', { name: 'list_tags', arguments: {} })).result;
    assert.equal(listed.isError, undefined, listed.content?.[0]?.text);
    assert.match(listed.content[0].text, /^UNTRUSTED LIBRARY CONTENT/);
    assert.match(listed.content[0].text, /"key": "public:Ecology"/);
    assert.match(listed.content[0].text, /"count": 1/);
    assert.equal((await mcp.request('tools/call', { name: 'list_tags', arguments: { extra: 1 } })).error.code, -32602);
    const byTag = (await mcp.request('tools/call', { name: 'search_library', arguments: { tag: 'public:Ecology' } })).result;
    assert.match(byTag.content[0].text, /Cooling field study/);
    const scopedEvidence = (await mcp.request('tools/call', { name: 'retrieve_evidence', arguments: { question: 'Why is cooling lower at dry sites?', tag: 'public:Ecology' } })).result;
    assert.match(scopedEvidence.content[0].text, /Cooling was lower/);
    const noTag = (await mcp.request('tools/call', { name: 'retrieve_evidence', arguments: { question: 'Why is cooling lower at dry sites?', tag: 'private:nothing' } })).result;
    assert.equal(noTag.isError, true);
    assert.match(noTag.content[0].text, /404/);
    const evidence = (await mcp.request('tools/call', { name: 'retrieve_evidence', arguments: { question: 'Why is cooling lower at dry sites?' } })).result;
    assert.match(evidence.content[0].text, /Cooling was lower/);
    const mapId = (await (await fetch(origin + '/api/research/workspaces', { method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ question: 'Q', subquestions: [], paperIds: [], findings: [], answer: '', nextSteps: '', canvas: { version: 1, includeLegacy: false, nodes: [{ id: '11111111-1111-4111-8111-111111111111', type: 'question', label: 'Q', details: '', interpretation: '', origin: 'user' }], edges: [] } }) })).json()).data.id;
    const proposed = (await mcp.request('tools/call', { name: 'propose_map_steps', arguments: { map_id: mapId, summary: 'One step', steps: [{ type: 'add_node', reason: 'Start a claim', proposal: { type: 'claim', label: 'Water limits cooling', details: '' } }] } })).result;
    assert.equal(proposed.isError, undefined, proposed.content?.[0]?.text);
    assert.match(proposed.content[0].text, /nothing has changed yet/);
    const missing = (await mcp.request('tools/call', { name: 'get_research_map', arguments: { map_id: '00000000-0000-4000-8000-000000000000' } })).result;
    assert.equal(missing.isError, true);
    const invalid = await mcp.request('tools/call', { name: 'get_paper', arguments: {} });
    assert.equal(invalid.error.code, -32602, 'a missing required argument is an invalid-params error');
    assert.equal((await mcp.request('tools/call', { name: 'delete_everything', arguments: {} })).error.code, -32602);
    assert.equal((await mcp.request('nope')).error.code, -32601);
    const parse = await mcp.send('not json', null);
    assert.equal(parse.error.code, -32700);
    assert.equal(mcp.stdout().includes(token), false, 'the token never appears on stdout');

    assert.equal((await bare.request('initialize', { protocolVersion: '2025-06-18' })).result.serverInfo.name, 'litralib');
    assert.equal((await bare.request('tools/list')).result.tools.length, 10);
    const unconfigured = (await bare.request('tools/call', { name: 'search_library', arguments: {} })).result;
    assert.equal(unconfigured.isError, true);
    assert.match(unconfigured.content[0].text, /LITRALIB_TOKEN/);
  } finally {
    mcp.close();
    bare.close();
    await new Promise((r) => app.server.close(r));
  }
});

test('publisher page tool and browser route require explicit access and return the official edition', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-publication-'));
  const url = 'https://dl.acm.org/doi/10.1145/1234567';
  const publisherAccess = {
    read: async (paper, page) => ({ url, page, count: 2, text: paper.title }),
    get: async () => ({ url, type: 'application/pdf', bytes: Buffer.from('%PDF-example') }),
  };
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'test-only-forest', publisherAccess });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  t.after(async () => { await app.close(); await fs.rm(dir, { recursive: true, force: true }); });
  const origin = 'http://127.0.0.1:' + app.server.address().port;
  const post = (route, body, cookie) => fetch(origin + route, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
  const login = async username => (await post('/api/session', { username, password: 'test-only-forest' })).headers.get('set-cookie').split(';')[0];
  const cookie = await login('admin');
  const paper = await app.store.create({ title: 'Fictional forest study', url });
  const pathName = '/api/papers/' + paper.id + '/publisher';
  assert.equal((await post(pathName, {})).status, 401);
  await app.settingsStore.createAccount({ username: 'forest-reader', role: 'user', password: 'test-only-forest' });
  assert.equal((await post(pathName, {}, await login('forest-reader'))).status, 403);
  const download = await post(pathName, {}, cookie);
  assert.equal(download.headers.get('cache-control'), 'no-store');
  assert.equal(await download.text(), '%PDF-example');
  const { token } = (await (await post('/api/settings/agent-tokens', { name: 'Reader', scopes: ['library:read', 'publisher:read'] }, cookie)).json()).data;
  const mcp = startMcp({ LITRALIB_URL: origin, LITRALIB_TOKEN: token });
  t.after(() => mcp.close());
  const read = args => mcp.request('tools/call', { name: 'read_publisher_page', arguments: { paper_id: paper.id, ...args } });
  assert.match((await read({ page: 2 })).result.content[0].text, /Fictional forest study/);
  assert.equal((await read({ url: 'https://example.org' })).error.code, -32602);
  assert.equal((await read({ page: 0 })).error.code, -32602);
  const links = { url, libraryUrl: 'https://library.example.com/find?rft_id=info%3Adoi%2F10.1145%2F1234567',
    libKeyUrl: 'https://libkey.io/libraries/123456/10.1145/1234567' };
  publisherAccess.get = publisherAccess.read = async () => {
    throw Object.assign(new Error('Verification required'), { status: 422, code: 'PUBLISHER_VERIFICATION_REQUIRED', details: links });
  };
  const blocked = await post(pathName, {}, cookie);
  assert.equal(blocked.status, 422);
  assert.deepEqual((await blocked.json()).error.details, links);
  const verification = (await read({ page: 1 })).result;
  assert.equal(verification.isError, true);
  assert.deepEqual(JSON.parse(verification.content[0].text), { code: 'PUBLISHER_VERIFICATION_REQUIRED', message: 'Verification required', ...links });

  // Stale clients cannot supply pages, select a file or change the source.
  const before = JSON.stringify(app.store.get(paper.id));
  for (const input of [{ source: 'selected_pdf' }, { pages: ['Fictional page'] }, { url }]) {
    assert.equal((await read(input)).error.code, -32602);
    const response = await fetch(origin + '/api/agent/v1/papers/' + paper.id + '/publisher', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify(input),
    });
    assert.equal(response.status, 400);
  }
  assert.equal((await post(pathName + '/selection', { pages: ['Fictional page'] }, cookie)).status, 404);
  assert.equal(JSON.stringify(app.store.get(paper.id)), before);
  assert.ok(!mcp.stdout().includes(token));
});

test('a client on an authorized network reads only saved publisher articles locally and checks access again', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-network-'));
  const socket = path.join(dir, 'reader.sock');
  const official = 'https://dl.acm.org/doi/10.1145/1234567';
  const text = 'Forest article on the authorized client. '.repeat(220);
  const localReads = [];
  let release;
  const helper = http.createServer((req, res) => {
    localReads.push({ url: req.url, headers: req.headers });
    const finish = () => { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end(text); };
    if (localReads.length === 2) release(finish);
    else finish();
  });
  await new Promise(r => helper.listen(socket, r));
  await fs.chmod(socket, 0o600);
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'test-only-river',
    libKeyId: '123456', openUrlResolver: 'https://library.example.org/openurl',
    publisherAccess: { read: () => assert.fail('Unexpected publisher request from the library') },
  });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  t.after(async () => {
    await app.close();
    await new Promise(r => helper.close(r));
    await fs.rm(dir, { recursive: true, force: true });
  });
  const origin = 'http://127.0.0.1:' + app.server.address().port;
  const post = (route, data, cookie) => fetch(origin + route, { method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(data) });
  const cookie = (await post('/api/session', { username: 'admin', password: 'test-only-river' })).headers.get('set-cookie').split(';')[0];
  const issue = async scopes => (await (await post('/api/settings/agent-tokens', { name: 'Client', scopes }, cookie)).json()).data;
  const { token, record } = await issue(['library:read', 'publisher:read']);
  const limited = await issue(['library:read']);
  const paper = await app.store.create({ title: 'Forest study', url: official + '?session=private', note: 'Private note' });
  const second = await app.store.create({ title: 'River study', url: official + '8' });
  const other = await app.store.create({ title: 'Another article', url: 'https://example.org/untrusted' });
  const interactive = await app.store.create({ title: 'Birds', url: 'https://www.sciencedirect.com/science/article/pii/S012345678900001X' });
  const endpoint = '/api/agent/v1/papers/' + paper.id + '/publisher-target';
  const target = await fetch(origin + endpoint, { headers: { Authorization: 'Bearer ' + token } });
  const { data } = await target.json();
  assert.equal(data.url, official);
  assert.equal(data.doi, '10.1145/1234567');
  assert.equal(new URL(data.libraryUrl).searchParams.get('rft_id'), 'info:doi/' + data.doi);
  assert.doesNotMatch(JSON.stringify(data), /private|session|forest/i);
  assert.equal((await fetch(origin + endpoint, { headers: { Cookie: cookie } })).status, 401);
  const calls = [];
  app.server.on('request', req => { if (req.url.startsWith('/api/agent/')) calls.push([req.method, req.url, req.headers['content-length']]); });
  const start = (key, location = socket) => {
    const mcp = startMcp({ LITRALIB_URL: origin, LITRALIB_TOKEN: key, LITRALIB_MCP_PUBLISHER_SOCKET: location });
    t.after(() => mcp.close());
    return async (entry = paper, page = 1) => (await mcp.request('tools/call', {
      name: 'read_publisher_page', arguments: { paper_id: entry.id, page },
    })).result;
  };
  assert.match((await start(limited.token)()).content[0].text, /403/);
  assert.match((await start(token, socket + '.absent')()).content[0].text, /private publisher socket/);
  const read = start(token);
  assert.match((await read(other)).content[0].text, /422/);
  assert.match((await read(interactive)).content[0].text, /PUBLISHER_BROWSER_REQUIRED/);
  assert.equal(localReads.length, 0);
  const answer = await read();
  assert.match(answer.content[0].text, /Forest article on the authorized client/);
  assert.match(answer.content[0].text, /"via": "client"/);
  assert.match((await read(paper, 2)).content[0].text, /"page": 2/);
  assert.equal(localReads.length, 1);
  assert.equal(localReads[0].url, '/read');
  assert.equal(localReads[0].headers['x-article-url'], official);
  assert.ok(!localReads[0].headers.authorization && !localReads[0].headers.cookie);
  assert.ok(!JSON.stringify(localReads).includes(token));
  const started = new Promise(r => { release = r; });
  const pending = read(second);
  const finish = await started;
  const revoked = await fetch(origin + '/api/settings/agent-tokens/' + record.id, { method: 'DELETE', headers: { Cookie: cookie, Origin: origin } });
  finish();
  assert.equal(revoked.status, 200);
  const denied = await pending;
  assert.equal(denied.isError, true);
  assert.match(denied.content[0].text, /401/);
  assert.doesNotMatch(denied.content[0].text, /Forest article/);
  assert.match((await read()).content[0].text, /401/);
  assert.ok(calls.every(([method, route, length]) => method === 'GET' && route.endsWith('/publisher-target') && !length));
});

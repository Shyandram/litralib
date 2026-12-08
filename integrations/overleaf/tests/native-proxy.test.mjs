import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { createGateway } from '../native-proxy.mjs'

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}
async function close(server) {
  server.closeAllConnections?.()
  await new Promise(resolve => server.close(resolve))
}

test('native gateway preserves requests, routes realtime and tunnels websocket upgrades', async t => {
  const web = http.createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    res.setHeader('set-cookie', 'fixture=session; HttpOnly')
    res.end(JSON.stringify({ path: req.url, method: req.method, body: Buffer.concat(chunks).toString(), forwarded: req.headers['x-forwarded-for'] }))
  })
  const realtime = http.createServer((_req, res) => res.end('realtime polling'))
  realtime.on('upgrade', (_req, socket, head) => {
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: fixture\r\nConnection: Upgrade\r\n\r\n')
    if (head.length) socket.write(head)
    socket.on('error', () => {})
    socket.pipe(socket)
  })
  const gateway = createGateway({ webPort: await listen(web), realtimePort: await listen(realtime) })
  const port = await listen(gateway)
  t.after(async () => { await close(gateway); await close(web); await close(realtime) })
  const base = `http://127.0.0.1:${port}`
  const response = await fetch(`${base}/project/fixture?a=1`, { method: 'POST', body: 'source', headers: { 'x-forwarded-for': 'spoofed' } })
  assert.match(response.headers.get('set-cookie'), /fixture=session/)
  assert.deepEqual(await response.json(), { path: '/project/fixture?a=1', method: 'POST', body: 'source', forwarded: '127.0.0.1' })
  assert.equal(await (await fetch(`${base}/socket.io/?transport=polling`)).text(), 'realtime polling')
  await new Promise((resolve, reject) => {
    const req = http.request(`${base}/socket.io/fixture`, { headers: { connection: 'Upgrade', upgrade: 'fixture' } })
    req.on('error', reject)
    req.on('upgrade', (_res, socket) => {
      socket.on('error', reject)
      socket.once('data', data => { assert.equal(data.toString(), 'frame'); socket.destroy(); resolve() })
      socket.write('frame')
    })
    req.end()
  })
  await close(web)
  assert.equal((await fetch(`${base}/project/fixture`)).status, 502)
})

test('prefixed gateway keeps public traffic under Writer and preserves the path to native services', async t => {
  let webHits = 0;
  const web = http.createServer((req, res) => { webHits++; res.end(JSON.stringify({ path: req.url, host: req.headers['x-forwarded-host'], protocol: req.headers['x-forwarded-proto'] })); });
  const realtime = http.createServer((req, res) => res.end(req.url));
  const gateway = createGateway({ webPort: await listen(web), realtimePort: await listen(realtime), publicPath: '/writer/', publicOrigin: 'https://library.example' });
  const base = 'http://127.0.0.1:' + await listen(gateway);
  t.after(async () => { await close(gateway); await close(web); await close(realtime); });
  assert.equal((await fetch(base + '/project/private')).status, 404);
  assert.equal(webHits, 0);
  assert.deepEqual(await (await fetch(base + '/writer/project/x?a=1')).json(), { path: '/writer/project/x?a=1', host: 'library.example', protocol: 'https' });
  assert.equal(await (await fetch(base + '/writer/socket.io/1/?transport=polling')).text(), '/writer/socket.io/1/?transport=polling');
  const redirected = await fetch(base + '/writer?x=1', { redirect: 'manual' });
  assert.equal(redirected.status, 308);
  assert.equal(redirected.headers.get('location'), '/writer/?x=1');
  const before = webHits;
  assert.equal((await fetch(base + '/writer/%2e%2e/api/private')).status, 404);
  assert.equal(webHits, before);
});

test('production gateway blocks bootstrap/private routes and confines all project/download content', async t => {
  const web = http.createServer((req,res) => { res.setHeader('content-type', 'text/html'); res.setHeader('content-security-policy', "script-src 'unsafe-inline'"); res.end(req.url) })
  const gateway = createGateway({ webPort: await listen(web), publicPath: '/writer/', publicOrigin: 'https://library.example', production: true })
  const base = 'http://127.0.0.1:' + await listen(gateway)
  t.after(async () => { await close(gateway); await close(web) })
  for (const p of ['/register', '/REGISTER', '/%72egister', '/launchpad/register_admin', '/launchpad', '/internal/status', '/metrics', '/status', '/health_check', '/api/private', '/%256ceaunchpad', '/project/x%2Ffile/y']) {
    const response = await fetch(base + '/writer' + p)
    assert.equal(response.status, 404, p)
  }
  for (const p of ['/Project/123/file/456', '/project/123/build/a/output/evil.html', '/download/project/123/build/a/output/output.pdf', '/Project/123/doc/456/download', '/project/download/zip', '/PROJECT/%31%32%33/file/456']) {
    const response = await fetch(base + '/writer' + p)
    assert.equal(response.status, 200, p)
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
    assert.match(response.headers.get('content-security-policy'), /sandbox;/)
    assert.match(response.headers.get('content-security-policy'), /default-src 'none'/)
    assert.doesNotMatch(response.headers.get('content-security-policy'), /allow-scripts|allow-same-origin/)
  }
  for (const p of ['/login', '/project', '/project/owned', '/project/tags/my-tag', '/project/0123456789abcdef01234567', '/project/0123456789abcdef01234567/detached']) {
    const response = await fetch(base + '/writer' + p)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
    assert.doesNotMatch(response.headers.get('content-security-policy'), /sandbox/)
  }
})

test('production derives distinct client rate-limit addresses only from the trusted Cloudflare edge header', async t => {
  const web=http.createServer((req,res)=>res.end(req.headers['x-forwarded-for']))
  const gateway=createGateway({webPort:await listen(web),publicPath:'/writer/',publicOrigin:'https://library.example',production:true})
  const base='http://127.0.0.1:'+await listen(gateway)
  t.after(async()=>{await close(gateway);await close(web)})
  for(const address of ['192.0.2.1','2001:db8::2'])assert.equal(await(await fetch(base+'/writer/login',{headers:{'cf-connecting-ip':address,'x-forwarded-for':'203.0.113.99'}})).text(),address)
  assert.equal(await(await fetch(base+'/writer/login',{headers:{'cf-connecting-ip':'bad, 203.0.113.9','x-forwarded-for':'203.0.113.99'}})).text(),'127.0.0.1')
})

test('the gateway never passes the library session cookie on to Writer', async t => {
  const seen = []
  const web = http.createServer((req, res) => { seen.push(req.headers.cookie); res.end('ok') })
  const realtime = http.createServer((_req, res) => res.end('realtime'))
  const gateway = createGateway({ webPort: await listen(web), realtimePort: await listen(realtime) })
  const port = await listen(gateway)
  t.after(async () => { await close(gateway); await close(web); await close(realtime) })
  const send = cookie => fetch(`http://127.0.0.1:${port}/project`, { headers: { cookie } })
  await send('paperlib_session=library-token; litralib_writing.sid=writer; litralib_writer_sso=binding')
  await send('paperlib_session=library-token')
  await send('PAPERLIB_SESSION=x;litralib_writing.sid=w')
  assert.deepEqual(seen, ['litralib_writing.sid=writer; litralib_writer_sso=binding', undefined, 'litralib_writing.sid=w'])
})

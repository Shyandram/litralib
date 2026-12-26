import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createPaperlibServer} from '../src/server.mjs';

test('static assets revalidate without transferring unchanged bytes; APIs remain private',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'static-cache-'));
  const app=await createPaperlibServer({dataDir:dir,password:'cache-test-password'});
  t.after(async()=>{await app.close();await fs.rm(dir,{recursive:true,force:true});});
  app.config.publicDir=path.join(dir,'public');await fs.mkdir(app.config.publicDir);
  const filename=path.join(app.config.publicDir,'fixture.js');await fs.writeFile(filename,'export const value = 1;');
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${app.server.address().port}`;
  const first=await fetch(origin+'/fixture.js');assert.equal(first.status,200);const etag=first.headers.get('etag');assert.ok(etag);await first.text();
  const cached=await fetch(origin+'/fixture.js',{headers:{'If-None-Match':etag}});assert.equal(cached.status,304);assert.equal(await cached.text(),'');assert.equal(cached.headers.get('cache-control'),'no-cache');assert.ok(cached.headers.get('content-security-policy'));
  const head=await fetch(origin+'/fixture.js',{method:'HEAD'});assert.equal(head.status,200);assert.equal(await head.text(),'');assert.ok(Number(head.headers.get('content-length'))>0);
  await fs.writeFile(filename,'export const value = 22;');
  const changed=await fetch(origin+'/fixture.js',{headers:{'If-None-Match':etag}});assert.equal(changed.status,200);assert.notEqual(changed.headers.get('etag'),etag);assert.match(await changed.text(),/22/);
  const login=await fetch(origin+'/api/session',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:'cache-test-password'})});const cookie=login.headers.get('set-cookie').split(';')[0];await login.text();
  const api=await fetch(origin+'/api/papers',{headers:{Cookie:cookie,'If-None-Match':'*'}});assert.equal(api.status,200);assert.equal(api.headers.get('etag'),null);assert.equal(api.headers.get('cache-control'),'no-store');await api.text();
  const protectedAsset=await fetch(origin+'/reader/index.html',{redirect:'manual',headers:{'If-None-Match':'*'}});assert.equal(protectedAsset.status,303);
});

test('large static text negotiates gzip, including HEAD and cache revalidation', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'static-encoding-'));
  const app = await createPaperlibServer({ dataDir: dir, password: 'cache-test-password' });
  t.after(async () => { await app.close(); await fs.rm(dir, { recursive: true, force: true }); });
  app.config.publicDir = path.join(dir, 'public');
  await fs.mkdir(app.config.publicDir);
  const css = '.example { color: blue; }\n'.repeat(100);
  await fs.writeFile(path.join(app.config.publicDir, 'theme.css'), css);
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${app.server.address().port}/theme.css`;
  const get = (encoding, method = 'GET', extra = {}) =>
    fetch(url, { method, headers: { 'Accept-Encoding': encoding, ...extra } });
  const first = await get('br, GZip;q=0.8');
  assert.equal(first.headers.get('content-encoding'), 'gzip');
  assert.equal(first.headers.get('vary'), 'Accept-Encoding');
  assert.equal(await first.text(), css);
  const head = await get('gzip', 'HEAD');
  assert.equal(head.headers.get('content-encoding'), 'gzip');
  assert.equal(head.headers.get('content-length'), null);
  assert.equal(await head.text(), '');
  const plain = await get('*;q=1, gzip;q=0');
  assert.equal(plain.headers.get('content-encoding'), null);
  assert.equal(plain.headers.get('vary'), 'Accept-Encoding');
  assert.equal(Number(plain.headers.get('content-length')), Buffer.byteLength(css));
  assert.equal(await plain.text(), css);
  const cached = await get('gzip', 'GET', { 'If-None-Match': first.headers.get('etag') });
  assert.equal(cached.status, 304);
  assert.equal(cached.headers.get('vary'), 'Accept-Encoding');
});

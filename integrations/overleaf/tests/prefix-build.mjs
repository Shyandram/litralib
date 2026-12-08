// Requires the pinned upstream dependency installation and Node/PnP runtime.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import { publicUrl, routePath } from '../module/public-path.mjs';
const upstream = fileURLToPath(new URL('../../../../overleaf-writing-upstream/', import.meta.url));
const requireUpstream = createRequire(path.join(upstream, 'services/web/package.json'));
const babel = requireUpstream('@babel/core');
const pug = requireUpstream('pug');
const requirePreset = createRequire(requireUpstream.resolve('@babel/preset-env'));
const plugin = fileURLToPath(new URL('../module/public-path-babel.cjs', import.meta.url));
const requireHere = createRequire(import.meta.url);
const pugPlugin = requireHere('../module/public-path-pug.cjs');
const webRoot = path.join(upstream, 'services/web');
function compile(source, extra = {}) {
  return babel.transformSync(source, { filename: path.join(webRoot, 'frontend/js/prefix-fixture.jsx'), configFile: false, babelrc: false, plugins: [[plugin, { webRoot }], requirePreset.resolve('@babel/plugin-transform-modules-commonjs')], parserOpts: { plugins: ['jsx', 'typescript'] }, ...extra }).code;
}
test('native browser URL boundaries are mapped without touching source paths or payloads', () => {
  const output = compile(`
    fetch('/project/x'); window.fetch('/litralib/config');
    const xhr = {}; xhr.open = (method, url) => calls.push(url); xhr.open('POST', '/project/x/compile');
    window.location.assign('/project');
    window.history.pushState(null, '', '/project/owned');
    window.history.replaceState(null, '', window.location.pathname + '?share=1');
    calls.push(new URL('/login', 'https://site.example').pathname);
    calls.push(window.location.pathname);
    calls.push({path:'/main.tex', body:'/project is text'}.path);
    model.fetch('/main.tex');
  `);
  const calls = [];
  const helpers = { publicUrl: value => publicUrl('/writer/', value), routePath: value => routePath('/writer/', value) };
  vm.runInNewContext(output, { require: () => helpers, URL, calls, fetch: value => calls.push(value), window: { history: { pushState: (_state, _unused, url) => calls.push(url), replaceState: (_state, _unused, url) => calls.push(url) }, fetch: value => calls.push(value), location: { pathname: '/writer/project/x', assign: value => calls.push(value) } }, model: { fetch: value => calls.push(value) } });
  assert.deepEqual(calls, ['/writer/project/x', '/writer/litralib/config', '/writer/project/x/compile', '/writer/project', '/writer/project/owned', '/writer/project/x?share=1', '/writer/login', '/project/x', '/main.tex', '/main.tex']);
});
test('build mapping preserves webpack worker constructors and maps JSX resources', () => {
  const output = compile(`const worker = new Worker(new URL('./worker.ts', import.meta.url)); const view = <a href="/project"><img src={imageUrl} /></a>;`, { plugins: [[plugin, { webRoot }]] });
  assert.match(output, /new URL\(['"]\.\/worker\.ts['"], import\.meta\.url\)/);
  assert.match(output, /href=\{_writerPublicUrl\(['"]\/project['"]\)\}/);
  assert.match(output, /src=\{_writerPublicUrl\(imageUrl\)\}/);
});
test('Pug resources/forms are prefix-aware and non-app renderers keep legacy behavior', () => {
  const source = 'doctype html\nhtml\n  head\n    script(src="/js/app.js")\n  body\n    a(href="/project") Projects\n    a(href="https://library.example/") Library\n    form(action="/login")\n      img(src="/brand/icon.png")';
  const html = pug.render(source, { plugins: [pugPlugin], writerBasePath: '/writer/', writerPublicUrl: value => publicUrl('/writer/', value) });
  assert.match(html, /data-writer-base-path="\/writer\/"/);
  for (const target of ['js/app.js', 'project', 'login', 'brand/icon.png']) assert.ok(html.includes('/writer/' + target));
  assert.ok(html.includes('href="https://library.example/"'));
  assert.doesNotThrow(() => pug.render(source, { plugins: [pugPlugin] }));
});

test('native mount scopes redirects and makes user file responses inert without changing private endpoints', async t => {
  const express = requireUpstream('express');
  const { configurePublicPath } = await import('../module/public-path-server.mjs');
  const app = express();
  const mount = configurePublicPath(app, { publicPath: '/writer/', cookiePath: '/writer/' });
  app.get('/internal/health', (_req, res) => res.send('private healthy'));
  const router = express.Router();
  router.get('/login', (_req, res) => res.redirect('/project'));
  router.get('/project/id/build/b/output/html', (_req, res) => res.type('html').send('<script>bad()</script>'));
  router.get('/download/project/id/build/b/output/html', (_req, res) => res.type('html').send('<script>bad()</script>'));
  router.get('/project/id/file/html', (_req, res) => res.type('html').send('<script>bad()</script>'));
  router.get('/project/id/user/u/build/b/output/output.pdf', (_req, res) => res.type('pdf').send('synthetic PDF'));
  app.use(mount, router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  assert.equal((await fetch(origin + '/login')).status, 404);
  assert.equal((await fetch(origin + '/writer/login', { redirect: 'manual' })).headers.get('location'), '/writer/project');
  assert.equal(await (await fetch(origin + '/internal/health')).text(), 'private healthy');
  for (const file of ['/project/id/file/html', '/Project/id/file/html', '/project/id/build/b/output/html', '/download/project/id/build/b/output/html']) {
    const html = await fetch(origin + '/writer' + file);
    assert.equal(html.headers.get('x-content-type-options'), 'nosniff', file);
    assert.match(html.headers.get('content-security-policy'), /^sandbox;/, file);
    assert.match(html.headers.get('content-disposition'), /^attachment/, file);
  }
  const pdf = await fetch(origin + '/writer/project/id/user/u/build/b/output/output.pdf');
  assert.match(pdf.headers.get('content-type'), /^application\/pdf(?:;|$)/);
  assert.match(pdf.headers.get('content-security-policy'), /^sandbox;/);
  assert.doesNotMatch(pdf.headers.get('content-disposition') || '', /^attachment/);
});

test('native SSO callback credentials are captured privately and removed before later request logging',async()=>{
  const express=requireUpstream('express'),{configurePublicPath}=await import('../module/public-path-server.mjs'),app=express()
  configurePublicPath(app,{publicPath:'/writer/',cookiePath:'/writer/',litralibSsoEnabled:true})
  app.get('/writer/litralib/sso',(req,res)=>res.json({code:req.litralibSsoCallback.code==='b'.repeat(43),binding:req.litralibSsoCallback.binding==='c'.repeat(43),next:req.litralibSsoCallback.next,url:req.url,original:req.originalUrl,query:req.query,enumerable:Object.keys(req).includes('litralibSsoCallback')}))
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve))
  try{const response=await fetch('http://127.0.0.1:'+server.address().port+'/writer/litralib/sso?code='+'b'.repeat(43)+'&next=%2Fwriter%2Fproject',{headers:{Cookie:'litralib_writer_sso='+'c'.repeat(43)}});assert.deepEqual(await response.json(),{code:true,binding:true,next:'/writer/project',url:'/writer/litralib/sso',original:'/writer/litralib/sso',query:{},enumerable:false})}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
})

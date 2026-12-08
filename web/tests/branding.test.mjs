import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {test} from 'node:test';

test('LitraLib branding keeps installation identity, routes and legacy integration compatible', async()=>{
  const manifest=JSON.parse(await fs.readFile(new URL('../public/manifest.webmanifest',import.meta.url)));
  assert.equal(manifest.name,'LitraLib Research Workspace');
  assert.equal(manifest.short_name,'LitraLib');
  assert.equal(manifest.start_url,'/');
  assert.equal(manifest.scope,'/');
  const icon=await fs.readFile(new URL('../public'+manifest.icons[0].src,import.meta.url));
  assert.equal(icon.subarray(1,4).toString(),'PNG');
  const markup=await fs.readFile(new URL('../public/index.html',import.meta.url),'utf8');
  assert.match(markup,/apple-mobile-web-app-title" content="LitraLib"/);
  assert.match(markup,/originally based on Paperlib/);
  assert.match(markup,/Export all to Paperlib/);
  assert.doesNotMatch(markup,/\/brand\/litra-icon\.png/);
  for(const size of [32,180,192,512]) {
    const png=await fs.readFile(new URL(`../public/brand/litralib-bookmark-v1-${size}.png`,import.meta.url));
    assert.equal(png.readUInt32BE(16),size);
    assert.equal(png.readUInt32BE(20),size);
  }
  assert.match(markup,/sizes="180x180" href="\/brand\/litralib-bookmark-v1-180\.png"/);
  const capture=await fs.readFile(new URL('../public/safari-capture.js',import.meta.url),'utf8');
  assert.match(capture,/paperlibCapture/);
});

test('LitraLib extension download includes scripts, styles and icons matching source manifest', async()=>{
  const archive=new URL('../public/downloads/litralib-chrome-extension-v1.2.0.zip',import.meta.url);
  const manifest=JSON.parse(execFileSync('unzip',['-p',archive.pathname,'manifest.json'],{encoding:'utf8'}));
  assert.equal(manifest.name,'LitraLib Web Capture');
  assert.equal(manifest.version,'1.2.0');
  assert.deepEqual(manifest.permissions,['activeTab','scripting','storage']);
  assert.equal(Object.hasOwn(manifest,'host_permissions'),false);
  const entries=execFileSync('unzip',['-Z1',archive.pathname],{encoding:'utf8'}).split('\n');
  for(const file of ['manifest.json','popup.html','popup.js','popup.css','options.html','options.js','options.css','capture-utils.js','server-settings.js',...Object.values(manifest.icons)]) {
    assert.ok(entries.includes(file),file+' missing from download');
    assert.deepEqual(execFileSync('unzip',['-p',archive.pathname,file]),await fs.readFile(new URL('../../browser-extension/'+file,import.meta.url)),file+' differs from source');
  }
  for(const[size,file]of Object.entries(manifest.icons)) {
    const png=execFileSync('unzip',['-p',archive.pathname,file]);
    const source=await fs.readFile(new URL('../../browser-extension/'+file,import.meta.url));
    assert.deepEqual(png,source);
    assert.equal(png.readUInt32BE(16),Number(size));
  }
});

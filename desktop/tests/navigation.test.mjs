import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { installNavigation } from '../navigation.mjs';
class Contents extends EventEmitter { setWindowOpenHandler(handler) { this.open = handler; } }
test('Research and reader windows share the sandboxed account session; external links use the browser', () => {
  const contents = new Contents(), links = [], origin = 'http://127.0.0.1:3211';
  installNavigation(contents, { origin, openExternal: url => links.push(url) });
  for (const pathname of ['/research.html', '/reader/']) {
    const result = contents.open({ url: origin + pathname });
    assert.equal(result.action, 'allow');
    assert.deepEqual(result.overrideBrowserWindowOptions.webPreferences, { nodeIntegration: false, contextIsolation: true, sandbox: true, partition: 'persist:litralib-reader' });
  }
  assert.equal(contents.open({ url: 'https://doi.org/10.1234/example' }).action, 'deny');
  assert.deepEqual(links, ['https://doi.org/10.1234/example']);
  for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'custom://run', 'https://user:password@example.com', 'bad-url']) assert.equal(contents.open({ url }).action, 'deny');
  assert.equal(links.length, 1);
  let prevented = false;
  contents.emit('will-redirect', { preventDefault() { prevented = true; } }, 'https://example.com');
  assert.equal(prevented, true);
  const child = new Contents(); contents.emit('did-create-window', { webContents: child });
  assert.equal(child.open({ url: origin + '/reader/' }).action, 'allow');
  assert.equal(child.open({ url: 'file:///etc/passwd' }).action, 'deny');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SERVER, normalizedServerUrl } from '../../browser-extension/server-settings.js';

test('capture destination accepts HTTPS and local HTTP only', () => {
  assert.equal(normalizedServerUrl(DEFAULT_SERVER), DEFAULT_SERVER);
  assert.equal(normalizedServerUrl(' https://library.example/settings '), 'https://library.example');
  for (const host of ['localhost', '127.0.0.1', '[::1]']) {
    assert.equal(normalizedServerUrl(`http://${host}:3000`), `http://${host}:3000`);
  }
  for (const value of ['http://library.example', 'ftp://localhost', 'javascript:alert(1)', 'file:///tmp/library', 'https://user:secret@library.example', '', 'invalid']) {
    assert.throws(() => normalizedServerUrl(value), undefined, value);
  }
});

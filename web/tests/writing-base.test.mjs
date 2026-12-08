import test from 'node:test';
import assert from 'node:assert/strict';
import { writingBase, writingOpenUrl, writingOrigin } from '../src/writing-workspace.mjs';

test('writing base preserves a configured mount path and normalizes its trailing slash', () => {
  assert.equal(writingBase(undefined), '');
  assert.equal(writingBase(''), '');
  assert.equal(writingBase('https://paperlib.example/writing'), 'https://paperlib.example/writing/');
  assert.equal(writingBase('https://paperlib.example/writing/'), 'https://paperlib.example/writing/');
  assert.equal(writingBase('https://writing.example'), 'https://writing.example/');
  assert.equal(writingBase('http://127.0.0.1:18320/writing'), 'http://127.0.0.1:18320/writing/');
  assert.equal(writingOrigin('https://writing.example/'), 'https://writing.example');
  assert.throws(() => writingOrigin('https://paperlib.example/writing/'));
});

test('writing base rejects ambiguous paths, credentials, query data and unsafe transports', () => {
  for (const value of [
    'http://paperlib.example/writing/', '//paperlib.example/writing/',
    'javascript:alert(1)', 'https://writer:secret@paperlib.example/writing/',
    'https://paperlib.example/writing/?token=secret', 'https://paperlib.example/writing/#key',
    'https://paperlib.example/writing/?', 'https://paperlib.example/writing/#',
    'https://paperlib.example/writing/../', 'https://paperlib.example/writing/./',
    'https://paperlib.example//writing/', 'https://paperlib.example/writing/%2e%2e/',
    'https://paperlib.example/writing%2fother/', 'https://paperlib.example/writing\\other/',
  ]) assert.throws(() => writingBase(value), undefined, value);
});

test('writing handoff remains under its mount and carries only validated source IDs', () => {
  const paper = '11111111-2222-3333-4444-555555555555';
  const map = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const url = new URL(writingOpenUrl('https://paperlib.example/writing/', { paper, map, token: 'DO_NOT_FORWARD', origin: 'https://attacker.example', title: 'PRIVATE_TITLE' }));
  assert.equal(url.origin, 'https://paperlib.example');
  assert.equal(url.pathname, '/writing/litralib/open');
  assert.deepEqual([...url.searchParams], [['paper', paper], ['map', map]]);
  assert.equal(writingOpenUrl('https://writing.example'), 'https://writing.example/litralib/open');
  assert.equal(writingOpenUrl(''), '');
  assert.throws(() => writingOpenUrl('https://paperlib.example/writing/', { paper: '../settings' }));
  assert.throws(() => writingOpenUrl('https://paperlib.example/writing/', { map: 'token=secret' }));
});

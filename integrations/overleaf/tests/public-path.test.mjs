import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePublicPath, publicUrl, routePath } from '../module/public-path.mjs';

test('public mount validation requires a plain absolute path', () => {
  assert.equal(normalizePublicPath(undefined), '/');
  assert.equal(normalizePublicPath('/writer'), '/writer/');
  assert.equal(normalizePublicPath('/nested/tex/'), '/nested/tex/');
  for (const input of ['writer/', '//writer/', '/writer//', '/writer/../', '/writer/./', '/writer/%2f/', '/writer?x', '/writer#x', '/writer\\other', 'https://host/writer/']) assert.throws(() => normalizePublicPath(input), undefined, input);
});

test('public URLs stay below the mount and preserve native query/fragment semantics', () => {
  const mount = '/writer/';
  for (const [input, output] of [
    ['/', '/writer/'], ['/login', '/writer/login'], ['/project/x?download=1#part', '/writer/project/x?download=1#part'],
    ['/writer/project/x', '/writer/project/x'], ['/writer', '/writer/'],
    ['/project/../login', '/writer/login'], ['/writer/%2e%2e/api/private', '/writer/api/private'],
    ['https://library.example/', 'https://library.example/'], ['//cdn.example/font', '//cdn.example/font'],
    ['relative.tex', 'relative.tex'], ['#section', '#section'], ['mailto:author@example.org', 'mailto:author@example.org'],
  ]) assert.equal(publicUrl(mount, input), output);
  assert.equal(publicUrl('/', '/login'), '/login');
  assert.equal(publicUrl(mount, undefined), undefined);
});

test('route comparisons remove exactly one native mount without changing other paths', () => {
  assert.equal(routePath('/writer/', '/writer/project/x'), '/project/x');
  assert.equal(routePath('/writer/', '/writer'), '/');
  assert.equal(routePath('/writer/', '/writer-other/project'), '/writer-other/project');
  assert.equal(routePath('/', '/project/x'), '/project/x');
});

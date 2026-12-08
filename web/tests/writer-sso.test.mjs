// LitraLib sign-in for Writer (contract v1): one-time codes from a library session, redeemed and rechecked by Writer's
// server with the shared secret over loopback. Only Admin, Editor Pro and Editor accounts may use Writer.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { createWriterSso, writerNext, writerSsoSecret } from '../src/writer-sso.mjs';

const SECRET = crypto.randomBytes(32).toString('hex');

async function withServer(options, check) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'writer-sso-'));
  const app = await createPaperlibServer({ dataDir: dir, password: 'writer-sso-admin-password', writingBase: 'https://paperlib.example/writer/', writerSsoSecret: SECRET, ...options });
  try {
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${app.server.address().port}`;
    const call = (route, { cookie, body, headers = {}, method } = {}) => fetch(origin + route, {
      method: method ?? (body ? 'POST' : 'GET'), redirect: 'manual',
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const signIn = async (username, password) => (await call('/api/session', { body: { username, password }, headers: { Origin: origin } })).headers.get('set-cookie').split(';')[0];
    const account = async (username, role) => { await app.settingsStore.createAccount({ username, role, password: username + '-password' }); return signIn(username, username + '-password'); };
    const server = (route, body, headers = {}) => call(route, { body, headers: { Authorization: 'Bearer ' + SECRET, ...headers } });
    await check({ app, call, signIn, account, server, origin });
  } finally { await app.close(); await fs.rm(dir, { recursive: true, force: true }); }
}

const codeFrom = (response) => {
  const location = new URL(response.headers.get('location'));
  const cookie = response.headers.get('set-cookie') ?? '';
  return { location, cookie, binding: cookie.match(/^litralib_writer_sso=([A-Za-z0-9_-]{43});/)?.[1], code: location.searchParams.get('code'), next: location.searchParams.get('next') };
};

test('a signed-in Editor gets a one-time code that Writer redeems once for the account', async () => {
  await withServer({}, async ({ app, call, account, server }) => {
    const cookie = await account('writer-editor', 'editor');
    const response = await call('/api/writing/signin?next=' + encodeURIComponent('/writer/project/abc?x=1'), { cookie });
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    const { location, cookie: bindingCookie, binding, code, next } = codeFrom(response);
    assert.equal(location.origin + location.pathname, 'https://paperlib.example/writer/litralib/sso');
    assert.match(bindingCookie, /; Path=\/writer\/litralib\/sso; HttpOnly; SameSite=Lax; Max-Age=60/);
    assert.equal(next, '/writer/project/abc?x=1');
    assert.match(code, /^[A-Za-z0-9_-]{43}$/);

    const redeemed = await server('/api/writing/sso/redeem', { code, binding });
    assert.equal(redeemed.status, 200);
    const data = (await redeemed.json()).data;
    const editor = app.settingsStore.data.accounts.find((item) => item.username === 'writer-editor');
    assert.deepEqual(data, { accountId: editor.id, username: 'writer-editor', displayName: 'writer-editor', email: '', role: 'editor', admin: false, session: editor.sessionVersion });
    assert.doesNotMatch(JSON.stringify(data), /password|hash/i);
    assert.equal((await server('/api/writing/sso/redeem', { code, binding })).status, 410, 'a code works once');
  });
});

test('the library Admin is a Writer admin, and the default next is the project list', async () => {
  await withServer({}, async ({ app, call, signIn, server }) => {
    const cookie = await signIn('admin', 'writer-sso-admin-password');
    const { code, binding, next } = codeFrom(await call('/api/writing/signin', { cookie }));
    assert.equal(next, '/writer/project');
    assert.deepEqual((await (await server('/api/writing/sso/redeem', { code, binding })).json()).data, { accountId: 'admin', username: 'admin', displayName: 'Admin', email: '', role: 'admin', admin: true, session: app.settingsStore.data.sessionVersion });
  });
});

test('Users, User Pros and Visitors are refused; signed-out visitors are sent to sign in and back', async () => {
  await withServer({}, async ({ call, account }) => {
    for (const role of ['user', 'user-pro', 'visitor']) {
      const response = await call('/api/writing/signin', { cookie: await account('writer-' + role, role) });
      assert.equal(response.status, 403, role);
      assert.match(await response.text(), /Admin, Editor Pro and Editor/);
      assert.equal((await call('/api/writing', { cookie: await account('writer2-' + role, role) })).status, 403, role + ' gets no Writer link');
    }
    const out = await call('/api/writing/signin?next=' + encodeURIComponent('/writer/project'));
    assert.equal(out.status, 303);
    assert.equal(out.headers.get('location'), '/#next=' + encodeURIComponent('/api/writing/signin?next=' + encodeURIComponent('/writer/project')));
  });
});

test('Writer links go through sign-in, keeping the paper or map handoff', async () => {
  await withServer({}, async ({ app, call, account }) => {
    const cookie = await account('writer-pro', 'editor-pro');
    const paper = await app.store.create({ title: 'Signed handoff' });
    const data = (await (await call(`/api/writing?paper=${paper.id}`, { cookie })).json()).data;
    assert.equal(data.openUrl, '/api/writing/signin?next=' + encodeURIComponent(`/writer/litralib/open?paper=${paper.id}`));
    assert.equal((await (await call('/api/settings', { cookie })).json()).data.writingEnabled, true);
    const { next } = codeFrom(await call(data.openUrl, { cookie }));
    assert.equal(next, `/writer/litralib/open?paper=${paper.id}`);
  });
});

test('redeem and status need the secret over loopback and refuse anything that came through the tunnel', async () => {
  await withServer({}, async ({ call, account, server }) => {
    const cookie = await account('writer-editor', 'editor');
    const { code, binding } = codeFrom(await call('/api/writing/signin', { cookie }));
    assert.equal((await call('/api/writing/sso/redeem', { body: { code } })).status, 401, 'no secret');
    assert.equal((await call('/api/writing/sso/redeem', { body: { code }, headers: { Authorization: 'Bearer ' + 'a'.repeat(64) } })).status, 401, 'wrong secret');
    assert.equal((await server('/api/writing/sso/redeem', { code }, { 'CF-Connecting-IP': '203.0.113.9' })).status, 401, 'through the tunnel');
    assert.equal((await call('/api/writing/sso/redeem', { method: 'GET', headers: { Authorization: 'Bearer ' + SECRET } })).status, 405);
    assert.equal((await server('/api/writing/sso/redeem', { code: 'not a code', binding })).status, 400);
    assert.equal((await server('/api/writing/sso/redeem', { code })).status, 400, 'no binding');
    assert.equal((await server('/api/writing/sso/redeem', { code: crypto.randomBytes(32).toString('base64url'), binding })).status, 410);
    assert.equal((await server('/api/writing/sso/redeem', { code, binding })).status, 200, 'refused attempts did not use up the real code');
    // Login CSRF: a code redeemed with another browser's binding fails, and is used up.
    const other = codeFrom(await call('/api/writing/signin', { cookie }));
    assert.equal((await server('/api/writing/sso/redeem', { code: other.code, binding })).status, 410, 'wrong binding');
    assert.equal((await server('/api/writing/sso/redeem', { code: other.code, binding: other.binding })).status, 410, 'a failed attempt uses the code up');
  });
});

test('status reports who may still use Writer, and a disabled or demoted account loses access at once', async () => {
  await withServer({}, async ({ app, call, account, server }) => {
    const cookie = await account('writer-editor', 'editor');
    const editor = app.settingsStore.data.accounts.find((item) => item.username === 'writer-editor');
    const status = async () => (await (await server('/api/writing/sso/status', { accountIds: [editor.id, 'admin', 'nobody'] })).json()).data.accounts;
    assert.deepEqual(await status(), {
      [editor.id]: { allowed: true, role: 'editor', admin: false, displayName: 'writer-editor', session: editor.sessionVersion },
      admin: { allowed: true, role: 'admin', admin: true, displayName: 'Admin', session: app.settingsStore.data.sessionVersion },
      nobody: { allowed: false },
    });
    const { code, binding } = codeFrom(await call('/api/writing/signin', { cookie }));
    editor.enabled = false;
    assert.equal((await status())[editor.id].allowed, false);
    assert.equal((await server('/api/writing/sso/redeem', { code, binding })).status, 410, 'a code minted before the change is refused');
    editor.enabled = true; editor.role = 'user';
    assert.equal((await status())[editor.id].allowed, false);
    assert.equal((await server('/api/writing/sso/status', { accountIds: Array(101).fill('x') })).status, 400);
  });
});

test('signing out of either side signs the account out of both: the version moves and Writer can sign LitraLib out', async () => {
  await withServer({}, async ({ app, call, account, server, signIn, origin }) => {
    const cookie = await account('writer-editor', 'editor');
    const editor = app.settingsStore.data.accounts.find((item) => item.username === 'writer-editor');
    const version = async () => (await (await server('/api/writing/sso/status', { accountIds: [editor.id] })).json()).data.accounts[editor.id].session;
    const before = await version();
    assert.equal((await call('/api/session', { cookie })).status, 200);

    assert.equal((await call('/api/writing/sso/signout', { body: { accountId: editor.id } })).status, 401, 'needs the shared secret');
    assert.equal((await server('/api/writing/sso/signout', { accountId: editor.id }, { 'CF-Connecting-IP': '203.0.113.9' })).status, 401, 'refused through the tunnel');
    assert.equal((await server('/api/writing/sso/signout', {})).status, 400);
    assert.equal((await call('/api/session', { cookie })).status, 200, 'refused calls change nothing');

    const out = await server('/api/writing/sso/signout', { accountId: editor.id });
    assert.equal(out.status, 200);
    assert.deepEqual((await out.json()).data, { signedOut: true });
    assert.notEqual((await call('/api/session', { cookie })).status, 200, 'the LitraLib session ended');
    assert.equal(await version(), before + 1, 'Writer sees the change on its next check');
    assert.deepEqual((await (await server('/api/writing/sso/signout', { accountId: 'nobody' })).json()).data, { signedOut: false });

    // LitraLib's own sign-out: the version Writer checks moves, so Writer ends its session on the next check.
    const again = await signIn('writer-editor', 'writer-editor-password');
    const mid = await version();
    assert.equal((await call('/api/session', { cookie: again, method: 'DELETE', headers: { Origin: origin } })).status, 200);
    assert.equal(await version(), mid + 1);
  });
});

test('without the secret, Writer sign-in is off and the old links are unchanged', async () => {
  await withServer({ writerSsoSecret: '' }, async ({ call, account, server }) => {
    const cookie = await account('writer-user', 'user');
    assert.equal((await call('/api/writing/signin', { cookie })).status, 404);
    assert.equal((await (await call('/api/writing', { cookie })).json()).data.openUrl, 'https://paperlib.example/writer/litralib/open');
    assert.equal((await server('/api/writing/sso/redeem', { code: crypto.randomBytes(32).toString('base64url'), binding: crypto.randomBytes(32).toString('base64url') })).status, 401);
  });
});

test('next must stay inside the Writer mount; codes expire after 60 s; the secret must be 64 hex characters', () => {
  for (const bad of ['https://evil.example/writer/', '//evil.example/writer/', '/writer//evil', '/writer/../api/settings', '/writer/%2e%2e/x', '/writer/a\\b', '/library', '/writer/\n']) assert.equal(writerNext(bad, '/writer/'), null, bad);
  assert.equal(writerNext('', '/writer/'), '/writer/project');
  assert.equal(writerNext('/writer/litralib/open?paper=1', '/writer/'), '/writer/litralib/open?paper=1');
  let clock = 0;
  const sso = createWriterSso({ secret: SECRET, writingBase: 'https://h.example/writer/', now: () => clock });
  const { code, binding } = sso.mint('account-1');
  clock = 60_001;
  assert.equal(sso.redeem(code, binding), null);
  assert.throws(() => writerSsoSecret('short'), /64 hexadecimal/);
  assert.equal(writerSsoSecret(''), '');
});

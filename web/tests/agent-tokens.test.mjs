import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AgentTokens } from '../src/agent-tokens.mjs';

const user = { accountId: 'acct-1', role: 'user-pro' };
const tempFile = async () => path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'agent-tokens-')), 'agent-tokens.json');

test('Agent tokens are shown once, stored hashed and expire, revoke and limit as specified', async () => {
  let clock = Date.parse('2026-10-21T00:00:00Z');
  const file = await tempFile();
  const tokens = new AgentTokens({ file, now: () => clock });
  await tokens.initialize();
  const { token, record } = await tokens.create(user, { name: '  Claude Code  ', scopes: ['library:read', 'library:read'] }, 3);
  assert.match(token, /^llat_[A-Za-z0-9_-]{43}$/);
  assert.equal(record.name, 'Claude Code');
  assert.deepEqual(record.scopes, ['library:read']);
  assert.equal(record.prefix, token.slice(0, 12));
  assert.equal(record.role, 'user-pro');
  assert.equal('credential' in record, false, 'the credential fingerprint is never returned');
  assert.equal(record.expiresAt, new Date(clock + 30 * 86400000).toISOString(), 'default expiry is 30 days');
  assert.equal('hash' in record, false);
  await tokens.flush();
  const stored = await fs.readFile(file, 'utf8');
  assert.equal(stored.includes(token), false, 'the secret is never stored');
  assert.equal(stored.includes(token.slice(12)), false, 'only the 12-character display prefix is stored');
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);

  assert.equal((await tokens.authenticate(token)).id, record.id);
  assert.equal(await tokens.authenticate(token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A')), null);
  assert.equal(await tokens.authenticate('not-a-token'), null);
  assert.deepEqual(tokens.list('acct-1').map((r) => r.id), [record.id]);
  assert.deepEqual(tokens.list('someone-else'), []);

  clock += 30 * 86400000 + 1;
  assert.equal(await tokens.authenticate(token), null, 'expired');

  const second = await tokens.create(user, { name: 'Codex', scopes: ['research:read'], expiresInDays: 7 }, 3);
  assert.equal(await tokens.revoke('someone-else', second.record.id), false);
  assert.equal(await tokens.revoke('acct-1', second.record.id), true);
  assert.equal(await tokens.authenticate(second.token), null, 'revoked');

  for (let i = 0; i < 10; i++) await tokens.create(user, { name: `t${i}`, scopes: ['library:read'] }, 3);
  await assert.rejects(tokens.create(user, { name: 'eleventh', scopes: ['library:read'] }, 3), (e) => e.status === 409 && /Revoke a token/.test(e.message));
  await assert.rejects(tokens.create({ accountId: 'acct-2', role: 'user' }, { name: 'x', scopes: ['pi:run'] }, 1), (e) => e.status === 400 && /not available yet/.test(e.message));
  await assert.rejects(tokens.create({ accountId: 'acct-2', role: 'user' }, { name: 'x', scopes: ['admin:all'] }, 1), (e) => e.status === 400 && /valid scopes/.test(e.message));
  await assert.rejects(tokens.create({ accountId: 'acct-2', role: 'user' }, { name: 'x', scopes: [] }, 1), (e) => e.status === 400);
  await assert.rejects(tokens.create({ accountId: 'acct-2', role: 'user' }, { name: 'x'.repeat(61), scopes: ['library:read'] }, 1), (e) => e.status === 400);
  await assert.rejects(tokens.create({ accountId: 'acct-2', role: 'user' }, { name: 'x', scopes: ['library:read'], expiresInDays: 3 }, 1), (e) => e.status === 400);
});

test('Agent tokens and their activity survive a restart', async () => {
  const file = await tempFile();
  const tokens = new AgentTokens({ file });
  await tokens.initialize();
  const { token, record } = await tokens.create(user, { name: 'Pi CLI', scopes: ['library:read'] }, 1);
  await tokens.record({ tokenId: record.id, accountId: 'acct-1', route: 'whoami', status: 200 });
  await tokens.flush();
  const restarted = new AgentTokens({ file });
  await restarted.initialize();
  assert.equal((await restarted.authenticate(token)).id, record.id);
  const entries = restarted.activity('acct-1');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].route, 'whoami');
  assert.ok(restarted.list('acct-1')[0].lastUsedAt, 'last use is persisted');
  assert.equal(restarted.activity('someone-else').length, 0);
  assert.equal(restarted.activity('someone-else', { all: true }).length, 1);
  await fs.writeFile(file, '{broken');
  await assert.rejects(new AgentTokens({ file }).initialize(), /Could not read agent tokens/);
});

test('Bearer tokens open only the agent API and follow their account', async () => {
  const { createPaperlibServer } = await import('../src/server.mjs');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-tokens-api-'));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, 'pdfs'), password: 'agent-admin-password' });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const call = (url, { cookie = '', bearer, method = 'GET', body } = {}) =>
    fetch(origin + url, { method, headers: { Origin: origin, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...(bearer !== undefined ? { Authorization: `Bearer ${bearer}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const login = async (username, password) => (await call('/api/session', { method: 'POST', body: { username, password } })).headers.get('set-cookie').split(';')[0];
  try {
    const account = await app.settingsStore.createAccount({ username: 'agent-user', role: 'user-pro', password: 'agent-user-password' });
    await app.settingsStore.createAccount({ username: 'agent-visitor', role: 'visitor' });
    const cookie = await login('agent-user', 'agent-user-password');
    const created = await call('/api/settings/agent-tokens', { cookie, method: 'POST', body: { name: 'Claude Code', scopes: ['library:read'] } });
    assert.equal(created.status, 201);
    const { token, record } = (await created.json()).data;
    assert.match(token, /^llat_/);

    const whoami = await call('/api/agent/v1/whoami', { bearer: token });
    assert.equal(whoami.status, 200);
    const me = (await whoami.json()).data;
    assert.equal(me.identity.username, 'agent-user');
    assert.equal(me.identity.accountId, app.settingsStore.data.accounts.find((account) => account.username === 'agent-user').id, 'stable account ID for Writer');
    assert.deepEqual(me.token.scopes, ['library:read']);
    assert.match(me.notice, /untrusted source content/);
    assert.equal((await call('/api/agent/v1/whoami', { bearer: `  ${token}\n` })).status, 200, 'surrounding whitespace is trimmed');
    assert.equal((await call('/api/agent/v1/whoami', { bearer: token.slice(0, 20) + ' ' + token.slice(21) })).status, 401);
    assert.equal((await call('/api/agent/v1/whoami', { cookie })).status, 401, 'cookies do not open the agent API');
    assert.equal((await call('/api/papers', { bearer: token })).status, 401, 'tokens do not open the normal API');
    assert.equal((await call('/api/agent/v1/unknown', { bearer: token })).status, 404);

    const listed = (await (await call('/api/settings/agent-tokens', { cookie })).json()).data;
    assert.deepEqual(listed.tokens.map((t) => t.id), [record.id]);
    assert.deepEqual(listed.scopes, ['library:read', 'research:read', 'propose', 'publisher:read']);
    assert.deepEqual(listed.reserved, ['pi:run']);
    assert.equal(JSON.stringify(listed).includes(token), false);

    const visitor = await login('agent-visitor', '');
    assert.equal((await call('/api/settings/agent-tokens', { cookie: visitor, method: 'POST', body: { name: 'x', scopes: ['library:read'] } })).status, 403);

    const activity = (await (await call('/api/settings/agent-activity', { cookie })).json()).data.entries;
    assert.ok(activity.some((e) => e.route === 'whoami' && e.status === 200));
    assert.doesNotMatch(JSON.stringify(activity), /llat_|Cookie|agent-user-password/);
    assert.equal((await call('/api/settings/agent-activity?all=1', { cookie })).status, 403);
    const admin = await login('admin', 'agent-admin-password');
    assert.equal((await call('/api/settings/agent-activity?all=1', { cookie: admin })).status, 200);

    assert.equal((await call('/api/session', { cookie, method: 'DELETE' })).status, 200);
    assert.equal((await call('/api/agent/v1/whoami', { bearer: token })).status, 200, 'signing out (or the idle lock) keeps agent tokens working');
    await app.settingsStore.updateAccount(account.id, { displayName: 'Renamed reader' });
    assert.equal((await call('/api/agent/v1/whoami', { bearer: token })).status, 200, 'cosmetic account edits keep agent tokens working');
    await app.settingsStore.updateAccount(account.id, { role: 'user' });
    assert.equal((await call('/api/agent/v1/whoami', { bearer: token })).status, 401, 'a role change stops the token');

    const cookie2 = await login('agent-user', 'agent-user-password');
    const second = (await (await call('/api/settings/agent-tokens', { cookie: cookie2, method: 'POST', body: { name: 'Codex', scopes: ['library:read'] } })).json()).data;
    assert.equal((await call('/api/agent/v1/whoami', { bearer: second.token })).status, 200);
    await app.settingsStore.changeAccountPassword(account.id, 'agent-user-password-2');
    assert.equal((await call('/api/agent/v1/whoami', { bearer: second.token })).status, 401, 'a password change stops the token');

    const cookie3 = await login('agent-user', 'agent-user-password-2');
    const states = (await (await call('/api/settings/agent-tokens', { cookie: cookie3 })).json()).data.tokens.map((t) => t.state);
    assert.deepEqual(states, ['invalidated', 'invalidated'], 'tokens stopped by account changes are shown as such');
    for (let i = 0; i < 9; i++) assert.equal((await call('/api/settings/agent-tokens', { cookie: cookie3, method: 'POST', body: { name: 'cap ' + i, scopes: ['library:read'] } })).status, 201, 'invalidated tokens do not count toward the cap');
    for (const t of (await (await call('/api/settings/agent-tokens', { cookie: cookie3 })).json()).data.tokens.filter((t) => t.name.startsWith('cap '))) await call('/api/settings/agent-tokens/' + t.id, { cookie: cookie3, method: 'DELETE' });
    const third = (await (await call('/api/settings/agent-tokens', { cookie: cookie3, method: 'POST', body: { name: 'Pi', scopes: ['library:read'] } })).json()).data;
    assert.equal((await call('/api/settings/agent-tokens/' + third.record.id, { cookie: cookie3, method: 'DELETE' })).status, 200);
    assert.equal((await call('/api/agent/v1/whoami', { bearer: third.token })).status, 401, 'revoked');

    const fourth = (await (await call('/api/settings/agent-tokens', { cookie: cookie3, method: 'POST', body: { name: 'Burst', scopes: ['library:read'] } })).json()).data;
    const statuses = [];
    for (let i = 0; i < 121; i++) statuses.push((await call('/api/agent/v1/whoami', { bearer: fourth.token })).status);
    assert.equal(statuses.filter((s) => s === 200).length, 120);
    assert.equal(statuses.at(-1), 429);
    const adminCookie = await login('admin', 'agent-admin-password');
    const adminToken = (await (await call('/api/settings/agent-tokens', { cookie: adminCookie, method: 'POST', body: { name: 'Admin tool', scopes: ['library:read'] } })).json()).data.token;
    await call('/api/session', { cookie: adminCookie, method: 'DELETE' });
    assert.equal((await call('/api/agent/v1/whoami', { bearer: adminToken })).status, 200, 'Admin sign-out keeps Admin tokens working');
    await app.settingsStore.changePassword('agent-admin-password-2');
    assert.equal((await call('/api/agent/v1/whoami', { bearer: adminToken })).status, 401, 'an Admin password change stops Admin tokens');
    const doomed = await app.settingsStore.createAccount({ username: 'agent-doomed', role: 'user', password: 'agent-doomed-password' });
    const doomedCookie = await login('agent-doomed', 'agent-doomed-password');
    const doomedToken = (await (await call('/api/settings/agent-tokens', { cookie: doomedCookie, method: 'POST', body: { name: 'x', scopes: ['library:read'] } })).json()).data;
    const newAdmin = await login('admin', 'agent-admin-password-2');
    assert.equal((await call('/api/settings/accounts/' + doomed.id, { cookie: newAdmin, method: 'DELETE' })).status, 200);
    assert.equal(app.agentTokens.list(doomed.id).length, 0, "a deleted account's tokens are removed");
    assert.equal((await call('/api/agent/v1/whoami', { bearer: doomedToken.token })).status, 401);
  } finally {
    await new Promise((r) => app.server.close(r));
  }
});

test('Agent activity persists on its own and one account cannot evict another', async () => {
  const file = await tempFile();
  const tokens = new AgentTokens({ file, persistInterval: 20 });
  await tokens.initialize();
  const { record } = await tokens.create(user, { name: 'Quiet', scopes: ['library:read'] }, 'cred');
  await tokens.record({ tokenId: record.id, accountId: 'acct-1', route: 'papers.list', status: 200 });
  await tokens.record({ tokenId: record.id, accountId: 'acct-1', route: 'papers.get', status: 200 });
  await new Promise((r) => setTimeout(r, 120));
  const reread = new AgentTokens({ file });
  await reread.initialize();
  assert.deepEqual(reread.activity('acct-1').map((e) => e.route), ['papers.get', 'papers.list'], 'the last burst is written without an explicit flush');

  const noisy = await tokens.create({ accountId: 'acct-2', role: 'user' }, { name: 'Loop', scopes: ['library:read'] }, 'cred');
  for (let i = 0; i < 700; i++) await tokens.record({ tokenId: noisy.record.id, accountId: 'acct-2', route: 'whoami', status: 429 });
  for (let i = 0; i < 300; i++) await tokens.record({ tokenId: noisy.record.id, accountId: 'acct-2', route: 'papers.list', status: 200 });
  assert.equal(tokens.activity('acct-1').length, 2, "another account's history survives a flood");
  const flood = tokens.activity('acct-2', { all: false });
  assert.ok(flood.length <= 100);
  const rejected = tokens.activity('acct-2', { all: true }).filter((e) => e.status === 429);
  assert.ok(rejected.length <= 1, 'repeated rate-limit rejections collapse into one entry');
});

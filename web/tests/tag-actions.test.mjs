// Applying, removing, creating and colouring tags goes through the existing routes, one request per change.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTag, removeTag, createTag, suggestTag, setTagColor, setTagOrder } from '../public/tag-actions.js';

const recorder = (reply = () => ({})) => {
  const calls = [];
  const api = async (path, options = {}) => { calls.push({ path, method: options.method ?? 'GET', body: options.body }); return reply(path, options); };
  return { api, calls };
};
const editor = { accountId: 'e1', role: 'editor' };
const user = { accountId: 'u1', role: 'user' };
const paper = (id, folders = [], privateTags = [], canEdit = true) => ({ id, folders, privateTags, permissions: { canEdit } });

test('a public tag on a mixed selection changes the editable paper and skips the other', async () => {
  const { api, calls } = recorder();
  const result = await applyTag({ kind: 'public', key: 'public:Vision', name: 'Vision' }, [paper('a'), paper('b', [], [], false)], { api, identity: editor, sharedTags: [] });
  assert.deepEqual(result, { changed: 1, skipped: 1 });
  assert.deepEqual(calls, [{ path: '/api/papers/a', method: 'PATCH', body: { folders: ['Vision'] } }]);
});

test('papers that already have the tag are not changed again', async () => {
  const { api, calls } = recorder();
  const result = await applyTag({ kind: 'private', key: 'private:to-read', name: 'to-read' }, [paper('a', [], ['to-read']), paper('b', [], ['x'])], { api, identity: user, sharedTags: [] });
  assert.deepEqual(result, { changed: 1, skipped: 0 });
  assert.deepEqual(calls, [{ path: '/api/papers/b/private-tags', method: 'PATCH', body: { tags: ['x', 'to-read'] } }]);
});

test('a shared tag is applied with exactly one request carrying the union', async () => {
  const { api, calls } = recorder();
  const sharedTags = [{ id: 's1', name: 'Team', paperIds: ['a'] }];
  const result = await applyTag({ kind: 'shared', key: 'shared:s1', id: 's1', name: 'Team', mine: true }, [paper('a'), paper('b'), paper('c')], { api, identity: user, sharedTags });
  assert.deepEqual(result, { changed: 2, skipped: 0 });
  assert.deepEqual(calls, [{ path: '/api/shared-tags/s1', method: 'PATCH', body: { paperIds: ['a', 'b', 'c'] } }]);
});

test('removing takes the tag off every paper that has it', async () => {
  const { api, calls } = recorder();
  const result = await removeTag({ kind: 'public', key: 'public:Vision', name: 'Vision' }, [paper('a', ['Vision', 'NLP']), paper('b', ['Vision']), paper('c')], { api, identity: editor, sharedTags: [] });
  assert.deepEqual(result, { changed: 2, skipped: 0 });
  assert.deepEqual(calls.map((call) => [call.path, call.body]), [['/api/papers/a', { folders: ['NLP'] }], ['/api/papers/b', { folders: [] }]]);
  const shared = recorder();
  await removeTag({ kind: 'shared', key: 'shared:s1', id: 's1', name: 'Team', mine: true }, [paper('a'), paper('b')], { api: shared.api, identity: user, sharedTags: [{ id: 's1', paperIds: ['a', 'b', 'z'] }] });
  assert.deepEqual(shared.calls, [{ path: '/api/shared-tags/s1', method: 'PATCH', body: { paperIds: ['z'] } }]);
});

test('createTag: public needs papers; private without papers is created empty; shared is created with members and papers; a colour is saved', async () => {
  const { api, calls } = recorder((path, options) => (path === '/api/shared-tags' ? { id: 's9', name: options.body.name } : path === '/api/tag-preferences' ? options.body : {}));
  await assert.rejects(createTag({ kind: 'public', name: 'Vision', papers: [] }, { api, identity: editor, sharedTags: [] }), (error) => error.code === 'PUBLIC_TAG_PAPER_REQUIRED');
  assert.equal(calls.length, 0);
  const priv = await createTag({ kind: 'private', name: 'later', papers: [] }, { api, identity: user, sharedTags: [], preferences: { colors: {}, order: [] } });
  assert.deepEqual(priv, { key: 'private:later', kind: 'private', name: 'later', mine: true, color: null, count: 0 });
  assert.deepEqual(calls.at(-1), { path: '/api/private-tags', method: 'POST', body: { name: 'later' } });
  const team = await createTag({ kind: 'shared', name: 'Team', papers: [paper('a')], members: ['u2'], color: 'green' }, { api, identity: user, sharedTags: [], preferences: { colors: {}, order: [] } });
  assert.equal(team.key, 'shared:s9');
  assert.equal(team.color, 'green');
  assert.deepEqual(calls.slice(-2), [
    { path: '/api/shared-tags', method: 'POST', body: { name: 'Team', memberIds: ['u2'], paperIds: ['a'] } },
    { path: '/api/tag-preferences', method: 'PUT', body: { colors: { 'shared:s9': 'green' }, order: [] } },
  ]);
  const pub = recorder();
  const vision = await createTag({ kind: 'public', name: 'Vision', papers: [paper('a', ['NLP'])] }, { api: pub.api, identity: editor, sharedTags: [] });
  assert.equal(vision.key, 'public:Vision');
  assert.deepEqual(pub.calls, [{ path: '/api/papers/a', method: 'PATCH', body: { folders: ['NLP', 'Vision'] } }]);
});

test('suggestTag asks once per paper', async () => {
  const { api, calls } = recorder();
  await suggestTag('transformers', [paper('a'), paper('b')], { api, identity: user });
  assert.deepEqual(calls.map((call) => call.body), [{ name: 'transformers', paperId: 'a' }, { name: 'transformers', paperId: 'b' }]);
});

test('setTagColor and setTagOrder save the whole preference', async () => {
  const { api, calls } = recorder((path, options) => options.body);
  const preferences = { colors: { 'public:A': 'red' }, order: ['public:A'] };
  assert.deepEqual(await setTagColor('private:B', 'blue', { api, preferences }), { colors: { 'public:A': 'red', 'private:B': 'blue' }, order: ['public:A'] });
  assert.deepEqual(await setTagColor('public:A', null, { api, preferences }), { colors: {}, order: [] });
  assert.deepEqual(await setTagOrder(['private:B', 'public:A'], { api, preferences }), { colors: { 'public:A': 'red' }, order: ['private:B', 'public:A'] });
  assert.equal(calls.every((call) => call.path === '/api/tag-preferences' && call.method === 'PUT'), true);
  assert.deepEqual(preferences, { colors: { 'public:A': 'red' }, order: ['public:A'] }, 'the caller\'s object is not changed');
});

test('suggestTag skips papers that already have the tag or a pending suggestion, and goes on', async () => {
  const calls = [];
  const api = async (path, options) => {
    calls.push(options.body.paperId);
    if (options.body.paperId === 'pending') throw Object.assign(new Error('exists'), { status: 409, code: 'TAG_SUGGESTION_EXISTS' });
    return {};
  };
  const result = await suggestTag('Vision', [paper('has', ['vision']), paper('pending'), paper('b')], { api, identity: user });
  assert.deepEqual(result, { changed: 1, skipped: 2 });
  assert.deepEqual(calls, ['pending', 'b']);
  await assert.rejects(suggestTag('x', [paper('c')], { api: async () => { throw Object.assign(new Error('down'), { status: 500 }); }, identity: user }));
});

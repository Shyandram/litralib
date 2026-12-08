// One Finder-style list of tags: public, shared and private together, each with the viewer's own colour.
import test from 'node:test';
import assert from 'node:assert/strict';
import { tagKey, libraryTags, paperTagKeys, sidebarTags, canApply, matchTags, resolveTyped, menuState, colorTargets, newTagOutcome } from '../public/tag-model.js';

const user = { accountId: 'u1', role: 'user' };
const editor = { accountId: 'e1', role: 'editor' };
const admin = { accountId: 'admin', role: 'admin' };
const visitor = { accountId: 'v1', role: 'visitor' };
const shared = (id, name, ownerId, memberIds = [], paperIds = []) => ({ id, name, owner: { id: ownerId, name: `${ownerId}-name` }, members: memberIds.map((m) => ({ id: m, name: m })), paperIds });
const paper = (id, folders = [], privateTags = [], canEdit = true) => ({ id, folders, privateTags, permissions: { canEdit } });

test('tagKey names each kind', () => {
  assert.equal(tagKey({ kind: 'public', name: 'Vision' }), 'public:Vision');
  assert.equal(tagKey({ kind: 'private', name: 'to-read' }), 'private:to-read');
  assert.equal(tagKey({ kind: 'shared', id: 's1', name: 'Team' }), 'shared:s1');
});

test('libraryTags merges the three kinds with counts, colours and mine', () => {
  const papers = [paper('p1', ['Vision'], ['to-read']), paper('p2', ['Vision'])];
  const tags = libraryTags({
    folders: ['Vision', 'NLP'], privateTags: ['to-read', 'later'],
    sharedTags: [shared('s1', 'Team', 'u1', [], ['p2']), shared('s2', 'Theirs', 'x', [], [])],
    papers, preferences: { colors: { 'public:Vision': 'blue', 'shared:s1': 'red' }, order: [] }, identity: admin,
  });
  const byKey = Object.fromEntries(tags.map((tag) => [tag.key, tag]));
  assert.deepEqual(byKey['public:Vision'], { key: 'public:Vision', kind: 'public', name: 'Vision', mine: true, color: 'blue', count: 2 });
  assert.equal(byKey['public:NLP'].count, 0);
  assert.equal(byKey['private:to-read'].count, 1);
  assert.equal(byKey['private:later'].color, null);
  assert.equal(byKey['shared:s1'].count, 1);
  assert.equal(byKey['shared:s1'].ownerName, 'u1-name');
  assert.equal(byKey['shared:s1'].mine, false, 'Admin neither owns nor belongs to u1\'s tag');
  const own = libraryTags({ folders: [], privateTags: [], sharedTags: [shared('s1', 'Team', 'u1')], papers: [], preferences: { colors: {}, order: [] }, identity: user });
  assert.equal(own[0].mine, true);
});

test('paperTagKeys lists public, private and shared keys of one paper', () => {
  assert.deepEqual(paperTagKeys(paper('p1', ['Vision'], ['to-read']), [shared('s1', 'Team', 'u1', [], ['p1']), shared('s2', 'No', 'u1', [], ['p9'])]).sort(), ['private:to-read', 'public:Vision', 'shared:s1']);
});

test('sidebarTags pins coloured own tags in the saved order, then by name; the rest by name', () => {
  const tags = [
    { key: 'public:B', kind: 'public', name: 'B', mine: true, color: 'red', count: 0 },
    { key: 'public:A', kind: 'public', name: 'A', mine: true, color: 'blue', count: 0 },
    { key: 'private:C', kind: 'private', name: 'C', mine: true, color: 'green', count: 0 },
    { key: 'public:Z', kind: 'public', name: 'Z', mine: true, color: null, count: 0 },
    { key: 'shared:x', kind: 'shared', name: 'Others', mine: false, color: 'red', count: 0 },
    { key: 'public:d', kind: 'public', name: 'd', mine: true, color: null, count: 0 },
  ];
  const { pinned, rest } = sidebarTags(tags, { colors: {}, order: ['private:C'] });
  assert.deepEqual(pinned.map((tag) => tag.key), ['private:C', 'public:A', 'public:B']);
  assert.deepEqual(rest.map((tag) => tag.key), ['public:d', 'shared:x', 'public:Z']);
});

test('canApply follows who may change each kind', () => {
  const pub = { kind: 'public', key: 'public:V', name: 'V' };
  const priv = { kind: 'private', key: 'private:x', name: 'x' };
  assert.equal(canApply(pub, paper('p'), editor), true);
  assert.equal(canApply(pub, paper('p', [], [], false), editor), false);
  assert.equal(canApply(pub, paper('p'), user), false, 'a User suggests public tags instead');
  assert.equal(canApply(priv, paper('p'), user), true);
  assert.equal(canApply(priv, paper('p'), visitor), false);
  const team = { kind: 'shared', key: 'shared:s1', id: 's1', name: 'Team', mine: true };
  assert.equal(canApply(team, paper('p'), user), true, 'owner or member');
  assert.equal(canApply({ ...team, mine: false }, paper('p'), user), false);
  assert.equal(canApply({ ...team, mine: false }, paper('p'), admin), true);
});

test('matchTags is case-insensitive, trims, puts exact matches first, then coloured, private, shared, public', () => {
  const tags = [
    { key: 'public:transformers', kind: 'public', name: 'transformers', color: null },
    { key: 'shared:s', kind: 'shared', name: 'Transformer team', color: null },
    { key: 'private:my transformer', kind: 'private', name: 'my transformer', color: null },
    { key: 'public:Transformer', kind: 'public', name: 'Transformer', color: 'red' },
    { key: 'public:CNN', kind: 'public', name: 'CNN', color: null },
  ];
  assert.deepEqual(matchTags('  transformer ', tags).map((tag) => tag.key), ['public:Transformer', 'private:my transformer', 'shared:s', 'public:transformers']);
  assert.deepEqual(matchTags('', tags).length, 5);
});

test('resolveTyped: an Editor uses the public tag, a User gets Suggest or Create private, a new name creates private', () => {
  const tags = [{ key: 'public:transformers', kind: 'public', name: 'transformers', color: null }, { key: 'private:mine', kind: 'private', name: 'mine', color: null }];
  const papers = [paper('p1')];
  assert.deepEqual(resolveTyped('Transformers ', tags, papers, editor), { action: 'use', tag: tags[0] });
  assert.deepEqual(resolveTyped('transformers', tags, papers, user), { action: 'choices', choices: [
    { label: 'Suggest "transformers" as a public tag for these papers', action: 'suggest', name: 'transformers' },
    { label: 'Create private tag "transformers"', action: 'create-private', name: 'transformers' },
  ] });
  assert.deepEqual(resolveTyped('MINE', tags, papers, user), { action: 'use', tag: tags[1] });
  assert.deepEqual(resolveTyped('  new idea ', tags, papers, user), { action: 'create-private', name: 'new idea' });
});

test('menuState says all, some or none for the selected papers', () => {
  const tag = { kind: 'public', key: 'public:V', name: 'V' };
  assert.equal(menuState(tag, [paper('a', ['V']), paper('b', ['V'])], []), 'all');
  assert.equal(menuState(tag, [paper('a', ['V']), paper('b')], []), 'some');
  assert.equal(menuState(tag, [paper('a'), paper('b')], []), 'none');
  assert.equal(menuState({ kind: 'shared', key: 'shared:s1', id: 's1', name: 'T' }, [paper('a'), paper('b')], [shared('s1', 'T', 'u1', [], ['a'])]), 'some');
});

test('colorTargets picks the first own tag of each colour in sidebar order', () => {
  const tags = [
    { key: 'public:A', kind: 'public', name: 'A', mine: true, color: 'red' },
    { key: 'private:B', kind: 'private', name: 'B', mine: true, color: 'red' },
    { key: 'shared:x', kind: 'shared', name: 'X', mine: false, color: 'blue' },
  ];
  const targets = colorTargets(tags, { colors: {}, order: ['private:B'] });
  assert.equal(targets.red.key, 'private:B');
  assert.equal(targets.blue, undefined);
});

test('newTagOutcome: a same-name tag of the chosen kind is used, never duplicated; Users suggest public tags', () => {
  const tags = [
    { key: 'private:to-read', kind: 'private', name: 'to-read', mine: true },
    { key: 'public:vision', kind: 'public', name: 'vision' },
    { key: 'shared:s1', kind: 'shared', id: 's1', name: 'Team', mine: false },
  ];
  assert.deepEqual(newTagOutcome({ kind: 'private', name: 'To-Read', color: 'red' }, tags), { action: 'use', tag: tags[0] });
  assert.deepEqual(newTagOutcome({ kind: 'public', name: 'Vision', color: null }, tags), { action: 'use', tag: tags[1] });
  assert.deepEqual(newTagOutcome({ kind: 'shared', name: 'team', color: null }, tags), { action: 'create', kind: 'shared', name: 'team', color: null }, 'someone else\'s shared tag does not block your own');
  assert.deepEqual(newTagOutcome({ kind: 'private', name: 'later', color: 'blue' }, tags), { action: 'create', kind: 'private', name: 'later', color: 'blue' });
  assert.deepEqual(newTagOutcome({ kind: 'public', name: 'diffusion', color: 'red' }, tags, { suggestPublic: true }), { action: 'suggest', name: 'diffusion' });
  assert.deepEqual(newTagOutcome({ kind: 'public', name: 'VISION', color: null }, tags, { suggestPublic: true }), { action: 'suggest', name: 'vision' });
});

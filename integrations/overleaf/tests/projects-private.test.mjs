import test from 'node:test'
import assert from 'node:assert/strict'
import { createPrivateProjects, displayName, memberGroup, projectFacts, finishRows } from '../module/projects/private.mjs'
const ACC = '99999999-2222-4333-8444-555555555555', USER = 'd'.repeat(24), PROJECT = 'c'.repeat(24), PAPER = '11111111-2222-4333-8444-555555555555', REQ = '22222222-2222-4333-8444-555555555555'
const SHARED = 'a'.repeat(24), BIN = 'b'.repeat(24), SHARED_BIN = '9'.repeat(24), OTHER = '7'.repeat(24), COPY = '6'.repeat(24)
const row = (id, over = {}) => ({ id, name: 'ATM-Night', lastUpdated: '2026-11-09T00:00:00.000Z', access: 'owner', owner: { name: 'Ada Lovelace' }, lastUpdatedBy: { name: 'Ada Lovelace' }, archived: false, trashed: false, git: null, ...over })
const STATES = { [PROJECT]: row(PROJECT), [SHARED]: row(SHARED, { access: 'view', owner: { name: 'Grace' } }), [BIN]: row(BIN, { trashed: true }), [SHARED_BIN]: row(SHARED_BIN, { access: 'edit', trashed: true }) }
function response() { return { headers: {}, statusCode: 200, set(n, v) { this.headers[n] = v; return this }, status(c) { this.statusCode = c; return this }, json(b) { this.body = b; return this } } }
function setup(over = {}) {
  const created = [], added = [], done = []
  const routes = createPrivateProjects({
    authorized: req => req.ok !== false, userForAccount: async id => id === ACC ? USER : null,
    listProjects: async user => [row(PROJECT)],
    createProject: async (user, name, choice = {}) => { created.push(Object.keys(choice).length ? [user, name, choice] : [user, name]); await new Promise(r => setTimeout(r, 20)); return 'e'.repeat(24) },
    canWrite: async (user, project) => project === PROJECT, addPaper: async input => { added.push(input); return { key: 'k', path: 'refs.bib', added: true, created: false, needsBibliography: false } },
    projectState: async (user, project) => user === USER && STATES[project] ? { ...STATES[project], ...(done.some(d => d[0] === 'rename' && d[2] === project) ? { name: done.findLast(d => d[0] === 'rename')[3] } : {}) } : null,
    rename: async (user, project, name) => { done.push(['rename', user, project, name]) },
    copy: async (user, project, name) => { done.push(['copy', user, project, name]); return COPY },
    setArchived: async (user, project, on) => { done.push(['archived', user, project, on]) },
    setTrashed: async (user, project, on) => { done.push(['trashed', user, project, on]) },
    remove: async (user, project) => { done.push(['remove', user, project]) },
    leave: async (user, project) => { done.push(['leave', user, project]) },
    ...over,
  })
  const call = async (name, body, req = {}) => { const res = response(); await routes[name]({ body, ...req }, res); return res }
  const manage = (projectId, action, extra = {}) => call('manage', { accountId: ACC, projectId, action, ...extra })
  return { call, manage, created, added, done }
}
test('lists only the account\'s own Writer projects and refuses calls without the secret', async () => {
  const f = setup()
  assert.deepEqual((await f.call('list', { accountId: ACC })).body, { projects: [row(PROJECT)] })
  assert.deepEqual((await f.call('list', { accountId: 'admin' })).body, { projects: [] }, 'no Writer account yet')
  assert.equal((await f.call('list', { accountId: ACC }, { ok: false })).statusCode, 401)
  assert.equal((await f.call('list', { accountId: '../x' })).statusCode, 400)
})
test('the list carries archived and trashed rows with their flags, newest first, at most 500, and only the contract\'s fields', async () => {
  const many = Array.from({ length: 520 }, (_, i) => row(String(i).padStart(24, '0'), { lastUpdated: new Date(Date.UTC(2026, 0, 1) + i * 60000).toISOString(), archived: i % 3 === 0, trashed: i % 3 === 1 }))
  many.push(row(OTHER, { lastUpdated: null }))
  const f = setup({ listProjects: async () => [...many].reverse().map(p => ({ ...p, email: 'ada@example.org', owner: { name: p.owner.name, email: 'ada@example.org' }, git: p.id.endsWith('3') ? { display: 'github.com/a/b', url: 'x' } : null })) })
  const { projects } = (await f.call('list', { accountId: ACC })).body
  assert.equal(projects.length, 500)
  assert.equal(projects[0].id, String(519).padStart(24, '0'), 'newest first')
  assert.ok(projects.every((p, i) => i === 0 || p.lastUpdated <= projects[i - 1].lastUpdated))
  assert.ok(projects.some(p => p.archived === true) && projects.some(p => p.trashed === true), 'archived and trashed rows are included')
  assert.ok(projects.every(p => typeof p.archived === 'boolean' && typeof p.trashed === 'boolean'))
  assert.doesNotMatch(JSON.stringify(projects), /@|"url"/, 'no email address or Git URL leaves Writer')
  assert.deepEqual(Object.keys(projects[0]).sort(), ['access', 'archived', 'git', 'id', 'lastUpdated', 'lastUpdatedBy', 'name', 'owner', 'trashed'])
  assert.deepEqual(projects.find(p => p.git).git, { display: 'github.com/a/b' })
  const few = setup({ listProjects: async () => [row(OTHER, { lastUpdated: null }), row(PROJECT)] })
  assert.deepEqual((await few.call('list', { accountId: ACC })).body.projects.map(p => p.id), [PROJECT, OTHER], 'a project without a date comes last')
})
test('display names are first and last name, else the email\'s local part, never the address', () => {
  assert.equal(displayName({ first_name: ' Ada ', last_name: 'Lovelace' }), 'Ada Lovelace')
  assert.equal(displayName({ first_name: '', last_name: '', email: 'grace.hopper@example.org' }), 'grace.hopper')
  assert.equal(displayName({ email: 'not-an-address' }), 'not-an-address')
  assert.equal(displayName(null), '')
})
test('membership follows Overleaf\'s order; link-sharing counts only while link sharing is on; a view-only link hides the owner', () => {
  const U = USER, X = '5'.repeat(24)
  const base = { _id: PROJECT, name: 'P', lastUpdated: new Date('2026-11-09T00:00:00Z'), lastUpdatedBy: X, owner_ref: X, publicAccesLevel: 'private' }
  assert.equal(memberGroup({ ...base, owner_ref: U }, U), 'owned')
  assert.equal(memberGroup({ ...base, collaberator_refs: [U] }, U), 'readAndWrite')
  assert.equal(memberGroup({ ...base, reviewer_refs: [U] }, U), 'review')
  assert.equal(memberGroup({ ...base, readOnly_refs: [U], reviewer_refs: [U] }, U), 'readOnly')
  assert.equal(memberGroup({ ...base, tokenAccessReadAndWrite_refs: [U] }, U), null, 'link sharing turned off')
  assert.equal(memberGroup({ ...base, publicAccesLevel: 'tokenBased', tokenAccessReadAndWrite_refs: [U] }, U), 'tokenReadAndWrite')
  assert.equal(memberGroup({ ...base, publicAccesLevel: 'tokenBased', tokenAccessReadOnly_refs: [U] }, U), 'tokenReadOnly')
  assert.equal(memberGroup(base, U), null)
  const people = new Map([[X, { first_name: 'Grace', last_name: 'Hopper', email: 'g@example.org' }]])
  const [own, viaLink, both] = finishRows([projectFacts({ ...base, owner_ref: U, archived: [U] }, 'owned', U), projectFacts(base, 'tokenReadOnly', U), projectFacts({ ...base, archived: [U], trashed: [U] }, 'readAndWrite', U)], new Map([[U, { first_name: 'Ada', last_name: '' }], ...people]), new Map([[PROJECT, 'github.com/a/b']]))
  assert.deepEqual(own, { id: PROJECT, name: 'P', lastUpdated: '2026-11-09T00:00:00.000Z', access: 'owner', owner: { name: 'Ada' }, lastUpdatedBy: { name: 'Grace Hopper' }, archived: true, trashed: false, git: { display: 'github.com/a/b' } })
  assert.deepEqual([viaLink.access, viaLink.owner, viaLink.lastUpdatedBy], ['view', { name: '' }, null], 'as in Overleaf\'s own list')
  assert.deepEqual([both.archived, both.trashed], [true, false], 'archived and trashed at once shows as archived, as Overleaf does')
  assert.equal(finishRows([projectFacts({ ...base, name: '', lastUpdatedBy: null, lastUpdated: null }, 'readAndWrite', U)], new Map(), new Map())[0].name, 'Untitled project')
})
test('manage: authorization, input, the Writer account and membership come first', async () => {
  const f = setup()
  assert.equal((await f.call('manage', { accountId: ACC, projectId: PROJECT, action: 'archive' }, { ok: false })).statusCode, 401)
  for (const body of [{ accountId: ACC, projectId: 'x', action: 'archive' }, { accountId: ACC, projectId: PROJECT, action: 'explode' }, { accountId: ACC, projectId: PROJECT }, { accountId: '../x', projectId: PROJECT, action: 'archive' }]) {
    assert.equal((await f.call('manage', body)).statusCode, 400, JSON.stringify(body))
  }
  const missing = await f.call('manage', { accountId: 'admin', projectId: PROJECT, action: 'archive' })
  assert.equal(missing.statusCode, 409); assert.equal(missing.body.code, 'WRITER_ACCOUNT_MISSING')
  for (const action of ['rename', 'copy', 'archive', 'unarchive', 'trash', 'untrash', 'delete', 'leave']) {
    const res = await f.manage(OTHER, action, action === 'rename' ? { name: 'New' } : {})
    assert.equal(res.statusCode, 404, action); assert.equal(res.body.error, 'This project is not available to your account.')
  }
  assert.deepEqual(f.done, [])
  const broken = setup({ setArchived: async () => { throw new Error('mongo secret detail') } })
  const res = await broken.manage(PROJECT, 'archive'); assert.equal(res.statusCode, 502); assert.doesNotMatch(JSON.stringify(res.body), /mongo/)
  assert.equal(res.headers['Cache-Control'], 'no-store')
})
test('rename is for the owner, cleans the name like a new project, refuses an empty one and passes Writer\'s refusal on', async () => {
  const f = setup()
  const shared = await f.manage(SHARED, 'rename', { name: 'Mine now' })
  assert.equal(shared.statusCode, 409); assert.equal(shared.body.error, 'Only the owner can rename this project.')
  for (const name of ['  \n ', '', 42, undefined]) {
    const res = await f.manage(PROJECT, 'rename', { name }); assert.equal(res.statusCode, 400, String(name)); assert.equal(res.body.error, 'Name the project.')
  }
  assert.deepEqual(f.done, [])
  const ok = await f.manage(PROJECT, 'rename', { name: ' My\npaper/draft ' })
  assert.deepEqual(f.done, [['rename', USER, PROJECT, 'My paper draft']])
  assert.deepEqual(ok.body, { project: row(PROJECT, { name: 'My paper draft' }) }, 'the row as it is now')
  const refused = setup({ rename: async () => { throw Object.assign(new Error('Writer cannot use this name.'), { status: 400 }) } })
  const res = await refused.manage(PROJECT, 'rename', { name: 'x' }); assert.equal(res.statusCode, 400); assert.equal(res.body.error, 'Writer cannot use this name.')
})
test('copy is for anyone who can open it, defaults to "<name> (copy)" within 150 characters, and returns the original\'s row', async () => {
  const f = setup()
  const res = await f.manage(SHARED, 'copy')
  assert.deepEqual(res.body, { project: STATES[SHARED], copyId: COPY })
  assert.deepEqual(f.done, [['copy', USER, SHARED, 'ATM-Night (copy)']])
  await f.manage(PROJECT, 'copy', { name: ' Draft\t2 ' }); assert.deepEqual(f.done.at(-1), ['copy', USER, PROJECT, 'Draft 2'])
  assert.equal((await f.manage(PROJECT, 'copy', { name: ' ' })).statusCode, 400)
  const long = setup({ projectState: async () => row(PROJECT, { name: 'x'.repeat(150) }) })
  await long.manage(PROJECT, 'copy'); assert.equal(long.done[0][3], 'x'.repeat(143) + ' (copy)', 'the name is shortened so "(copy)" still shows')
  const bad = setup({ copy: async () => 'not-an-id' }); assert.equal((await bad.manage(PROJECT, 'copy')).statusCode, 502)
})
test('archive, unarchive, trash and restore are for any member, for that person only, and answer with the new row', async () => {
  const f = setup()
  for (const [action, kind, on] of [['archive', 'archived', true], ['unarchive', 'archived', false], ['trash', 'trashed', true], ['untrash', 'trashed', false]]) {
    for (const project of [PROJECT, SHARED]) {
      const res = await f.manage(project, action)
      assert.equal(res.statusCode, 200, action); assert.deepEqual(f.done.at(-1), [kind, USER, project, on]); assert.deepEqual(res.body, { project: STATES[project] })
    }
  }
})
test('delete forever is for the owner and only from their trash; leave is for others and only from their trash', async () => {
  const f = setup()
  const notOwner = await f.manage(SHARED_BIN, 'delete')
  assert.equal(notOwner.statusCode, 409); assert.equal(notOwner.body.error, 'Only the owner can delete this project.')
  const notTrashed = await f.manage(PROJECT, 'delete')
  assert.equal(notTrashed.statusCode, 409); assert.equal(notTrashed.body.error, 'Move the project to Trash first.')
  const owner = await f.manage(BIN, 'leave')
  assert.equal(owner.statusCode, 409); assert.equal(owner.body.error, 'The owner cannot leave their own project.')
  const stay = await f.manage(SHARED, 'leave')
  assert.equal(stay.statusCode, 409); assert.equal(stay.body.error, 'Move the project to Trash first.')
  assert.deepEqual(f.done, [])
  assert.deepEqual((await f.manage(BIN, 'delete')).body, { project: null })
  assert.deepEqual((await f.manage(SHARED_BIN, 'leave')).body, { project: null })
  assert.deepEqual(f.done, [['remove', USER, BIN], ['leave', USER, SHARED_BIN]])
})
test('create is idempotent per request, cleans the name, and needs a Writer account', async () => {
  const f = setup()
  const [a, b] = await Promise.all([f.call('create', { accountId: ACC, name: ' My\npaper/draft ', requestId: REQ }), f.call('create', { accountId: ACC, name: 'x', requestId: REQ })])
  assert.deepEqual([a.body, b.body], [{ projectId: 'e'.repeat(24) }, { projectId: 'e'.repeat(24) }]); assert.deepEqual(f.created, [[USER, 'My paper draft']])
  assert.equal((await f.call('create', { accountId: 'admin', name: 'x', requestId: REQ.replace('2', '3') })).body.code, 'WRITER_ACCOUNT_MISSING')
  assert.equal((await f.call('create', { accountId: ACC, name: '  ', requestId: REQ })).statusCode, 400)
  assert.equal((await f.call('create', { accountId: ACC, name: 'x' })).statusCode, 400)
})
test('add-paper checks native write access and passes the choose-a-file answer through', async () => {
  const f = setup()
  assert.equal((await f.call('addPaper', { accountId: ACC, projectId: 'f'.repeat(24), paperId: PAPER })).statusCode, 404)
  assert.equal((await f.call('addPaper', { accountId: ACC, projectId: PROJECT, paperId: PAPER })).body.key, 'k')
  const gone = setup({ canWrite: async () => { throw new Error('project not found') } })
  assert.equal((await gone.call('addPaper', { accountId: ACC, projectId: PROJECT, paperId: PAPER })).statusCode, 404, 'a deleted project is refused, not an outage')
  assert.deepEqual(f.added[0], { accountId: ACC, projectId: PROJECT, userId: USER, paperId: PAPER, documentId: undefined })
  const g = setup({ addPaper: async () => { throw Object.assign(new Error('Choose one.'), { status: 409, files: [{ id: 'a'.repeat(24), path: 'a.bib' }] }) } })
  const res = await g.call('addPaper', { accountId: ACC, projectId: PROJECT, paperId: PAPER })
  assert.equal(res.statusCode, 409); assert.deepEqual(res.body.files, [{ id: 'a'.repeat(24), path: 'a.bib' }])
  const h = setup({ addPaper: async () => { throw new Error('mongo secret detail') } })
  const broken = await h.call('addPaper', { accountId: ACC, projectId: PROJECT, paperId: PAPER }); assert.equal(broken.statusCode, 502); assert.doesNotMatch(JSON.stringify(broken.body), /mongo/)
})

test('create from a template or as a copy passes the choice through; both at once or a bad id is refused', async () => {
  const f = setup()
  assert.deepEqual((await f.call('create', { accountId: ACC, name: 'T', requestId: REQ, template: 'kit-ieee' })).body, { projectId: 'e'.repeat(24) })
  assert.deepEqual(f.created.at(-1), [USER, 'T', { accountId: ACC, template: 'kit-ieee' }])
  await f.call('create', { accountId: ACC, name: 'C', requestId: REQ.replace('2222', '3333'), copyOf: PROJECT })
  assert.deepEqual(f.created.at(-1), [USER, 'C', { accountId: ACC, copyOf: PROJECT }])
  for (const extra of [{ template: 'kit-ieee', copyOf: PROJECT }, { template: '../x' }, { copyOf: 'x' }]) {
    const res = await f.call('create', { accountId: ACC, name: 'N', requestId: REQ.replace('2222', '4444'), ...extra })
    assert.equal(res.statusCode, 400, JSON.stringify(extra)); assert.equal(res.body.error, 'Choose a template or one of your projects.')
  }
  assert.equal(f.created.length, 2)
})

const SCAFFOLD = { mapId: '11111111-1111-4111-8111-111111111111', revision: 2, bibliography: true, sections: [{ id: 'introduction', points: [{ targetId: 'question', type: 'question', label: 'Why?', text: '', version: 'a'.repeat(64) }] }] }
test('create with a scaffold applies it once, inside the request-id rule, and reports the outline', async () => {
  const applied = []
  const f = setup({ applyScaffold: async input => { applied.push(input); return { linked: 1, dropped: 0 } } })
  const [a, b] = await Promise.all([1, 2].map(() => f.call('create', { accountId: ACC, name: 'S', requestId: REQ, scaffold: SCAFFOLD })))
  assert.deepEqual([a.body, b.body], [1, 2].map(() => ({ projectId: 'e'.repeat(24), outline: { linked: 1, dropped: 0 } })))
  assert.equal(f.created.length, 1)
  assert.deepEqual(applied, [{ projectId: 'e'.repeat(24), userId: USER, accountId: ACC, scaffold: SCAFFOLD, blank: true }])
  await f.call('create', { accountId: ACC, name: 'T', requestId: REQ.replace('2222', '3333'), template: 'kit-ieee', scaffold: SCAFFOLD })
  assert.equal(applied[1].blank, false, 'a template keeps its own shape')
  assert.deepEqual(f.created.at(-1), [USER, 'T', { accountId: ACC, template: 'kit-ieee' }], 'the scaffold is not part of the start choice')
})
test('a wrong scaffold is refused before a project is made; a failure after it keeps the project', async () => {
  const f = setup({ applyScaffold: async () => { throw new Error('mongo secret detail') } })
  const bad = await f.call('create', { accountId: ACC, name: 'S', requestId: REQ, scaffold: { ...SCAFFOLD, mapId: 'x' } })
  assert.equal(bad.statusCode, 400); assert.equal(f.created.length, 0)
  const kept = await f.call('create', { accountId: ACC, name: 'S', requestId: REQ, scaffold: SCAFFOLD })
  assert.equal(kept.statusCode, 200); assert.deepEqual(kept.body, { projectId: 'e'.repeat(24), outline: { failed: true } })
})

test('add-paper can ask for the project\'s own bibliography file; a failed outline is reported to the log hook, never to the caller', async () => {
  const f = setup()
  await f.call('addPaper', { accountId: ACC, projectId: PROJECT, paperId: PAPER, ownFile: true })
  assert.equal(f.added[0].ownFile, true)
  assert.equal((await f.call('addPaper', { accountId: ACC, projectId: PROJECT, paperId: PAPER, ownFile: 'yes' })).statusCode, 400)
  const seen = [], g = setup({ applyScaffold: async () => { throw new Error('mongo secret detail') }, onError: (error, context) => seen.push([error.message, context]) })
  const scaffold = { mapId: '33333333-2222-4333-8444-555555555555', revision: 1, bibliography: false, sections: [] }
  const res = await g.call('create', { accountId: ACC, name: 'x', requestId: REQ, scaffold })
  assert.deepEqual(res.body, { projectId: 'e'.repeat(24), outline: { failed: true } })
  assert.deepEqual(seen, [['mongo secret detail', 'scaffold']])
})
test('uses: the person\'s projects (not in their trash) that cite a paper or quote their own highlights on it', async () => {
  const NOTE = '33333333-2222-4333-8444-555555555555', asked = []
  const f = setup({
    listProjects: async () => [row(PROJECT), row(SHARED, { name: 'Shared draft' }), row(BIN, { trashed: true }), row(OTHER, { name: 'Unrelated' })],
    paperUses: async input => { asked.push(input); return { cited: [{ projectId: PROJECT, key: 'gan2019' }, { projectId: PROJECT, key: 'gan2019' }, { projectId: BIN, key: 'x' }], quoted: [{ projectId: SHARED, annotationId: NOTE }] } },
  })
  const { projects } = (await f.call('uses', { accountId: ACC, paperId: PAPER.toUpperCase() })).body
  assert.deepEqual(projects, [{ id: PROJECT, name: 'ATM-Night', keys: ['gan2019'], quotes: [] }, { id: SHARED, name: 'Shared draft', keys: [], quotes: [NOTE] }])
  assert.deepEqual(asked, [{ projectIds: [PROJECT, SHARED, OTHER], paperId: PAPER, accountId: ACC }], 'only member projects outside the trash are searched, for this account\'s quotes')
  assert.deepEqual((await f.call('uses', { accountId: 'admin', paperId: PAPER })).body, { projects: [] }, 'no Writer account yet')
  assert.equal((await f.call('uses', { accountId: ACC, paperId: 'x' })).statusCode, 400)
  assert.equal((await f.call('uses', { accountId: ACC, paperId: PAPER }, { ok: false })).statusCode, 401)
})

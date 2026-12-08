import test from 'node:test'
import assert from 'node:assert/strict'
import { createMapHandlers, createPrivateMapSections, privateLibraryRequest } from '../module/maps/handlers.mjs'
import { createMapLinkStore } from '../module/maps/store.mjs'
import { findMapMarkers, headingTitle, headingInsertPoint } from '../module/maps/markers.mjs'
import { frameAt } from '../module/quotes/frame.mjs'

const PROJECT = 'c'.repeat(24), OTHER_PROJECT = 'e'.repeat(24), MAIN = 'a'.repeat(24), USER = 'd'.repeat(24)
const MAP = '11111111-2222-4333-8444-555555555555', NODE = '22222222-2222-4333-8444-555555555555', OWNER = '99999999-2222-4333-8444-555555555555', OTHER = '88888888-2222-4333-8444-555555555555'
const version = text => text.padEnd(64, '0').slice(0, 64).replace(/[^a-f0-9]/g, 'a')

function memoryCollection() {
  const rows = new Map()
  const match = (row, query) => Object.entries(query).every(([key, value]) => key === '_id' ? row._id === value : row[key] === value)
  return {
    rows,
    find: query => ({ sort: () => ({ limit: () => ({ toArray: async () => [...rows.values()].filter(row => match(row, query)) }) }), limit: () => ({ toArray: async () => [...rows.values()].filter(row => match(row, query)) }) }),
    countDocuments: async query => [...rows.values()].filter(row => match(row, query)).length,
    findOne: async query => rows.get(query._id) || null,
    insertOne: async row => { rows.set(row._id, row) },
    updateOne: async (query, change) => { const row = rows.get(query._id); if (!row || !match(row, query)) return { matchedCount: 0 }; Object.assign(row, change.$set); return { matchedCount: 1 } },
    deleteOne: async query => ({ deletedCount: rows.delete(query._id) ? 1 : 0 }),
  }
}

function setup() {
  const state = { text: '\\documentclass{article}\n\\begin{document}\n\\section{Method \\& setup}\nWe map tone.\n\\end{document}\n', account: OWNER, node: { label: 'Pilot result', text: 'accuracy +1.2 points' }, revision: 1, exists: true }
  const target = () => ({ id: NODE, type: 'experiment', label: state.node.label, text: state.node.text, version: version(state.node.text.replace(/\W/g, '')) })
  const library = {
    maps: async accountId => accountId === OWNER ? [{ id: MAP, question: 'When does it help?', revision: state.revision }] : [],
    map: async (accountId, id) => accountId === OWNER && id === MAP ? { id: MAP, question: 'When does it help?', revision: state.revision, targets: state.exists ? [target()] : [] } : null,
    mapState: async (accountId, items) => new Map(items.map(item => { const now = target(); return [item.mapId + ':' + item.targetId, accountId !== OWNER || !state.exists ? { state: 'gone' } : { state: now.version === item.version ? 'current' : 'outdated', label: now.label, text: now.text, version: now.version, revision: state.revision }] })),
  }
  const collection = memoryCollection(), store = createMapLinkStore({ collection })
  const handlers = createMapHandlers({ userId: () => USER, accountFor: async () => state.account, library, links: async () => store, readSources: async () => ({ documents: [{ id: MAIN, path: 'main.tex', version: 1, text: state.text }], limited: [] }), publicOrigin: () => 'https://library.test' })
  const call = async (name, input = {}) => {
    let status = 200, json
    const res = { set: () => res, status: code => { status = code; return res }, json: value => { json = value } }
    await handlers[name]({ params: { Project_id: PROJECT }, body: input }, res)
    return { status, json }
  }
  const insertAfterHeading = body => { const at = state.text.indexOf('\\section{Method \\& setup}') + '\\section{Method \\& setup}'.length; state.text = state.text.slice(0, at) + frameAt(body, state.text, at) + state.text.slice(at) }
  return { state, call, collection, store, insertAfterHeading }
}

test('link a section under its heading; the owner sees state, then/now preview and the map link; review overwrites the snapshot', async () => {
  const { state, call, collection, insertAfterHeading } = setup()
  assert.equal((await call('maps')).json.maps[0].id, MAP)
  const plan = (await call('plan', { mapId: MAP, targetId: NODE })).json
  assert.match(plan.body, /^% litralib:map [a-z2-7]{8}$/)
  assert.equal((await call('record', { linkId: plan.linkId, mapId: MAP, targetId: NODE })).status, 409, 'not in the source yet')
  state.text = state.text.replace('We map tone.\n', 'We map tone.\n' + plan.body + '\n')
  assert.equal((await call('record', { linkId: plan.linkId, mapId: MAP, targetId: NODE })).status, 409, 'a marker under prose, not a heading, is refused')
  state.text = state.text.replace(plan.body + '\n', '')
  insertAfterHeading(plan.body)
  assert.match(state.text, /\\section\{Method \\& setup\}\n% litralib:map [a-z2-7]{8}\nWe map/)
  const recorded = await call('record', { linkId: plan.linkId, mapId: MAP, targetId: NODE })
  assert.equal(recorded.status, 200); assert.equal(recorded.json.heading, 'Method & setup')

  let [link] = (await call('list')).json.links
  assert.deepEqual([link.mine, link.draft, link.state, link.label, link.heading], [true, 'present', 'current', 'Pilot result', 'Method & setup'])
  assert.equal(link.url, `https://library.test/research.html?id=${MAP}&node=${NODE}`)
  state.node = { label: 'Pilot result', text: 'accuracy +0.4 points' }; state.revision = 2
  ;[link] = (await call('list')).json.links
  assert.equal(link.state, 'outdated')
  assert.deepEqual(link.preview, { then: { label: 'Pilot result', text: 'accuracy +1.2 points' }, now: { label: 'Pilot result', text: 'accuracy +0.4 points' } })
  const before = state.text
  assert.equal((await call('review', { linkId: link.linkId })).status, 200)
  assert.equal(state.text, before, 'reviewing never rewrites the manuscript')
  assert.equal([...collection.rows.values()][0].snapshot, 'accuracy +0.4 points', 'Mark reviewed overwrites the stored snapshot')
  assert.equal((await call('list')).json.links[0].state, 'current')
  state.exists = false
  ;[link] = (await call('list')).json.links
  assert.deepEqual([link.state, link.url, link.preview], ['gone', null, undefined])
  assert.equal((await call('review', { linkId: link.linkId })).status, 409)
})

test('collaborators see only that a section has a link; never the target, state, snapshot or map link', async () => {
  const { state, call, collection, insertAfterHeading } = setup()
  const plan = (await call('plan', { mapId: MAP, targetId: NODE })).json
  insertAfterHeading(plan.body)
  await call('record', { linkId: plan.linkId, mapId: MAP, targetId: NODE })
  state.node = { label: 'Pilot result', text: 'PRIVATE_NEW_TEXT' }
  for (const viewer of [OTHER, null]) {
    state.account = viewer
    const listed = (await call('list')).json
    assert.deepEqual(Object.keys(listed.links[0]).sort(), ['draft', 'heading', 'linkId', 'mine', 'where'])
    assert.doesNotMatch(JSON.stringify(listed), /accuracy|PRIVATE_NEW_TEXT|Pilot result|research\.html|11111111/)
  }
  state.account = OTHER
  assert.equal((await call('plan', { mapId: MAP, targetId: NODE })).status, 404, "nobody links another account's map")
  assert.equal((await call('review', { linkId: plan.linkId })).status, 404)
  assert.equal((await call('remove', { linkId: plan.linkId })).status, 403, 'others cannot drop a link whose marker is present')
  state.text = state.text.replace(/% litralib:map .*\n/, '')
  assert.equal((await call('remove', { linkId: plan.linkId })).json.removed, true, 'anyone may forget a link whose marker is gone')
  assert.equal(collection.rows.size, 0, 'removing deletes the stored snapshot')
  state.account = null
  for (const name of ['maps', 'plan', 'record']) assert.equal((await call(name, { mapId: MAP, targetId: NODE, linkId: plan.linkId })).status, 403)
})

test('the library gets the account\'s own linked sections only in projects its Writer user can read', async () => {
  const { store, state, insertAfterHeading, call } = setup()
  const plan = (await call('plan', { mapId: MAP, targetId: NODE })).json
  insertAfterHeading(plan.body)
  await call('record', { linkId: plan.linkId, mapId: MAP, targetId: NODE })
  await store.record({ projectId: OTHER_PROJECT, linkId: 'zzzz2345', accountId: OWNER, userId: USER, mapId: MAP, targetId: NODE, targetType: 'experiment', label: 'x', version: 'a'.repeat(64), revision: 1, snapshot: '' })
  const access = new Set([PROJECT])
  const sections = createPrivateMapSections({ authorized: req => req.ok, userForAccount: async id => id === OWNER ? USER : null, canRead: async (user, project) => access.has(project), projectName: async () => 'ATM-Night', links: async () => store, readSources: async () => ({ documents: [{ id: MAIN, path: 'main.tex', version: 1, text: state.text }] }), writerOrigin: () => 'https://writer.test/writer/' })
  const ask = async (input, ok = true) => { let status = 200, json; const res = { set: () => res, status: code => { status = code; return res }, json: value => { json = value } }; await sections({ ok, body: input }, res); return { status, json } }
  assert.deepEqual((await ask({ accountId: OWNER, mapId: MAP })).json.sections, [{ projectId: PROJECT, projectName: 'ATM-Night', heading: 'Method & setup', targetId: NODE, url: `https://writer.test/writer/project/${PROJECT}` }])
  assert.deepEqual((await ask({ accountId: OTHER, mapId: MAP })).json.sections, [], 'another account has no links')
  assert.equal((await ask({ accountId: OWNER, mapId: MAP }, false)).status, 401)
  assert.equal((await ask({ accountId: '../x', mapId: MAP })).status, 400)
})

test('heading titles and markers', () => {
  assert.equal(headingTitle('\\subsection*[short]{A \\emph{bold} claim: 50\\% {gain}}\n'), 'A bold claim: 50% gain')
  assert.equal(headingTitle('no heading here'), '')
  const markers = findMapMarkers({ documents: [{ id: MAIN, path: 'ch.tex', version: 1, text: '\\chapter{Results}\n% litralib:map abcd2345\ntext % litralib:map qqqq2345\n' }, { id: 'b'.repeat(24), path: 'n.md', text: '% litralib:map rrrr2345\n' }] })
  assert.equal(markers.get('abcd2345')[0].heading, 'Results')
  assert.equal(markers.has('qqqq2345'), false); assert.equal(markers.has('rrrr2345'), false)
  assert.equal(findMapMarkers({ documents: [{ id: MAIN, path: 'a.tex', text: '\\section{Intro}\nSome prose.\n% litralib:map abcd2345\n' }] }).get('abcd2345')[0].heading, '', 'under prose there is no heading')
  assert.equal(findMapMarkers({ documents: [{ id: MAIN, path: 'a.tex', text: '\\section{50\\% gain}\n% litralib:map abcd2345\n' }] }).get('abcd2345')[0].heading, '50% gain', 'an escaped percent is not a comment')
  assert.equal(findMapMarkers({ documents: [{ id: MAIN, path: 'a.tex', text: '\\section{Two} % own note\n% litralib:map abcd2345\n% litralib:map efgh2345\n' }] }).get('efgh2345')[0].heading, 'Two', 'stacked links share the heading')
  assert.equal(findMapMarkers({ documents: [{ id: MAIN, path: 'a.tex', text: '\\section{Long\ntitle}\n% litralib:map abcd2345\n' }] }).get('abcd2345')[0].heading, 'Long title', 'a heading spanning lines')
  assert.equal(findMapMarkers({ documents: [{ id: MAIN, path: 'a.tex', text: '\\section{Intro}\\label{sec:intro} % note\n% litralib:map abcd2345\n' }] }).get('abcd2345')[0].heading, 'Intro', 'a label after the heading')
})

test('the browser puts the marker at the end of the heading line, never after prose', () => {
  const text = 'x\n\\section[S]{Long {nested}\ntitle}\\label{sec:a} % own\nBody\n\\subsection{B} prose here\n\\section{C}'
  const at = headingInsertPoint(text, 2)
  assert.equal(text.slice(0, at).endsWith('% own'), true)
  const placed = text.slice(0, at) + frameAt('% litralib:map abcd2345', text, at) + text.slice(at)
  assert.equal(findMapMarkers({ documents: [{ id: MAIN, path: 'a.tex', text: placed }] }).get('abcd2345')[0].heading, 'Long nested title')
  assert.equal(headingInsertPoint(text, text.indexOf('\\subsection')), null, 'prose after the heading')
  assert.equal(headingInsertPoint(text, text.indexOf('Body')), null, 'not a heading')
  assert.equal(headingInsertPoint(text, text.lastIndexOf('\\section')), text.length, 'last line without a newline')
})

test('the private map-sections call must be direct loopback with the shared secret, never via the gateway', () => {
  const secret = 'ab'.repeat(32)
  const req = (headers = {}, remoteAddress = '127.0.0.1') => ({ socket: { remoteAddress }, headers: { authorization: 'Bearer ' + secret, ...headers } })
  assert.equal(privateLibraryRequest(req(), secret), true)
  assert.equal(privateLibraryRequest(req({}, '::ffff:127.0.0.1'), secret), true)
  assert.equal(privateLibraryRequest(req({}, '10.0.0.2'), secret), false, 'not loopback')
  assert.equal(privateLibraryRequest(req({ 'x-forwarded-for': '127.0.0.1' }), secret), false, 'came through the gateway')
  assert.equal(privateLibraryRequest(req({ 'cf-connecting-ip': '1.2.3.4' }), secret), false)
  assert.equal(privateLibraryRequest(req({ authorization: 'Bearer ' + 'cd'.repeat(32) }), secret), false, 'wrong secret')
  assert.equal(privateLibraryRequest(req({ authorization: undefined }), secret), false)
  assert.equal(privateLibraryRequest(req(), undefined), false, 'no secret configured')
})

test('many links with note lines under one heading all belong to that heading', () => {
  const ids = Array.from({ length: 12 }, (_, i) => 'abcd' + String(2345 + i).replace(/[0189]/g, '7'))
  const text = '\\section{Intro}\n' + ids.map((id, i) => `% litralib:map ${id}\n% Claim: point ${i} ${'x'.repeat(140)}\n`).join('') + 'Prose here.\n% litralib:map zzzz2345\n'
  const markers = findMapMarkers({ documents: [{ id: MAIN, path: 'main.tex', version: 1, text }] })
  assert.deepEqual([...new Set(ids)].map(id => markers.get(id)[0].heading), [...new Set(ids)].map(() => 'Intro'))
  assert.equal(markers.get('zzzz2345')[0].heading, '', 'a marker after prose is still under no heading')
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { createReferenceHandlers } from '../module/references/handlers.mjs'
import { createReferenceStore } from '../module/references/store.mjs'
import { createReferenceLibrary, validPaper } from '../module/references/library.mjs'

const PROJECT = 'c'.repeat(24), BIB = 'a'.repeat(24), USER = 'd'.repeat(24), F1 = '1'.repeat(64), F2 = '2'.repeat(64)
const paper = { id: '11111111-2222-4333-8444-555555555555', type: 'article', title: 'Adaptive Tone Mapping', authors: 'Ines Halvorsen', year: '2026', journal: 'Fixture Journal', booktitle: '', volume: '', number: '', pages: '', publisher: '', doi: '10.1000/atmnight', arxiv: '', url: '', fingerprint: F1 }

// In-memory stand-in for the Mongo collection operations the store uses.
function memoryCollection() {
  const rows = new Map()
  return {
    rows,
    find: query => ({ sort: () => ({ limit: () => ({ toArray: async () => [...rows.values()].filter(row => row.project === query.project).sort((a, b) => a.key.localeCompare(b.key)) }) }) }),
    countDocuments: async query => [...rows.values()].filter(row => row.project === query.project).length,
    findOne: async query => rows.get(query._id) || null,
    updateOne: async (query, change, options = {}) => {
      const row = rows.get(query._id)
      if (!row && !options.upsert) return { matchedCount: 0 }
      if (row && query.paperId && row.paperId !== query.paperId) return { matchedCount: 0 }
      rows.set(query._id, { ...(row || change.$setOnInsert), ...change.$set, _id: query._id })
      return { matchedCount: row ? 1 : 0 }
    },
    deleteOne: async query => ({ deletedCount: rows.delete(query._id) ? 1 : 0 }),
  }
}

function setup({ account = 'acc-1', bib = '' } = {}) {
  const state = { bib, version: 4, paper: { ...paper } }
  const collection = memoryCollection(), store = createReferenceStore({ collection })
  const library = {
    search: async () => [state.paper],
    papers: async (accountId, ids) => new Map(ids.map(id => [id, id === paper.id ? state.paper : null])),
  }
  const handlers = createReferenceHandlers({
    userId: () => USER, accountFor: async () => account, library, store: async () => store,
    readBibliography: async () => ({ documents: [{ id: BIB, path: 'refs.bib', text: state.bib, version: state.version }], limited: [] }),
    publicOrigin: () => 'https://library.test',
  })
  const call = async (name, input = {}) => {
    let status = 200, json
    const res = { set: () => res, status: code => { status = code; return res }, json: value => { json = value } }
    await handlers[name]({ params: { Project_id: PROJECT }, body: input }, res)
    return { status, json }
  }
  return { state, call, collection }
}

test('plan, add in the editor, link, then see library changes and refresh after an update', async () => {
  const { state, call, collection } = setup({ bib: '@article{old, title={Other}}\n' })
  const plan = (await call('plan', { paperId: paper.id })).json
  assert.equal(plan.matches.length, 0)
  assert.equal(plan.add.key, 'halvorsen2026adaptive')
  assert.equal((await call('link', { paperId: paper.id, key: plan.add.key, documentId: BIB })).status, 409, 'not in the source yet')

  state.bib += plan.add.insert; state.version++ // what the editor did
  const linked = await call('link', { paperId: paper.id, key: plan.add.key, documentId: BIB })
  assert.equal(linked.status, 200)
  assert.equal(linked.json.url, 'https://library.test/#paper=' + paper.id)
  assert.equal(collection.rows.get(PROJECT + ':halvorsen2026adaptive').fingerprint, F1)

  let links = (await call('list')).json
  assert.deepEqual(links.links.map(({ key, status, title }) => ({ key, status, title })), [{ key: 'halvorsen2026adaptive', status: 'current', title: 'Adaptive Tone Mapping' }])
  assert.equal((await call('plan', { paperId: paper.id })).json.matches[0].reason, 'linked', 'adding again offers the linked entry')

  state.paper = { ...paper, volume: '35', fingerprint: F2 } // library record changed
  links = (await call('list')).json
  const changed = links.links[0]
  assert.equal(changed.status, 'changed')
  assert.ok(changed.changes.some(item => item.field === 'volume' && item.after === '35'))
  assert.equal((await call('updated', { key: changed.key })).status, 409, 'source still differs')

  state.bib = state.bib.slice(0, changed.from) + changed.after + state.bib.slice(changed.from + changed.before.length) // editor applied it
  assert.equal((await call('updated', { key: changed.key })).status, 200)
  assert.equal(collection.rows.get(PROJECT + ':halvorsen2026adaptive').fingerprint, F2)
  assert.equal((await call('list')).json.links[0].status, 'current')

  assert.equal((await call('unlink', { key: 'halvorsen2026adaptive' })).json.removed, true)
  assert.equal((await call('list')).json.links.length, 0)
})

test('without a library account the viewer sees links as unavailable and cannot search, plan or link', async () => {
  const { call, collection } = setup({ account: null, bib: '@article{k, title={T}}' })
  collection.rows.set(PROJECT + ':k', { project: PROJECT, key: 'k', paperId: paper.id, documentId: BIB, fingerprint: F1 })
  const list = (await call('list')).json
  assert.equal(list.signedIn, false)
  assert.equal(list.links[0].status, 'unavailable')
  assert.equal(list.links[0].title, null)
  for (const name of ['search', 'plan', 'link']) assert.equal((await call(name, { paperId: paper.id, key: 'k', documentId: BIB })).status, 403)
})

test('bad input is refused before any library or source read', async () => {
  const { call } = setup()
  assert.equal((await call('plan', { paperId: 'x' })).status, 400)
  assert.equal((await call('plan', { paperId: paper.id, documentId: '../x' })).status, 400)
  assert.equal((await call('link', { paperId: paper.id, key: 'a b', documentId: BIB })).status, 400)
  assert.equal((await call('search', { search: 'x'.repeat(301) })).status, 400)
})

test('library client checks configuration, maps refusals and drops malformed records', async () => {
  assert.equal(createReferenceLibrary({ origin: 'https://example.com', secret: 'a'.repeat(64) }).ready, false, 'loopback only')
  let sent
  const ok = createReferenceLibrary({ origin: 'http://127.0.0.1:3210', secret: 'a'.repeat(64), fetcher: async (url, init) => { sent = { url, init }; return new Response(JSON.stringify({ data: { papers: { [paper.id]: paper, ['22222222-2222-4333-8444-555555555555']: { id: 'x' } } } })) } })
  const result = await ok.papers('acc-1', [paper.id, '22222222-2222-4333-8444-555555555555'])
  assert.equal(sent.url, 'http://127.0.0.1:3210/api/writing/library')
  assert.equal(JSON.parse(sent.init.body).accountId, 'acc-1')
  assert.equal(result.get(paper.id).title, paper.title)
  assert.equal(result.get('22222222-2222-4333-8444-555555555555'), null)
  const refused = createReferenceLibrary({ origin: 'http://127.0.0.1:3210', secret: 'a'.repeat(64), fetcher: async () => new Response('{}', { status: 403 }) })
  await assert.rejects(refused.search('acc-1', ''), error => error.status === 403)
  assert.equal(validPaper({ ...paper, title: 5 }), null)
})

test('\\cite{ completion suggests the key each library paper has or would get, without writing anything', async () => {
  const { state, call, collection } = setup({ bib: '@article{halvorsen2026adaptive, title={Taken key, unrelated}}\n' })
  const answer = await call('complete', { search: 'tone' })
  assert.equal(answer.status, 200)
  assert.deepEqual(answer.json.papers.map(item => [item.key, item.inProject]), [['halvorsen2026adaptivea', false]], 'the taken key gets a suffix')
  assert.equal(collection.rows.size, 0, 'nothing linked or written')
  assert.equal((await call('complete', { search: 'e' })).status, 400)
  state.bib = '@article{mine, title={Adaptive Tone Mapping}, doi={10.1000/atmnight}}\n'
  assert.deepEqual((await call('complete', { search: 'tone' })).json.papers.map(item => [item.key, item.inProject]), [['mine', true]], 'an entry with the same DOI is the one to cite')
})

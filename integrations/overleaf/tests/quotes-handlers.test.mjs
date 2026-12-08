import test from 'node:test'
import assert from 'node:assert/strict'
import { createQuoteHandlers } from '../module/quotes/handlers.mjs'
import { createQuoteStore } from '../module/quotes/store.mjs'
import { validHighlight } from '../module/references/library.mjs'
import { frameAt } from '../module/quotes/frame.mjs'

const PROJECT = 'c'.repeat(24), MAIN = 'a'.repeat(24), USER = 'd'.repeat(24)
const PAPER = '11111111-2222-4333-8444-555555555555', NOTE = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', OWNER = '99999999-2222-4333-8444-555555555555', OTHER = '88888888-2222-4333-8444-555555555555'
const highlight = { id: NOTE, source: 'pdf', fingerprint: 'f'.repeat(32), page: 3, quote: 'Tone is mapped adaptively.', comment: 'PRIVATE_READING_NOTE', color: 'yellow', updatedAt: '2026-11-08T00:00:00Z', version: 'e'.repeat(64) }

function memoryCollection() {
  const rows = new Map()
  return {
    rows,
    find: query => ({ sort: () => ({ limit: () => ({ toArray: async () => [...rows.values()].filter(row => row.project === query.project) }) }) }),
    countDocuments: async query => [...rows.values()].filter(row => row.project === query.project).length,
    findOne: async query => rows.get(query._id) || null,
    insertOne: async row => { rows.set(row._id, row) },
    deleteOne: async query => ({ deletedCount: rows.delete(query._id) ? 1 : 0 }),
  }
}

function setup() {
  const state = { text: '\\documentclass{article}\n\\begin{document}\nIntro text.\n\\end{document}\n', account: OWNER, highlights: { [OWNER]: [highlight] }, linked: true, down: false }
  const collection = memoryCollection(), store = createQuoteStore({ collection })
  const library = {
    highlights: async (accountId, paperId) => { if (state.down) throw Error('down'); return paperId === PAPER ? state.highlights[accountId] || [] : [] },
    highlightState: async (accountId, items) => new Map(items.map(item => [item.paperId + ':' + item.annotationId, (state.highlights[accountId] || []).some(h => h.id === item.annotationId && h.version === item.version) ? 'current' : 'gone'])),
    papers: async (accountId, ids) => { if (state.down) throw Error('down'); return new Map(ids.map(id => [id, accountId === OTHER ? { id } : null])) },
  }
  const handlers = createQuoteHandlers({
    userId: () => USER, accountFor: async () => state.account, library,
    quotes: async () => store, links: async () => ({ list: async () => state.linked ? [{ key: 'halvorsen2026adaptive', paperId: PAPER }] : [] }),
    readSources: async () => ({ documents: [{ id: MAIN, path: 'main.tex', version: 1, text: state.text }], limited: [] }),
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

test('plan, insert in the editor, record; the inserter sees the highlight state and the reader link', async () => {
  const { state, call, collection } = setup()
  const own = (await call('highlights', { paperId: PAPER })).json.highlights
  assert.equal(own[0].comment, 'PRIVATE_READING_NOTE', 'the owner sees their own note to decide whether to include it')
  const plan = (await call('plan', { paperId: PAPER, annotationId: NOTE, key: 'halvorsen2026adaptive' })).json
  assert.match(plan.body, /^``Tone is mapped adaptively\.''~\\cite\{halvorsen2026adaptive\}\n% litralib:quote [a-z2-7]{8}$/)
  assert.doesNotMatch(plan.body, /PRIVATE_READING_NOTE|PDF p\./, 'note and page only on request')
  assert.equal((await call('record', { anchorId: plan.anchorId, paperId: PAPER, annotationId: NOTE, key: 'halvorsen2026adaptive' })).status, 409, 'not in the source yet')

  const at = state.text.indexOf('Intro text.') + 'Intro text.'.length
  state.text = state.text.slice(0, at) + frameAt(plan.body, state.text, at) + state.text.slice(at) // what the editor did
  assert.equal((await call('record', { anchorId: plan.anchorId, paperId: PAPER, annotationId: NOTE, key: 'halvorsen2026adaptive' })).status, 200)
  const row = [...collection.rows.values()][0]
  assert.deepEqual([row.accountId, row.page, row.source, row.version], [OWNER, 3, 'pdf', 'e'.repeat(64)])
  assert.doesNotMatch(JSON.stringify(row), /Tone|PRIVATE/, 'rows hold no quote or note text')

  let [item] = (await call('list')).json.quotes
  assert.deepEqual([item.mine, item.draft, item.source], [true, 'present', 'current'])
  assert.equal(item.url, `https://library.test/#read=${PAPER}&page=3&source=pdf&annotation=${NOTE}`)
  assert.equal(item.where[0].path, 'main.tex')

  state.highlights[OWNER] = [] // deleted in the library
  ;[item] = (await call('list')).json.quotes
  assert.equal(item.source, 'gone'); assert.equal(item.url, null)
  state.text = state.text.replace(/% litralib:quote .*\n/, '')
  ;[item] = (await call('list')).json.quotes
  assert.equal(item.draft, 'missing')
  assert.equal((await call('remove', { anchorId: item.anchorId })).json.removed, true)
  assert.equal((await call('list')).json.quotes.length, 0)
})

test('another collaborator sees only paper availability, never the annotation state or link', async () => {
  const { state, call } = setup()
  const plan = (await call('plan', { paperId: PAPER, annotationId: NOTE, key: 'halvorsen2026adaptive' })).json
  state.text += frameAt(plan.body, state.text, state.text.length)
  await call('record', { anchorId: plan.anchorId, paperId: PAPER, annotationId: NOTE, key: 'halvorsen2026adaptive' })
  state.account = OTHER
  let [item] = (await call('list')).json.quotes
  assert.deepEqual([item.mine, item.source, item.page], [false, 'available', null], 'the PDF page is not in the draft, so others do not get it')
  assert.equal(item.url, `https://library.test/#paper=${PAPER}`, 'only the paper for someone else')
  assert.equal(Object.hasOwn(item, 'accountId'), false)
  state.highlights[OWNER] = []
  ;[item] = (await call('list')).json.quotes
  assert.equal(item.source, 'available', "the owner deleting it is not visible to others")
  state.account = null
  ;[item] = (await call('list')).json.quotes
  assert.equal(item.source, 'unavailable')
  for (const name of ['highlights', 'plan', 'record']) assert.equal((await call(name, { paperId: PAPER, annotationId: NOTE, key: 'halvorsen2026adaptive', anchorId: plan.anchorId })).status, 403)
  state.account = OTHER
  assert.equal((await call('plan', { paperId: PAPER, annotationId: NOTE, key: 'halvorsen2026adaptive' })).status, 404, "cannot quote someone else's highlight")
})

test('opt-in note and page, linked key required, duplicates refused, outage degrades', async () => {
  const { state, call } = setup()
  const plan = (await call('plan', { paperId: PAPER, annotationId: NOTE, key: 'halvorsen2026adaptive', includeNote: true, includePage: true })).json
  plan.insert = frameAt(plan.body, 'x\n', 1) // inserted at the end of a line
  assert.match(plan.insert, /^\n``Tone is mapped adaptively\.''~\\cite\[PDF p\.~3\]\{halvorsen2026adaptive\}\n% Note: PRIVATE_READING_NOTE\n% litralib:quote /)
  assert.equal((await call('plan', { paperId: PAPER, annotationId: NOTE, key: 'other' })).status, 409)
  state.linked = false
  assert.equal((await call('plan', { paperId: PAPER, annotationId: NOTE, key: 'halvorsen2026adaptive' })).status, 409)
  state.linked = true
  state.text += plan.insert + plan.insert + '\n'
  assert.equal((await call('record', { anchorId: plan.anchorId, paperId: PAPER, annotationId: NOTE, key: 'halvorsen2026adaptive' })).status, 409, 'marker twice')
  assert.equal((await call('plan', { paperId: 'x', annotationId: NOTE, key: 'k' })).status, 400)
  state.text = state.text.replace(plan.insert, '')
  assert.equal((state.text.match(/litralib:quote/g) || []).length, 1)
  await call('record', { anchorId: plan.anchorId, paperId: PAPER, annotationId: NOTE, key: 'halvorsen2026adaptive', includePage: true })
  state.account = OTHER
  const [shown] = (await call('list')).json.quotes
  assert.equal(shown.page, 3, 'the page is in the draft, so others may see it')
  assert.equal(shown.url, `https://library.test/#read=${PAPER}&page=3&source=pdf`, 'page link without the annotation for others')
  state.down = true
  assert.equal((await call('list')).json.quotes[0].source, 'unknown')
  assert.equal(validHighlight({ ...highlight, source: 'file:/x' }), null)
  assert.equal(validHighlight({ ...highlight }).quote, highlight.quote)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { noteInsertion, noteLines } from '../module/notes/format.mjs'
import { createNotesHandlers } from '../module/notes/handlers.mjs'
import { validNotes } from '../module/references/library.mjs'
import { frameAt } from '../module/quotes/frame.mjs'

const PAPER = '11111111-2222-4333-8444-555555555555', NOTE = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', OWNER = '99999999-2222-4333-8444-555555555555', OTHER = '88888888-2222-4333-8444-555555555555'
const notes = {
  title: 'Tone\nMapping', abstract: 'We map tone.\r\nThen we enhance 50% & more.\u2028Last line.\rCR line.',
  personal: [{ id: NOTE, kind: 'highlight', source: 'pdf', page: 7, quote: 'Tone fell.', comment: 'Compare\nwith ours', updatedAt: '' }],
  summary: { status: 'outdated', createdAt: '2026-11-08T01:02:03Z', fields: { tldr: ['Short.'], results: ['R1', 'R2\nmore'] } },
}

test('every inserted line is a comment, the header names the kind, provenance link last', () => {
  const abstract = noteInsertion({ kind: 'abstract' }, notes, 'halvorsen2026', 'https://lib.test/#paper=' + PAPER)
  assert.equal(abstract, ['% From the paper (abstract) — Tone Mapping [halvorsen2026]', '% We map tone.', '% Then we enhance 50% & more.', '% Last line.', '% CR line.', '% LitraLib: https://lib.test/#paper=' + PAPER].join('\n'))
  const mine = noteInsertion({ kind: 'note', note: notes.personal[0] }, notes, 'halvorsen2026')
  assert.equal(mine, '% My note, PDF p. 7 — Tone Mapping [halvorsen2026]\n% On: “Tone fell.”\n% Compare\n% with ours')
  const generated = noteInsertion({ kind: 'summary', field: 'results' }, notes, 'halvorsen2026')
  assert.match(generated, /^% Generated summary \(Pi, 2026-11-08, outdated: the paper changed since, not reviewed\), Results — /)
  assert.match(generated, /\n% - R1\n% - R2\n%   more$/)
  for (const block of [abstract, mine, generated]) for (const line of block.split('\n')) assert.match(line, /^%( |$)/, 'no line escapes the comment: ' + JSON.stringify(line))
  assert.deepEqual(noteLines('a\u0085b\vc\fd\x01e'), ['a', 'b', 'c', 'de'])
  assert.throws(() => noteInsertion({ kind: 'summary', field: 'equations' }, notes, 'k'))
  assert.throws(() => noteInsertion({ kind: 'abstract' }, { ...notes, abstract: ' ' }, 'k'))
  const placed = 'Prose here.\n'.slice(0, 5) + frameAt(mine, 'Prose here.\n', 5) + 'Prose here.\n'.slice(5)
  assert.equal(placed, 'Prose\n' + mine + '\n here.\n', 'framed on its own lines mid-line')
})

test('reading notes go only to the signed-in account, only for a key linked here; nothing is stored', async () => {
  const state = { account: OWNER, linked: true }
  const library = { notes: async (accountId, paperId) => paperId === PAPER ? validNotes({ ...notes, personal: accountId === OWNER ? notes.personal : [] }) : null }
  const handlers = createNotesHandlers({ accountFor: async () => state.account, library, links: async () => ({ list: async () => state.linked ? [{ key: 'halvorsen2026', paperId: PAPER }] : [] }), publicOrigin: () => 'https://lib.test/' })
  const call = async input => { let status = 200, json; const res = { set: () => res, status: code => { status = code; return res }, json: value => { json = value } }; await handlers.read({ params: { Project_id: 'c'.repeat(24) }, body: input }, res); return { status, json } }
  const own = await call({ key: 'halvorsen2026' })
  assert.equal(own.status, 200)
  assert.equal(own.json.personal[0].comment, 'Compare\nwith ours')
  assert.equal(own.json.links.notes[NOTE], `https://lib.test/#read=${PAPER}&page=7&source=pdf&annotation=${NOTE}`)
  state.account = OTHER
  assert.deepEqual((await call({ key: 'halvorsen2026' })).json.personal, [], 'a collaborator gets only their own notes')
  state.account = null
  assert.equal((await call({ key: 'halvorsen2026' })).status, 403)
  state.account = OWNER; state.linked = false
  assert.equal((await call({ key: 'halvorsen2026' })).status, 409)
  assert.equal((await call({})).status, 400)
  assert.deepEqual(validNotes({ title: 't', summary: { status: 'current', fields: { equations: ['x'], tldr: ['y'] } } }).summary.fields, { tldr: ['y'] })
  assert.deepEqual(validNotes({ personal: [{ id: NOTE, kind: 'note', source: 'file:/etc', page: 1, comment: 'x' }] }).personal, [], 'odd sources are dropped')
})

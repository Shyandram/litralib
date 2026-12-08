// Agent changes shown inline, on Writer's server (in-memory project, library and store): a turn applied by this release
// counts its places and serves the undecided ones of a document to its asker only; Keep and Revert are recorded per
// place; Undo (Revert all) puts back only the undecided places; a new file is reverted on its own; turns from before
// this release keep the full Undo.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createAgentTurns } from '../module/agent/turns.mjs'
import { createAgentStore, createMemoryCollection } from '../module/agent/store.mjs'

const P = 'a'.repeat(24), U = 'b'.repeat(24), OTHER = '9'.repeat(24), ACCOUNT = '11111111-2222-4333-8444-555555555555'
const MAIN = 'c'.repeat(24), INTRO = 'd'.repeat(24)
const mainText = '\\documentclass{article}\n\\begin{document}\n\\input{intro}\nHelo world.\n\nResults are good.\n\\end{document}'
const agentMain = mainText.replace('Helo world.', 'Hello world.').replace('Results are good.', 'Results are very good.')
const introText = 'Intro line one.\nIntro line two.'

function setup({ files = { 'main.tex': agentMain }, review = false, base = mainText } = {}) {
  const docs = new Map([[MAIN, { path: 'main.tex', text: base, version: 5 }], [INTRO, { path: 'intro.tex', text: introText, version: 2 }]])
  const collection = createMemoryCollection(), clock = { now: Date.now() }
  const result = { answer: 'Done.', files, bases: Object.fromEntries(Object.keys(files).filter(path => path !== 'new.tex').map(path => [path, path === 'main.tex' ? base : introText])), activity: [], model: 'fixture' }
  const deps = {
    store: createAgentStore({ collection, clock: () => clock.now }),
    library: { start: async () => ({ id: 'job-1', status: 'queued' }), status: async () => ({ id: 'job-1', status: 'completed', result }), cancel: async () => ({}) },
    readSources: async () => ({ documents: [...docs].map(([id, doc]) => ({ id, ...doc })), rootDocumentId: MAIN, limited: [] }),
    readDocument: async (_, id) => docs.has(id) ? { text: docs.get(id).text, version: docs.get(id).version } : null,
    writeDocument: async (_, id, text, expected) => { const doc = docs.get(id); if (!doc || doc.version !== expected) return 'conflict'; doc.text = text; doc.version += 1; return 'ok' },
    createDocument: async (_, path, text) => { const id = 'f'.repeat(23) + docs.size; docs.set(id, { path, text, version: 0 }); return id },
    deleteDocument: async (_, id) => { docs.delete(id) },
    canWrite: async () => true, schedule: () => {}, clock: () => clock.now,
  }
  const turns = createAgentTurns(deps)
  const ask = async () => {
    const turn = await turns.start({ projectId: P, projectName: 'Paper', userId: U, accountId: ACCOUNT, prompt: 'Fix it.', ...(review ? { review: true } : {}) })
    await turns.advance(turn.id)
    return turn.id
  }
  const listed = async id => (await turns.list({ projectId: P, userId: U })).find(turn => turn.id === id)
  return { turns, docs, collection, ask, listed, clock }
}
const scope = { projectId: P, userId: U }
const typeInto = (docs, id, text) => { const doc = docs.get(id); doc.text = text; doc.version += 1 }

test('an applied turn counts its places; the panel gets counts, never text', async () => {
  const { ask, listed } = setup({ files: { 'main.tex': agentMain, 'new.tex': '\\section{New}' } })
  const id = await ask()
  const turn = await listed(id)
  assert.equal(turn.status, 'applied'); assert.equal(turn.inline, true)
  assert.deepEqual(turn.files.map(file => [file.path, file.review]), [['main.tex', { places: 2, undecided: 2 }], ['new.tex', { places: 1, undecided: 1 }]])
  assert.doesNotMatch(JSON.stringify(turn), /Hello world|Helo world/)
})

test('the undecided places of a document go to the person who asked, with what was removed and added', async () => {
  const { turns, ask } = setup()
  const id = await ask()
  const { places, over } = await turns.review({ ...scope, docId: MAIN })
  assert.deepEqual(over, [])
  assert.deepEqual(places.map(place => [place.turn, place.file, place.place, place.line, place.removed, place.added]), [
    [id, 0, 0, 3, ['Helo world.'], ['Hello world.']],
    [id, 0, 1, 5, ['Results are good.'], ['Results are very good.']],
  ])
  assert.equal(places[0].version, 6, 'the version the Agent\'s write made')
  assert.deepEqual(places[0].above, ['\\begin{document}', '\\input{intro}']); assert.deepEqual(places[0].below, ['', 'Results are very good.'])
  assert.match(places[0].at, /^\d{4}-/)
  assert.deepEqual((await turns.review({ ...scope, docId: INTRO })).places, [])
  assert.deepEqual((await turns.review({ projectId: P, userId: OTHER, docId: MAIN })).places, [], 'a collaborator gets no places')
})

test('Keep and Revert are recorded per place; bad decisions are refused', async () => {
  const { turns, ask, listed } = setup()
  const id = await ask()
  await turns.decide({ ...scope, turnId: id, file: 0, decisions: [[0, 'kept']] })
  assert.deepEqual((await listed(id)).files[0].review, { places: 2, undecided: 1 })
  assert.deepEqual((await turns.review({ ...scope, docId: MAIN })).places.map(place => place.place), [1])
  await turns.decide({ ...scope, turnId: id, file: 0, decisions: [[1, 'reverted'], [0, 'reverted']] })
  assert.deepEqual((await listed(id)).files[0].review, { places: 2, undecided: 0 }, 'the first decision stays')
  for (const [body, status] of [[{ file: 0, decisions: [[2, 'kept']] }, 400], [{ file: 0, decisions: [[0, 'maybe']] }, 400], [{ file: 3, decisions: [[0, 'kept']] }, 400], [{ file: 0, decisions: 'all' }, 400], [{ all: 'reverted' }, 400]]) {
    await assert.rejects(turns.decide({ ...scope, turnId: id, ...body }), error => error.status === status, JSON.stringify(body))
  }
  await assert.rejects(turns.decide({ projectId: P, userId: OTHER, turnId: id, file: 0, decisions: [[0, 'kept']] }), error => error.status === 404)
})

test('Undo (Revert all) puts back only the undecided places; kept and already reverted places stay as they are', async () => {
  const { turns, docs, ask } = setup()
  const id = await ask()
  await turns.decide({ ...scope, turnId: id, file: 0, decisions: [[1, 'kept']] })
  await turns.undo({ ...scope, turnId: id })
  assert.equal(docs.get(MAIN).text, mainText.replace('Results are good.', 'Results are very good.'))
  // A place reverted in the editor and then brought back with Ctrl+Z is not reverted again behind the author.
  const again = setup()
  const second = await again.ask()
  await again.turns.decide({ ...scope, turnId: second, file: 0, decisions: [[0, 'reverted']] })
  await again.turns.undo({ ...scope, turnId: second })
  assert.equal(again.docs.get(MAIN).text, agentMain.replace('Results are very good.', 'Results are good.'))
})

test('Keep all: nothing is left to revert; Undo then changes nothing and says why', async () => {
  const { turns, docs, ask, listed } = setup({ files: { 'main.tex': agentMain, 'new.tex': '\\section{New}' } })
  const id = await ask()
  await turns.decide({ ...scope, turnId: id, all: 'kept' })
  assert.deepEqual((await listed(id)).files.map(file => file.review.undecided), [0, 0])
  assert.deepEqual((await turns.review({ ...scope, docId: MAIN })).places, [])
  const undone = await turns.undo({ ...scope, turnId: id })
  assert.equal(docs.get(MAIN).text, agentMain)
  assert.ok([...docs.values()].some(doc => doc.path === 'new.tex'), 'the kept new file stays')
  assert.deepEqual(undone.files.map(file => [file.state, file.reason]), [['kept', 'You kept or reverted each change in this file yourself.'], ['kept', 'You kept or reverted each change in this file yourself.']])
})

test('a new file is kept or reverted on its own from the panel; the rest of the turn stays', async () => {
  const { turns, docs, ask, listed } = setup({ files: { 'main.tex': agentMain, 'new.tex': '\\section{New}' } })
  const id = await ask()
  await assert.rejects(turns.decide({ ...scope, turnId: id, file: 1, decisions: [[0, 'reverted']] }), error => error.status === 400, 'a new file is reverted with revertFile')
  const turn = await turns.revertFile({ ...scope, turnId: id, file: 1 })
  assert.equal(turn.status, 'applied')
  assert.deepEqual(turn.files.map(file => file.state), ['applied', 'undone'])
  assert.equal([...docs.values()].some(doc => doc.path === 'new.tex'), false)
  assert.equal(docs.get(MAIN).text, agentMain)
  assert.equal((await listed(id)).files[0].review.undecided, 2)
  // Then Undo reverts the rest.
  await turns.undo({ ...scope, turnId: id })
  assert.equal(docs.get(MAIN).text, mainText)
  await assert.rejects(turns.revertFile({ ...scope, turnId: id, file: 0 }), error => error.status === 409)
})

test('a stopped revert of one file finishes that file only', async () => {
  const { turns, docs, ask, collection, clock } = setup({ files: { 'main.tex': agentMain, 'new.tex': '\\section{New}' } })
  const id = await ask()
  // Writer stopped right after claiming the revert of new.tex.
  const row = collection.rows.get(id)
  row.status = 'undoing'; row.undoScope = 1; row.lease = new Date(clock.now)
  clock.now += 10 * 60_000
  await turns.advance(id)
  const after = collection.rows.get(id)
  assert.equal(after.status, 'applied'); assert.equal(after.undoScope, undefined)
  assert.deepEqual(after.files.map(file => file.state), ['applied', 'undone'])
  assert.equal(docs.get(MAIN).text, agentMain, 'main.tex was not reverted')
})

test('a file with more than 200 undecided places sends only its count', async () => {
  const many = Array.from({ length: 450 }, (_, i) => 'line ' + i).join('\n')
  const changed = many.split('\n').map((line, i) => (i % 2 ? line + ' changed' : line)).join('\n')
  const { turns, ask, listed } = setup({ files: { 'main.tex': changed }, base: many })
  const id = await ask()
  assert.deepEqual((await listed(id)).files[0].review, { places: 225, undecided: 225 })
  assert.deepEqual(await turns.review({ ...scope, docId: MAIN }), { places: [], over: [{ turn: id, file: 0, count: 225, at: (await listed(id)).createdAt }] })
  await turns.decide({ ...scope, turnId: id, file: 0, decisions: Array.from({ length: 30 }, (_, i) => [i, 'kept']) })
  assert.equal((await turns.review({ ...scope, docId: MAIN })).places.length, 195, 'at 200 or fewer the places are sent')
})

test('a suggested change gets places once applied; a turn from before this release has none and keeps the full Undo', async () => {
  const { turns, docs, ask, listed, collection } = setup({ review: true })
  const id = await ask()
  assert.equal((await listed(id)).status, 'proposed')
  assert.deepEqual((await turns.review({ ...scope, docId: MAIN })).places, [])
  await turns.apply({ ...scope, turnId: id })
  assert.equal((await turns.review({ ...scope, docId: MAIN })).places.length, 2)
  // An older applied turn: no inline flag, no places counted.
  const row = collection.rows.get(id)
  delete row.inline; delete row.files[0].places
  assert.equal((await listed(id)).files[0].review, null)
  assert.deepEqual((await turns.review({ ...scope, docId: MAIN })).places, [])
  await turns.undo({ ...scope, turnId: id })
  assert.equal(docs.get(MAIN).text, mainText)
})

test('each place comes with the line it is at in the document now, and the version and length Writer read it at', async () => {
  const { turns, docs, ask } = setup()
  await ask()
  // The author adds three lines at the top after the Agent's write.
  typeInto(docs, MAIN, 'one\ntwo\nthree\n' + agentMain)
  const { places } = await turns.review({ ...scope, docId: MAIN })
  assert.deepEqual(places.map(place => [place.line, place.lineVersion, place.lineLength]), [[3 + 3, 7, docs.get(MAIN).text.length], [3 + 5, 7, docs.get(MAIN).text.length]])
  // A place whose added line the author has edited since is not there as written: no line.
  typeInto(docs, MAIN, docs.get(MAIN).text.replace('Hello world.', 'Hello, world.'))
  assert.deepEqual((await turns.review({ ...scope, docId: MAIN })).places.map(place => place.line), [null, 8])
})

test('while one new file is reverted on its own, the other files\' places are still served', async () => {
  const { turns, ask, collection } = setup({ files: { 'main.tex': agentMain, 'new.tex': '\\section{New}' } })
  const id = await ask()
  const row = collection.rows.get(id)
  row.status = 'undoing'; row.undoScope = 1
  assert.deepEqual((await turns.review({ ...scope, docId: MAIN })).places.map(place => place.place), [0, 1])
  // A whole Undo in progress: none.
  delete row.undoScope
  assert.deepEqual((await turns.review({ ...scope, docId: MAIN })).places, [])
})

test('Revert all that meets the author\'s edit on a place leaves that file applied with its places and says why', async () => {
  const { turns, docs, ask, listed } = setup({ files: { 'main.tex': agentMain, 'intro.tex': 'Intro line one, revised.\nIntro line two.' } })
  const id = await ask()
  // The author rewrote the Agent's line in main.tex: putting "Helo world." back would overwrite it.
  const mine = agentMain.replace('Hello world.', 'Hello there, world.')
  typeInto(docs, MAIN, mine)
  const undone = await turns.undo({ ...scope, turnId: id })
  assert.equal(docs.get(MAIN).text, mine, 'nothing of main.tex was reverted')
  assert.equal(docs.get(INTRO).text, introText, 'the other file was reverted')
  assert.equal(undone.status, 'applied')
  assert.deepEqual(undone.files.map(file => [file.path, file.state, file.reason]), [['main.tex', 'applied', 'You edited this file after the agent, so Undo kept it.'], ['intro.tex', 'undone', '']])
  assert.deepEqual((await listed(id)).files[0].review, { places: 2, undecided: 2 })
  // Its places are served again (the edited one is no longer where it was written).
  assert.deepEqual((await turns.review({ ...scope, docId: MAIN })).places.map(place => [place.place, place.line]), [[0, null], [1, 5]])
  // Once the author's edit is gone, Undo puts the rest back and the reason goes.
  typeInto(docs, MAIN, agentMain)
  const again = await turns.undo({ ...scope, turnId: id })
  assert.equal(docs.get(MAIN).text, mainText)
  assert.equal(again.status, 'undone')
  assert.deepEqual(again.files.map(file => [file.state, file.reason]), [['undone', ''], ['undone', '']])
})

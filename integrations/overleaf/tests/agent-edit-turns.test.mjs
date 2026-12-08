// "When the Agent edits" on Writer's server (in-memory project, library and store): Ask before changing brings a
// desktop request back as a suggestion (read when it starts); Change without marks applies with no marks and the full
// Undo; marks follow the setting at the moment a change is applied; a phone keeps suggesting first whatever the setting; with no setting
// (or the default) nothing changes from the inline-review behaviour.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createAgentTurns } from '../module/agent/turns.mjs'
import { createAgentStore, createMemoryCollection } from '../module/agent/store.mjs'

const P = 'a'.repeat(24), U = 'b'.repeat(24), ACCOUNT = '11111111-2222-4333-8444-555555555555', MAIN = 'c'.repeat(24)
const mainText = '\\documentclass{article}\n\\begin{document}\nHelo world.\n\nResults are good.\n\\end{document}'
const agentMain = mainText.replace('Helo world.', 'Hello world.').replace('Results are good.', 'Results are very good.')
const scope = { projectId: P, userId: U }

function setup({ edits = 'mark', withSetting = true } = {}) {
  const docs = new Map([[MAIN, { path: 'main.tex', text: mainText, version: 5 }]])
  const setting = { value: edits, reads: [] }
  const collection = createMemoryCollection()
  const result = { answer: 'Fixed two typos.', files: { 'main.tex': agentMain }, bases: { 'main.tex': mainText }, activity: [], model: 'fixture' }
  const turns = createAgentTurns({
    store: createAgentStore({ collection }),
    library: { start: async () => ({ id: 'job-1', status: 'queued' }), status: async () => ({ id: 'job-1', status: 'completed', result }), cancel: async () => ({}) },
    readSources: async () => ({ documents: [...docs].map(([id, doc]) => ({ id, ...doc })), rootDocumentId: MAIN, limited: [] }),
    readDocument: async (_, id) => docs.has(id) ? { text: docs.get(id).text, version: docs.get(id).version } : null,
    writeDocument: async (_, id, text, expected) => { const doc = docs.get(id); if (doc.version !== expected) return 'conflict'; doc.text = text; doc.version += 1; return 'ok' },
    createDocument: async () => null, deleteDocument: async () => {},
    canWrite: async () => true, schedule: () => {},
    ...(withSetting ? { editsFor: async user => { setting.reads.push(user); if (setting.value instanceof Error) throw setting.value; return setting.value } } : {}),
  })
  const ask = async (extra = {}) => {
    const turn = await turns.start({ ...scope, projectName: 'Paper', accountId: ACCOUNT, prompt: 'Fix it.', ...extra })
    await turns.advance(turn.id)
    return turn.id
  }
  const listed = async id => (await turns.list(scope)).find(turn => turn.id === id)
  return { turns, docs, setting, ask, listed, collection }
}

test('Ask before changing: a desktop request comes back as a suggestion; once applied, its places are marked', async () => {
  const { turns, docs, ask, listed, setting } = setup({ edits: 'ask' })
  const id = await ask()
  const turn = await listed(id)
  assert.equal(turn.status, 'proposed')
  assert.equal(docs.get(MAIN).text, mainText, 'nothing was written')
  assert.deepEqual(turn.proposal.files.map(file => [file.path, file.added, file.removed]), [['main.tex', 2, 2]])
  assert.ok(turn.proposal.files[0].diff.hunks.length > 0, 'the line comparison is shown')
  assert.equal(turn.answer, 'Fixed two typos.')
  assert.deepEqual(setting.reads, [U], 'read when the request started')
  const applied = await turns.apply({ ...scope, turnId: id })
  assert.deepEqual(setting.reads, [U, U], 'and again when it is applied')
  assert.equal(applied.status, 'applied'); assert.equal(applied.inline, true)
  assert.equal(docs.get(MAIN).text, agentMain)
  assert.deepEqual(applied.files[0].review, { places: 2, undecided: 2 })
  assert.equal((await turns.review({ ...scope, docId: MAIN })).places.length, 2)
})

test('Change without marks: the change goes in with no places to review, and Undo puts it all back', async () => {
  const { turns, docs, ask, listed } = setup({ edits: 'plain' })
  const id = await ask()
  const turn = await listed(id)
  assert.equal(turn.status, 'applied'); assert.equal(turn.inline, false)
  assert.equal(docs.get(MAIN).text, agentMain)
  assert.deepEqual(turn.files.map(file => file.review), [null])
  assert.deepEqual(await turns.review({ ...scope, docId: MAIN }), { places: [], over: [] })
  await assert.rejects(turns.decide({ ...scope, turnId: id, all: 'kept' }), error => error.status === 409)
  const undone = await turns.undo({ ...scope, turnId: id })
  assert.equal(undone.status, 'undone')
  assert.equal(docs.get(MAIN).text, mainText)
})

test('a phone keeps suggesting first whatever the setting; marks after Apply follow the setting then', async () => {
  const plain = setup({ edits: 'plain' })
  const id = await plain.ask({ review: true })
  assert.equal((await plain.listed(id)).status, 'proposed')
  const applied = await plain.turns.apply({ ...scope, turnId: id })
  assert.equal(applied.inline, false, 'Change without marks: none after Apply either')
  assert.deepEqual(applied.files.map(file => file.review), [null])
  // Asked with Ask before changing, applied after switching to Change without marks: no marks.
  const switched = setup({ edits: 'ask' })
  const second = await switched.ask()
  switched.setting.value = 'plain'
  assert.equal((await switched.turns.apply({ ...scope, turnId: second })).inline, false)
  // And the other way round.
  const back = setup({ edits: 'ask' })
  const third = await back.ask()
  back.setting.value = 'mark'
  assert.equal((await back.turns.apply({ ...scope, turnId: third })).inline, true)
})

test('the default, an unknown value, or no setting at all: the change goes in at once with marks, as before', async () => {
  for (const options of [{ edits: 'mark' }, { edits: 'later' }, { edits: undefined }, { withSetting: false }]) {
    const { ask, listed, docs } = setup(options)
    const turn = await listed(await ask())
    assert.equal(turn.status, 'applied', JSON.stringify(options)); assert.equal(turn.inline, true)
    assert.deepEqual(turn.files[0].review, { places: 2, undecided: 2 })
    assert.equal(docs.get(MAIN).text, agentMain)
  }
})

test('a setting that cannot be read: a desktop request fails at its start rather than being applied unasked; an Apply keeps the marks', async () => {
  const { turns, ask, setting, docs } = setup({ edits: 'ask' })
  const id = await ask()
  setting.value = new Error('mongo down')
  const failed = await turns.start({ ...scope, projectName: 'Paper', accountId: ACCOUNT, prompt: 'Again.' })
  assert.equal(failed.status, 'failed')
  assert.equal(failed.error, 'Writer could not read your "When the Agent edits" setting, so the request was not sent. Nothing in your paper changed.')
  assert.deepEqual((await turns.list(scope)).map(turn => turn.status).sort(), ['failed', 'proposed'], 'nothing was sent or applied')
  assert.equal(docs.get(MAIN).text, mainText)
  const applied = await turns.apply({ ...scope, turnId: id })
  assert.equal(applied.status, 'applied'); assert.equal(applied.inline, true, 'marks, the default')
  assert.equal(docs.get(MAIN).text, agentMain)
  // A phone request does not need the setting to suggest first.
  const phone = await turns.start({ ...scope, projectName: 'Paper', accountId: ACCOUNT, prompt: 'From the phone.', review: true })
  assert.equal(phone.status === 'queued' || phone.status === 'running', true)
})

test('Ask before changing is read when a request starts: switching to it affects requests still waiting, and back', async () => {
  for (const [queuedWith, startedWith, status] of [['mark', 'ask', 'proposed'], ['ask', 'mark', 'applied']]) {
    const { turns, docs, setting, listed, collection } = setup({ edits: queuedWith })
    // Another request of this person is under way, so this one waits in the queue.
    await collection.insertOne({ _id: 'busy-1', project: P, user: U, prompt: 'Earlier.', status: 'running', files: [], createdAt: new Date() })
    const turn = await turns.start({ ...scope, projectName: 'Paper', accountId: ACCOUNT, prompt: 'Fix it.' })
    assert.equal(turn.status, 'queued')
    setting.value = startedWith
    collection.rows.get('busy-1').status = 'answered'
    await turns.pump(P, U)
    await turns.advance(turn.id)
    assert.equal((await listed(turn.id)).status, status, `queued with ${queuedWith}, started with ${startedWith}`)
    assert.equal(docs.get(MAIN).text, status === 'applied' ? agentMain : mainText)
  }
})

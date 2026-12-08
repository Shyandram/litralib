// What the Agent panel and the editor share in the browser for inline review: "the review changed" (each side ignores
// its own news), a request to open a file at its first place, and Keep / Revert decisions grouped per file into one
// request.
import test from 'node:test'
import assert from 'node:assert/strict'
import * as bus from '../module/frontend/agent-review-bus.mjs'
const { reviewChanged, watchReview, requestReviewFocus, takeReviewFocus, createDecisionQueue, registerReviewFlush, flushReviewDecisions } = bus

test('review news reaches the other watchers, not the one that sent it', () => {
  const heard = []
  const stopA = watchReview('p', () => heard.push('a'), 'editor-1'), stopB = watchReview('p', () => heard.push('b'))
  reviewChanged('p', 'editor-1'); reviewChanged('q')
  assert.deepEqual(heard, ['b'])
  reviewChanged('p')
  assert.deepEqual(heard, ['b', 'a', 'b'])
  stopA(); stopB(); reviewChanged('p')
  assert.equal(heard.length, 3)
})

test('a file opened from the panel goes to its first place once', () => {
  requestReviewFocus('p', 'doc1')
  assert.equal(takeReviewFocus('p', 'doc2'), false)
  assert.equal(takeReviewFocus('p', 'doc1'), true)
  assert.equal(takeReviewFocus('p', 'doc1'), false)
})

test('decisions are grouped per turn and file, sent after a pause or at once on flush', async () => {
  const sent = [], timers = []
  const queue = createDecisionQueue({ send: async (turn, file, decisions) => { sent.push([turn, file, decisions]) }, schedule: fn => timers.push(fn) })
  queue.add('t1', 0, 1, 'kept'); queue.add('t1', 0, 2, 'reverted'); queue.add('t2', 3, 0, 'kept')
  assert.equal(sent.length, 0)
  await timers.shift()()
  assert.deepEqual(sent, [['t1', 0, [[1, 'kept'], [2, 'reverted']]], ['t2', 3, [[0, 'kept']]]])
  queue.add('t1', 0, 4, 'kept')
  await queue.flush()
  assert.deepEqual(sent.at(-1), ['t1', 0, [[4, 'kept']]])
  // A refused send (400) is reported once and its decisions are not sent again.
  const errors = []
  let tries = 0
  const failing = createDecisionQueue({ send: async () => { tries++; throw Object.assign(new Error('bad'), { status: 400 }) }, schedule: () => {}, wait: async () => {}, onError: error => errors.push(error.message) })
  failing.add('t', 0, 0, 'kept'); await failing.flush(); await failing.flush()
  assert.deepEqual(errors, ['bad']); assert.equal(tries, 1)
})

test('the panel can ask the editor to send its waiting decisions first', async () => {
  let flushed = 0
  const stop = registerReviewFlush('p', async () => { flushed++ })
  await flushReviewDecisions('p'); await flushReviewDecisions('other')
  assert.equal(flushed, 1)
  stop(); await flushReviewDecisions('p')
  assert.equal(flushed, 1)
})

test('before an Undo from the panel the editor lets go of that turn\'s marks', () => {
  const { releaseTurn, watchRelease } = bus
  const heard = []
  const stop = watchRelease('p', turn => heard.push(turn))
  releaseTurn('p', 't1'); releaseTurn('q', 't2')
  stop(); releaseTurn('p', 't3')
  assert.deepEqual(heard, ['t1'])
})

test('a flush waits for the batch already being sent, so Keep then Revert all cannot overtake the Keep', async () => {
  const events = [], timers = []
  let release
  const queue = createDecisionQueue({ send: (turn, file, decisions) => new Promise(resolve => { release = () => { events.push('kept ' + decisions[0][0]); resolve() } }), schedule: fn => timers.push(fn) })
  queue.add('t1', 0, 1, 'kept')
  void timers.shift()()
  // Revert all: its flush must not finish before the Keep is saved.
  const undo = queue.flush().then(() => events.push('undo'))
  await new Promise(resolve => setTimeout(resolve, 5))
  assert.deepEqual(events, [])
  release()
  await undo
  assert.deepEqual(events, ['kept 1', 'undo'])
})

test('refused as 409 (the request was briefly being reverted): the decisions that still apply are sent again', async () => {
  const sent = [], asked = []
  let calls = 0
  const queue = createDecisionQueue({
    send: async (turn, file, decisions) => { sent.push(decisions); if (calls++ === 0) throw Object.assign(new Error('busy'), { status: 409 }) },
    schedule: () => {}, wait: async () => {},
    // The editor reloads its places and keeps the decisions whose places are still undecided.
    again: async (error, turn, file, decisions) => { asked.push(error.status); return decisions.filter(([place]) => place !== 2) },
  })
  queue.add('t1', 0, 1, 'kept'); queue.add('t1', 0, 2, 'reverted')
  await queue.flush()
  assert.deepEqual(asked, [409])
  assert.deepEqual(sent, [[[1, 'kept'], [2, 'reverted']], [[1, 'kept']]])
  // Nothing applies any more (the request was undone): nothing is sent, nothing is reported.
  const errors = [], quiet = createDecisionQueue({ send: async () => { throw Object.assign(new Error('gone'), { status: 409 }) }, schedule: () => {}, wait: async () => {}, again: async () => [], onError: error => errors.push(error) })
  quiet.add('t', 0, 0, 'kept'); await quiet.flush()
  assert.deepEqual(errors, [])
})

test('a lasting failure (429, 5xx, offline) is tried again after growing pauses, a bounded number of times, then reported once', async () => {
  for (const failure of [{ status: 429 }, { status: 503 }, {}]) {
    const waits = [], errors = []
    let tries = 0
    const queue = createDecisionQueue({ send: async () => { tries++; throw Object.assign(new Error('down'), failure) }, schedule: () => {}, backoff: [10, 20, 40], wait: async ms => { waits.push(ms) }, onError: error => errors.push(error.message) })
    queue.add('t', 0, 0, 'kept')
    await queue.flush(); await queue.flush()
    assert.equal(tries, 4, JSON.stringify(failure)); assert.deepEqual(waits, [10, 20, 40]); assert.deepEqual(errors, ['down'])
  }
  // Saved on a later try: nothing is reported.
  let calls = 0
  const errors = [], queue = createDecisionQueue({ send: async () => { if (calls++ < 2) throw Object.assign(new Error('busy'), { status: 429 }) }, schedule: () => {}, wait: async () => {}, onError: error => errors.push(error) })
  queue.add('t', 0, 0, 'kept'); await queue.flush()
  assert.equal(calls, 3); assert.deepEqual(errors, [])
})

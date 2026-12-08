// A request another panel prepares for the Agent (Argument's "Draft from these points"): held per paper, read once.
import test from 'node:test'
import assert from 'node:assert/strict'
import { prepareRequest, takePrepared, watchPrepared, mergePrepared, DRAFT_REQUEST, SHOW_PANEL } from '../module/frontend/agent-prepared.mjs'

test('a prepared request is read once', () => {
  prepareRequest('p1', 'Draft it.')
  assert.equal(takePrepared('p1'), 'Draft it.')
  assert.equal(takePrepared('p1'), null)
})

test('two papers do not share a prepared request', () => {
  prepareRequest('p2', 'For two.')
  assert.equal(takePrepared('p3'), null)
  assert.equal(takePrepared('p2'), 'For two.')
})

test('a watcher hears a new request until it stops watching', () => {
  let heard = 0
  const stop = watchPrepared('p4', () => { heard += 1 })
  prepareRequest('p4', 'One.'); prepareRequest('p5', 'Other paper.')
  assert.equal(heard, 1)
  stop(); prepareRequest('p4', 'Two.')
  assert.equal(heard, 1)
  takePrepared('p4'); takePrepared('p5')
})

test('an empty or non-text request prepares nothing', () => {
  prepareRequest('p6', '   '); prepareRequest('p6', null)
  assert.equal(takePrepared('p6'), null)
})

test('the prepared text fills an empty composer', () => {
  assert.equal(mergePrepared('', DRAFT_REQUEST), DRAFT_REQUEST)
  assert.equal(mergePrepared('  \n', DRAFT_REQUEST), DRAFT_REQUEST)
})

test('a composer that already holds the prepared text is unchanged', () => {
  assert.equal(mergePrepared(DRAFT_REQUEST, DRAFT_REQUEST), DRAFT_REQUEST)
  assert.equal(mergePrepared('Mine first.\n\n' + DRAFT_REQUEST, DRAFT_REQUEST), 'Mine first.\n\n' + DRAFT_REQUEST)
})

test('typed words are kept, then a blank line, then the prepared text', () => {
  assert.equal(mergePrepared('Use British spelling. ', DRAFT_REQUEST), 'Use British spelling.\n\n' + DRAFT_REQUEST)
})

test('the request and the event name are fixed', () => {
  assert.equal(DRAFT_REQUEST, 'Draft this section from its points. Keep what is already written and cite only keys that exist.')
  assert.equal(SHOW_PANEL, 'litralib:show-panel')
})

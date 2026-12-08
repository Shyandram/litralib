// Quick requests in the Agent composer: which chips show, and what each sends.
import test from 'node:test'
import assert from 'node:assert/strict'
import { quickRequests, QUICK_PASSAGE, QUICK_COMPILE } from '../module/frontend/agent-quick.mjs'

test('passage chips need a selected passage; Fix compile errors needs errors', () => {
  assert.deepEqual(quickRequests({}), [])
  assert.deepEqual(quickRequests({ focus: { text: '   ' } }), [])
  assert.deepEqual(quickRequests({ focus: { text: 'Helo world.' } }).map(item => item.label), ['Shorten', 'Fix grammar', 'Academic English', 'Explain'])
  assert.deepEqual(quickRequests({ compileErrors: 2 }).map(item => item.label), ['Fix compile errors'])
  assert.equal(quickRequests({ focus: { text: 'x' }, compileErrors: 1 }).at(-1), QUICK_COMPILE)
})

test('each request is plain, short, and Explain asks for no change', () => {
  for (const item of [...QUICK_PASSAGE, QUICK_COMPILE]) {
    assert.ok(item.request.length > 20 && item.request.length < 6000)
    assert.doesNotMatch(item.request, /[<>]/)
  }
  assert.match(QUICK_PASSAGE.find(item => item.id === 'explain').request, /Do not change any file/)
})

test('Fix compile errors sends no passage; the passage chips do', () => {
  assert.equal(QUICK_COMPILE.passage, false)
  for (const item of QUICK_PASSAGE) assert.equal(item.passage, true)
})

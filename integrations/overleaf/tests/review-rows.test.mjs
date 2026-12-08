import test from 'node:test'
import assert from 'node:assert/strict'
import { reviewRows, reviewResults } from '../module/frontend/review-rows.mjs'

const all = { bridge: true, comments: 3, commentsVisible: true, warnings: 2, results: {} }
const row = (rows, key) => rows.find(item => item.key === key)

test('a writer with everything ready sees the five checks, in order, each with one button', () => {
  const rows = reviewRows(all)
  assert.deepEqual(rows.map(item => item.key), ['checklist', 'bibliography', 'comments', 'warnings', 'outline'])
  assert.deepEqual(rows.map(item => item.title), ['Submission checklist', 'Bibliography check', 'Comments', 'Preview warnings', 'Whole-paper outline'])
  assert.ok(rows.every(item => item.action && !item.disabled))
})

test('a check that was not run in this session says so; a result from this session is shown as it was reported', () => {
  assert.equal(row(reviewRows(all), 'checklist').state, 'Not checked yet')
  assert.equal(row(reviewRows(all), 'bibliography').state, 'Not checked yet')
  const rows = reviewRows({ ...all, results: { bibliography: '12 entries, 2 with findings', checklist: '1 of 4 materials confirmed' } })
  assert.equal(row(rows, 'bibliography').state, '12 entries, 2 with findings')
  assert.equal(row(rows, 'checklist').state, '1 of 4 materials confirmed')
  assert.equal(row(rows, 'outline').state, '')
})

test('comments and warnings read what this browser already knows', () => {
  assert.equal(row(reviewRows(all), 'comments').state, '3 open')
  assert.equal(row(reviewRows({ ...all, comments: 1 }), 'comments').state, '1 open')
  assert.equal(row(reviewRows({ ...all, comments: 0 }), 'comments').state, 'None open')
  assert.equal(row(reviewRows({ ...all, comments: null }), 'comments').state, 'Not loaded yet')
  assert.equal(row(reviewRows(all), 'warnings').state, '2 warnings')
  assert.equal(row(reviewRows({ ...all, warnings: 1 }), 'warnings').state, '1 warning')
  assert.equal(row(reviewRows({ ...all, warnings: 0 }), 'warnings').state, 'No warnings')
  const none = row(reviewRows({ ...all, warnings: null }), 'warnings')
  assert.equal(none.state, 'No preview yet')
  assert.equal(none.disabled, true, 'there is no log to show before the first preview')
})

test('a preview that failed is never reported as clean', () => {
  assert.equal(row(reviewRows({ ...all, warnings: 0, errors: 2 }), 'warnings').state, '2 errors, no warnings')
  assert.equal(row(reviewRows({ ...all, warnings: 3, errors: 1 }), 'warnings').state, '1 error, 3 warnings')
  const failed = row(reviewRows({ ...all, warnings: 0, errors: 0, failed: true }), 'warnings')
  assert.equal(failed.state, 'The last preview failed')
  assert.equal(failed.disabled, false, 'the log says why')
  assert.equal(row(reviewRows({ ...all, warnings: null, failed: true }), 'warnings').state, 'The last preview failed')
})

test('a preview whose log is still being read claims nothing', () => {
  const reading = row(reviewRows({ ...all, warnings: null, reading: true }), 'warnings')
  assert.equal(reading.state, 'Reading the log...')
  assert.equal(reading.disabled, false)
})

test('people who have no Comments control today get no Comments row; without the editor bridge the dialogs wait', () => {
  assert.equal(row(reviewRows({ ...all, commentsVisible: false }), 'comments'), undefined)
  const waiting = reviewRows({ ...all, bridge: false })
  assert.deepEqual(waiting.filter(item => item.disabled).map(item => item.key), ['checklist', 'bibliography', 'outline'])
  assert.equal(reviewRows().length, 4, 'nothing known: four rows, none claiming a result')
  assert.ok(reviewRows().every(item => !/passed|ok/i.test(item.state)))
})

test('results are kept per paper for the session and announce changes once', () => {
  const store = reviewResults('r-one')
  assert.deepEqual(store.get(), {})
  let notices = 0
  const stop = store.subscribe(() => notices++)
  store.set('bibliography', '3 entries, 0 with findings')
  store.set('bibliography', '3 entries, 0 with findings')
  assert.equal(notices, 1)
  assert.deepEqual(reviewResults('r-one').get(), { bibliography: '3 entries, 0 with findings' })
  assert.deepEqual(reviewResults('r-two').get(), {})
  store.set('nonsense', 'x')
  assert.deepEqual(Object.keys(store.get()), ['bibliography'])
  stop(); store.set('checklist', '0 of 0 materials confirmed')
  assert.equal(notices, 1)
})

// "When the Agent edits" and the Agent's explanation (docs/superpowers/specs/2026-11-11-agent-inline-review-design.md,
// Addendum): the three choices and their default; which turns carry an explanation and when the Agent gave none; the
// line Writer adds to the request asking for it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { EDIT_MODES, DEFAULT_EDITS, isEditMode, normalizeEdits, turnExplanation, NO_EXPLANATION } from '../module/frontend/agent-edits.mjs'
import { withExplanation, EXPLAIN_REQUEST } from '../module/agent/payload.mjs'

test('three choices, marks by default; anything else is the default', () => {
  assert.deepEqual(EDIT_MODES.map(mode => [mode.id, mode.name]), [
    ['mark', 'Mark changes for me to review'],
    ['ask', 'Ask before changing'],
    ['plain', 'Change without marks'],
  ])
  assert.equal(DEFAULT_EDITS, 'mark')
  for (const id of ['mark', 'ask', 'plain']) { assert.equal(isEditMode(id), true); assert.equal(normalizeEdits(id), id) }
  for (const value of [undefined, null, '', 'Ask', 'review', 1, {}, ['ask'], 'constructor']) {
    assert.equal(isEditMode(value), false, JSON.stringify(value)); assert.equal(normalizeEdits(value), 'mark')
  }
})

const turn = (status, files, answer = 'Fixed the marker because it was misspelt.', extra = {}) => ({ status, answer, files: files.map(state => ({ path: 'main.tex', state })), ...extra })

test('a turn that changed or proposes files carries the Agent\'s reply as its explanation', () => {
  for (const [status, states] of [['applied', ['applied']], ['applied', ['applied', 'skipped']], ['proposed', ['pending']], ['undone', ['undone']], ['undone', ['kept']], ['discarded', ['pending']], ['applying', ['writing']], ['undoing', ['applied']]]) {
    assert.deepEqual(turnExplanation(turn(status, states)), { given: true, text: 'Fixed the marker because it was misspelt.' }, status + ' ' + states)
  }
})

test('no reply, or LitraLib\'s "Done." for an empty one, is no explanation', () => {
  assert.equal(NO_EXPLANATION, 'The Agent gave no explanation.')
  for (const answer of ['', '   ', 'Done.', ' Done. \n', null]) assert.deepEqual(turnExplanation(turn('applied', ['applied'], answer)), { given: false, text: '' }, JSON.stringify(answer))
  assert.deepEqual(turnExplanation({ status: 'applied', files: [{ state: 'applied' }] }), { given: false, text: '' }, 'no answer at all')
  assert.deepEqual(turnExplanation(turn('applied', ['applied'], 'Done. Tightened the introduction.')), { given: true, text: 'Done. Tightened the introduction.' })
})

test('turns that changed nothing, are not finished, or failed have no explanation block', () => {
  for (const value of [
    turn('answered', []), turn('answered', ['skipped']), turn('queued', []), turn('running', []), turn('failed', ['pending']), turn('cancelled', []),
    turn('answered', [], 'An answer to a question.', { origin: { kind: 'comment', mode: 'ask' } }),
    turn('applied', ['skipped', 'skipped']),
  ]) assert.equal(turnExplanation(value), null, JSON.stringify(value))
  assert.equal(turnExplanation(null), null)
  assert.equal(turnExplanation({ status: 'applied' }), null)
})

test('the request asks the Agent to say what it changed and why, unless it is a question or would be too long', () => {
  assert.ok(withExplanation('Fix it.').startsWith('Fix it.\n\n'))
  assert.ok(withExplanation('Fix it.').endsWith(EXPLAIN_REQUEST))
  assert.match(EXPLAIN_REQUEST, /what you changed and why/)
  assert.match(EXPLAIN_REQUEST, /one line per change/)
  assert.equal(withExplanation('Fix it.', 'fix'), 'Fix it.\n\n' + EXPLAIN_REQUEST)
  assert.equal(withExplanation('What does this mean?', 'ask'), 'What does this mean?', 'a comment question changes no file')
  const long = 'x'.repeat(6000 - EXPLAIN_REQUEST.length - 2)
  assert.equal(withExplanation(long).length, 6000)
  assert.equal(withExplanation(long + 'y'), long + 'y', 'the library refuses a request over 6000 characters')
  // The fixture runner looks at these words in the request; the added line must not trigger any of them.
  assert.doesNotMatch(EXPLAIN_REQUEST, /notes|\bslow\b|\bfail\b|\blitralib\b|\bbib\b|FIXTURE|quietly/i)
})

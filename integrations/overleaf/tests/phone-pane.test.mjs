// The phone pane registry (module/frontend/phone-pane.mjs): the only way code outside the shell reads or changes which
// pane a phone shows. Nothing is registered on a computer.
import test from 'node:test'
import assert from 'node:assert/strict'
import { phonePane, registerPhonePane, showPhonePane } from '../module/frontend/phone-pane.mjs'

test('unregistered there is no phone pane; registered, reads and changes are forwarded', () => {
  assert.equal(phonePane(), null)
  assert.equal(showPhonePane('pdf'), false)
  let pane = 'editor'
  const shown = []
  const off = registerPhonePane({ current: () => pane, show: next => { shown.push(next); pane = next } })
  assert.equal(phonePane(), 'editor')
  assert.equal(showPhonePane('pdf'), true)
  assert.deepEqual(shown, ['pdf'])
  assert.equal(phonePane(), 'pdf')
  off()
  assert.equal(phonePane(), null)
  assert.equal(showPhonePane('agent'), false)
  assert.deepEqual(shown, ['pdf'])
})

test('a stale unregister does not remove a newer registration', () => {
  const off = registerPhonePane({ current: () => 'pdf', show: () => {} })
  const offNewer = registerPhonePane({ current: () => 'agent', show: () => {} })
  off()
  assert.equal(phonePane(), 'agent')
  offNewer()
  assert.equal(phonePane(), null)
})

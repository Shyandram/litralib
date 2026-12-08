import test from 'node:test'
import assert from 'node:assert/strict'
import { welcomeState, WELCOME_LINES } from '../module/frontend/welcome.mjs'

const memory = () => { const map = new Map(); return { getItem: key => (map.has(key) ? map.get(key) : null), setItem: (key, value) => { map.set(key, String(value)) }, removeItem: key => { map.delete(key) }, map } }

test('the welcome shows until "Got it", stays away after, and can be brought back', () => {
  const storage = memory(), welcome = welcomeState(storage)
  assert.equal(welcome.seen(), false)
  welcome.dismiss()
  assert.equal(welcome.seen(), true)
  assert.equal(welcomeState(storage).seen(), true, 'remembered in this browser')
  assert.deepEqual([...storage.map.keys()], ['litralib-writer-welcome-v1'])
  welcome.reopen()
  assert.equal(welcomeState(storage).seen(), false)
})

test('a browser that refuses storage still shows the card and lets it be dismissed for the page', () => {
  const refuse = () => { throw new Error('denied') }
  for (const storage of [null, undefined, { getItem: refuse, setItem: refuse, removeItem: refuse }]) {
    const welcome = welcomeState(storage)
    assert.equal(welcome.seen(), false)
    welcome.dismiss()
    assert.equal(welcome.seen(), true)
    welcome.reopen()
    assert.equal(welcome.seen(), false)
  }
})

test('the card names the three places and the Agent, one line each', () => {
  assert.deepEqual(WELCOME_LINES.map(line => line.name), ['Sources', 'Argument', 'Review', 'Agent'])
  assert.ok(WELCOME_LINES.every(line => line.text.length > 20 && line.text.length < 90 && line.text.endsWith('.')))
})

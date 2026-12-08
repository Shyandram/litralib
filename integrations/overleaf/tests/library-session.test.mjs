import test from 'node:test'
import assert from 'node:assert/strict'
import { librarySession } from '../module/frontend/library-session.mjs'

test('the library sign-in is unknown until it is reported, then shared by everyone asking about that paper', () => {
  const session = librarySession('p-one')
  assert.deepEqual(session.get(), { known: false, signedIn: false })
  let notices = 0
  const stop = session.subscribe(() => notices++)
  session.set(true)
  assert.deepEqual(librarySession('p-one').get(), { known: true, signedIn: true })
  assert.equal(notices, 1)
  session.set(true)
  assert.equal(notices, 1, 'the same answer again is not news')
  session.set(false)
  assert.deepEqual(session.get(), { known: true, signedIn: false })
  assert.equal(notices, 2)
  stop()
  session.set(true)
  assert.equal(notices, 2, 'no notices after unsubscribing')
})

test('a read that failed is known, not signed in, and marked as failed until an answer arrives', () => {
  const session = librarySession('p-fail')
  let notices = 0
  session.subscribe(() => notices++)
  session.fail()
  assert.deepEqual(session.get(), { known: true, signedIn: false, failed: true })
  session.fail()
  assert.equal(notices, 1)
  session.set(true)
  assert.deepEqual(session.get(), { known: true, signedIn: true })
  session.fail()
  assert.deepEqual(session.get(), { known: true, signedIn: true }, 'a later failure does not unsay an answer')
})

test('papers do not share a sign-in state, and get() is stable between changes', () => {
  librarySession('p-two').set(true)
  assert.deepEqual(librarySession('p-three').get(), { known: false, signedIn: false })
  const session = librarySession('p-two')
  assert.equal(session.get(), session.get())
})

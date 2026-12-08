import test from 'node:test'
import assert from 'node:assert/strict'
import { paperWords } from '../module/agent/turns.mjs'

test("a message that comes from the library is shown in Writer's words", () => {
  assert.equal(paperWords('The agent could not finish this request. Nothing in your project changed.'), 'The agent could not finish this request. Nothing in your paper changed.')
  assert.equal(paperWords('This project is too large for the agent.'), 'This paper is too large for the agent.')
  assert.equal(paperWords('The project files could not be read.'), 'The paper’s files could not be read.')
  assert.equal(paperWords('Projects and projectors are left alone.'), 'Projects and projectors are left alone.')
  assert.equal(paperWords('Your project is busy.'), 'Your paper is busy.')
  assert.equal(paperWords(null), '')
})

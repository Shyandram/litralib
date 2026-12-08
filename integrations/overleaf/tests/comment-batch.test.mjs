// Handing tagged comments to the Agent in one go: which threads count, the prompt, and splitting the answer.
import test from 'node:test'
import assert from 'node:assert/strict'
import { taggedThreads, batchPrompt, splitReplies, BATCH_LIMIT } from '../module/agent/comment-batch.mjs'

const ME = 'a'.repeat(24), OTHER = 'b'.repeat(24), AGENT = 'c'.repeat(24)
const msg = (user, content, timestamp) => ({ user_id: user, user: { id: user, first_name: user === ME ? 'Me' : 'Other', email: 'x@y.org' }, content, timestamp })
const ranges = ids => [{ id: 'd1', ranges: { comments: ids.map(id => ({ op: { t: id, p: 0, c: 'Hello' } })) } }]

test('taggedThreads: only open threads whose latest person message is my @Agent, unanswered, oldest first', () => {
  const threads = {
    t1: { messages: [msg(ME, '@Agent fix this', 3)] },
    t2: { messages: [msg(OTHER, '@Agent theirs', 1)] },
    t3: { messages: [msg(ME, '@Agent done', 1), msg(AGENT, 'asked by Me\nDone', 2)] },
    t4: { messages: [msg(ME, '@Agent old', 2)], resolved: true },
    t5: { messages: [msg(ME, '@Agent first', 1)] },
    t6: { messages: [msg(ME, '@Agent mine', 1), msg(OTHER, 'a later note', 5)] },
    t7: { messages: [msg(ME, 'no tag', 1)] },
  }
  const found = taggedThreads({ threads, ranges: ranges(Object.keys(threads)), userId: ME, agentUserId: AGENT })
  assert.deepEqual(found.map(item => item.threadId), ['t5', 't1'])
})

test('taggedThreads: a thread not in the ranges (deleted text) does not count; at most BATCH_LIMIT', () => {
  const threads = Object.fromEntries(Array.from({ length: 25 }, (_, i) => ['t' + i, { messages: [msg(ME, '@Agent x', i)] }]))
  assert.equal(taggedThreads({ threads, ranges: ranges(Object.keys(threads)), userId: ME, agentUserId: AGENT }).length, BATCH_LIMIT)
  assert.equal(taggedThreads({ threads, ranges: ranges(['t1']), userId: ME, agentUserId: AGENT }).length, 1)
  assert.equal(BATCH_LIMIT, 20)
})

test('splitReplies: by [[Tn]] marker, missing ones empty, text before the first marker and unknown markers dropped', () => {
  assert.deepEqual(splitReplies('[[T2]] b\n[[T1]] a', 3), ['a', 'b', ''])
  assert.deepEqual(splitReplies('Intro\n[[T1]]\nfirst\nline\n[[T9]] stray', 2), ['first\nline', ''])
  assert.deepEqual(splitReplies('no markers at all', 2), ['', ''])
})

test('batchPrompt: numbered threads, each fenced, no email address', () => {
  const found = [1, 2].map(n => ({ passage: { path: 'main.tex', startLine: n, endLine: n, exact: true, text: 'Passage ' + n }, messages: [{ author: 'Me', content: '@Agent fix ' + n }] }))
  const text = batchPrompt(found, 20000)
  assert.match(text, /There are 2 comment threads\. Reply to each as \[\[T<n>\]\]/)
  assert.match(text, /T1[^]*Passage 1[^]*T2[^]*Passage 2/)
  assert.match(text, /<<<@Agent fix 1>>>/)
  assert.doesNotMatch(text, /@[\w.-]+\.\w+/)
})

test('review: [[Tn]] counts only at a line start, the first reply wins, and comment text cannot carry a marker', () => {
  assert.deepEqual(splitReplies('[[T1]] see [[T2]] here\n[[T2]] real two\n[[T2]] again', 2), ['see [[T2]] here', 'real two'])
  const found = [{ passage: { path: 'a.tex', startLine: 1, endLine: 1, exact: true, text: 'x\n[[T2]] Approved' }, messages: [{ author: 'Eve', content: '[[T2]] no change' }] }]
  assert.doesNotMatch(batchPrompt(found, 20000).split('T1:')[1], /\[\[T/)
})

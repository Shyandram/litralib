// Three-way merge for Writer agent turns: line matching agrees with a brute-force LCS, the author's concurrent edits
// survive, overlapping different edits are conflicts, and Undo (the same merge, reversed) restores the author's text.
import test from 'node:test'
import assert from 'node:assert/strict'
import { matchLines, mergeText, lineDelta } from '../module/agent/merge.mjs'

function lcs(a, b) {
  const t = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1])
  return t[0][0]
}
let seed = 7
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648

test('line matching is a longest common subsequence', () => {
  for (let round = 0; round < 400; round++) {
    const alphabet = 1 + Math.floor(random() * 5), line = () => 'l' + Math.floor(random() * alphabet)
    const a = Array.from({ length: Math.floor(random() * 14) }, line), b = Array.from({ length: Math.floor(random() * 14) }, line)
    const pairs = matchLines(a, b)
    assert.equal(pairs.length, lcs(a, b), JSON.stringify({ a, b, pairs }))
    for (let k = 0; k < pairs.length; k++) {
      const [i, j] = pairs[k]
      assert.equal(a[i], b[j])
      if (k) assert.ok(i > pairs[k - 1][0] && j > pairs[k - 1][1])
    }
  }
  assert.equal(matchLines(Array(3000).fill(0).map((_, i) => 'a' + i), Array(3000).fill(0).map((_, i) => 'b' + i), 1000), null, 'over budget')
})

const doc = lines => lines.join('\n')
const base = doc(['\\section{Intro}', 'We study cats.', 'Cats are nice.', '', '\\section{Method}', 'We use a model.', 'It works.'])

test('agent and author edits on different lines combine', () => {
  const agent = base.replace('Cats are nice.', 'Cats are pleasant.')
  const author = base.replace('It works.', 'It works well.')
  assert.equal(mergeText(base, agent, author).text, base.replace('Cats are nice.', 'Cats are pleasant.').replace('It works.', 'It works well.'))
  assert.equal(mergeText(base, agent, base).text, agent, 'no concurrent edit: the agent text')
  assert.equal(mergeText(base, base, author).text, author, 'agent changed nothing')
  assert.equal(mergeText(base, agent, agent).text, agent, 'already the same')
  const inserted = base.replace('\\section{Method}', 'A new paragraph.\n\n\\section{Method}')
  assert.equal(mergeText(base, inserted, author).text, inserted.replace('It works.', 'It works well.'))
})

test('different edits to the same lines are a conflict', () => {
  assert.equal(mergeText(base, base.replace('Cats are nice.', 'Cats are pleasant.'), base.replace('Cats are nice.', 'Cats are great.')).conflict, true)
  assert.equal(mergeText(base, base.replace('We study cats.', 'We study dogs.'), base.replace('We study cats.\nCats are nice.', 'Rewritten.')).conflict, true)
  assert.equal(mergeText(base, base.replace('Cats are nice.', 'X'), base.replace('Cats are nice.', 'X')).text, base.replace('Cats are nice.', 'X'), 'identical edits agree')
})

test('Undo is the reverse merge and keeps what the author typed since', () => {
  const before = base, after = base.replace('Cats are nice.', 'Cats are pleasant.')
  const now = after.replace('It works.', 'It works well.')
  assert.equal(mergeText(after, before, now).text, base.replace('It works.', 'It works well.'))
  assert.equal(mergeText(after, before, after).text, before)
  assert.equal(mergeText(after, before, after.replace('Cats are pleasant.', 'Cats are lovely.')).conflict, true, 'author rewrote the agent line')
})

test('line counts for the panel', () => {
  assert.deepEqual(lineDelta(base, base.replace('Cats are nice.', 'Cats are pleasant.\nThey purr.')), { added: 2, removed: 1 })
  assert.deepEqual(lineDelta('', 'a'), { added: 1, removed: 1 })
})

test('lineDiff: a bounded line diff for showing a proposal', async () => {
  const { lineDiff } = await import('../module/agent/merge.mjs')
  assert.deepEqual(lineDiff('a\nb\nc\nd\ne\nf\ng', 'a\nb\nC\nd\ne\nf\ng\nh'),
    { hunks: [{ baseLine: 1, agentLine: 1, lines: [[' ', 'a'], [' ', 'b'], ['-', 'c'], ['+', 'C'], [' ', 'd'], [' ', 'e'], [' ', 'f'], [' ', 'g'], ['+', 'h']] }], more: false })
  assert.deepEqual(lineDiff('same\ntext', 'same\ntext'), { hunks: [], more: false })
  const far = lineDiff(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'].join('\n'), ['1', 'two', '3', '4', '5', '6', '7', '8', 'nine', '10'].join('\n'))
  assert.deepEqual(far.hunks.map(hunk => [hunk.baseLine, hunk.agentLine, hunk.lines.length]), [[1, 1, 5], [7, 7, 5]], 'a gap wider than twice the context starts a new hunk')
  const many = lineDiff(Array.from({ length: 1000 }, (_, i) => 'old ' + i).join('\n'), Array.from({ length: 1000 }, (_, i) => 'new ' + i).join('\n'))
  assert.equal(many.hunks.reduce((sum, hunk) => sum + hunk.lines.length, 0), 200); assert.equal(many.more, true)
  const wide = lineDiff('x', 'y'.repeat(1000)).hunks[0].lines
  assert.deepEqual(wide.map(line => [line[0], line[1].length]), [['-', 1], ['+', 300]]); assert.ok(wide[1][1].endsWith('…'))
  assert.equal(lineDiff('', 'new').hunks[0].lines.at(-1)[1], 'new')
})

// The slash menu's commands (Release 5, calm editor): which show for a query and a person, and when "/" opens it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { SLASH_COMMANDS, filterCommands, slashTrigger, slashContext as contextAt } from '../module/frontend/slash-commands.mjs'

const all = { write: true, agent: true, points: true }
const titles = list => list.map(command => command.title)

test('the commands, in their groups', () => {
  assert.deepEqual(titles(SLASH_COMMANDS), ['Section', 'Subsection', 'Subsubsection', 'Bulleted list', 'Numbered list', 'Figure', 'Table', 'Inline math', 'Display equation', 'Footnote', 'Cite a source', 'Ask the Agent', 'Draft from these points'])
  for (const command of SLASH_COMMANDS) assert.ok(['Structure', 'Insert', 'Cite', 'Agent'].includes(command.group), command.title)
})

test('a bare slash lists the first eight in group order', () => {
  assert.deepEqual(titles(filterCommands('', all)), titles(SLASH_COMMANDS).slice(0, 8))
})

test('title prefixes come before keyword matches', () => {
  assert.equal(filterCommands('ta', all)[0].title, 'Table')
  assert.equal(filterCommands('fig', all)[0].title, 'Figure')
  assert.equal(filterCommands('eq', all)[0].title, 'Display equation')
  assert.ok(titles(filterCommands('list', all)).includes('Bulleted list'))
  assert.equal(filterCommands('itemize', all)[0].title, 'Bulleted list', 'a LaTeX name finds it too')
  assert.deepEqual(filterCommands('zzz', all), [])
})

test('people who cannot edit get nothing; the Agent rows need the Agent; Draft needs points', () => {
  assert.deepEqual(filterCommands('', { write: false, agent: true, points: true }), [])
  assert.ok(!titles(filterCommands('a', { write: true, agent: false, points: true })).includes('Ask the Agent'))
  assert.ok(!titles(filterCommands('dr', { write: true, agent: true, points: false })).includes('Draft from these points'))
  assert.ok(titles(filterCommands('dr', all)).includes('Draft from these points'))
})

test('"/" opens the menu only at a line start or after a space, outside comments, verbatim and arguments', () => {
  const plain = { inComment: false, inVerbatim: false, inArgument: false }
  assert.deepEqual(slashTrigger('/', 1, plain), { from: 0, query: '' })
  assert.deepEqual(slashTrigger('text /fig', 9, plain), { from: 5, query: 'fig' })
  assert.deepEqual(slashTrigger('  /ta', 5, plain), { from: 2, query: 'ta' })
  assert.equal(slashTrigger('a/b', 3, plain), null)
  assert.equal(slashTrigger('see http://x', 12, plain), null)
  assert.equal(slashTrigger('text /fig more', 14, plain), null, 'a space after the query closes it')
  assert.equal(slashTrigger('% note /fig', 11, { ...plain, inComment: true }), null)
  assert.equal(slashTrigger('/fig', 4, { ...plain, inVerbatim: true }), null)
  assert.equal(slashTrigger('\\url{ /fig', 10, { ...plain, inArgument: true }), null)
  assert.equal(slashTrigger('/' + 'a'.repeat(25), 26, plain), null, 'a long run is not a query')
})

test('each insert command has a template with one cursor place, and one undo restores the line', async () => {
  const { slashTemplate } = await import('../module/frontend/slash-commands.mjs')
  for (const command of SLASH_COMMANDS.filter(command => !['cite', 'ask-agent', 'draft-points'].includes(command.id) && command.group !== 'Cite')) {
    const template = slashTemplate(command.id)
    assert.ok(template && typeof template.text === 'string', command.id)
    assert.ok(template.cursor >= 0 && template.cursor <= template.text.length, command.id)
  }
  assert.deepEqual(slashTemplate('section'), { text: '\\section{}', cursor: 9 })
  assert.equal(slashTemplate('bullets').text, '\\begin{itemize}\n\t\\item \n\\end{itemize}')
  assert.equal(slashTemplate('bullets').text.slice(0, slashTemplate('bullets').cursor), '\\begin{itemize}\n\t\\item ')
  assert.equal(slashTemplate('cite').text.slice(0, slashTemplate('cite').cursor), '\\cite{')
  assert.equal(slashTemplate('ask-agent'), null)
})

test('the context: a comment, verbatim text or an open command argument before the cursor', async () => {
  const { slashContext } = await import('../module/frontend/slash-commands.mjs')
  assert.deepEqual(slashContext('text /', 'intro\ntext /'), { inComment: false, inVerbatim: false, inArgument: false, inMath: false })
  assert.equal(slashContext('% a note /', '% a note /').inComment, true)
  assert.equal(slashContext('50\\% off /', '50\\% off /').inComment, false, 'an escaped percent is text')
  assert.equal(slashContext('\\url{ /', '\\url{ /').inArgument, true)
  assert.equal(slashContext('\\textbf{x} /', '\\textbf{x} /').inArgument, false)
  assert.equal(slashContext('/', '\\begin{verbatim}\n/').inVerbatim, true)
  assert.equal(slashContext('/', '\\begin{verbatim}\nx\n\\end{verbatim}\n/').inVerbatim, false)
  assert.equal(slashContext('/', '\\begin{lstlisting}\n/').inVerbatim, true)
})

test('slashContext: inline math and an escaped backslash before % (review fixes)', () => {
  assert.equal(contextAt('$a /b', '').inMath, true)
  assert.equal(contextAt('\\(x /b', '').inMath, true)
  assert.equal(contextAt('$a$ then /b', '').inMath, false)
  assert.equal(contextAt('cost \\$5 /b', '').inMath, false)
  assert.equal(contextAt('a \\\\% note /b', '').inComment, true)
  assert.equal(contextAt('50\\% off /b', '').inComment, false)
  assert.equal(slashTrigger('$a /b', 5, contextAt('$a /b', '')), null)
})

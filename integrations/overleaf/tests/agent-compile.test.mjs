// The last compile's messages, as the Writer Agent reads them in .litralib/compile.md: taken from the log entries the
// author's PDF preview already holds, checked here for shape and size, forgiving inside (real CE entries can have no
// line or file), errors first, at most 40, and "no compile" told apart from "no messages".
import test from 'node:test'
import assert from 'node:assert/strict'
import { parseCompile, compileFile, COMPILE_LIMITS } from '../module/agent/compile.mjs'

const entry = (level, n, extra = {}) => ({ level, file: 'sec/a.tex', line: n, message: `${level} ${n}`, ...extra })

test('no compile is null; an empty compile counts nothing', () => {
  assert.equal(parseCompile(undefined), null)
  assert.equal(parseCompile(null), null)
  assert.deepEqual(parseCompile({ entries: [] }), { entries: [], counts: { error: 0, warning: 0, typesetting: 0 } })
})

test('errors first, then warnings, then bad boxes; at most 40; messages squashed and clipped', () => {
  const entries = [...Array.from({ length: 20 }, (_, i) => entry('typesetting', i)), ...Array.from({ length: 20 }, (_, i) => entry('warning', i)), ...Array.from({ length: 10 }, (_, i) => entry('error', i))]
  const parsed = parseCompile({ entries })
  assert.equal(parsed.entries.length, COMPILE_LIMITS.entries)
  assert.deepEqual(parsed.counts, { error: 10, warning: 20, typesetting: 20 })
  assert.deepEqual([...new Set(parsed.entries.map(item => item.level))], ['error', 'warning', 'typesetting'])
  assert.equal(parsed.entries.filter(item => item.level === 'error').length, 10)
  const long = parseCompile({ entries: [entry('error', 1, { message: 'x  \n y'.repeat(400), file: 'f'.repeat(900) })] }).entries[0]
  assert.equal(long.message.length, 300); assert.doesNotMatch(long.message, /\s{2}|\n/)
  assert.equal(long.file.length, 500)
})

test('only a wrong outer shape is refused', () => {
  for (const bad of ['log', { entries: 'x' }, { entries: Array.from({ length: 201 }, (_, i) => entry('error', i)) }, []]) {
    assert.throws(() => parseCompile(bad), error => error.status === 400 && error.message === 'The compile messages could not be read. Compile again.', JSON.stringify(bad).slice(0, 40))
  }
})

test('inside, entries are forgiving: odd lines, missing file or message, unknown levels dropped', () => {
  const parsed = parseCompile({ entries: [
    { level: 'warning', line: null, message: 'There were undefined references.' },
    { level: 'error', line: '12', file: 'main.tex', message: 'Undefined control sequence.' },
    { level: 'error', line: 'x', file: 'main.tex' },
    { level: 'info', message: 'skip me' }, { level: 'fatal', message: 'skip me too' }, 'not an entry', null,
  ] })
  assert.deepEqual(parsed.entries, [
    { level: 'error', file: 'main.tex', line: 12, message: 'Undefined control sequence.' },
    { level: 'error', file: 'main.tex', line: null, message: '' },
    { level: 'warning', file: '', line: null, message: 'There were undefined references.' },
  ])
  assert.deepEqual(parsed.counts, { error: 2, warning: 1, typesetting: 0 })
})

test('compile.md tells no compile from no messages, and names project paths', () => {
  assert.match(compileFile(null, { paths: new Set(), mainPath: 'main.tex' }), /No compile result was available in the author's browser/)
  assert.match(compileFile(parseCompile({ entries: [] }), { paths: new Set(), mainPath: 'main.tex' }), /no errors, warnings or bad boxes/)
  const paths = new Set(['sec/a.tex', 'paper/sec/b.tex', 'paper/main.tex'])
  const text = compileFile(parseCompile({ entries: [
    { level: 'error', file: './sec/a.tex', line: 12, message: 'Undefined control sequence.' },
    { level: 'warning', file: '/compile/sec/a.tex', line: 3, message: 'Overfull.' },
    { level: 'warning', file: 'sec/b.tex', line: 4, message: 'Label multiply defined.' },
    { level: 'warning', line: null, message: 'There were undefined references.' },
  ] }), { paths, mainPath: 'paper/main.tex' })
  assert.match(text, /^- error · sec\/a\.tex:12 · Undefined control sequence\.$/m)
  assert.match(text, /^- warning · sec\/a\.tex:3 · Overfull\.$/m)
  assert.match(text, /^- warning · paper\/sec\/b\.tex:4 · Label multiply defined\.$/m)
  assert.match(text, /^- warning · There were undefined references\.$/m)
  assert.match(text, /1 error, 3 warnings/)
  assert.ok(text.length <= 20_000)
})

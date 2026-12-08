import test from 'node:test'
import assert from 'node:assert/strict'
import { createPaperAdder, namedBibliographies } from '../module/references/add.mjs'
import { createReferenceStore } from '../module/references/store.mjs'

const PROJECT = 'c'.repeat(24), BIB = 'a'.repeat(24), BIB2 = 'b'.repeat(24), ROOT = 'e'.repeat(24), USER = 'd'.repeat(24)
const paper = { id: '11111111-2222-4333-8444-555555555555', type: 'article', title: 'Adaptive Tone Mapping', authors: 'Ines Halvorsen', year: '2026', journal: 'Fixture Journal', booktitle: '', volume: '', number: '', pages: '', publisher: '', doi: '10.1000/atmnight', arxiv: '', url: '', fingerprint: '1'.repeat(64) }
function memoryCollection() {
  const rows = new Map()
  return {
    rows,
    find: query => ({ sort: () => ({ limit: () => ({ toArray: async () => [...rows.values()].filter(row => row.project === query.project) }) }) }),
    countDocuments: async query => [...rows.values()].filter(row => row.project === query.project).length,
    findOne: async query => rows.get(query._id) || null,
    updateOne: async (query, change, options = {}) => { const row = rows.get(query._id); if (!row && !options.upsert) return { matchedCount: 0 }; rows.set(query._id, { ...(row || change.$setOnInsert), ...change.$set, _id: query._id }); return { matchedCount: row ? 1 : 0 } },
    deleteOne: async query => ({ deletedCount: rows.delete(query._id) ? 1 : 0 }),
  }
}
// Files by id: { path, text }. append/create behave like Overleaf (whole lines after the current ones).
function setup(files, root = '\\documentclass{article}\\begin{document}\\cite{x}\\bibliography{refs}\\end{document}\n') {
  const docs = new Map(Object.entries(files)), calls = [], collection = memoryCollection(), store = createReferenceStore({ collection })
  const bibSnapshot = async () => ({ documents: [...docs].filter(([, d]) => /\.bib$/i.test(d.path)).map(([id, d]) => ({ id, path: d.path, version: 1, text: d.text })), limited: [] })
  const add = createPaperAdder({
    library: { papers: async (account, ids) => new Map(ids.map(id => [id, account === 'acc' && id === paper.id ? paper : null])) },
    readBibliography: bibSnapshot,
    readSources: async () => ({ rootDocumentId: ROOT, documents: [{ id: ROOT, path: 'main.tex', text: root }, ...[...docs].map(([id, d]) => ({ id, path: d.path, text: d.text }))] }),
    store: async () => store,
    append: async (project, id, lines, user) => { calls.push(['append', id, lines, user]); const d = docs.get(id); d.text = d.text.split('\n').concat(lines).join('\n') },
    createBib: async (project, name, lines, user) => { calls.push(['create', name, user]); const id = 'f'.repeat(24); docs.set(id, { path: name, text: lines.join('\n') }); return id },
  })
  return { add: input => add({ accountId: 'acc', projectId: PROJECT, userId: USER, paperId: paper.id, ...input }), docs, calls, collection }
}

test('names the bibliography files the root document uses, ignoring comments', () => {
  assert.deepEqual([...namedBibliographies('\\bibliography{refs, extra}\n% \\bibliography{old}\n\\addbibresource[label=x]{bib/more.bib}', 'paper/main.tex')], ['paper/refs.bib', 'paper/extra.bib', 'paper/bib/more.bib'])
  assert.deepEqual([...namedBibliographies('no bibliography here')], [])
})

test('appends the entry after a blank line through the native append and links it; a second add reuses the key', async () => {
  const f = setup({ [BIB]: { path: 'refs.bib', text: '@article{old,\n  title = {Old}\n}\n' } })
  const result = await f.add({})
  assert.deepEqual(result, { key: 'halvorsen2026adaptive', path: 'refs.bib', documentId: BIB, added: true, created: false, needsBibliography: false })
  assert.match(f.docs.get(BIB).text, /^@article\{old,\n  title = \{Old\}\n\}\n\n@article\{halvorsen2026adaptive,[\s\S]*\}\n$/)
  assert.equal(f.calls.length, 1); assert.equal(f.calls[0][3], USER, 'History credits the author')
  assert.equal(f.collection.rows.get(PROJECT + ':halvorsen2026adaptive').paperId, paper.id)
  const again = await f.add({})
  assert.equal(again.key, 'halvorsen2026adaptive'); assert.equal(again.added, false); assert.equal(f.calls.length, 1, 'nothing appended twice')
})

test('a double click adds one entry, an existing DOI entry is linked instead of duplicated, and unavailable papers are refused', async () => {
  const f = setup({ [BIB]: { path: 'refs.bib', text: '' } })
  const [one, two] = await Promise.all([f.add({}), f.add({})])
  assert.equal(one.key, two.key); assert.equal(f.calls.filter(call => call[0] === 'append').length, 1)
  const g = setup({ [BIB]: { path: 'refs.bib', text: '@article{mine,\n  title = {Adaptive Tone Mapping},\n  doi = {10.1000/atmnight}\n}' } })
  const linked = await g.add({})
  assert.deepEqual([linked.key, linked.added], ['mine', false]); assert.equal(g.calls.length, 0)
  assert.equal(g.collection.rows.get(PROJECT + ':mine').paperId, paper.id)
  await assert.rejects(g.add({ accountId: 'other' }), { status: 404 })
})

test('with several .bib files it uses the one the document names, or asks; with none it creates references.bib without touching other files', async () => {
  const f = setup({ [BIB]: { path: 'refs.bib', text: 'x\n' }, [BIB2]: { path: 'other.bib', text: 'y\n' } })
  assert.equal((await f.add({})).path, 'refs.bib')
  assert.equal(f.docs.get(BIB2).text, 'y\n')
  const g = setup({ [BIB]: { path: 'a.bib', text: '' }, [BIB2]: { path: 'b.bib', text: '' } }, '\\documentclass{article}')
  await assert.rejects(g.add({}), error => error.status === 409 && error.files.length === 2)
  assert.equal((await g.add({ documentId: BIB2 })).path, 'b.bib')
  const h = setup({ [ROOT.replace('e', '9')]: { path: 'references.bib.txt', text: '' } }, '\\documentclass{article}\\begin{document}x\\end{document}')
  const made = await h.add({})
  assert.deepEqual([made.path, made.created, made.needsBibliography], ['references.bib', true, true])
  assert.match([...h.docs.values()].find(d => d.path === 'references.bib').text, /^@article\{halvorsen2026adaptive,[\s\S]*\}\n$/)
  assert.equal(h.collection.rows.get(PROJECT + ':halvorsen2026adaptive').documentId, 'f'.repeat(24))
})

test('asked to use the project\'s own file, an unclear choice goes to references.bib at the root (made when missing) instead of asking', async () => {
  const kit = () => ({ [BIB]: { path: 'bibtex/IEEEabrv.bib', text: '@string{x = "y"}\n' }, [BIB2]: { path: 'bibtex/IEEEexample.bib', text: '' } })
  const f = setup(kit(), '\\documentclass{article}\\begin{document}x\\end{document}')
  await assert.rejects(f.add({}), error => error.status === 409, 'without the request it still asks')
  const made = await f.add({ ownFile: true })
  assert.deepEqual([made.path, made.created, made.needsBibliography], ['references.bib', true, true])
  assert.equal(f.docs.get(BIB).text, '@string{x = "y"}\n', 'the kit\'s own files are untouched')
  const OWN = '8'.repeat(24), g = setup({ ...kit(), [OWN]: { path: 'references.bib', text: '' } }, '\\documentclass{article}\\begin{document}x\\end{document}')
  const used = await g.add({ ownFile: true })
  assert.deepEqual([used.path, used.documentId, used.created], ['references.bib', OWN, false])
  const named = setup({ [BIB]: { path: 'refs.bib', text: '' }, [BIB2]: { path: 'other.bib', text: '' } })
  assert.equal((await named.add({ ownFile: true })).path, 'refs.bib', 'a file the document names still wins')
})

test('the own-file choice reuses the file it made before, whatever its case or number, instead of making one per paper', async () => {
  const main = '\\documentclass{article}\\begin{document}x\\end{document}'
  const CAP = '8'.repeat(24), f = setup({ [BIB]: { path: 'bibtex/a.bib', text: '' }, [CAP]: { path: 'References.bib', text: '' } }, main)
  const used = await f.add({ ownFile: true })
  assert.deepEqual([used.path, used.created], ['References.bib', false])
  const NUM = '9'.repeat(24), g = setup({ [BIB]: { path: 'bibtex/a.bib', text: '' }, [BIB2]: { path: 'bibtex/b.bib', text: '' }, [NUM]: { path: 'references-2.bib', text: '' } }, main)
  const again = await g.add({ ownFile: true })
  assert.deepEqual([again.path, again.created], ['references-2.bib', false])
})

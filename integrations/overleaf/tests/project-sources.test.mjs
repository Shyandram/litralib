import test from 'node:test'
import assert from 'node:assert/strict'
import { createSourceReader, SourceContextError } from '../module/project-sources.mjs'
const projectId = 'a'.repeat(24)
const id = n => n.toString(16).padStart(24, '0')
const doc = (n, name) => ({ _id: id(n), name })
const folder = (docs = [], folders = [], fileRefs = []) => ({ _id: id(999), name: 'rootFolder', docs, folders, fileRefs })
const project = root => ({ _id: projectId, rootFolder: [root] })
const text = (lines = ['Source'], version = 3) => ({ lines, version, secretMetadata: 'DO_NOT_INCLUDE' })
const reader = (root, getDocument = async () => text()) => createSourceReader({ getProject: async () => project(root), getDocument })

test('source context reads only authorized tree documents and records deterministic paths and versions', async () => {
  const calls = []
  const root = folder([doc(2, 'refs.bib'), doc(1, 'main.tex'), doc(3, 'notes.md')], [{ _id: id(10), name: 'sections', docs: [doc(4, 'intro.tex')] }], [doc(5, 'image.pdf')])
  const read = reader(root, async (pid, did, signal) => { calls.push([pid, did]); assert.ok(signal instanceof AbortSignal); return text(['line1', 'line2'], Number.parseInt(did, 16)) })
  const result = await read(projectId)
  assert.deepEqual(result.documents.map(d => [d.id, d.path, d.text, d.version]), [[id(1), 'main.tex', 'line1\nline2', 1], [id(3), 'notes.md', 'line1\nline2', 3], [id(2), 'refs.bib', 'line1\nline2', 2], [id(4), 'sections/intro.tex', 'line1\nline2', 4]])
  assert.equal(calls.length, 4)
  assert.ok(calls.every(([pid]) => pid === projectId))
  assert.deepEqual(result.limited, [])
  assert.match(result.revision, /^[a-f0-9]{64}$/)
  root.docs.reverse()
  assert.equal((await read(projectId)).revision, result.revision)
  assert.doesNotMatch(JSON.stringify(result), /secretMetadata|DO_NOT_INCLUDE/)
})

test('document text and versions both change the snapshot revision', async () => {
  let source = text(['one'], 1)
  const read = reader(folder([doc(1, 'main.tex')]), async () => source)
  const initial = await read(projectId)
  source = text(['two'], 1); const edited = await read(projectId)
  source = text(['two'], 2); const versioned = await read(projectId)
  assert.notEqual(initial.revision, edited.revision)
  assert.notEqual(edited.revision, versioned.revision)
})

test('incomplete selection and uploaded source files report coverage rather than false completeness', async () => {
  let calls = 0
  const root = folder(Array.from({ length: 81 }, (_, i) => doc(i + 1, `file-${String(i).padStart(3, '0')}.tex`)), [], [doc(100, 'external.bib')])
  const result = await reader(root, async () => { calls++; return text() })(projectId)
  assert.equal(result.documents.length, 80)
  assert.equal(calls, 80)
  assert.ok(result.limited.some(item => /80/.test(item)))
  assert.ok(result.limited.some(item => /external\.bib/.test(item)))
})

test('UTF-8 source and aggregate byte budgets bound data and stop unnecessary queued reads', async () => {
  const big = reader(folder([doc(1, 'unicode.tex')]), async () => text(['💡'.repeat(131073)]))
  const skipped = await big(projectId)
  assert.deepEqual(skipped.documents, [])
  assert.ok(skipped.limited.some(item => /unicode\.tex/.test(item)))
  let calls = 0
  const read = reader(folder(Array.from({ length: 12 }, (_, i) => doc(i + 1, `f${String(i).padStart(2, '0')}.tex`))), async () => { calls++; return text(['x'.repeat(512 * 1024)]) })
  const result = await read(projectId)
  assert.equal(result.documents.length, 8)
  assert.equal(calls, 8)
  assert.ok(result.limited.some(item => /4 MiB/.test(item)))
})

test('four native reads at most run together and concurrent requests coalesce per project', async () => {
  let active = 0, peak = 0, calls = 0
  const read = reader(folder(Array.from({ length: 9 }, (_, i) => doc(i + 1, `f${i}.tex`))), async () => {
    calls++; active++; peak = Math.max(peak, active)
    await new Promise(resolve => setImmediate(resolve))
    active--; return text()
  })
  const [one, two] = await Promise.all([read(projectId), read(projectId)])
  assert.equal(peak, 4)
  assert.equal(calls, 9)
  assert.deepEqual(one, two)
})

test('unsafe names, duplicate identities/paths and malformed project state fail closed before source reads', async () => {
  let reads = 0
  for (const root of [folder([doc(1, '../private.tex')]), folder([doc(1, 'a/b.tex')]), folder([doc(1, 'a\\b.tex')]), folder([doc(1, 'a\0.tex')]), folder([doc(1, 'a.tex'), doc(1, 'b.tex')]), folder([doc(1, 'a.tex'), doc(2, 'a.tex')]), { ...folder(), docs: 'bad' }, { ...folder([doc(1, 'a.tex')]), folders: {} }]) {
    await assert.rejects(reader(root, async () => { reads++; return text() })(projectId), SourceContextError)
  }
  assert.equal(reads, 0)
  await assert.rejects(reader(folder())('../another-project'), SourceContextError)
})

test('tree depth, traversal size and native project identity are hard limits', async () => {
  let nested = folder()
  for (let depth = 0; depth < 33; depth++) nested = { ...folder([], [nested]), _id: id(1000 + depth), name: 'f' + depth }
  await assert.rejects(reader(nested)(projectId), error => error.status === 413)
  await assert.rejects(reader(folder([], [], Array.from({ length: 2000 }, (_, i) => doc(i + 1, `asset${i}.pdf`))))(projectId), error => error.status === 413)
  const wrong = createSourceReader({ getProject: async () => ({ ...project(folder()), _id: 'b'.repeat(24) }), getDocument: async () => text() })
  await assert.rejects(wrong(projectId), SourceContextError)
})

test('missing/failed/malformed native reads never return a complete-looking partial snapshot', async () => {
  const missing = createSourceReader({ getProject: async () => null, getDocument: async () => text() })
  await assert.rejects(missing(projectId), error => error.status === 404)
  for (const load of [async () => { throw Error('PRIVATE_INTERNAL_ERROR') }, async () => ({ lines: [123], version: 1 }), async () => text(['ok'], -1), async () => text(['ok'], '1')]) {
    await assert.rejects(reader(folder([doc(1, 'main.tex')]), load)(projectId), error => error instanceof SourceContextError && !error.message.includes('PRIVATE_INTERNAL_ERROR'))
  }
})

test('deadline aborts running native reads, prevents queued reads and safely discards late metadata', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let signal, calls = 0, resolveMetadata
  const metadata = new Promise(resolve => { resolveMetadata = resolve })
  const pendingMetadata = createSourceReader({ getProject: () => metadata, getDocument: async () => { calls++; return text() } })(projectId)
  const rejected = assert.rejects(pendingMetadata, error => error.status === 504)
  t.mock.timers.tick(10000)
  await rejected
  resolveMetadata(project(folder([doc(1, 'late.tex')])))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls, 0)
  const read = reader(folder(Array.from({ length: 8 }, (_, i) => doc(i + 1, `f${i}.tex`))), async (_pid, _id, s) => { calls++; signal = s; return new Promise(() => {}) })
  const pending = read(projectId)
  const expired = assert.rejects(pending, error => error.status === 504)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls, 4)
  t.mock.timers.tick(10000)
  await expired
  assert.equal(signal.aborted, true)
  assert.equal(calls, 4)
})

test('file/folder name collisions and excessive active projects fail closed', async t => {
  await assert.rejects(reader(folder([doc(1, 'sections')], [{ _id: id(20), name: 'sections' }]))(projectId), SourceContextError)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const read = createSourceReader({ getProject: () => new Promise(() => {}), getDocument: async () => text() })
  const running = Array.from({ length: 16 }, (_, i) => assert.rejects(read(id(i + 1)), error => error.status === 504))
  await assert.rejects(read(id(17)), error => error.status === 503)
  t.mock.timers.tick(10000)
  await Promise.all(running)
})

test('exact tree/depth bounds succeed and aggregate allocation stays deterministic under reverse completion', async () => {
  const assets = folder([], [], Array.from({ length: 1999 }, (_, i) => doc(10000 + i, `asset${i}.pdf`)))
  assert.deepEqual((await reader(assets)(projectId)).documents, [])
  let nested = folder([doc(1, 'main.tex')])
  for (let depth = 0; depth < 32; depth++) nested = { ...folder([], [nested]), _id: id(2000 + depth), name: 'f' + depth }
  assert.equal((await reader(nested)(projectId)).documents.length, 1)
  const items = Array.from({ length: 10 }, (_, i) => doc(i + 1, `f${String(i + 1).padStart(2, '0')}.tex`))
  const read = reader(folder(items), async (_pid, did) => {
    const n = Number.parseInt(did, 16)
    await new Promise(resolve => setTimeout(resolve, 11 - n))
    return text(['x'.repeat(n <= 6 ? 512 * 1024 : n <= 8 ? 400000 : 200000)])
  })
  const result = await read(projectId)
  assert.deepEqual(result.documents.map(item => item.id), items.slice(0, 9).map(item => item._id))
  assert.ok(result.limited.some(item => /4 MiB/.test(item)))
})

test('many deep uploaded source paths keep coverage notices bounded without implying complete coverage', async () => {
  const root = folder([], [{ _id: id(8000), name: 'folder'.repeat(40), fileRefs: Array.from({ length: 80 }, (_, i) => doc(10000 + i, i + 'source'.repeat(38) + '.bib')) }])
  const result = await reader(root)(projectId)
  assert.ok(result.limited.length <= 64)
  assert.ok(result.limited.every(message => message.length <= 400))
  assert.ok(result.limited.some(message => /Additional/.test(message)))
})

test('complete bibliography reader selects bib independently and retains its metadata manifest revision',async()=>{
  const root=folder([...Array.from({length:81},(_,i)=>doc(i+1,`a${i}.tex`)),doc(100,'z.bib')])
  const read=createSourceReader({getProject:async()=>project(root),getDocument:async(_project,docId)=>{assert.equal(docId,id(100));return text(['@article{k,title={Test}}'],4)},bibliography:true})
  const snapshot=await read(projectId)
  assert.deepEqual(snapshot.documents.map(doc=>doc.path),['z.bib']);assert.deepEqual(snapshot.limited,[]);assert.match(snapshot.manifestRevision,/^[a-f0-9]{64}$/)
})

test('main document metadata is source-bound and revisioned, without changing bibliography manifests',async()=>{
  const tree=folder([doc(1,'main.tex'),doc(2,'other.tex'),doc(3,'refs.bib')]);let main=id(1)
  const deps={getProject:async()=>({...project(tree),rootDoc_id:main}),getDocument:async()=>text()}
  const read=createSourceReader(deps),bibliography=createSourceReader({...deps,bibliography:true})
  const first=await read(projectId),bib=await bibliography(projectId)
  assert.equal(first.rootDocumentId,id(1));main=id(2)
  const changed=await read(projectId);assert.equal(changed.rootDocumentId,id(2));assert.notEqual(first.revision,changed.revision)
  assert.equal((await bibliography(projectId)).revision,bib.revision)
  main=id(9999);const missing=await read(projectId)
  assert.equal(missing.rootDocumentId,null);assert.ok(missing.limited.some(value=>/main document/i.test(value)));assert.ok(!JSON.stringify(missing).includes(id(9999)))
})

test('regular snapshots expose only bounded native figure descriptors and their revision; bibliography snapshots stay independent',async()=>{
  let root=folder([doc(1,'main.tex'),doc(2,'refs.bib'),doc(3,'sketch.svg')],[],[{...doc(5,'plot.png'),hash:'a'.repeat(40),rev:2,linkedFileData:{secret:'do-not-copy'}},doc(6,'private.zip')])
  const dependencies={getProject:async()=>project(root),getDocument:async()=>text()}
  const read=createSourceReader(dependencies),bib=createSourceReader({...dependencies,bibliography:true})
  const first=await read(projectId),beforeBib=await bib(projectId)
  assert.deepEqual(first.assets,[{id:id(5),path:'plot.png',kind:'file',hash:'a'.repeat(40),rev:2},{id:id(3),path:'sketch.svg',kind:'doc',hash:null,rev:null}])
  assert.equal(beforeBib.assets,undefined);assert.doesNotMatch(JSON.stringify(first),/linkedFileData|do-not-copy|private.zip/)
  root.fileRefs[0].hash='b'.repeat(40);root.fileRefs[0].rev++
  assert.notEqual((await read(projectId)).revision,first.revision);assert.equal((await bib(projectId)).revision,beforeBib.revision)
  root.fileRefs[0].name='renamed.png';assert.equal((await read(projectId)).assets[0].path,'renamed.png')
})

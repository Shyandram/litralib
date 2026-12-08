import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { stripTypeScriptTypes } from 'node:module'
import { pathToFileURL } from 'node:url'
const frontend = new URL('../module/frontend/', import.meta.url)
async function load(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'writer-source-parser-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  for (const name of ['figure-inventory','lattice/figures/figure-inventory','source-checks','lattice/checklist/todo-scavenger','highlight-package-context','project-outline','lattice/outline/latex-outline','lattice/latex-heading-title','bibliography-fields', 'bibliography-review', 'lattice/audit/local-validation', 'lattice/audit/author-names', 'lattice/audit/inline-references', 'source-context', 'source-session', 'source-navigation', 'source-visibility', 'source-group-boundaries', 'lattice/context/latex-visible-source', 'lattice/latex-visible-source', ...['latex-symbols', 'latex-text', 'escape-regexp', 'bib-format', 'localization'].map(n => 'lattice/context/' + n)]) {
    const source = await fs.readFile(new URL(name + '.ts', frontend), 'utf8')
    const compiled = stripTypeScriptTypes(source).replace(/(from\s+['"])(\.{1,2}\/[^'"]+)(['"])/g, (_all,prefix,name,suffix) => prefix + name.replace(/\.ts$/, '') + '.mjs' + suffix)
    await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true })
    await fs.writeFile(path.join(dir, name + '.mjs'), compiled)
  }
  return { moduleUrl: pathToFileURL(path.join(dir, 'source-context.mjs')).href, ...await import(pathToFileURL(path.join(dir, 'source-context.mjs'))), ...await import(pathToFileURL(path.join(dir, 'source-session.mjs'))), ...await import(pathToFileURL(path.join(dir, 'source-navigation.mjs'))), ...await import(pathToFileURL(path.join(dir, 'source-group-boundaries.mjs'))), originalGroupEnd: (await import(pathToFileURL(path.join(dir, 'lattice/latex-visible-source.mjs')))).groupEnd }
}
const doc = (id, path, text) => ({ id, path, text, version: 1 })
const snapshot = documents => ({ documents, limited: [], revision: 'fixture-revision' })

test('Lattice command recognition keeps offsets, optional arguments and multi-key selection; ignored regions stay inert', async t => {
  const { sourceTargetAt } = await load(t)
  const source = String.raw`% \cite{ignored}
\begin{verbatim}\ref{hidden}\end{verbatim}
\newcommand{\example}{\cite{macro}}
Real \citep[see][p.2]{ first, second } and \cref{sec:test}.
\\cite{escaped}`
  for (const key of ['ignored', 'hidden', 'macro', 'escaped']) assert.equal(sourceTargetAt(source, source.indexOf(key) + 1), null, key)
  for (const [key, kind] of [['first', 'citation'], ['second', 'citation'], ['sec:test', 'reference']]) {
    const target = sourceTargetAt(source, source.indexOf(key) + 1)
    assert.equal(target.kind, kind)
    assert.equal(target.key, key)
    assert.equal(source.slice(target.from, target.to), key)
  }
})

test('real source definitions and nested BibTeX values provide native file/offset navigation without evaluating markup', async t => {
  const { buildSourceIndex, resolveSourceTarget } = await load(t)
  const bib = String.raw`@string{venue = "Journal"}
@article{Paper, title={A {Nested, protected} title <img src=x onerror=bad()>}, author="A. Author", year=2024, journal=venue, note={@misc{not_an_entry, title={ignore}}}}
@book(Other, title="Quoted {title}", year={2020})`
  const tex = String.raw`% \label{ignored}
\section{Method}\label{sec:method}
\begin{verbatim}\label{hidden}\end{verbatim}`
  const index = buildSourceIndex(snapshot([doc('bib', 'refs.bib', bib), doc('tex', 'sections/method.tex', tex)]))
  const citation = resolveSourceTarget(index, { kind: 'citation', key: 'Paper' })
  assert.equal(citation.status, 'resolved')
  assert.match(citation.entries[0].title, /Nested, protected.*<img/)
  assert.match(citation.entries[0].detail, /A\. Author.*2024/)
  assert.equal(citation.entries[0].path, 'refs.bib')
  assert.equal(bib.slice(citation.entries[0].offset, citation.entries[0].offset + 8), '@article')
  assert.equal(resolveSourceTarget(index, { kind: 'citation', key: 'not_an_entry' }).status, 'missing')
  assert.equal(resolveSourceTarget(index, { kind: 'citation', key: 'venue' }).status, 'missing')
  const reference = resolveSourceTarget(index, { kind: 'reference', key: 'sec:method' })
  assert.equal(reference.status, 'resolved')
  assert.equal(reference.entries[0].line, 2)
  assert.equal(tex.slice(reference.entries[0].offset, reference.entries[0].offset + 6), '\\label')
  for (const key of ['ignored', 'hidden']) assert.equal(resolveSourceTarget(index, { kind: 'reference', key }).status, 'missing')
})

test('duplicates, malformed bibliography and incomplete coverage never silently choose or conclude missing', async t => {
  const { buildSourceIndex, resolveSourceTarget } = await load(t)
  const index = buildSourceIndex(snapshot([doc('a', 'a.tex', '\\label{x} \\label{x}'), doc('b', 'b.tex', '\\label{x}'), doc('c', 'a.bib', '@article{same,title={one}}\n@article{same,title={two}}')]))
  assert.equal(resolveSourceTarget(index, { kind: 'reference', key: 'x' }).entries.length, 3)
  assert.equal(resolveSourceTarget(index, { kind: 'reference', key: 'x' }).status, 'ambiguous')
  assert.equal(resolveSourceTarget(index, { kind: 'citation', key: 'same' }).status, 'ambiguous')
  const limited = buildSourceIndex({ ...snapshot([]), limited: ['Uploaded source not indexed'] })
  assert.equal(resolveSourceTarget(limited, { kind: 'citation', key: 'absent' }).status, 'limited')
  const malformed = buildSourceIndex(snapshot([doc('b', 'bad.bib', '@article{unfinished,title={x}')]))
  assert.equal(resolveSourceTarget(malformed, { kind: 'citation', key: 'absent' }).status, 'limited')
  const prototype = buildSourceIndex(snapshot([doc('x', 'x.bib', '@misc{constructor,title={Safe}}')]))
  assert.equal(resolveSourceTarget(prototype, { kind: 'citation', key: 'constructor' }).entries[0].title, 'Safe')
})

test('copied context parsers match their source pin and every recorded adaptation is reversible', async () => {
  const { createHash } = await import('node:crypto')
  const directory = new URL('lattice/context/', frontend)
  const manifest = JSON.parse(await fs.readFile(new URL('upstream.json', directory), 'utf8'))
  assert.equal(manifest.commit, 'c8c19080c177c28439e1dc810c6e5201ad2fb431')
  assert.equal(manifest.license, 'Apache-2.0')
  assert.deepEqual(Object.keys(manifest.files).sort(), ['bib-format.ts', 'escape-regexp.ts', 'latex-symbols.ts', 'latex-text.ts', 'latex-visible-source.ts'])
  const hash = value => createHash('sha256').update(value).digest('hex')
  for (const [name, entry] of Object.entries(manifest.files)) {
    let source = await fs.readFile(new URL(name, directory), 'utf8')
    assert.equal(hash(source), entry.sha256, name)
    for (const [from, to] of [...entry.adaptations].reverse()) {
      assert.equal(source.split(to).length, 2, name)
      source = source.replace(to, () => from)
    }
    assert.equal(hash(source), entry.sourceSha256, name)
  }
})

test('indexing stays bounded and unknown bibliography expressions are shown literally', async t => {
  const { buildSourceIndex, resolveSourceTarget, sourceTargetAt } = await load(t)
  const text = '\\label{x}'.repeat(10002)
  const index = buildSourceIndex(snapshot([doc('x', 'many.tex', text)]))
  assert.equal(resolveSourceTarget(index, { kind: 'reference', key: 'x' }).entries.length, 10000)
  assert.ok(index.limited.length)
  assert.equal(sourceTargetAt('x'.repeat(512 * 1024 + 1), 2), null)
  const bib = buildSourceIndex(snapshot([doc('b', 'refs.bib', '@article{a,title={First} # {Second}}')]))
  assert.equal(resolveSourceTarget(bib, { kind: 'citation', key: 'a' }).entries[0].title, '{First} # {Second}')
})

test('source session flushes native buffers, caches briefly, retries and rejects invalidated late responses', async t => {
  const { createSourceSession } = await load(t)
  const steps = []; let now = 1, reads = 0, fail = false
  const session = createSourceSession({ flush: async () => steps.push('flush'), readSnapshot: async () => { steps.push('read'); reads++; if (fail) throw Error('Unavailable'); return snapshot([doc('x', 'refs.bib', '@misc{key,title={Source}}')]) }, openDefinition: async () => {}, now: () => now })
  const target = { kind: 'citation', key: 'key' }
  assert.equal((await session.resolve(target)).entries[0].title, 'Source')
  assert.deepEqual(steps, ['flush', 'read'])
  await session.resolve(target); assert.equal(reads, 1)
  now = 16000; fail = true
  await assert.rejects(session.resolve(target), /Unavailable/)
  fail = false; await session.resolve(target); assert.equal(reads, 3)
  let release
  const pendingSession = createSourceSession({ flush: async () => {}, readSnapshot: () => new Promise(resolve => { release = resolve }), openDefinition: async () => {} })
  const pending = pendingSession.resolve(target)
  const rejected = assert.rejects(pending, /changed|cancel|abort/i)
  await new Promise(resolve => setImmediate(resolve))
  pendingSession.invalidate(); release(snapshot([])); await rejected
  session.dispose(); pendingSession.dispose()
  await assert.rejects(session.resolve(target), /closed|abort/i)
})

test('navigation refreshes target offsets and refuses changed origin state or ambiguous moved definitions', async t => {
  const { createSourceSession } = await load(t)
  let source = '\\label{key}', opened = [], current = true
  const session = createSourceSession({ flush: async () => {}, readSnapshot: async () => snapshot([doc('x', 'target.tex', source)]), openDefinition: async entry => opened.push(entry.offset) })
  const target = { kind: 'reference', key: 'key' }
  const original = (await session.resolve(target)).entries[0]
  source = '% inserted\n' + source
  await session.navigate(target, original, () => current)
  assert.deepEqual(opened, [11])
  current = false
  await assert.rejects(session.navigate(target, original, () => current), /changed/i)
  assert.equal(opened.length, 1)
  current = true; source = '\\label{key} \\label{key}'
  await assert.rejects(session.navigate(target, original, () => current), /changed|ambiguous/i)
  assert.equal(opened.length, 1)
  session.dispose()
})

test('malformed bibliography notices stay bounded within a small process heap', async t => {
  const { moduleUrl } = await load(t)
  const { execFileSync } = await import('node:child_process')
  const code = `import {buildSourceIndex} from ${JSON.stringify(moduleUrl)}; const documents=Array.from({length:8},(_,i)=>({id:String(i),path:i+'.bib',text:'@a'.repeat(262144),version:1})); const result=buildSourceIndex({documents,limited:[],revision:'fixture'}); if(result.limited.length!==8)process.exit(2);`
  execFileSync(process.execPath, ['--max-old-space-size=96', '--input-type=module', '-e', code], { stdio: 'pipe', timeout: 10000 })
})

test('native navigation accepts the already-open void return and never applies a stale offset', async t => {
  const { openNativeDefinition } = await load(t)
  const calls = []; let focus = 0, text = 'before \\label{x}'
  const entry = { ...doc('x', 'main.tex', text), offset: 7, line: 1, title: 'x', detail: '' }
  const native = { open: async (id, options) => { calls.push([id, options]); return undefined }, view: () => ({ state: { doc: { toString: () => text } }, focus: () => focus++ }), check: signal => signal.throwIfAborted() }
  await openNativeDefinition(entry, new AbortController().signal, native)
  assert.deepEqual(calls, [['x', undefined], ['x', { gotoOffset: 7 }]])
  assert.equal(focus, 1)
  text = 'remote edit ' + text
  await assert.rejects(openNativeDefinition(entry, new AbortController().signal, native), /changed while opening/)
  assert.equal(calls.filter(([, options]) => options).length, 1)
})

test('coverage details from source responses have a bounded display/index budget', async t => {
  const { buildSourceIndex, resolveSourceTarget } = await load(t)
  const index = buildSourceIndex({ ...snapshot([]), limited: Array.from({ length: 100 }, (_, i) => `${i}:` + 'x'.repeat(1000)) })
  assert.ok(index.limited.length <= 64)
  assert.ok(index.limited.every(message => message.length <= 400))
  assert.equal(resolveSourceTarget(index, { kind: 'citation', key: 'x' }).status, 'limited')
})

test('inline listings/minted and comment-separated literal environments cannot create false source targets or labels', async t => {
  const { sourceTargetAt, buildSourceIndex, resolveSourceTarget } = await load(t)
  for (const literal of [String.raw`\lstinline|\label{fake} \cite{fake}|`, String.raw`\mintinline{tex}|\label{fake} \cite{fake}|`, '\\begin% comment\n{verbatim}\\label{fake} \\cite{fake}\\end{verbatim}']) {
    const source = literal + '\n\\label{real}\n\\cite{real}'
    for (const match of source.matchAll(/fake/g)) assert.equal(sourceTargetAt(source, match.index + 1), null)
    assert.equal(resolveSourceTarget(buildSourceIndex(snapshot([doc('x', 'main.tex', source)])), { kind: 'reference', key: 'fake' }).status, 'missing')
    assert.equal(resolveSourceTarget(buildSourceIndex(snapshot([doc('x', 'main.tex', source)])), { kind: 'reference', key: 'real' }).entries[0].offset, source.indexOf('\\label{real}'))
    assert.equal(sourceTargetAt(source, source.lastIndexOf('real') + 1).key, 'real')
  }
  const percent = String.raw`\lstinline|% a comment inside literal| \cite{real}`
  assert.equal(sourceTargetAt(percent, percent.indexOf('real') + 1).key, 'real')
})

test('literal masking is iterative and keeps percent signs inside braced inline code', async t => {
  const { sourceTargetAt, buildSourceIndex, resolveSourceTarget } = await load(t)
  const comments = '\\begin' + '% next\n'.repeat(40000) + '{verbatim}\\label{fake}\\end{verbatim}\n\\cite{real}'
  assert.equal(sourceTargetAt(comments, comments.lastIndexOf('real') + 1).key, 'real')
  for (const literal of [String.raw`\mintinline{tex}{% literal \label{fake}}`, String.raw`\lstinline{% literal \cite{fake}}`, String.raw`\detokenize{\label{fake} \cite{fake}}`, String.raw`\url{https://example.test/%20}`]) {
    const source = literal + ' \\cite{real}'
    assert.equal(sourceTargetAt(source, source.lastIndexOf('real') + 1).key, 'real')
    assert.equal(resolveSourceTarget(buildSourceIndex(snapshot([doc('x', 'main.tex', source)])), { kind: 'reference', key: 'fake' }).status, 'missing')
  }
})

test('malformed nested source groups finish within a bounded process budget and report incomplete coverage', async t => {
  const { moduleUrl } = await load(t)
  const { execFileSync } = await import('node:child_process')
  const pattern = JSON.stringify('\\begin{')
  const code = `import {buildSourceIndex} from ${JSON.stringify(moduleUrl)}; const text=${pattern}.repeat(65536); const result=buildSourceIndex({documents:[{id:'x',path:'bad.tex',text,version:1}],limited:[],revision:'x'}); if(!result.limited.length)process.exit(2);`
  execFileSync(process.execPath, ['--max-old-space-size=96', '--input-type=module', '-e', code], { stdio: 'pipe', timeout: 3000 })
})

test('percent-delimited inline literals preserve real commands after their closing delimiter', async t => {
  const { sourceTargetAt, buildSourceIndex, resolveSourceTarget } = await load(t)
  for (const literal of [String.raw`\lstinline%literal%`, String.raw`\mintinline{tex}%literal%`]) {
    const source = literal + ' \\label{real} \\cite{real}'
    assert.equal(sourceTargetAt(source, source.lastIndexOf('real') + 1).key, 'real')
    assert.equal(resolveSourceTarget(buildSourceIndex(snapshot([doc('x', 'main.tex', source)])), { kind: 'reference', key: 'real' }).status, 'resolved')
  }
})

test('indexed group boundaries preserve the original scanner semantics for comments, escapes and bracket nesting', async t => {
  const { originalGroupEnd, indexedGroupEnd, nextSourceBrace } = await load(t)
  const alphabet = '{}[]\\% x\n'
  let seed = 1347
  for (let sample = 0; sample < 250; sample++) {
    let source = ''
    for (let i = 0; i < 100; i++) { seed = (seed * 1664525 + 1013904223) >>> 0; source += alphabet[seed % alphabet.length] }
    for (let at = 0; at < source.length; at++) {
      for (const [open, close] of [['{', '}'], ['[', ']'], ['(', ')']]) assert.equal(indexedGroupEnd(source, at, open, close), originalGroupEnd(source, at, open, close), JSON.stringify({ source, at, open }))
      assert.equal(nextSourceBrace(source, at), source.indexOf('{', at))
    }
  }
})

test('bibliography report uses fresh saved source, remains read-only and rejects closed review navigation', async t => {
  const { createSourceSession } = await load(t)
  let text = '@misc{x, title={First}}', reads = 0, flushes = 0, opens = 0
  const session = createSourceSession({ flush: async () => flushes++, readSnapshot: async () => { reads++; return snapshot([doc('bib','refs.bib',text)]) }, openDefinition: async () => opens++ })
  const first = await session.review()
  assert.equal(first.entries[0].definition.title, 'First')
  text = '@article{x, title={New}, year={bad}}'
  const second = await session.review()
  assert.equal(second.entries[0].definition.title, 'New')
  assert.ok(second.entries[0].findings.some(f => f.code === 'invalid-year'))
  assert.equal(reads, 2); assert.equal(flushes, 2)
  await assert.rejects(session.navigate({kind:'citation',key:'x'}, second.entries[0].definition, () => false), /active source changed/)
  assert.equal(opens, 0)
  session.dispose()
  await assert.rejects(session.review(), /closed/)
})

test('closing a report during native opening cancels late offsets and focus', async t => {
  const { createSourceSession, openNativeDefinition } = await load(t)
  const document = doc('bib','refs.bib','@misc{x, title={A}}'), calls = []
  let current = true, release, began
  const started = new Promise(resolve => began = resolve), wait = new Promise(resolve => release = resolve)
  const session = createSourceSession({ flush: async () => {}, readSnapshot: async () => snapshot([document]),
    openDefinition: (entry, signal, continuation = () => true) => openNativeDefinition(entry, signal, {
      check: signal => {signal.throwIfAborted();if(!continuation())throw Error('Report closed')},
      open: async (id, options) => {calls.push(options || 'initial');if(!options){began();await wait}},
      view: () => ({state:{doc:{toString:()=>document.text}},focus:()=>calls.push('focus')}),
    }),
  })
  const review = await session.review()
  const navigation = session.navigate({kind:'citation',key:'x'},review.entries[0].definition,()=>true,()=>current)
  await started;current=false;release()
  await assert.rejects(navigation,/Report closed/)
  assert.deepEqual(calls,['initial'])
  session.dispose()
})

test('a native offset completion cannot steal focus after its report closes', async t => {
  const { openNativeDefinition } = await load(t)
  const entry={...doc('bib','refs.bib','@misc{x, title={A}}'),offset:0,line:1,title:'A',detail:''}
  let current=true, focused=false
  await assert.rejects(openNativeDefinition(entry,new AbortController().signal,{
    check:signal=>{signal.throwIfAborted();if(!current)throw Error('Report closed')},
    open:async(_id,options)=>{if(options)current=false},
    view:()=>({state:{doc:{toString:()=>entry.text}},focus:()=>focused=true}),
  }),/Report closed/)
  assert.equal(focused,false)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { stripTypeScriptTypes } from 'node:module'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
const frontend = new URL('../module/frontend/', import.meta.url)
async function load(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'writer-bibliography-review-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  for (const name of ['bibliography-fields', 'bibliography-review', 'source-context', 'source-visibility', 'source-group-boundaries', 'lattice/audit/local-validation', 'lattice/audit/author-names', 'lattice/audit/inline-references', 'lattice/context/latex-visible-source', ...['latex-symbols', 'latex-text', 'escape-regexp', 'bib-format', 'localization'].map(n => 'lattice/context/' + n)]) {
    const source = await fs.readFile(new URL(name + '.ts', frontend), 'utf8')
    const compiled = stripTypeScriptTypes(source).replace(/(from\s+['"])(\.{1,2}\/[^'"]+)(['"])/g, (_all,prefix,name,suffix) => prefix + name.replace(/\.ts$/, '') + '.mjs' + suffix)
    await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true })
    await fs.writeFile(path.join(dir, name + '.mjs'), compiled)
  }
  return { ...await import(pathToFileURL(path.join(dir, 'source-context.mjs'))), ...await import(pathToFileURL(path.join(dir, 'bibliography-review.mjs'))), ...await import(pathToFileURL(path.join(dir, 'bibliography-fields.mjs'))) }
}
function fixture(buildSourceIndex, text, more = [], limited = []) {
  return buildSourceIndex({ documents: [{ id: 'bib', path: 'refs.bib', text, version: 7 }, ...more], limited, revision: 'review-revision' })
}

test('ported Lattice rules report empty/missing fields, literal years, type mismatches and unknown types', async t => {
  const { buildSourceIndex, buildBibliographyReview } = await load(t)
  const cases = [
    ['@misc{x, year={20#24}}', ['invalid-year']],
    ['@misc{x, year={ bad }}', ['invalid-year']],
    ['@article{paper, title={}, author={Ada}, year={twenty twenty}, booktitle={Proceedings}}', ['empty-field', 'missing-field', 'article-uses-booktitle', 'invalid-year']],
    ['@inproceedings{paper, title={T}, author={A}, year={2024}, journal={J}}', ['missing-field', 'proceedings-uses-journal']],
    ['@article{a, editor={E}, title={T}, journal={J}, year={2024}}', ['missing-field']],
    ['@madeup{x, title={T}, author={A}, year={2024}}', ['unknown-entry-type']],
  ]
  for (const [source, expected] of cases) {
    const report = buildBibliographyReview(fixture(buildSourceIndex, source))
    assert.equal(report.entries.length, 1)
    for (const code of expected) assert.ok(report.entries[0].findings.some(f => f.code === code), source + ': ' + code)
    assert.equal(report.entries[0].definition.version, 7)
  }
})

test('upstream BibLaTeX aliases, inherited fields and unknown expressions avoid false literal findings', async t => {
  const { buildSourceIndex, buildBibliographyReview } = await load(t)
  for (const source of [
    '@Article {a, author={A}, title={T}, journaltitle={J}, date={2024-05}}',
    '@book{b, editor={E}, title={T}, publisher={P}, year={2024}}',
    '@online{o, author={A}, title={T}, date={2024-05}, url={https://example.test}}',
    '@incollection{x, crossref={parent}, pages={1--2}}',
    '@article{x, xref={parent}, booktitle={Inherited venue}}',
    '@inproceedings{x, xdata={parent}, journal={Inherited journal}}',
    '@misc{x, year={\\yearMacro}}',
    '@misc{x, year={20} # {24}}', '@misc{x, year={ 2024 }}',
    '@article{x, title=titlemacro # { suffix}, author=authorsmacro, year=yearmacro, journal=jmacro}',
  ]) assert.deepEqual(buildBibliographyReview(fixture(buildSourceIndex, source)).entries[0].findings, [], source)
})

test('field reader retains nested/quoted literals, comments and raw concatenations while flagging unsupported syntax', async t => {
  const { bibliographyFields } = await load(t)
  const fields = bibliographyFields(String.raw`key, title={A {nested, title}}, % comment
 author="A {B \"C\"}", year={20} # {24}, month=jan, empty={}, journal={J}`)
  assert.equal(fields.limited, false)
  assert.equal(fields.values.get('title').value, 'A {nested, title}')
  assert.equal(fields.values.get('title').literal, true)
  assert.equal(fields.values.get('year').literal, false)
  assert.equal(fields.values.get('year').raw, '{20} # {24}')
  assert.equal(fields.values.get('month').literal, false)
  assert.equal(fields.values.get('empty').value, '')
  assert.equal(bibliographyFields('key, title={ok}, ???').limited, true)
  assert.equal(bibliographyFields('key, title={unclosed').limited, true)
  assert.equal(bibliographyFields('key, title={a}, title={b}').limited, true)
})

test('report preserves explicit duplicate targets and skips unresolved-expression publication identities', async t => {
  const { buildSourceIndex, buildBibliographyReview } = await load(t)
  const first = '@misc{constructor, title={Same {Title}}, doi={10.1234/ABC}}\n@misc{macro, title=someMacro}\n@misc{other, title=someMacro}'
  const macroReport = buildBibliographyReview(fixture(buildSourceIndex, '@misc{m1, title={\\paperTitle}}\n@misc{m2, title={\\paperTitle}}'));
  assert.ok(macroReport.entries.every(entry => !entry.findings.some(f => f.code === 'duplicate-title')));
  const inherited = buildBibliographyReview(fixture(buildSourceIndex, '@article{i, crossref={}, xref={parent}, booktitle={Parent}}'));
  assert.ok(!inherited.entries[0].findings.some(f => ['missing-field', 'article-uses-booktitle'].includes(f.code)));
  const second = { id: 'other', path: 'other.bib', text: '@misc{CONSTRUCTOR, title={same title}, doi={https://doi.org/10.1234/abc}}', version: 3 }
  const report = buildBibliographyReview(fixture(buildSourceIndex, first, [second]))
  assert.equal(report.entries.length, 4)
  const duplicates = report.entries.filter(entry => entry.key.toLowerCase() === 'constructor')
  assert.equal(duplicates.length, 2)
  for (const entry of duplicates) for (const code of ['duplicate-key', 'duplicate-title', 'duplicate-doi']) assert.ok(entry.findings.some(f => f.code === code), code)
  assert.equal(duplicates[0].definition.path, 'other.bib')
  assert.equal(duplicates[1].definition.path, 'refs.bib')
  assert.ok(report.entries.filter(entry => /macro|other/.test(entry.key)).every(entry => !entry.findings.some(f => /duplicate-title/.test(f.code))))
  assert.ok(report.limited.some(message => /expressions/i.test(message)))
})

test('malformed fields do not become conclusive missing-field findings and report bounds remain explicit', async t => {
  const { buildSourceIndex, buildBibliographyReview } = await load(t)
  const broken = buildBibliographyReview(fixture(buildSourceIndex, '@article{x, title={A}, ???}'))
  assert.ok(broken.limited.length)
  assert.ok(broken.entries[0].findings.some(f => f.code === 'unparsed-fields'))
  assert.ok(!broken.entries[0].findings.some(f => f.code === 'missing-field'))
  const lots = Array.from({ length: 11000 }, (_, i) => `@misc{k${i}, title={T${i}}}`).join('\n')
  const report = buildBibliographyReview(fixture(buildSourceIndex, lots, [], Array.from({length:100}, (_,i) => i + 'x'.repeat(1000))))
  assert.equal(report.entries.length, 10000)
  assert.ok(report.limited.length <= 64)
  assert.ok(report.limited.every(message => message.length <= 400))
  assert.ok(report.entries.every(entry => entry.findings.length <= 20))
  assert.equal(report.revision, 'review-revision')
})

test('rule port records exact original source and generated TypeScript digests without claiming byte identity', async () => {
  const directory = new URL('lattice/audit/', frontend)
  const manifest = JSON.parse(await fs.readFile(new URL('upstream.json', directory), 'utf8'))
  assert.equal(manifest.commit, 'c8c19080c177c28439e1dc810c6e5201ad2fb431')
  assert.equal(manifest.license, 'Apache-2.0')
  for (const [name, hash] of Object.entries(manifest.files)) assert.equal(createHash('sha256').update(await fs.readFile(new URL(name,directory))).digest('hex'), hash)
  assert.match(manifest.adaptations.join(' '), /TypeScript port/)
  assert.match(manifest.adaptations.join(' '), /repeated.author|inline/i)
})

test('genuine repeated-author identity rules distinguish full-name equivalence, accents, organizations and initials',async t=>{
  const {buildSourceIndex,buildBibliographyReview}=await load(t)
  for(const [authors,repeated] of [
    ['Alice Smith and Smith, Alice',true],
    [String.raw`Garc{\'i}a, José and José García`,true],
    ['J. Smith and John Smith',false],
    ['{Research and Development} and Research and Development',false],
    [String.raw`\unknownName and \unknownName`,false],
  ]){
    const report=buildBibliographyReview(fixture(buildSourceIndex,'@misc{key,author={'+authors+'}}'))
    assert.equal(report.entries[0].findings.some(finding=>finding.code==='repeated-authors'),repeated,authors)
  }
})
test('inline lists become review-only citation/source entries with true offsets and no cross-kind duplicate findings',async t=>{
  const {buildSourceIndex,buildBibliographyReview}=await load(t)
  const tex=String.raw`\newcommand{\hidden}{\begin{thebibliography}{9}\bibitem{macro}Fake.\end{thebibliography}}
% \begin{thebibliography}{9}\bibitem{commented}Fake.
\begin{verbatim}
\begin{thebibliography}{9}\bibitem{literal}Fake.\end{thebibliography}
\end{verbatim}
\begin{thebibliography}{9}
\bibitem[Smith(2024)]{shared}
Alice Smith.\newblock A Useful Study.\newblock Journal of Examples, 2024. \url{https://doi.org/10.1234/example}
\bibitem{second}B. Writer. Another Study. Conference, 2023.
\end{thebibliography}
\label{after-inline}`
  const index=fixture(buildSourceIndex,'@misc{shared,title={A Useful Study}}',[{id:'tex',path:'chapter.tex',text:tex,version:4}]),report=buildBibliographyReview(index)
  assert.equal(index.citations.get('shared').length,2)
  assert.equal(index.citations.has('macro'),false);assert.equal(index.citations.has('commented'),false);assert.equal(index.citations.has('literal'),false)
  const inline=report.entries.filter(entry=>entry.inline)
  assert.equal(inline.length,2)
  const entry=inline.find(entry=>entry.key==='shared')
  assert.equal(entry.definition.offset,tex.indexOf('\\bibitem[Smith'))
  assert.equal(entry.definition.line,tex.slice(0,entry.definition.offset).split('\n').length)
  assert.equal(entry.definition.version,4);assert.equal(entry.definition.title,'A Useful Study')
  assert.equal(entry.inline.doi,'10.1234/example');assert.deepEqual(entry.findings,[])
  assert.ok(!report.entries.some(entry=>entry.findings.some(finding=>finding.code==='duplicate-key')))
})
test('inline comments, malformed keys, missing list ends and oversized prose report bounded incomplete coverage',async t=>{
  const {buildSourceIndex,buildBibliographyReview}=await load(t)
  const tex=String.raw`\begin{thebibliography}{9}
\bibitem{}Unknown.
\bibitem{ok}Alice Smith.\newblock Title with escaped \% and words.\newblock Journal, 2024.
% \bibitem{hidden}Not a reference.
\bibitem{huge}`+'x'.repeat(16385)
  const index=fixture(buildSourceIndex,'',[{id:'tex',path:'main.tex',text:tex,version:1}]),report=buildBibliographyReview(index)
  assert.ok(report.entries.some(entry=>entry.key==='ok'&&entry.inline))
  assert.equal(index.citations.has('hidden'),false);assert.equal(index.citations.has('huge'),false)
  assert.ok(report.limited.length>0);assert.ok(report.limited.every(message=>message.length<=400))
})

test('inline optional labels and prose groups cannot create fake structural bibitems',async t=>{
  const {buildSourceIndex}=await load(t)
  const tex=String.raw`\begin{thebibliography}{99}
\bibitem[Label {\bibitem{fake}}]{real}A. Writer.\newblock A Study.\newblock Journal, 2024.
\texttt{\bibitem{also-fake}A fake quoted command.}
\end{thebibliography}`
  const index=fixture(buildSourceIndex,'',[{id:'tex',path:'main.tex',text:tex,version:1}])
  assert.equal(index.citations.has('real'),true);assert.equal(index.citations.has('fake'),false);assert.equal(index.citations.has('also-fake'),false)
})

test('inline identifiers preserve preprint status and decode known escaped DOI punctuation',async t=>{
  const {buildSourceIndex}=await load(t)
  const tex=String.raw`\begin{thebibliography}{9}
\bibitem{preprint}A. Writer.\newblock A Study.\newblock arXiv, 2024. \url{https://doi.org/10.48550/arXiv.2401.12345v2}
\bibitem{escaped}B. Writer.\newblock Another Study.\newblock Journal, 2024. \url{https://doi.org/10.1234/a\_b}
\end{thebibliography}`
  const index=fixture(buildSourceIndex,'',[{id:'tex',path:'main.tex',text:tex,version:1}])
  assert.equal(index.citations.get('preprint')[0].inline.doi,undefined)
  assert.equal(index.citations.get('preprint')[0].inline.arxiv,'2401.12345v2')
  assert.equal(index.citations.get('escaped')[0].inline.doi,'10.1234/a_b')
})

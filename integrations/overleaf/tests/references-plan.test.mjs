import test from 'node:test'
import assert from 'node:assert/strict'
import { libraryEntry, proposeKey, scanBibliography, planAdd, checkLink, planUpdate, paperIdentity, ReferencePlanError, sha256 } from '../module/references/plan.mjs'
import { parseBibEntry } from '../module/audit/bibtex.mjs'

const resnet = { id: '11111111-2222-4333-8444-555555555555', type: 'inproceedings', title: 'Deep Residual Learning for Image Recognition', authors: 'Kaiming He and Xiangyu Zhang and Shaoqing Ren and Jian Sun', year: '2016', booktitle: '2016 IEEE Conference on Computer Vision and Pattern Recognition (CVPR)', pages: '770-778', doi: 'https://doi.org/10.1109/CVPR.2016.90', arxiv: '1512.03385v1', fingerprint: 'f1' }
const preprint = { id: '22222222-2222-4333-8444-555555555555', type: 'preprint', title: 'The 50% Rule & Other_Things', authors: 'Ines Halvorsen', year: '2026', journal: 'arXiv preprint', arxiv: '2601.01234', fingerprint: 'f2' }
const snapshot = (...documents) => ({ documents: documents.map(([id, path, text, version = 3]) => ({ id, path, text, version })), limited: [] })
const DOC = 'a'.repeat(24), DOC2 = 'b'.repeat(24)

test('library entries are literal, parse cleanly and carry the paper identity', () => {
  const entry = parseBibEntry(libraryEntry(resnet, 'he2016deep'))
  assert.equal(entry.kind, 'inproceedings')
  assert.equal(entry.key, 'he2016deep')
  assert.equal(entry.fields.get('pages').value, '770--778')
  assert.equal(entry.fields.get('doi').value, '10.1109/cvpr.2016.90')
  assert.equal(entry.fields.get('eprint').value, '1512.03385')
  assert.equal(entry.limited, false)
  const odd = libraryEntry(preprint, 'halvorsen2026rule')
  assert.match(odd, /^@misc\{halvorsen2026rule,/)
  assert.match(odd, /title = \{The 50\\% Rule \\& Other\\_Things\}/)
  assert.doesNotMatch(odd, /howpublished|journal/, 'an arXiv venue is carried by eprint, not as a venue')
  assert.equal(parseBibEntry(odd).limited, false)
  assert.deepEqual(paperIdentity(resnet), { doi: '10.1109/cvpr.2016.90', arxiv: '1512.03385' })
})

test('new keys are surnameYEARword and never reuse a taken key', () => {
  assert.equal(proposeKey(resnet, new Set()), 'he2016deep')
  assert.equal(proposeKey(resnet, new Set(['He2016Deep'])), 'he2016deepa')
  assert.equal(proposeKey({ authors: 'Halvorsen, Ines', year: '2026', title: 'On the Tone' }, new Set()), 'halvorsen2026tone')
  assert.equal(proposeKey({ authors: '楊', title: '' }, new Set()), 'paperunduntitled'.replace('und', 'nd'))
})

test('add plans link an exact DOI or arXiv match instead of duplicating, and append otherwise', () => {
  const bib = '% refs\n@inproceedings{resnet,\n  title = {Deep residual learning},\n  doi = {10.1109/CVPR.2016.90}\n}\n@string{x = "y"}\n'
  const plan = planAdd({ paper: resnet, snapshot: snapshot([DOC, 'refs.bib', bib], [DOC2, 'main.tex', '\\cite{resnet}']) })
  assert.deepEqual(plan.matches.map(({ key, reason }) => ({ key, reason })), [{ key: 'resnet', reason: 'doi' }])
  assert.equal(plan.add.documentId, DOC)
  assert.equal(plan.add.at, bib.length)
  assert.equal(plan.add.hash, sha256(bib))
  assert.match(plan.add.insert, /^\n@inproceedings\{he2016deep,/)
  assert.deepEqual(plan.files, [{ id: DOC, path: 'refs.bib' }])

  const viaArxiv = planAdd({ paper: { ...resnet, doi: '' }, snapshot: snapshot([DOC, 'refs.bib', '@misc{x, eprint={1512.03385}}']) })
  assert.equal(viaArxiv.matches[0].reason, 'arxiv')
  const two = snapshot([DOC, 'a.bib', ''], [DOC2, 'b.bib', '@misc{q, title={Q}}'])
  assert.equal(planAdd({ paper: preprint, snapshot: two }).add, null, 'two .bib files: the person chooses')
  const chosen = planAdd({ paper: preprint, snapshot: two, documentId: DOC2 })
  assert.match(chosen.add.insert, /^\n\n@misc\{halvorsen2026rule,/)
  assert.equal(planAdd({ paper: preprint, snapshot: two, documentId: DOC }).add.insert.startsWith('@misc'), true, 'empty file: no leading blank line')
  assert.throws(() => planAdd({ paper: preprint, snapshot: two, documentId: 'c'.repeat(24) }), ReferencePlanError)
})

test('linking checks the key exists once, in the chosen file, without a contradicting identity', () => {
  const bib = '@article{he2016deep, doi={10.1109/cvpr.2016.90}}\n@article{other, doi={10.1000/other}}\n@article{dup, title={a}}\n@article{dup, title={b}}'
  const snap = snapshot([DOC, 'refs.bib', bib])
  assert.equal(checkLink({ paper: resnet, snapshot: snap, key: 'he2016deep', documentId: DOC }).key, 'he2016deep')
  assert.throws(() => checkLink({ paper: resnet, snapshot: snap, key: 'other' }), /different DOI/)
  assert.throws(() => checkLink({ paper: resnet, snapshot: snap, key: 'dup' }), /more than once/)
  assert.throws(() => checkLink({ paper: resnet, snapshot: snap, key: 'gone' }), /No entry/)
  assert.throws(() => checkLink({ paper: resnet, snapshot: snap, key: 'he2016deep', documentId: DOC2 }), /not the chosen file/)

  // No shared identifier: the titles must agree (a DOI-only entry may be the arXiv-only record's published version).
  const arxivOnly = { ...resnet, doi: '', arxiv: '1512.03385' }, other = { ...resnet, title: 'Something Else Entirely', doi: '', arxiv: '2601.01234' }
  const loose = snapshot([DOC, 'refs.bib', '@inproceedings{a, title={Deep {R}esidual Learning for Image Recognition}, doi={10.1109/cvpr.2016.90}}\n@misc{b, title={Deep residual learning for image recognition}}\n@misc{c, year={2016}}'])
  assert.equal(checkLink({ paper: arxivOnly, snapshot: loose, key: 'a' }).key, 'a')
  assert.equal(checkLink({ paper: arxivOnly, snapshot: loose, key: 'b' }).key, 'b')
  assert.throws(() => checkLink({ paper: other, snapshot: loose, key: 'a' }), /different title/)
  assert.throws(() => checkLink({ paper: other, snapshot: loose, key: 'c' }), /different title/)
})

test('update previews keep the key and unknown fields, and report current/missing/conflict states', () => {
  const before = '@inproceedings{resnet,\n  title = {Deep Residual Learning for Image Recognition},\n  author = {Kaiming He and Xiangyu Zhang and Shaoqing Ren and Jian Sun},\n  booktitle = {CVPR},\n  year = {2015},\n  doi = {10.1109/cvpr.2016.90},\n  mynote = {keep me}\n}'
  const snap = snapshot([DOC, 'refs.bib', 'x\n' + before + '\n'])
  const changed = planUpdate({ link: { key: 'resnet', paperId: resnet.id, fingerprint: 'old' }, paper: resnet, snapshot: snap })
  assert.equal(changed.status, 'changed')
  assert.equal(changed.from, 2)
  assert.equal(changed.before, before)
  assert.match(changed.after, /^@inproceedings\{resnet,/)
  assert.match(changed.after, /mynote = \{keep me\}/)
  assert.ok(changed.changes.some(change => change.field === 'year' && change.after === '2016'))
  assert.equal(planUpdate({ link: { key: 'gone' }, paper: resnet, snapshot: snap }).status, 'missing')
  assert.equal(planUpdate({ link: { key: 'resnet' }, paper: null, snapshot: snap }).status, 'unavailable')
  const conflict = planUpdate({ link: { key: 'resnet' }, paper: { ...resnet, doi: '10.9/elsewhere', arxiv: '' }, snapshot: snap })
  assert.equal(conflict.status, 'conflict')
  const same = planUpdate({ link: { key: 'resnet', fingerprint: 'f1' }, paper: resnet, snapshot: snapshot([DOC, 'refs.bib', changed.after]) })
  assert.equal(same.status, 'current')
})

test('scan skips strings, comments and malformed entries', () => {
  const found = scanBibliography(snapshot([DOC, 'refs.bib', '@comment{x}\n% @article{hidden, title={x}}\n@article{ok, title={T}}\n@article{broken, title={']))
  assert.deepEqual(found.map(entry => entry.key), ['ok'])
})

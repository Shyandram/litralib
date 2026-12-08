// The Writer Agent's .bib rules (Release 2): it may fix fields, formatting and duplicates of entries not linked to the
// library, but never add an entry or rename a key, and never change a linked entry. The rules compare the text Writer
// sent with the Agent's version (not the merged text), and a version Writer cannot read is never applied.
import test from 'node:test'
import assert from 'node:assert/strict'
import { checkBib } from '../module/agent/bib-rules.mjs'

const base = '@misc{he2016, title={Deep Residual}, year={2016}}\n\n@article{ren2015, title={Faster}, year={2015}}\n\n@misc{dup, title={D}}\n\n@misc{dup2, title={D}}\n'
const ok = { ok: true }

test('fixing fields and removing a duplicate of unlinked entries is allowed', () => {
  assert.deepEqual(checkBib({ base, agent: base.replace('year={2015}', 'year={2015}, pages={91--99}'), linkedKeys: ['he2016'] }), ok)
  assert.deepEqual(checkBib({ base, agent: base.replace('@misc{dup2, title={D}}\n', ''), linkedKeys: ['he2016'] }), ok)
  assert.deepEqual(checkBib({ base, agent: base.replace('ren2015', 'REN2015'), linkedKeys: [] }), ok, 'a change of case only is not a new key')
})

test('a new key, a renamed key or a second entry under a key counts as adding', () => {
  assert.deepEqual(checkBib({ base, agent: base + '\n@misc{new2026, title={N}}\n', linkedKeys: [] }), { ok: false, reason: 'bib-added' })
  assert.deepEqual(checkBib({ base, agent: base.replace('ren2015', 'ren2015faster'), linkedKeys: [] }), { ok: false, reason: 'bib-added' })
  assert.deepEqual(checkBib({ base, agent: base + '\n@misc{ren2015, title={Again}}\n', linkedKeys: [] }), { ok: false, reason: 'bib-added' })
})

test('a linked entry must stay exactly as it was', () => {
  assert.deepEqual(checkBib({ base, agent: base.replace('Deep Residual', 'Deep Residual Learning'), linkedKeys: ['he2016'] }), { ok: false, reason: 'bib-linked' })
  assert.deepEqual(checkBib({ base, agent: base.replace('@misc{he2016, title={Deep Residual}, year={2016}}\n', ''), linkedKeys: ['he2016'] }), { ok: false, reason: 'bib-linked' })
  assert.deepEqual(checkBib({ base, agent: base.replace('Deep Residual', 'Deep Residual Learning'), linkedKeys: ['HE2016'] }), { ok: false, reason: 'bib-linked' }, 'linked keys compare lowercased')
  assert.deepEqual(checkBib({ base, agent: base, linkedKeys: ['notinbib'] }), ok)
})

test('an Agent version Writer cannot read is refused; a bad entry already there does not block a fix', () => {
  assert.deepEqual(checkBib({ base, agent: base.replace('title={Faster}', 'title={Faster'), linkedKeys: [] }), { ok: false, reason: 'unreadable' })
  const broken = base + '\n@misc{bad, title={B}\n'
  assert.deepEqual(checkBib({ base: broken, agent: broken.replace('year={2015}', 'year={2015}, note={x}'), linkedKeys: [] }), ok)
  assert.deepEqual(checkBib({ base: broken, agent: broken.replace('title={Faster}', 'title={Faster'), linkedKeys: [] }), { ok: false, reason: 'unreadable' })
})

// Final review C1: a % inside a field (a Zotero URL) is not a comment in BibTeX, so it must not hide the entries after
// it; an entry start not at the beginning of a line is still an entry; a broken tail must stay exactly as it was.
test('a % in a field does not hide later entries from the rules', () => {
  const zotero = '@misc{zot, url = {https://example.org/a%20b}, title={Z}}\n\n@misc{he2016, title={Deep Residual}}\n\n@misc{plain, title={P}}\n'
  assert.deepEqual(checkBib({ base: zotero, agent: zotero.replace('Deep Residual', 'Deep Residual Learning'), linkedKeys: ['he2016'] }), { ok: false, reason: 'bib-linked' })
  assert.deepEqual(checkBib({ base: zotero, agent: zotero.replace('@misc{he2016, title={Deep Residual}}\n', ''), linkedKeys: ['he2016'] }), { ok: false, reason: 'bib-linked' })
  assert.deepEqual(checkBib({ base: zotero, agent: zotero + '\n@misc{new2026, title={N}}\n', linkedKeys: [] }), { ok: false, reason: 'bib-added' })
  assert.deepEqual(checkBib({ base: zotero, agent: zotero.replace('title={P}', 'title={P}, year={2020}'), linkedKeys: ['he2016'] }), { ok: true })
})

test('an entry start off the line start is still an entry; a broken tail must stay as it was', () => {
  assert.deepEqual(checkBib({ base, agent: base.replace('\n\n@article{ren2015', ' @article{ren2015') + '@misc{new, note={50% more}}\n', linkedKeys: [] }), { ok: false, reason: 'bib-added' })
  const broken = '@misc{a, title={A}}\n\n@misc{bad, title={B}\n\n@misc{he2016, title={Deep Residual}}\n'
  assert.deepEqual(checkBib({ base: broken, agent: broken.replace('Deep Residual', 'Changed'), linkedKeys: ['he2016'] }), { ok: false, reason: 'unreadable' })
  assert.deepEqual(checkBib({ base: broken, agent: broken.replace('title={A}', 'title={A2}'), linkedKeys: ['he2016'] }), { ok: true }, 'a fix before the broken entry')
  assert.deepEqual(checkBib({ base: broken, agent: broken.replace('title={B}\n', 'title={B}}\n'), linkedKeys: ['he2016'] }), { ok: false, reason: 'unreadable' }, 'repairing the broken entry is left to the author')
  assert.deepEqual(checkBib({ base, agent: '@misc{x, title={' + 'y'.repeat(10) + '}}\n'.repeat(20_000), linkedKeys: [] }).ok, false, 'never throws on a huge file')
})

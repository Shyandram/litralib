// Overleaf's stock Material Symbols are drawn as the same Phosphor line glyphs as Writer's own chrome
// (docs/superpowers/specs/2026-11-10-writer-as-product-design.md, goal 7). The mapping lives in one file; every icon
// name the pinned Overleaf uses is mapped to a glyph that exists in the pinned Phosphor package; the icon component is
// patched once; and the browser-tab icons are LitraLib's, with the compile-status variants kept.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import iconsPatches, { brandCopies } from '../icons-patches.mjs'

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..')
const upstream = path.join(root, '../../../overleaf-writing-upstream')
const pin = JSON.parse(await fs.readFile(path.join(root, 'upstream.json'), 'utf8')).commit
const lines = async file => (await fs.readFile(path.join(here, 'fixtures', file), 'utf8')).split('\n').filter(Boolean)

test('every stock icon name maps to a Phosphor glyph that exists and is imported', async () => {
  const source = await fs.readFile(path.join(root, 'module/frontend/shell/stock-glyphs.jsx'), 'utf8')
  const imported = source.match(/import \{([^}]+)\} from '@phosphor-icons\/react'/)[1].split(',').map(name => name.trim()).filter(Boolean)
  const map = new Map([...source.match(/const glyphs = \{([^}]+)\}/)[1].matchAll(/(?:'([a-z_0-9]+)'|([a-z_0-9]+)): ([A-Za-z]+)/g)].map(m => [m[1] || m[2], m[3]]))
  const phosphor = new Set(await lines('phosphor-names.txt'))
  assert.deepEqual((await lines('overleaf-icon-names.txt')).filter(name => !map.has(name)), [], 'stock names with no glyph')
  assert.deepEqual([...new Set(map.values())].filter(name => !imported.includes(name)), [], 'glyphs used but not imported')
  assert.deepEqual(imported.filter(name => ![...map.values()].includes(name)), [], 'glyphs imported but not used')
  assert.deepEqual(imported.filter(name => !phosphor.has(name)), [], 'glyphs that Phosphor 2.1.7 does not have')
  assert.equal(new Set(imported).size, imported.length, 'no glyph imported twice')
})

test('the icon component is patched at exactly one place each, and falls back to the stock font', () => {
  const [file, replacements] = iconsPatches.find(([name]) => name.endsWith('/material-icon.tsx'))
  const original = execFileSync('git', ['show', `${pin}:${file}`], { cwd: upstream, encoding: 'utf8' })
  let patched = original
  for (const [before, after] of replacements) { assert.equal(patched.split(before).length, 2, before); patched = patched.replace(before, () => after) }
  assert.match(patched, /from '\.\.\/\.\.\/\.\.\/\.\.\/modules\/litralib\/frontend\/shell\/stock-glyphs'/)
  assert.match(patched, /\{Glyph \? <Glyph size="1em" weight="regular" \/> : type\}/)
  assert.match(patched, /lt-stock-glyph/)
})

test('prepare.mjs applies the icons patch, upgrades a checkout prepared without it, and copies the brand files', async () => {
  const prepare = await fs.readFile(path.join(root, 'prepare.mjs'), 'utf8')
  assert.match(prepare, /import iconsPatches, ?\{ ?brandCopies ?\} from '\.\/icons-patches\.mjs'/)
  assert.match(prepare, /\.\.\.iconsPatches,\n/)
  assert.match(prepare, /\.\.\.templatesPatches, \.\.\.iconsPatches, \.\.\.commentsPatches, \.\.\.gitPatches, \.\.\.phonePatches\]/)
  assert.match(prepare, /\.\.\.brandCopies,\n/)
})

test('the browser-tab icons are LitraLib files that replace each of Overleaf\'s, status variants included', async () => {
  const names = ['favicon.svg', 'favicon-compiled.svg', 'favicon-compiling.svg', 'favicon-error.svg', 'favicon-16x16.png', 'favicon-32x32.png', 'apple-touch-icon.png', 'favicon.ico', 'mask-favicon.svg']
  assert.deepEqual(brandCopies.slice(0, names.length).map(([from, to]) => [from, to]), names.map(name => ['brand/' + name, 'services/web/public/' + name]))
  const svg = name => fs.readFile(path.join(root, 'brand', name), 'utf8')
  const plain = await svg('favicon.svg')
  for (const name of names) {
    const bytes = await fs.readFile(path.join(root, 'brand', name))
    const theirs = execFileSync('git', ['show', `${pin}:services/web/public/${name}`], { cwd: upstream })
    assert.ok(bytes.length > 100 && !bytes.equals(theirs), name)
  }
  assert.match(plain, /aria-label="LitraLib Writer"/)
  const dot = text => text.match(/<circle[^>]*fill="(#[0-9a-f]{6})"[^>]*data-status/)?.[1]
  assert.equal(dot(plain), undefined)
  assert.deepEqual([dot(await svg('favicon-compiled.svg')), dot(await svg('favicon-compiling.svg')), dot(await svg('favicon-error.svg'))], ['#2e7d32', '#b26a00', '#c62828'])
  const png = await fs.readFile(path.join(root, 'brand/favicon-16x16.png'))
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [16, 16])
})

// No Overleaf mark in the interface: each of Overleaf's logo files that a page shows is replaced by a LitraLib one, and
// every copy lands on a file that exists at the pinned commit (an upstream rename fails here, not silently).
test('each Overleaf logo file is replaced by a LitraLib mark', async () => {
  const marks = brandCopies.filter(([, to]) => /ol-brand\/|shared\/svgs\//.test(to))
  const targets = marks.map(([, to]) => to.split('/').pop())
  for (const name of ['overleaf-o.svg', 'overleaf-o-grey.svg', 'overleaf-o-white.svg', 'overleaf-o-dark.svg', 'overleaf-white.svg', 'overleaf-green.svg', 'overleaf-a-ds-solution-mallard.svg', 'overleaf-a-ds-solution-mallard-dark.svg', 'overleaf-logo.svg', 'overleaf_og_logo.png'])
    assert.ok(targets.includes(name), name + ' is replaced')
  for (const [from, to] of marks) {
    const theirs = execFileSync('git', ['show', `${pin}:${to}`], { cwd: upstream })
    const ours = await fs.readFile(path.join(root, from))
    assert.ok(theirs.length > 0 && !ours.equals(theirs), to)
    if (from.endsWith('.svg')) assert.match(ours.toString('utf8'), /aria-label="LitraLib Writer"/, from)
  }
})

// The font icon was an inline box: Overleaf's padding added to it, and its line-height set how tall it stood. The
// swapped glyph keeps both (content-box; one line high, with 1em for browsers without the lh unit).
test('the swapped glyph keeps the stock icon box, its padding and its line height', async () => {
  const theme = await fs.readFile(path.join(root, 'module/frontend/shell/theme.scss'), 'utf8')
  assert.match(theme, /\.material-symbols\.lt-stock-glyph \{[^}]*box-sizing: content-box;[^}]*width: 1em;[^}]*height: 1em;\s*height: 1lh;/)
})

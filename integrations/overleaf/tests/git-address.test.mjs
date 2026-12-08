// Git addresses and branches: exactly GitHub over SSH (other GitHub forms rewritten) and Overleaf over HTTPS; a local
// file:// repository only inside the test root. Anything else is refused with one plain message. With GitHub switched
// off (github: false, production's default) every GitHub form is refused too, and the message names Overleaf only.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { cleanBranch, cleanToken, parseRemote, readRemote } from '../module/git/address.mjs'

const REFUSED = { status: 400, message: 'Use a GitHub or Overleaf repository address.' }
const OVERLEAF_ONLY = { status: 400, message: 'Use an Overleaf repository address: https://git.overleaf.com/<project id>.' }
const ID = '0123456789abcdef01234567'

test('GitHub: every accepted form becomes one SSH address', () => {
  const want = { host: 'github', url: 'ssh://git@github.com/octo-cat/my.repo_1.git', display: 'github.com/octo-cat/my.repo_1' }
  for (const text of ['git@github.com:octo-cat/my.repo_1', 'git@github.com:octo-cat/my.repo_1.git', 'ssh://git@github.com/octo-cat/my.repo_1', 'ssh://git@github.com/octo-cat/my.repo_1.git',
    'ssh://git@github.com/octo-cat/my.repo_1.git/', 'https://github.com/octo-cat/my.repo_1', 'https://github.com/octo-cat/my.repo_1.git', 'https://github.com/octo-cat/my.repo_1/', '  https://github.com/octo-cat/my.repo_1.git  '])
    assert.deepEqual(parseRemote(text), want, text)
  assert.deepEqual(parseRemote('git@github.com:a/b'), { host: 'github', url: 'ssh://git@github.com/a/b.git', display: 'github.com/a/b' })
  assert.equal(parseRemote('git@github.com:' + 'a'.repeat(39) + '/n').display, 'github.com/' + 'a'.repeat(39) + '/n')
  assert.equal(parseRemote('git@github.com:o/' + 'n'.repeat(100)).display, 'github.com/o/' + 'n'.repeat(100))
})

test('GitHub: bad owners, names and other shapes are refused', () => {
  for (const text of ['git@github.com:-o/n', 'git@github.com:' + 'a'.repeat(40) + '/n', 'git@github.com:o_x/n', 'git@github.com:o/.', 'git@github.com:o/..', 'git@github.com:o/.git',
    'git@github.com:o/' + 'n'.repeat(101), 'git@github.com:o/n/x', 'git@github.com:o', 'git@github.com:o/n m', 'git@github.com:o/n;x', 'http://github.com/o/n', 'https://github.com/o/n?x=1',
    'https://github.com/o/n#x', 'https://user:pw@github.com/o/n', 'ssh://git@github.com:22/o/n', 'ssh://root@github.com/o/n', 'git@github.com.evil.com:o/n', 'https://github.com.evil.com/o/n',
    'https://gist.github.com/o/n', 'git@gitlab.com:o/n', 'ext::sh -c touch% /tmp/x', '-uhelp', 'file:///tmp/x', '/tmp/x', '', 'https://github.com/o/n\nx', 'git@github.com:o/n\0'])
    assert.throws(() => parseRemote(text), REFUSED, JSON.stringify(text))
  for (const value of [undefined, null, 12, {}]) assert.throws(() => parseRemote(value), REFUSED)
})

test('Overleaf: git, project and git-page addresses become one HTTPS address', () => {
  const want = { host: 'overleaf', url: 'https://git.overleaf.com/' + ID, display: 'overleaf.com/' + ID }
  for (const text of ['https://git.overleaf.com/' + ID, 'https://git.overleaf.com/' + ID + '/', 'https://git@git.overleaf.com/' + ID, 'https://www.overleaf.com/project/' + ID, 'https://www.overleaf.com/git/' + ID])
    assert.deepEqual(parseRemote(text), want, text)
  for (const text of ['https://git.overleaf.com/' + ID.slice(1), 'https://git.overleaf.com/' + ID + 'a', 'https://git.overleaf.com/' + ID.replace('a', 'g'), 'http://git.overleaf.com/' + ID,
    'https://git:olp_secret@git.overleaf.com/' + ID, 'https://git.overleaf.com/' + ID + '/x', 'https://overleaf.com/project/' + ID, 'https://www.overleaf.com/read/' + ID, 'git@git.overleaf.com:' + ID])
    assert.throws(() => parseRemote(text), REFUSED, text)
})

test('GitHub off: every GitHub form is refused, and every refusal names Overleaf only', async () => {
  const off = { github: false }
  for (const text of ['git@github.com:octo-cat/my.repo_1', 'git@github.com:octo-cat/my.repo_1.git', 'ssh://git@github.com/octo-cat/my.repo_1', 'ssh://git@github.com/octo-cat/my.repo_1.git/',
    'https://github.com/octo-cat/my.repo_1', 'https://github.com/octo-cat/my.repo_1.git', '  https://github.com/octo-cat/my.repo_1/  ', 'git@github.com:a/b',
    // Malformed GitHub forms, other hosts and garbage: the same Overleaf sentence.
    'git@github.com:-o/n', 'git@github.com:o/..', 'https://github.com/o/n?x=1', 'git@gitlab.com:o/n', 'https://gitlab.com/o/n', 'ext::sh -c touch% /tmp/x', '', 'file:///tmp/x', '/tmp/x'])
    assert.throws(() => parseRemote(text, off), OVERLEAF_ONLY, JSON.stringify(text))
  for (const value of [undefined, null, 12, {}]) assert.throws(() => parseRemote(value, off), OVERLEAF_ONLY)
  // Overleaf addresses are as before.
  for (const text of ['https://git.overleaf.com/' + ID, 'https://git@git.overleaf.com/' + ID, 'https://www.overleaf.com/project/' + ID, 'https://www.overleaf.com/git/' + ID])
    assert.deepEqual(parseRemote(text, off), { host: 'overleaf', url: 'https://git.overleaf.com/' + ID, display: 'overleaf.com/' + ID }, text)
  // The test transport too, inside the test root only.
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'git-address-off-'))
  try {
    await fs.mkdir(path.join(root, 'repo.git'))
    const real = await fs.realpath(path.join(root, 'repo.git'))
    assert.deepEqual(parseRemote('file://' + path.join(root, 'repo.git'), { testRoot: root, github: false }), { host: 'test', url: 'file://' + real, display: 'test/repo.git' })
    assert.throws(() => parseRemote('file://' + root, { testRoot: root, github: false }), OVERLEAF_ONLY)
    assert.throws(() => parseRemote('file://' + path.join(root, 'repo.git'), off), OVERLEAF_ONLY)
  } finally { await fs.rm(root, { recursive: true, force: true }) }
  // github: true (the default) keeps both hosts.
  assert.equal(parseRemote('git@github.com:a/b', { github: true }).host, 'github')
})

test('test transport: only file:// inside the test root, and only when a test root is given', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'git-address-'))
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'git-address-out-'))
  try {
    await fs.mkdir(path.join(root, 'repo.git'))
    await fs.symlink(outside, path.join(root, 'escape'))
    const real = await fs.realpath(path.join(root, 'repo.git'))
    assert.deepEqual(parseRemote('file://' + path.join(root, 'repo.git'), { testRoot: root }), { host: 'test', url: 'file://' + real, display: 'test/repo.git' })
    assert.throws(() => parseRemote('file://' + path.join(root, 'repo.git')), REFUSED)
    for (const text of ['file://' + outside, 'file://' + path.join(root, 'escape'), 'file://' + path.join(root, 'repo.git', '..', '..'), 'file://' + root, 'file://relative/x', 'file://' + path.join(root, 'missing')])
      assert.throws(() => parseRemote(text, { testRoot: root }), REFUSED, text)
  } finally {
    await fs.rm(root, { recursive: true, force: true })
    await fs.rm(outside, { recursive: true, force: true })
  }
})

test('branches: empty means the default; git-unsafe names are refused', () => {
  assert.equal(cleanBranch(''), '')
  assert.equal(cleanBranch(undefined), '')
  assert.equal(cleanBranch(null), '')
  assert.equal(cleanBranch('  main  '), 'main')
  for (const name of ['main', 'feature/x-1', 'v1.2_rc', 'a'.repeat(200), 'Release/2026.11']) assert.equal(cleanBranch(name), name)
  for (const name of ['-x', '.hidden', '/a', 'a..b', 'a//b', 'a@{1}', 'a/', 'a.lock', 'a.', 'a b', 'a~1', 'a^', 'a:b', 'a?', 'a*', 'a[', 'a\\b', 'a'.repeat(201), 'a\nb', 12])
    assert.throws(() => cleanBranch(name), { status: 400, message: 'This branch name cannot be used.' }, JSON.stringify(name))
})

test('Overleaf tokens: trimmed, 16 to 256 URL-safe characters', () => {
  assert.equal(cleanToken('  olp_abcdefghijklmnop0123  '), 'olp_abcdefghijklmnop0123')
  assert.equal(cleanToken('a'.repeat(16)), 'a'.repeat(16))
  assert.equal(cleanToken('a'.repeat(256)), 'a'.repeat(256))
  for (const value of ['a'.repeat(15), 'a'.repeat(257), 'olp_abc def ghi jkl mno', 'olp_abcdefghijklmnop:x', 'olp_abcdefgh\nijklmnop', '', undefined, 5])
    assert.throws(() => cleanToken(value), { status: 400, message: 'This does not look like an Overleaf git token.' }, JSON.stringify(value))
})

const LINE = { status: 400, message: 'Paste the address or the git clone line from Overleaf.' }
test('a pasted git clone line is an address: readRemote gives the line\'s folder name and branch; parseRemote the address', async () => {
  const want = { host: 'overleaf', url: 'https://git.overleaf.com/' + ID, display: 'overleaf.com/' + ID }
  for (const options of [{}, { github: false }]) {
    assert.deepEqual(parseRemote(`git clone https://git@git.overleaf.com/${ID}`, options), want)
    assert.deepEqual(readRemote(`git clone -b draft/v2 https://git@git.overleaf.com/${ID} "My paper"`, options), { target: want, name: 'My paper', branch: 'draft/v2' })
    assert.deepEqual(readRemote(`  git clone https://git.overleaf.com/${ID}  `, options), { target: want, name: '', branch: '' })
    // A plain address: no name or branch from it.
    assert.deepEqual(readRemote('https://www.overleaf.com/git/' + ID, options), { target: want, name: '', branch: '' })
    assert.deepEqual(readRemote(`https://ana.lee@www.overleaf.com/project/${ID}`, options), { target: want, name: '', branch: '' })
    // A line that is not one Writer reads: one sentence, whatever the host setting; never run.
    for (const text of [`git clone https://git@git.overleaf.com/${ID}; rm -rf ~`, `git clone https://git@git.overleaf.com/${ID} $(id)`, `git clone --upload-pack=x https://git@git.overleaf.com/${ID}`,
      'git clone git@github.com:o/n.git', 'git clone', 'git  pull x', `git\tclone https://git@git.overleaf.com/${ID} a b`, 'git clone file:///tmp/x.git'])
      assert.throws(() => parseRemote(text, options), LINE, JSON.stringify(text))
  }
  // Not a line: the address sentences as before.
  assert.throws(() => parseRemote('gitlab.com/o/n'), REFUSED)
  assert.throws(() => parseRemote('git@gitlab.com:o/n'), REFUSED)
  // The test transport stays an address (a line naming it is refused).
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'git-address-line-'))
  try {
    await fs.mkdir(path.join(root, 'repo.git'))
    assert.equal(readRemote('file://' + path.join(root, 'repo.git'), { testRoot: root }).target.host, 'test')
    assert.throws(() => parseRemote('git clone file://' + path.join(root, 'repo.git'), { testRoot: root }), LINE)
  } finally { await fs.rm(root, { recursive: true, force: true }) }
})

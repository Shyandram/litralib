// The sync engine against local bare repositories: clone keeps folders and skips links, submodules and large files;
// a sync commits Writer's files on a local branch, lets git's three-way merge join the repository's branch, pushes
// without force, and reports what Writer must write. Paths Writer never held stay in the repository untouched.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createGit } from '../module/git/run.mjs'
import { createSync } from '../module/git/sync.mjs'

const AUTHOR = { name: 'Writer Person', email: 'writer@example.com' }
const BODY = ['\\section{One}', 'line two', 'line three', 'line four', 'line five', 'line six', 'line seven', 'line eight', ''].join('\n')
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3, 4])

async function setup({ files = {}, links = {}, submodules = [], limits, gitPath } = {}) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'git-sync-'))
  const root = path.join(tmp, 'root'), bare = path.join(root, 'repo.git'), work = path.join(tmp, 'work'), home = path.join(tmp, 'home')
  await fs.mkdir(root); await fs.mkdir(home)
  const env = { PATH: '/usr/bin:/bin', HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', LC_ALL: 'C' }
  const sh = (cwd, ...args) => execFileSync('/usr/bin/git', ['-c', 'user.name=Repo Person', '-c', 'user.email=repo@example.com', '-c', 'init.defaultBranch=main', '-c', 'protocol.file.allow=always', ...args], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
  sh(root, 'init', '-q', '--bare', bare)
  sh(tmp, 'clone', '-q', 'file://' + bare, work)
  // One commit on the repository's main branch, made by someone else.
  async function commit(change = {}, { linkMap = {}, gitlinks = [], remove = [], message = 'repository change' } = {}) {
    for (const [name, content] of Object.entries(change)) { await fs.mkdir(path.dirname(path.join(work, name)), { recursive: true }); await fs.writeFile(path.join(work, name), content) }
    for (const [name, target] of Object.entries(linkMap)) await fs.symlink(target, path.join(work, name))
    for (const name of remove) sh(work, 'rm', '-q', '--', name)
    const names = [...Object.keys(change), ...Object.keys(linkMap)]
    if (names.length) sh(work, 'add', '--', ...names)
    for (const name of gitlinks) sh(work, 'update-index', '--add', '--cacheinfo', '160000,' + 'a'.repeat(40) + ',' + name)
    sh(work, 'commit', '-q', '-m', message)
    sh(work, 'push', '-q', 'origin', 'HEAD:main')
    return tip()
  }
  const tip = (ref = 'main') => sh(bare, 'rev-parse', ref).toString().trim()
  const show = (name, ref = 'main') => sh(bare, 'show', ref + ':' + name)
  const modes = (ref = 'main') => Object.fromEntries(sh(bare, 'ls-tree', '-r', '-z', ref).toString().split('\0').filter(Boolean).map(line => { const [meta, name] = line.split('\t'); return [name, meta.split(' ')[0]] }))
  if (Object.keys(files).length || Object.keys(links).length || submodules.length) await commit(files, { linkMap: links, gitlinks: submodules, message: 'first' })
  const git = createGit({ gitPath, tempRoot: path.join(tmp, 'run'), testRoot: root })
  const sync = createSync({ git, ...(limits ? { limits } : {}) })
  const dir = path.join(tmp, 'data', 'copy'), scratch = path.join(tmp, 'scratch')
  // Writer's side: a map of path -> bytes, written to a scratch directory for each sync.
  let n = 0
  async function snapshot(writer) {
    await fs.rm(scratch, { recursive: true, force: true }); await fs.mkdir(scratch, { recursive: true })
    const list = []
    for (const [name, content] of writer) { const absolute = path.join(scratch, String(n++)); await fs.writeFile(absolute, content); list.push({ path: name, absolute }) }
    return list
  }
  const run = async (writer, options = {}) => sync.sync({ dir, url: 'file://' + bare, branch: 'main', credential: null, writer: await snapshot(writer), author: AUTHOR, message: 'Update from Writer', ...options })
  const replace = async (writer, options = {}) => sync.replace({ dir, url: 'file://' + bare, branch: 'main', credential: null, writer: await snapshot(writer), author: AUTHOR, ...options })
  // What the caller does after a sync: write every change into Writer (except kept ones), then settle.
  async function apply(writer, result, kept = []) {
    for (const change of result.changes) if (!kept.includes(change.path)) { if (change.action === 'write') writer.set(change.path, await fs.readFile(change.absolute)); else writer.delete(change.path) }
    await sync.settle({ dir, held: [...writer.keys()], kept })
  }
  async function cloned() {
    const result = await sync.clone({ dir, url: 'file://' + bare, branch: '', credential: null })
    const writer = new Map()
    for (const file of result.files) writer.set(file.path, await fs.readFile(file.absolute))
    await sync.settle({ dir, held: [...writer.keys()], kept: [] })
    return { result, writer }
  }
  const status = () => execFileSync('/usr/bin/git', ['-c', 'core.symlinks=false', 'status', '--porcelain'], { cwd: dir, env }).toString()
  return { tmp, root, bare, work, env, sh, commit, tip, show, modes, git, sync, dir, run, replace, apply, cloned, status, done: () => fs.rm(tmp, { recursive: true, force: true }) }
}

test('clone: the tree with its folders; a symlink and a submodule are skipped and listed, never followed', async () => {
  const s = await setup({ files: { 'main.tex': '\\input{sec/intro}\n', 'sec/intro.tex': 'Intro\n', 'fig/a.png': PNG, 'odd\nname.tex': 'odd\n' }, links: { 'link.tex': '/etc/passwd' }, submodules: ['sub'] })
  try {
    const result = await s.sync.clone({ dir: s.dir, url: 'file://' + s.bare, branch: '', credential: null })
    assert.equal(result.branch, 'main')
    assert.equal(result.commit, s.tip())
    assert.deepEqual(result.files.map(file => [file.path, file.bytes, file.absolute]), [['fig/a.png', PNG.length, path.join(s.dir, 'fig/a.png')], ['main.tex', 18, path.join(s.dir, 'main.tex')], ['sec/intro.tex', 6, path.join(s.dir, 'sec/intro.tex')]])
    assert.deepEqual(await fs.readFile(result.files[0].absolute), PNG)
    assert.deepEqual(result.skipped, [{ path: 'link.tex', reason: 'link' }, { path: 'odd\nname.tex', reason: 'name' }, { path: 'sub', reason: 'submodule' }])
    assert.ok(!(await fs.lstat(path.join(s.dir, 'link.tex'))).isSymbolicLink())
    assert.equal(execFileSync('/usr/bin/git', ['symbolic-ref', '--short', 'HEAD'], { cwd: s.dir, env: s.env }).toString().trim(), 'writer')
    assert.equal(s.status(), '')
  } finally { await s.done() }
})

test('clone: an empty repository, a branch it does not have, and the size limits', async () => {
  const empty = await setup()
  try {
    assert.deepEqual(await empty.sync.clone({ dir: empty.dir, url: 'file://' + empty.bare, branch: '', credential: null }), { branch: 'main', commit: null, files: [], skipped: [] })
    await fs.rm(empty.dir, { recursive: true })
    assert.deepEqual(await empty.sync.clone({ dir: empty.dir, url: 'file://' + empty.bare, branch: 'dev', credential: null }), { branch: 'dev', commit: null, files: [], skipped: [] })
  } finally { await empty.done() }
  const s = await setup({ files: { 'a.tex': 'a\n', 'b.tex': 'b\n', 'c.tex': 'c\n' } })
  try {
    await assert.rejects(s.sync.clone({ dir: s.dir, url: 'file://' + s.bare, branch: 'dev', credential: null }), { status: 400, message: 'This branch is not in the repository.' })
    await assert.rejects(fs.access(s.dir))
    await assert.rejects(createSync({ git: s.git, limits: { bytes: 300 << 20, files: 2, fileBytes: 50 << 20 } }).clone({ dir: s.dir, url: 'file://' + s.bare, branch: '', credential: null }), { status: 400 })
    await assert.rejects(fs.access(s.dir))
    await assert.rejects(createSync({ git: s.git, limits: { bytes: 4, files: 2000, fileBytes: 50 << 20 } }).clone({ dir: s.dir, url: 'file://' + s.bare, branch: '', credential: null }), { status: 400 })
    await assert.rejects(fs.access(s.dir))
  } finally { await s.done() }
})

test('clone: a default branch whose name Writer cannot use is refused at once, never stored', async () => {
  const s = await setup({ files: { 'main.tex': 'main\n' } })
  try {
    s.sh(s.bare, 'branch', 'main+x', 'main')
    s.sh(s.bare, 'symbolic-ref', 'HEAD', 'refs/heads/main+x')
    await assert.rejects(s.sync.clone({ dir: s.dir, url: 'file://' + s.bare, branch: '', credential: null }), { status: 400, message: 'This repository\'s default branch name cannot be used in Writer. Choose a branch.' })
    await assert.rejects(fs.access(s.dir))
    assert.equal((await s.sync.clone({ dir: s.dir, url: 'file://' + s.bare, branch: 'main', credential: null })).branch, 'main')
  } finally { await s.done() }
})

test('repository changed only: one write; Writer changed only and push: the remote tip has it, by the author, with the message', async () => {
  const s = await setup({ files: { 'main.tex': 'main\n', 'sec/intro.tex': 'Intro\n', 'data/big.bin': Buffer.alloc(3000, 7) }, links: { 'link.tex': 'main.tex' }, limits: { bytes: 300 << 20, files: 2000, fileBytes: 2000 } })
  try {
    const { result, writer } = await s.cloned()
    assert.deepEqual(result.skipped, [{ path: 'data/big.bin', reason: 'too large' }, { path: 'link.tex', reason: 'link' }])
    await s.commit({ 'sec/intro.tex': 'Intro, revised\n' })
    const pulled = await s.run(writer)
    assert.equal(pulled.status, 'done')
    assert.equal(pulled.pushed, false)
    assert.deepEqual(pulled.changes.map(change => [change.path, change.action]), [['sec/intro.tex', 'write']])
    assert.equal(await fs.readFile(pulled.changes[0].absolute, 'utf8'), 'Intro, revised\n')
    assert.deepEqual(pulled.conflicts, [])
    await s.apply(writer, pulled)
    assert.equal((await s.run(writer)).status, 'up-to-date')
    const repositoryTip = s.tip()
    writer.set('main.tex', Buffer.from('main, edited in Writer\n'))
    const outside = path.join(s.tmp, 'data', 'escape.tex')
    for (const name of ['../escape.tex', '.git/config', 'sub/.GIT/x', 'a//b', 'link.tex']) writer.set(name, Buffer.from('nope\n'))
    const pushed = await s.run(writer, { push: true, message: 'Edit main' })
    assert.equal(pushed.status, 'done')
    assert.equal(pushed.pushed, true)
    assert.deepEqual(pushed.changes, [])
    assert.deepEqual(pushed.skipped.filter(item => item.reason !== 'too large').sort((a, b) => a.path < b.path ? -1 : 1),
      [{ path: '../escape.tex', reason: 'name' }, { path: '.git/config', reason: 'name' }, { path: 'a//b', reason: 'name' }, { path: 'link.tex', reason: 'link' }, { path: 'sub/.GIT/x', reason: 'name' }])
    await assert.rejects(fs.access(outside))
    assert.equal(s.tip(), pushed.after)
    assert.equal(s.sh(s.bare, 'log', '-1', '--format=%an|%ae|%cn|%s', 'main').toString().trim(), 'Writer Person|writer@example.com|Writer Person|Edit main')
    assert.equal(s.sh(s.bare, 'rev-parse', 'main^').toString().trim(), repositoryTip)
    assert.equal(s.show('main.tex').toString(), 'main, edited in Writer\n')
    const modes = s.modes()
    assert.equal(modes['link.tex'], '120000')
    assert.equal(s.show('link.tex').toString(), 'main.tex')
    assert.deepEqual(s.show('data/big.bin'), Buffer.alloc(3000, 7))
    assert.deepEqual(Object.keys(modes).sort(), ['data/big.bin', 'link.tex', 'main.tex', 'sec/intro.tex'])
    assert.equal(s.status(), '')
  } finally { await s.done() }
})

test('Writer deleted a held file: the push deletes it; files Writer never held and look-alike names stay', async () => {
  const s = await setup({ files: { 'a.tex': 'a\n', '[a].tex': 'bracket\n', 'gone.tex': 'gone\n', 'big.bin': Buffer.alloc(3000, 1), 'odd\nname.tex': 'odd\n' }, links: { 'l.tex': 'a.tex' }, submodules: ['sub'], limits: { bytes: 300 << 20, files: 2000, fileBytes: 2000 } })
  try {
    const { writer } = await s.cloned()
    writer.delete('[a].tex'); writer.delete('gone.tex')
    const result = await s.run(writer, { push: true })
    assert.equal(result.status, 'done')
    assert.deepEqual(Object.keys(s.modes()).sort(), ['a.tex', 'big.bin', 'l.tex', 'odd\nname.tex', 'sub'])
    assert.equal(s.show('a.tex').toString(), 'a\n')
  } finally { await s.done() }
})

test('both sides changed different lines of one file: merged text in changes and in the pushed tree', async () => {
  const s = await setup({ files: { 'body.tex': BODY } })
  try {
    const { writer } = await s.cloned()
    await s.commit({ 'body.tex': BODY.replace('line seven', 'line seven (repository)') })
    writer.set('body.tex', Buffer.from(BODY.replace('\\section{One}', '\\section{One, Writer}')))
    const result = await s.run(writer, { push: true })
    assert.equal(result.status, 'done')
    const merged = BODY.replace('\\section{One}', '\\section{One, Writer}').replace('line seven', 'line seven (repository)')
    assert.deepEqual(result.changes.map(change => [change.path, change.action]), [['body.tex', 'write']])
    assert.equal(await fs.readFile(result.changes[0].absolute, 'utf8'), merged)
    assert.equal(s.show('body.tex').toString(), merged)
    assert.equal(s.tip(), result.after)
  } finally { await s.done() }
})

test('both sides changed the same line: conflict, nothing pushed, clean copy; then either choice gives its text', async () => {
  for (const prefer of ['writer', 'repository']) {
    const s = await setup({ files: { 'body.tex': BODY, 'other.tex': 'other\n', 'drop.tex': 'drop\n' } })
    try {
      const { writer } = await s.cloned()
      const before = await s.commit({ 'body.tex': BODY.replace('line two', 'line two (repository)'), 'drop.tex': 'drop, edited in the repository\n' })
      writer.set('body.tex', Buffer.from(BODY.replace('line two', 'line two (Writer)')))
      writer.set('other.tex', Buffer.from('other, Writer\n'))
      writer.delete('drop.tex')
      writer.set('brief.tex', Buffer.from('added, then deleted before the next sync\n'))
      const conflict = await s.run(writer, { push: true })
      assert.equal(conflict.status, 'conflict')
      assert.deepEqual(conflict.conflicts.sort(), ['body.tex', 'drop.tex'])
      assert.deepEqual(conflict.changes, [])
      assert.equal(conflict.pushed, false)
      assert.equal(s.tip(), before)
      assert.equal(s.status(), '')
      writer.delete('brief.tex')
      const result = await s.run(writer, { push: true, prefer })
      assert.equal(result.status, 'done', prefer)
      assert.equal(result.pushed, true)
      assert.equal(s.show('other.tex').toString(), 'other, Writer\n')
      assert.ok(!('brief.tex' in s.modes()))
      if (prefer === 'writer') {
        assert.deepEqual(result.changes, [])
        assert.equal(s.show('body.tex').toString(), BODY.replace('line two', 'line two (Writer)'))
        assert.ok(!('drop.tex' in s.modes()))
      } else {
        assert.deepEqual(result.changes.map(change => [change.path, change.action]).sort(), [['body.tex', 'write'], ['drop.tex', 'write']])
        assert.equal(s.show('body.tex').toString(), BODY.replace('line two', 'line two (repository)'))
        assert.equal(s.show('drop.tex').toString(), 'drop, edited in the repository\n')
      }
      assert.equal(s.status(), '')
    } finally { await s.done() }
  }
})

// The mixed set of conflicts: a text conflict with clean parts on both sides, an add/add with no base, a binary file,
// Writer deleting what the repository edited, and the repository deleting what Writer edited.
const TWO = { writer: BODY.replace('line two', 'line two (Writer)').replace('line eight', 'line eight (Writer)'), repository: BODY.replace('line two', 'line two (repository)').replace('line five', 'line five (repository)') }
async function mixedConflict(gitPath) {
  const s = await setup({ files: { 'body.tex': BODY, 'fig/a.png': PNG, 'drop.tex': 'drop\n', 'keep.tex': 'keep\n', 'same.tex': 'same\n' }, gitPath })
  const { writer } = await s.cloned()
  await s.commit({ 'body.tex': TWO.repository, 'new.tex': 'new, repository\n', 'fig/a.png': Buffer.concat([PNG, Buffer.from([0, 9])]), 'drop.tex': 'drop, edited in the repository\n', 'later.tex': 'later\n' }, { remove: ['keep.tex'] })
  writer.set('body.tex', Buffer.from(TWO.writer))
  writer.set('new.tex', Buffer.from('new, Writer\n'))
  writer.set('fig/a.png', Buffer.concat([PNG, Buffer.from([0, 8])]))
  writer.delete('drop.tex')
  writer.set('keep.tex', Buffer.from('keep, edited in Writer\n'))
  writer.set('mine.tex', Buffer.from('mine\n'))
  return { s, writer }
}
const CONFLICTED = ['body.tex', 'drop.tex', 'fig/a.png', 'keep.tex', 'new.tex']
const copyHead = s => execFileSync('/usr/bin/git', ['rev-parse', 'HEAD'], { cwd: s.dir, env: s.env }).toString().trim()
const treeOf = (s, ref = 'main') => s.sh(s.bare, 'rev-parse', ref + '^{tree}').toString().trim()

test('per-file choice: each conflicted file takes exactly its chosen side; the cleanly merged parts of both stay', async () => {
  const { s, writer } = await mixedConflict()
  try {
    const conflict = await s.run(writer, { push: true })
    assert.equal(conflict.status, 'conflict')
    assert.deepEqual(conflict.conflicts, CONFLICTED)
    const choice = { 'body.tex': 'writer', 'new.tex': 'repository', 'fig/a.png': 'repository', 'drop.tex': 'writer', 'keep.tex': 'repository', 'not-in-conflict.tex': 'writer' }
    const result = await s.run(writer, { push: true, prefer: choice })
    assert.equal(result.status, 'done', JSON.stringify(result.conflicts))
    assert.equal(result.pushed, true)
    assert.equal(s.tip(), result.after)
    // body.tex: Writer's side of the conflicting line, and both sides' clean changes.
    assert.equal(s.show('body.tex').toString(), TWO.writer.replace('line five', 'line five (repository)'))
    assert.equal(s.show('new.tex').toString(), 'new, repository\n')
    assert.deepEqual(s.show('fig/a.png'), Buffer.concat([PNG, Buffer.from([0, 9])]))
    const modes = s.modes()
    assert.ok(!('drop.tex' in modes), 'Writer deleted drop.tex and that side was chosen')
    assert.ok(!('keep.tex' in modes), 'the repository deleted keep.tex and that side was chosen')
    assert.equal(s.show('mine.tex').toString(), 'mine\n'); assert.equal(s.show('later.tex').toString(), 'later\n'); assert.equal(s.show('same.tex').toString(), 'same\n')
    assert.equal(s.sh(s.bare, 'rev-list', '--parents', '-1', 'main').toString().trim().split(' ').length, 3, 'a merge commit')
    // What Writer must write: the repository's sides and the clean changes, nothing else.
    const changes = Object.fromEntries(await Promise.all(result.changes.map(async change => [change.path, change.action === 'write' ? (await fs.readFile(change.absolute)).toString('latin1') : 'deleted'])))
    assert.deepEqual(changes, { 'body.tex': TWO.writer.replace('line five', 'line five (repository)'), 'fig/a.png': Buffer.concat([PNG, Buffer.from([0, 9])]).toString('latin1'), 'keep.tex': 'deleted', 'later.tex': 'later\n', 'new.tex': 'new, repository\n' })
    assert.equal(s.status(), '')
    await s.apply(writer, result)
    assert.equal((await s.run(writer)).status, 'up-to-date')
  } finally { await s.done() }
})

test('per-file choice with one side for every file is exactly git\'s -X ours / -X theirs', async () => {
  for (const side of ['writer', 'repository']) {
    const trees = [], changes = []
    for (const prefer of [side, Object.fromEntries(CONFLICTED.map(name => [name, side]))]) {
      const { s, writer } = await mixedConflict()
      try {
        assert.equal((await s.run(writer, { push: true })).status, 'conflict')
        const result = await s.run(writer, { push: true, prefer })
        assert.equal(result.status, 'done', side + ' ' + JSON.stringify(result.conflicts))
        assert.equal(result.pushed, true)
        trees.push(treeOf(s))
        changes.push(await Promise.all(result.changes.map(async change => [change.path, change.action, change.action === 'write' ? (await fs.readFile(change.absolute)).toString('hex') : null])))
        assert.equal(s.status(), '')
      } finally { await s.done() }
    }
    assert.equal(trees[1], trees[0], side)
    assert.deepEqual(changes[1], changes[0], side)
  }
})

test('per-file choice: a conflicted file the choice does not mention is a conflict again, listed alone, nothing changed', async () => {
  const { s, writer } = await mixedConflict()
  try {
    const first = await s.run(writer, { push: true })
    assert.deepEqual(first.conflicts, CONFLICTED)
    const tip = s.tip(), head = copyHead(s)
    const partial = Object.fromEntries(CONFLICTED.filter(name => name !== 'keep.tex').map(name => [name, 'writer']))
    const again = await s.run(writer, { push: true, prefer: partial })
    assert.equal(again.status, 'conflict')
    assert.deepEqual(again.conflicts, ['keep.tex'])
    assert.deepEqual(again.changes, [])
    assert.equal(again.pushed, false)
    assert.equal(s.tip(), tip)
    assert.equal(copyHead(s), head)
    assert.equal(s.status(), '')
    // An empty choice: every conflicted file again.
    assert.deepEqual((await s.run(writer, { push: true, prefer: {} })).conflicts, CONFLICTED)
    assert.equal(s.tip(), tip)
    const done = await s.run(writer, { push: true, prefer: { ...partial, 'keep.tex': 'writer' } })
    assert.equal(done.status, 'done')
    assert.equal(s.show('keep.tex').toString(), 'keep, edited in Writer\n')
    assert.equal(s.show('body.tex').toString(), TWO.writer.replace('line five', 'line five (repository)'))
    // A choice the engine cannot read is refused before anything runs.
    for (const prefer of [{ 'a.tex': 'mine' }, ['writer'], { '../x': 'writer' }, 7]) await assert.rejects(s.run(writer, { prefer }), { status: 400 }, JSON.stringify(prefer))
  } finally { await s.done() }
})

// One rename seen differently on each side: the repository renames a.tex to c.tex, Writer deletes a.tex and adds b.tex
// with the same text. git's rename detection links the three paths into one conflict; t.tex is a conflict of its own.
const LONG = Array.from({ length: 40 }, (_, at) => 'line ' + at).join('\n') + '\n'
async function renameConflict() {
  const s = await setup({ files: { 'a.tex': LONG, 't.tex': BODY } })
  const { writer } = await s.cloned()
  s.sh(s.work, 'mv', 'a.tex', 'c.tex')
  await s.commit({ 't.tex': BODY.replace('line two', 'line two (repository)') })
  writer.delete('a.tex'); writer.set('b.tex', Buffer.from(LONG)); writer.set('t.tex', Buffer.from(BODY.replace('line two', 'line two (Writer)')))
  return { s, writer }
}
const paths = s => s.sh(s.bare, 'ls-tree', '-r', '--name-only', 'main').toString().trim().split('\n').sort()

test('paths of one conflict are a group: a choice that splits it is refused with the groups, nothing changed', async () => {
  const { s, writer } = await renameConflict()
  try {
    const first = await s.run(writer, { push: true })
    assert.equal(first.status, 'conflict')
    assert.deepEqual(first.conflicts, ['a.tex', 'b.tex', 'c.tex', 't.tex'], 'the flat list stays as it was')
    assert.deepEqual(first.groups, [['a.tex', 'b.tex', 'c.tex']])
    const tip = s.tip(), head = copyHead(s)
    for (const prefer of [{ 'a.tex': 'writer', 'b.tex': 'repository', 'c.tex': 'writer', 't.tex': 'writer' }, { 'a.tex': 'repository', 'b.tex': 'writer', 'c.tex': 'repository', 't.tex': 'repository' }]) {
      const split = await s.run(writer, { push: true, prefer })
      assert.equal(split.status, 'conflict', JSON.stringify(prefer))
      assert.deepEqual(split.conflicts, ['a.tex', 'b.tex', 'c.tex', 't.tex'])
      assert.deepEqual(split.groups, [['a.tex', 'b.tex', 'c.tex']])
      assert.deepEqual(split.changes, []); assert.equal(split.pushed, false)
      assert.equal(s.tip(), tip); assert.equal(copyHead(s), head); assert.equal(s.status(), '')
    }
  } finally { await s.done() }
})

test('one side for a whole group keeps the renamed file exactly once, whatever the other conflicts take', async () => {
  for (const [group, other, expected, changed] of [['writer', 'repository', ['b.tex', 't.tex'], ['write:t.tex']], ['repository', 'writer', ['c.tex', 't.tex'], ['delete:b.tex', 'write:c.tex']]]) {
    const { s, writer } = await renameConflict()
    try {
      assert.equal((await s.run(writer, { push: true })).status, 'conflict')
      const result = await s.run(writer, { push: true, prefer: { 'a.tex': group, 'b.tex': group, 'c.tex': group, 't.tex': other } })
      assert.equal(result.status, 'done', JSON.stringify(result))
      assert.equal(result.pushed, true)
      assert.deepEqual(paths(s), expected, group)
      assert.equal(s.show(expected[0]).toString(), LONG)
      assert.equal(s.show('t.tex').toString(), BODY.replace('line two', other === 'writer' ? 'line two (Writer)' : 'line two (repository)'))
      assert.deepEqual(result.changes.map(change => change.action + ':' + change.path), changed)
      assert.equal(s.status(), '')
      await s.apply(writer, result)
      assert.deepEqual([...writer.keys()].sort(), expected)
      assert.equal((await s.run(writer, { push: true })).status, 'up-to-date')
    } finally { await s.done() }
  }
  // The same with one side for every file (the string form).
  for (const [side, expected] of [['writer', ['b.tex', 't.tex']], ['repository', ['c.tex', 't.tex']]]) {
    const { s, writer } = await renameConflict()
    try {
      assert.equal((await s.run(writer, { push: true })).status, 'conflict')
      const result = await s.run(writer, { push: true, prefer: side })
      assert.equal(result.status, 'done', side)
      assert.deepEqual(paths(s), expected, side)
    } finally { await s.done() }
  }
})

test('a file on one side where the other has a folder: one group under real names, resolved as a whole, no made-up name', async () => {
  // writerFile: Writer has the file fig, the repository the folder fig/; otherwise the other way round.
  for (const writerFile of [true, false]) {
    for (const side of ['writer', 'repository', 'per file']) {
      const s = await setup({ files: { 'main.tex': 'main\n' } })
      try {
        const { writer } = await s.cloned()
        if (writerFile) { await s.commit({ 'fig/x.png': PNG, 'fig/y.tex': 'y\n' }); writer.set('fig', Buffer.from('a file named fig\n')) }
        else { await s.commit({ 'fig': 'the repository\'s file fig\n' }); writer.set('fig/x.tex', Buffer.from('x\n')); writer.set('fig/y.tex', Buffer.from('y\n')) }
        const folder = writerFile ? ['fig/x.png', 'fig/y.tex'] : ['fig/x.tex', 'fig/y.tex']
        const first = await s.run(writer, { push: true })
        assert.equal(first.status, 'conflict')
        assert.deepEqual(first.conflicts, ['fig', ...folder])
        assert.deepEqual(first.groups, [['fig', ...folder]])
        const chosen = side === 'per file' ? 'writer' : side
        const result = await s.run(writer, { push: true, prefer: side === 'per file' ? Object.fromEntries(first.conflicts.map(name => [name, 'writer'])) : side })
        assert.equal(result.status, 'done', JSON.stringify(result))
        assert.equal(result.pushed, true)
        const writerSide = writerFile ? ['fig'] : folder, repositorySide = writerFile ? folder : ['fig']
        assert.deepEqual(paths(s), ['main.tex', ...(chosen === 'writer' ? writerSide : repositorySide)].sort(), `${writerFile} ${side}`)
        assert.ok(!paths(s).some(name => name.includes('~')), 'no made-up name is pushed')
        assert.deepEqual(result.changes.map(change => change.action + ':' + change.path).sort(), chosen === 'writer' ? [] : [...writerSide.map(name => 'delete:' + name), ...repositorySide.map(name => 'write:' + name)].sort())
        assert.equal(s.status(), '')
        await s.apply(writer, result)
        assert.equal((await s.run(writer, { push: true })).status, 'up-to-date')
      } finally { await s.done() }
    }
  }
})

test('a folder the repository renamed: a file Writer added in the old folder stays where Writer put it', async () => {
  for (const side of ['writer', 'repository']) {
    const s = await setup({ files: { 'dir/a.tex': 'a\n', 'dir/b.tex': 'b\n', 't.tex': BODY } })
    try {
      const { writer } = await s.cloned()
      s.sh(s.work, 'mv', 'dir', 'newdir')
      await s.commit({ 't.tex': BODY.replace('line two', 'line two (repository)') })
      writer.set('dir/c.tex', Buffer.from('c, new in Writer\n'))
      writer.set('t.tex', Buffer.from(BODY.replace('line two', 'line two (Writer)')))
      const first = await s.run(writer, { push: true })
      assert.equal(first.status, 'conflict')
      assert.deepEqual(first.conflicts, ['t.tex'])
      const result = await s.run(writer, { push: true, prefer: { 't.tex': side } })
      assert.equal(result.status, 'done')
      assert.deepEqual(paths(s), ['dir/c.tex', 'newdir/a.tex', 'newdir/b.tex', 't.tex'], side)
      assert.equal(s.show('dir/c.tex').toString(), 'c, new in Writer\n')
      assert.ok(!result.changes.some(change => change.path === 'dir/c.tex' || change.path === 'newdir/c.tex'), JSON.stringify(result.changes))
    } finally { await s.done() }
  }
})

test('more conflicted files than one choice may name: the first 500 and how many more; then only one side for all', async () => {
  const names = Array.from({ length: 503 }, (_, at) => `c${String(at).padStart(3, '0')}.tex`)
  const s = await setup({ files: Object.fromEntries(names.map(name => [name, 'base\n'])) })
  try {
    const { writer } = await s.cloned()
    await s.commit(Object.fromEntries(names.map(name => [name, 'repository\n'])))
    for (const name of names) writer.set(name, Buffer.from('Writer\n'))
    const tip = s.tip()
    const first = await s.run(writer, { push: true })
    assert.equal(first.status, 'conflict')
    assert.deepEqual(first.conflicts, names.slice(0, 500))
    assert.equal(first.conflictsMore, 3)
    assert.equal(first.message, undefined)
    // A choice per file cannot name them all: refused with a sentence, nothing changed.
    const each = await s.run(writer, { push: true, prefer: Object.fromEntries(first.conflicts.map(name => [name, 'writer'])) })
    assert.equal(each.status, 'conflict')
    assert.deepEqual(each.conflicts, names.slice(0, 500)); assert.equal(each.conflictsMore, 3)
    assert.equal(each.message, 'Too many files changed in both places to choose one by one. Choose one side for all of them.')
    assert.equal(s.tip(), tip); assert.equal(s.status(), '')
    const all = await s.run(writer, { push: true, prefer: 'repository' })
    assert.equal(all.status, 'done')
    assert.equal(s.show('c502.tex').toString(), 'repository\n')
    assert.equal(all.changes.length, 503)
  } finally { await s.done() }
})

test('replace the repository\'s files: files Writer cannot hold because of their size are never removed, overwritten or counted', async () => {
  for (const fresh of [false, true]) {
    const s = await setup({ files: { 'main.tex': 'main\n', 'big.bin': Buffer.alloc(3000, 4), 'grown.txt': 'small\n' }, limits: { bytes: 300 << 20, files: 2000, fileBytes: 2000 } })
    try {
      const { writer } = await s.cloned()
      assert.ok(!writer.has('big.bin'))
      // The repository also changes the large file Writer never held.
      await s.commit({ 'grown.txt': Buffer.alloc(3000, 6), 'later.bin': Buffer.alloc(3000, 7), 'big.bin': Buffer.alloc(3001, 5) })
      // Writer still has its small grown.txt, and a file of its own where the repository has a large one.
      writer.set('later.bin', Buffer.from('Writer\'s small later.bin\n'))
      writer.set('main.tex', Buffer.from('main, Writer\n'))
      if (fresh) await fs.rm(s.dir, { recursive: true })
      const preview = await s.replace(writer, { side: 'repository', preview: true })
      assert.deepEqual(checked(preview), { status: 'ready', overwrite: 1, remove: 0, add: 0, sample: { overwrite: ['main.tex'], remove: [] } }, String(fresh))
      const result = await s.replace(writer, { side: 'repository', confirm: confirmOf(preview) })
      assert.equal(result.pushed, true)
      assert.deepEqual(result.skipped.map(item => item.path + ':' + item.reason).sort(), ['big.bin:too large', 'grown.txt:too large', 'later.bin:too large'])
      assert.deepEqual(s.show('big.bin'), Buffer.alloc(3001, 5)); assert.deepEqual(s.show('grown.txt'), Buffer.alloc(3000, 6)); assert.deepEqual(s.show('later.bin'), Buffer.alloc(3000, 7))
      assert.equal(s.show('main.tex').toString(), 'main, Writer\n')
    } finally { await s.done() }
  }
})

test('a binary file changed on both sides is a conflict', async () => {
  const s = await setup({ files: { 'fig/a.png': PNG } })
  try {
    const { writer } = await s.cloned()
    await s.commit({ 'fig/a.png': Buffer.concat([PNG, Buffer.from([0, 9])]) })
    writer.set('fig/a.png', Buffer.concat([PNG, Buffer.from([0, 8])]))
    const result = await s.run(writer, { push: true })
    assert.equal(result.status, 'conflict')
    assert.deepEqual(result.conflicts, ['fig/a.png'])
  } finally { await s.done() }
})

test('the remote moved between fetch and push: retry, never forced, and the next sync keeps both', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'git-sync-race-'))
  const wrapper = path.join(tmp, 'git'), marker = path.join(tmp, 'raced')
  let s
  try {
    s = await setup({ files: { 'main.tex': 'main\n', 'other.tex': 'other\n' }, gitPath: wrapper })
    // Before the first push, someone else pushes a commit to the repository.
    await fs.writeFile(wrapper, `#!/bin/sh
case " $* " in *" push "*) if [ ! -e '${marker}' ]; then : > '${marker}'
  printf 'race\\n' > '${s.work}/race.tex'
  /usr/bin/git -C '${s.work}' add race.tex && /usr/bin/git -C '${s.work}' -c user.name=Racer -c user.email=race@example.com commit -q -m race && /usr/bin/git -C '${s.work}' -c protocol.file.allow=always push -q origin HEAD:main || exit 99
fi ;; esac
exec /usr/bin/git "$@"
`, { mode: 0o755 })
    const { writer } = await s.cloned()
    // The repository also changed before the fetch, so the merge is real (M is not E) when the push is rejected.
    const original = await s.commit({ 'other.tex': 'other, repository\n' })
    writer.set('main.tex', Buffer.from('main, Writer\n'))
    const result = await s.run(writer, { push: true })
    assert.equal(result.status, 'retry')
    assert.equal(result.pushed, false)
    assert.deepEqual(result.changes, [])
    assert.equal(s.sh(s.bare, 'log', '-1', '--format=%s', 'main').toString().trim(), 'race')
    assert.equal(s.sh(s.bare, 'rev-parse', 'main^').toString().trim(), original)
    assert.equal(s.status(), '')
    const again = await s.run(writer, { push: true })
    assert.equal(again.status, 'done')
    assert.equal(again.pushed, true)
    assert.deepEqual(again.changes.map(change => [change.path, change.action]), [['other.tex', 'write'], ['race.tex', 'write']])
    assert.equal(s.show('other.tex').toString(), 'other, repository\n')
    assert.equal(s.show('main.tex').toString(), 'main, Writer\n')
    assert.equal(s.show('race.tex').toString(), 'race\n')
    assert.ok(s.sh(s.bare, 'log', '--format=%s', 'main').toString().split('\n').includes('race'))
  } finally { await s?.done(); await fs.rm(tmp, { recursive: true, force: true }) }
})

test('settle with kept: the next sync merges the repository\'s earlier change instead of reverting it', async () => {
  const s = await setup({ files: { 'body.tex': BODY, 'other.tex': 'other\n' } })
  try {
    const { writer } = await s.cloned()
    await s.commit({ 'body.tex': BODY.replace('line seven', 'line seven (repository)'), 'other.tex': 'other, repository\n' })
    const pulled = await s.run(writer)
    assert.deepEqual(pulled.changes.map(change => change.path).sort(), ['body.tex', 'other.tex'])
    // body.tex was edited in Writer while the pull ran, so the caller could not write it.
    await s.apply(writer, pulled, ['body.tex'])
    assert.equal(s.status(), '')
    writer.set('body.tex', Buffer.from(BODY.replace('\\section{One}', '\\section{One, typed meanwhile}')))
    const next = await s.run(writer, { push: true })
    assert.equal(next.status, 'done')
    const merged = BODY.replace('\\section{One}', '\\section{One, typed meanwhile}').replace('line seven', 'line seven (repository)')
    assert.deepEqual(next.changes.map(change => [change.path, change.action]), [['body.tex', 'write']])
    assert.equal(await fs.readFile(next.changes[0].absolute, 'utf8'), merged)
    assert.equal(s.show('body.tex').toString(), merged)
    assert.equal(s.show('other.tex').toString(), 'other, repository\n')
  } finally { await s.done() }
})

test('settle with unheld: a name Writer cannot hold never holds the base back and is never deleted; it stays listed', async () => {
  const s = await setup({ files: { 'main.tex': 'a\nb\nc\nd\n' } })
  try {
    const { writer } = await s.cloned()
    await s.commit({ 'main.tex': 'a\nB\nc\nd\n', 'a*b.tex': 'star\n' })
    const pulled = await s.run(writer)
    assert.deepEqual(pulled.changes.map(change => change.path).sort(), ['a*b.tex', 'main.tex'])
    // The caller wrote main.tex; Writer refused the name a*b.tex.
    writer.set('main.tex', await fs.readFile(pulled.changes.find(change => change.path === 'main.tex').absolute))
    await s.sync.settle({ dir: s.dir, held: [...writer.keys()], kept: [], unheld: [{ path: 'a*b.tex', reason: 'name' }] })
    writer.set('main.tex', Buffer.from('a\nB\nC\nd\n'))
    for (const round of [0, 1]) {
      const pushed = await s.run(writer, { push: true })
      assert.equal(pushed.status, round ? 'up-to-date' : 'done', JSON.stringify(pushed.conflicts))
      assert.deepEqual(pushed.changes, [])
      assert.deepEqual(pushed.skipped, [{ path: 'a*b.tex', reason: 'name' }])
      assert.equal(s.show('main.tex').toString(), 'a\nB\nC\nd\n')
      assert.equal(s.show('a*b.tex').toString(), 'star\n')
      await s.apply(writer, pushed)
    }
  } finally { await s.done() }
})

test('lock files a killed git left in the working copy are cleared at the start of the next sync', async () => {
  const s = await setup({ files: { 'main.tex': 'main\n' } })
  try {
    const { writer } = await s.cloned()
    for (const name of ['index.lock', 'HEAD.lock', 'refs/heads/writer.lock', 'config.lock']) await fs.writeFile(path.join(s.dir, '.git', name), '')
    writer.set('main.tex', Buffer.from('main, Writer\n'))
    const pushed = await s.run(writer, { push: true })
    assert.equal(pushed.status, 'done'); assert.equal(pushed.pushed, true)
    assert.equal(s.show('main.tex').toString(), 'main, Writer\n')
    assert.equal(s.status(), '')
  } finally { await s.done() }
})

test('a sync that is never settled (the caller stopped) does not make the next sync revert the repository', async () => {
  const s = await setup({ files: { 'body.tex': BODY } })
  try {
    const { writer } = await s.cloned()
    await s.commit({ 'body.tex': BODY.replace('line seven', 'line seven (repository)') })
    assert.equal((await s.run(writer)).status, 'done')
    writer.set('body.tex', Buffer.from(BODY.replace('line two', 'line two (Writer)')))
    const next = await s.run(writer, { push: true })
    assert.equal(next.status, 'done')
    assert.equal(s.show('body.tex').toString(), BODY.replace('line two', 'line two (Writer)').replace('line seven', 'line seven (repository)'))
  } finally { await s.done() }
})

test('a pull-only merge that was never pushed is pushed later as it is, on top of the repository\'s commit', async () => {
  const s = await setup({ files: { 'body.tex': BODY } })
  try {
    const { writer } = await s.cloned()
    const repository = await s.commit({ 'body.tex': BODY.replace('line seven', 'line seven (repository)') })
    writer.set('body.tex', Buffer.from(BODY.replace('\\section{One}', '\\section{One, Writer}')))
    const merged = BODY.replace('\\section{One}', '\\section{One, Writer}').replace('line seven', 'line seven (repository)')
    const pulled = await s.run(writer)
    assert.equal(pulled.status, 'done')
    assert.equal(pulled.pushed, false)
    assert.equal(s.tip(), repository)
    assert.equal(await fs.readFile(pulled.changes[0].absolute, 'utf8'), merged)
    await s.apply(writer, pulled)
    const pushed = await s.run(writer, { push: true })
    assert.equal(pushed.status, 'done')
    assert.equal(pushed.pushed, true)
    assert.deepEqual(pushed.changes, [])
    assert.equal(s.tip(), pulled.after)
    assert.equal(s.show('body.tex').toString(), merged)
    assert.ok(s.sh(s.bare, 'rev-list', 'main').toString().split('\n').includes(repository))
  } finally { await s.done() }
})

test('a lost working copy is cloned again: identical files join quietly, a file that differs on both sides is a conflict', async () => {
  const s = await setup({ files: { 'main.tex': 'main\n', 'body.tex': BODY, 'big.bin': Buffer.alloc(3000, 2) }, limits: { bytes: 300 << 20, files: 2000, fileBytes: 2000 } })
  try {
    const { writer } = await s.cloned()
    await fs.rm(s.dir, { recursive: true })
    const same = await s.run(writer)
    assert.notEqual(same.status, 'conflict')
    assert.deepEqual(same.changes, [])
    await fs.rm(s.dir, { recursive: true })
    writer.set('body.tex', Buffer.from(BODY.replace('line five', 'line five (Writer)')))
    writer.set('new.tex', Buffer.from('new\n'))
    const differs = await s.run(writer, { push: true })
    assert.equal(differs.status, 'conflict')
    assert.deepEqual(differs.conflicts, ['body.tex'])
    const kept = await s.run(writer, { push: true, prefer: 'writer' })
    assert.equal(kept.status, 'done')
    assert.equal(s.show('body.tex').toString(), BODY.replace('line five', 'line five (Writer)'))
    assert.equal(s.show('new.tex').toString(), 'new\n')
    assert.deepEqual(s.show('big.bin'), Buffer.alloc(3000, 2))
  } finally { await s.done() }
})

test('a lost working copy is held to the same checkout limits as a clone', async () => {
  const s = await setup({ files: { 'a.tex': 'a\n', 'b.tex': 'b\n', 'c.tex': 'c\n' } })
  try {
    const small = createSync({ git: s.git, limits: { bytes: 300 << 20, files: 2, fileBytes: 50 << 20 } })
    await assert.rejects(small.sync({ dir: s.dir, url: 'file://' + s.bare, branch: 'main', credential: null, writer: [], author: AUTHOR, message: 'm' }), { status: 400, message: 'This repository is too large for Writer.' })
    await assert.rejects(fs.access(s.dir))
  } finally { await s.done() }
})

test('files named -n and "a b.tex" round-trip both ways', async () => {
  const s = await setup({ files: { '-n': 'dash\n', 'a b.tex': 'space\n', '-d/x.tex': 'deep\n', 'main.tex': 'main\n' } })
  try {
    const { result, writer } = await s.cloned()
    assert.deepEqual(result.files.map(file => file.path), ['-d/x.tex', '-n', 'a b.tex', 'main.tex'])
    await s.commit({ '-n': 'dash, repository\n', 'a b.tex': 'space, repository\n' })
    const pulled = await s.run(writer)
    assert.deepEqual(pulled.changes.map(change => change.path).sort(), ['-n', 'a b.tex'])
    await s.apply(writer, pulled)
    assert.equal(writer.get('-n').toString(), 'dash, repository\n')
    writer.set('-n', Buffer.from('dash, Writer\n')); writer.set('a b.tex', Buffer.from('space, Writer\n')); writer.delete('-d/x.tex'); writer.set('-m', Buffer.from('new dash\n'))
    assert.equal((await s.run(writer, { push: true })).status, 'done')
    assert.equal(s.show('-n').toString(), 'dash, Writer\n')
    assert.equal(s.show('a b.tex').toString(), 'space, Writer\n')
    assert.equal(s.show('-m').toString(), 'new dash\n')
    assert.deepEqual(Object.keys(s.modes()).sort(), ['-m', '-n', 'a b.tex', 'main.tex'])
  } finally { await s.done() }
})

test('Writer files with names git refuses as ".git" look-alikes are skipped and listed; the sync still pushes the rest', async () => {
  const NTFS = ['git~1', 'GIT~1/x.tex', '.git.', '.git ', '.GIT...', 'sub/.git. .', '.git:x', 'Git~1:y', 'a\\.git']
  const HFS = ['.‌git', 'd/.g‍i﻿t', '.GI‮T/x.tex']
  const s = await setup({ files: { 'main.tex': 'main\n' } })
  try {
    // Real git (its default protectNTFS) refuses each of these names in an index, so one would fail a whole `git add`.
    const probe = path.join(s.tmp, 'probe')
    s.sh(s.tmp, 'init', '-q', probe)
    const blob = s.sh(probe, 'hash-object', '-w', '--', path.join(s.work, 'main.tex')).toString().trim()
    for (const name of NTFS) assert.throws(() => s.sh(probe, 'update-index', '--add', '--cacheinfo', `100644,${blob},${name}`), undefined, name)
    for (const name of ['git~10', '.gitx', 'x.git', '.gitmodules', 'a:b.tex', 'git~1x']) s.sh(probe, 'update-index', '--add', '--cacheinfo', `100644,${blob},${name}`)
    const { writer } = await s.cloned()
    for (const name of [...NTFS, ...HFS]) writer.set(name, Buffer.from('nope\n'))
    writer.set('good.tex', Buffer.from('good\n'))
    writer.set('git~10', Buffer.from('fine\n'))
    const result = await s.run(writer, { push: true })
    assert.equal(result.status, 'done')
    assert.equal(result.pushed, true)
    assert.deepEqual(result.skipped.map(item => [item.path, item.reason]).sort(), [...NTFS, ...HFS].map(name => [name, 'name']).sort())
    assert.deepEqual(Object.keys(s.modes()).sort(), ['git~10', 'good.tex', 'main.tex'])
    assert.equal(s.status(), '')
  } finally { await s.done() }
})

test('CRLF and Latin-1 files untouched by Writer stay byte-identical, even when Writer hands back LF text', async () => {
  const LFS = 'version https://git-lfs.github.com/spec/v1\noid sha256:' + 'ab'.repeat(32) + '\nsize 123456\n'
  const crlf = Buffer.from('one\r\ntwo\r\nthree\r\n'), latin = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a])
  const s = await setup({ files: { 'crlf.tex': crlf, 'mixed.tex': 'a\r\nb\n', 'latin.tex': latin, 'main.tex': 'main\n', 'edited.tex': 'a\r\nb\r\n' } })
  try {
    await s.commit({ '.gitattributes': '* text\n*.dat filter=lfs diff=lfs merge=lfs -text\n', 'big.dat': LFS })
    assert.deepEqual(s.show('crlf.tex'), crlf)
    const blob = name => s.sh(s.bare, 'rev-parse', 'main:' + name).toString().trim()
    const before = { crlf: blob('crlf.tex'), mixed: blob('mixed.tex'), latin: blob('latin.tex'), lfs: blob('big.dat') }
    const { writer } = await s.cloned()
    assert.deepEqual(writer.get('crlf.tex'), crlf)
    writer.set('crlf.tex', Buffer.from('one\ntwo\nthree\n'))
    writer.set('mixed.tex', Buffer.from('a\nb\n'))
    writer.set('edited.tex', Buffer.from('a\nb, Writer\n'))
    writer.set('main.tex', Buffer.from('main, Writer\n'))
    const result = await s.run(writer, { push: true })
    assert.equal(result.status, 'done')
    assert.deepEqual(result.changes, [])
    assert.equal(blob('crlf.tex'), before.crlf)
    assert.equal(blob('latin.tex'), before.latin)
    assert.equal(blob('mixed.tex'), before.mixed)
    assert.equal(blob('big.dat'), before.lfs)
    assert.equal(writer.get('big.dat').toString(), LFS, 'an LFS pointer is never downloaded')
    assert.deepEqual(s.show('edited.tex'), Buffer.from('a\r\nb, Writer\r\n'))
    assert.equal(s.show('main.tex').toString(), 'main, Writer\n')
  } finally { await s.done() }
})

test('a held file the repository grew past the size limit is never overwritten by Writer\'s older copy (already merged)', async () => {
  const s = await setup({ files: { 'data.txt': 'small\n', 'main.tex': 'main\n' }, limits: { bytes: 300 << 20, files: 2000, fileBytes: 100 } })
  try {
    const { writer } = await s.cloned()
    const big = 'x'.repeat(500) + '\n'
    await s.commit({ 'data.txt': big })
    const pulled = await s.run(writer)
    assert.deepEqual(pulled.changes, [])
    assert.deepEqual(pulled.skipped, [{ path: 'data.txt', reason: 'too large' }])
    await s.apply(writer, pulled)
    // Writer still holds its small copy; a push of another edit must keep the repository's bytes.
    writer.set('main.tex', Buffer.from('main, Writer\n'))
    const pushed = await s.run(writer, { push: true })
    assert.equal(pushed.status, 'done')
    assert.equal(pushed.pushed, true)
    assert.equal(s.show('data.txt').toString(), big)
    assert.equal(s.show('main.tex').toString(), 'main, Writer\n')
    assert.deepEqual(pushed.skipped, [{ path: 'data.txt', reason: 'too large' }])
    // Writer deleting its copy does not delete the repository's file either.
    writer.delete('data.txt')
    writer.set('main.tex', Buffer.from('main, Writer again\n'))
    assert.equal((await s.run(writer, { push: true })).pushed, true)
    assert.equal(s.show('data.txt').toString(), big)
    assert.equal(s.status(), '')
  } finally { await s.done() }
})

test('a held file the repository grows past the size limit in this very sync keeps the repository\'s bytes, no conflict', async () => {
  const s = await setup({ files: { 'data.txt': 'small\n', 'main.tex': 'main\n' }, limits: { bytes: 300 << 20, files: 2000, fileBytes: 100 } })
  try {
    const { writer } = await s.cloned()
    const big = 'y'.repeat(500) + '\n'
    await s.commit({ 'data.txt': big })
    writer.set('data.txt', Buffer.from('small, edited in Writer\n'))
    writer.set('main.tex', Buffer.from('main, Writer\n'))
    const pushed = await s.run(writer, { push: true })
    assert.equal(pushed.status, 'done')
    assert.equal(pushed.pushed, true)
    assert.deepEqual(pushed.changes, [])
    assert.deepEqual(pushed.skipped, [{ path: 'data.txt', reason: 'too large' }])
    assert.equal(s.show('data.txt').toString(), big)
    assert.equal(s.show('main.tex').toString(), 'main, Writer\n')
    assert.equal(s.status(), '')
  } finally { await s.done() }
})

test('history the owner rewound away (force-push) is never merged back or pushed: the sync stops with rewritten, every time', async () => {
  const s = await setup({ files: { 'main.tex': 'a\n', 'other.tex': 'other\n' } })
  try {
    const { writer } = await s.cloned()
    const oops = await s.commit({ 'secret.tex': 'a committed secret\n' }, { message: 'oops' })
    const pulled = await s.run(writer)
    assert.deepEqual(pulled.changes.map(change => change.path), ['secret.tex'])
    await s.apply(writer, pulled)
    // The owner removes the commit by rewinding the branch and force-pushing.
    s.sh(s.work, 'reset', '-q', '--hard', 'HEAD~1')
    s.sh(s.work, 'push', '-q', '-f', 'origin', 'HEAD:main')
    const rewound = s.tip()
    const copyHead = () => execFileSync('/usr/bin/git', ['rev-parse', 'HEAD'], { cwd: s.dir, env: s.env }).toString().trim()
    const tracking = () => execFileSync('/usr/bin/git', ['rev-parse', 'refs/remotes/origin/main'], { cwd: s.dir, env: s.env }).toString().trim()
    const head = copyHead()
    writer.set('main.tex', Buffer.from('a\nb\n'))
    for (const options of [{ push: true }, { push: true }, {}]) {
      const result = await s.run(writer, options)
      assert.equal(result.status, 'rewritten')
      assert.deepEqual(result.changes, [])
      assert.deepEqual(result.conflicts, [])
      assert.equal(result.pushed, false)
      assert.deepEqual(result.writerOnly, ['secret.tex'])
      assert.equal(s.tip(), rewound)
      assert.equal(copyHead(), head)
      assert.equal(tracking(), oops)
      assert.equal(s.status(), '')
    }
    assert.ok(!s.sh(s.bare, 'rev-list', 'main').toString().includes(oops))
    await assert.rejects(s.run(writer, { accept: 'yes' }), { status: 400 })
  } finally { await s.done() }
})

test('a force-push that drops Writer\'s own pushed commit is a rewrite too: that commit never comes back', async () => {
  const s = await setup({ files: { 'main.tex': 'main\n', 'other.tex': 'other\n' } })
  try {
    const { writer } = await s.cloned()
    const parent = s.tip()
    writer.set('main.tex', Buffer.from('main, a commit the owner will remove\n'))
    const first = await s.run(writer, { push: true })
    assert.equal(first.pushed, true)
    const dropped = s.tip()
    assert.notEqual(dropped, parent)
    s.sh(s.bare, 'update-ref', 'refs/heads/main', parent)
    writer.set('other.tex', Buffer.from('other, Writer\n'))
    const again = await s.run(writer, { push: true })
    assert.equal(again.status, 'rewritten')
    assert.equal(again.pushed, false)
    assert.equal(s.tip(), parent)
    assert.ok(!s.sh(s.bare, 'rev-list', 'main').toString().includes(dropped))
  } finally { await s.done() }
})

test('accept rewritten: Writer lines up with the new history like a fresh copy, and the old commits never come back', async () => {
  const s = await setup({ files: { 'main.tex': 'a\n', 'same.tex': 'same\n' } })
  try {
    const { writer } = await s.cloned()
    const oops = await s.commit({ 'oops.tex': 'oops\n' }, { message: 'oops' })
    await s.apply(writer, await s.run(writer))
    s.sh(s.work, 'reset', '-q', '--hard', 'HEAD~1')
    s.sh(s.work, 'push', '-q', '-f', 'origin', 'HEAD:main')
    const newTip = await s.commit({ 'later.tex': 'later\n' }, { message: 'new history' })
    writer.delete('oops.tex')
    // Identical files join quietly; nothing differs, so the pull just brings the new history's file in.
    const pulled = await s.run(writer, { accept: 'rewritten' })
    assert.equal(pulled.status, 'done')
    assert.deepEqual(pulled.changes.map(change => [change.path, change.action]), [['later.tex', 'write']])
    await s.apply(writer, pulled)
    assert.equal(s.tip(), newTip)
    // From now on an ordinary sync: no rewrite is reported, and a differing file is a conflict to resolve.
    await s.commit({ 'main.tex': 'a, repository\n' })
    writer.set('main.tex', Buffer.from('a, Writer\n'))
    const conflict = await s.run(writer, { push: true })
    assert.equal(conflict.status, 'conflict')
    assert.deepEqual(conflict.conflicts, ['main.tex'])
    const pushed = await s.run(writer, { push: true, prefer: 'writer' })
    assert.equal(pushed.status, 'done')
    assert.equal(pushed.pushed, true)
    assert.equal(s.show('main.tex').toString(), 'a, Writer\n')
    assert.ok(!s.sh(s.bare, 'rev-list', 'main').toString().includes(oops))
    assert.ok(!('oops.tex' in s.modes()))
    assert.equal(s.status(), '')
  } finally { await s.done() }
})

test('accept rewritten with a file that differs: a conflict the person resolves, then pushed without the old commits', async () => {
  const s = await setup({ files: { 'main.tex': 'a\n' } })
  try {
    const { writer } = await s.cloned()
    const oops = await s.commit({ 'main.tex': 'a\nsecret\n' }, { message: 'oops' })
    await s.apply(writer, await s.run(writer))
    s.sh(s.work, 'reset', '-q', '--hard', 'HEAD~1')
    s.sh(s.work, 'push', '-q', '-f', 'origin', 'HEAD:main')
    writer.set('main.tex', Buffer.from('a\nsecret\nWriter\n'))
    assert.equal((await s.run(writer, { push: true })).status, 'rewritten')
    const conflict = await s.run(writer, { push: true, accept: 'rewritten' })
    assert.equal(conflict.status, 'conflict')
    assert.deepEqual(conflict.conflicts, ['main.tex'])
    assert.equal(conflict.pushed, false)
    assert.equal(s.status(), '')
    const taken = await s.run(writer, { push: true, prefer: 'repository' })
    assert.equal(taken.status, 'done')
    assert.deepEqual(taken.changes.map(change => [change.path, change.action]), [['main.tex', 'write']])
    assert.equal(await fs.readFile(taken.changes[0].absolute, 'utf8'), 'a\n')
    assert.ok(!s.sh(s.bare, 'rev-list', 'main').toString().includes(oops))
    assert.equal(s.show('main.tex').toString(), 'a\n')
  } finally { await s.done() }
})

test('a repository that grows past the file or byte limit is refused before anything is checked out', async () => {
  const s = await setup({ files: { 'a.tex': 'a\n', 'b.tex': 'b\n' }, limits: { bytes: 200000, files: 3, fileBytes: 50 << 20 } })
  try {
    const { writer } = await s.cloned()
    const head = () => execFileSync('/usr/bin/git', ['rev-parse', 'HEAD'], { cwd: s.dir, env: s.env }).toString().trim()
    const at = head()
    // Empty files count toward the file limit.
    await s.commit({ 'c.tex': '', 'd.tex': '', 'e.tex': '' })
    await assert.rejects(s.run(writer), { status: 400, message: 'This repository is too large for Writer.' })
    assert.equal(head(), at); assert.equal(s.status(), '')
    await s.commit({ 'big.txt': 'z'.repeat(250000) }, { remove: ['c.tex', 'd.tex', 'e.tex'] })
    await assert.rejects(s.run(writer), { status: 400, message: 'This repository is too large for Writer.' })
    assert.equal(head(), at); assert.equal(s.status(), '')
  } finally { await s.done() }
})

test('a working copy whose history has grown past twice the byte limit is refused with a way out', async () => {
  const s = await setup({ files: { 'a.tex': 'a\n' } })
  try {
    const { writer } = await s.cloned()
    const history = async () => { let total = 0; const walk = async dir => { for (const entry of await fs.readdir(dir, { withFileTypes: true })) { const full = path.join(dir, entry.name); if (entry.isDirectory()) await walk(full); else total += (await fs.lstat(full)).size } }; await walk(path.join(s.dir, '.git')); return total }
    const message = 'This paper\'s Git working copy has grown too large. Disconnect and Connect again to start a fresh copy.'
    const options = () => ({ dir: s.dir, url: 'file://' + s.bare, branch: 'main', credential: null, writer: [], author: AUTHOR, message: 'm' })
    // Already over the cap before the fetch.
    await assert.rejects(createSync({ git: s.git, limits: { bytes: 300 << 20, files: 2000, fileBytes: 50 << 20, history: 10 } }).sync(options()), { status: 400, message })
    // Pushed over the cap by what the fetch brings.
    await s.commit({ 'noise.bin': crypto.randomBytes(60000) })
    const capped = createSync({ git: s.git, limits: { bytes: 300 << 20, files: 2000, fileBytes: 50 << 20, history: (await history()) + 20000 } })
    await assert.rejects(capped.sync(options()), { status: 400, message })
    void writer
  } finally { await s.done() }
})

// Replace one side: everything the copy holds that a preview or a refused replace must leave as it was.
const copyState = async s => {
  const at = args => { try { return execFileSync('/usr/bin/git', args, { cwd: s.dir, env: s.env }).toString().trim() } catch { return null } }
  return { head: at(['rev-parse', '-q', '--verify', 'HEAD']), tracking: at(['rev-parse', '-q', '--verify', 'refs/remotes/origin/main']), held: await fs.readFile(path.join(s.dir, '.git', 'litralib-held'), 'utf8').catch(() => null), pending: await fs.readFile(path.join(s.dir, '.git', 'litralib-pending'), 'utf8').catch(() => null), status: s.status() }
}
const counts = result => ({ overwrite: result.overwrite, remove: result.remove, add: result.add })
// What Replace sends: the counts shown and the preview's check (an opaque hash of exactly which files).
const confirmOf = preview => ({ ...counts(preview), check: preview.check })
// A preview without its check (asserted to be a SHA-256 in hex).
const checked = preview => { assert.match(preview.check, /^[a-f0-9]{64}$/); const { check, ...rest } = preview; return rest }
const ANY_CHECK = '0'.repeat(64)
const written = async result => Object.fromEntries(await Promise.all(result.changes.map(async change => [change.path, change.action === 'write' ? (await fs.readFile(change.absolute)).toString() : 'deleted'])))

test('replace Writer\'s files with the repository\'s: overwritten, added, Writer-only removed; nothing pushed; the base is right', async () => {
  const s = await setup({ files: { 'main.tex': BODY, 'sec/intro.tex': 'Intro\n', 'crlf.tex': 'a\r\nb\r\n', 'big.bin': Buffer.alloc(3000, 3) }, links: { 'link.tex': 'main.tex' }, limits: { bytes: 300 << 20, files: 2000, fileBytes: 2000 } })
  try {
    const { writer } = await s.cloned()
    const tip = await s.commit({ 'sec/intro.tex': 'Intro, repository\n', 'repo-only.tex': 'repository only\n', 'sec/more.tex': 'more\n' })
    writer.set('main.tex', Buffer.from(BODY.replace('line two', 'line two (Writer)')))
    writer.set('writer-only.tex', Buffer.from('Writer only\n'))
    writer.set('fig/w.png', PNG)
    const before = await copyState(s)
    const preview = await s.replace(writer, { side: 'writer', preview: true })
    assert.deepEqual(checked(preview), { status: 'ready', overwrite: 2, remove: 2, add: 2, sample: { overwrite: ['main.tex', 'sec/intro.tex'], remove: ['fig/w.png', 'writer-only.tex'] } })
    assert.deepEqual(await copyState(s), before, 'a preview changes nothing')
    const result = await s.replace(writer, { side: 'writer', confirm: confirmOf(preview) })
    assert.equal(result.status, 'done')
    assert.equal(result.pushed, false)
    assert.deepEqual(counts(result), { overwrite: 2, remove: 2, add: 2 })
    assert.equal(s.tip(), tip, 'nothing pushed')
    assert.deepEqual(await written(result), { 'fig/w.png': 'deleted', 'writer-only.tex': 'deleted', 'main.tex': BODY, 'sec/intro.tex': 'Intro, repository\n', 'repo-only.tex': 'repository only\n', 'sec/more.tex': 'more\n' })
    assert.deepEqual(result.changes.map(change => change.action), ['delete', 'delete', 'write', 'write', 'write', 'write'], 'deletions first')
    assert.deepEqual(result.skipped, [{ path: 'big.bin', reason: 'too large' }, { path: 'link.tex', reason: 'link' }])
    // The copy is the repository's tip itself: Writer's discarded snapshot is in nothing a later push sends.
    assert.equal(copyHead(s), tip)
    assert.equal(s.status(), '')
    await s.apply(writer, result)
    assert.deepEqual([...writer.keys()].sort(), ['crlf.tex', 'main.tex', 'repo-only.tex', 'sec/intro.tex', 'sec/more.tex'])
    // An ordinary pull: nothing new.
    const pulled = await s.run(writer)
    assert.equal(pulled.status, 'up-to-date', JSON.stringify(pulled.changes))
    // An edit on each side: merged, no conflict.
    await s.commit({ 'main.tex': BODY.replace('line eight', 'line eight (repository)') })
    writer.set('main.tex', Buffer.from(BODY.replace('\\section{One}', '\\section{One, Writer}')))
    const merged = await s.run(writer, { push: true })
    assert.equal(merged.status, 'done', JSON.stringify(merged.conflicts))
    assert.equal(s.show('main.tex').toString(), BODY.replace('\\section{One}', '\\section{One, Writer}').replace('line eight', 'line eight (repository)'))
    assert.ok(!('writer-only.tex' in s.modes()))
  } finally { await s.done() }
})

// Writer's snapshot that a replace discarded (commit E in the copy, found through the copy's reflog) and the commits the
// repository has that hold a path.
const discarded = (s, name) => s.sh(s.dir, 'log', '--reflog', '--format=%H', '--', name).toString().trim().split('\n').filter(Boolean)
const holding = (s, name) => s.sh(s.bare, 'log', '--all', '--full-history', '--format=%H', '--', name).toString().trim()

test('after Writer\'s files are replaced, no later push sends what was discarded, with or without an earlier link', async () => {
  for (const first of [false, true]) {
    const s = await setup({ files: { 'main.tex': BODY } })
    try {
      // first: Writer's project was never linked (a first Connect): Writer's files are a history of their own.
      const writer = first ? new Map([['main.tex', Buffer.from(BODY)]]) : (await s.cloned()).writer
      await s.commit({ 'repo.tex': 'repository\n' })
      writer.set('secret-draft.tex', Buffer.from('my discarded private draft\n'))
      writer.set('main.tex', Buffer.from(BODY.replace('line two', 'line two (discarded)')))
      const preview = await s.replace(writer, { side: 'writer', preview: true })
      const result = await s.replace(writer, { side: 'writer', confirm: confirmOf(preview) })
      assert.equal(result.status, 'done')
      const E = discarded(s, 'secret-draft.tex')
      assert.equal(E.length, 1, 'the discarded snapshot is only in the copy\'s reflog')
      assert.equal(copyHead(s), s.tip(), 'the copy is the repository\'s tip')
      await s.apply(writer, result)
      const tip = s.tip()
      const nothing = await s.run(writer, { push: true })
      assert.equal(nothing.status, 'up-to-date', JSON.stringify(nothing))
      assert.equal(s.tip(), tip)
      // A real push afterwards: still nothing of the discarded snapshot.
      writer.set('main.tex', Buffer.from(BODY.replace('line eight', 'line eight, after')))
      const pushed = await s.run(writer, { push: true })
      assert.equal(pushed.pushed, true)
      assert.equal(holding(s, 'secret-draft.tex'), '', String(first))
      assert.ok(!s.sh(s.bare, 'rev-list', '--all').toString().split('\n').includes(E[0]), String(first))
      assert.ok(!s.sh(s.bare, 'log', '--all', '--format=%B').toString().includes('(discarded)'))
      assert.ok(!s.sh(s.bare, 'log', '--all', '-p').toString().includes('(discarded)'))
    } finally { await s.done() }
  }
})

test('replace the repository\'s files: the pushed commit sits on the fetched tip alone, even for a project never linked before', async () => {
  for (const first of [false, true]) {
    const s = await setup({ files: { 'main.tex': BODY, 'old.tex': 'old\n' } })
    try {
      const writer = first ? new Map([['main.tex', Buffer.from('Writer\'s own\n')], ['mine.tex', Buffer.from('mine\n')]]) : (await s.cloned()).writer
      if (!first) {
        // An earlier pull that was never pushed: Writer's files of that time in the copy's history.
        writer.set('unpushed.tex', Buffer.from('a file Writer had back then\n'))
        await s.commit({ 'old.tex': 'old, repository\n' })
        await s.apply(writer, await s.run(writer))
        writer.delete('unpushed.tex')
        writer.set('main.tex', Buffer.from('Writer\'s own\n'))
      }
      const tip = s.tip(), count = Number(s.sh(s.bare, 'rev-list', '--count', '--all').toString())
      const preview = await s.replace(writer, { side: 'repository', preview: true })
      const result = await s.replace(writer, { side: 'repository', confirm: confirmOf(preview) })
      assert.equal(result.pushed, true)
      assert.deepEqual(s.sh(s.bare, 'rev-list', '--parents', '-1', 'main').toString().trim().split(' ').slice(1), [tip], String(first))
      assert.equal(Number(s.sh(s.bare, 'rev-list', '--count', '--all').toString()), count + 1, 'one commit, nothing else')
      assert.equal(s.show('main.tex').toString(), 'Writer\'s own\n')
      assert.equal(holding(s, 'unpushed.tex'), '')
      await s.apply(writer, result)
      assert.equal((await s.run(writer, { push: true })).status, 'up-to-date')
    } finally { await s.done() }
  }
})

test('a file edited while Writer\'s files are replaced: the next sync merges it from the last shared state, and pushes nothing discarded', async () => {
  const s = await setup({ files: { 'main.tex': BODY, 'notes.tex': 'notes\n' } })
  try {
    const { writer } = await s.cloned()
    await s.commit({ 'main.tex': BODY.replace('line eight', 'line eight (repository)') })
    writer.set('main.tex', Buffer.from(BODY.replace('line two', 'line two (Writer)')))
    writer.set('secret-draft.tex', Buffer.from('discarded\n'))
    const preview = await s.replace(writer, { side: 'writer', preview: true })
    const result = await s.replace(writer, { side: 'writer', confirm: confirmOf(preview) })
    // main.tex was typed in while the replace ran: Writer keeps its text; the rest is the repository's.
    const typed = BODY.replace('line two', 'line two (Writer)').replace('line five', 'line five (typed meanwhile)')
    writer.set('main.tex', Buffer.from(typed)); writer.delete('secret-draft.tex')
    await s.sync.settle({ dir: s.dir, held: [...writer.keys()], kept: ['main.tex'] })
    const next = await s.run(writer, { push: true })
    assert.equal(next.status, 'done', JSON.stringify(next))
    assert.equal(s.show('main.tex').toString(), typed.replace('line eight', 'line eight (repository)'), 'merged with the repository\'s change')
    assert.equal(holding(s, 'secret-draft.tex'), '')
  } finally { await s.done() }
})

test('replace: a confirmation that no longer matches is refused (409) and changes nothing; a bad request is refused', async () => {
  for (const side of ['writer', 'repository']) {
    const s = await setup({ files: { 'main.tex': 'main\n', 'other.tex': 'other\n' } })
    try {
      const { writer } = await s.cloned()
      writer.set('main.tex', Buffer.from('main, Writer\n'))
      const preview = await s.replace(writer, { side, preview: true })
      assert.deepEqual(counts(preview), { overwrite: 1, remove: 0, add: 0 })
      const tip = await s.commit({ 'other.tex': 'other, repository\n' })
      const before = await copyState(s)
      await assert.rejects(s.replace(writer, { side, confirm: confirmOf(preview) }), { status: 409, message: 'The files changed since you looked. Check again.' })
      assert.equal(s.tip(), tip)
      const after = await copyState(s)
      assert.deepEqual({ ...after, tracking: before.tracking }, before, side)
      assert.equal(s.status(), '')
      const again = await s.replace(writer, { side, preview: true })
      assert.deepEqual(counts(again), { overwrite: 2, remove: 0, add: 0 }, side)
      for (const options of [{ side: 'both', preview: true }, { side }, { side, confirm: { overwrite: -1, remove: 0, check: ANY_CHECK } }, { side, confirm: { overwrite: 1, check: ANY_CHECK } }, { side, preview: true, accept: 'yes' },
        { side, confirm: counts(again) }, { side, confirm: { ...counts(again), check: 'not a check' } }, { side, confirm: { ...counts(again), check: 5 } }])
        await assert.rejects(s.replace(writer, options), { status: 400 }, JSON.stringify(options))
    } finally { await s.done() }
  }
})

test('replace: the confirmation is the exact files, not only their counts: a different file in the same count is refused', async () => {
  for (const side of ['writer', 'repository']) {
    const s = await setup({ files: { 'main.tex': 'main\n', 'other.tex': 'other\n' } })
    try {
      const { writer } = await s.cloned()
      // A Writer-only file: removed from Writer (writer side) or added to the repository (repository side).
      writer.set('seen.tex', Buffer.from('the file the person saw\n'))
      const preview = await s.replace(writer, { side, preview: true })
      assert.deepEqual(counts(preview), side === 'writer' ? { overwrite: 0, remove: 1, add: 0 } : { overwrite: 0, remove: 0, add: 1 }, side)
      // Meanwhile that file goes and another takes its place: the same counts, the same repository tip.
      writer.delete('seen.tex'); writer.set('unseen.tex', Buffer.from('a file the person never saw\n'))
      const tip = s.tip(), before = await copyState(s)
      const looked = await s.replace(writer, { side, preview: true })
      assert.deepEqual(counts(looked), counts(preview), 'the same counts')
      assert.notEqual(looked.check, preview.check, 'another check')
      // The same files and tip give the same check (it names the files, not the moment).
      assert.equal((await s.replace(writer, { side, preview: true })).check, looked.check)
      await assert.rejects(s.replace(writer, { side, confirm: confirmOf(preview) }), { status: 409, message: 'The files changed since you looked. Check again.' }, side)
      assert.equal(s.tip(), tip, 'nothing pushed')
      assert.deepEqual(await copyState(s), before, 'nothing changed in the copy')
      // The same counts with no check at all are not a confirmation either.
      await assert.rejects(s.replace(writer, { side, confirm: counts(preview) }), { status: 400, message: 'Check what will change first.' })
      // The check of what is there now is.
      const done = await s.replace(writer, { side, confirm: confirmOf(looked) })
      assert.equal(done.status, 'done', side)
    } finally { await s.done() }
  }
})

test('replace the repository\'s files with Writer\'s: one ordinary commit on the tip, pushed without force; links and large files stay', async () => {
  const s = await setup({ files: { 'main.tex': BODY, 'repo-only.tex': 'repository only\n', 'sec/intro.tex': 'Intro\n', 'big.bin': Buffer.alloc(3000, 4), 'odd\nname.tex': 'odd\n' }, links: { 'link.tex': 'main.tex' }, submodules: ['sub'], limits: { bytes: 300 << 20, files: 2000, fileBytes: 2000 } })
  try {
    const { writer } = await s.cloned()
    const tip = await s.commit({ 'sec/intro.tex': 'Intro, repository\n', 'sec/new.tex': 'new in the repository\n' })
    writer.set('main.tex', Buffer.from(BODY.replace('line two', 'line two (Writer)')))
    writer.set('writer-only.tex', Buffer.from('Writer only\n'))
    writer.delete('repo-only.tex')
    const before = await copyState(s)
    const preview = await s.replace(writer, { side: 'repository', preview: true })
    assert.deepEqual(checked(preview), { status: 'ready', overwrite: 2, remove: 2, add: 1, sample: { overwrite: ['main.tex', 'sec/intro.tex'], remove: ['repo-only.tex', 'sec/new.tex'] } })
    assert.deepEqual(await copyState(s), before, 'a preview changes nothing')
    const result = await s.replace(writer, { side: 'repository', confirm: confirmOf(preview), message: 'Writer is right' })
    assert.equal(result.status, 'done')
    assert.equal(result.pushed, true)
    assert.deepEqual(counts(result), { overwrite: 2, remove: 2, add: 1 })
    assert.deepEqual(result.changes, [], 'Writer is not changed')
    assert.equal(s.tip(), result.after)
    assert.equal(s.sh(s.bare, 'merge-base', '--is-ancestor', tip, 'main').toString(), '', 'the old tip is in the new history: no force')
    assert.equal(s.sh(s.bare, 'log', '-1', '--format=%an|%s', 'main').toString().trim(), 'Writer Person|Writer is right')
    assert.deepEqual(s.sh(s.bare, 'rev-list', '--parents', '-1', 'main').toString().trim().split(' ').slice(1).at(-1), tip)
    const modes = s.modes()
    assert.deepEqual(Object.keys(modes).sort(), ['big.bin', 'link.tex', 'main.tex', 'odd\nname.tex', 'sec/intro.tex', 'sub', 'writer-only.tex'])
    assert.equal(modes['link.tex'], '120000'); assert.equal(modes.sub, '160000')
    assert.deepEqual(s.show('big.bin'), Buffer.alloc(3000, 4))
    assert.equal(s.show('main.tex').toString(), BODY.replace('line two', 'line two (Writer)'))
    assert.equal(s.show('sec/intro.tex').toString(), 'Intro\n')
    assert.equal(s.status(), '')
    await s.apply(writer, result)
    assert.equal((await s.run(writer)).status, 'up-to-date')
    assert.equal((await s.run(writer, { push: true })).status, 'up-to-date')
    s.sh(s.work, 'pull', '-q', '--ff-only', 'origin', 'main')
    await s.commit({ 'main.tex': BODY.replace('line two', 'line two (Writer)').replace('line eight', 'line eight (repository)') })
    writer.set('writer-only.tex', Buffer.from('Writer only, edited\n'))
    const merged = await s.run(writer, { push: true })
    assert.equal(merged.status, 'done', JSON.stringify(merged.conflicts))
    assert.equal(s.show('writer-only.tex').toString(), 'Writer only, edited\n')
    assert.deepEqual(merged.changes.map(change => change.path), ['main.tex'])
    // The default message.
    await s.apply(writer, merged)
    writer.set('main.tex', Buffer.from('short\n'))
    const plain = await s.replace(writer, { side: 'repository', preview: true })
    await s.replace(writer, { side: 'repository', confirm: confirmOf(plain) })
    assert.equal(s.sh(s.bare, 'log', '-1', '--format=%s', 'main').toString().trim(), 'Replace with Writer\'s files')
  } finally { await s.done() }
})

test('replace the repository\'s files: a commit that lands in the repository meanwhile is a retry, never overwritten', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'git-replace-race-'))
  const wrapper = path.join(tmp, 'git'), marker = path.join(tmp, 'raced')
  let s
  try {
    s = await setup({ files: { 'main.tex': 'main\n', 'other.tex': 'other\n' }, gitPath: wrapper })
    await fs.writeFile(wrapper, `#!/bin/sh
case " $* " in *" push "*) if [ ! -e '${marker}' ]; then : > '${marker}'
  printf 'race\\n' > '${s.work}/race.tex'
  /usr/bin/git -C '${s.work}' add race.tex && /usr/bin/git -C '${s.work}' -c user.name=Racer -c user.email=race@example.com commit -q -m race && /usr/bin/git -C '${s.work}' -c protocol.file.allow=always push -q origin HEAD:main || exit 99
fi ;; esac
exec /usr/bin/git "$@"
`, { mode: 0o755 })
    const { writer } = await s.cloned()
    writer.set('main.tex', Buffer.from('main, Writer\n'))
    const preview = await s.replace(writer, { side: 'repository', preview: true })
    const result = await s.replace(writer, { side: 'repository', confirm: confirmOf(preview) })
    assert.equal(result.status, 'retry')
    assert.equal(result.pushed, false)
    assert.deepEqual(result.changes, [])
    assert.equal(s.sh(s.bare, 'log', '-1', '--format=%s', 'main').toString().trim(), 'race')
    assert.equal(s.show('main.tex').toString(), 'main\n')
    assert.equal(s.status(), '')
    // Looking again shows the newcomer as a file to remove; replacing then pushes on top of it.
    const again = await s.replace(writer, { side: 'repository', preview: true })
    assert.deepEqual(checked(again), { status: 'ready', overwrite: 1, remove: 1, add: 0, sample: { overwrite: ['main.tex'], remove: ['race.tex'] } })
    const done = await s.replace(writer, { side: 'repository', confirm: confirmOf(again) })
    assert.equal(done.pushed, true)
    assert.ok(s.sh(s.bare, 'log', '--format=%s', 'main').toString().split('\n').includes('race'), 'the racing commit stays in the history')
    assert.ok(!('race.tex' in s.modes()))
  } finally { await s?.done(); await fs.rm(tmp, { recursive: true, force: true }) }
})

test('replace with an empty repository: Writer\'s side is refused (never an empty project); the repository\'s side pushes everything', async () => {
  const s = await setup()
  try {
    const { writer } = await s.cloned()
    writer.set('main.tex', Buffer.from('main\n')); writer.set('sec/a.tex', Buffer.from('a\n'))
    const message = 'The repository is empty. There is nothing to replace Writer\'s files with.'
    await assert.rejects(s.replace(writer, { side: 'writer', preview: true }), { status: 409, message })
    await assert.rejects(s.replace(writer, { side: 'writer', confirm: { overwrite: 0, remove: 2, add: 0, check: ANY_CHECK } }), { status: 409, message })
    const preview = await s.replace(writer, { side: 'repository', preview: true })
    assert.deepEqual(checked(preview), { status: 'ready', overwrite: 0, remove: 0, add: 2, sample: { overwrite: [], remove: [] } })
    const result = await s.replace(writer, { side: 'repository', confirm: confirmOf(preview) })
    assert.equal(result.pushed, true)
    assert.deepEqual(Object.keys(s.modes()).sort(), ['main.tex', 'sec/a.tex'])
    await s.apply(writer, result)
    assert.equal((await s.run(writer)).status, 'up-to-date')
  } finally { await s.done() }
  // A lost copy and an empty repository: the same refusal, and no copy is left behind by a preview.
  const t = await setup()
  try {
    await assert.rejects(t.replace(new Map([['main.tex', Buffer.from('m\n')]]), { side: 'writer', preview: true }), { status: 409 })
    await assert.rejects(fs.access(t.dir))
    assert.deepEqual(counts(await t.replace(new Map([['main.tex', Buffer.from('m\n')]]), { side: 'repository', preview: true })), { overwrite: 0, remove: 0, add: 1 })
    await assert.rejects(fs.access(t.dir), undefined, 'a preview on a lost copy leaves no copy')
  } finally { await t.done() }
})

test('replace respects a rewritten repository history: it stops with rewritten unless the person continues', async () => {
  const s = await setup({ files: { 'main.tex': 'a\n' } })
  try {
    const { writer } = await s.cloned()
    const oops = await s.commit({ 'oops.tex': 'oops\n' }, { message: 'oops' })
    await s.apply(writer, await s.run(writer))
    s.sh(s.work, 'reset', '-q', '--hard', 'HEAD~1')
    s.sh(s.work, 'push', '-q', '-f', 'origin', 'HEAD:main')
    const rewound = s.tip()
    for (const side of ['writer', 'repository']) {
      const before = await copyState(s)
      assert.deepEqual(await s.replace(writer, { side, preview: true }), { status: 'rewritten', writerOnly: ['oops.tex'] })
      const stopped = await s.replace(writer, { side, confirm: { overwrite: 0, remove: 1, add: 0, check: ANY_CHECK } })
      assert.equal(stopped.status, 'rewritten'); assert.equal(stopped.pushed, false); assert.deepEqual(stopped.changes, [])
      assert.deepEqual(await copyState(s), before)
      assert.equal(s.tip(), rewound)
    }
    const preview = await s.replace(writer, { side: 'repository', preview: true, accept: 'rewritten' })
    assert.deepEqual(counts(preview), { overwrite: 0, remove: 0, add: 1 })
    const result = await s.replace(writer, { side: 'repository', accept: 'rewritten', confirm: confirmOf(preview) })
    assert.equal(result.status, 'done'); assert.equal(result.pushed, true)
    assert.ok(!s.sh(s.bare, 'rev-list', 'main').toString().includes(oops), 'the removed commit never comes back')
    assert.equal(s.show('oops.tex').toString(), 'oops\n', 'Writer\'s file is pushed as a new file')
  } finally { await s.done() }
})

test('replace the repository\'s files: a file Writer never held because it was too large, since shrunk, is removed as shown', async () => {
  const s = await setup({ files: { 'main.tex': 'main\n', 'data.txt': 'x'.repeat(500) + '\n' }, limits: { bytes: 300 << 20, files: 2000, fileBytes: 100 } })
  try {
    const { writer } = await s.cloned()
    assert.ok(!writer.has('data.txt'))
    await s.commit({ 'data.txt': 'small now\n' })
    writer.set('main.tex', Buffer.from('main, Writer\n'))
    const preview = await s.replace(writer, { side: 'repository', preview: true })
    assert.deepEqual(checked(preview), { status: 'ready', overwrite: 1, remove: 1, add: 0, sample: { overwrite: ['main.tex'], remove: ['data.txt'] } })
    const result = await s.replace(writer, { side: 'repository', confirm: confirmOf(preview) })
    assert.equal(result.pushed, true)
    assert.deepEqual(Object.keys(s.modes()), ['main.tex'])
    assert.equal(s.status(), '')
  } finally { await s.done() }
})

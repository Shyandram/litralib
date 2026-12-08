// Git operations against an in-memory store, an in-memory Writer (the real Writer-side adapter over fake Overleaf
// primitives) and the real sync engine on local bare repositories (file:// through the test root):
// saved access never comes back, clone makes a project with its folders, pull/push record the last sync, an edit made
// while a pull writes back is kept and merged by the next pull, conflicts offer a choice, one operation per project,
// a collaborator never uses another person's access, and every message is redacted. With GitHub switched off: no SSH
// keys are added or offered, GitHub addresses are refused, and a GitHub link stays visible but cannot pull or push.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createMemoryCollection } from '../module/agent/store.mjs'
import { createGitStore } from '../module/git/store.mjs'
import { createVault } from '../module/git/vault.mjs'
import { createGit, GitError } from '../module/git/run.mjs'
import { createSync } from '../module/git/sync.mjs'
import { createJobs, createOperations } from '../module/git/operations.mjs'
import { createWriterProject, writerPath } from '../module/git/project.mjs'

const SECRET = 'ab'.repeat(32)
const TOKEN = 'olpTestToken' + 'Q7z'.repeat(8)
const ALICE = { id: 'a'.repeat(24), firstName: 'Alice', lastName: 'Writer', email: 'alice@example.com' }
const BOB = { id: 'b'.repeat(24), firstName: '', lastName: '', email: 'bob.reader@example.com' }
const BODY = ['\\section{One}', 'line two', 'line three', 'line four', 'line five', 'line six', 'line seven', 'line eight', ''].join('\n')
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3, 4])
const LATIN = Buffer.from('caf\xe9 au lait\n', 'latin1')
const CRLF = Buffer.from('first\r\nsecond\r\n')
// A replace preview without its check (asserted to be a SHA-256 in hex); any well-formed check, for refusals that come first.
const checked = preview => { assert.match(preview.check, /^[a-f0-9]{64}$/); const { check, ...rest } = preview; return rest }
const ANY_CHECK = '0'.repeat(64)

// Overleaf's side, in memory: docs (lines + version) and files (hash + bytes) by path, with hooks to type "meanwhile".
function fakeOverleaf() {
  const projects = new Map(), blobs = new Map(), hooks = {}
  let next = 0
  const sha = bytes => crypto.createHash('sha1').update(bytes).digest('hex')
  const entries = id => { const project = projects.get(id); if (!project || project.deleted) throw Object.assign(new Error('project not found'), { name: 'NotFoundError' }); return project.entries }
  const byId = (id, docId) => [...entries(id).values()].find(entry => entry.id === docId)
  const rel = target => { assert.ok(target.startsWith('/'), target); return target.slice(1) }
  const id = () => (++next).toString(16).padStart(24, '0')
  const deps = {
    create: async (userId, name) => { const projectId = id(); projects.set(projectId, { owner: userId, name, entries: new Map(), deleted: false, main: null }); return projectId },
    destroy: async projectId => { projects.get(projectId).deleted = true },
    setMain: async projectId => { projects.get(projectId).main = [...entries(projectId).keys()].find(name => name.endsWith('.tex')) ?? null },
    flush: async () => {},
    docs: async projectId => [...entries(projectId)].filter(([, entry]) => entry.kind === 'doc').map(([name, entry]) => ({ path: '/' + name, id: entry.id, lines: [...entry.lines] })),
    files: async projectId => [...entries(projectId)].filter(([, entry]) => entry.kind === 'file').map(([name, entry]) => ({ path: '/' + name, id: entry.id, hash: entry.hash })),
    tree: async projectId => {
      await hooks.tree?.(projectId)
      const list = [...entries(projectId)]
      return { docs: list.filter(([, entry]) => entry.kind === 'doc').map(([name, entry]) => ({ path: '/' + name, id: entry.id })), files: list.filter(([, entry]) => entry.kind === 'file').map(([name, entry]) => ({ path: '/' + name, id: entry.id, hash: entry.hash })) }
    },
    readBlob: async (projectId, hash, target) => fs.writeFile(target, blobs.get(hash)),
    // afterReadDoc: someone types between Writer's read and its write.
    readDoc: async (projectId, docId) => { const entry = byId(projectId, docId), doc = entry ? { lines: [...entry.lines], version: entry.version } : null; await hooks.afterReadDoc?.(projectId, docId); return doc },
    writeDoc: async (projectId, docId, lines, expectedVersion, userId) => {
      const entry = byId(projectId, docId)
      if (!entry || entry.version !== expectedVersion) return 'conflict'
      Object.assign(entry, { lines: [...lines], version: entry.version + 1, by: userId })
      return 'ok'
    },
    upsertDoc: async (projectId, target, lines, userId) => { const name = rel(target); entries(projectId).set(name, { kind: 'doc', id: id(), lines: [...lines], version: 1, by: userId }) },
    upsertFile: async (projectId, target, fsPath, userId) => {
      const name = rel(target)
      if (name.includes('refuse-me')) throw Object.assign(new Error('invalid element name'), { name: 'InvalidNameError' })
      const bytes = await fs.readFile(fsPath), hash = sha(bytes)
      blobs.set(hash, bytes)
      entries(projectId).set(name, { kind: 'file', id: id(), hash, by: userId })
    },
    remove: async (projectId, target) => { if (!entries(projectId).delete(rel(target))) throw Object.assign(new Error('not found'), { name: 'NotFoundError' }) },
  }
  return {
    deps, hooks, projects,
    read: (projectId, name) => { const entry = entries(projectId).get(name); return !entry ? undefined : entry.kind === 'doc' ? entry.lines.join('\n') : blobs.get(entry.hash) },
    kind: (projectId, name) => entries(projectId).get(name)?.kind,
    // A person typing: the doc's text changes and its version moves on.
    type: (projectId, name, text) => { const entry = entries(projectId).get(name); entry.lines = text.split('\n'); entry.version++ },
    seed: async (projectId, name, content) => {
      if (typeof content === 'string') entries(projectId).set(name, { kind: 'doc', id: id(), lines: content.split('\n'), version: 1 })
      else { const hash = sha(content); blobs.set(hash, content); entries(projectId).set(name, { kind: 'file', id: id(), hash }) }
    },
    paths: projectId => [...entries(projectId).keys()].sort(),
  }
}

async function setup({ files = {}, links = {}, sync: syncOverride, onError, github } = {}) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'git-ops-'))
  const root = path.join(tmp, 'root'), bare = path.join(root, 'repo.git'), work = path.join(tmp, 'work'), home = path.join(tmp, 'home')
  await fs.mkdir(root); await fs.mkdir(home)
  const env = { PATH: '/usr/bin:/bin', HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', LC_ALL: 'C' }
  const sh = (cwd, ...args) => execFileSync('/usr/bin/git', ['-c', 'user.name=Repo Person', '-c', 'user.email=repo@example.com', '-c', 'init.defaultBranch=main', '-c', 'protocol.file.allow=always', '-c', 'core.autocrlf=false', ...args], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
  sh(root, 'init', '-q', '--bare', bare)
  sh(tmp, 'clone', '-q', 'file://' + bare, work)
  async function commit(change = {}, { linkMap = {}, remove = [], message = 'repository change' } = {}) {
    sh(work, 'pull', '-q', '--ff-only', 'origin', 'main').toString()
    for (const [name, content] of Object.entries(change)) { await fs.mkdir(path.dirname(path.join(work, name)), { recursive: true }); await fs.writeFile(path.join(work, name), content) }
    for (const [name, target] of Object.entries(linkMap)) await fs.symlink(target, path.join(work, name))
    for (const name of remove) sh(work, 'rm', '-q', '--', name)
    const names = [...Object.keys(change), ...Object.keys(linkMap)]
    if (names.length) sh(work, 'add', '--', ...names)
    sh(work, 'commit', '-q', '-m', message)
    sh(work, 'push', '-q', 'origin', 'HEAD:main')
    return tip()
  }
  const tip = (ref = 'main') => sh(bare, 'rev-parse', ref).toString().trim()
  const show = (name, ref = 'main') => sh(bare, 'show', ref + ':' + name)
  const has = (name, ref = 'main') => { try { sh(bare, 'cat-file', '-e', ref + ':' + name); return true } catch { return false } }
  const head = (format, ref = 'main') => sh(bare, 'log', '-1', '--format=' + format, ref).toString().trim()
  if (Object.keys(files).length || Object.keys(links).length) {
    // The pull in commit() needs a first commit on the remote: make it directly.
    for (const [name, content] of Object.entries(files)) { await fs.mkdir(path.dirname(path.join(work, name)), { recursive: true }); await fs.writeFile(path.join(work, name), content) }
    for (const [name, target] of Object.entries(links)) await fs.symlink(target, path.join(work, name))
    sh(work, 'add', '-A'); sh(work, 'commit', '-q', '-m', 'first'); sh(work, 'push', '-q', 'origin', 'HEAD:main')
  }
  const git = createGit({ tempRoot: path.join(tmp, 'run'), testRoot: root })
  const sync = syncOverride ?? createSync({ git })
  const overleaf = fakeOverleaf()
  const logs = []
  const project = createWriterProject({ ...overleaf.deps, textExtensions: ['tex', 'bib', 'txt', 'md', 'sty', 'cls'], editableFilenames: ['latexmkrc'], maxDocLength: 2 * 1024 * 1024, onError: (error, context) => logs.push({ context, name: error?.name, message: error?.message }) })
  const store = createGitStore({ credentials: createMemoryCollection(), links: createMemoryCollection() })
  const dataDir = path.join(tmp, 'data')
  const ops = createOperations({ store, vault: createVault(SECRET), git, sync, project, dataDir, scratchDir: path.join(dataDir, 'git', '.scratch'), testRoot: root, ...(github === undefined ? {} : { github }), onError: onError ?? ((error, context) => logs.push({ context, name: error?.name, message: error?.message })) })
  const remote = 'file://' + bare
  const token = async (user = ALICE, label = 'Mine') => (await ops.credentials.add(user.id, { kind: 'overleaf', label, secret: TOKEN })).id
  // Clone the repository into a new project for Alice and wait for it.
  async function cloned(options = {}) {
    const credentialId = await token()
    const { job } = await ops.clone.start(ALICE, { remote, credentialId, ...options })
    await ops.wait(job)
    const state = ops.clone.state(ALICE.id, job)
    assert.equal(state.state, 'done', JSON.stringify(state))
    return { projectId: state.projectId, credentialId, state, job }
  }
  async function run(action, projectId, user, input) {
    assert.deepEqual(await ops[action](projectId, user, input), { started: true })
    await ops.wait(projectId)
    const status = await ops.status(projectId, user.id, true)
    assert.equal(status.job.action, action)
    return status.job
  }
  // Replace one side: the job, waited for. -> the job as the status shows it
  async function replaced(projectId, user, input) {
    assert.deepEqual(await ops.replace(projectId, user, input), { started: true })
    await ops.wait(projectId)
    const status = await ops.status(projectId, user.id, true)
    assert.equal(status.job.action, 'replace-' + input.side)
    return status.job
  }
  const copy = projectId => path.join(dataDir, 'git', projectId)
  return { tmp, root, bare, work, sh, commit, tip, show, has, head, git, sync, overleaf, project, store, ops, logs, remote, token, cloned, run, replaced, copy, dataDir, done: () => fs.rm(tmp, { recursive: true, force: true }) }
}

async function sshKey(dir) {
  const file = path.join(dir, 'id_test')
  execFileSync('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'test@example.com', '-f', file], { env: { PATH: '/usr/bin:/bin' } })
  return { text: await fs.readFile(file, 'utf8'), fingerprint: execFileSync('/usr/bin/ssh-keygen', ['-l', '-E', 'sha256', '-f', file + '.pub']).toString().split(' ')[1] }
}

test('Writer path names follow Overleaf SafePath: what upstream refuses is refused here', () => {
  for (const name of ['main.tex', 'sec/intro.tex', '-x.tex', 'a b/c d.tex', 'a/prototype', 'café.tex', '.latexmkrc']) assert.equal(writerPath(name), true, name)
  for (const name of ['a*b.tex', ' x.tex', 'x.tex ', 'dir /x.tex', 'prototype', '__proto__', 'emoji\u{1F600}.tex', 'a\\b.tex', 'a\u0085b.tex', 'a\u007fb', '', 'a//b', '.', 'a/..', 'x'.repeat(1025)]) assert.equal(writerPath(name), false, JSON.stringify(name))
})

test('jobs: two at a time on the server, one per key, results kept ten minutes', async () => {
  let now = 0
  const jobs = createJobs({ clock: () => now })
  const gates = []
  const one = jobs.reserve('p1', { action: 'pull' }), two = jobs.reserve('p2', { action: 'push' })
  assert.throws(() => jobs.reserve('p1', { action: 'push' }), error => error.status === 409)
  assert.throws(() => jobs.reserve('p3', { action: 'pull' }), error => error.status === 429 && error.message === 'Writer is busy with other Git work. Try again shortly.')
  one.run(() => new Promise(resolve => gates.push(resolve)))
  two.release()
  const three = jobs.reserve('p3', { action: 'pull' })
  three.run(async () => { throw Object.assign(new Error('boom'), { status: 400 }) }, error => error.message)
  gates[0]({ status: 'done' })
  await jobs.wait('p1'); await jobs.wait('p3')
  assert.equal(jobs.get('p1').state, 'done'); assert.deepEqual(jobs.get('p1').result, { status: 'done' })
  assert.equal(jobs.get('p3').state, 'failed'); assert.equal(jobs.get('p3').error, 'boom')
  assert.equal(jobs.get('p2'), null)
  now += 10 * 60 * 1000 + 1
  assert.equal(jobs.get('p1'), null)
})

test('credentials: saved sealed for their owner only, listed without the secret, at most ten', async () => {
  const s = await setup()
  try {
    const key = await sshKey(s.tmp)
    const saved = await s.ops.credentials.add(ALICE.id, { kind: 'ssh', label: '  Laptop\nkey ', secret: key.text })
    assert.deepEqual(Object.keys(saved).sort(), ['createdAt', 'fingerprint', 'id', 'kind', 'label'])
    assert.equal(saved.kind, 'ssh'); assert.equal(saved.label, 'Laptop key'); assert.equal(saved.fingerprint, key.fingerprint)
    const token = await s.ops.credentials.add(ALICE.id, { kind: 'overleaf', label: '', secret: '  ' + TOKEN + '\n' })
    assert.equal(token.label, 'Overleaf token'); assert.match(token.fingerprint, /^SHA256:[A-Za-z0-9+/]{43}$/)
    const listed = await s.ops.credentials.list(ALICE.id)
    assert.deepEqual(listed.map(row => row.id), [saved.id, token.id])
    const text = JSON.stringify(listed)
    for (const secret of [key.text.split('\n')[1], TOKEN, 'sealed', 'v1.']) assert.ok(!text.includes(secret), secret)
    // Sealed at rest, bound to the owner.
    const row = await s.store.credentials.get(ALICE.id, saved.id)
    assert.ok(row.sealed.startsWith('v1.') && !row.sealed.includes(key.text.split('\n')[1]))
    assert.equal(createVault(SECRET).open(row.sealed, ALICE.id), key.text)
    assert.throws(() => createVault(SECRET).open(row.sealed, BOB.id))
    // Another person's id finds nothing.
    assert.deepEqual(await s.ops.credentials.list(BOB.id), [])
    await assert.rejects(s.ops.credentials.remove(BOB.id, saved.id), error => error.status === 404)
    await assert.rejects(s.ops.credentials.add(ALICE.id, { kind: 'password', secret: 'x' }), error => error.status === 400)
    await assert.rejects(s.ops.credentials.add(ALICE.id, { kind: 'overleaf', secret: 'short' }), error => error.status === 400 && error.message === 'This does not look like an Overleaf git token.')
    await assert.rejects(s.ops.credentials.add(ALICE.id, { kind: 'ssh', secret: 'not a key' }), error => error.status === 400)
    for (let n = 2; n < 10; n++) await s.ops.credentials.add(ALICE.id, { kind: 'overleaf', label: 'T' + n, secret: TOKEN })
    await assert.rejects(s.ops.credentials.add(ALICE.id, { kind: 'overleaf', secret: TOKEN }), error => error.status === 400 && /10/.test(error.message))
    assert.deepEqual(await s.ops.credentials.remove(ALICE.id, saved.id), { removed: true })
    assert.equal((await s.ops.credentials.list(ALICE.id)).length, 9)
  } finally { await s.done() }
})

test('clone: a new project with the folders, links and refused names listed, the link recorded', async () => {
  const s = await setup({ files: { 'main.tex': BODY, 'sec/intro.tex': 'Intro\n', 'fig/a.png': PNG, 'old/latin.tex': LATIN, 'crlf.tex': CRLF, 'a*b.tex': 'star\n', 'refs.bib': '@book{x}\n' }, links: { 'link.tex': '/etc/passwd' } })
  try {
    const { projectId, state } = await s.cloned()
    const p = s.overleaf.projects.get(projectId)
    assert.equal(p.owner, ALICE.id); assert.equal(p.name, 'repo'); assert.equal(p.main, 'crlf.tex')
    assert.deepEqual(s.overleaf.paths(projectId), ['crlf.tex', 'fig/a.png', 'main.tex', 'old/latin.tex', 'refs.bib', 'sec/intro.tex'])
    assert.equal(s.overleaf.kind(projectId, 'main.tex'), 'doc'); assert.equal(s.overleaf.read(projectId, 'main.tex'), BODY)
    assert.equal(s.overleaf.kind(projectId, 'fig/a.png'), 'file'); assert.deepEqual(s.overleaf.read(projectId, 'fig/a.png'), PNG)
    // Not UTF-8: kept as a file, so its bytes never change. CRLF text is a doc with LF lines.
    assert.equal(s.overleaf.kind(projectId, 'old/latin.tex'), 'file'); assert.deepEqual(s.overleaf.read(projectId, 'old/latin.tex'), LATIN)
    assert.equal(s.overleaf.read(projectId, 'crlf.tex'), 'first\nsecond\n')
    assert.deepEqual(state.skipped, [{ path: 'link.tex', reason: 'link' }, { path: 'a*b.tex', reason: 'name' }])
    const status = await s.ops.status(projectId, ALICE.id, true)
    assert.deepEqual(status.link, { host: 'test', display: 'test/repo.git', branch: 'main', lastSync: { at: status.link.lastSync.at, name: 'Alice Writer', action: 'clone', commit: s.tip() } })
    assert.ok((await fs.stat(path.join(s.copy(projectId), '.git'))).isDirectory())
    assert.deepEqual(await fs.readdir(path.join(s.dataDir, 'git', '.scratch')), [])
    // A push that changed nothing Writer holds leaves every repository byte as it was, refused names and links too.
    const before = s.tip()
    const job = await s.run('push', projectId, ALICE, { message: 'nothing' })
    assert.equal(job.state, 'done'); assert.equal(job.result.status, 'up-to-date'); assert.equal(s.tip(), before)
    s.overleaf.type(projectId, 'main.tex', BODY.replace('line two', 'line two, edited'))
    const pushed = await s.run('push', projectId, ALICE, { message: 'Edit two' })
    assert.equal(pushed.result.status, 'done'); assert.equal(pushed.result.pushed, true)
    assert.deepEqual(s.show('old/latin.tex'), LATIN); assert.deepEqual(s.show('crlf.tex'), CRLF); assert.equal(s.show('a*b.tex').toString(), 'star\n')
    assert.equal(s.show('link.tex').toString(), '/etc/passwd')
    assert.equal(s.show('main.tex').toString(), BODY.replace('line two', 'line two, edited'))
  } finally { await s.done() }
})

test('clone: a branch, a name, the same request twice; refused addresses and access fail before anything starts', async () => {
  const s = await setup({ files: { 'main.tex': BODY } })
  try {
    s.sh(s.work, 'push', '-q', 'origin', 'HEAD:draft')
    const credentialId = await s.token()
    const requestId = crypto.randomUUID()
    // A double click: both requests at once, one job and one project.
    const [first, again] = await Promise.all([1, 2].map(() => s.ops.clone.start(ALICE, { remote: s.remote, branch: 'draft', credentialId, name: 'My / paper', requestId })))
    assert.deepEqual(again, first)
    assert.deepEqual(await s.ops.clone.start(ALICE, { remote: s.remote, branch: 'draft', credentialId, name: 'My / paper', requestId }), first)
    await assert.rejects(s.ops.clone.start(BOB, { remote: s.remote, credentialId, requestId }), error => error.status === 409)
    await s.ops.wait(first.job)
    const state = s.ops.clone.state(ALICE.id, first.job)
    assert.equal(s.overleaf.projects.get(state.projectId).name, 'My paper')
    assert.equal(s.overleaf.projects.size, 1)
    assert.equal((await s.ops.status(state.projectId, ALICE.id, true)).link.branch, 'draft')
    // Only the starter reads the job.
    assert.throws(() => s.ops.clone.state(BOB.id, first.job), error => error.status === 404)
    assert.throws(() => s.ops.clone.state(ALICE.id, 'f'.repeat(32)), error => error.status === 404)
    await assert.rejects(s.ops.clone.start(ALICE, { remote: 'https://gitlab.com/o/n', credentialId }), error => error.status === 400 && error.message === 'Use a GitHub or Overleaf repository address.')
    await assert.rejects(s.ops.clone.start(ALICE, { remote: s.remote, branch: 'a..b', credentialId }), error => error.status === 400)
    await assert.rejects(s.ops.clone.start(BOB, { remote: s.remote, credentialId }), error => error.status === 404)
    await assert.rejects(s.ops.clone.start(BOB, { remote: s.remote }), error => error.status === 400 && error.message === 'Add your own Git access first.')
    const key = await sshKey(s.tmp)
    const ssh = await s.ops.credentials.add(ALICE.id, { kind: 'ssh', secret: key.text })
    await assert.rejects(s.ops.clone.start(ALICE, { remote: 'https://git.overleaf.com/' + 'c'.repeat(24), credentialId: ssh.id }), error => error.status === 400 && /Overleaf token/.test(error.message))
    // Alice has two now, and must choose.
    await assert.rejects(s.ops.clone.start(ALICE, { remote: s.remote }), error => error.status === 400 && error.message === 'Choose which Git access to use.')
  } finally { await s.done() }
})

test('clone: a failure after the project exists destroys it and its working copy; the message is generic', async () => {
  const s = await setup({ files: { 'main.tex': BODY } })
  try {
    s.overleaf.hooks.tree = async () => { throw new Error('database unavailable ' + TOKEN) }
    const credentialId = await s.token()
    const { job } = await s.ops.clone.start(ALICE, { remote: s.remote, credentialId })
    await s.ops.wait(job)
    const state = s.ops.clone.state(ALICE.id, job)
    assert.deepEqual(state, { state: 'failed', error: 'Writer could not finish the Git work. Try again shortly.' })
    const [made] = s.overleaf.projects.values()
    assert.equal(made.deleted, true)
    assert.deepEqual(await fs.readdir(path.join(s.dataDir, 'git')).then(list => list.filter(name => name !== '.scratch')), [])
    assert.deepEqual(await fs.readdir(path.join(s.dataDir, 'git', '.scratch')), [])
    // The detail is logged, without the secret.
    const logged = JSON.stringify(s.logs)
    assert.match(logged, /database unavailable/); assert.ok(!logged.includes(TOKEN))
    // A repository git cannot read: git's own message, as text.
    await fs.mkdir(path.join(s.root, 'empty.git'))
    const bad = await s.ops.clone.start(ALICE, { remote: 'file://' + path.join(s.root, 'empty.git'), credentialId })
    await s.ops.wait(bad.job)
    const failed = s.ops.clone.state(ALICE.id, bad.job)
    assert.equal(failed.state, 'failed'); assert.match(failed.error, /repository/i)
    assert.equal(s.overleaf.projects.size, 1)
    assert.deepEqual(await fs.readdir(path.join(s.dataDir, 'git', '.scratch')), [], 'a failed clone leaves no scratch folder')
  } finally { await s.done() }
})

test('pull: the repository\'s changes reach Writer, deletions too; the last sync is recorded', async () => {
  const s = await setup({ files: { 'main.tex': BODY, 'old.tex': 'old\n', 'fig/a.png': PNG } })
  try {
    const { projectId } = await s.cloned()
    const commit = await s.commit({ 'main.tex': BODY.replace('line two', 'line two from git'), 'sec/new.tex': 'New\n', 'fig/b.png': PNG }, { remove: ['old.tex'] })
    const job = await s.run('pull', projectId, ALICE, {})
    assert.equal(job.state, 'done'); assert.equal(job.by, 'Alice Writer')
    assert.deepEqual(job.result, { status: 'done', changed: ['fig/b.png', 'main.tex', 'old.tex', 'sec/new.tex'], kept: [], conflicts: [], skipped: [], pushed: false })
    assert.equal(s.overleaf.read(projectId, 'main.tex'), BODY.replace('line two', 'line two from git'))
    assert.equal(s.overleaf.read(projectId, 'old.tex'), undefined)
    assert.equal(s.overleaf.kind(projectId, 'sec/new.tex'), 'doc'); assert.equal(s.overleaf.kind(projectId, 'fig/b.png'), 'file')
    const status = await s.ops.status(projectId, ALICE.id, true)
    assert.equal(status.link.lastSync.action, 'pull'); assert.equal(status.link.lastSync.commit, commit); assert.equal(status.link.lastSync.name, 'Alice Writer')
    // Nothing new: up to date.
    assert.equal((await s.run('pull', projectId, ALICE, {})).result.status, 'up-to-date')
    // A pull where Writer has edits commits them locally only: the repository is not changed.
    s.overleaf.type(projectId, 'main.tex', BODY.replace('line seven', 'line seven in Writer').replace('line two', 'line two from git'))
    assert.equal((await s.run('pull', projectId, ALICE, {})).result.status, 'done')
    assert.equal(s.tip(), commit)
  } finally { await s.done() }
})

test('an edit made while a pull writes back is kept and listed; the next pull merges it, and the push keeps both', async () => {
  const s = await setup({ files: { 'main.tex': BODY } })
  try {
    const { projectId } = await s.cloned()
    await s.commit({ 'main.tex': BODY.replace('line two', 'line two from git') })
    const mine = BODY.replace('line seven', 'line seven typed meanwhile')
    s.overleaf.hooks.tree = async () => { s.overleaf.hooks.tree = null; s.overleaf.type(projectId, 'main.tex', mine) }
    const first = await s.run('pull', projectId, ALICE, {})
    assert.deepEqual(first.result.kept, ['main.tex']); assert.deepEqual(first.result.changed, [])
    assert.equal(s.overleaf.read(projectId, 'main.tex'), mine)
    const second = await s.run('pull', projectId, ALICE, {})
    assert.deepEqual(second.result.changed, ['main.tex']); assert.deepEqual(second.result.kept, [])
    const both = BODY.replace('line seven', 'line seven typed meanwhile').replace('line two', 'line two from git')
    assert.equal(s.overleaf.read(projectId, 'main.tex'), both)
    assert.equal((await s.run('push', projectId, ALICE, {})).result.pushed, true)
    assert.equal(s.show('main.tex').toString(), both)
    // Typing between the read and the write (the version moved): the write is refused and the text kept too.
    await s.commit({ 'main.tex': both.replace('line four', 'line four from git') })
    const late = both.replace('line eight', 'line eight typed late')
    s.overleaf.hooks.afterReadDoc = async () => { s.overleaf.hooks.afterReadDoc = null; s.overleaf.type(projectId, 'main.tex', late) }
    const raced = await s.run('pull', projectId, ALICE, {})
    assert.deepEqual(raced.result.kept, ['main.tex'])
    assert.equal(s.overleaf.read(projectId, 'main.tex'), late)
    await s.run('pull', projectId, ALICE, {})
    assert.equal(s.overleaf.read(projectId, 'main.tex'), late.replace('line four', 'line four from git'))
  } finally { await s.done() }
})

test('a repository file Writer refuses to hold is listed, and later pushes never delete it', async () => {
  const s = await setup({ files: { 'main.tex': BODY } })
  try {
    const { projectId } = await s.cloned()
    await s.commit({ 'a*b.tex': 'star\n', 'refuse-me.png': PNG, 'sec/ok.tex': 'ok\n' })
    const job = await s.run('pull', projectId, ALICE, {})
    assert.deepEqual(job.result.changed, ['sec/ok.tex'])
    assert.deepEqual(job.result.skipped, [{ path: 'a*b.tex', reason: 'name' }, { path: 'refuse-me.png', reason: 'name' }])
    s.overleaf.type(projectId, 'main.tex', BODY.replace('line five', 'line five edited'))
    for (let round = 0; round < 2; round++) {
      const pushed = await s.run('push', projectId, ALICE, { message: 'Round ' + round })
      assert.equal(pushed.result.pushed, round === 0, JSON.stringify(pushed))
      assert.deepEqual(pushed.result.skipped.map(item => item.path), ['a*b.tex', 'refuse-me.png'])
      assert.ok(s.has('a*b.tex')); assert.ok(s.has('refuse-me.png')); assert.ok(s.has('sec/ok.tex'))
    }
    assert.equal(s.show('main.tex').toString(), BODY.replace('line five', 'line five edited'))
  } finally { await s.done() }
})

test('a name Writer cannot hold does not hold the merge base back: an edit next to a pulled change is no conflict', async () => {
  const s = await setup({ files: { 'main.tex': 'a\nb\nc\nd\n' } })
  try {
    const { projectId } = await s.cloned()
    await s.commit({ 'main.tex': 'a\nB\nc\nd\n', 'a*b.tex': 'star\n' })
    const first = await s.run('pull', projectId, ALICE, {})
    assert.deepEqual(first.result.changed, ['main.tex'])
    assert.deepEqual(first.result.skipped, [{ path: 'a*b.tex', reason: 'name' }])
    s.overleaf.type(projectId, 'main.tex', 'a\nB\nC\nd\n')
    for (const [action, status] of [['pull', 'done'], ['pull', 'up-to-date'], ['push', 'done']]) {
      const job = await s.run(action, projectId, ALICE, {})
      assert.equal(job.result.status, status, JSON.stringify(job.result))
      assert.deepEqual(job.result.conflicts, [])
      assert.deepEqual(job.result.skipped, [{ path: 'a*b.tex', reason: 'name' }])
      assert.equal(s.overleaf.read(projectId, 'main.tex'), 'a\nB\nC\nd\n')
    }
    assert.equal(s.show('main.tex').toString(), 'a\nB\nC\nd\n')
    assert.equal(s.show('a*b.tex').toString(), 'star\n')
  } finally { await s.done() }
})

test('the skipped list a job keeps and serves is at most 200 entries plus a count of the rest', async () => {
  const links = Object.fromEntries(Array.from({ length: 205 }, (_, n) => ['l' + String(n).padStart(3, '0') + '.tex', 'main.tex']))
  const s = await setup({ files: { 'main.tex': BODY }, links })
  try {
    const { projectId, state } = await s.cloned()
    assert.equal(state.skipped.length, 200); assert.equal(state.skippedMore, 5)
    assert.deepEqual(state.skipped[0], { path: 'l000.tex', reason: 'link' })
    const job = await s.run('pull', projectId, ALICE, {})
    assert.equal(job.result.skipped.length, 200); assert.equal(job.result.skippedMore, 5)
    const small = await setup({ files: { 'main.tex': BODY }, links: { 'l.tex': 'main.tex' } })
    try {
      const cloned = await small.cloned()
      assert.equal('skippedMore' in cloned.state, false)
      assert.equal('skippedMore' in (await small.run('pull', cloned.projectId, ALICE, {})).result, false)
    } finally { await small.done() }
  } finally { await s.done() }
})

test('push: Writer\'s changes reach the repository under the person\'s name and message', async () => {
  const s = await setup({ files: { 'main.tex': BODY, 'gone.tex': 'gone\n' } })
  try {
    const { projectId } = await s.cloned()
    s.overleaf.type(projectId, 'main.tex', BODY.replace('line three', 'line three from Writer'))
    await s.overleaf.seed(projectId, 'sec/added.tex', 'Added\n')
    s.overleaf.projects.get(projectId).entries.delete('gone.tex')
    const job = await s.run('push', projectId, ALICE, { message: '  Revise\nsection three  ' })
    assert.equal(job.result.status, 'done'); assert.equal(job.result.pushed, true)
    assert.equal(s.show('main.tex').toString(), BODY.replace('line three', 'line three from Writer'))
    assert.equal(s.show('sec/added.tex').toString(), 'Added\n'); assert.equal(s.has('gone.tex'), false)
    assert.equal(s.head('%an <%ae>|%s'), 'Alice Writer <alice@example.com>|Revise section three')
    const status = await s.ops.status(projectId, ALICE.id, true)
    assert.equal(status.link.lastSync.action, 'push'); assert.equal(status.link.lastSync.commit, s.tip())
    // The default message, and a name from the email when the account has none.
    await s.token(BOB)
    s.overleaf.type(projectId, 'main.tex', 'Bob was here\n')
    await s.run('push', projectId, BOB, {})
    assert.equal(s.head('%an <%ae>|%s'), 'bob.reader <bob.reader@example.com>|Update from Writer')
    await assert.rejects(s.ops.push(projectId, ALICE, { message: 'x'.repeat(201) }), error => error.status === 400)
  } finally { await s.done() }
})

test('both sides changed the same line: a conflict changes nothing; then each choice gives its version', async () => {
  const s = await setup({ files: { 'main.tex': BODY } })
  try {
    const { projectId } = await s.cloned()
    const remoteTip = await s.commit({ 'main.tex': BODY.replace('line two', 'line two in the repository') })
    s.overleaf.type(projectId, 'main.tex', BODY.replace('line two', 'line two in Writer'))
    const job = await s.run('push', projectId, ALICE, {})
    assert.deepEqual(job.result, { status: 'conflict', changed: [], kept: [], conflicts: ['main.tex'], skipped: [], pushed: false })
    assert.equal(s.tip(), remoteTip); assert.equal(s.overleaf.read(projectId, 'main.tex'), BODY.replace('line two', 'line two in Writer'))
    await assert.rejects(s.ops.pull(projectId, ALICE, { prefer: 'mine' }), error => error.status === 400)
    const taken = await s.run('pull', projectId, ALICE, { prefer: 'repository' })
    assert.equal(taken.result.status, 'done')
    assert.equal(s.overleaf.read(projectId, 'main.tex'), BODY.replace('line two', 'line two in the repository'))
    await s.commit({ 'main.tex': BODY.replace('line two', 'line two, again in the repository') })
    s.overleaf.type(projectId, 'main.tex', BODY.replace('line two', 'line two, again in Writer'))
    assert.equal((await s.run('push', projectId, ALICE, {})).result.status, 'conflict')
    const kept = await s.run('push', projectId, ALICE, { prefer: 'writer' })
    assert.equal(kept.result.pushed, true)
    assert.equal(s.show('main.tex').toString(), BODY.replace('line two', 'line two, again in Writer'))
  } finally { await s.done() }
})

test('a choice per file: each conflicted file takes its side; a file the choice leaves out is a conflict again, alone', async () => {
  const s = await setup({ files: { 'main.tex': BODY, 'notes.tex': 'notes\n', 'fig/a.png': PNG } })
  try {
    const { projectId } = await s.cloned()
    const remoteTip = await s.commit({ 'main.tex': BODY.replace('line two', 'line two in the repository'), 'notes.tex': 'notes, repository\n', 'fig/a.png': Buffer.concat([PNG, Buffer.from([0, 9])]) })
    s.overleaf.type(projectId, 'main.tex', BODY.replace('line two', 'line two in Writer'))
    s.overleaf.type(projectId, 'notes.tex', 'notes, Writer\n')
    await s.overleaf.seed(projectId, 'fig/a.png', Buffer.concat([PNG, Buffer.from([0, 8])]))
    const first = await s.run('push', projectId, ALICE, { message: 'Mixed' })
    assert.equal(first.result.status, 'conflict')
    assert.deepEqual(first.result.conflicts, ['fig/a.png', 'main.tex', 'notes.tex'])
    // Refused shapes, before anything starts.
    const many = Object.fromEntries(Array.from({ length: 501 }, (_, n) => ['f' + n + '.tex', 'writer']))
    for (const prefer of [many, ['writer'], { 'main.tex': 'mine' }, { '.git/config': 'writer' }, { 'a//b': 'writer' }, 5, true])
      await assert.rejects(s.ops.push(projectId, ALICE, { prefer }), error => error.status === 400 && error.message === 'Choose how to continue.', JSON.stringify(prefer).slice(0, 40))
    await assert.rejects(s.ops.push(projectId, ALICE, { prefer: 'mine' }), error => error.status === 400)
    // notes.tex is not mentioned: asked again, alone; nothing changed anywhere.
    const again = await s.run('push', projectId, ALICE, { message: 'Mixed', prefer: { 'main.tex': 'writer', 'fig/a.png': 'repository' } })
    assert.deepEqual(again.result, { status: 'conflict', changed: [], kept: [], conflicts: ['notes.tex'], skipped: [], pushed: false })
    assert.equal(s.tip(), remoteTip)
    assert.equal(s.overleaf.read(projectId, 'notes.tex'), 'notes, Writer\n')
    const done = await s.run('push', projectId, ALICE, { message: 'Mixed', prefer: { 'main.tex': 'writer', 'fig/a.png': 'repository', 'notes.tex': 'repository' } })
    assert.equal(done.result.status, 'done'); assert.equal(done.result.pushed, true)
    assert.deepEqual(done.result.changed, ['fig/a.png', 'notes.tex'])
    assert.equal(s.show('main.tex').toString(), BODY.replace('line two', 'line two in Writer'))
    assert.equal(s.show('notes.tex').toString(), 'notes, repository\n')
    assert.deepEqual(s.show('fig/a.png'), Buffer.concat([PNG, Buffer.from([0, 9])]))
    assert.equal(s.overleaf.read(projectId, 'notes.tex'), 'notes, repository\n')
    assert.deepEqual(s.overleaf.read(projectId, 'fig/a.png'), Buffer.concat([PNG, Buffer.from([0, 9])]))
    assert.equal(s.overleaf.read(projectId, 'main.tex'), BODY.replace('line two', 'line two in Writer'))
    assert.equal(s.head('%s', 'main^1'), 'Mixed', 'Writer\'s commit carries the message')
  } finally { await s.done() }
})

test('paths of one conflict reach the job as a group; a choice that splits it changes nothing', async () => {
  const LONG = Array.from({ length: 40 }, (_, at) => 'line ' + at).join('\n') + '\n'
  const s = await setup({ files: { 'a.tex': LONG, 'main.tex': BODY } })
  try {
    const { projectId } = await s.cloned()
    s.sh(s.work, 'pull', '-q', '--ff-only', 'origin', 'main'); s.sh(s.work, 'mv', 'a.tex', 'c.tex')
    const remoteTip = await s.commit({ 'main.tex': BODY.replace('line two', 'line two in the repository') })
    s.overleaf.projects.get(projectId).entries.delete('a.tex')
    await s.overleaf.seed(projectId, 'b.tex', LONG)
    s.overleaf.type(projectId, 'main.tex', BODY.replace('line two', 'line two in Writer'))
    const first = await s.run('push', projectId, ALICE, {})
    assert.deepEqual(first.result, { status: 'conflict', changed: [], kept: [], conflicts: ['a.tex', 'b.tex', 'c.tex', 'main.tex'], groups: [['a.tex', 'b.tex', 'c.tex']], skipped: [], pushed: false })
    const split = await s.run('push', projectId, ALICE, { prefer: { 'a.tex': 'writer', 'b.tex': 'repository', 'c.tex': 'writer', 'main.tex': 'writer' } })
    assert.deepEqual(split.result, first.result)
    assert.equal(s.tip(), remoteTip)
    assert.deepEqual(s.overleaf.paths(projectId), ['b.tex', 'main.tex'])
    const done = await s.run('push', projectId, ALICE, { prefer: { 'a.tex': 'repository', 'b.tex': 'repository', 'c.tex': 'repository', 'main.tex': 'writer' } })
    assert.equal(done.result.status, 'done', JSON.stringify(done.result)); assert.equal(done.result.groups, undefined)
    assert.deepEqual(s.overleaf.paths(projectId), ['c.tex', 'main.tex'])
    assert.equal(s.has('b.tex'), false); assert.equal(s.show('c.tex').toString(), LONG)
  } finally { await s.done() }
})

test('a conflict too long to list whole reaches the job with how many more and the engine\'s sentence', async () => {
  const s = await setup({ files: { 'main.tex': BODY } })
  try {
    const { projectId } = await s.cloned()
    const listed = n => Array.from({ length: n }, (_, at) => 'c' + at + '.tex')
    const seen = []
    s.sync.sync = async options => {
      seen.push(options.prefer)
      return { status: 'conflict', changes: [], conflicts: listed(500), conflictsMore: 7, groups: [['c0.tex', 'c1.tex']], message: 'Choose one side for all of them.', skipped: [], pushed: false }
    }
    const job = await s.run('pull', projectId, ALICE, {})
    assert.deepEqual(job.result, { status: 'conflict', changed: [], kept: [], conflicts: listed(500), conflictsMore: 7, groups: [['c0.tex', 'c1.tex']], message: 'Choose one side for all of them.', skipped: [], pushed: false })
    await s.run('pull', projectId, ALICE, { prefer: { 'c0.tex': 'writer' } })
    assert.deepEqual(seen, [null, new Map([['c0.tex', 'writer']])])
  } finally { await s.done() }
})

test('a rewritten repository history stops the sync until the person continues; the removed commit never comes back', async () => {
  const s = await setup({ files: { 'main.tex': BODY } })
  try {
    const { projectId } = await s.cloned()
    const oops = await s.commit({ 'oops.tex': 'oops\n' }, { message: 'oops' })
    await s.run('pull', projectId, ALICE, {})
    const synced = (await s.ops.status(projectId, ALICE.id, true)).link.lastSync
    s.sh(s.work, 'reset', '-q', '--hard', 'HEAD~1')
    s.sh(s.work, 'push', '-q', '-f', 'origin', 'HEAD:main')
    const rewound = s.tip()
    s.overleaf.type(projectId, 'main.tex', BODY.replace('line two', 'line two in Writer'))
    for (const action of ['push', 'pull']) {
      const job = await s.run(action, projectId, ALICE, {})
      assert.deepEqual(job.result, { status: 'rewritten', changed: [], kept: [], conflicts: [], skipped: [], pushed: false, writerOnly: ['oops.tex'] })
      assert.equal(s.tip(), rewound)
      assert.deepEqual((await s.ops.status(projectId, ALICE.id, true)).link.lastSync, synced)
    }
    await assert.rejects(s.ops.push(projectId, ALICE, { accept: 'yes' }), error => error.status === 400 && error.message === 'Choose how to continue.')
    s.overleaf.projects.get(projectId).entries.delete('oops.tex')
    const job = await s.run('push', projectId, ALICE, { accept: 'rewritten' })
    assert.equal(job.result.status, 'conflict')
    assert.deepEqual(job.result.conflicts, ['main.tex'])
    const kept = await s.run('push', projectId, ALICE, { prefer: 'writer' })
    assert.equal(kept.result.status, 'done'); assert.equal(kept.result.pushed, true)
    assert.equal(s.show('main.tex').toString(), BODY.replace('line two', 'line two in Writer'))
    assert.ok(!s.sh(s.bare, 'rev-list', 'main').toString().includes(oops))
    assert.equal(s.has('oops.tex'), false)
  } finally { await s.done() }
})

test('replace Writer\'s files with the repository\'s: the preview is what the job does; Writer-only files go; nothing is pushed', async () => {
  const s = await setup({ files: { 'main.tex': BODY, 'sec/intro.tex': 'Intro\n', 'fig/a.png': PNG }, links: { 'link.tex': 'main.tex' } })
  try {
    const { projectId } = await s.cloned()
    const tip = await s.commit({ 'sec/intro.tex': 'Intro, repository\n', 'repo-only.tex': 'repository only\n', 'a*b.tex': 'star\n' })
    s.overleaf.type(projectId, 'main.tex', BODY.replace('line two', 'line two in Writer'))
    await s.overleaf.seed(projectId, 'writer-only.tex', 'Writer only\n')
    const copyHead = () => execFileSync('/usr/bin/git', ['rev-parse', 'HEAD'], { cwd: s.copy(projectId), env: { PATH: '/usr/bin:/bin' } }).toString().trim()
    const head = copyHead()
    const preview = await s.ops.replacePreview(projectId, ALICE, { side: 'writer' })
    assert.deepEqual(checked(preview), { status: 'ready', overwrite: 2, remove: 1, add: 1, sample: { overwrite: ['main.tex', 'sec/intro.tex'], remove: ['writer-only.tex'] } })
    assert.equal(copyHead(), head, 'a preview changes nothing')
    assert.deepEqual(s.overleaf.paths(projectId), ['fig/a.png', 'main.tex', 'sec/intro.tex', 'writer-only.tex'])
    assert.equal((await s.ops.status(projectId, ALICE.id, true)).job, null, 'a preview leaves no job behind')
    assert.deepEqual(await fs.readdir(path.join(s.dataDir, 'git', '.scratch')), [])
    const job = await s.replaced(projectId, ALICE, { side: 'writer', confirm: { overwrite: 2, remove: 1, add: 1, check: preview.check } })
    assert.equal(job.state, 'done', JSON.stringify(job))
    const { skipped, ...rest } = job.result
    assert.deepEqual(rest, { status: 'done', side: 'writer', changed: ['main.tex', 'repo-only.tex', 'sec/intro.tex', 'writer-only.tex'], kept: [], conflicts: [], pushed: false, overwrite: 2, remove: 1, add: 1 })
    assert.deepEqual(skipped.map(item => item.path + ':' + item.reason).sort(), ['a*b.tex:name', 'link.tex:link'])
    assert.deepEqual(s.overleaf.paths(projectId), ['fig/a.png', 'main.tex', 'repo-only.tex', 'sec/intro.tex'])
    assert.equal(s.overleaf.read(projectId, 'main.tex'), BODY)
    assert.equal(s.overleaf.read(projectId, 'sec/intro.tex'), 'Intro, repository\n')
    assert.equal(s.tip(), tip, 'nothing pushed')
    assert.equal((await s.ops.status(projectId, ALICE.id, true)).link.lastSync.action, 'replace-writer')
    // Afterwards: nothing new to pull, and an edit on each side merges.
    assert.equal((await s.run('pull', projectId, ALICE, {})).result.status, 'up-to-date')
    await s.commit({ 'main.tex': BODY.replace('line eight', 'line eight in the repository') })
    s.overleaf.type(projectId, 'main.tex', BODY.replace('line two', 'line two, later in Writer'))
    const pushed = await s.run('push', projectId, ALICE, {})
    assert.equal(pushed.result.status, 'done', JSON.stringify(pushed.result))
    const both = BODY.replace('line two', 'line two, later in Writer').replace('line eight', 'line eight in the repository')
    assert.equal(s.show('main.tex').toString(), both); assert.equal(s.overleaf.read(projectId, 'main.tex'), both)
    assert.equal(s.has('writer-only.tex'), false)
  } finally { await s.done() }
})

test('a file edited in Writer while its files are replaced is left as it is and listed; the next pull merges it', async () => {
  const s = await setup({ files: { 'main.tex': BODY, 'notes.tex': 'notes\n' } })
  try {
    const { projectId } = await s.cloned()
    await s.commit({ 'notes.tex': 'notes, repository\n' })
    s.overleaf.type(projectId, 'main.tex', BODY.replace('line two', 'line two in Writer'))
    const preview = await s.ops.replacePreview(projectId, ALICE, { side: 'writer' })
    assert.deepEqual([preview.overwrite, preview.remove, preview.add], [2, 0, 0])
    const typed = BODY.replace('line two', 'line two in Writer').replace('line seven', 'line seven typed meanwhile')
    s.overleaf.hooks.tree = async () => { s.overleaf.hooks.tree = null; s.overleaf.type(projectId, 'main.tex', typed) }
    const job = await s.replaced(projectId, ALICE, { side: 'writer', confirm: { overwrite: 2, remove: 0, add: 0, check: preview.check } })
    assert.deepEqual(job.result.kept, ['main.tex']); assert.deepEqual(job.result.changed, ['notes.tex'])
    assert.equal(s.overleaf.read(projectId, 'main.tex'), typed)
    assert.equal(s.overleaf.read(projectId, 'notes.tex'), 'notes, repository\n')
    const pulled = await s.run('pull', projectId, ALICE, {})
    assert.equal(pulled.result.status, 'done', JSON.stringify(pulled.result))
    assert.deepEqual(pulled.result.conflicts, [])
    assert.equal(s.overleaf.read(projectId, 'main.tex'), typed)
    assert.equal(s.overleaf.read(projectId, 'notes.tex'), 'notes, repository\n')
  } finally { await s.done() }
})

test('replace the repository\'s files with Writer\'s: pushed as one commit on the tip; Writer is not changed; links and refused names stay', async () => {
  const s = await setup({ files: { 'main.tex': BODY, 'other.tex': 'other\n' }, links: { 'link.tex': 'main.tex' } })
  try {
    const { projectId } = await s.cloned()
    const tip = await s.commit({ 'repo-only.tex': 'repository only\n', 'a*b.tex': 'star\n' })
    s.overleaf.type(projectId, 'main.tex', BODY.replace('line two', 'line two in Writer'))
    await s.overleaf.seed(projectId, 'sec/new.tex', 'New in Writer\n')
    const preview = await s.ops.replacePreview(projectId, ALICE, { side: 'repository' })
    assert.deepEqual(checked(preview), { status: 'ready', overwrite: 1, remove: 1, add: 1, sample: { overwrite: ['main.tex'], remove: ['repo-only.tex'] } })
    await assert.rejects(s.ops.replace(projectId, ALICE, { side: 'repository', confirm: { overwrite: 1, remove: 1, check: preview.check }, message: 'x'.repeat(201) }), error => error.status === 400)
    const job = await s.replaced(projectId, ALICE, { side: 'repository', confirm: { overwrite: 1, remove: 1, add: 1, check: preview.check }, message: 'Make it so' })
    assert.equal(job.state, 'done', JSON.stringify(job))
    assert.deepEqual({ ...job.result, skipped: undefined }, { status: 'done', side: 'repository', changed: [], kept: [], conflicts: [], skipped: undefined, pushed: true, overwrite: 1, remove: 1, add: 1 })
    assert.equal(s.head('%an|%s'), 'Alice Writer|Make it so')
    assert.equal(s.sh(s.bare, 'merge-base', '--is-ancestor', tip, 'main').toString(), '')
    assert.equal(s.show('main.tex').toString(), BODY.replace('line two', 'line two in Writer'))
    assert.equal(s.show('sec/new.tex').toString(), 'New in Writer\n')
    assert.equal(s.has('repo-only.tex'), false)
    assert.equal(s.show('a*b.tex').toString(), 'star\n'); assert.equal(s.show('link.tex').toString(), 'main.tex')
    assert.deepEqual(s.overleaf.paths(projectId), ['main.tex', 'other.tex', 'sec/new.tex'])
    assert.equal((await s.ops.status(projectId, ALICE.id, true)).link.lastSync.action, 'replace-repository')
    assert.equal((await s.run('pull', projectId, ALICE, {})).result.status, 'up-to-date')
    // The default message.
    s.overleaf.type(projectId, 'other.tex', 'other, Writer\n')
    const again = await s.ops.replacePreview(projectId, ALICE, { side: 'repository' })
    await s.replaced(projectId, ALICE, { side: 'repository', confirm: again })
    assert.equal(s.head('%s'), 'Replace with Writer\'s files')
  } finally { await s.done() }
})

test('replace: a stale confirmation fails the job and changes nothing; an empty repository; refused requests', async () => {
  const s = await setup({ files: { 'main.tex': BODY } })
  const STALE = 'The files changed since you looked. Check again.'
  try {
    const { projectId } = await s.cloned()
    s.overleaf.type(projectId, 'main.tex', BODY.replace('line two', 'line two in Writer'))
    for (const side of ['writer', 'repository']) {
      const preview = await s.ops.replacePreview(projectId, ALICE, { side })
      assert.equal(preview.overwrite, 1)
      const tip = await s.commit({ ['later-' + side + '.tex']: 'later\n' })
      const job = await s.replaced(projectId, ALICE, { side, confirm: { overwrite: preview.overwrite, remove: preview.remove, add: preview.add, check: preview.check } })
      assert.deepEqual([job.state, job.error], ['failed', STALE], side)
      assert.equal(s.tip(), tip)
      assert.equal(s.overleaf.read(projectId, 'main.tex'), BODY.replace('line two', 'line two in Writer'))
      assert.deepEqual(s.overleaf.paths(projectId), ['main.tex'])
    }
    for (const input of [{ side: 'both' }, {}, { side: 'writer', confirm: null }, { side: 'writer', confirm: { overwrite: '1', remove: 0 } }, { side: 'writer', confirm: { overwrite: 1, remove: 0, check: ANY_CHECK }, accept: 'yes' }, { side: 'writer', confirm: { overwrite: 1, remove: 0, add: 0 } }])
      await assert.rejects(s.ops.replace(projectId, ALICE, input), error => error.status === 400, JSON.stringify(input))
    await assert.rejects(s.ops.replacePreview(projectId, ALICE, { side: 'nope' }), error => error.status === 400)
    // One job per project: a replace while a pull runs is refused, and so is a preview.
    const running = s.ops.pull(projectId, ALICE, {})
    await assert.rejects(s.ops.replace(projectId, ALICE, { side: 'writer', confirm: { overwrite: 0, remove: 0, check: ANY_CHECK } }), error => error.status === 409)
    await assert.rejects(s.ops.replacePreview(projectId, ALICE, { side: 'writer' }), error => error.status === 409)
    await running; await s.ops.wait(projectId)
    // Not linked; and someone without their own access.
    const blank = await s.overleaf.deps.create(ALICE.id, 'Blank')
    await assert.rejects(s.ops.replacePreview(blank, ALICE, { side: 'writer' }), error => error.status === 409)
    await assert.rejects(s.ops.replacePreview(projectId, BOB, { side: 'writer' }), error => error.status === 400 && error.message === 'Add your own Git access first.')
  } finally { await s.done() }
  const empty = await setup()
  try {
    const credentialId = await empty.token()
    const projectId = await empty.overleaf.deps.create(ALICE.id, 'Existing')
    await empty.overleaf.seed(projectId, 'main.tex', BODY); await empty.overleaf.seed(projectId, 'fig/a.png', PNG)
    await empty.ops.connect(projectId, ALICE, { remote: empty.remote, credentialId })
    const message = 'The repository is empty. There is nothing to replace Writer\'s files with.'
    await assert.rejects(empty.ops.replacePreview(projectId, ALICE, { side: 'writer' }), error => error.status === 409 && error.message === message)
    const refused = await empty.replaced(projectId, ALICE, { side: 'writer', confirm: { overwrite: 0, remove: 2, check: ANY_CHECK } })
    assert.deepEqual([refused.state, refused.error], ['failed', message])
    assert.deepEqual(empty.overleaf.paths(projectId), ['fig/a.png', 'main.tex'], 'never an empty project')
    const preview = await empty.ops.replacePreview(projectId, ALICE, { side: 'repository' })
    assert.deepEqual(checked(preview), { status: 'ready', overwrite: 0, remove: 0, add: 2, sample: { overwrite: [], remove: [] } })
    const job = await empty.replaced(projectId, ALICE, { side: 'repository', confirm: preview })
    assert.equal(job.result.pushed, true)
    assert.equal(empty.show('main.tex').toString(), BODY); assert.deepEqual(empty.show('fig/a.png'), PNG)
  } finally { await empty.done() }
})

test('one operation per project: a second start while one runs is refused, and disconnect waits too', async () => {
  const s = await setup({ files: { 'main.tex': BODY } })
  try {
    const { projectId } = await s.cloned()
    // Two starts without awaiting between them: the second is refused.
    const first = s.ops.pull(projectId, ALICE, {}), second = s.ops.push(projectId, ALICE, {})
    await assert.rejects(second, error => error.status === 409)
    await assert.rejects(s.ops.disconnect(projectId), error => error.status === 409)
    assert.deepEqual(await first, { started: true })
    const running = await s.ops.status(projectId, ALICE.id, true)
    assert.equal(running.job.state, 'running'); assert.equal(running.job.action, 'pull')
    await s.ops.wait(projectId)
    assert.equal((await s.ops.status(projectId, ALICE.id, true)).job.state, 'done')
  } finally { await s.done() }
})

test('a collaborator: read-only sees the link and nothing to run with; a writer uses only their own access', async () => {
  const s = await setup({ files: { 'main.tex': BODY } })
  try {
    const { projectId, credentialId } = await s.cloned()
    const key = await sshKey(s.tmp)
    await s.ops.credentials.add(ALICE.id, { kind: 'ssh', secret: key.text })
    const reader = await s.ops.status(projectId, BOB.id, false)
    assert.deepEqual(Object.keys(reader).sort(), ['canWrite', 'job', 'link'])
    assert.equal(reader.canWrite, false); assert.equal(reader.link.display, 'test/repo.git')
    const writer = await s.ops.status(projectId, ALICE.id, true)
    assert.deepEqual(writer.credentials.map(row => Object.keys(row).sort().join()), ['fingerprint,id,kind,label', 'fingerprint,id,kind,label'])
    assert.ok(!JSON.stringify(writer).includes(key.text.split('\n')[1]) && !JSON.stringify(writer).includes(TOKEN) && !JSON.stringify(writer).includes('sealed'))
    // Bob writes but has no access of his own; Alice's id is not his.
    await assert.rejects(s.ops.pull(projectId, BOB, {}), error => error.status === 400 && error.message === 'Add your own Git access first.')
    await assert.rejects(s.ops.push(projectId, BOB, { credentialId }), error => error.status === 404)
    assert.equal((await s.ops.status(projectId, BOB.id, true)).credentials.length, 0)
    // Not linked: Connect first.
    const blank = await s.overleaf.deps.create(ALICE.id, 'Blank')
    await assert.rejects(s.ops.pull(blank, ALICE, { credentialId }), error => error.status === 409)
    await assert.rejects(s.ops.status('not-a-project', ALICE.id, true), error => error.status === 404)
  } finally { await s.done() }
})

test('a job says whether it is the viewer\'s own; its result and error go only to the person who ran it', async () => {
  const s = await setup({ files: { 'main.tex': BODY } })
  try {
    const { projectId } = await s.cloned()
    await s.commit({ 'main.tex': BODY.replace('line two', 'line two from git') })
    const mine = await s.run('pull', projectId, ALICE, {})
    assert.equal(mine.mine, true); assert.equal(mine.result.status, 'done')
    for (const canWrite of [true, false]) assert.deepEqual((await s.ops.status(projectId, BOB.id, canWrite)).job, { action: 'pull', state: 'done', by: 'Alice Writer', mine: false })
    // A failure: the error is the runner's only.
    await s.token(BOB)
    await fs.rm(s.bare, { recursive: true })
    const failed = await s.run('pull', projectId, BOB, {})
    assert.equal(failed.state, 'failed'); assert.equal(failed.mine, true); assert.equal(typeof failed.error, 'string')
    assert.deepEqual((await s.ops.status(projectId, ALICE.id, true)).job, { action: 'pull', state: 'failed', by: 'bob.reader', mine: false })
  } finally { await s.done() }
})

test('a deleted project loses its link and working copy, after a job that was running for it fails cleanly', async () => {
  const s = await setup({ files: { 'main.tex': BODY } })
  try {
    const { projectId } = await s.cloned()
    await s.commit({ 'main.tex': BODY.replace('line two', 'line two from git') })
    let release, reached
    const gate = new Promise(resolve => { release = resolve }), arrived = new Promise(resolve => { reached = resolve })
    s.overleaf.hooks.tree = async () => { s.overleaf.hooks.tree = null; reached(); await gate }
    assert.deepEqual(await s.ops.pull(projectId, ALICE, {}), { started: true })
    await arrived
    let forgotten = false
    const forgetting = s.ops.forget(projectId).then(() => { forgotten = true })
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.equal(forgotten, false, 'it waits for the running job')
    // The project is deleted while the pull is writing back.
    s.overleaf.projects.get(projectId).deleted = true
    release()
    await forgetting
    const status = await s.ops.status(projectId, ALICE.id, true)
    assert.equal(status.job.state, 'failed'); assert.equal(status.job.error, 'Writer could not finish the Git work. Try again shortly.')
    assert.equal(status.link, null)
    await assert.rejects(fs.stat(s.copy(projectId)), { code: 'ENOENT' })
    assert.deepEqual(await fs.readdir(path.join(s.dataDir, 'git', '.scratch')), [])
    await assert.rejects(s.ops.pull(projectId, ALICE, {}), error => error.status === 409)
    await assert.rejects(fs.stat(s.copy(projectId)), { code: 'ENOENT' })
    // Nothing linked: forgetting is harmless.
    await s.ops.forget(projectId)
    await assert.rejects(s.ops.forget('nope'), error => error.status === 404)
  } finally { await s.done() }
})

test('connect and clone refuse a default branch name Writer cannot use, and work with a branch chosen', async () => {
  const s = await setup({ files: { 'main.tex': BODY } })
  try {
    s.sh(s.bare, 'branch', 'main+x', 'main')
    s.sh(s.bare, 'symbolic-ref', 'HEAD', 'refs/heads/main+x')
    const message = 'This repository\'s default branch name cannot be used in Writer. Choose a branch.'
    const credentialId = await s.token()
    const projectId = await s.overleaf.deps.create(ALICE.id, 'Existing')
    await assert.rejects(s.ops.connect(projectId, ALICE, { remote: s.remote, credentialId }), error => error.status === 400 && error.message === message)
    assert.equal((await s.ops.status(projectId, ALICE.id, true)).link, null)
    assert.equal((await s.ops.connect(projectId, ALICE, { remote: s.remote, branch: 'main', credentialId })).link.branch, 'main')
    const { job } = await s.ops.clone.start(ALICE, { remote: s.remote, credentialId })
    await s.ops.wait(job)
    assert.deepEqual(s.ops.clone.state(ALICE.id, job), { state: 'failed', error: message })
  } finally { await s.done() }
})

test('connect checks access first, refuses a linked project, and the first pull joins; disconnect leaves the files', async () => {
  const s = await setup({ files: { 'main.tex': BODY, 'sec/intro.tex': 'Intro\n' } })
  try {
    const credentialId = await s.token()
    const projectId = await s.overleaf.deps.create(ALICE.id, 'Existing')
    await s.overleaf.seed(projectId, 'main.tex', BODY)
    await s.overleaf.seed(projectId, 'notes.tex', 'Notes\n')
    await assert.rejects(s.ops.connect(projectId, ALICE, { remote: 'file://' + path.join(s.root, 'missing.git'), credentialId }), error => error.status === 400)
    await fs.mkdir(path.join(s.root, 'broken.git'))
    await assert.rejects(s.ops.connect(projectId, ALICE, { remote: 'file://' + path.join(s.root, 'broken.git'), credentialId }), error => error.status === 502 && /repository/i.test(error.message))
    await assert.rejects(s.ops.connect(projectId, ALICE, { remote: s.remote, branch: 'nope', credentialId }), error => error.status === 400 && error.message === 'This branch is not in the repository.')
    assert.equal((await s.ops.status(projectId, ALICE.id, true)).link, null)
    const { link } = await s.ops.connect(projectId, ALICE, { remote: s.remote, credentialId })
    assert.deepEqual(link, { host: 'test', display: 'test/repo.git', branch: 'main', lastSync: null })
    await assert.rejects(s.ops.connect(projectId, ALICE, { remote: s.remote, credentialId }), error => error.status === 409)
    const job = await s.run('push', projectId, ALICE, {})
    assert.equal(job.result.status, 'done', JSON.stringify(job)); assert.deepEqual(job.result.changed, ['sec/intro.tex'])
    assert.equal(s.show('notes.tex').toString(), 'Notes\n')
    const tip = s.tip()
    assert.deepEqual(await s.ops.disconnect(projectId), { disconnected: true })
    assert.equal((await s.ops.status(projectId, ALICE.id, true)).link, null)
    await assert.rejects(fs.stat(s.copy(projectId)), { code: 'ENOENT' })
    assert.deepEqual(s.overleaf.paths(projectId), ['main.tex', 'notes.tex', 'sec/intro.tex'])
    assert.equal(s.tip(), tip)
  } finally { await s.done() }
})

test('every git message is redacted with the person\'s secret; other failures are a generic sentence', async () => {
  let fault
  const fake = { clone: async () => { throw fault }, sync: async () => { throw fault }, settle: async () => {}, remove: async () => {} }
  const s = await setup({ files: { 'main.tex': BODY }, sync: fake })
  try {
    const credentialId = await s.token()
    const projectId = await s.overleaf.deps.create(ALICE.id, 'P')
    await s.ops.connect(projectId, ALICE, { remote: s.remote, credentialId })
    fault = new GitError('fatal: Authentication failed for https://git:' + TOKEN + '@git.overleaf.com/x (' + TOKEN + ')', { stderr: TOKEN })
    let job = await s.run('pull', projectId, ALICE, {})
    assert.equal(job.state, 'failed'); assert.ok(!job.error.includes(TOKEN)); assert.match(job.error, /Authentication failed for https:\/\/git\.overleaf\.com\/x \(\[hidden\]\)/)
    fault = new Error('ECONNRESET while reading ' + TOKEN)
    job = await s.run('push', projectId, ALICE, {})
    assert.equal(job.error, 'Writer could not finish the Git work. Try again shortly.')
    assert.ok(!JSON.stringify(s.logs).includes(TOKEN)); assert.match(JSON.stringify(s.logs), /ECONNRESET/)
    fault = Object.assign(new Error('This repository is too large for Writer.'), { status: 400 })
    job = await s.run('pull', projectId, ALICE, {})
    assert.equal(job.error, 'This repository is too large for Writer.')
  } finally { await s.done() }
})

test('GitHub off: SSH keys are neither added nor offered, GitHub addresses are refused, a GitHub link only disconnects', async () => {
  const s = await setup({ files: { 'main.tex': BODY }, github: false })
  const OVERLEAF_ONLY = 'Use an Overleaf repository address: https://git.overleaf.com/<project id>.'
  try {
    assert.deepEqual(s.ops.hosts, ['overleaf'])
    // A key is refused before it is read (no key check runs) and nothing is stored.
    await assert.rejects(s.ops.credentials.add(ALICE.id, { kind: 'ssh', label: 'Laptop', secret: 'not read' }), error => error.status === 400 && error.message === 'SSH keys are not in use. Add an Overleaf git token.')
    await assert.rejects(s.ops.credentials.add(ALICE.id, { kind: 'password', secret: TOKEN }), error => error.status === 400 && !/SSH|GitHub/.test(error.message))
    assert.equal(await s.store.credentials.count(ALICE.id), 0)
    // A key saved while GitHub was on stays stored, but is not offered.
    const old = { _id: crypto.randomUUID(), userId: ALICE.id, kind: 'ssh', label: 'Old key', sealed: createVault(SECRET).seal('old key text', ALICE.id), fingerprint: 'SHA256:old', createdAt: new Date(1) }
    await s.store.credentials.insert(old)
    const { projectId, credentialId } = await s.cloned()
    assert.deepEqual((await s.ops.credentials.list(ALICE.id)).map(row => row.id), [credentialId])
    assert.ok(await s.store.credentials.get(ALICE.id, old._id), 'the old key is still stored')
    assert.deepEqual((await s.ops.status(projectId, ALICE.id, true)).credentials.map(row => row.id), [credentialId])
    // With the hidden key and one token, the token is the one used (the test transport takes either kind).
    assert.equal((await s.run('pull', projectId, ALICE, {})).state, 'done')
    // GitHub addresses (and anything else that is not Overleaf) are refused with the Overleaf sentence.
    for (const remote of ['git@github.com:o/n.git', 'https://github.com/o/n', 'ssh://git@github.com/o/n', 'https://gitlab.com/o/n']) {
      await assert.rejects(s.ops.clone.start(ALICE, { remote, credentialId }), error => error.status === 400 && error.message === OVERLEAF_ONLY, remote)
      await assert.rejects(s.ops.connect(await s.overleaf.deps.create(ALICE.id, 'Blank'), ALICE, { remote, credentialId }), error => error.status === 400 && error.message === OVERLEAF_ONLY, remote)
    }
    // A GitHub link made while GitHub was on: shown, never pulled or pushed, and it can be disconnected.
    const linked = await s.overleaf.deps.create(ALICE.id, 'From GitHub')
    await s.store.links.insert({ projectId: linked, host: 'github', url: 'ssh://git@github.com/o/n.git', display: 'github.com/o/n', branch: 'main', createdBy: ALICE.id, createdAt: new Date(1), lastSync: null })
    for (const action of ['pull', 'push'])
      await assert.rejects(s.ops[action](linked, ALICE, { credentialId: old._id }), error => error.status === 409 && error.message === 'GitHub repositories are not in use right now.', action)
    await assert.rejects(s.ops.replacePreview(linked, ALICE, { credentialId: old._id, side: 'writer' }), error => error.status === 409 && error.message === 'GitHub repositories are not in use right now.')
    await assert.rejects(s.ops.replace(linked, ALICE, { credentialId: old._id, side: 'repository', confirm: { overwrite: 0, remove: 0, check: ANY_CHECK } }), error => error.status === 409 && error.message === 'GitHub repositories are not in use right now.')
    const status = await s.ops.status(linked, ALICE.id, true)
    assert.equal(status.link.display, 'github.com/o/n'); assert.equal(status.job, null)
    assert.deepEqual(status.credentials, [])
    assert.deepEqual(await s.ops.disconnect(linked), { disconnected: true })
    assert.equal((await s.ops.status(linked, ALICE.id, true)).link, null)
  } finally { await s.done() }
})

test('GitHub on (the default): both hosts, and SSH keys are listed', async () => {
  const s = await setup()
  try {
    assert.deepEqual(s.ops.hosts, ['github', 'overleaf'])
    const key = await sshKey(s.tmp)
    const saved = await s.ops.credentials.add(ALICE.id, { kind: 'ssh', secret: key.text })
    assert.deepEqual((await s.ops.credentials.list(ALICE.id)).map(row => row.id), [saved.id])
  } finally { await s.done() }
})

test('a pasted git clone line: Connect takes its address and its -b when no branch is sent (nothing is run from the line)', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'git-ops-line-'))
  try {
    const ID = '0123456789abcdef01234567', runs = []
    const git = { run: async (args, options) => { runs.push({ args, kind: options.credential?.kind }); return { stdout: 'ref: refs/heads/main\tHEAD\n' + 'f'.repeat(40) + '\tHEAD\n' + 'f'.repeat(40) + '\trefs/heads/draft\n' + 'f'.repeat(40) + '\trefs/heads/main\n', stderr: '' } } }
    const store = createGitStore({ credentials: createMemoryCollection(), links: createMemoryCollection() })
    const ops = createOperations({ store, vault: createVault(SECRET), git, sync: { remove: async () => {} }, project: {}, dataDir: tmp, scratchDir: path.join(tmp, 'scratch'), github: false })
    const { id: credentialId } = await ops.credentials.add(ALICE.id, { kind: 'overleaf', label: 'L', secret: TOKEN })
    const P1 = '1'.repeat(24), P2 = '2'.repeat(24)
    const one = await ops.connect(P1, ALICE, { remote: `git clone -b draft https://git@git.overleaf.com/${ID} "Ignored folder"`, credentialId })
    assert.deepEqual([one.link.host, one.link.display, one.link.branch], ['overleaf', 'overleaf.com/' + ID, 'draft'])
    const two = await ops.connect(P2, ALICE, { remote: `git clone -b draft https://git@git.overleaf.com/${ID}`, branch: 'main', credentialId })
    assert.equal(two.link.branch, 'main', 'the request\'s own branch wins')
    assert.deepEqual(runs.map(run => run.args), [
      ['ls-remote', '--symref', '--', 'https://git.overleaf.com/' + ID, 'HEAD', 'refs/heads/draft'],
      ['ls-remote', '--symref', '--', 'https://git.overleaf.com/' + ID, 'HEAD', 'refs/heads/main'],
    ])
    await assert.rejects(ops.connect('3'.repeat(24), ALICE, { remote: `git clone https://git@git.overleaf.com/${ID} && rm x`, credentialId }), { status: 400, message: 'Paste the address or the git clone line from Overleaf.' })
    assert.equal(runs.length, 2)
  } finally { await fs.rm(tmp, { recursive: true, force: true }) }
})

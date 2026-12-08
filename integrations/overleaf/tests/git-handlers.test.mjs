// The Git routes: off -> 404 from every handler; refusals keep their status and text; git's own messages are shown
// redacted; anything else is one generic sentence (the detail goes to the log). Saved access never comes back in a
// response. Also the wiring around them: routes and limits in router.mjs, the switch and test root through native.mjs's
// environment allowlist, the settings, and the meta tag on the project list and editor pages. The credentials route
// also names the hosts in use (GitHub only when LITRALIB_WRITING_GIT_GITHUB=on).
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createGitHandlers } from '../module/git/handlers.mjs'
import { createOperations } from '../module/git/operations.mjs'
import { createGitStore } from '../module/git/store.mjs'
import { createMemoryCollection } from '../module/agent/store.mjs'
import { createVault } from '../module/git/vault.mjs'
import { fail } from '../module/projects/private.mjs'
import gitPatches from '../git-patches.mjs'

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..')
const upstream = path.join(root, '../../../overleaf-writing-upstream')
const pin = JSON.parse(await fs.readFile(path.join(root, 'upstream.json'), 'utf8')).commit
const ALICE = { id: 'a'.repeat(24), firstName: 'Alice', lastName: 'Writer', email: 'alice@example.com' }
const PROJECT = 'c'.repeat(24)
const TOKEN = 'olpTestToken' + 'Q7z'.repeat(8)
const NAMES = ['credentialsList', 'credentialsAdd', 'credentialsDelete', 'cloneStart', 'cloneState', 'status', 'connect', 'disconnect', 'pull', 'push', 'replace', 'replacePreview']

function call(handler, { body = {}, params = {} } = {}) {
  const res = { statusCode: 200, headers: {}, body: undefined, set(name, value) { this.headers[name] = value; return this }, status(code) { this.statusCode = code; return this }, json(value) { this.body = value; return this } }
  return Promise.resolve(handler({ body, params, session: {} }, res)).then(() => res)
}
function fakeOperations(behaviour = () => ({ ok: true })) {
  const calls = []
  const record = name => async (...args) => { calls.push([name, ...args]); return behaviour(name, ...args) }
  return {
    calls,
    operations: {
      hosts: ['overleaf'],
      credentials: { list: record('credentials.list'), add: record('credentials.add'), remove: record('credentials.remove') },
      clone: { start: record('clone.start'), state: record('clone.state') },
      status: record('status'), connect: record('connect'), disconnect: record('disconnect'), pull: record('pull'), push: record('push'),
      replace: record('replace'), replacePreview: record('replacePreview'),
    },
  }
}

test('switch off: every handler answers 404 and calls nothing', async () => {
  const { operations, calls } = fakeOperations()
  const handlers = createGitHandlers({ operations, enabled: () => false, userFor: async () => ALICE, canWrite: async () => true })
  assert.deepEqual(Object.keys(handlers).sort(), [...NAMES].sort())
  for (const name of NAMES) {
    const res = await call(handlers[name], { params: { Project_id: PROJECT, job: 'f'.repeat(32) } })
    assert.equal(res.statusCode, 404, name); assert.deepEqual(res.body, { error: 'Not found.' }); assert.equal(res.headers['Cache-Control'], 'no-store')
  }
  assert.deepEqual(calls, [])
})

test('each route passes the person, the project and the body, and answers its shape', async () => {
  const { operations, calls } = fakeOperations((name, ...args) => ({
    'credentials.list': [{ id: 'x' }], 'credentials.add': { id: 'x' }, 'credentials.remove': { removed: true }, 'clone.start': { job: 'j' }, 'clone.state': { state: 'running' },
    status: { link: null, canWrite: args[2], job: null }, connect: { link: { display: 'd' } }, disconnect: { disconnected: true }, pull: { started: true }, push: { started: true },
    replace: { started: true }, replacePreview: { status: 'ready', overwrite: 1, remove: 2, add: 3, sample: { overwrite: ['a'], remove: ['b', 'c'] } },
  })[name])
  const writers = new Set([PROJECT])
  const handlers = createGitHandlers({ operations, enabled: () => true, userFor: async () => ALICE, canWrite: async (req, projectId) => writers.has(projectId) })
  const body = { remote: 'r', credentialId: 'k', message: 'm', prefer: 'writer', accept: 'rewritten', kind: 'overleaf', label: 'L', secret: TOKEN, id: 'i', name: 'N', requestId: 'q', branch: 'b', side: 'writer', confirm: { overwrite: 1, remove: 2 } }
  const params = { Project_id: PROJECT.toUpperCase(), job: 'J' }
  const answers = {}
  for (const name of NAMES) { const res = await call(handlers[name], { body, params }); assert.equal(res.statusCode, 200, name); answers[name] = res.body }
  assert.deepEqual(answers, {
    credentialsList: { credentials: [{ id: 'x' }], hosts: ['overleaf'] }, credentialsAdd: { credential: { id: 'x' } }, credentialsDelete: { removed: true }, cloneStart: { job: 'j' }, cloneState: { state: 'running' },
    status: { link: null, canWrite: true, job: null }, connect: { link: { display: 'd' } }, disconnect: { disconnected: true }, pull: { started: true }, push: { started: true },
    replace: { started: true }, replacePreview: { status: 'ready', overwrite: 1, remove: 2, add: 3, sample: { overwrite: ['a'], remove: ['b', 'c'] } },
  })
  assert.deepEqual(calls, [
    ['credentials.list', ALICE.id], ['credentials.add', ALICE.id, { kind: 'overleaf', label: 'L', secret: TOKEN }], ['credentials.remove', ALICE.id, 'i'],
    ['clone.start', ALICE, { remote: 'r', branch: 'b', credentialId: 'k', name: 'N', requestId: 'q' }], ['clone.state', ALICE.id, 'J'],
    ['status', PROJECT, ALICE.id, true], ['connect', PROJECT, ALICE, { remote: 'r', branch: 'b', credentialId: 'k' }], ['disconnect', PROJECT],
    ['pull', PROJECT, ALICE, { credentialId: 'k', prefer: 'writer', accept: 'rewritten' }], ['push', PROJECT, ALICE, { credentialId: 'k', message: 'm', prefer: 'writer', accept: 'rewritten' }],
    ['replace', PROJECT, ALICE, { credentialId: 'k', side: 'writer', confirm: { overwrite: 1, remove: 2 }, message: 'm', accept: 'rewritten' }], ['replacePreview', PROJECT, ALICE, { credentialId: 'k', side: 'writer', accept: 'rewritten' }],
  ])
  // A choice per file reaches the operation as it was sent.
  await call(handlers.push, { body: { prefer: { 'main.tex': 'writer', 'fig/a.png': 'repository' } }, params })
  assert.deepEqual(calls.at(-1), ['push', PROJECT, ALICE, { prefer: { 'main.tex': 'writer', 'fig/a.png': 'repository' } }])
  // A reader: canWrite false reaches status.
  writers.clear()
  await call(handlers.status, { params })
  assert.deepEqual(calls.at(-1), ['status', PROJECT, ALICE.id, false])
  // No session user: refused before anything runs.
  const anonymous = createGitHandlers({ operations, enabled: () => true, userFor: async () => null, canWrite: async () => true })
  assert.equal((await call(anonymous.pull, { params })).statusCode, 403)
})

test('error bodies: refusals keep status and text, git messages are redacted, the rest is one sentence', async () => {
  let fault
  const logs = []
  const { operations } = fakeOperations(() => { throw fault })
  const handlers = createGitHandlers({ operations, enabled: () => true, userFor: async () => ALICE, canWrite: async () => true, onError: (error, context) => logs.push({ name: error.name, message: error.message, context }) })
  const cases = [
    [fail(400, 'This branch name cannot be used.'), 400, 'This branch name cannot be used.'],
    [fail(404, 'This Git access is not available.'), 404, 'This Git access is not available.'],
    [fail(409, 'Writer is already running Git work for this paper. Wait for it to finish.'), 409, 'Writer is already running Git work for this paper. Wait for it to finish.'],
    [fail(429, 'Writer is busy with other Git work. Try again shortly.'), 429, 'Writer is busy with other Git work. Try again shortly.'],
    [Object.assign(new Error('fatal: unable to access https://git:' + 'p'.repeat(20) + '@git.overleaf.com/x\x1b[31m\x07'), { name: 'GitError' }), 502, 'fatal: unable to access https://git.overleaf.com/x'],
    [Object.assign(fail(502, 'fatal: could not read from remote repository'), { exposed: true }), 502, 'fatal: could not read from remote repository'],
    [new TypeError('Cannot read properties of undefined (reading \'x\') at /srv/secret/path'), 502, 'Writer could not finish the Git work. Try again shortly.'],
    [Object.assign(new Error('upstream 500'), { status: 500 }), 502, 'Writer could not finish the Git work. Try again shortly.'],
  ]
  for (const [error, status, message] of cases) {
    fault = error
    const res = await call(handlers.push, { params: { Project_id: PROJECT } })
    assert.equal(res.statusCode, status, message)
    assert.deepEqual(res.body, { error: message })
  }
  assert.deepEqual(logs.map(row => row.name), ['TypeError', 'Error'])
  assert.ok(logs.every(row => row.message.length <= 300 && row.context === 'git push'))
})

test('over the real operations: saving access answers its listing only, never the secret', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'git-handlers-'))
  try {
    const store = createGitStore({ credentials: createMemoryCollection(), links: createMemoryCollection() })
    const operations = createOperations({ store, vault: createVault('cd'.repeat(32)), git: { inspectKey: async () => { throw new Error('unused') } }, sync: {}, project: {}, dataDir: tmp, scratchDir: path.join(tmp, 'scratch'), github: false })
    const handlers = createGitHandlers({ operations, enabled: () => true, userFor: async () => ALICE, canWrite: async () => false })
    const saved = await call(handlers.credentialsAdd, { body: { kind: 'overleaf', label: 'Overleaf', secret: TOKEN } })
    assert.equal(saved.statusCode, 200)
    const listed = await call(handlers.credentialsList)
    for (const res of [saved, listed]) { const text = JSON.stringify(res.body); assert.ok(!text.includes(TOKEN) && !text.includes('sealed') && !text.includes('v1.'), text) }
    assert.deepEqual(listed.body, { credentials: [saved.body.credential], hosts: ['overleaf'] })
    const reader = await call(handlers.status, { params: { Project_id: PROJECT } })
    assert.deepEqual(reader.body, { link: null, canWrite: false, job: null })
    const refused = await call(handlers.credentialsAdd, { body: { kind: 'overleaf', secret: 'nope' } })
    assert.equal(refused.statusCode, 400); assert.deepEqual(refused.body, { error: 'This does not look like an Overleaf git token.' })
    // GitHub off: a key is refused before it is read (inspectKey would throw 'unused'), and a GitHub address too.
    const key = await call(handlers.credentialsAdd, { body: { kind: 'ssh', label: 'Laptop', secret: 'not read' } })
    assert.equal(key.statusCode, 400); assert.deepEqual(key.body, { error: 'SSH keys are not in use. Add an Overleaf git token.' })
    const clone = await call(handlers.cloneStart, { body: { remote: 'git@github.com:o/n.git' } })
    assert.equal(clone.statusCode, 400); assert.deepEqual(clone.body, { error: 'Use an Overleaf repository address: https://git.overleaf.com/<project id>.' })
    // GitHub on: both hosts are named.
    const both = createGitHandlers({ operations: createOperations({ store, vault: createVault('cd'.repeat(32)), git: {}, sync: {}, project: {}, dataDir: tmp, scratchDir: path.join(tmp, 'scratch'), github: true }), enabled: () => true, userFor: async () => ALICE, canWrite: async () => false })
    assert.deepEqual((await call(both.credentialsList)).body.hosts, ['github', 'overleaf'])
  } finally { await fs.rm(tmp, { recursive: true, force: true }) }
})

test('router: every git route needs a login, the project routes the right access, and each has its limit', async () => {
  const router = await fs.readFile(path.join(root, 'module/router.mjs'), 'utf8')
  assert.match(router, /import \{createNativeGitHandlers, gitEnabled\} from '\.\/git\/native\.mjs'/)
  assert.match(router, /new RateLimiter\('litralib-git-read',\{points:120,duration:60\}\)/)
  assert.match(router, /new RateLimiter\('litralib-git-write',\{points:20,duration:60\}\)/)
  assert.match(router, /new RateLimiter\('litralib-git-clone',\{points:5,duration:600\}\)/)
  const block = router.slice(router.indexOf('if(gitEnabled())'), router.indexOf('}', router.indexOf('replacePreview')) + 1)
  assert.match(block, /webRouter\.get\('\/litralib\/git\/credentials',login,gitRead,git\.credentialsList\)/)
  assert.match(block, /webRouter\.post\('\/litralib\/git\/credentials',login,gitWrite,git\.credentialsAdd\)/)
  assert.match(block, /webRouter\.post\('\/litralib\/git\/credentials\/delete',login,gitWrite,git\.credentialsDelete\)/)
  assert.match(block, /webRouter\.post\('\/litralib\/git\/clone',login,gitClone,git\.cloneStart\)/)
  assert.match(block, /webRouter\.get\('\/litralib\/git\/clone\/:job',login,gitRead,git\.cloneState\)/)
  assert.match(block, /webRouter\.get\('\/project\/:Project_id\/litralib\/git',login,AuthorizationMiddleware\.ensureUserCanReadProject,gitRead,git\.status\)/)
  assert.match(block, /for\(const action of \['connect','disconnect','pull','push','replace'\]\)webRouter\.post\('\/project\/:Project_id\/litralib\/git\/'\+action,login,\s*AuthorizationMiddleware\.ensureUserCanWriteProjectContent,gitWrite,git\[action\]\)/)
  assert.match(block, /webRouter\.post\('\/project\/:Project_id\/litralib\/git\/replace\/preview',login,AuthorizationMiddleware\.ensureUserCanWriteProjectContent,gitWrite,git\.replacePreview\)/)
  // The Overleaf wiring at least parses (it imports Overleaf internals, so it is not loaded here).
  for (const file of ['module/git/native.mjs', 'module/router.mjs', 'module/project-metadata-hooks.mjs']) execFileSync(process.execPath, ['--check', path.join(root, file)])
})

test('native.mjs passes the switches, and the test root only outside production; settings read them', async () => {
  const native = await fs.readFile(path.join(root, 'native.mjs'), 'utf8')
  assert.match(native, /\.\.\.\(process\.env\.LITRALIB_WRITING_GIT === 'off' \? \{ LITRALIB_WRITING_GIT: 'off' \} : \{\}\),/)
  assert.match(native, /\.\.\.\(process\.env\.LITRALIB_WRITING_GIT_GITHUB === 'on' \? \{ LITRALIB_WRITING_GIT_GITHUB: 'on' \} : \{\}\),/)
  assert.match(native, /\.\.\.\(!production && process\.env\.LITRALIB_WRITING_GIT_TEST_ROOT && path\.isAbsolute\(process\.env\.LITRALIB_WRITING_GIT_TEST_ROOT\) \? \{ LITRALIB_WRITING_GIT_TEST_ROOT: process\.env\.LITRALIB_WRITING_GIT_TEST_ROOT \} : \{\}\),/)
  const runtime = await fs.mkdtemp(path.join(os.tmpdir(), 'writing-git-config-'))
  try {
    const settings = async (env, invite = 'ef'.repeat(32)) => {
      await fs.writeFile(path.join(runtime, 'secrets.json'), JSON.stringify({ session: 'fixture', api: 'fixture', history: 'fixture', invite }))
      const base = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('LITRALIB_WRITING_GIT')))
      return JSON.parse(execFileSync(process.execPath, ['-e', "process.stdout.write(JSON.stringify(require('./integrations/overleaf/native-settings.cjs').litralibGit))"], {
        cwd: path.join(root, '../..'), env: { ...base, LITRALIB_WRITING_RUNTIME: runtime, LITRALIB_URL: 'http://127.0.0.1:18319', ...env }, encoding: 'utf8',
      }))
    }
    assert.deepEqual(await settings({}), { enabled: true, github: false, testRoot: '', dataDir: path.join(runtime, 'data'), tempRoot: path.join(runtime, 'tmp/git') })
    // GitHub: on only with exactly 'on'.
    assert.equal((await settings({ LITRALIB_WRITING_GIT_GITHUB: 'on' })).github, true)
    for (const value of ['1', 'true', 'ON', 'yes', '']) assert.equal((await settings({ LITRALIB_WRITING_GIT_GITHUB: value })).github, false, JSON.stringify(value))
    assert.equal((await settings({ LITRALIB_WRITING_GIT: 'off' })).enabled, false)
    assert.equal((await settings({}, 'fixture')).enabled, false, 'a weak secret turns the feature off')
    assert.equal((await settings({}, 'ab'.repeat(16))).enabled, true, '128 bits')
    assert.equal((await settings({}, 'ab'.repeat(15))).enabled, false, '120 bits')
    assert.equal((await settings({ LITRALIB_WRITING_GIT_TEST_ROOT: '/tmp/git-root' })).testRoot, '/tmp/git-root')
    assert.equal((await settings({ LITRALIB_WRITING_GIT_TEST_ROOT: 'relative' })).testRoot, '')
  } finally { await fs.rm(runtime, { recursive: true, force: true }) }
})

test('the switch reaches the project list and editor pages as ol-litralibGit; prepare.mjs applies and upgrades', async () => {
  const show = file => execFileSync('git', ['show', `${pin}:${file}`], { cwd: upstream, encoding: 'utf8' })
  const LIST = 'services/web/app/views/project/list-react.pug', META = 'services/web/app/views/project/editor/_meta.pug'
  assert.deepEqual(gitPatches.map(([file]) => file), [LIST, META])
  const tag = "content=(settings.litralibGit && settings.litralibGit.enabled ? 'on' : 'off')"
  const [[, listHunks], [, metaHunks]] = gitPatches
  let list = show(LIST)
  for (const [before, after] of listHunks) { assert.equal(list.split(before).length, 2, before); list = list.replace(before, () => after) }
  assert.ok(list.includes("\tmeta(name='ol-litralibGit' " + tag + ")\n\nblock content"), list.slice(-400))
  // The editor's meta file, after the shell and comment patches prepare.mjs applies first.
  const { default: shellPatches } = await import('../shell-patches.mjs'), { default: commentsPatches } = await import('../comments-patches.mjs')
  let meta = show(META)
  for (const [before, after] of [...shellPatches, ...commentsPatches, ...gitPatches].filter(([file]) => file === META).flatMap(([, hunks]) => hunks)) { assert.equal(meta.split(before).length, 2, before); meta = meta.replace(before, () => after) }
  assert.match(meta, /meta\(name="ol-litralibGit" content=\(settings\.litralibGit && settings\.litralibGit\.enabled \? 'on' : 'off'\)\)\n\n!= moduleIncludes\("editor:meta", locals\)/)
  // What prepare.mjs accepts as the previous release's file: this set's hunk taken back out.
  let previous = meta
  for (const [before, after] of [...metaHunks].reverse()) previous = previous.replace(after, () => before)
  assert.ok(!previous.includes('ol-litralibGit') && previous.includes('ol-litralibShell') && previous.includes('ol-litralibAgentUser'))
  const prepare = await fs.readFile(path.join(root, 'prepare.mjs'), 'utf8')
  assert.match(prepare, /import gitPatches from '\.\/git-patches\.mjs'/)
  assert.match(prepare, /\.\.\.templatesPatches,\n {2}\.\.\.gitPatches,\n/)
  assert.match(prepare, /\[\.\.\.transactionPatches, \.\.\.auditUiPatches, \.\.\.wordcountPatches, \.\.\.templatesPatches, \.\.\.iconsPatches, \.\.\.commentsPatches, \.\.\.gitPatches, \.\.\.phonePatches\]/)
})

test('a finished project\'s link and working copy go with it', async () => {
  const { createProjectMetadataExpiry } = await import('../module/project-metadata-expiry.mjs')
  const calls = [], removed = []
  const expire = createProjectMetadataExpiry({ collection: async name => ({ deleteMany: async filter => { calls.push([name, filter]); return { acknowledged: true } } }), removeGitCopy: async id => removed.push(id) })
  await expire(PROJECT.toUpperCase())
  // The Agent's rows (Agent history) follow the Git link.
  assert.deepEqual(calls.find(([name]) => name === 'litralibGitLinks'), ['litralibGitLinks', { projectId: PROJECT }])
  assert.deepEqual(removed, [PROJECT])
})

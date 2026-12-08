// The library's private Git routes (module/git/private.mjs) for Import from Overleaf on the Writing page: loopback +
// shared secret only, the account mapped to Writer's own user, Overleaf tokens only (never a fingerprint or a secret),
// a token added through the same operations as Writer's own Git access, an import that is Writer's own clone (the same
// requestId rule and job limits, plus the person's clone limit shared with Writer's route), and the job's state for
// its own person only. Git off: access says enabled:false and the rest answer 404. Every refusal carries a sentence.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { accountRate, createPrivateGit, CLONE_LIMIT, BUSY } from '../module/git/private.mjs'
import { createJobs, createOperations } from '../module/git/operations.mjs'
import { createGitStore } from '../module/git/store.mjs'
import { createMemoryCollection } from '../module/agent/store.mjs'
import { createVault } from '../module/git/vault.mjs'
import { fail } from '../module/projects/private.mjs'

const ACC = '99999999-2222-4333-8444-555555555555', OTHER_ACC = '88888888-2222-4333-8444-555555555555', NEW_ACC = '77777777-2222-4333-8444-555555555555'
const ALICE = { id: 'a'.repeat(24), firstName: 'Alice', lastName: 'Writer', email: 'alice@example.com' }
const BOB = { id: 'b'.repeat(24), firstName: 'Bob', lastName: '', email: 'bob@example.com' }
const TOKEN = 'olpMadeUpToken' + 'Z9q'.repeat(8)
const ID = '0123456789abcdef01234567'
const REQ = '22222222-2222-4333-8444-555555555555', REQ2 = '33333333-2222-4333-8444-555555555555'
const MISSING = { error: 'Open Writer once to set up your account, then try again.', code: 'WRITER_ACCOUNT_MISSING' }

function response() { return { headers: {}, statusCode: 200, set(n, v) { this.headers[n] = v; return this }, status(c) { this.statusCode = c; return this }, json(b) { this.body = b; return this } } }

// Real operations over an in-memory store, with a Writer and a sync that only record (no git runs here).
async function setup({ enabled = true, github = false, limitClone, rate, cloneGate, jobs } = {}) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'git-private-'))
  const store = createGitStore({ credentials: createMemoryCollection(), links: createMemoryCollection() })
  const made = [], cloned = [], logs = []
  let next = 0
  const sync = {
    clone: async ({ dir, url, branch }) => {
      cloned.push({ url, branch })
      await cloneGate?.()
      await fs.mkdir(dir, { recursive: true }); await fs.writeFile(path.join(dir, 'main.tex'), 'x')
      return { files: [{ path: 'main.tex', absolute: path.join(dir, 'main.tex') }], skipped: [{ path: 'link.tex', reason: 'link' }], branch: branch || 'master', commit: 'c'.repeat(40) }
    },
    settle: async () => {}, remove: async dir => fs.rm(dir, { recursive: true, force: true }),
  }
  const project = {
    create: async (userId, name) => { const id = String(++next).padStart(24, 'e'); made.push({ id, userId, name }); return id },
    apply: async () => ({ written: ['main.tex'], kept: [], skipped: [] }), setMain: async () => {}, paths: async () => ['main.tex'], destroy: async () => {},
  }
  const operations = createOperations({ store, vault: createVault('cd'.repeat(32)), git: { inspectKey: async () => { throw new Error('unused') } }, sync, project, dataDir: tmp, scratchDir: path.join(tmp, 'scratch'), github, ...(jobs ? { jobs } : {}) })
  const users = { [ACC]: ALICE, [OTHER_ACC]: BOB }
  const routes = createPrivateGit({
    authorized: req => req.ok !== false, enabled: () => enabled,
    userForAccount: async id => users[id]?.id ?? null,
    userById: async id => Object.values(users).find(user => user.id === id) ?? null,
    operations, ...(limitClone ? { limitClone } : {}), ...(rate ? { rate } : {}),
    onError: (error, context) => logs.push({ ...error, context }),
  })
  const call = async (name, body, req = {}) => { const res = response(); await routes[name]({ body, socket: { remoteAddress: '127.0.0.1' }, headers: {}, ...req }, res); return res }
  return { tmp, store, operations, routes, call, made, cloned, logs, done: () => fs.rm(tmp, { recursive: true, force: true }) }
}

test('the four routes; every answer is no-store; without the secret, or without a good accountId, nothing runs', async () => {
  const s = await setup()
  try {
    assert.deepEqual(Object.keys(s.routes).sort(), ['access', 'accessAdd', 'import', 'importState'])
    for (const name of Object.keys(s.routes)) {
      const refused = await s.call(name, { accountId: ACC, secret: TOKEN }, { ok: false })
      assert.equal(refused.statusCode, 401, name); assert.deepEqual(refused.body, { error: 'Not allowed.' }); assert.equal(refused.headers['Cache-Control'], 'no-store')
      for (const accountId of [undefined, '../x', 5, 'ADMIN ']) {
        const bad = await s.call(name, { accountId })
        assert.equal(bad.statusCode, 400, name); assert.deepEqual(bad.body, { error: 'Send accountId.' })
      }
    }
    assert.equal(await s.store.credentials.count(ALICE.id), 0)
    assert.deepEqual(s.cloned, [])
  } finally { await s.done() }
})

test('an account that has not opened Writer is told to open it once (409 with its code), on every route', async () => {
  const s = await setup()
  try {
    for (const name of Object.keys(s.routes)) {
      const res = await s.call(name, { accountId: NEW_ACC, secret: TOKEN, remote: 'https://git.overleaf.com/' + ID, credentialId: REQ, name: 'P', requestId: REQ, job: 'f'.repeat(32) })
      assert.equal(res.statusCode, 409, name); assert.deepEqual(res.body, MISSING, name); assert.equal(res.headers['Cache-Control'], 'no-store')
    }
  } finally { await s.done() }
})

test('Git off: access says enabled:false with no list (even for a new account); the rest answer 404 with a sentence', async () => {
  const s = await setup({ enabled: false })
  try {
    for (const accountId of [ACC, NEW_ACC]) assert.deepEqual((await s.call('access', { accountId })).body, { enabled: false, credentials: [] })
    for (const name of ['accessAdd', 'import', 'importState']) {
      const res = await s.call(name, { accountId: ACC, secret: TOKEN, remote: 'https://git.overleaf.com/' + ID, job: 'f'.repeat(32) })
      assert.equal(res.statusCode, 404, name); assert.deepEqual(res.body, { error: 'Not found.' })
    }
    assert.equal(await s.store.credentials.count(ALICE.id), 0)
    // Without the secret it is still 401 first.
    assert.equal((await s.call('access', { accountId: ACC }, { ok: false })).statusCode, 401)
  } finally { await s.done() }
})

test('access lists only the person\'s Overleaf tokens as {id,label,createdAt}: no kind, fingerprint or secret, never SSH keys', async () => {
  const s = await setup()
  try {
    assert.deepEqual((await s.call('access', { accountId: ACC })).body, { enabled: true, credentials: [] })
    const mine = await s.operations.credentials.add(ALICE.id, { kind: 'overleaf', label: 'Laptop', secret: TOKEN })
    await s.operations.credentials.add(BOB.id, { kind: 'overleaf', label: 'Bob\'s', secret: TOKEN })
    // An SSH key saved while GitHub was on stays stored but is not an Overleaf token.
    await s.store.credentials.insert({ _id: '44444444-2222-4333-8444-555555555555', userId: ALICE.id, kind: 'ssh', label: 'Old key', sealed: 'v1.x.y.z', fingerprint: 'SHA256:abc', createdAt: new Date() })
    const res = await s.call('access', { accountId: ACC })
    assert.equal(res.statusCode, 200); assert.equal(res.headers['Cache-Control'], 'no-store')
    assert.deepEqual(res.body, { enabled: true, credentials: [{ id: mine.id, label: 'Laptop', createdAt: mine.createdAt }] })
    const text = JSON.stringify(res.body)
    for (const word of [TOKEN, 'fingerprint', 'SHA256', 'kind', 'sealed', 'v1.']) assert.ok(!text.includes(word), word)
  } finally { await s.done() }
})

test('access/add saves an Overleaf token through Writer\'s own operations: same checks, same limit, listed in Writer; never echoed', async () => {
  const s = await setup({ github: true })
  try {
    const res = await s.call('accessAdd', { accountId: ACC, label: '  From the library  ', secret: '  ' + TOKEN + '  ', kind: 'ssh' })
    assert.equal(res.statusCode, 200, JSON.stringify(res.body)); assert.equal(res.headers['Cache-Control'], 'no-store')
    assert.deepEqual(Object.keys(res.body.credential).sort(), ['createdAt', 'id', 'label'])
    assert.equal(res.body.credential.label, 'From the library')
    assert.ok(!JSON.stringify(res.body).includes(TOKEN))
    // The same saved access as Writer's own list (kind overleaf, whatever the body said), sealed with the person's key.
    const listed = await s.operations.credentials.list(ALICE.id)
    assert.deepEqual(listed.map(row => [row.id, row.kind, row.label]), [[res.body.credential.id, 'overleaf', 'From the library']])
    const row = (await s.store.credentials.list(ALICE.id))[0]
    assert.equal(createVault('cd'.repeat(32)).open(row.sealed, ALICE.id), TOKEN)
    // No label: Writer's default.
    assert.equal((await s.call('accessAdd', { accountId: ACC, secret: TOKEN })).body.credential.label, 'Overleaf token')
    // Writer's own token check, word for word, without the token in the answer.
    for (const secret of ['olp_short', 'olp has spaces in it ok', undefined, 5]) {
      const bad = await s.call('accessAdd', { accountId: ACC, secret })
      assert.equal(bad.statusCode, 400); assert.deepEqual(bad.body, { error: 'This does not look like an Overleaf git token.' })
    }
    // The same limit of ten.
    for (let i = 0; i < 8; i++) assert.equal((await s.call('accessAdd', { accountId: ACC, secret: TOKEN })).statusCode, 200)
    const over = await s.call('accessAdd', { accountId: ACC, secret: TOKEN })
    assert.equal(over.statusCode, 400); assert.deepEqual(over.body, { error: 'You can save up to 10 kinds of Git access. Delete one first.' })
    assert.equal(await s.store.credentials.count(ALICE.id), 10)
  } finally { await s.done() }
})

test('access/add: a failure that names the token never shows or logs it', async () => {
  const s = await setup()
  try {
    for (const thrown of [fail(400, 'Refused ' + TOKEN + ' here.'), new Error('store down while saving ' + TOKEN), Object.assign(new Error('git said ' + TOKEN), { name: 'GitError' })]) {
      s.operations.credentials.add = async () => { throw thrown }
      const res = await s.call('accessAdd', { accountId: ACC, secret: TOKEN })
      assert.ok(res.statusCode >= 400)
      assert.equal(typeof res.body.error, 'string'); assert.ok(res.body.error.trim())
      assert.ok(!JSON.stringify(res.body).includes(TOKEN), JSON.stringify(res.body))
    }
    assert.ok(s.logs.length >= 1)
    assert.ok(!JSON.stringify(s.logs).includes(TOKEN), JSON.stringify(s.logs))
    assert.ok(s.logs.every(row => row.context === 'git access'))
  } finally { await s.done() }
})

test('import starts Writer\'s own clone as the person (their name on the job); state is theirs only; a repeated requestId is the same job', async () => {
  const s = await setup()
  try {
    const { id: credentialId } = await s.operations.credentials.add(ALICE.id, { kind: 'overleaf', label: 'L', secret: TOKEN })
    const body = { accountId: ACC, remote: 'https://git.overleaf.com/' + ID, credentialId, name: 'My import', requestId: REQ }
    const started = await s.call('import', body)
    assert.equal(started.statusCode, 200, JSON.stringify(started.body)); assert.equal(started.headers['Cache-Control'], 'no-store')
    assert.match(started.body.job, /^[a-f0-9]{32}$/); assert.deepEqual(Object.keys(started.body), ['job'])
    const again = await s.call('import', body)
    assert.deepEqual(again.body, started.body, 'the same requestId gives the same job')
    await s.operations.wait(started.body.job)
    assert.equal(s.made.length, 1, 'one project')
    assert.deepEqual(s.made[0], { id: s.made[0].id, userId: ALICE.id, name: 'My import' })
    assert.deepEqual(s.cloned, [{ url: 'https://git.overleaf.com/' + ID, branch: '' }])
    const state = await s.call('importState', { accountId: ACC, job: started.body.job })
    assert.deepEqual(state.body, { state: 'done', projectId: s.made[0].id, skipped: [{ path: 'link.tex', reason: 'link' }] })
    // The link records Alice's name, as Writer's own clone does.
    const link = await s.store.links.get(s.made[0].id)
    assert.equal(link.lastSync.name, 'Alice Writer'); assert.equal(link.lastSync.action, 'clone'); assert.equal(link.display, 'overleaf.com/' + ID)
    // Another account: neither the job's state nor the same request.
    const foreign = await s.call('importState', { accountId: OTHER_ACC, job: started.body.job })
    assert.equal(foreign.statusCode, 404); assert.deepEqual(foreign.body, { error: 'This Git job is not available.' })
    const stolen = await s.call('import', { ...body, accountId: OTHER_ACC })
    assert.equal(stolen.statusCode, 409); assert.deepEqual(stolen.body, { error: 'Start again.' })
    for (const job of ['nope', '', undefined, 'f'.repeat(32)]) assert.equal((await s.call('importState', { accountId: ACC, job })).statusCode, 404)
  } finally { await s.done() }
})

test('import reads a pasted git clone line: the address, its -b when no branch is sent, its folder name when no name is sent', async () => {
  const s = await setup()
  try {
    const { id: credentialId } = await s.operations.credentials.add(ALICE.id, { kind: 'overleaf', label: 'L', secret: TOKEN })
    const line = `git clone -b draft https://git@git.overleaf.com/${ID} "Line name"`
    const first = await s.call('import', { accountId: ACC, remote: line, credentialId, requestId: REQ })
    assert.equal(first.statusCode, 200, JSON.stringify(first.body))
    await s.operations.wait(first.body.job)
    const second = await s.call('import', { accountId: ACC, remote: line, credentialId, name: 'Typed', branch: 'main', requestId: REQ2 })
    await s.operations.wait(second.body.job)
    assert.deepEqual(s.cloned, [{ url: 'https://git.overleaf.com/' + ID, branch: 'draft' }, { url: 'https://git.overleaf.com/' + ID, branch: 'main' }])
    assert.deepEqual(s.made.map(row => row.name), ['Line name', 'Typed'])
    const refused = await s.call('import', { accountId: ACC, remote: `git clone https://git@git.overleaf.com/${ID}; rm -rf ~`, credentialId, name: 'x', requestId: '55555555-2222-4333-8444-555555555555' })
    assert.equal(refused.statusCode, 400); assert.deepEqual(refused.body, { error: 'Paste the address or the git clone line from Overleaf.' })
    // GitHub off: a GitHub address is refused with Writer's sentence; a missing token likewise.
    const github = await s.call('import', { accountId: ACC, remote: 'git@github.com:o/n.git', credentialId, name: 'x', requestId: '66666666-2222-4333-8444-555555555555' })
    assert.equal(github.statusCode, 400); assert.deepEqual(github.body, { error: 'Use an Overleaf repository address: https://git.overleaf.com/<project id>.' })
    const unknown = await s.call('import', { accountId: ACC, remote: 'https://git.overleaf.com/' + ID, credentialId: '44444444-2222-4333-8444-555555555555', name: 'x', requestId: '67777777-2222-4333-8444-555555555555' })
    assert.equal(unknown.statusCode, 404); assert.deepEqual(unknown.body, { error: 'This Git access is not available.' })
    assert.equal(s.made.length, 2)
  } finally { await s.done() }
})

test('import limits: the person\'s clone limit (a repeat does not spend it), the two-job server limit, a broken limiter', async () => {
  let spent = 0, budget = 2, broken = false
  const limitClone = async userId => { assert.equal(userId, ALICE.id); if (broken) throw new Error('redis down'); if (spent >= budget) throw { msBeforeNext: 1000 }; spent++ }
  let release
  const gate = new Promise(resolve => { release = resolve })
  const s = await setup({ limitClone, cloneGate: () => gate, jobs: createJobs({ perServer: 2 }) })
  try {
    const { id: credentialId } = await s.operations.credentials.add(ALICE.id, { kind: 'overleaf', label: 'L', secret: TOKEN })
    const body = n => ({ accountId: ACC, remote: 'https://git.overleaf.com/' + ID, credentialId, name: 'P' + n, requestId: `${n}${n}${n}${n}${n}${n}${n}${n}-2222-4333-8444-555555555555` })
    const a = await s.call('import', body(1)), b = await s.call('import', body(2))
    assert.equal(a.statusCode, 200); assert.equal(b.statusCode, 200)
    assert.equal(spent, 2)
    // Repeats are answered from the first request, without spending the limit.
    assert.deepEqual((await s.call('import', body(1))).body, a.body)
    assert.equal(spent, 2)
    // Over the person's limit: 429 with Writer's sentence; nothing started.
    const over = await s.call('import', body(3))
    assert.equal(over.statusCode, 429); assert.deepEqual(over.body, { error: CLONE_LIMIT })
    // Two jobs run on the server: the existing sentence.
    budget = 10
    const busy = await s.call('import', body(4))
    assert.equal(busy.statusCode, 429); assert.deepEqual(busy.body, { error: 'Writer is busy with other Git work. Try again shortly.' })
    // A limiter that fails is not a limit: one generic sentence, logged.
    broken = true
    const failed = await s.call('import', body(5))
    assert.equal(failed.statusCode, 502); assert.deepEqual(failed.body, { error: 'Writer could not finish the Git work. Try again shortly.' })
    assert.ok(s.logs.some(row => row.context === 'git import' && row.message === 'redis down'))
    release()
    await s.operations.wait(a.body.job); await s.operations.wait(b.body.job)
    assert.equal(s.made.length, 2)
  } finally { release(); await s.done() }
})

test('a double submit of one import, both while the limit is checked: one point spent, one job, one project', async () => {
  let spent = 0, release
  const gate = new Promise(resolve => { release = resolve })
  const limitClone = async () => { spent++; await gate }
  const s = await setup({ limitClone })
  try {
    const { id: credentialId } = await s.operations.credentials.add(ALICE.id, { kind: 'overleaf', label: 'L', secret: TOKEN })
    const body = { accountId: ACC, remote: 'https://git.overleaf.com/' + ID, credentialId, name: 'P', requestId: REQ }
    const both = Promise.all([s.call('import', body), s.call('import', body)])
    await new Promise(resolve => setTimeout(resolve, 20))
    release()
    const [a, b] = await both
    assert.equal(a.statusCode, 200, JSON.stringify(a.body)); assert.deepEqual(b.body, a.body)
    assert.equal(spent, 1)
    // Bob cannot take Alice's request, even while it is starting.
    assert.equal((await s.call('import', { ...body, accountId: OTHER_ACC })).statusCode, 409)
    await s.operations.wait(a.body.job)
    assert.equal(s.made.length, 1)
  } finally { release(); await s.done() }
})

test('a double submit of one import over the limit: both refused, and a later try may spend again', async () => {
  let spent = 0, release, full = true
  const gate = new Promise(resolve => { release = resolve })
  const limitClone = async () => { spent++; await gate; if (full) throw { msBeforeNext: 1000 } }
  const s = await setup({ limitClone })
  try {
    const { id: credentialId } = await s.operations.credentials.add(ALICE.id, { kind: 'overleaf', label: 'L', secret: TOKEN })
    const body = { accountId: ACC, remote: 'https://git.overleaf.com/' + ID, credentialId, name: 'P', requestId: REQ }
    const both = Promise.all([s.call('import', body), s.call('import', body)])
    await new Promise(resolve => setTimeout(resolve, 20))
    release()
    for (const res of await both) { assert.equal(res.statusCode, 429); assert.deepEqual(res.body, { error: CLONE_LIMIT }) }
    assert.equal(spent, 1)
    full = false
    const later = await s.call('import', body)
    assert.equal(later.statusCode, 200); assert.equal(spent, 2)
    await s.operations.wait(later.body.job)
  } finally { release(); await s.done() }
})

test('the routes\' own rate limits (reads and writes) answer 429 with a sentence', async () => {
  const used = []
  let full = null
  const rate = { read: async () => { used.push('read'); if (full === 'read') throw { msBeforeNext: 1 } }, write: async () => { used.push('write'); if (full === 'write') throw { msBeforeNext: 1 } } }
  const s = await setup({ rate })
  try {
    await s.call('access', { accountId: ACC }); await s.call('importState', { accountId: ACC, job: 'f'.repeat(32) })
    await s.call('accessAdd', { accountId: ACC, secret: TOKEN }); await s.call('import', { accountId: ACC, remote: 'x' })
    assert.deepEqual(used, ['read', 'read', 'write', 'write'])
    full = 'read'
    const res = await s.call('access', { accountId: ACC })
    assert.equal(res.statusCode, 429); assert.deepEqual(res.body, { error: BUSY }); assert.equal(res.headers['Cache-Control'], 'no-store')
    assert.equal((await s.call('accessAdd', { accountId: ACC, secret: TOKEN })).statusCode, 200)
    full = 'write'
    assert.equal((await s.call('accessAdd', { accountId: ACC, secret: TOKEN })).statusCode, 429)
    // Without the secret, no limit is spent.
    used.length = 0
    await s.call('access', { accountId: ACC }, { ok: false })
    assert.deepEqual(used, [])
  } finally { await s.done() }
})

// A stand-in for Overleaf's RateLimiter: `points` per key, refused with a plain object as rate-limiter-flexible does.
function bucket(points) {
  const used = new Map(), keys = []
  return { keys, consume: async key => { keys.push(key); const n = (used.get(key) ?? 0) + 1; used.set(key, n); if (n > points) throw { msBeforeNext: 1000 } } }
}

test('the limits are per account: one account\'s burst leaves another\'s untouched; a bad accountId spends nothing', async () => {
  const reads = bucket(3), writes = bucket(2), allReads = bucket(1000), allWrites = bucket(1000)
  const s = await setup({ rate: { read: accountRate({ account: reads, all: allReads }), write: accountRate({ account: writes, all: allWrites }) } })
  try {
    for (let at = 0; at < 3; at++) assert.equal((await s.call('access', { accountId: ACC })).statusCode, 200)
    const over = await s.call('access', { accountId: ACC })
    assert.equal(over.statusCode, 429); assert.deepEqual(over.body, { error: BUSY })
    assert.equal((await s.call('importState', { accountId: ACC, job: 'f'.repeat(32) })).statusCode, 429)
    // Bob's reads and Alice's writes are their own buckets.
    assert.equal((await s.call('access', { accountId: OTHER_ACC })).statusCode, 200)
    assert.equal((await s.call('accessAdd', { accountId: ACC, secret: TOKEN })).statusCode, 200)
    assert.equal((await s.call('accessAdd', { accountId: ACC, secret: TOKEN })).statusCode, 200)
    assert.equal((await s.call('accessAdd', { accountId: ACC, secret: TOKEN })).statusCode, 429)
    assert.equal((await s.call('accessAdd', { accountId: OTHER_ACC, secret: TOKEN })).statusCode, 200)
    // The same account in capitals is the same bucket.
    assert.equal((await s.call('access', { accountId: ACC.toUpperCase() })).statusCode, 429)
    assert.ok(reads.keys.every(key => key === 'account:' + ACC || key === 'account:' + OTHER_ACC), JSON.stringify(reads.keys))
    // Every request within its account's limit also spends one point of the library-wide safety bucket.
    assert.equal(allReads.keys.length, 3 + 1, 'Alice\'s three and Bob\'s one; a request over its account\'s limit stops there')
    // Without a good accountId (or without the secret) nothing is spent.
    const before = reads.keys.length + writes.keys.length
    for (const accountId of [undefined, '', 'nobody', 5]) assert.equal((await s.call('access', { accountId })).statusCode, 400)
    assert.equal((await s.call('access', { accountId: NEW_ACC }, { ok: false })).statusCode, 401)
    assert.equal(reads.keys.length + writes.keys.length, before)
  } finally { await s.done() }
})

test('a full library-wide bucket refuses every account', async () => {
  const s = await setup({ rate: { read: accountRate({ account: bucket(100), all: bucket(2) }), write: accountRate({ account: bucket(100), all: bucket(100) }) } })
  try {
    assert.equal((await s.call('access', { accountId: ACC })).statusCode, 200)
    assert.equal((await s.call('access', { accountId: OTHER_ACC })).statusCode, 200)
    assert.equal((await s.call('access', { accountId: OTHER_ACC })).statusCode, 429)
    assert.equal((await s.call('access', { accountId: ACC })).statusCode, 429)
  } finally { await s.done() }
})

test('router and native wiring: the private routes are registered whether Git is on or off, with their own limits', async () => {
  const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..')
  const router = await fs.readFile(path.join(root, 'module/router.mjs'), 'utf8')
  assert.match(router, /new RateLimiter\('litralib-git-private-read',\{points:3000,duration:60\}\)/)
  assert.match(router, /new RateLimiter\('litralib-git-private-write',\{points:600,duration:60\}\)/)
  assert.match(router, /new RateLimiter\('litralib-git-private-account-read',\{points:300,duration:60\}\)/)
  assert.match(router, /new RateLimiter\('litralib-git-private-account-write',\{points:30,duration:60\}\)/)
  assert.ok(router.includes('rate:{read:accountRate({account:gitPrivateAccountReadLimiter,all:gitPrivateReadLimiter}),write:accountRate({account:gitPrivateAccountWriteLimiter,all:gitPrivateWriteLimiter})}'))
  const block = router.slice(router.indexOf('// Import from Overleaf'))
  for (const [route, handler] of [['git/access', 'access'], ['git/access/add', 'accessAdd'], ['git/import', 'import'], ['git/import/state', 'importState']])
    assert.ok(block.includes(`privateApiRouter.post('/internal/litralib/${route}',gitPrivate.${handler})`), route)
  // Outside the `if(gitEnabled())` block: registered either way.
  assert.ok(router.indexOf("privateApiRouter.post('/internal/litralib/git/access'") > router.indexOf('if(gitEnabled()){'))
  const gitBlock = router.slice(router.indexOf('if(gitEnabled()){'), router.indexOf('// Import from Overleaf'))
  assert.ok(!gitBlock.includes('/internal/litralib/git'))
  const native = await fs.readFile(path.join(root, 'module/git/native.mjs'), 'utf8')
  assert.match(native, /createPrivateGit\(/)
  assert.ok(native.includes('limitClone'))
})

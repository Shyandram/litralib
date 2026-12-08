// SPDX-License-Identifier: AGPL-3.0-only
// What the Git routes do: saved access (sealed, never returned), clone into a new project, connect / disconnect a
// project, pull, push, and replace one side with the other (previewed first). Jobs run in the background, in memory:
// one per project, two on the server, results kept ten minutes. Every transfer uses the acting person's own saved access; a message that reaches a browser is git's own
// (redacted with that secret), a refusal written here, or one generic sentence. The working copy of a linked project
// is <dataDir>/git/<projectId>. GitHub (SSH keys) only with github: true: otherwise keys are neither added nor offered
// (ones saved earlier stay stored), GitHub addresses are refused, and a GitHub link can only be disconnected.
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { cleanName, fail } from '../projects/private.mjs'
import { cleanBranch, cleanDefaultBranch, cleanToken, readRemote } from './address.mjs'
import { writerPath } from './project.mjs'
import { cleanConfirm, cleanPrefer } from './sync.mjs'
import { redact } from './vault.mjs'

export const KEEP_MS = 10 * 60 * 1000
export const MAX_CREDENTIALS = 10
export const GENERIC = 'Writer could not finish the Git work. Try again shortly.'
const PROJECT = /^[a-f0-9]{24}$/
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const JOB = /^[a-f0-9]{32}$/
export const LIST_CAP = 200
// A long list kept in a job and served on every status poll: its first LIST_CAP entries under `key`, and how many more
// as `<key>More` (only when there are more).
const capped = (key, list) => list.length > LIST_CAP ? { [key]: list.slice(0, LIST_CAP), [key + 'More']: list.length - LIST_CAP } : { [key]: list }
const isGit = error => error?.name === 'GitError'

// What a browser may see of an error: { status, message, exposed } (exposed false: log it, show GENERIC).
export function publicError(error, secrets = []) {
  if (Number.isSafeInteger(error?.status) && error.status >= 400 && error.status < 500) return { status: error.status, message: redact(error.message, secrets), exposed: true }
  if (error?.exposed === true || isGit(error)) return { status: 502, message: redact(error.message, secrets) || GENERIC, exposed: true }
  return { status: 502, message: GENERIC, exposed: false }
}
// The same error with every secret taken out (message, stderr), for throwing past the scope that held the secret.
function scrub(error, secrets) {
  const shown = publicError(error, secrets)
  if (shown.exposed) return Object.assign(fail(shown.status, shown.message), { exposed: true })
  return Object.assign(new Error(redact(error?.message, secrets)), { name: String(error?.name ?? 'Error'), code: error?.code })
}

export function createJobs({ clock = Date.now, perServer = 2, keepMs = KEEP_MS } = {}) {
  const jobs = new Map()
  const prune = () => { for (const [key, job] of jobs) if (job.state !== 'running' && clock() - job.finishedAt > keepMs) jobs.delete(key) }
  return {
    // Synchronous, so two requests cannot both pass: claim `key` or throw 409 (this key) / 429 (the server).
    reserve(key, info) {
      prune()
      const previous = jobs.get(key)
      if (previous?.state === 'running') throw fail(409, 'Writer is already running Git work for this paper. Wait for it to finish.')
      if ([...jobs.values()].filter(job => job.state === 'running').length >= perServer) throw fail(429, 'Writer is busy with other Git work. Try again shortly.')
      const job = { ...info, state: 'running', startedAt: clock(), finishedAt: null, result: null, error: null }
      let done = null
      jobs.set(key, job)
      Object.defineProperty(job, 'done', { get: () => done, enumerable: false })
      return {
        job,
        // Background work; `failure(error) -> message` turns a failure into what the job shows.
        run(work, failure = error => error?.message) {
          done = (async () => work())().then(result => { job.result = result; job.state = 'done' }, error => { job.error = failure(error); job.state = 'failed' }).finally(() => { job.finishedAt = clock() })
          return job
        },
        // Nothing ran (input refused, or a short locked step finished): the key is free again.
        release({ forget = false } = {}) { if (jobs.get(key) !== job) return; if (previous && !forget) jobs.set(key, previous); else jobs.delete(key) },
      }
    },
    get(key) { prune(); return jobs.get(key) ?? null },
    wait: key => jobs.get(key)?.done ?? Promise.resolve(),
  }
}

// user: { id, firstName, lastName, email }
// project: createWriterProject(...) (project.mjs); git: createGit(...); sync: createSync(...); vault: createVault(...)
export function createOperations({ store, vault, git, sync, project, dataDir, scratchDir, jobs = createJobs(), clock = Date.now, testRoot = null, github = true, onError = () => {} }) {
  github = github === true
  const copyOf = projectId => path.join(dataDir, 'git', projectId)
  // Saved access a person may choose: with GitHub off, no SSH key.
  const usable = row => github || row.kind !== 'ssh'
  // An address, or a pasted git clone line: its -b fills in an empty branch and its folder name an empty project name.
  const parse = (remote, branch) => {
    const read = readRemote(remote, { testRoot, github })
    return { target: read.target, wanted: cleanBranch(branch) || read.branch, name: read.name }
  }
  const projectKey = value => { const id = String(value ?? '').toLowerCase(); if (!PROJECT.test(id)) throw fail(404, 'This paper is not available.'); return id }
  const fits = (kind, host) => host === 'test' || (host === 'github' && kind === 'ssh') || (host === 'overleaf' && kind === 'overleaf')
  const shown = row => ({ id: row._id, kind: row.kind, label: row.label, fingerprint: row.fingerprint, createdAt: new Date(row.createdAt).toISOString() })
  const nameOf = user => [user.firstName, user.lastName].map(part => String(part ?? '').trim()).filter(Boolean).join(' ') || String(user.email ?? '').split('@')[0] || 'Writer'
  const author = user => ({ name: nameOf(user), email: String(user.email ?? '') })
  const linkView = link => link ? { host: link.host, display: link.display, branch: link.branch, lastSync: link.lastSync ? { at: new Date(link.lastSync.at).toISOString(), name: link.lastSync.name, action: link.lastSync.action, commit: link.lastSync.commit } : null } : null
  // mine: the viewer ran it. Only they get its result or error (git's message can name the key's owner).
  const jobView = (job, userId) => {
    if (!job) return null
    const mine = job.userId === userId
    return { action: job.action, state: job.state, by: job.by, mine, ...(mine && job.state === 'done' ? { result: job.result } : {}), ...(mine && job.state === 'failed' ? { error: job.error } : {}) }
  }
  const scratch = async prefix => { await fs.mkdir(scratchDir, { recursive: true, mode: 0o700 }); return fs.mkdtemp(path.join(scratchDir, prefix)) }
  // A failure in a background job: what the job shows, and the detail (without secrets) for the log.
  const failure = (secrets, context) => error => {
    const result = publicError(error, secrets)
    if (!result.exposed) onError({ name: String(error?.name ?? 'Error'), message: redact(error?.message, secrets) }, context)
    return result.message
  }

  function cleanAccept(value) {
    if (value === undefined || value === null || value === '') return null
    if (value !== 'rewritten') throw fail(400, 'Choose how to continue.')
    return value
  }
  function cleanMessage(value, fallback = 'Update from Writer') {
    if (value === undefined || value === null) return fallback
    if (typeof value !== 'string') throw fail(400, 'Write the message as text.')
    const message = value.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim()
    if (message.length > 200) throw fail(400, 'Keep the message to one line of at most 200 characters.')
    return message || fallback
  }
  function cleanSide(value) {
    if (value !== 'writer' && value !== 'repository') throw fail(400, 'Choose which side to replace.')
    return value
  }
  // The acting person's own saved access that fits the repository's host, opened. -> { credential, secrets }
  async function access(userId, credentialId, host) {
    let row
    if (credentialId === undefined || credentialId === null || credentialId === '') {
      const fitting = (await store.credentials.list(userId)).filter(item => usable(item) && fits(item.kind, host))
      if (!fitting.length) throw fail(400, 'Add your own Git access first.')
      if (fitting.length > 1) throw fail(400, 'Choose which Git access to use.')
      row = fitting[0]
    } else {
      if (typeof credentialId !== 'string' || !UUID.test(credentialId)) throw fail(400, 'Choose which Git access to use.')
      row = await store.credentials.get(userId, credentialId)
      if (!row) throw fail(404, 'This Git access is not available.')
    }
    if (!fits(row.kind, host)) throw fail(400, host === 'overleaf' ? 'Use an Overleaf token for an Overleaf repository.' : 'Use an SSH key for a GitHub repository.')
    let secret
    try { secret = vault.open(row.sealed, userId) } catch { throw fail(400, 'This saved Git access cannot be read. Delete it and add it again.') }
    return { credential: row.kind === 'ssh' ? { kind: 'ssh', key: secret } : { kind: 'overleaf', token: secret }, secrets: [secret] }
  }

  // The paper's link and the acting person's access that fits it (the caller holds the paper's lock).
  async function linked(projectId, user, input) {
    const link = await store.links.get(projectId)
    if (!link) throw fail(409, 'Connect this paper to a repository first.')
    if (link.host === 'github' && !github) throw fail(409, 'GitHub repositories are not in use right now.')
    return { link, ...(await access(user.id, input.credentialId, link.host)) }
  }
  // One job on a linked project: snapshot -> engine (engine(writer) -> its result) -> write back -> settle -> last sync.
  // -> what the job shows
  function job(action, projectId, user, input, engine, view = () => ({})) {
    const lock = jobs.reserve(projectId, { action, userId: user.id, by: nameOf(user) })
    let link, credential, secrets
    return (async () => {
      try { ({ link, credential, secrets } = await linked(projectId, user, input)) } catch (error) { lock.release(); throw error }
      lock.run(async () => {
        const dir = copyOf(projectId), work = await scratch('sync-')
        try {
          const writer = await project.snapshot(projectId, work)
          const marks = new Map(writer.map(file => [file.path, file.mark]))
          const result = await engine({ dir, url: link.url, branch: link.branch, credential, writer: writer.map(file => ({ path: file.path, absolute: file.absolute })), author: author(user) })
          let applied = { written: [], kept: [], skipped: [] }
          if (result.status === 'done') {
            applied = await project.apply(projectId, user.id, result.changes, marks)
            // A change Writer did not take because it was edited meanwhile, or whose write failed, is merged again next
            // time; a name Writer refuses is never held (a held path Writer lacks would be deleted from the repository by
            // the next push) and does not hold the copy back.
            const failed = applied.skipped.filter(item => item.reason === 'not written')
            await sync.settle({ dir, held: await project.paths(projectId), kept: [...applied.kept, ...failed.map(item => item.path)], unheld: applied.skipped.filter(item => item.reason !== 'not written') })
          }
          if (result.status === 'done' || result.status === 'up-to-date') await store.links.setLastSync(projectId, { at: new Date(clock()), userId: user.id, name: nameOf(user), action, commit: result.after })
          // Only when there are any: conflictsMore (conflicted paths past the listed ones), groups (conflicted paths that
          // take one side together) and message (why a choice was refused).
          const extras = { ...(result.conflictsMore > 0 ? { conflictsMore: result.conflictsMore } : {}), ...(result.groups?.length ? { groups: result.groups } : {}),
            ...(result.status === 'conflict' && typeof result.message === 'string' ? { message: result.message } : {}) }
          return { status: result.status, ...view(result), changed: [...applied.written].sort(), kept: [...applied.kept].sort(), conflicts: result.conflicts ?? [], ...extras,
            ...capped('skipped', [...result.skipped, ...applied.skipped]), pushed: Boolean(result.pushed),
            ...(result.status === 'rewritten' ? capped('writerOnly', result.writerOnly ?? []) : {}) }
        } finally { await fs.rm(work, { recursive: true, force: true }) }
      }, failure(secrets, 'git ' + action))
      return { started: true }
    })()
  }
  // One Pull or Push.
  function transfer(action, projectId, user, input) {
    projectId = projectKey(projectId)
    const prefer = cleanPrefer(input.prefer), accept = cleanAccept(input.accept), message = action === 'push' ? cleanMessage(input.message) : 'Update from Writer'
    return job(action, projectId, user, input, options => sync.sync({ ...options, push: action === 'push', prefer, accept, message }))
  }

  const cloneRequests = new Map() // requestId -> { userId, job (a promise of the job's id), at }
  return {
    // The hosts a person can use, for the interface: ['github', 'overleaf'] or ['overleaf'].
    hosts: github ? ['github', 'overleaf'] : ['overleaf'],
    credentials: {
      list: async userId => (await store.credentials.list(userId)).filter(usable).map(shown),
      async add(userId, { kind, label, secret } = {}) {
        if (!github && kind === 'ssh') throw fail(400, 'SSH keys are not in use. Add an Overleaf git token.')
        if (!github && kind !== 'overleaf') throw fail(400, 'Add an Overleaf git token.')
        if (kind !== 'ssh' && kind !== 'overleaf') throw fail(400, 'Choose an SSH key or an Overleaf token.')
        if (await store.credentials.count(userId) >= MAX_CREDENTIALS) throw fail(400, `You can save up to ${MAX_CREDENTIALS} kinds of Git access. Delete one first.`)
        let stored, fingerprint
        if (kind === 'ssh') ({ key: stored, fingerprint } = await git.inspectKey(secret))
        else { stored = cleanToken(secret); fingerprint = 'SHA256:' + crypto.createHash('sha256').update(stored).digest('base64').replace(/=+$/, '') }
        const row = { _id: crypto.randomUUID(), userId, kind, label: cleanName(label).slice(0, 60) || (kind === 'ssh' ? 'GitHub key' : 'Overleaf token'), sealed: vault.seal(stored, userId), fingerprint, createdAt: new Date(clock()) }
        await store.credentials.insert(row)
        return shown(row)
      },
      async remove(userId, id) {
        if (typeof id !== 'string' || !UUID.test(id) || !(await store.credentials.remove(userId, id))) throw fail(404, 'This Git access is not available.')
        return { removed: true }
      },
    },

    clone: {
      // admit(): a check before a new job is reserved (the library's import: the person's clone limit), not run for a
      // repeated request.
      async start(user, { remote, branch, credentialId, name, requestId } = {}, { admit = null } = {}) {
        const { target, wanted, name: lineName } = parse(remote, branch)
        if (requestId !== undefined && (typeof requestId !== 'string' || !UUID.test(requestId))) throw fail(400, 'Start again.')
        for (const [id, row] of cloneRequests) if (clock() - row.at > KEEP_MS) cloneRequests.delete(id)
        const repeated = requestId && cloneRequests.get(requestId)
        if (repeated) { if (repeated.userId !== user.id) throw fail(409, 'Start again.'); return { job: await repeated.job } }
        // Recorded before the first await (admit() included), so a double click gets this request's job, or its refusal,
        // rather than a second project or a second point of the limit. A refused request is forgotten: it may try again.
        let started
        const entry = { userId: user.id, at: clock(), job: new Promise((resolve, reject) => { started = { resolve, reject } }) }
        entry.job.catch(() => {})
        if (requestId) cloneRequests.set(requestId, entry)
        const refused = error => { if (requestId && cloneRequests.get(requestId) === entry) cloneRequests.delete(requestId); started.reject(error); return error }
        if (admit) await Promise.resolve().then(admit).catch(error => { throw refused(error) })
        const id = crypto.randomBytes(16).toString('hex')
        let lock
        try { lock = jobs.reserve('clone:' + id, { action: 'clone', userId: user.id, by: nameOf(user) }) } catch (error) { throw refused(error) }
        let credential, secrets
        try { ({ credential, secrets } = await access(user.id, credentialId, target.host)) } catch (error) { lock.release(); throw refused(error) }
        started.resolve(id)
        const title = cleanName(name) || cleanName(lineName) || cleanName(target.display.split('/').pop().replace(/\.git$/, '')) || 'Git project'
        lock.run(async () => {
          const work = path.join(await scratch('clone-'), 'copy')
          let projectId = null, final = null
          try {
            const cloned = await sync.clone({ dir: work, url: target.url, branch: wanted, credential })
            projectId = String(await project.create(user.id, title))
            final = copyOf(projectId)
            const applied = await project.apply(projectId, user.id, cloned.files.map(file => ({ path: file.path, action: 'write', absolute: file.absolute })), new Map())
            await Promise.resolve(project.setMain(projectId)).catch(error => onError({ name: String(error?.name ?? 'Error'), message: redact(error?.message, secrets) }, 'git clone main document'))
            await fs.mkdir(path.dirname(final), { recursive: true, mode: 0o700 })
            await fs.rename(work, final)
            await sync.settle({ dir: final, held: await project.paths(projectId), kept: [], unheld: applied.skipped })
            await store.links.insert({ projectId, host: target.host, url: target.url, display: target.display, branch: cloned.branch, createdBy: user.id, createdAt: new Date(clock()),
              lastSync: { at: new Date(clock()), userId: user.id, name: nameOf(user), action: 'clone', commit: cloned.commit } })
            return { projectId, ...capped('skipped', [...cloned.skipped, ...applied.skipped]) }
          } catch (error) {
            if (projectId) await Promise.resolve(project.destroy(projectId, user.id)).catch(problem => onError({ name: String(problem?.name ?? 'Error'), message: redact(problem?.message, secrets) }, 'git clone cleanup'))
            if (final) await sync.remove(final).catch(() => {})
            throw error
          } finally { await fs.rm(path.dirname(work), { recursive: true, force: true }) }
        }, failure(secrets, 'git clone'))
        return { job: id }
      },
      state(userId, id) {
        const job = typeof id === 'string' && JOB.test(id) ? jobs.get('clone:' + id) : null
        if (!job || job.userId !== userId) throw fail(404, 'This Git job is not available.')
        return job.state === 'done' ? { state: 'done', projectId: job.result.projectId, skipped: job.result.skipped, ...(job.result.skippedMore ? { skippedMore: job.result.skippedMore } : {}) } : job.state === 'failed' ? { state: 'failed', error: job.error } : { state: 'running' }
      },
    },

    async status(projectId, userId, canWrite) {
      projectId = projectKey(projectId)
      const link = await store.links.get(projectId)
      const out = { link: linkView(link), canWrite: Boolean(canWrite), job: jobView(jobs.get(projectId), userId) }
      // A writer's own access that fits the link, to choose from (no dates, nothing sealed).
      if (canWrite) out.credentials = (await store.credentials.list(userId)).filter(row => usable(row) && (!link || fits(row.kind, link.host))).map(row => ({ id: row._id, kind: row.kind, label: row.label, fingerprint: row.fingerprint }))
      return out
    },

    async connect(projectId, user, { remote, branch, credentialId } = {}) {
      projectId = projectKey(projectId)
      const { target, wanted } = parse(remote, branch)
      const lock = jobs.reserve(projectId, { action: 'connect', userId: user.id, by: nameOf(user) })
      let secrets = []
      try {
        if (await store.links.get(projectId)) throw fail(409, 'This paper is already linked to a repository. Disconnect it first.')
        const opened = await access(user.id, credentialId, target.host)
        secrets = opened.secrets
        await fs.mkdir(scratchDir, { recursive: true, mode: 0o700 })
        // The person's access must reach the repository (and the branch, when one is named) before anything is saved.
        const { stdout } = await git.run(['ls-remote', '--symref', '--', target.url, 'HEAD', ...(wanted ? ['refs/heads/' + wanted] : [])], { cwd: scratchDir, credential: opened.credential })
        const lines = stdout.split('\n').filter(Boolean)
        const fallback = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(stdout)?.[1]
        if (wanted && lines.length && !lines.some(line => line.endsWith('\trefs/heads/' + wanted))) throw fail(400, 'This branch is not in the repository.')
        const resolved = wanted || cleanDefaultBranch(fallback ?? '') || 'main'
        await sync.remove(copyOf(projectId))
        const link = { projectId, host: target.host, url: target.url, display: target.display, branch: resolved, createdBy: user.id, createdAt: new Date(clock()), lastSync: null }
        await store.links.insert(link)
        return { link: linkView(link) }
      } catch (error) { throw scrub(error, secrets) } finally { lock.release() }
    },

    // The link and the working copy go; the paper's files and the repository are not touched.
    async disconnect(projectId) {
      projectId = projectKey(projectId)
      const lock = jobs.reserve(projectId, { action: 'disconnect' })
      try {
        await store.links.remove(projectId)
        await sync.remove(copyOf(projectId))
        return { disconnected: true }
      } finally { lock.release({ forget: true }) }
    },

    // A deleted project: its link and working copy go once no job runs for it. A job that was running fails on the
    // missing project (its snapshot or write-back), and a later one finds no link, so no copy is left or made again.
    async forget(projectId) {
      projectId = projectKey(projectId)
      for (let job = jobs.get(projectId); job?.state === 'running'; job = jobs.get(projectId)) await (job.done ?? new Promise(resolve => setTimeout(resolve, 50)))
      await store.links.remove(projectId)
      await sync.remove(copyOf(projectId))
    },

    pull: async (projectId, user, input = {}) => transfer('pull', projectId, user, input),
    push: async (projectId, user, input = {}) => transfer('push', projectId, user, input),

    // Replace one side with the other (sync.mjs replace): 'writer' makes Writer match the repository (Writer-only files
    // removed, nothing pushed), 'repository' makes the repository match Writer (one commit, pushed without force).
    // confirm: what the person approved from the preview (its counts and its check); the job fails with 409's sentence
    // when the files it finds are not exactly those (sync.mjs replaceCheck).
    async replace(projectId, user, input = {}) {
      projectId = projectKey(projectId)
      const side = cleanSide(input.side), accept = cleanAccept(input.accept), confirm = cleanConfirm(input.confirm)
      const message = side === 'repository' ? cleanMessage(input.message, 'Replace with Writer\'s files') : ''
      return job('replace-' + side, projectId, user, input, options => sync.replace({ ...options, side, confirm, accept, holds: writerPath, message }),
        result => ({ side, overwrite: result.overwrite ?? 0, remove: result.remove ?? 0, add: result.add ?? 0 }))
    },
    // What a replace would do, after a fetch, changing nothing. -> { status: 'ready', overwrite, remove, add, sample:
    // { overwrite, remove } (up to 20 paths each), check } | { status: 'rewritten', writerOnly }
    async replacePreview(projectId, user, input = {}) {
      projectId = projectKey(projectId)
      const side = cleanSide(input.side), accept = cleanAccept(input.accept)
      const lock = jobs.reserve(projectId, { action: 'replace-preview', userId: user.id, by: nameOf(user) })
      let secrets = []
      try {
        const opened = await linked(projectId, user, input)
        secrets = opened.secrets
        const work = await scratch('preview-')
        try {
          const writer = await project.snapshot(projectId, work)
          const result = await sync.replace({ dir: copyOf(projectId), url: opened.link.url, branch: opened.link.branch, credential: opened.credential, writer: writer.map(file => ({ path: file.path, absolute: file.absolute })), side, accept, preview: true, holds: writerPath, author: author(user) })
          if (result.status === 'rewritten') return { status: 'rewritten', ...capped('writerOnly', result.writerOnly ?? []) }
          return { status: 'ready', overwrite: result.overwrite, remove: result.remove, add: result.add, sample: { overwrite: result.sample.overwrite, remove: result.sample.remove }, check: result.check }
        } finally { await fs.rm(work, { recursive: true, force: true }) }
      } catch (error) { throw scrub(error, secrets) } finally { lock.release() }
    },
    // Tests and shutdown: resolves when the paper's (or clone's) current job has finished.
    wait: id => jobs.wait(JOB.test(String(id)) ? 'clone:' + id : String(id).toLowerCase()),
    // Scratch copies left by a restart are never resumed.
    cleanup: () => fs.rm(scratchDir, { recursive: true, force: true }),
  }
}

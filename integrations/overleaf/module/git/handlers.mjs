// SPDX-License-Identifier: AGPL-3.0-only
// The Git routes (registered in router.mjs; every one needs a login, the project ones Overleaf's own access checks):
//   GET  /litralib/git/credentials                    -> { credentials: [{ id, kind, label, fingerprint, createdAt }], hosts }
//     hosts: ['overleaf'], or ['github', 'overleaf'] when GitHub is switched on (SSH keys are listed only then)
//   POST /litralib/git/credentials       { kind: 'ssh'|'overleaf', label?, secret } -> { credential }
//   POST /litralib/git/credentials/delete { id }      -> { removed: true }
//   POST /litralib/git/clone   { remote, branch?, credentialId?, name?, requestId? } -> { job }
//   GET  /litralib/git/clone/:job                     -> { state: 'running'|'done'|'failed', projectId?, skipped?, error? }
//   GET  /project/:id/litralib/git          (read)   -> { link, canWrite, job, credentials? (writers: their own that fit) }
//     job: null | { action, state, by, mine, result? error? } (result and error only when mine: the viewer ran it)
//   POST /project/:id/litralib/git/connect  { remote, branch?, credentialId? } -> { link }
//   POST /project/:id/litralib/git/disconnect                                 -> { disconnected: true }
//   POST /project/:id/litralib/git/pull     { credentialId?, prefer?, accept? }  -> { started: true }
//   POST /project/:id/litralib/git/push     { credentialId?, message?, prefer?, accept? } -> { started: true }
//     accept: 'rewritten' continues after the repository's history was rewritten (the job's status 'rewritten').
//     prefer: 'writer' | 'repository' for every conflicted file, or { path: 'writer' | 'repository' } (at most 500).
//   POST /project/:id/litralib/git/replace/preview { credentialId?, side: 'writer'|'repository', accept? }
//     -> { status: 'ready', overwrite, remove, add, sample: { overwrite: [path], remove: [path] } (up to 20 each), check }
//      | { status: 'rewritten', writerOnly, writerOnlyMore? } (after a fetch; nothing changes)
//   POST /project/:id/litralib/git/replace { credentialId?, side, confirm: { overwrite, remove, add?, check }, message?, accept? }
//     -> { started: true } (a job: action 'replace-writer' | 'replace-repository'; it fails with "The files changed
//     since you looked. Check again." when the files it finds are not the preview's: check is the preview's opaque
//     hash of exactly which files; the counts are for display)
// Errors are { error: text }: a refusal's own words, git's message (redacted), or one generic sentence.
import { fail } from '../projects/private.mjs'
import { publicError } from './operations.mjs'
import { redact } from './vault.mjs'

const pick = (body, keys) => Object.fromEntries(keys.filter(key => body[key] !== undefined).map(key => [key, body[key]]))

// deps: { operations, enabled(), userFor(req) -> { id, firstName, lastName, email } | null, canWrite(req, projectId), onError(error, context) }
export function createGitHandlers({ operations, enabled, userFor, canWrite, onError = () => {} }) {
  const route = (context, fn) => async (req, res) => {
    res.set('Cache-Control', 'no-store')
    try {
      if (!enabled()) throw fail(404, 'Not found.')
      const user = await userFor(req)
      if (!user?.id) throw fail(403, 'Sign in to use Git.')
      const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {}
      res.json(await fn({ req, body, user, projectId: String(req.params?.Project_id ?? '').toLowerCase() }))
    } catch (error) {
      const shown = publicError(error)
      if (!shown.exposed) onError({ name: String(error?.name ?? 'Error'), message: redact(error?.message).slice(0, 300) }, context)
      res.status(shown.status).json({ error: shown.message })
    }
  }
  return {
    credentialsList: route('git credentials', async ({ user }) => ({ credentials: await operations.credentials.list(user.id), hosts: operations.hosts })),
    credentialsAdd: route('git credentials', async ({ user, body }) => ({ credential: await operations.credentials.add(user.id, pick(body, ['kind', 'label', 'secret'])) })),
    credentialsDelete: route('git credentials', async ({ user, body }) => operations.credentials.remove(user.id, body.id)),
    cloneStart: route('git clone', async ({ user, body }) => operations.clone.start(user, pick(body, ['remote', 'branch', 'credentialId', 'name', 'requestId']))),
    cloneState: route('git clone', async ({ user, req }) => operations.clone.state(user.id, req.params?.job)),
    status: route('git status', async ({ user, req, projectId }) => operations.status(projectId, user.id, await Promise.resolve(canWrite(req, projectId)).then(Boolean, () => false))),
    connect: route('git connect', async ({ user, body, projectId }) => operations.connect(projectId, user, pick(body, ['remote', 'branch', 'credentialId']))),
    disconnect: route('git disconnect', async ({ projectId }) => operations.disconnect(projectId)),
    pull: route('git pull', async ({ user, body, projectId }) => operations.pull(projectId, user, pick(body, ['credentialId', 'prefer', 'accept']))),
    push: route('git push', async ({ user, body, projectId }) => operations.push(projectId, user, pick(body, ['credentialId', 'message', 'prefer', 'accept']))),
    replace: route('git replace', async ({ user, body, projectId }) => operations.replace(projectId, user, pick(body, ['credentialId', 'side', 'confirm', 'message', 'accept']))),
    replacePreview: route('git replace', async ({ user, body, projectId }) => operations.replacePreview(projectId, user, pick(body, ['credentialId', 'side', 'accept']))),
  }
}

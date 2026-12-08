// SPDX-License-Identifier: AGPL-3.0-only
// Import from Overleaf on the library's Writing page (docs/superpowers/specs/2026-11-11-import-from-overleaf-design.md):
// the library calls these on Writer's loopback web port with the shared sign-in secret (the public gateway blocks
// /internal/), as the signed-in account. Writer finds its own user from the account ID and does the work with the same
// operations as its own Git routes (module/git/operations.mjs): the same saved access, the same clone job.
//   POST /internal/litralib/git/access         {accountId}                     -> {enabled, credentials:[{id,label,createdAt}]}
//     Overleaf tokens only; never a kind, fingerprint or secret. Git off: {enabled:false, credentials:[]}.
//   POST /internal/litralib/git/access/add     {accountId,label?,secret}       -> {credential:{id,label,createdAt}}
//     An Overleaf token, saved as Writer's own "Add Overleaf token" saves it. The secret is never logged or echoed.
//   POST /internal/litralib/git/import         {accountId,remote,branch?,credentialId,name,requestId} -> {job}
//     Writer's own clone (POST /litralib/git/clone): the same requestId rule, the same job limits, and the person's
//     clone limit shared with that route (5 per 10 minutes), which a repeated request does not spend.
//   POST /internal/litralib/git/import/state   {accountId,job}                 -> {state,projectId?,skipped?,skippedMore?,error?}
//     The job's own person only.
// Every answer is no-store. Errors are {error, code?} and always carry a sentence: 401 without the secret, 400 for a
// bad accountId, 404 for the three work routes while Git is off, 409 WRITER_ACCOUNT_MISSING for an account that has
// not opened Writer yet, 429 over a limit, the operations' own refusals, else one generic sentence (logged, redacted).
import { fail } from '../projects/private.mjs'
import { GENERIC, publicError } from './operations.mjs'
import { redact } from './vault.mjs'

const ACCOUNT = /^(?:admin|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i
export const MISSING = 'Open Writer once to set up your account, then try again.'
export const CLONE_LIMIT = 'You can start up to 5 imports in 10 minutes. Try again in a few minutes.'
export const BUSY = 'Writer is answering too many requests from the library. Try again shortly.'
const pick = (body, keys) => Object.fromEntries(keys.filter(key => body[key] !== undefined).map(key => [key, body[key]]))
// A limiter's refusal is a plain object (rate-limiter-flexible's RateLimiterRes); a real Error is a failure.
const limited = (sentence) => error => { if (error instanceof Error) throw error; throw fail(429, sentence) }

// One kind's limit for the library's calls (Writer's RateLimiter or anything with consume(key, points, options)): each
// account's own bucket first, so one person's burst never stops another's, then one library-wide safety bucket.
export const accountRate = ({ account, all }) => async accountId => {
  await account.consume('account:' + accountId.toLowerCase(), 1, { method: 'userId' })
  await all.consume('litralib-library', 1, { method: 'ip' })
}

// deps: { authorized(req), enabled(), userForAccount(accountId) -> userId|null, userById(userId) -> { id, firstName,
// lastName, email } | null, operations (createOperations; may be null while Git is off), limitClone(userId) (rejects
// when the person is over the clone limit), rate: { read(accountId), write(accountId) } (the routes' own
// limits, see accountRate; spent only once the secret and the accountId are good), onError(error, context) }
export function createPrivateGit({ authorized, enabled, userForAccount, userById, operations, limitClone = async () => {}, rate = {}, onError = () => {} }) {
  const route = (kind, context, fn, { off = null } = {}) => async (req, res) => {
    res.set('Cache-Control', 'no-store')
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {}
    // The token the request carries, taken out of anything that is shown or logged.
    const secrets = typeof body.secret === 'string' ? [body.secret, body.secret.trim()].filter(Boolean) : []
    try {
      if (!authorized(req)) throw fail(401, 'Not allowed.')
      if (typeof body.accountId !== 'string' || !ACCOUNT.test(body.accountId)) throw fail(400, 'Send accountId.')
      await Promise.resolve(rate[kind]?.(body.accountId)).catch(limited(BUSY))
      if (!enabled()) { if (off) { res.json(off()); return } throw fail(404, 'Not found.') }
      const userId = await userForAccount(body.accountId)
      if (!userId) throw fail(409, MISSING, { code: 'WRITER_ACCOUNT_MISSING' })
      res.json(await fn(body, String(userId), secrets))
    } catch (error) {
      const shown = publicError(error, secrets)
      if (!shown.exposed) onError({ name: String(error?.name ?? 'Error'), message: redact(error?.message, secrets).slice(0, 300) }, context)
      const code = shown.status < 500 && typeof error?.extra?.code === 'string' ? { code: error.extra.code } : {}
      res.status(shown.status).json({ error: shown.message.trim() || GENERIC, ...code })
    }
  }
  const token = row => ({ id: row.id, label: row.label, createdAt: row.createdAt })
  return {
    access: route('read', 'git access', async (body, userId) => ({
      enabled: true, credentials: (await operations.credentials.list(userId)).filter(row => row.kind === 'overleaf').map(token),
    }), { off: () => ({ enabled: false, credentials: [] }) }),
    accessAdd: route('write', 'git access', async (body, userId) => ({
      credential: token(await operations.credentials.add(userId, { kind: 'overleaf', label: body.label, secret: body.secret })),
    })),
    import: route('write', 'git import', async (body, userId) => {
      const user = await userById(userId)
      if (!user?.id) throw fail(409, MISSING, { code: 'WRITER_ACCOUNT_MISSING' })
      const { job } = await operations.clone.start({ ...user, id: String(user.id) }, pick(body, ['remote', 'branch', 'credentialId', 'name', 'requestId']),
        { admit: () => Promise.resolve(limitClone(userId)).catch(limited(CLONE_LIMIT)) })
      return { job }
    }),
    importState: route('read', 'git import', async (body, userId) => operations.clone.state(userId, body.job)),
  }
}

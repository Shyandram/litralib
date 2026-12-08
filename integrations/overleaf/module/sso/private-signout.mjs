// SPDX-License-Identifier: AGPL-3.0-only
// LitraLib sign-out ends Writer at once: the library calls this on Writer's loopback web port with the shared sign-in
// secret (the public gateway blocks /internal/). Writer looks up its own user from the account ID and removes that
// user's sessions; open editors disconnect at their next session check.
const ACCOUNT = /^(?:admin|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i
export function createPrivateSignOut({ authorized, userForAccount, removeSessions }) {
  return async (req, res) => {
    res.set('Cache-Control', 'no-store')
    try {
      if (!authorized(req)) return res.status(401).json({ error: 'Not allowed.' })
      const accountId = req.body && typeof req.body === 'object' ? req.body.accountId : undefined
      if (typeof accountId !== 'string' || !ACCOUNT.test(accountId)) return res.status(400).json({ error: 'Send accountId.' })
      const user = await userForAccount(accountId)
      res.json({ signedOut: user ? await removeSessions(user) : 0 })
    } catch { res.status(502).json({ error: 'Writer sign-out is unavailable.' }) }
  }
}

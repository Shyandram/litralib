// SPDX-License-Identifier: AGPL-3.0-only
// Section ↔ research map links. The browser types a marker after a heading (native OT/History/Ctrl+Z); the server
// records the link only after the marker is in the source under a heading and the target is the viewer's own.
// Maps are private: only the linking library account sees the target, its state, the then/now preview and the link.
// Prose is never rewritten; "Mark reviewed" only updates the stored version.
import { timingSafeEqual } from 'node:crypto'
import { QuoteError, newAnchorId, ANCHOR } from '../quotes/insert.mjs'
import { findMapMarkers, MAP_MARKER_LINE } from './markers.mjs'
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const TARGET = /^(?:question|answer|next|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i

// deps: { userId(req), accountFor(req), library, links(), readSources(projectId), publicOrigin() }
export function createMapHandlers({ userId, accountFor, library, links, readSources, publicOrigin }) {
  const handler = fn => async (req, res) => {
    res.set('Cache-Control', 'private, no-store')
    try { res.json(await fn(req)) }
    catch (error) {
      const status = Number.isSafeInteger(error?.status) && error.status >= 400 && error.status < 600 ? error.status : 502
      res.status(status).json({ error: status === 502 ? 'Research map links are unavailable. Retry.' : error.message })
    }
  }
  const body = req => (req.body && typeof req.body === 'object' ? req.body : {})
  const account = async req => { const id = await accountFor(req); if (!id) throw new QuoteError(403, 'Sign in to Writer with your library account to link research maps.'); return id }
  const mapId = value => { if (typeof value !== 'string' || !UUID.test(value)) throw new QuoteError(400, 'Choose a research map.'); return value.toLowerCase() }
  const targetId = value => { if (typeof value !== 'string' || !TARGET.test(value)) throw new QuoteError(400, 'Choose a part of the map.'); return value.toLowerCase() }
  const linkId = value => { if (typeof value !== 'string' || !ANCHOR.test(value)) throw new QuoteError(400, 'Choose a section link.'); return value }
  const mapUrl = row => { const origin = publicOrigin().replace(/\/$/, ''); return origin ? `${origin}/research.html?id=${row.mapId}&node=${row.targetId}` : null }
  const ownTarget = async (accountId, map, target) => {
    const found = await library.map(accountId, map)
    const item = found?.targets.find(entry => entry.id === target)
    if (!item) throw new QuoteError(404, 'This part of the map is not available to your account.')
    return { map: found, target: item }
  }

  return {
    // Every viewer sees which sections carry a research link and whether the marker is there; only the linking
    // account sees what it links to, its state, the preview and the library link.
    list: handler(async req => {
      const projectId = req.params.Project_id
      const [rows, snapshot, accountId] = await Promise.all([(await links()).list(projectId), readSources(projectId), accountFor(req)])
      const markers = findMapMarkers(snapshot), own = rows.filter(row => accountId && row.accountId === accountId)
      let states = new Map(), reachable = true
      try { if (own.length) states = await library.mapState(accountId, own.map(({ mapId, targetId, version }) => ({ mapId, targetId, version }))) } catch { reachable = false }
      return {
        signedIn: Boolean(accountId), limited: snapshot.limited || [],
        links: rows.map(row => {
          const where = markers.get(row.linkId) || [], mine = own.includes(row)
          const base = { linkId: row.linkId, mine, draft: where.length === 1 ? 'present' : where.length ? 'duplicate' : 'missing', heading: where[0]?.heading || '', where: where.slice(0, 5).map(({ documentId, path, from }) => ({ documentId, path, from })) }
          if (!mine) return base
          const now = reachable ? states.get(row.mapId + ':' + row.targetId) || { state: 'gone' } : { state: 'unknown' }
          return {
            ...base, mapId: row.mapId, targetId: row.targetId, targetType: row.targetType, label: row.label, state: now.state,
            url: ['current', 'outdated'].includes(now.state) ? mapUrl(row) : null,
            ...(now.state === 'outdated' ? { preview: { then: { label: row.label, text: row.snapshot }, now: { label: now.label, text: now.text } } } : {}),
          }
        }),
      }
    }),
    maps: handler(async req => ({ maps: await library.maps(await account(req)) })),
    map: handler(async req => {
      const found = await library.map(await account(req), mapId(body(req).mapId))
      if (!found) throw new QuoteError(404, 'This research map is not available to your account.')
      return { map: found }
    }),
    // A fresh marker line to put after the chosen heading. Nothing is stored until the editor change reaches the server.
    plan: handler(async req => {
      const input = body(req), accountId = await account(req)
      const { target } = await ownTarget(accountId, mapId(input.mapId), targetId(input.targetId))
      const id = newAnchorId()
      return { linkId: id, body: MAP_MARKER_LINE(id), label: target.label }
    }),
    record: handler(async req => {
      const input = body(req), accountId = await account(req), projectId = req.params.Project_id
      const id = linkId(input.linkId), map = mapId(input.mapId), target = targetId(input.targetId)
      const [{ map: found, target: item }, snapshot] = await Promise.all([ownTarget(accountId, map, target), readSources(projectId)])
      const where = findMapMarkers(snapshot).get(id) || []
      if (where.length !== 1) throw new QuoteError(409, where.length ? 'This section marker appears more than once.' : 'The section marker is not in the saved source yet.')
      if (!where[0].heading) throw new QuoteError(409, 'Place the link directly under a section heading.')
      await (await links()).record({ projectId, linkId: id, accountId, userId: String(userId(req)), mapId: map, targetId: target, targetType: item.type, label: item.label, version: item.version, revision: found.revision, snapshot: item.text })
      return { linkId: id, heading: where[0].heading }
    }),
    // The owner accepted the map change: store the target as it is now. The manuscript is not touched.
    review: handler(async req => {
      const accountId = await account(req), projectId = req.params.Project_id, id = linkId(body(req).linkId)
      const row = (await (await links()).list(projectId)).find(item => item.linkId === id)
      if (!row || row.accountId !== accountId) throw new QuoteError(404, 'This section link is not yours.')
      const now = (await library.mapState(accountId, [{ mapId: row.mapId, targetId: row.targetId, version: row.version }])).get(row.mapId + ':' + row.targetId)
      if (!now || now.state === 'gone') throw new QuoteError(409, 'This part of the map no longer exists.')
      await (await links()).review({ projectId, linkId: id, accountId, label: now.label, version: now.version, revision: now.revision ?? row.revision, snapshot: now.text })
      return { linkId: id, state: 'current' }
    }),
    // The owner can forget a link; anyone with write access can forget one whose marker is gone.
    remove: handler(async req => {
      const accountId = await accountFor(req), projectId = req.params.Project_id, id = linkId(body(req).linkId)
      const [rows, snapshot] = await Promise.all([(await links()).list(projectId), readSources(projectId)])
      const row = rows.find(item => item.linkId === id)
      if (!row) return { linkId: id, removed: false }
      if (row.accountId !== accountId && findMapMarkers(snapshot).has(id)) throw new QuoteError(403, 'Only the person who linked this section can remove the link while its marker is in the draft.')
      return { linkId: id, removed: await (await links()).remove(projectId, id) }
    }),
  }
}

// For the library's "Used in Writer" on a map page: the account's own links to one map, only in projects that
// account's Writer user can still read natively. deps: { authorized(req), userForAccount(accountId), canRead(userId,
// projectId), projectName(projectId), links(), readSources(projectId), writerOrigin() }
export function createPrivateMapSections({ authorized, userForAccount, canRead, projectName, links, readSources, writerOrigin }) {
  return async (req, res) => {
    res.set('Cache-Control', 'no-store')
    try {
      if (!authorized(req)) return res.status(401).json({ error: 'Not allowed.' })
      const input = req.body && typeof req.body === 'object' ? req.body : {}
      if (!(input.accountId === 'admin' || (typeof input.accountId === 'string' && UUID.test(input.accountId))) || typeof input.mapId !== 'string' || !UUID.test(input.mapId)) return res.status(400).json({ error: 'Send accountId and mapId.' })
      const user = await userForAccount(input.accountId)
      if (!user) return res.json({ sections: [] })
      const rows = await (await links()).forMap(input.accountId, input.mapId.toLowerCase()), byProject = new Map()
      for (const row of rows) byProject.set(row.project, [...(byProject.get(row.project) || []), row])
      const sections = [], origin = writerOrigin().replace(/\/$/, '')
      for (const [project, projectRows] of [...byProject].slice(0, 50)) {
        if (!await canRead(user, project)) continue
        const [name, snapshot] = await Promise.all([projectName(project), readSources(project).catch(() => ({ documents: [] }))])
        const markers = findMapMarkers(snapshot)
        for (const row of projectRows) {
          const where = markers.get(row.linkId)
          if (where?.length) sections.push({ projectId: project, projectName: name || 'Untitled project', heading: where[0].heading, targetId: row.targetId, url: origin ? `${origin}/project/${project}` : null })
        }
      }
      res.json({ sections: sections.slice(0, 200) })
    } catch { res.status(502).json({ error: 'Writer sections are unavailable.' }) }
  }
}

// The library calls the map-sections endpoint directly on Writer's loopback web port with the shared sign-in secret.
// Anything that came through the public gateway carries X-Forwarded-For (the gateway always sets it) and is refused.
export function privateLibraryRequest(req, secret = process.env.PAPERLIB_WRITER_SSO_SECRET) {
  const remote = String(req.socket?.remoteAddress || '').replace(/^::ffff:/, '')
  if (!['127.0.0.1', '::1'].includes(remote)) return false
  if (req.headers['x-forwarded-for'] !== undefined || req.headers['cf-connecting-ip'] !== undefined || req.headers.forwarded !== undefined) return false
  const match = /^Bearer ([a-f0-9]{64})$/i.exec(String(req.headers.authorization || ''))
  if (!match || typeof secret !== 'string' || !/^[a-f0-9]{64}$/i.test(secret)) return false
  return timingSafeEqual(Buffer.from(match[1].toLowerCase()), Buffer.from(secret.toLowerCase()))
}

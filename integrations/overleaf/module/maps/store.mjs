// SPDX-License-Identifier: AGPL-3.0-only
// Section links to research map targets: one row per (project, marker). The target's text when linked or last
// reviewed (`snapshot`) is the owner's private map content: handlers return it only to the linking library account.
// Collection litralibMapLinks joins project expiry; the cold runtime backup covers it with the rest of Mongo.
import { ANCHOR } from '../quotes/insert.mjs'
export const MAP_LINK_LIMIT = 500
const objectId = value => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value)
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value)
const target = value => ['question', 'answer', 'next'].includes(value) || uuid(value)
const options = { writeConcern: { w: 'majority', j: true, wtimeoutMS: 5000 }, maxTimeMS: 5000 }
const text = (value, max) => typeof value === 'string' && value.length <= max

export function createMapLinkStore({ collection, now = () => new Date() }) {
  if (!collection) throw Error('Native map link collection is required.')
  const shape = row => ({ linkId: row.linkId, mapId: row.mapId, targetId: row.targetId, targetType: row.targetType, label: row.label, version: row.version, revision: row.revision, snapshot: row.snapshot, accountId: row.accountId, insertedBy: row.insertedBy, insertedAt: row.insertedAt, reviewedAt: row.reviewedAt })
  const valid = ({ mapId, targetId, targetType, label, version, revision, snapshot }) => uuid(mapId) && target(targetId) && /^[a-z-]{1,40}$/.test(targetType) && text(label, 800) && /^[a-f0-9]{64}$/.test(version) && Number.isSafeInteger(revision) && text(snapshot, 4000)
  return {
    async list(projectId) {
      if (!objectId(projectId)) throw Error('Invalid project')
      return (await collection.find({ project: projectId }, { maxTimeMS: 5000 }).sort({ insertedAt: 1 }).limit(MAP_LINK_LIMIT).toArray()).map(shape)
    },
    // Rows of one library account for one map, across projects (for the library's "Used in Writer").
    async forMap(accountId, mapId) {
      if (!uuid(mapId) || !(accountId === 'admin' || uuid(accountId))) throw Error('Invalid map query')
      return (await collection.find({ accountId, mapId }, { maxTimeMS: 5000 }).limit(MAP_LINK_LIMIT).toArray()).map(row => ({ project: row.project, ...shape(row) }))
    },
    async record({ projectId, linkId, accountId, userId, ...link }) {
      if (!objectId(projectId) || !ANCHOR.test(linkId) || !(accountId === 'admin' || uuid(accountId)) || !objectId(userId) || !valid(link)) throw Error('Invalid map link')
      const _id = projectId + ':' + linkId
      if (await collection.findOne({ _id }, { maxTimeMS: 5000 })) throw Object.assign(Error('This section link is already recorded.'), { status: 409 })
      if (await collection.countDocuments({ project: projectId }, { maxTimeMS: 5000 }) >= MAP_LINK_LIMIT) throw Object.assign(Error('Too many section links in this paper.'), { status: 413 })
      const at = now()
      await collection.insertOne({ _id, project: projectId, linkId, accountId, insertedBy: userId, insertedAt: at, reviewedAt: at, mapId: link.mapId, targetId: link.targetId, targetType: link.targetType, label: link.label, version: link.version, revision: link.revision, snapshot: link.snapshot }, options)
    },
    // Owner reviewed the change: the stored version and text become the target as it is now.
    async review({ projectId, linkId, accountId, label, version, revision, snapshot }) {
      if (!objectId(projectId) || !ANCHOR.test(linkId) || !text(label, 800) || !/^[a-f0-9]{64}$/.test(version) || !Number.isSafeInteger(revision) || !text(snapshot, 4000)) throw Error('Invalid map review')
      return (await collection.updateOne({ _id: projectId + ':' + linkId, accountId }, { $set: { label, version, revision, snapshot, reviewedAt: now() } }, options)).matchedCount === 1
    },
    async remove(projectId, linkId) {
      if (!objectId(projectId) || !ANCHOR.test(linkId)) throw Error('Invalid map link')
      return (await collection.deleteOne({ _id: projectId + ':' + linkId }, options)).deletedCount === 1
    },
  }
}

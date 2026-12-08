// SPDX-License-Identifier: AGPL-3.0-only
// Quote anchors: one row per (project, marker). Identities and page only; no quote text and never the reader's note.
// The library account that inserted the quote is kept so only that account sees the annotation's state.
// Collection litralibQuoteAnchors joins project expiry; the cold runtime backup covers it with the rest of Mongo.
import { ANCHOR } from './insert.mjs'
import { citationKeyValid } from '../references/store.mjs'
export const ANCHOR_LIMIT = 2000
const objectId = value => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value)
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value)
const account = value => value === 'admin' || uuid(value)
const options = { writeConcern: { w: 'majority', j: true, wtimeoutMS: 5000 }, maxTimeMS: 5000 }

export function createQuoteStore({ collection, now = () => new Date() }) {
  if (!collection) throw Error('Native quote anchor collection is required.')
  const shape = row => ({ anchorId: row.anchorId, paperId: row.paperId, annotationId: row.annotationId, source: row.source, fingerprint: row.fingerprint, page: row.page, pageInDraft: row.pageInDraft === true, version: row.version, accountId: row.accountId, key: row.key, insertedBy: row.insertedBy, insertedAt: row.insertedAt })
  return {
    async list(projectId) {
      if (!objectId(projectId)) throw Error('Invalid project')
      return (await collection.find({ project: projectId }, { maxTimeMS: 5000 }).sort({ insertedAt: 1 }).limit(ANCHOR_LIMIT).toArray()).map(shape)
    },
    async record({ projectId, anchorId, paperId, annotationId, source, fingerprint, page, pageInDraft = false, version, accountId, key, userId }) {
      if (!objectId(projectId) || !ANCHOR.test(anchorId) || !uuid(paperId) || !uuid(annotationId) || !/^(pdf|online:[a-z0-9-]{1,40})$/.test(source)
        || !/^[a-f0-9]{16,128}$/.test(fingerprint) || !Number.isInteger(page) || page < 1 || !/^[a-f0-9]{64}$/.test(version) || !account(accountId) || !citationKeyValid(key) || !objectId(userId)) throw Error('Invalid quote anchor')
      const _id = projectId + ':' + anchorId
      if (await collection.findOne({ _id }, { maxTimeMS: 5000 })) throw Object.assign(Error('This quote marker is already recorded.'), { status: 409 })
      if (await collection.countDocuments({ project: projectId }, { maxTimeMS: 5000 }) >= ANCHOR_LIMIT) throw Object.assign(Error('Too many quotes in this paper.'), { status: 413 })
      await collection.insertOne({ _id, project: projectId, anchorId, paperId, annotationId, source, fingerprint, page, pageInDraft: pageInDraft === true, version, accountId, key, insertedBy: userId, insertedAt: now() }, options)
    },
    // One account's quotes of a library paper in any of these projects (the library's "Quoted in").
    // -> [{ projectId, annotationId }]
    async byPaper(projectIds, paperId, accountId) {
      const ids = (projectIds || []).filter(objectId).slice(0, 500)
      if (!ids.length || !uuid(paperId) || !account(accountId)) return []
      return (await collection.find({ project: { $in: ids }, paperId, accountId }, { projection: { project: 1, annotationId: 1 }, maxTimeMS: 5000 }).limit(2000).toArray()).map(row => ({ projectId: row.project, annotationId: row.annotationId }))
    },
    async remove(projectId, anchorId) {
      if (!objectId(projectId) || !ANCHOR.test(anchorId)) throw Error('Invalid quote anchor')
      return (await collection.deleteOne({ _id: projectId + ':' + anchorId }, options)).deletedCount === 1
    },
  }
}

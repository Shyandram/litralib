// SPDX-License-Identifier: AGPL-3.0-only
// Durable library reference links: one row per (project, citation key). Project metadata, not manuscript text.
// Collection litralibReferenceLinks joins project expiry; the cold runtime backup covers it with the rest of Mongo.
export const LINK_LIMIT = 2000
const project = value => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value)
const paper = value => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value)
export const citationKeyValid = value => typeof value === 'string' && /^[^\s,{}()=#%"'\\~]{1,256}$/.test(value)
const options = { writeConcern: { w: 'majority', j: true, wtimeoutMS: 5000 }, maxTimeMS: 5000 }

export function createReferenceStore({ collection, now = () => new Date() }) {
  if (!collection) throw Error('Native reference link collection is required.')
  const check = (projectId, key) => { if (!project(projectId) || !citationKeyValid(key)) throw Error('Invalid reference link') }
  const shape = row => ({ key: row.key, paperId: row.paperId, documentId: row.documentId, linkedBy: row.linkedBy, fingerprint: row.fingerprint, linkedAt: row.linkedAt, updatedAt: row.updatedAt })
  return {
    async list(projectId) {
      if (!project(projectId)) throw Error('Invalid project')
      const rows = await collection.find({ project: projectId }, { maxTimeMS: 5000 }).sort({ key: 1 }).limit(LINK_LIMIT).toArray()
      return rows.map(shape)
    },
    async link({ projectId, key, paperId, documentId, userId, fingerprint }) {
      check(projectId, key)
      if (!paper(paperId) || !project(documentId) || !project(userId) || typeof fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(fingerprint)) throw Error('Invalid reference link')
      if (await collection.countDocuments({ project: projectId }, { maxTimeMS: 5000 }) >= LINK_LIMIT && !await collection.findOne({ _id: projectId + ':' + key }, { maxTimeMS: 5000 })) throw Object.assign(Error('Too many reference links in this paper.'), { status: 413 })
      const at = now()
      await collection.updateOne({ _id: projectId + ':' + key }, { $set: { project: projectId, key, paperId, documentId, linkedBy: userId, fingerprint, updatedAt: at }, $setOnInsert: { linkedAt: at } }, { ...options, upsert: true })
    },
    async refresh({ projectId, key, paperId, fingerprint }) {
      check(projectId, key)
      const result = await collection.updateOne({ _id: projectId + ':' + key, paperId }, { $set: { fingerprint, updatedAt: now() } }, options)
      return result.matchedCount === 1
    },
    // Links to one library paper in any of these projects (the library's "Cited in"). -> [{ projectId, key }]
    async byPaper(projectIds, paperId) {
      const ids = (projectIds || []).filter(project).slice(0, 500)
      if (!ids.length || !paper(paperId)) return []
      return (await collection.find({ project: { $in: ids }, paperId }, { projection: { project: 1, key: 1 }, maxTimeMS: 5000 }).limit(1000).toArray()).map(row => ({ projectId: row.project, key: row.key }))
    },
    async unlink(projectId, key) {
      check(projectId, key)
      return (await collection.deleteOne({ _id: projectId + ':' + key }, options)).deletedCount === 1
    },
  }
}

// SPDX-License-Identifier: AGPL-3.0-only
// Saved Git access and project links (Mongo, or the in-memory collection in tests).
//   litralibGitCredentials { _id (uuid), userId, kind: 'ssh'|'overleaf', label, sealed, fingerprint, createdAt }
//     Every lookup is by owner: another person's credential id finds nothing.
//   litralibGitLinks { _id = projectId, projectId (unique), host, url, display, branch, createdBy, createdAt,
//     lastSync: null | { at, userId, name, action: 'clone'|'pull'|'push'|'replace-writer'|'replace-repository', commit } }
import { fail } from '../projects/private.mjs'

export const CREDENTIALS = 'litralibGitCredentials'
export const LINKS = 'litralibGitLinks'

export function createGitStore({ credentials, links }) {
  return {
    credentials: {
      list: userId => credentials.find({ userId }, { sort: { createdAt: 1 }, limit: 100 }).toArray(),
      count: userId => credentials.countDocuments({ userId }),
      get: (userId, id) => credentials.findOne({ _id: id, userId }),
      insert: row => credentials.insertOne(row),
      remove: async (userId, id) => (await credentials.deleteOne({ _id: id, userId }))?.deletedCount === 1,
    },
    links: {
      get: projectId => links.findOne({ projectId }),
      async insert(link) {
        try { await links.insertOne({ _id: link.projectId, ...link }) } catch (error) {
          if (error?.code === 11000 || /duplicate/i.test(String(error?.message))) throw fail(409, 'This paper is already linked to a repository. Disconnect it first.')
          throw error
        }
      },
      setLastSync: (projectId, lastSync) => links.updateOne({ projectId }, { $set: { lastSync } }),
      remove: async projectId => (await links.deleteOne({ projectId }))?.deletedCount === 1,
    },
  }
}

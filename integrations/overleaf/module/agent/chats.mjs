// SPDX-License-Identifier: AGPL-3.0-only
// Agent chats (docs/superpowers/specs/2026-11-11-agent-history-design.md, Addendum: chats), personal to one person in
// one project: litralibAgentChats holds one row per chat ({ _id, project, user, title, named, createdAt, lastAt }), and
// litralibAgentCurrent the chat each person is in ({ _id: project + ':' + user, chat }), so it follows them across
// reloads and devices. A chat row is written only together with its first turn (an empty chat is never stored); the
// title is that first request until the person renames it. Every query filters by project and user.
import { KEEP, beforeFilter, textPattern, searchText } from './store.mjs'

// The first request as a one-line title of at most 60 characters.
export function chatTitle(prompt) {
  const text = String(prompt ?? '').replace(/\s+/g, ' ').trim()
  return text.length <= KEEP.title ? text : text.slice(0, KEEP.title - 1).trimEnd() + '…'
}

export function createChatStore({ collection, current, clock = () => Date.now() }) {
  const value = result => (result?.value === undefined ? result : result.value)
  const key = (project, user) => project + ':' + user
  return {
    // A chat's first request creates its row; every request moves its last activity.
    upsert: (id, project, user, prompt, at) => collection.updateOne({ _id: id, project, user }, { $setOnInsert: { title: chatTitle(prompt), named: false, createdAt: at }, $max: { lastAt: at } }, { upsert: true }),
    get: (id, project, user) => collection.findOne({ _id: id, project, user }),
    async page(project, user, { before = null, limit = KEEP.page } = {}) {
      const after = beforeFilter(before, 'lastAt')
      const rows = await collection.find({ project, user, ...(after ? { $and: [after] } : {}) }, { sort: { lastAt: -1, _id: -1 }, limit: limit + 1 }).toArray()
      return { rows: rows.slice(0, limit), more: rows.length > limit }
    },
    // Chats whose title matches a search (at most 20).
    titled(project, user, q) {
      const text = searchText(q)
      return text ? collection.find({ project, user, title: textPattern(text) }, { sort: { lastAt: -1, _id: -1 }, limit: KEEP.page }).toArray() : Promise.resolve([])
    },
    byIds: (project, user, ids) => (ids.length ? collection.find({ project, user, _id: { $in: ids } }, { limit: ids.length }).toArray() : Promise.resolve([])),
    async rename(id, project, user, title) { return value(await collection.findOneAndUpdate({ _id: id, project, user }, { $set: { title, named: true } }, { returnDocument: 'after' })) ?? null },
    async remove(id, project, user) { return (await collection.deleteOne({ _id: id, project, user }))?.deletedCount === 1 },
    count: (project, user) => collection.countDocuments({ project, user }),
    // The chats with the oldest last activity first (the 200-chat cap removes from these).
    oldest: (project, user, limit) => collection.find({ project, user }, { sort: { lastAt: 1, _id: 1 }, limit }).toArray(),
    // Delete all: only the chats that still hold a turn stay.
    async keepOnly(project, user, ids) { return (await collection.deleteMany({ project, user, _id: { $nin: ids } }))?.deletedCount ?? 0 },
    async current(project, user) { return (await current.findOne({ _id: key(project, user), project, user }))?.chat ?? null },
    setCurrent: (project, user, chat) => current.updateOne({ _id: key(project, user) }, { $set: { project, user, chat: chat ?? null, updatedAt: new Date(clock()) } }, { upsert: true }),
  }
}

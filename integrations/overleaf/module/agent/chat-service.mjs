// SPDX-License-Identifier: AGPL-3.0-only
// Agent chats for the panel (docs/superpowers/specs/2026-11-11-agent-history-design.md, Addendum: chats): the current
// chat with what still asks for something elsewhere, a chat's turns, the chats list (with the "Earlier requests" and
// "From comments" pseudo-chats), search, open, rename and delete. Everything is the asking person's own: a chat id
// that is not theirs is unknown. Deleting removes records only; the project keeps its changes.
import { AgentError } from './client.mjs'
import { KEEP, PSEUDO_CHATS, searchText } from './store.mjs'
import { publicTurn, undecidedCount } from './turns.mjs'
import { chatTitle } from './chats.mjs'

const CHAT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const PSEUDO_TITLES = Object.freeze({ earlier: 'Earlier requests', comments: 'From comments' })
const iso = value => (value ? new Date(value).toISOString() : null)
const time = value => new Date(value).getTime()
// Newest activity first, then the larger id (the same order as the stores' pages).
const newestFirst = (a, b) => time(b.lastAt) - time(a.lastAt) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
const afterCursor = (item, before) => !before || time(item.lastAt) < before.at.getTime() || (time(item.lastAt) === before.at.getTime() && item.id < before.id)
const kindOf = row => (typeof row.chat === 'string' ? 'chat' : row.comment || row.batch ? 'comments' : 'earlier')
const undecided = row => row.inline && row.status === 'applied' && (row.files ?? []).some(file => undecidedCount(file) > 0)

// deps: { store (store.mjs), chats (chats.mjs), turns (turns.mjs: follow(rows) keeps watching turns under way) }
export function createAgentChats({ store, chats, turns }) {
  const follow = rows => { turns?.follow?.(rows) }
  const summary = async (projectId, userId, row) => ({ id: row._id, title: row.title, kind: 'chat', named: Boolean(row.named), lastAt: iso(row.lastAt), count: await store.countChat(projectId, userId, row._id) })
  async function pseudo(projectId, userId, kind) {
    const newest = await store.newest(projectId, userId, kind)
    return newest ? { id: kind, title: PSEUDO_TITLES[kind], kind, named: false, lastAt: iso(newest.createdAt), count: await store.countChat(projectId, userId, kind) } : null
  }
  // A chat whose turns are kept but whose row is not (its write failed, or Delete all raced a turn that finished): the
  // row is made again from its turns (the first request's title, the newest one's time).
  async function restore(projectId, userId, id) {
    const [first, last] = await Promise.all([store.oldestIn(projectId, userId, id), store.newest(projectId, userId, id)])
    if (!first || !last) return null
    await chats.upsert(id, projectId, userId, first.prompt, first.createdAt)
    await chats.upsert(id, projectId, userId, last.prompt, last.createdAt)
    return chats.get(id, projectId, userId)
  }
  async function restoreMissing(projectId, userId) {
    const ids = await store.chatIds(projectId, userId)
    const have = new Set((await chats.byIds(projectId, userId, ids)).map(row => row._id))
    for (const id of ids) if (!have.has(id)) await restore(projectId, userId, id)
  }
  async function find(projectId, userId, chat) {
    if (PSEUDO_CHATS.includes(chat)) return (await pseudo(projectId, userId, chat)) ?? { id: chat, title: PSEUDO_TITLES[chat], kind: chat, named: false, lastAt: null, count: 0 }
    const valid = typeof chat === 'string' && CHAT_ID.test(chat)
    const row = valid ? (await chats.get(chat, projectId, userId)) ?? await restore(projectId, userId, chat) : null
    if (!row) throw new AgentError(404, 'That chat is not available.')
    return summary(projectId, userId, row)
  }
  // Where a turn outside the shown chat is: another chat (with its title) or a pseudo-chat.
  async function places(projectId, userId, rows) {
    const ids = [...new Set(rows.filter(row => typeof row.chat === 'string').map(row => row.chat))]
    const titles = new Map((await chats.byIds(projectId, userId, ids)).map(row => [row._id, row.title]))
    return rows.map(row => ({ ...publicTurn(row), where: kindOf(row) === 'chat' ? { kind: 'chat', id: row.chat, title: titles.get(row.chat) ?? '' } : { kind: kindOf(row) } }))
  }

  // The panel's main view: a chat's newest turns, and the person's turns elsewhere that still ask for something
  // (waiting, under way, a suggestion, undecided marks) or came from a comment lately (R3 listed those). chat: the
  // chat a tab shows (null: a new chat); none named, the person's current chat (where a tab starts). Reading never
  // changes the current chat; a chat that is gone, or not theirs, shows as a new chat.
  async function current({ projectId, userId, chat }) {
    const id = chat === undefined ? await chats.current(projectId, userId) : chat
    const row = typeof id === 'string' && CHAT_ID.test(id) ? (await chats.get(id, projectId, userId)) ?? await restore(projectId, userId, id) : null
    const page = row ? await store.page(projectId, userId, { chat: row._id }) : { rows: [], more: false }
    const [open, marked, recent] = await Promise.all([store.openTurns(projectId, userId), store.marked(projectId, userId), store.list(projectId, userId, KEEP.page)])
    const shown = new Set(page.rows.map(turn => turn._id)), others = new Map()
    for (const turn of [...open, ...marked.filter(undecided), ...recent.filter(turn => turn.comment || turn.batch)]) if (!shown.has(turn._id)) others.set(turn._id, turn)
    const elsewhere = [...others.values()].sort((a, b) => time(b.createdAt) - time(a.createdAt))
    follow([...page.rows, ...elsewhere])
    return { chat: row ? { id: row._id, title: row.title, kind: 'chat', named: Boolean(row.named) } : null, turns: page.rows.map(publicTurn), more: page.more, elsewhere: await places(projectId, userId, elsewhere) }
  }

  // One chat (or pseudo-chat), newest first, 20 at a time.
  async function chat({ projectId, userId, chat, before = null }) {
    const info = await find(projectId, userId, chat)
    const page = await store.page(projectId, userId, { chat: info.id, before })
    follow(page.rows)
    return { chat: info, turns: page.rows.map(publicTurn), more: page.more }
  }

  // The chats list: real chats and the pseudo-chats that have turns, by last activity, 20 at a time. A pseudo-chat
  // older than the page's last real chat waits for a later page, so the order holds across pages.
  async function list({ projectId, userId, before = null }) {
    if (!before) await restoreMissing(projectId, userId)
    const page = await chats.page(projectId, userId, { before, limit: KEEP.page })
    const rows = await Promise.all(page.rows.map(row => summary(projectId, userId, row)))
    const floor = page.more && rows.length ? rows.at(-1) : null
    const extra = (await Promise.all(PSEUDO_CHATS.map(kind => pseudo(projectId, userId, kind)))).filter(item => item && afterCursor(item, before) && (!floor || newestFirst(item, floor) < 0))
    const merged = [...rows, ...extra].sort(newestFirst)
    return { chats: merged.slice(0, KEEP.page), more: page.more || merged.length > KEEP.page }
  }

  // Requests and answers that match, grouped under their chat (in order of their newest match), 20 requests a page;
  // the first page also has the chats whose title matches.
  async function search({ projectId, userId, q, before = null }) {
    const text = searchText(q)
    if (!text) return { groups: [], more: false }
    const page = await store.page(projectId, userId, { q: text, before })
    const groups = new Map()
    for (const row of page.rows) {
      const id = kindOf(row) === 'chat' ? row.chat : kindOf(row)
      if (!groups.has(id)) groups.set(id, { first: row, turns: [] })
      groups.get(id).turns.push({ id: row._id, prompt: row.prompt, createdAt: iso(row.createdAt), status: row.status })
    }
    const named = new Map((await chats.byIds(projectId, userId, [...groups.keys()].filter(id => CHAT_ID.test(id)))).map(row => [row._id, row]))
    const result = [...groups].map(([id, group]) => {
      if (PSEUDO_CHATS.includes(id)) return { chat: { id, title: PSEUDO_TITLES[id], kind: id }, turns: group.turns }
      const row = named.get(id)
      return { chat: { id, title: row?.title ?? chatTitle(group.first.prompt), kind: 'chat' }, turns: group.turns }
    })
    if (!before) for (const row of await chats.titled(projectId, userId, text)) if (!groups.has(row._id)) result.push({ chat: { id: row._id, title: row.title, kind: 'chat' }, turns: [] })
    return { groups: result, more: page.more }
  }

  // A chat becomes the current one (null: a new chat). The pseudo-chats are read only.
  async function open({ projectId, userId, chat }) {
    if (chat === null) { await chats.setCurrent(projectId, userId, null); return { chat: null } }
    if (PSEUDO_CHATS.includes(chat)) throw new AgentError(409, 'Requests from comments and earlier requests cannot be continued.')
    const info = await find(projectId, userId, chat)
    await chats.setCurrent(projectId, userId, info.id)
    return { chat: info }
  }

  async function rename({ projectId, userId, chat, title }) {
    const name = typeof title === 'string' ? title.replace(/\s+/g, ' ').trim() : ''
    if (!name || name.length > KEEP.title) throw new AgentError(400, `Name the chat (up to ${KEEP.title} characters).`)
    if (typeof chat !== 'string' || !CHAT_ID.test(chat)) throw new AgentError(404, 'That chat is not available.')
    const row = await chats.rename(chat, projectId, userId, name)
    if (!row) throw new AgentError(404, 'That chat is not available.')
    return summary(projectId, userId, row)
  }

  // A chat's records go (waiting requests leave the queue), never while one of its turns is under way.
  async function remove({ projectId, userId, chat }) {
    if (!PSEUDO_CHATS.includes(chat)) await find(projectId, userId, chat)
    const result = await store.removeChat(projectId, userId, chat)
    if (result.active) throw new AgentError(409, 'Stop this request first.')
    if (!PSEUDO_CHATS.includes(chat) && !(await store.countChat(projectId, userId, chat))) await chats.remove(chat, projectId, userId)
    if ((await chats.current(projectId, userId)) === chat) await chats.setCurrent(projectId, userId, null)
    return { removed: result.removed }
  }

  // Delete all: every finished record here (applied ones with their Undo); waiting and running requests, suggestions
  // not yet applied and their chats stay.
  async function forget({ projectId, userId }) {
    const removed = await store.forget(projectId, userId)
    // The chats of every turn left after the delete (one that finished meanwhile included).
    const keep = await store.chatIds(projectId, userId)
    await chats.keepOnly(projectId, userId, keep)
    const id = await chats.current(projectId, userId)
    if (id && !keep.includes(id)) await chats.setCurrent(projectId, userId, null)
    return { removed }
  }

  return { current, chat, list, search, open, rename, remove, forget }
}

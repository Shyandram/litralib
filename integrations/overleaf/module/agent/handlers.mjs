// SPDX-License-Identifier: AGPL-3.0-only
// The Agent panel's routes (the router requires project write access for all of them). The library account comes
// from the native user's litralib binding; the library decides whether that account may run agent turns.
import { AgentError } from './client.mjs'
import { parseAgentMention } from '../frontend/comment-agent-text.mjs'
import { MAX_COMMENT } from '../comments/handlers.mjs'

const TURN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const DOC = /^[a-f0-9]{24}$/
const CHAT = TURN, PSEUDO = ['earlier', 'comments']
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/

// deps: { turns, library, userId(req), accountFor(req), projectName(projectId),
//   postComment(projectId, threadId, userId, content) and commentsReady() -> boolean (optional: comments are on here and
//   the Agent user exists, so "@Agent" in a comment thread can be answered),
//   settings: { edits(userId), setEdits(userId, edits) } (settings.mjs: the person's "When the Agent edits"),
//   chats (chat-service.mjs: Agent history's chats; without it the panel lists the newest turns as R3 did) }
export function createAgentHandlers({ turns, library, userId, accountFor, projectName, postComment, commentsReady, settings, chats }) {
  const refusal = error => {
    const status = Number.isSafeInteger(error?.status) && error.status >= 400 && error.status < 600 ? error.status : 502
    return { status, message: status === 502 ? 'The agent is unavailable. Retry.' : error.message }
  }
  const send = fn => async (req, res) => {
    res.set('Cache-Control', 'private, no-store')
    try { res.json(await fn(req)) }
    catch (error) { const { status, message } = refusal(error); res.status(status).json({ error: message }) }
  }
  const canComment = async () => Boolean(postComment && commentsReady && await commentsReady().catch(() => false))
  const scope = async req => {
    const accountId = await accountFor(req)
    if (!accountId) throw new AgentError(403, 'Sign in to Writer with your LitraLib account to use the agent.')
    return { projectId: req.params.Project_id, userId: String(userId(req)), accountId }
  }
  const turnId = req => {
    const value = req.body && typeof req.body === 'object' ? req.body.turnId : undefined
    if (typeof value !== 'string' || !TURN.test(value)) throw new AgentError(400, 'Choose an agent turn.')
    return value
  }
  // A page cursor: ?before= (ISO time) and ?beforeId= (a turn or chat id, or a pseudo-chat), both or neither.
  const cursor = req => {
    const at = req.query?.before, id = req.query?.beforeId
    if (at === undefined && id === undefined) return null
    if (typeof at !== 'string' || !ISO.test(at) || Number.isNaN(Date.parse(at)) || typeof id !== 'string' || !(TURN.test(id) || PSEUDO.includes(id))) throw new AgentError(400, 'Choose an earlier page.')
    return { at: new Date(at), id }
  }
  const chatId = (value, { pseudo = false, empty = false } = {}) => {
    if (empty && value === null) return null
    if (typeof value === 'string' && (CHAT.test(value) || (pseudo && PSEUDO.includes(value)))) return value
    throw new AgentError(400, 'Choose a chat.')
  }
  const body = req => (req.body && typeof req.body === 'object' ? req.body : {})
  const newestFirst = (a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0)
  return {
    read: send(async req => {
      const { projectId, userId, accountId } = await scope(req)
      // A chat and what still asks for something elsewhere (chats), or the newest turns (no chats). ?chat= is the chat
      // the tab shows (an id, or new); without it, the person's current chat (a tab's starting point).
      const shownChat = req.query?.chat === undefined ? {} : { chat: req.query.chat === 'new' ? null : chatId(req.query.chat) }
      const view = chats ? chats.current({ projectId, userId, ...shownChat }) : turns.list({ projectId, userId }).then(list => ({ chat: null, turns: list, more: false, elsewhere: [] }))
      // The person's "When the Agent edits" (null: it could not be read; the turns are listed anyway).
      const [shown, access, edits] = await Promise.all([view, library.usage(accountId).catch(() => null), settings ? settings.edits(userId).catch(() => null) : null])
      const seen = new Set(), list = [...shown.turns, ...shown.elsewhere].filter(turn => !seen.has(turn.id) && seen.add(turn.id)).sort(newestFirst)
      const queued = turns.queued ? await turns.queued({ projectId, userId }) : list.filter(turn => turn.status === 'queued').length
      const usage = access?.usage
      // "@Agent" in comments: this account may ask, the library knows Ask and Suggest a fix, and Writer can reply.
      const comments = Boolean(access?.allowed && Array.isArray(access.features) && access.features.includes('comment-modes') && await canComment())
      // Handing several tagged comments over at once needs a library that takes a batch.
      const batch = Boolean(comments && access.features.includes('comment-batch'))
      return {
        turns: list, chat: shown.chat ?? null, more: Boolean(shown.more),
        settings: edits ? { edits } : null,
        access: access ? { allowed: Boolean(access.allowed), remaining: usage?.remaining ?? 0, limit: usage?.limit ?? 0, resetsAt: usage?.resetsAt ?? null, queued, writer: access.writer && typeof access.writer === 'object' ? access.writer : null, comments, batch, memory: Boolean(chats && Array.isArray(access.features) && access.features.includes('conversation')) } : { allowed: false, unavailable: true, comments: false, batch: false, memory: false },
      }
    }),
    start: send(async req => {
      const { projectId, userId, accountId } = await scope(req)
      const body = req.body && typeof req.body === 'object' ? req.body : {}
      // chat: the chat the panel shows (null: a new chat; none: the person's current chat, as an R3 tab sends).
      const chat = body.chat === undefined ? {} : { chat: chatId(body.chat, { empty: true }) }
      // review: true (phones) brings the change back as a suggestion to apply; any other value means no review.
      return { turn: await turns.enqueue({ projectId, userId, accountId, prompt: body.prompt, focus: body.focus, modelChoice: body.modelChoice, effort: body.effort, compile: body.compile, projectName: await projectName(projectId), ...(body.review === true ? { review: true } : {}), ...chat }) }
    }),
    // The request is queued and started in the background: the reply box gets its answer before the library takes
    // the request, so a slow library cannot make the browser give up on a message that was already posted.
    // A reply that starts with "@Agent". Everything that can refuse is checked before the person's message is posted;
    // once it is posted, a late refusal is reported with the message kept (the reply box must not offer to post again).
    comment: send(async req => {
      const { projectId, userId, accountId } = await scope(req)
      const body = req.body && typeof req.body === 'object' ? req.body : {}
      const mention = parseAgentMention(body.content)
      if (!mention) throw new AgentError(400, 'Start the reply with @Agent.')
      if (!mention.request) throw new AgentError(400, 'Write a question or request after @Agent.')
      if (mention.request.length > 6000 || body.content.length > MAX_COMMENT) throw new AgentError(400, 'Keep the request after @Agent under 6000 characters.')
      if (!(await canComment())) throw new AgentError(409, 'The Agent cannot answer in comments here.')
      await turns.checkComment({ projectId, userId, accountId, threadId: body.threadId, mode: body.mode })
      await postComment(projectId, body.threadId, userId, body.content)
      try { return { turn: await turns.enqueue({ projectId, userId, accountId, prompt: mention.request, comment: { threadId: body.threadId, mode: body.mode }, compile: body.compile, projectName: await projectName(projectId), wait: false }) } }
      catch (error) { return { posted: true, error: refusal(error).message } }
    }),
    // Hand tagged comments to the Agent: Fix directly (batch) or Ask first (questions), one turn for all of them.
    // The Agent's replies are posted in each thread when it finishes.
    batch: send(async req => {
      const { projectId, userId, accountId } = await scope(req)
      const body = req.body && typeof req.body === 'object' ? req.body : {}
      if (!(await canComment())) throw new AgentError(409, 'The Agent cannot answer in comments here.')
      const input = { projectId, userId, accountId, threadIds: body.threadIds, mode: body.mode, after: body.after }
      await turns.checkBatch(input)
      const prompt = body.mode === 'questions'
        ? 'Read each comment thread and ask what you need to know before changing anything.'
        : 'Do what each comment thread asks, using any answers given in the thread.'
      return { turn: await turns.enqueue({ projectId, userId, accountId, prompt, batch: { mode: body.mode, threadIds: body.threadIds, ...(body.after ? { after: body.after } : {}) }, compile: body.compile, projectName: await projectName(projectId), wait: false }) }
    }),
    // "When the Agent edits", for all of this person's projects (the route is under a project they can edit).
    settings: send(async req => {
      const { userId } = await scope(req)
      if (!settings) throw new AgentError(409, 'Agent settings are not available here.')
      const body = req.body && typeof req.body === 'object' ? req.body : {}
      return { settings: { edits: await settings.setEdits(userId, body.edits) } }
    }),
    apply: send(async req => { const { projectId, userId } = await scope(req); return { turn: await turns.apply({ projectId, userId, turnId: turnId(req) }) } }),
    discard: send(async req => { const { projectId, userId } = await scope(req); return { turn: await turns.discard({ projectId, userId, turnId: turnId(req) }) } }),
    dequeue: send(async req => { const { projectId, userId } = await scope(req); return await turns.dequeue({ projectId, userId, turnId: turnId(req) }) }),
    clear: send(async req => { const { projectId, userId } = await scope(req); return await turns.clear({ projectId, userId }) }),
    undo: send(async req => { const { projectId, userId } = await scope(req); return { turn: await turns.undo({ projectId, userId, turnId: turnId(req) }) } }),
    cancel: send(async req => { const { projectId, userId } = await scope(req); return { turn: await turns.cancel({ projectId, userId, turnId: turnId(req) }) } }),
    // Inline review (agent-review-extension.ts): the undecided places of one document (?doc=), Keep / Revert recorded
    // per place or Keep all (a Revert itself is the editor's own edit), and one file reverted on the server.
    review: send(async req => {
      const { projectId, userId } = await scope(req)
      const docId = req.query?.doc
      if (typeof docId !== 'string' || !DOC.test(docId)) throw new AgentError(400, 'Choose a document.')
      return await turns.review({ projectId, userId, docId })
    }),
    decide: send(async req => {
      const { projectId, userId } = await scope(req)
      const body = req.body && typeof req.body === 'object' ? req.body : {}
      return { turn: await turns.decide({ projectId, userId, turnId: turnId(req), file: body.file, decisions: body.decisions, ...(body.all !== undefined ? { all: body.all } : {}) }) }
    }),
    revertFile: send(async req => { const { projectId, userId } = await scope(req); return { turn: await turns.revertFile({ projectId, userId, turnId: turnId(req), file: req.body.file }) } }),
    // Agent history: the person's chats here (?q= searches them), one chat's turns, and what can be done to a chat.
    chats: send(async req => {
      const { projectId, userId } = await scope(req)
      if (!chats) throw new AgentError(409, 'Agent history is not available here.')
      const before = cursor(req), q = typeof req.query?.q === 'string' ? req.query.q : ''
      return q.trim() ? await chats.search({ projectId, userId, q, before }) : await chats.list({ projectId, userId, before })
    }),
    chat: send(async req => {
      const { projectId, userId } = await scope(req)
      if (!chats) throw new AgentError(409, 'Agent history is not available here.')
      return await chats.chat({ projectId, userId, chat: chatId(req.query?.chat, { pseudo: true }), before: cursor(req) })
    }),
    openChat: send(async req => { const { projectId, userId } = await scope(req); return await chats.open({ projectId, userId, chat: chatId(body(req).chat, { empty: true }) }) }),
    renameChat: send(async req => { const { projectId, userId } = await scope(req); return { chat: await chats.rename({ projectId, userId, chat: chatId(body(req).chat), title: body(req).title }) } }),
    deleteChat: send(async req => {
      const { projectId, userId } = await scope(req)
      const chat = chatId(body(req).chat, { pseudo: true })
      if (body(req).confirm !== true) throw new AgentError(400, 'Confirm deleting this chat.')
      return await chats.remove({ projectId, userId, chat })
    }),
    forget: send(async req => {
      const { projectId, userId } = await scope(req)
      if (body(req).confirm !== true) throw new AgentError(400, 'Confirm deleting your Agent history.')
      return await chats.forget({ projectId, userId })
    }),
  }
}

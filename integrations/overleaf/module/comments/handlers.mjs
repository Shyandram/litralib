// SPDX-License-Identifier: AGPL-3.0-only
// Comments for Writer on Overleaf Community Edition. CE ships the review panel (AGPL), the chat service's comment
// threads, document-updater's comment ranges and realtime's comment ops, but not the web routes that join them
// (Server Pro's module provides those). These are Writer's own routes with the URLs and live events the CE review
// panel expects (frontend/js/features/review-panel/context/threads-context.tsx). Tracked changes stay off.
// Every dependency is passed in so the rules can be tested without Overleaf.
const OBJECT_ID = /^[0-9a-f]{24}$/
export const MAX_COMMENT = 10_000

export class CommentError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

const id = (value, name) => {
  if (typeof value !== 'string' || !OBJECT_ID.test(value)) throw new CommentError(400, `Invalid ${name}.`)
  return value
}
export function commentContent(body) {
  const content = body?.content
  if (typeof content !== 'string' || !content.trim()) throw new CommentError(400, 'Write a comment first.')
  if (content.length > MAX_COMMENT) throw new CommentError(413, `Comments are limited to ${MAX_COMMENT} characters.`)
  return content
}

// Docstore covers every document (open or not); document-updater's copy is newer for the documents loaded now.
export function mergeRanges(stored = [], live = []) {
  const byId = new Map()
  for (const doc of stored) if (doc && (doc._id || doc.id)) byId.set(String(doc._id || doc.id), doc.ranges || {})
  for (const doc of live) if (doc && (doc.id || doc._id)) byId.set(String(doc.id || doc._id), doc.ranges || {})
  return [...byId].map(([docId, ranges]) => ({ id: docId, ranges }))
}

// Posting one message into a thread and telling everyone in the project, for the comment route and for the Agent.
// threadOpen(projectId, threadId) -> boolean: the thread still has its range in this paper and is not resolved.
export function createCommentPoster({ chat, users, emit, threadOpen }) {
  async function postComment(projectId, threadId, userId, content) {
    const sent = await chat.sendComment(projectId, threadId, userId, content)
    emit(projectId, 'new-comment', threadId, { ...sent, user: await users.personalInfo(userId) })
  }
  return {
    postComment,
    // The chat service creates a thread that does not exist, so a deleted thread would come back without a range:
    // the Agent only answers a thread that is open now.
    async postAgentComment(projectId, threadId, agentId, content) {
      if (!(await threadOpen(projectId, threadId))) return 'gone'
      await postComment(projectId, threadId, agentId, content)
      return 'posted'
    },
  }
}

export function createCommentHandlers(deps) {
  const { userId, isRestricted, chat, updater, docstore, users, emit, log = () => {} } = deps
  const { postComment } = createCommentPoster({ chat, users, emit })
  const project = req => id(req.params.Project_id, 'project')
  const thread = req => id(req.params.thread_id, 'thread')
  const message = req => id(req.params.message_id, 'message')
  const doc = req => id(req.params.doc_id, 'document')
  const me = req => { const value = userId(req); if (!value) throw new CommentError(401, 'Sign in again.'); return String(value) }

  const handle = action => async (req, res) => {
    try { await action(req, res) } catch (error) {
      if (error instanceof CommentError) return res.status(error.status).json({ error: error.message })
      const status = error?.info?.status ?? error?.response?.status
      if (status === 404) return res.status(404).json({ error: 'That comment no longer exists.' })
      log(error)
      res.status(500).json({ error: 'Comments are unavailable. Retry.' })
    }
  }

  return {
    // Token-link (restricted) users never see comments, as realtime strips their comment ranges.
    threads: handle(async (req, res) => {
      const projectId = project(req)
      if (await isRestricted(req, projectId)) return res.json({})
      res.json(await users.injectUserInfoIntoThreads(await chat.getThreads(projectId)))
    }),
    ranges: handle(async (req, res) => {
      const projectId = project(req)
      if (await isRestricted(req, projectId)) return res.json([])
      const [stored, live] = await Promise.all([docstore.getAllRanges(projectId), updater.getProjectRanges(projectId)])
      res.json(mergeRanges(stored, live))
    }),
    // Tracked changes are off in Writer, so no change has an author to describe.
    changeUsers: handle(async (req, res) => { project(req); res.json([]) }),

    // The first message creates the thread (the client mints its id when it adds the comment range).
    addMessage: handle(async (req, res) => {
      const projectId = project(req), threadId = thread(req), content = commentContent(req.body), author = me(req)
      await postComment(projectId, threadId, author, content)
      res.sendStatus(204)
    }),
    // Only the author edits a message (CE's ensureUserIsMessageAuthor checks project chat, not threads).
    editMessage: handle(async (req, res) => {
      const projectId = project(req), threadId = thread(req), messageId = message(req), content = commentContent(req.body), author = me(req)
      const existing = await chat.getThreadMessage(projectId, threadId, messageId)
      if (!existing || String(existing.user_id) !== author) throw new CommentError(403, 'Only the author can edit this comment.')
      await chat.editMessage(projectId, threadId, messageId, author, content)
      emit(projectId, 'edit-message', threadId, messageId, content)
      res.sendStatus(204)
    }),
    // Editors may delete any message (the route requires write access).
    deleteMessage: handle(async (req, res) => {
      const projectId = project(req), threadId = thread(req), messageId = message(req)
      await chat.deleteMessage(projectId, threadId, messageId)
      emit(projectId, 'delete-message', threadId, messageId)
      res.sendStatus(204)
    }),
    // Anyone may delete their own message; the chat service scopes the delete to that user.
    deleteOwnMessage: handle(async (req, res) => {
      const projectId = project(req), threadId = thread(req), messageId = message(req), author = me(req)
      await chat.deleteUserMessage(projectId, threadId, author, messageId)
      emit(projectId, 'delete-message', threadId, messageId)
      res.sendStatus(204)
    }),

    // The document's comment range first (it 404s for a document outside the project), then the thread.
    resolve: handle(async (req, res) => {
      const projectId = project(req), docId = doc(req), threadId = thread(req), author = me(req)
      await updater.resolveThread(projectId, docId, threadId, author)
      await chat.resolveThread(projectId, threadId, author)
      emit(projectId, 'resolve-thread', threadId, await users.personalInfo(author))
      res.sendStatus(204)
    }),
    reopen: handle(async (req, res) => {
      const projectId = project(req), docId = doc(req), threadId = thread(req), author = me(req)
      await updater.reopenThread(projectId, docId, threadId, author)
      await chat.reopenThread(projectId, threadId)
      emit(projectId, 'reopen-thread', threadId)
      res.sendStatus(204)
    }),
    deleteThread: handle(async (req, res) => {
      const projectId = project(req), docId = doc(req), threadId = thread(req), author = me(req)
      await updater.deleteThread(projectId, docId, threadId, author)
      await chat.deleteThread(projectId, threadId)
      emit(projectId, 'delete-thread', threadId)
      res.sendStatus(204)
    }),
  }
}

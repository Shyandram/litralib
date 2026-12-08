// SPDX-License-Identifier: AGPL-3.0-only
// Agent turns: Writer sends the paper's text to the library's agent, then applies what comes back itself.
// - Applying runs in Writer's server (not the browser tab), exactly once per turn (store.claim), and rechecks that
//   the asking user can still edit the project.
// - Each changed file is merged with what the author typed meanwhile (merge.mjs) and written with the native
//   compare-and-set (document version must match; re-read and retry on a race). History credits the user.
// - A file both changed differently is left as it is and reported; nothing is ever overwritten blindly.
// - Undo is the reverse merge per file; a file the agent created is removed only if nobody edited it since.
// - A review turn (asked from a phone) writes nothing when it finishes: its changes wait as a suggestion that the
//   asker applies (merged with typing done since, edit access rechecked) or discards; the queue moves on meanwhile.
// - Inline review (docs/superpowers/specs/2026-11-11-agent-inline-review-design.md): a turn applied by this release is
//   `inline` and counts its places (runs of changed lines between the text before and after its write, kept for Undo).
//   The asker's editor gets the undecided places of a document (review) and records Keep or Revert per place (decide;
//   a Revert itself is the editor's own edit). Undo then puts back only the undecided places; a file where the author's
//   edits meet one of them stays applied with its places (the turn stays applied for it); a new file is reverted on
//   its own (revertFile). Turns from before this release have no places and keep the full Undo.
// - "When the Agent edits" (the asker's setting for all projects, editsFor; same spec, Addendum): Ask before changing
//   makes a request from the desktop a review turn, read when it starts (so a switch reaches requests still waiting);
//   Change without marks applies a turn without `inline` (no places, the full Undo), read when the change is applied. A phone and a comment's Fix suggest first
//   whatever the setting.
// - Agent history (docs/superpowers/specs/2026-11-11-agent-history-design.md, with its chats addendum): turns are kept
//   and capped (store.prune after a request is queued and after a change is applied). A panel request belongs to a
//   chat (chats.mjs): the one the panel shows, a new one (null), or the person's current chat (none named, as an R3 tab
//   sends). Its chat row is written after the turn, so an empty chat is never stored; a person keeps 200 chats.
import { randomUUID } from 'node:crypto'
import { mergeText, lineDelta, lineDiff, changedLines } from './merge.mjs'
import { conversationTranscript, MEMORY_LIMITS } from './memory.mjs'
import { historyNote, HISTORY_LIMITS } from './history.mjs'
import { agentPayload, buildStart, hashText, isVirtualPath, AGENT_LIMITS } from './payload.mjs'
import { buildOutline, renderOutline } from './outline.mjs'
import { compileFile } from './compile.mjs'
import { pickReferences } from './references.mjs'
import { checkBib, scanBib } from './bib-rules.mjs'
import { AgentError } from './client.mjs'
import { parseFocus, resolveFocus, focusComments, focusPrompt, focusSummary } from './focus.mjs'
import { parseCompile } from './compile.mjs'
import { reviewPlaces, revertTarget, undecidedPlaces, REVIEW_LIMITS } from '../frontend/agent-review.mjs'
import { threadFocus, threadPrompt, agentReplyText } from './comment.mjs'
import { taggedThreads, batchPrompt, splitReplies, BATCH_LIMIT } from './comment-batch.mjs'
import { parseAgentMention } from '../frontend/comment-agent-text.mjs'
import { normalizeEdits } from '../frontend/agent-edits.mjs'
import { KEEP, OPEN } from './store.mjs'

const WRITE_TRIES = 4
// The library's Agent still says "project" in what it reports; Writer's screens say "paper".
export const paperWords = text => String(text ?? '')
  .replace(/\bThe project files\b/g, 'The paper’s files').replace(/\b([Tt]his|[Yy]our|[Tt]he) project\b/g, '$1 paper')

export const QUEUE_LIMIT = 5
const RETRY_MS = 5000
const MODEL_CHOICES = ['default', 'luna', 'terra', 'haiku', 'sonnet'], EFFORTS = ['low', 'medium', 'high']
// The library forgets finished jobs after about an hour, so an older "unknown request id" proves nothing.
const ADOPT_WINDOW_MS = 45 * 60_000
const INTERRUPTED = 'The agent was interrupted (LitraLib restarted). Nothing in your paper changed.'
const UNANSWERED = 'The agent did not answer in time. Nothing in your paper changed.'
const NO_ANSWER = 'LitraLib did not answer this request, so it was not sent again. Nothing in your paper changed.'
// A start whose answer was lost and that the library does not know is sent again, at most this many times in all.
const START_TRIES = 3
const THREAD = /^[a-f0-9]{24}$/, COMMENT_MODES = ['ask', 'fix'], BATCH_MODES = ['batch', 'questions']
const TURN_ID = /^[0-9a-f-]{36}$/
const UPDATE_LIBRARY_BATCH = 'Update LitraLib to hand comments to the Agent. Nothing in your paper changed.'
const NO_SEPARATE = 'The Agent gave no separate answer for this comment; see the Agent panel.'
const COMMENTS_OFF = 'Comments are off in this Writer.'
const SETTINGS_UNREAD = 'Writer could not read your "When the Agent edits" setting, so the request was not sent. Nothing in your paper changed.'
const UPDATE_LIBRARY = 'Update LitraLib to use @Agent in comments. Nothing in your paper changed.'
const MISSING = {
  deleted: 'The comment was deleted, so the Agent did not run.',
  resolved: 'The comment was resolved, so the Agent did not run.',
  file: 'The commented file is not available to the Agent, so it did not run.',
  off: COMMENTS_OFF,
}
const CHAT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const SAFE_PATH = /^(?!.*(?:^|\/)\.\.?(?:\/|$))[^\0\\]{1,500}$/
export const reasonText = {
  conflict: 'You changed the same lines while the agent worked, so this file was left as you wrote it.',
  deleted: 'This file was deleted while the agent worked.',
  unverified: 'This file changed in an unexpected way, so it was left alone.',
  exists: 'A file with this name was created meanwhile, so the agent\'s version was not added.',
  busy: 'The file kept changing while the agent tried to save, so it was left as it is.',
  failed: 'This file could not be saved.',
  edited: 'You edited this file after the agent, so Undo kept it.',
  unknown: 'Writer stopped while saving this file; check it.',
  same: 'This file already had the agent\'s change.',
  'bib-added': 'The Agent may not add references; add the paper from Sources.',
  'bib-linked': 'A library-linked entry changed; update it from Sources.',
  'bib-unchecked': 'Writer could not check this file\'s library links, so it was left as it is.',
  unreadable: 'The Agent\'s version of this bibliography could not be read, so it was left as it is.',
  reviewed: 'You kept or reverted each change in this file yourself.',
  old: 'Too old to undo here; restore an earlier version in History.',
}
const DECISIONS = ['kept', 'reverted']
// How many of a marked file's places are still undecided (null: the file has no places, e.g. a turn from before this
// release).
export function undecidedCount(file) {
  if (file.state !== 'applied' || typeof file.places !== 'number') return null
  if (file.kept) return 0
  return Math.max(0, file.places - Object.keys(file.decisions ?? {}).length)
}

// deps: { store, library, readSources(projectId), readDocument(projectId, docId) -> {text, version} | null,
//   writeDocument(projectId, docId, text, expectedVersion, userId, kind) -> 'ok' | 'conflict' (kind: 'apply' or 'undo',
//   History's "via Agent" and "Agent change undone"), createDocument(projectId, path, text, userId) -> docId | null
//   (exists), deleteDocument(projectId, docId, userId, kind),
//   canWrite(userId, projectId), schedule(fn, ms), readComments(projectId) -> { ranges, threads } (optional),
//   readLinks(projectId) -> [{ key, paperId }] (optional: the paper's library reference links),
//   readPoints(projectId, accountId, snapshot) -> string | null (optional: the asking person's points per section),
//   postAgentReply(projectId, threadId, content) -> 'posted' | 'gone' and personName(userId) -> string (comment turns:
//   the Agent user's one reply in the thread, and the asker's name for it),
//   editsFor(userId) -> 'mark' | 'ask' | 'plain' (optional: the person's "When the Agent edits"; without it, 'mark'),
//   chats (optional: the chat store, chats.mjs; without it panel turns carry no chat) }
export function createAgentTurns(deps) {
  const { store, library, readSources, readDocument, writeDocument, createDocument, deleteDocument, canWrite, readComments, readLinks, postAgentReply, personName, chats, readHistory, readPoints } = deps
  const schedule = deps.schedule ?? ((fn, ms) => { const timer = setTimeout(fn, ms); timer.unref?.() })
  const onError = deps.onError ?? (() => {})
  const clock = deps.clock ?? (() => Date.now())
  const editsFor = async user => normalizeEdits(deps.editsFor ? await deps.editsFor(user) : undefined)
  const watching = new Set()
  // What the library accepts (its usage answer lists features) and what its Admin allows the Agent (fixing .bib
  // entries, reading the cited papers); remembered for a minute. An older library or a failed lookup means the legacy
  // pre-framed prompt and nothing more.
  let known = null
  async function libraryInfo(accountId) {
    if (known && clock() - known.at < 60_000) return known.info
    let data = null
    try { data = await library.usage?.(accountId) } catch {}
    if (!data) return { features: [], editBib: false, readPapers: false }
    const permissions = data.writer?.permissions ?? {}
    known = { at: clock(), info: { features: Array.isArray(data.features) ? data.features.filter(item => typeof item === 'string') : [], editBib: permissions.editBib === true, readPapers: permissions.readPapers === true } }
    return known.info
  }
  // Room kept for the notes (outline 40,000 + compile 20,000 + papers 60,000 characters; 2 + 6 files) when they go.
  const NOTE_LIMITS = { ...AGENT_LIMITS, files: AGENT_LIMITS.files - 10, totalChars: AGENT_LIMITS.totalChars - 120_000 }
  // And for .litralib/history.md (40,000 characters, 1 file), only when it goes, so other turns send what R3 sent.
  const HISTORY_NOTE_LIMITS = { ...AGENT_LIMITS, files: NOTE_LIMITS.files - 1, totalChars: NOTE_LIMITS.totalChars - HISTORY_LIMITS.total }

  // A request joins the person's queue for this paper; the oldest waiting one starts as soon as none of theirs is
  // under way, so each request sees the project as the previous one left it. Problems with the request itself are
  // refused here; the library's refusals arrive as a failed turn with its message.
  let lastQueued = 0
  // A comment turn's own checks: a thread id, Ask or Suggest a fix, and comments on in this Writer.
  function parseComment(comment) {
    if (comment == null) return null
    if (typeof comment !== 'object' || typeof comment.threadId !== 'string' || !THREAD.test(comment.threadId)) throw new AgentError(400, 'Choose a comment thread.')
    if (!COMMENT_MODES.includes(comment.mode)) throw new AgentError(400, 'Choose Ask or Suggest a fix.')
    if (!readComments) throw new AgentError(409, COMMENTS_OFF)
    return { threadId: comment.threadId, mode: comment.mode }
  }
  // A batch (several tagged threads at once): Fix directly (batch) or Ask first (questions), 1 to 20 distinct
  // threads, and optionally the asker's own finished Ask first turn it continues.
  function parseBatch(batch) {
    if (batch == null) return null
    if (typeof batch !== 'object' || !BATCH_MODES.includes(batch.mode)) throw new AgentError(400, 'Choose Fix directly or Ask first.')
    const ids = Array.isArray(batch.threadIds) ? batch.threadIds : []
    if (!ids.length || ids.length > BATCH_LIMIT || new Set(ids).size !== ids.length || !ids.every(id => typeof id === 'string' && THREAD.test(id))) throw new AgentError(400, `Choose 1 to ${BATCH_LIMIT} comment threads.`)
    if (batch.after != null && (typeof batch.after !== 'string' || !TURN_ID.test(batch.after))) throw new AgentError(400, 'Choose the Ask first request to continue.')
    if (!readComments) throw new AgentError(409, COMMENTS_OFF)
    return { mode: batch.mode, threadIds: [...ids], ...(batch.after ? { after: batch.after } : {}) }
  }
  // Everything that can be known before a batch is queued: each thread exists and is still this person's tag (its
  // last message is their "@Agent"), or belongs to their own finished Ask first turn named by `after`.
  async function checkBatch({ projectId, userId, accountId, threadIds, mode, after }) {
    const batch = parseBatch({ threadIds, mode, after })
    if (!(await canWrite(userId, projectId))) throw new AgentError(403, 'The agent needs edit access to this paper as a collaborator.')
    if ((await store.count(projectId, userId, 'queued')) >= QUEUE_LIMIT) throw new AgentError(429, `You can queue up to ${QUEUE_LIMIT} requests.`)
    const access = await library.usage(accountId)
    if (!access?.allowed) throw new AgentError(403, 'The agent is available to LitraLib accounts that can ask Pi.')
    if (!Array.isArray(access.features) || !access.features.includes('comment-batch')) throw new AgentError(409, UPDATE_LIBRARY_BATCH)
    const notes = await readComments(projectId)
    if (!notes) throw new AgentError(409, COMMENTS_OFF)
    let continued = new Set()
    if (batch.after) {
      const asked = await store.byId(batch.after)
      if (!asked || String(asked.project) !== String(projectId) || String(asked.user) !== String(userId) || asked.batch?.mode !== 'questions' || asked.status !== 'answered') throw new AgentError(403, 'That Ask first request is not yours to continue.')
      if (asked.continuedAt) throw new AgentError(409, 'That Ask first request has been continued already.')
      continued = new Set(asked.batch.live ?? asked.batch.threadIds)
    }
    const sources = await readSources(projectId)
    const mine = new Set(taggedThreads({ threads: notes.threads, ranges: notes.ranges, userId, agentUserId: '' }).map(item => item.threadId))
    for (const threadId of batch.threadIds) {
      const thread = notes.threads?.[threadId]
      if (threadFocus(threadId, notes.ranges, notes.threads, sources.documents).missing) throw new AgentError(404, 'A comment you chose no longer exists.')
      if (mine.has(threadId) || continued.has(threadId)) continue
      // A thread this person tagged that has been answered since, or one they never tagged.
      const ownTag = thread.messages.some(message => String(message.user_id ?? message.user?.id ?? '') === String(userId) && parseAgentMention(String(message.content ?? '')))
      throw ownTag ? new AgentError(409, 'A comment you chose has been answered since you tagged it.') : new AgentError(403, 'Hand over only the comments you tagged @Agent.')
    }
  }
  // Everything that can be known before the person's "@Agent" message is posted: nothing is posted or queued here.
  async function checkComment({ projectId, userId, accountId, threadId, mode }) {
    parseComment({ threadId, mode })
    if (!(await canWrite(userId, projectId))) throw new AgentError(403, 'The agent needs edit access to this paper as a collaborator.')
    if ((await store.count(projectId, userId, 'queued')) >= QUEUE_LIMIT) throw new AgentError(429, `You can queue up to ${QUEUE_LIMIT} requests.`)
    // Asked afresh (the remembered answer is shared by everyone and does not say who may ask).
    const access = await library.usage(accountId)
    if (!access?.allowed) throw new AgentError(403, 'The agent is available to LitraLib accounts that can ask Pi.')
    if (!Array.isArray(access.features) || !access.features.includes('comment-modes')) throw new AgentError(409, UPDATE_LIBRARY)
    const notes = await readComments(projectId)
    if (!notes) throw new AgentError(409, COMMENTS_OFF)
    const sources = await readSources(projectId)
    if (threadFocus(threadId, notes.ranges, notes.threads, sources.documents).missing) throw new AgentError(404, 'That comment no longer exists.')
  }

  // The caps (store.prune) and the chats they emptied; a failure is only logged.
  async function prune(projectId, userId, options) {
    try {
      const result = await store.prune(projectId, userId, options)
      if (chats) for (const id of result?.chats ?? []) if (!(await store.countChat(projectId, userId, id))) await chats.remove(id, projectId, userId)
    } catch (error) { onError(error, 'prune') }
  }
  // The chat a panel request joins: the one named (if it is this person's), the current one when none is named, or a
  // new one.
  async function chatFor(projectId, userId, chat) {
    const wanted = chat === undefined ? await chats.current(projectId, userId) : chat
    if (typeof wanted === 'string' && CHAT_ID.test(wanted) && await chats.get(wanted, projectId, userId)) return wanted
    return randomUUID()
  }
  // Beyond 200 chats (after a request is kept), the oldest chats whose turns are all finished and no longer undoable
  // go, the request's own chat never; a chat with a turn waiting, under way, suggested or applied stays. If none
  // qualifies, the person keeps the extra chat.
  async function capChats(projectId, userId, keep) {
    let count = await chats.count(projectId, userId)
    if (count <= KEEP.chats) return
    const live = new Set(await store.chatIds(projectId, userId, [...OPEN, 'applied']))
    for (const old of await chats.oldest(projectId, userId, count)) {
      if (count <= KEEP.chats) break
      if (old._id === keep || live.has(old._id)) continue
      // A turn that joined the chat meanwhile keeps it.
      if ((await store.removeFinishedChat(projectId, userId, old._id)) > 0) continue
      if (await chats.remove(old._id, projectId, userId)) count--
    }
  }

  async function enqueue({ projectId, projectName, userId, accountId, prompt, focus, modelChoice, effort, compile, comment, batch, review, chat, wait = true }) {
    const request = typeof prompt === 'string' ? prompt.trim() : ''
    if (!request || request.length > 6000) throw new AgentError(400, 'Write a request for the agent (up to 6000 characters).')
    const thread = parseComment(comment), several = thread ? null : parseBatch(batch)
    // A comment turn is about its thread's passage; a selection sent with it is ignored.
    const pointed = thread || several ? null : parseFocus(focus)
    // The last compile's messages in the author's browser (null: none), checked now and kept with the request.
    const compiled = parseCompile(compile)
    if (modelChoice != null && !MODEL_CHOICES.includes(modelChoice)) throw new AgentError(400, 'Choose a model the agent offers.')
    if (effort != null && !EFFORTS.includes(effort)) throw new AgentError(400, 'Choose Low, Medium or High effort.')
    // The same check the apply step makes, so a turn that could never be applied does not spend a Pi request.
    if (!(await canWrite(userId, projectId))) throw new AgentError(403, 'The agent needs edit access to this paper as a collaborator.')
    if ((await store.count(projectId, userId, 'queued')) >= QUEUE_LIMIT) throw new AgentError(429, `You can queue up to ${QUEUE_LIMIT} requests.`)
    // A phone (review) always suggests first; Ask before changing is read when the request starts (begin).
    const suggest = !thread && !several && review === true
    if (chat !== undefined && chat !== null && (typeof chat !== 'string' || !CHAT_ID.test(chat))) throw new AgentError(400, 'Choose a chat.')
    const chatId = !thread && !several && chats ? await chatFor(projectId, userId, chat) : null
    // Continue after Ask first happens once (marked atomically, so a second press or a replay is refused).
    if (several?.after && !(await store.mark(several.after, 'continuedAt'))) throw new AgentError(409, 'That Ask first request has been continued already.')
    lastQueued = Math.max(clock(), lastQueued + 1)
    const turn = await store.insert({ _id: randomUUID(), project: projectId, user: userId, accountId, projectName, prompt: request, pointed: pointed ?? null, modelChoice: modelChoice ?? null, effort: effort ?? null, compile: compiled, status: 'queued', queuedAt: lastQueued, nextTry: null, waiting: null, sent: [], hidden: [], files: [], focus: null, ...(thread ? { comment: thread } : {}), ...(several ? { batch: several } : {}), ...(suggest ? { review: true } : {}), ...(chatId ? { chat: chatId } : {}) })
    // The chat row follows its turn (an empty chat is never stored) and becomes this person's current chat.
    if (chatId) {
      try { await chats.upsert(chatId, projectId, userId, request, turn.createdAt); await chats.setCurrent(projectId, userId, chatId); await capChats(projectId, userId, chatId) }
      catch (error) { onError(error, 'chat') }
    }
    await prune(projectId, userId)
    // wait: false returns once the request is kept; it starts in the background (pump reports its own errors).
    if (wait) await pump(projectId, userId)
    else void pump(projectId, userId)
    return publicTurn(await store.get(turn._id, projectId, userId) ?? turn)
  }

  // Start the oldest waiting request when none of this person's is under way. One pump at a time per person and
  // project; a lost claim means another pump got it.
  const pumps = new Map(), retrying = new Set()
  function pump(projectId, userId) {
    const key = projectId + ':' + userId
    const task = (pumps.get(key) ?? Promise.resolve()).then(() => pumpOnce(projectId, userId)).catch(error => onError(error, 'pump'))
    pumps.set(key, task)
    void task.finally(() => { if (pumps.get(key) === task) pumps.delete(key) })
    return task
  }
  function later(projectId, userId, ms) {
    const key = projectId + ':' + userId
    if (retrying.has(key)) return
    retrying.add(key)
    schedule(() => { retrying.delete(key); return pump(projectId, userId) }, ms)
  }
  async function pumpOnce(projectId, userId) {
    for (;;) {
      if (await store.active(projectId, userId)) return
      const [next] = await store.waiting(projectId, userId)
      if (!next) return
      const wait = next.nextTry ? new Date(next.nextTry).getTime() - clock() : 0
      if (wait > 0) { later(projectId, userId, wait); return }
      const row = await store.claim(next._id, 'queued', 'starting', { waiting: null })
      if (!row) return
      if (!(await begin(row))) return
      await replyOnce(row._id)
    }
  }

  // Send one request to the library. Returns true when it failed for good (so the next waiting one may start).
  async function begin(row) {
    // Access is checked again when the request leaves the queue: it may have waited a long time.
    if (!(await canWrite(row.user, row.project).catch(() => false))) {
      await store.finish(row._id, 'starting', 'failed', { error: 'You can no longer edit this paper, so the request was not sent. Nothing in your paper changed.' })
      return true
    }
    // Ask before changing, read now, so a switch reaches requests still waiting: a desktop request then comes back as
    // a suggestion (asked). A setting that cannot be read fails the request (it is never applied unasked); a phone
    // (review) or a comment does not need it. Read again at each start, so a request sent back to the queue follows.
    let asked = false
    if (!row.comment && !row.review) {
      try { asked = (await editsFor(row.user)) === 'ask' }
      catch (error) {
        onError(error, 'settings')
        await store.finish(row._id, 'starting', 'failed', { error: SETTINGS_UNREAD })
        return true
      }
    }
    let body
    try {
      const sources = await readSources(row.project)
      const info = await libraryInfo(row.accountId)
      const virtual = info.features.includes('virtual-files')
      // The History note goes with a panel request to a library that takes it (comment turns are answered for everyone).
      const wantsHistory = Boolean(virtual && !row.comment && !row.batch && readHistory && info.features.includes('history-notes'))
      const { files, sent, hidden } = agentPayload(sources.documents, wantsHistory ? HISTORY_NOTE_LIMITS : virtual ? NOTE_LIMITS : AGENT_LIMITS)
      if (!sent.length) { await store.finish(row._id, 'starting', 'failed', { error: 'This paper has no text files the agent can read.' }); return true }
      const mainPath = sources.documents.find(doc => doc.id === sources.rootDocumentId)?.path ?? ''
      // The selected passage (found in the current text) and the open comments on it; a comment service failure only
      // drops the comments. Without a selection no comment is read.
      // A comment turn instead takes its thread's passage and messages, read now: the thread may have been resolved
      // or deleted while the request waited, and then nothing is sent (and nothing is posted in the thread).
      let found = null
      if (row.comment) {
        if (!info.features.includes('comment-modes')) { await store.finish(row._id, 'starting', 'failed', { error: UPDATE_LIBRARY }); return true }
        const thread = readComments ? await readComments(row.project) : null
        found = thread ? threadFocus(row.comment.threadId, thread.ranges, thread.threads, sources.documents) : { missing: 'off' }
        if (!found.missing && !sent.some(item => item.docId === found.passage.docId)) found = { missing: 'file' }
        if (found.missing) { await store.finish(row._id, 'starting', 'failed', { error: MISSING[found.missing], comment: { ...row.comment, missing: found.missing } }); return true }
      }
      // A batch takes each thread's passage and messages, read now; threads gone meanwhile are left out and named.
      let founds = null, missed = []
      if (row.batch) {
        if (!info.features.includes('comment-batch')) { await store.finish(row._id, 'starting', 'failed', { error: UPDATE_LIBRARY_BATCH }); return true }
        const thread = readComments ? await readComments(row.project) : null
        if (!thread) { await store.finish(row._id, 'starting', 'failed', { error: COMMENTS_OFF }); return true }
        founds = []
        for (const threadId of row.batch.threadIds) {
          const one = threadFocus(threadId, thread.ranges, thread.threads, sources.documents)
          if (one.missing || !sent.some(item => item.docId === one.passage.docId)) missed.push(threadId)
          else founds.push({ threadId, ...one })
        }
        if (!founds.length) { await store.finish(row._id, 'starting', 'failed', { error: 'The comments were deleted or resolved, so the Agent did not run.', batch: { ...row.batch, live: [], missed } }); return true }
      }
      const passage = found ? found.passage : founds ? null : resolveFocus(row.pointed, sources.documents)
      const notes = !found && passage && readComments ? await readComments(row.project).catch(error => { onError(error, 'comments'); return null }) : null
      const comments = notes ? focusComments(passage, notes.ranges, notes.threads, sources.documents) : null
      // Release 2: the read-only notes (outline of the text sent, the last compile's messages), the linked papers
      // the request is about, and the .bib rules. A failed link read only drops the papers and the linked list.
      const bibRules = info.features.includes('bib-edit') && info.editBib
      const wantsPapers = info.features.includes('references') && info.readPapers
      let references = [], points = false
      if (virtual) {
        const links = readLinks ? await readLinks(row.project).catch(error => { onError(error, 'links'); return null }) : null
        const outline = buildOutline(sources.documents.filter(doc => Object.hasOwn(files, doc.path)), mainPath)
        files['.litralib/outline.md'] = renderOutline(outline, { mainPath, linkedKeys: bibRules && links ? links.map(link => link.key) : [] })
        files['.litralib/compile.md'] = compileFile(row.compile ?? null, { paths: new Set(sources.documents.map(doc => doc.path)), mainPath })
        if (wantsPapers && links) references = pickReferences({ passage, request: row.prompt, outline, bibKeys: new Set(sources.documents.filter(doc => /\.bib$/i.test(doc.path)).flatMap(doc => scanBib(doc.text).entries.map(entry => entry.key))), links })
        // The asking person's own points for each section (Argument): material for the Agent, never another
        // person's, only for the files sent, never on a comment turn (collaborators read its answer), and only to a
        // library that lists 'points-notes' (an older one refuses an unknown note). A failed read only drops the note.
        const note = readPoints && row.accountId && !row.comment && !row.batch && info.features.includes('points-notes') ? await readPoints(row.project, row.accountId, { ...sources, documents: sources.documents.filter(doc => Object.hasOwn(files, doc.path)) }).catch(error => { onError(error, 'points'); return null }) : null
        if (typeof note === 'string' && note) { files['.litralib/points.md'] = note; points = true }
      }
      // History: the files the request is about first (the passage's, those it names, then the main document). A
      // failure only drops the note; the turn says History could not be read.
      let historyState = null
      if (wantsHistory) {
        const named = sources.documents.map(doc => doc.path).filter(path => row.prompt.includes(path))
        const prefer = [...new Set([passage?.path, ...named, mainPath].filter(Boolean))]
        const read = await readHistory(row.project, { prefer }).catch(error => { onError(error, 'history'); return null })
        if (read) files['.litralib/history.md'] = historyNote({ ...read, now: clock() })
        historyState = read ? 'sent' : 'failed'
      }
      // The chat memory: a panel request in a chat, to a library that takes it, carries the chat's earlier settled
      // requests (read now, so a request that waited remembers the ones that settled before it).
      let memory = null
      if (typeof row.chat === 'string' && !row.comment && !row.batch && info.features.includes('conversation')) {
        const before = new Date(row.createdAt)
        const [earlier, total] = await Promise.all([store.transcriptRows(row.project, row.user, { chat: row.chat, before, limit: MEMORY_LIMITS.turns }), store.countTranscript(row.project, row.user, { chat: row.chat, before })])
        memory = conversationTranscript(earlier, MEMORY_LIMITS, { total })
      }
      body = buildStart({ conversation: memory?.text ?? '', request: row.prompt, notes: { hidden, limited: sources.limited, mainPath, virtual, points, history: historyState === 'sent' }, focusContext: budget => (found ? threadPrompt(found, budget) : founds ? batchPrompt(founds, budget) : focusPrompt(passage, comments, undefined, budget)), mode: row.comment?.mode ?? row.batch?.mode, features: info.features, references, bibRules, requestId: row._id, modelChoice: row.modelChoice ?? undefined, effort: row.effort ?? undefined, projectName: row.projectName, files, projectId: row.project })
      // Recorded before sending: whether this start can later be looked up by its request id.
      if (!(await store.claim(row._id, 'starting', 'starting', { sent, hidden, focus: found ? { path: passage.path, startLine: passage.startLine, endLine: passage.endLine, source: 'comment', comments: found.messages.length } : focusSummary(passage, comments), ...(found ? { comment: { ...row.comment, docId: passage.docId, path: passage.path, line: passage.startLine } } : {}), ...(founds ? { batch: { ...row.batch, live: founds.map(item => item.threadId), missed } } : {}), ...(memory ? { memory: { turns: memory.turns } } : {}), ...(historyState ? { historyNote: historyState } : {}), asked, adoptable: Boolean(body.requestId), sentAt: new Date(clock()) }))) return false
    } catch (error) {
      onError(error, row._id)
      await store.finish(row._id, 'starting', 'failed', { error: error instanceof AgentError ? error.message : 'The agent could not read this paper. Nothing in your paper changed.' })
      return true
    }
    let job
    try {
      try { job = await library.start(row.accountId, body) }
      catch (error) {
        // The Admin turned choosing off (or changed what is offered) after this was asked: run it on the defaults.
        // The refused start never became a job, so the same request id is safe to send again.
        if (error?.code !== 'WRITER_AGENT_CHOICE_FORBIDDEN' || !(body.modelChoice || body.effort)) throw error
        const { modelChoice, effort, ...plain } = body
        body = plain; row = { ...row, modelChoice: null, effort: null }
        job = await library.start(row.accountId, body)
      }
    } catch (error) {
      if (error?.code === 'WRITER_AGENT_BUSY') {
        await store.finish(row._id, 'starting', 'queued', { waiting: 'busy', nextTry: new Date(clock() + RETRY_MS) }, { sentAt: '', adoptable: '' })
        later(row.project, row.user, RETRY_MS)
        return false
      }
      if (error?.code || (error?.status >= 400 && error?.status < 500)) {
        await store.finish(row._id, 'starting', 'failed', { error: paperWords(error.message || 'The agent could not start.').slice(0, 300) })
        return true
      }
      // No answer to trust: the library may have accepted it. It is settled by its request id once the lease runs out.
      watch(row._id, RETRY_MS)
      return false
    }
    if (!job?.id) { watch(row._id, RETRY_MS); return false }
    await store.finish(row._id, 'starting', 'running', { jobId: job.id, startedAt: new Date(clock()), waiting: null, nextTry: null, modelChoice: row.modelChoice ?? null, ...ran(row, job) })
    watch(row._id, 1500)
    return false
  }

  // The model and effort the library runs this turn with (its Admin defaults when the person did not choose).
  const ran = (row, job) => ({ model: typeof job.model === 'string' ? job.model.slice(0, 100) : '', effort: row.effort ?? (EFFORTS.includes(job.effort) ? job.effort : null) })

  // A start whose worker stopped or whose answer was lost: ask the library by request id. Known → running with its
  // job; unknown → back to the queue (it never ran). Never sent when the request id was not sent.
  async function adopt(turn) {
    const row = await store.takeOver(turn._id, 'starting')
    if (!row) return (await store.byId(turn._id))?.status === 'starting'
    if (row.adoptable === undefined) { await store.finish(row._id, 'starting', 'queued', {}, { sentAt: '' }); return false }
    if (!row.adoptable) { await store.finish(row._id, 'starting', 'failed', { error: INTERRUPTED }); return false }
    const age = clock() - new Date(row.sentAt ?? row.createdAt).getTime()
    let job
    try { job = await library.status(row.accountId, { requestId: row._id }) }
    catch (error) {
      if (error?.status === 404) {
        const lost = (row.lost ?? 0) + 1
        if (age > ADOPT_WINDOW_MS) await store.finish(row._id, 'starting', 'failed', { error: INTERRUPTED })
        else if (lost >= START_TRIES) await store.finish(row._id, 'starting', 'failed', { error: NO_ANSWER })
        else await store.finish(row._id, 'starting', 'queued', { lost }, { sentAt: '', adoptable: '' })
        return false
      }
      if (age > 30 * 60_000) { await store.finish(row._id, 'starting', 'failed', { error: UNANSWERED }); return false }
      return true
    }
    if (!job?.id) return true
    await store.finish(row._id, 'starting', 'running', { jobId: job.id, startedAt: new Date(clock()), waiting: null, nextTry: null, ...ran(row, job) })
    return true
  }

  function watch(id, delay = 3000) {
    if (watching.has(id)) return
    watching.add(id)
    schedule(async () => {
      watching.delete(id)
      let again = false
      try { again = await advance(id) } catch (error) { onError(error, id); again = true }
      if (again) watch(id, 3000)
    }, delay)
  }
  async function resume() { for (const row of await store.unsettled()) watch(row._id, 500) }

  // One step for a turn: returns true while there is more to wait for. Once a turn is done, the person's next waiting
  // request may start.
  async function advance(id) {
    const more = await step(id)
    if (!more) { await replyOnce(id); const row = await store.byId(id); if (row) await pump(row.project, row.user) }
    return more
  }
  // The Agent user's reply in a comment turn's thread: the answer, the proposal's summary or the failure. At most
  // once per turn (store.mark), so a restart or a second tab never posts it again; a post that failed is recorded,
  // not retried. Nothing is posted for a turn the asker stopped, or whose thread was gone before it started.
  async function replyOnce(id) {
    const turn = await store.byId(id)
    if (turn?.batch) return replyBatch(turn)
    if (!turn?.comment || turn.comment.missing || turn.repliedAt || !['answered', 'proposed', 'failed'].includes(turn.status) || !postAgentReply) return
    const row = await store.mark(id, 'repliedAt')
    if (!row) return
    let reply = 'failed'
    try {
      const asker = personName ? await personName(row.user).catch(() => '') : ''
      const file = row.status === 'proposed' ? row.files.find(item => item.state === 'pending') : null
      const content = agentReplyText({ asker, mode: row.comment.mode, answer: row.answer, error: row.status === 'failed' ? row.error || 'It failed.' : '', proposal: file ? { path: file.path, added: file.added, removed: file.removed } : null, dropped: row.dropped ?? [] })
      reply = (await postAgentReply(row.project, row.comment.threadId, content)) === 'gone' ? 'gone' : 'posted'
    } catch (error) { onError(error, 'reply') }
    await store.note(id, { reply })
  }
  // A batch's replies: one per thread that was sent, in order (its [[Tn]] part of the answer, or a note that there
  // was none, or the failure), at most once per turn; a thread gone meanwhile does not stop the others.
  async function replyBatch(turn) {
    const live = turn.batch.live ?? []
    if (!live.length || turn.repliedAt || !['answered', 'proposed', 'applied', 'done', 'failed'].includes(turn.status) || !postAgentReply) return
    const row = await store.mark(turn._id, 'repliedAt')
    if (!row) return
    const asker = personName ? await personName(row.user).catch(() => '') : ''
    const parts = splitReplies(row.answer, live.length), outcome = []
    for (const [index, threadId] of live.entries()) {
      let reply = 'failed'
      try {
        const content = agentReplyText({ asker, mode: 'ask', answer: parts[index] || NO_SEPARATE, error: row.status === 'failed' ? row.error || 'It failed.' : '' })
        reply = (await postAgentReply(row.project, threadId, content)) === 'gone' ? 'gone' : 'posted'
      } catch (error) { onError(error, 'reply') }
      outcome.push(reply)
    }
    await store.note(turn._id, { reply: outcome.every(item => item === 'posted') ? 'posted' : outcome.includes('posted') ? 'partly' : outcome[0] })
  }
  async function step(id) {
    const turn = await store.byId(id)
    if (!turn) return false
    if (turn.status === 'queued') return false
    if (turn.status === 'starting') return adopt(turn)
    if (turn.status === 'applying') return Boolean(await settle(turn))
    if (turn.status === 'undoing') return (await revert(turn)) === true
    if (turn.status !== 'running') return false
    let job
    try { job = await library.status(turn.accountId, turn.jobId) }
    catch (error) {
      if (error.status === 404) { await store.finish(id, 'running', 'failed', { error: INTERRUPTED }); return false }
      if (clock() - new Date(turn.startedAt ?? turn.createdAt).getTime() > 30 * 60_000) { await store.finish(id, 'running', 'failed', { error: UNANSWERED }); return false }
      return true
    }
    if (['queued', 'running'].includes(job?.status)) return true
    if (job?.status === 'cancelled') { await store.finish(id, 'running', 'cancelled', { error: 'Stopped. Nothing in your paper changed.' }); return false }
    if (job?.status !== 'completed' || !job.result) { await store.finish(id, 'running', 'failed', { error: (typeof job?.error === 'string' && paperWords(job.error).slice(0, 300)) || 'The agent could not finish this request. Nothing in your paper changed.' }); return false }
    return Boolean(await settle(turn, job.result))
  }

  // Plan and apply a finished turn (or finish a crashed apply). Exactly one caller gets the claim.
  async function settle(turn, result) {
    let row = turn
    if (result) {
      // A .bib change can apply only from a job the library ran with the .bib rules; it is checked against the
      // project's library links, read now (a failed read leaves the .bib alone).
      const bibChanged = result.bibEditable === true && Object.keys(result.files ?? {}).some(path => /\.bib$/i.test(path))
      let links = { keys: [] }
      if (bibChanged) {
        try { links = { keys: (readLinks ? await readLinks(turn.project) : []).map(link => link.key) } }
        catch (error) { onError(error, 'links'); links = { failed: true } }
      }
      let plan = planFiles(turn, result, links)
      // A comment turn never writes when it finishes. Ask is an answer. Fix keeps only its change to the commented
      // document, as a proposal its asker applies or discards; changes to other files are named and left out.
      // Ask first is answers only; Fix directly goes on like any edit (applied and marked, or suggested).
      if (turn.batch?.mode === 'questions') {
        await store.finish(turn._id, 'running', 'answered', { answer: result.answer, activity: result.activity, model: result.model })
        return false
      }
      if (turn.comment) {
        const done = { answer: result.answer, activity: result.activity, model: result.model }
        if (turn.comment.mode !== 'fix') { await store.finish(turn._id, 'running', 'answered', done); return false }
        const kept = plan.filter(file => !file.created && file.docId === turn.comment.docId).slice(0, 1)
        const dropped = Object.keys(result.files ?? {}).filter(path => typeof path === 'string' && !kept.some(file => file.path === path)).map(path => path.slice(0, 200)).slice(0, 20)
        plan = kept.map(file => (file.state === 'pending' ? { ...file, diff: lineDiff(file.base, file.agent) } : file))
        const bytes = plan.reduce((sum, file) => sum + 2 * (Buffer.byteLength(file.base ?? '') + Buffer.byteLength(file.agent ?? '')), 0)
        if (bytes > 11 * 1024 * 1024) { await store.finish(turn._id, 'running', 'failed', { answer: result.answer, error: 'The agent\'s changes are too large to keep with Undo, so nothing was changed. Try a smaller request.' }); return false }
        await store.finish(turn._id, 'running', plan.some(file => file.state === 'pending') ? 'proposed' : 'answered', { ...done, files: plan, dropped })
        return false
      }
      // Base, agent, before and after copies must fit one Mongo document; refuse before writing anything.
      const bytes = plan.reduce((sum, file) => sum + 2 * (Buffer.byteLength(file.base ?? '') + Buffer.byteLength(file.agent ?? '')), 0)
      if (bytes > 11 * 1024 * 1024) { await store.finish(turn._id, 'running', 'failed', { answer: result.answer, error: 'The agent\'s changes are too large to keep with Undo, so nothing was changed. Try a smaller request.' }); return false }
      // Review first (a phone, or Ask before changing when it started): every pending file waits with its line diff;
      // nothing is written until Apply.
      if (turn.review || turn.asked) {
        plan = plan.map(file => (file.state === 'pending' ? { ...file, diff: lineDiff(file.base ?? '', file.agent) } : file))
        await store.finish(turn._id, 'running', plan.some(file => file.state === 'pending') ? 'proposed' : 'answered', { answer: result.answer, activity: result.activity, model: result.model, files: plan })
        return false
      }
      row = await store.claim(turn._id, 'running', 'applying', { answer: result.answer, activity: result.activity, model: result.model, files: plan })
      if (!row) return false
    } else {
      row = await store.takeOver(turn._id, 'applying')
      if (!row) return (await store.byId(turn._id))?.status === 'applying' // another worker holds a fresh lease
    }
    return applyClaimed(row)
  }
  // Apply a turn this caller holds in `applying`: each pending file is merged and written, then the texts are dropped.
  // Its places are marked unless its asker chose Change without marks (read now; an unreadable setting keeps the marks).
  async function applyClaimed(row) {
    if (!(await canWrite(row.user, row.project))) {
      await store.finish(row._id, 'applying', 'failed', { error: 'You can no longer edit this paper, so the agent\'s changes were not applied.' }, textFields(row))
      return false
    }
    for (const [index, file] of row.files.entries()) {
      if (file.state === 'pending') await applyFile(row, index, file)
      else if (file.state === 'writing') await recoverFile(row, index, file)
    }
    const done = await store.byId(row._id)
    const inline = (await editsFor(row.user).catch(error => { onError(error, 'settings'); return 'mark' })) !== 'plain'
    const unset = {}, set = inline ? { inline: true } : {}
    for (const [index, file] of done.files.entries()) {
      unset[`files.${index}.base`] = ''; unset[`files.${index}.agent`] = ''
      if (file.state !== 'applied') { unset[`files.${index}.beforeApply`] = ''; unset[`files.${index}.afterApply`] = ''; continue }
      if (!inline) continue
      // The places the asker can keep or revert: a new file is one.
      set[`files.${index}.places`] = file.created ? 1 : reviewPlaces(file.beforeApply ?? '', file.afterApply ?? '').length
    }
    await store.finish(row._id, 'applying', done.files.some(file => file.state === 'applied') ? 'applied' : 'answered', set, unset)
    // A newly applied turn may push the least recently applied out of the Undo window; it keeps its own Undo.
    await prune(row.project, row.user, { keep: row._id })
    return false
  }

  // links: { keys } (the paper's library-linked citation keys) or { failed: true }.
  function planFiles(turn, result, links = { keys: [] }) {
    const files = []
    for (const [path, agent] of Object.entries(result.files ?? {})) {
      if (typeof path !== 'string' || !SAFE_PATH.test(path) || typeof agent !== 'string' || isVirtualPath(path)) continue
      const bib = /\.bib$/i.test(path)
      if (bib && result.bibEditable !== true) continue
      const sent = turn.sent.find(item => item.path === path)
      if (sent) {
        const base = result.bases?.[path]
        if (typeof base !== 'string' || hashText(base) !== sent.hash) { files.push({ path, docId: sent.docId, state: 'skipped', reason: 'unverified' }); continue }
        if (bib) {
          const check = links.failed ? { ok: false, reason: 'bib-unchecked' } : checkBib({ base, agent, linkedKeys: links.keys ?? [] })
          if (!check.ok) { files.push({ path, docId: sent.docId, state: 'skipped', reason: check.reason }); continue }
        }
        files.push({ path, docId: sent.docId, state: 'pending', base, agent, ...lineDelta(base, agent), lines: changedLines(base, agent) })
      } else if (/\.(tex|md)$/i.test(path) && !/\.bib$/i.test(path)) files.push({ path, docId: null, created: true, state: 'pending', base: '', agent, added: agent.split('\n').length, removed: 0, lines: [1, agent.split('\n').length] })
    }
    return files.slice(0, 300)
  }

  async function applyFile(row, index, file) {
    if (file.created) {
      let docId
      try { docId = await createDocument(row.project, file.path, file.agent, row.user) } catch { docId = undefined }
      await store.file(row._id, index, docId ? { state: 'applied', docId, afterApply: file.agent } : { state: 'skipped', reason: docId === null ? 'exists' : 'failed' })
      return
    }
    for (let attempt = 0; attempt < WRITE_TRIES; attempt++) {
      const current = await readDocument(row.project, file.docId)
      if (!current) { await store.file(row._id, index, { state: 'skipped', reason: 'deleted' }); return }
      const merged = mergeText(file.base, file.agent, current.text)
      if (merged.conflict) { await store.file(row._id, index, { state: 'skipped', reason: 'conflict' }); return }
      if (merged.text === current.text) { await store.file(row._id, index, { state: 'skipped', reason: 'same' }); return }
      await store.file(row._id, index, { state: 'writing', beforeApply: current.text, afterApply: merged.text, expectedVersion: current.version })
      let outcome
      try { outcome = await writeDocument(row.project, file.docId, merged.text, current.version, row.user, 'apply') } catch { outcome = 'failed' }
      if (outcome === 'ok') { await store.file(row._id, index, { state: 'applied', version: current.version + 1 }); return }
      if (outcome !== 'conflict') { await store.file(row._id, index, { state: 'skipped', reason: 'failed' }); return }
    }
    await store.file(row._id, index, { state: 'skipped', reason: 'busy' })
  }
  // Writer stopped between recording an intended write and its result: look at the document to see which happened.
  async function recoverFile(row, index, file) {
    const current = await readDocument(row.project, file.docId)
    if (current && current.text === file.afterApply && current.version >= file.expectedVersion + 1) return store.file(row._id, index, { state: 'applied', version: file.expectedVersion + 1 })
    if (current && current.version === file.expectedVersion) return applyFile(row, index, { ...file, state: 'pending' })
    return store.file(row._id, index, { state: 'skipped', reason: 'unknown' })
  }
  const textFields = row => Object.fromEntries(row.files.flatMap((_, index) => ['base', 'agent', 'beforeApply', 'afterApply'].map(key => [`files.${index}.${key}`, ''])))

  async function undo({ projectId, userId, turnId }) {
    const row = await store.claim(turnId, 'applied', 'undoing', {}, { project: projectId, user: userId })
    if (!row) throw new AgentError(409, 'This change cannot be undone now.')
    const outcome = await revert(row, true)
    await pump(projectId, userId)
    if (outcome === 'denied') throw new AgentError(403, 'You can no longer edit this paper.')
    return publicTurn(await store.get(turnId, projectId, userId))
  }
  // claimed: this caller just moved the turn to undoing; otherwise continue a stopped undo once its lease is stale.
  async function revert(turn, claimed = false) {
    const row = claimed ? turn : await store.takeOver(turn._id, 'undoing')
    if (!row) return (await store.byId(turn._id))?.status === 'undoing'
    // A revert of one file (revertFile) records which; the turn then goes back to applied.
    const scoped = Number.isInteger(row.undoScope)
    if (!(await canWrite(row.user, row.project))) { await store.finish(row._id, 'undoing', 'applied', {}, scoped ? { undoScope: '' } : {}); return 'denied' }
    for (const [index, file] of row.files.entries()) {
      if (file.state !== 'applied' || (scoped && index !== row.undoScope)) continue
      // A marked file whose every place was decided: nothing of it is left to revert.
      if (row.inline && undecidedCount(file) === 0) { await store.file(row._id, index, { state: 'kept', reason: 'reviewed' }); continue }
      // Its Undo texts are gone (a turn beyond the Undo window): the file stays as it is.
      if (typeof file.afterApply !== 'string') { await store.file(row._id, index, { state: 'kept', reason: 'old' }); continue }
      if (file.created) {
        const current = await readDocument(row.project, file.docId)
        if (current && current.text === file.afterApply) { try { await deleteDocument(row.project, file.docId, row.user, 'undo'); await store.file(row._id, index, { state: 'undone' }) } catch { await store.file(row._id, index, { state: 'kept', reason: 'failed' }) } }
        else await store.file(row._id, index, current ? { state: 'kept', reason: 'edited' } : { state: 'undone' })
        continue
      }
      let finished = false
      const marked = row.inline && typeof file.places === 'number'
      // A marked file an earlier Undo left applied had a reason; it goes once the file is undone.
      const undone = file.reason ? { state: 'undone', reason: '' } : { state: 'undone' }
      for (let attempt = 0; attempt < WRITE_TRIES && !finished; attempt++) {
        const current = await readDocument(row.project, file.docId)
        if (!current) { await store.file(row._id, index, undone); finished = true; break }
        // A marked turn puts back only its undecided places; kept and reverted ones stay as the file has them now.
        const target = marked ? revertTarget(file.beforeApply, file.afterApply, file) : file.beforeApply
        const merged = mergeText(file.afterApply, target, current.text)
        // The author's edit meets a place: nothing of the file is put back. A marked file stays applied with its places,
        // so the editor marks them again for Keep / Revert one by one, and says why.
        if (merged.conflict) { await store.file(row._id, index, marked ? { reason: 'edited' } : { state: 'kept', reason: 'edited' }); finished = true; break }
        if (merged.text === current.text) { await store.file(row._id, index, undone); finished = true; break }
        let outcome
        try { outcome = await writeDocument(row.project, file.docId, merged.text, current.version, row.user, 'undo') } catch { outcome = 'failed' }
        if (outcome === 'ok') { await store.file(row._id, index, undone); finished = true }
        else if (outcome !== 'conflict') { await store.file(row._id, index, { state: 'kept', reason: 'failed' }); finished = true }
      }
      if (!finished) await store.file(row._id, index, { state: 'kept', reason: 'busy' })
    }
    const done = await store.byId(row._id)
    const texts = index => [[`files.${index}.beforeApply`, ''], [`files.${index}.afterApply`, '']]
    if (scoped) await store.finish(row._id, 'undoing', 'applied', {}, Object.fromEntries([['undoScope', ''], ...(done.files[row.undoScope]?.state === 'applied' ? [] : texts(row.undoScope))]))
    // A marked file left applied (the author's edit met one of its places): the turn stays applied for it.
    else if (done.files.some(file => file.state === 'applied')) await store.finish(row._id, 'undoing', 'applied', {}, Object.fromEntries(done.files.flatMap((file, index) => (file.state === 'applied' ? [] : texts(index)))))
    else await store.finish(row._id, 'undoing', 'undone', {}, Object.fromEntries(done.files.flatMap((_, index) => texts(index))))
    return false
  }

  // Inline review. The undecided places of one document in this person's marked turns, newest turn first, each with
  // what was removed and added and the line it is at in the document now (null: not there as written), with the
  // version and length of the text that line was read in (the editor relies on it only at that same text); a file
  // with more than 200 sends only its count.
  async function review({ projectId, userId, docId }) {
    const places = [], over = []
    let current
    const now = async () => {
      if (current === undefined) { try { current = await readDocument(projectId, docId) } catch { current = null } }
      return current && typeof current.text === 'string' && Number.isSafeInteger(current.version) ? current : null
    }
    for (const row of await (store.marked ? store.marked(projectId, userId, 50) : store.list(projectId, userId, 50))) {
      // While one file of a turn is reverted on its own (revertFile), the turn's other files keep their places.
      const scoped = row.status === 'undoing' && Number.isInteger(row.undoScope)
      if ((row.status !== 'applied' && !scoped) || !row.inline) continue
      const at = new Date(row.createdAt).toISOString()
      for (const [index, file] of (row.files ?? []).entries()) {
        if ((scoped && index === row.undoScope) || file.state !== 'applied' || file.created || file.docId !== docId || typeof file.beforeApply !== 'string' || typeof file.afterApply !== 'string' || !undecidedCount(file)) continue
        const read = await now()
        const open = undecidedPlaces(file.beforeApply, file.afterApply, file, undefined, read ? read.text : undefined)
        if (open.length > REVIEW_LIMITS.places) { over.push({ turn: row._id, file: index, count: open.length, at }); continue }
        const seen = read ? { lineVersion: read.version, lineLength: read.text.length } : {}
        for (const place of open) places.push({ turn: row._id, file: index, place: place.index, at, version: Number.isSafeInteger(file.version) ? file.version : null, line: place.line, ...seen, removed: place.removed, added: place.added, above: place.above, below: place.below })
      }
    }
    return { places, over }
  }
  // Keep or Revert recorded for places of one file ({ file, decisions: [[place, 'kept' | 'reverted']] }; the first
  // decision for a place stays), or Keep all ({ all: 'kept' }). A new file is reverted with revertFile.
  async function decide({ projectId, userId, turnId, file, decisions, all }) {
    const row = await store.get(turnId, projectId, userId)
    if (!row) throw new AgentError(404, 'That agent turn is not available.')
    if (row.status !== 'applied' || !row.inline) throw new AgentError(409, 'These changes can no longer be kept or reverted here.')
    const set = {}
    if (all !== undefined) {
      if (all !== 'kept') throw new AgentError(400, 'Choose Keep all or Revert all.')
      for (const [index, item] of (row.files ?? []).entries()) if (undecidedCount(item)) set[`files.${index}.kept`] = true
    } else {
      const item = Number.isInteger(file) ? row.files?.[file] : undefined
      if (!item || undecidedCount(item) === null) throw new AgentError(400, 'Choose a file the agent changed.')
      if (!Array.isArray(decisions) || !decisions.length || decisions.length > 1000) throw new AgentError(400, 'Choose Keep or Revert.')
      for (const entry of decisions) {
        const [place, word] = Array.isArray(entry) ? entry : []
        if (!Number.isInteger(place) || place < 0 || place >= item.places || !DECISIONS.includes(word)) throw new AgentError(400, 'Choose Keep or Revert for a place the agent changed.')
        if (item.created && word === 'reverted') throw new AgentError(400, 'Revert a new file from the Agent panel.')
        if (!item.kept && !item.decisions?.[place] && !set[`files.${file}.decisions.${place}`]) set[`files.${file}.decisions.${place}`] = word
      }
    }
    if (!Object.keys(set).length) return publicTurn(row)
    const updated = await store.claim(turnId, 'applied', 'applied', set, { project: projectId, user: userId })
    if (!updated) throw new AgentError(409, 'These changes can no longer be kept or reverted here.')
    return publicTurn(updated)
  }
  // Revert one file of a marked turn on the server: a new file is removed if nobody edited it; a changed file gets
  // its undecided places back. The rest of the turn stays applied.
  async function revertFile({ projectId, userId, turnId, file }) {
    const turn = await store.get(turnId, projectId, userId)
    if (!turn) throw new AgentError(404, 'That agent turn is not available.')
    if (!Number.isInteger(file) || !turn.files?.[file]) throw new AgentError(400, 'Choose a file the agent changed.')
    if (turn.files[file].state !== 'applied' || !turn.inline) throw new AgentError(409, 'This file cannot be reverted now.')
    const row = await store.claim(turnId, 'applied', 'undoing', { undoScope: file }, { project: projectId, user: userId })
    if (!row) throw new AgentError(409, 'This file cannot be reverted now.')
    const outcome = await revert(row, true)
    await pump(projectId, userId)
    if (outcome === 'denied') throw new AgentError(403, 'You can no longer edit this paper.')
    return publicTurn(await store.get(turnId, projectId, userId))
  }

  // A proposal (a comment Fix) is applied or discarded by its asker only, and exactly one of the two happens.
  async function apply({ projectId, userId, turnId }) {
    if (!(await store.get(turnId, projectId, userId))) throw new AgentError(404, 'That agent turn is not available.')
    const row = await store.claim(turnId, 'proposed', 'applying', {}, { project: projectId, user: userId })
    if (!row) throw new AgentError(409, 'This suggestion cannot be applied now.')
    await applyClaimed(row)
    await pump(projectId, userId)
    return publicTurn(await store.get(turnId, projectId, userId))
  }
  async function discard({ projectId, userId, turnId }) {
    const turn = await store.get(turnId, projectId, userId)
    if (!turn) throw new AgentError(404, 'That agent turn is not available.')
    const row = await store.finish(turnId, 'proposed', 'discarded', {}, Object.fromEntries(turn.files.flatMap((_, index) => ['base', 'agent', 'diff'].map(key => [`files.${index}.${key}`, '']))))
    if (!row) throw new AgentError(409, 'This suggestion cannot be applied now.')
    return publicTurn(row)
  }

  async function cancel({ projectId, userId, turnId }) {
    const turn = await store.get(turnId, projectId, userId)
    if (!turn) throw new AgentError(404, 'That agent turn is not available.')
    if (turn.status === 'queued') throw new AgentError(409, 'This request has not started. Remove it from the queue instead.')
    if (turn.status === 'starting') throw new AgentError(409, 'This request is starting. Stop it in a moment.')
    if (turn.status === 'running') {
      try { await library.cancel(turn.accountId, turn.jobId) } catch (error) { if (error.status !== 404) throw error }
      await store.finish(turnId, 'running', 'cancelled', { error: 'Stopped. Nothing in your paper changed.' })
      await pump(projectId, userId)
    }
    return publicTurn(await store.get(turnId, projectId, userId))
  }

  // Take a waiting request out of the queue (only while it waits), or all of this person's waiting requests here.
  async function dequeue({ projectId, userId, turnId }) {
    if (await store.remove(turnId, projectId, userId)) return { removed: turnId }
    if (!(await store.get(turnId, projectId, userId))) throw new AgentError(404, 'That agent turn is not available.')
    throw new AgentError(409, 'This request already started.')
  }
  async function clear({ projectId, userId }) { return { removed: await store.clear(projectId, userId) } }

  // Keep following listed turns that are still under way (after a restart nobody else may).
  function follow(rows) { for (const row of rows) if (['queued', 'starting', 'running', 'applying', 'undoing'].includes(row.status)) watch(row._id, 1000) }
  async function list({ projectId, userId }) {
    const rows = await store.list(projectId, userId)
    follow(rows)
    return rows.map(publicTurn)
  }
  const queued = ({ projectId, userId }) => store.count(projectId, userId, 'queued')

  return { enqueue, start: enqueue, checkComment, checkBatch, apply, discard, list, follow, queued, undo, cancel, dequeue, clear, resume, advance, pump, review, decide, revertFile }
}

// What the panel sees: never file texts.
export function publicTurn(row) {
  return {
    id: row._id, status: row.status, prompt: row.prompt, answer: row.answer ?? '', error: row.error ?? '', focus: row.focus ?? null,
    createdAt: new Date(row.createdAt).toISOString(), expiresAt: row.expiresAt ? new Date(row.expiresAt).toISOString() : null,
    hidden: row.hidden ?? [], model: row.model ?? '', modelChoice: row.modelChoice ?? null, effort: row.effort ?? null, waiting: row.waiting ?? null, activity: (row.activity ?? []).slice(0, 80),
    // Inline review: how many places each changed file has and how many are still undecided (null: no marks, or the
    // turn is no longer applied). undoable: Undo is offered (a `done` turn's texts are gone).
    memory: row.memory?.turns ?? 0, history: row.historyNote ?? null, inline: Boolean(row.inline), undoable: row.status === 'applied', chat: typeof row.chat === 'string' ? row.chat : null,
    files: (row.files ?? []).map(file => ({ path: file.path, docId: file.docId ?? null, created: Boolean(file.created), state: file.state, reason: file.reason ? reasonText[file.reason] ?? '' : '', added: file.added ?? 0, removed: file.removed ?? 0, lines: Array.isArray(file.lines) ? file.lines : null, review: row.inline && ['applied', 'undoing'].includes(row.status) && undecidedCount(file) !== null ? { places: file.places, undecided: undecidedCount(file) } : null })),
    // A comment turn: where it came from, its waiting proposal (a bounded line diff, never the file), the changes to
    // other files that were left out, and what became of the reply in the thread.
    origin: row.comment ? { kind: 'comment', mode: row.comment.mode, path: row.comment.path ?? '', line: row.comment.line ?? null } : row.batch ? { kind: 'comments', mode: row.batch.mode, count: (row.batch.live ?? row.batch.threadIds).length, threadIds: [...(row.batch.live ?? row.batch.threadIds)] } : null,
    proposal: row.status === 'proposed' ? { files: (row.files ?? []).filter(file => file.state === 'pending').map(file => ({ path: file.path, added: file.added ?? 0, removed: file.removed ?? 0, diff: file.diff ?? { hunks: [], more: false } })) } : null,
    dropped: row.dropped ?? [], reply: row.reply ?? null, continued: Boolean(row.continuedAt),
  }
}

// SPDX-License-Identifier: AGPL-3.0-only
// Native wiring for comments (handlers.mjs): CE's chat-service and document-updater clients, user info, and the
// realtime room events the review panel listens for. LITRALIB_WRITING_COMMENTS=off leaves the routes out (and the
// project view hides the review panel; see comments-patches.mjs).
import logger from '@overleaf/logger'
import SessionManager from '../../../app/src/Features/Authentication/SessionManager.mjs'
import AuthorizationManager from '../../../app/src/Features/Authorization/AuthorizationManager.mjs'
import TokenAccessHandler from '../../../app/src/Features/TokenAccess/TokenAccessHandler.mjs'
import ChatApiHandler from '../../../app/src/Features/Chat/ChatApiHandler.mjs'
import ChatManager from '../../../app/src/Features/Chat/ChatManager.mjs'
import DocumentUpdaterHandler from '../../../app/src/Features/DocumentUpdater/DocumentUpdaterHandler.mjs'
import DocstoreManager from '../../../app/src/Features/Docstore/DocstoreManager.mjs'
import UserInfoManager from '../../../app/src/Features/User/UserInfoManager.mjs'
import UserInfoController from '../../../app/src/Features/User/UserInfoController.mjs'
import EditorRealTimeController from '../../../app/src/Features/Editor/EditorRealTimeController.mjs'
import { createCommentHandlers, createCommentPoster, mergeRanges } from './handlers.mjs'

export const commentsEnabled = () => process.env.LITRALIB_WRITING_COMMENTS !== 'off'

const personalInfo = async userId => UserInfoController.formatPersonalInfo(await UserInfoManager.promises.getPersonalInfo(userId))
const emit = (projectId, event, ...args) => EditorRealTimeController.emitToRoom(projectId, event, ...args)

// For the Agent (agent/native.mjs): post the asker's "@Agent" message, and the Agent user's reply while the thread
// is still open in the project.
export function createNativeCommentPoster() {
  return createCommentPoster({
    chat: ChatApiHandler.promises, users: { personalInfo }, emit,
    threadOpen: async (projectId, threadId) => {
      const [stored, live, threads] = await Promise.all([
        DocstoreManager.promises.getAllRanges(projectId), DocumentUpdaterHandler.promises.getProjectRanges(projectId), ChatApiHandler.promises.getThreads(projectId),
      ])
      const ranged = mergeRanges(stored, live).some(doc => (doc.ranges?.comments || []).some(comment => String(comment.op?.t) === String(threadId)))
      return ranged && Boolean(threads?.[threadId]) && !threads[threadId].resolved
    },
  })
}

export function createNativeCommentHandlers() {
  const chat = ChatApiHandler.promises, updater = DocumentUpdaterHandler.promises
  return createCommentHandlers({
    userId: req => SessionManager.getLoggedInUserId(req.session),
    isRestricted: (req, projectId) => AuthorizationManager.promises.isRestrictedUserForProject(
      SessionManager.getLoggedInUserId(req.session), projectId, TokenAccessHandler.getRequestToken(req, projectId)),
    chat, updater,
    docstore: { getAllRanges: projectId => DocstoreManager.promises.getAllRanges(projectId) },
    users: {
      injectUserInfoIntoThreads: threads => ChatManager.promises.injectUserInfoIntoThreads(threads),
      personalInfo,
    },
    emit,
    // Ids and the error class only; never comment text.
    log: error => logger.warn({ err: { name: error?.name, message: String(error?.message ?? '').slice(0, 300) } }, 'litralib comment route failed'),
  })
}

// For the agent (agent/focus.mjs): every document's comment ranges and the threads with their authors. Nothing when
// comments are off.
export async function readProjectComments(projectId) {
  if (!commentsEnabled()) return null
  const [stored, live, threads] = await Promise.all([
    DocstoreManager.promises.getAllRanges(projectId), DocumentUpdaterHandler.promises.getProjectRanges(projectId), ChatApiHandler.promises.getThreads(projectId),
  ])
  return { ranges: mergeRanges(stored, live), threads: await ChatManager.promises.injectUserInfoIntoThreads(threads) }
}

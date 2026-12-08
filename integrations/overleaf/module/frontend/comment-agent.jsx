// SPDX-License-Identifier: AGPL-3.0-only
// "@Agent" in a comment thread (module/agent, Release 3). A reply that starts with @Agent is posted like any reply and
// also asks the Agent about that thread: Ask gets an answer in the thread; Suggest a fix gets a proposed change to the
// commented file, which the asker applies or discards in the Agent tab. The Agent's reply is posted by Writer's
// server from the Agent user. Only people who can use the Agent here see any of this; for everyone else the reply
// box is Overleaf's. The review panel reaches this file through comments-patches.mjs.
import { useCallback, useEffect, useRef, useState } from 'react'
import getMeta from '@/utils/meta'
import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'
import { useDetachCompileContext } from '@/shared/context/detach-compile-context'
import { flushEdits } from './agent-focus.mjs'
import { agentAccess, agentRequestsChanged } from './agent-requests.mjs'
import { REPLY_PLACEHOLDER, parseAgentMention, replyBoxKey } from './comment-agent-text.mjs'

const MODES = [['ask', 'Ask', 'The Agent answers in this thread.'], ['fix', 'Suggest a fix', 'The Agent proposes a change to this file. You apply or discard it in the Agent tab.']]
const UNAVAILABLE = 'The agent is unavailable. Retry.'

export function useCommentAgent(threadId, content) {
  const projectId = getMeta('ol-project_id')
  const permissions = usePermissionsContext()
  const { logEntries } = useDetachCompileContext()
  const [access, setAccess] = useState(null), [mode, setMode] = useState('ask'), [message, setMessage] = useState('')
  // The Agent tab exists only in the LitraLib shell (shell/lattice-shell.jsx, litralibShellEnabled).
  const possible = getMeta('ol-litralibShell') !== 'stock' && Boolean(permissions.write)
  const typing = content.length > 0
  // Asked again when the person starts a reply: the answer is shared and kept for a minute (agent-requests.mjs).
  useEffect(() => {
    if (!possible) { setAccess(null); return }
    let alive = true
    void agentAccess(projectId).then(result => { if (alive) setAccess(result) })
    return () => { alive = false }
  }, [possible, projectId, typing])
  const enabled = Boolean(possible && access?.allowed && access.comments)
  const addressed = enabled && parseAgentMention(content) !== null
  useEffect(() => { if (typing) setMessage('') }, [typing])
  const inputKey = useRef('reply')
  inputKey.current = replyBoxKey(inputKey.current, enabled, content)

  // Resolves false when nothing was posted (the box keeps its text) and never rejects.
  const submit = useCallback(async value => {
    setMessage('')
    try {
      await flushEdits(projectId)
      const compile = logEntries ? { entries: (logEntries.all ?? []).slice(0, 200).map(({ level, file, line, message }) => ({ level, file, line, message })) } : null
      const response = await fetch(`/project/${projectId}/litralib/agent/comment`, {
        method: 'POST', credentials: 'same-origin', signal: AbortSignal.timeout(65000),
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-CSRF-Token': getMeta('ol-csrfToken') },
        body: JSON.stringify({ threadId, content: value, mode, compile }),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) { setMessage(typeof result.error === 'string' && result.error ? result.error : UNAVAILABLE); return false }
      agentRequestsChanged(projectId)
      setMode('ask')
      if (result.posted && result.error) setMessage('Your reply was posted, but the Agent was not asked: ' + result.error)
      return true
    } catch { setMessage(UNAVAILABLE); return false }
  }, [projectId, threadId, mode, logEntries])

  return { enabled, addressed, mode, setMode, placeholder: enabled ? REPLY_PLACEHOLDER : undefined, message, submit, inputKey: inputKey.current, name: 'lt-agent-mode-' + threadId }
}

// Under the reply box while the reply is addressed to the Agent: what to ask for. The message line also reports a
// request that was refused.
export function CommentAgentChoices({ agent }) {
  if (!agent.enabled || !(agent.addressed || agent.message)) return null
  const hint = MODES.find(([id]) => id === agent.mode)?.[2]
  return (
    <div className="lt-agent-choices">
      {agent.addressed && (
        <>
          <div className="lt-agent-choices-row" role="radiogroup" aria-label="Agent">
            {MODES.map(([id, label]) => (
              <label key={id} className="lt-agent-choice">
                <input type="radio" name={agent.name} value={id} checked={agent.mode === id} onChange={() => agent.setMode(id)} />
                <span>{label}</span>
              </label>
            ))}
          </div>
          <p className="lt-agent-choices-hint">{hint}</p>
        </>
      )}
      {agent.message && <p className="lt-agent-choices-message" role="alert">{agent.message}</p>}
    </div>
  )
}

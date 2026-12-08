// SPDX-License-Identifier: AGPL-3.0-only
// The Agent tab: ask the LitraLib agent to edit the project with you (module/agent). Each request is one turn: the
// agent reads the project, Writer's server applies its changes (merged with anything you typed meanwhile) and lists
// them here with Undo. Replies are shown as plain text. While your own turn is saving, the editor does not interrupt
// you with "updated externally" (collaborators still see Overleaf's notice). The passage selected last (editor or PDF)
// shows above the input and goes with the request; Writer adds the comments on it and the paper's other open comments.
// While one of your requests works, more can be queued: they wait below it and start one after another on Writer's
// server, each on the project as the previous one left it. People the Admin lets choose pick the model and effort.
// The messages of the last compile in this browser go with each request (the agent reads them as compile.md); a chip
// shows when there are errors.
// A reply that starts with "@Agent" in a comment thread (comment-agent.jsx) is a request too: it is listed here with
// where it came from, and a suggested fix waits here, shown as removed and added lines, until its asker applies or
// discards it.
// On a phone (phone: true) a request comes back as a suggested change to apply or discard (review first), and with
// nothing selected it is about "this section", the section around the editor's cursor (removable with its x).
// Once applied, each place the Agent changed is marked in the editor (agent-review-extension.ts) with Keep / Revert;
// the turn here counts the undecided places and has Keep all and Revert all (Revert all is Undo, which stays). A new
// file is kept or reverted from its row here. A file row opens the file at its first undecided place.
// A turn that changed (or suggests changing) files shows the Agent's reply above them as its explanation, labelled as
// the Agent's own account; when it gave none, the turn says so. "When the Agent edits" (agent-edits.mjs) is the
// person's setting for all projects, kept on Writer's server, which follows it: marks (default), Ask before changing
// (each request comes back as a suggestion), or Change without marks. A phone always suggests first, so it is not
// offered there.
// Chats (docs/superpowers/specs/2026-11-11-agent-history-design.md, Addendum: chats): the main view is the chat this
// tab shows, which starts at the person's current chat (Writer's server remembers it across reloads and devices) and
// changes only when the person changes it in this tab; requests are sent with it. Below it is what still asks for
// something elsewhere (the queue, suggestions, undecided marks, recent comment requests), labelled where it belongs.
// New chat starts an empty one. Chats lists their chats here (title, last request, count), searchable, 20 at a time; opening a
// chat continues it, and a chat can be renamed or deleted (records only, after a confirmation), or all of them.
// "Earlier requests" (from before chats) and "From comments" are read only: their turns keep their actions, but
// there is no composer. A turn beyond the Undo window shows its explanation and files without Undo.
import { sendBatch } from '../comment-batch'
import { useCallback, useEffect, useRef, useState } from 'react'
import classNames from 'classnames'
import getMeta from '@/utils/meta'
import { useEditorManagerContext } from '@/features/ide-react/context/editor-manager-context'
import { useDetachCompileContext } from '@/shared/context/detach-compile-context'
import { useFileTreePathContext } from '@/features/file-tree/contexts/file-tree-path'
import { activeSourceView } from '../source-registry'
import { sectionAround } from './phone.mjs'
import { expectAgentUpdates } from '../audit-expected-update.mjs'
import { agentFocus, clearAgentFocus, flushEdits, watchAgentFocus } from '../agent-focus.mjs'
import { takePrepared, watchPrepared, mergePrepared } from '../agent-prepared.mjs'
import { quickRequests } from '../agent-quick.mjs'
import { publishAgentAccess, watchAgentRequests } from '../agent-requests.mjs'
import { reviewChanged, watchReview, requestReviewFocus, flushReviewDecisions, releaseTurn } from '../agent-review-bus.mjs'
import { EDIT_MODES, turnExplanation, NO_EXPLANATION } from '../agent-edits.mjs'
import { statusLine, chatMeta, chatName, whereLine, memoryLine, historyLine, DELETE_CHAT, DELETE_ALL, UNDO_GONE, READ_ONLY, NEW_CHAT_COPY, MEMORY_COPY } from '../agent-history-text.mjs'
import Icon from './icon'

// Under way (one at a time per person and project), and still to settle (also waiting in the queue).
const ACTIVE = ['starting', 'running', 'applying', 'undoing'], PENDING = ['queued', ...ACTIVE]
const EFFORTS = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']]
const effortName = value => EFFORTS.find(([id]) => id === value)?.[1] ?? ''
const MODEL_KEY = 'litralib-agent-model', EFFORT_KEY = 'litralib-agent-effort'
const remembered = key => { try { return window.localStorage.getItem(key) } catch { return null } }
const remember = (key, value) => { try { window.localStorage.setItem(key, value) } catch {} }
const forget = key => { try { window.localStorage.removeItem(key) } catch {} }
const EMPTY_COPY = {
  mark: 'Ask the agent to edit with you; it changes your files directly, merges with what you type, and marks each change for you to keep or revert',
  ask: 'Ask the agent to edit with you; it suggests each change for you to apply or discard',
  plain: 'Ask the agent to edit with you; it changes your files directly, merges with what you type, and each change can be undone',
}
const STATE = { applied: 'Changed', skipped: 'Not changed', undone: 'Undone', kept: 'Kept', pending: 'Waiting', writing: 'Saving' }

async function call(projectId, path, body) {
  const response = await fetch(`/project/${projectId}/litralib/agent${path}`, {
    method: body ? 'POST' : 'GET', credentials: 'same-origin', signal: AbortSignal.timeout(65000),
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json', 'X-CSRF-Token': getMeta('ol-csrfToken') } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(result.error || 'The agent is unavailable. Retry.')
  return result
}

// A page cursor after the oldest of these turns (or chats: lastAt), for ?before= and ?beforeId=.
const query = params => { const text = new URLSearchParams(Object.entries(params).filter(([, value]) => value != null && value !== '')).toString(); return text ? '?' + text : '' }
const oldestOf = items => items.reduce((oldest, item) => (!oldest || item.at < oldest.at || (item.at === oldest.at && item.id < oldest.id) ? item : oldest), null)
const turnCursor = turns => oldestOf(turns.map(turn => ({ at: turn.createdAt, id: turn.id })))

const lines = (start, end) => (end && end !== start ? `lines ${start}–${end}` : `line ${start}`)
// Where the request pointed: the passage selected in the editor or the PDF, and the comments on it.
function aboutLine(focus) {
  if (!focus) return ''
  const comments = focus.comments ? ` · ${focus.comments} comment${focus.comments === 1 ? '' : 's'}` : ''
  return `About ${focus.path}, ${lines(focus.startLine, focus.endLine)}${focus.source === 'pdf' ? ' (selected in the preview)' : ''}${comments}`
}

// A request made from a comment thread: where the comment is, and what was asked for.
function originLine(origin) {
  if (origin.kind === 'comments') return `From ${origin.count} ${origin.count === 1 ? 'comment' : 'comments'} · ${origin.mode === 'questions' ? 'Ask first' : 'Fix directly'}`
  const where = origin.path ? ` on ${origin.path}${origin.line ? `, line ${origin.line}` : ''}` : ''
  return `From a comment${where} · ${origin.mode === 'fix' ? 'Suggest a fix' : 'Ask'}`
}
const REPLY_NOTE = { failed: 'The reply could not be posted in the comment thread.', gone: 'The comment thread was gone, so nothing was posted there.' }
const DIFF = { '+': ['+ ', 'lt-agent-diff-add'], '-': ['- ', 'lt-agent-diff-del'], ' ': ['  ', ''] }

// The suggested change to one file, as text lines: "- " removed, "+ " added, two spaces unchanged.
function Proposal({ file }) {
  const hunks = Array.isArray(file.diff?.hunks) ? file.diff.hunks : []
  return (
    <div className="lt-agent-diff" role="group" aria-label={`Suggested change to ${file.path}`}>
      <p className="lt-agent-diff-file">{file.path} <span className="lt-agent-delta"><span className="lt-agent-added">+{file.added}</span> <span className="lt-agent-removed">−{file.removed}</span></span></p>
      <pre>
        {hunks.map((hunk, index) => (
          <span key={index}>
            <span className="lt-agent-diff-at">{`Line ${hunk.baseLine}`}</span>
            {(hunk.lines ?? []).map(([kind, text], at) => <span key={at} className={DIFF[kind]?.[1] || undefined}>{(DIFF[kind]?.[0] ?? '  ') + text}</span>)}
          </span>
        ))}
      </pre>
      {file.diff?.more && <p>The rest of the change is not shown here.</p>}
    </div>
  )
}

function useAgentFocus(projectId) {
  const [focus, setFocus] = useState(() => agentFocus(projectId))
  useEffect(() => { setFocus(agentFocus(projectId)); return watchAgentFocus(projectId, () => setFocus(agentFocus(projectId))) }, [projectId])
  return focus
}

// The model and effort a turn runs with: the model the library ran (or the one chosen, while it waits) · the effort.
function turnMeta(turn, choices = []) {
  const chosen = turn.modelChoice && turn.modelChoice !== 'default' ? choices.find(choice => choice.id === turn.modelChoice)?.name : ''
  const model = chosen || turn.model || (turn.modelChoice === 'default' ? 'Admin default' : '')
  return [model, effortName(turn.effort)].filter(Boolean).join(' · ')
}

// Inline review: the undecided places of an applied turn (null: a turn from before marks, or nothing changed).
export function undecidedPlaces(turn) {
  if (turn.status !== 'applied' || !turn.inline) return null
  return turn.files.reduce((sum, file) => sum + (file.review?.undecided ?? 0), 0)
}
const placesLine = count => `${count} ${count === 1 ? 'place' : 'places'} to review: each is marked in the text with Keep and Revert`

// After Ask first: answer the Agent's questions in the threads, then Continue fixes, with the answers included.
function ContinueBatch({ turn }) {
  const [state, setState] = useState(''), projectId = getMeta('ol-project_id')
  const go = async () => {
    setState('busy')
    const error = await sendBatch(projectId, { threadIds: turn.origin.threadIds, mode: 'batch', after: turn.id })
    setState(error || 'sent')
  }
  if (state === 'sent') return <p className="lt-agent-origin" role="status">Sent. The Agent is fixing the comments.</p>
  return (
    <div className="lt-agent-continue">
      <p className="lt-agent-origin">Answer the Agent's questions in the threads, then continue.</p>
      <button type="button" className="lt-agent-continue-button" disabled={state === 'busy'} onClick={go}>Continue</button>
      {state && state !== 'busy' && <p className="lt-agent-origin" role="alert">{state}</p>}
    </div>
  )
}

function Turn({ turn, busy, choices, onUndo, onStop, onOpen, onRemove, onApply, onDiscard, onKeepAll, onKeepFile, onRevertFile }) {
  const working = ACTIVE.includes(turn.status)
  const meta = turnMeta(turn, choices)
  const open = undecidedPlaces(turn)
  const explanation = turnExplanation(turn)
  return (
    <li className="lt-agent-turn">
      <p className="lt-agent-request">{turn.prompt}</p>
      {whereLine(turn.where) && <p className="lt-agent-where">{whereLine(turn.where)}</p>}
      {memoryLine(turn.memory) && <p className="lt-agent-memory">{memoryLine(turn.memory)}</p>}
      {historyLine(turn.history) && <p className="lt-agent-memory">{historyLine(turn.history)}</p>}
      {turn.origin ? <p className="lt-agent-origin">{originLine(turn.origin)}</p> : turn.focus && <p className="lt-agent-about">{aboutLine(turn.focus)}</p>}
      {turn.origin?.kind === 'comments' && turn.origin.mode === 'questions' && turn.status === 'answered' && !turn.continued && <ContinueBatch turn={turn} />}
      <div className="lt-agent-reply">
        {explanation ? (
          <div className="lt-agent-explanation" role="group" aria-label="What the Agent changed and why">
            <p className="lt-agent-explanation-label">What changed and why · the Agent's own account, not independently verified</p>
            {explanation.given ? <p className="lt-agent-answer">{turn.answer}</p> : <p className="lt-agent-answer-none">{NO_EXPLANATION}</p>}
          </div>
        ) : turn.answer && <p className="lt-agent-answer">{turn.answer}</p>}
        <div className="lt-agent-status-row">
          <p className={classNames('lt-agent-status', { 'lt-agent-working': working, 'lt-agent-waiting': turn.status === 'queued', 'lt-agent-failed': ['failed', 'cancelled'].includes(turn.status) })} role="status">
            {working && <span className="lt-agent-dot" aria-hidden="true" />}
            {statusLine(turn)}
          </p>
          {meta && <span className="lt-agent-meta">{meta}</span>}
          {turn.status === 'queued' && <button type="button" className="lt-icon-button" aria-label="Remove from the queue" title="Remove from the queue" disabled={busy} onClick={() => onRemove(turn)}><Icon name="close" size={14} /></button>}
        </div>
        {turn.proposal?.files.map(file => <Proposal key={file.path} file={file} />)}
        {!turn.proposal && turn.files.length > 0 && (
          <ul className="lt-agent-files" aria-label="Files the agent changed">
            {turn.files.map((file, index) => (
              <li key={file.path}>
                <button type="button" className="lt-agent-file" disabled={!file.docId || file.state === 'undone' && file.created} onClick={() => onOpen(file.docId, Boolean(file.review?.undecided))}>
                  <Icon name="file" size={14} /><span>{file.path}</span>
                </button>
                {file.state === 'applied' && <span className="lt-agent-delta"><span className="lt-agent-added">+{file.added}</span> <span className="lt-agent-removed">−{file.removed}</span></span>}
                <span className={classNames('lt-agent-state', 'lt-agent-state-' + file.state)}>{file.created && file.state === 'applied' ? 'New' : STATE[file.state] ?? file.state}</span>
                {file.reason && <p className="lt-agent-reason">{file.reason}</p>}
                {file.created && file.review?.undecided > 0 && (
                  <div className="lt-agent-turn-actions lt-agent-file-review">
                    <button type="button" className="btn btn-secondary btn-sm" aria-label={`Keep the new file ${file.path}`} disabled={busy} onClick={() => onKeepFile(turn, index)}>Keep</button>
                    <button type="button" className="btn btn-secondary btn-sm" aria-label={`Revert the new file ${file.path}`} disabled={busy} onClick={() => onRevertFile(turn, index)}>Revert</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {turn.hidden.length > 0 && <p className="lt-agent-note">Too large for the agent: {turn.hidden.join(', ')}</p>}
        {turn.dropped?.length > 0 && <p className="lt-agent-note">Left out, because a suggested fix changes only the commented file: {turn.dropped.join(', ')}</p>}
        {REPLY_NOTE[turn.reply] && <p className="lt-agent-note">{REPLY_NOTE[turn.reply]}</p>}
        {open > 0 && <p className="lt-agent-note lt-agent-places">{placesLine(open)}</p>}
        {turn.status === 'done' && <p className="lt-agent-note lt-agent-undo-gone">{UNDO_GONE}</p>}
        <div className="lt-agent-turn-actions">
          {turn.status === 'running' && <button type="button" className="btn btn-secondary btn-sm" aria-label="Stop the agent" disabled={busy} onClick={() => onStop(turn)}><Icon name="stop" size={14} /> Stop</button>}
          {turn.status === 'proposed' && <button type="button" className="btn btn-primary btn-sm" aria-label="Apply the suggested change" disabled={busy} onClick={() => onApply(turn)}>Apply</button>}
          {turn.status === 'proposed' && <button type="button" className="btn btn-secondary btn-sm" aria-label="Discard the suggestion" disabled={busy} onClick={() => onDiscard(turn)}>Discard</button>}
          {open > 0 && <button type="button" className="btn btn-secondary btn-sm" aria-label="Keep all of the agent's changes" disabled={busy} onClick={() => onKeepAll(turn)}>Keep all</button>}
          {open > 0 && <button type="button" className="btn btn-secondary btn-sm" aria-label="Revert all of the agent's undecided changes" disabled={busy} onClick={() => onUndo(turn)}>Revert all</button>}
          {turn.status === 'applied' && open !== 0 && <button type="button" className="btn btn-secondary btn-sm" aria-label="Undo the agent's changes" disabled={busy} onClick={() => onUndo(turn)}><Icon name="undo" size={14} /> Undo</button>}
        </div>
      </div>
    </li>
  )
}

// Phones: the section around the cursor of the editor being worked in, read when the Agent pane becomes active.
function useThisSection(projectId, enabled) {
  const { pathInFolder } = useFileTreePathContext()
  const [section, setSection] = useState(null)
  useEffect(() => {
    if (!enabled) { setSection(null); return }
    const found = activeSourceView(projectId)
    const path = found ? pathInFolder(found.docId) : null
    if (!found || !path) { setSection(null); return }
    const text = found.view.state.doc.toString(), around = sectionAround(text, found.view.state.selection.main.head)
    setSection(around ? { ...around, path, text: text.slice(around.from, around.to) } : null)
  }, [enabled, projectId, pathInFolder])
  return section
}

// An inline confirmation (Delete a chat, Delete all): it takes focus and is read out as a small dialog (its question is
// its description); Escape or Cancel closes it and the panel puts focus back on the button that opened it.
function Confirm({ id, name, message, label, busy, onYes, onCancel }) {
  const box = useRef(null)
  useEffect(() => { box.current?.focus() }, [])
  return (
    <div ref={box} className="lt-chat-confirm" role="alertdialog" aria-modal="false" aria-label={name} aria-describedby={id} tabIndex={-1}
      onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onCancel() } }}>
      <p id={id}>{message}</p>
      <div className="lt-agent-turn-actions">
        <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={onYes}>{label}</button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  )
}

// The person's chats in this paper: search (titles, requests and answers), 20 at a time, Rename and Delete on each
// row (inline, so it works on a phone), and Delete all. Mutations go through the panel's act() (one at a time).
function ChatList({ projectId, busy, act, onOpen }) {
  const [text, setText] = useState(''), [q, setQ] = useState('')
  const [page, setPage] = useState(null), [problem, setProblem] = useState(''), [loading, setLoading] = useState(false)
  const [renaming, setRenaming] = useState(null), [confirming, setConfirming] = useState(null)
  const alive = useRef(true), root = useRef(null), refocus = useRef(null)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => { const timer = setTimeout(() => setQ(text.trim()), 300); return () => clearTimeout(timer) }, [text])
  // A cancelled confirmation gives focus back to the Delete button that opened it (rendered again for Delete all).
  useEffect(() => {
    if (confirming !== null || !refocus.current) return
    const opener = refocus.current
    refocus.current = null
    root.current?.querySelector(`[data-opener="${CSS.escape(opener)}"]`)?.focus()
  }, [confirming])
  const ask = id => { setRenaming(null); setConfirming(id) }
  const cancel = () => { refocus.current = confirming; setConfirming(null) }
  const fetchPage = useCallback(before => call(projectId, '/chats' + query({ q, before: before?.at, beforeId: before?.id })), [projectId, q])
  const refresh = useCallback(async () => {
    try { const result = await fetchPage(null); if (alive.current) { setPage({ ...result, search: Boolean(q) }); setProblem('') } }
    catch (error) { if (alive.current) setProblem(error.message) }
  }, [fetchPage, q])
  useEffect(() => { void refresh() }, [refresh])
  const older = async () => {
    if (!page || loading) return
    setLoading(true)
    try {
      if (page.search) {
        const result = await fetchPage(turnCursor(page.groups.flatMap(group => group.turns)))
        const groups = page.groups.map(group => ({ ...group, turns: [...group.turns] }))
        for (const group of result.groups) {
          const found = groups.find(item => item.chat.id === group.chat.id)
          if (found) found.turns.push(...group.turns); else groups.push(group)
        }
        if (alive.current) setPage({ ...page, groups, more: result.more })
      } else {
        const result = await fetchPage(oldestOf(page.chats.map(chat => ({ at: chat.lastAt, id: chat.id }))))
        if (alive.current) setPage({ ...page, chats: [...page.chats, ...result.chats.filter(chat => !page.chats.some(item => item.id === chat.id))], more: result.more })
      }
    } catch (error) { if (alive.current) setProblem(error.message) }
    finally { if (alive.current) setLoading(false) }
  }
  const now = new Date()
  const rename = (chat, title) => act('/rename-chat', { chat: chat.id, title }, () => { setRenaming(null); void refresh() })
  const remove = chat => act('/delete-chat', { chat: chat.id, confirm: true }, () => { setConfirming(null); void refresh() })
  const forgetAll = () => act('/forget', { confirm: true }, () => { setConfirming(null); void refresh() })
  const confirm = (key, message, label, onYes, name) => <Confirm id={'lt-chat-confirm-' + key} name={name} message={message} label={label} busy={busy} onYes={onYes} onCancel={cancel} />
  const rows = page?.search ? page.groups : page?.chats
  return (
    <div className="lt-chats" ref={root}>
      <div className="lt-chats-search">
        <Icon name="search" size={14} />
        <label className="visually-hidden" htmlFor="lt-chats-search">Search your chats</label>
        <input id="lt-chats-search" type="search" maxLength={200} placeholder="Search your chats" value={text}
          onChange={event => setText(event.target.value)} onKeyDown={event => { if (event.key === 'Escape' && text) { event.preventDefault(); setText('') } }} />
      </div>
      {problem && <p className="lt-agent-message" role="alert">{problem}</p>}
      {page && !rows.length && <p className="lt-chats-empty">{page.search ? 'No chat matches your search.' : 'No chats yet. Ask the Agent something to start one.'}</p>}
      {rows?.length > 0 && (
        <ul className="lt-chats-list" aria-label={page.search ? 'Chats that match' : 'Your chats'}>
          {page.search ? rows.map(group => (
            <li key={group.chat.id} className="lt-chat-row">
              <button type="button" className="lt-chat-open" onClick={() => onOpen(group.chat)}><span className="lt-chat-title">{chatName(group.chat)}</span></button>
              {group.turns.length > 0 && (
                <ul className="lt-chat-matches" aria-label={`Requests in ${chatName(group.chat)}`}>
                  {group.turns.map(turn => <li key={turn.id}><button type="button" className="lt-chat-match" onClick={() => onOpen(group.chat)}>{turn.prompt}</button></li>)}
                </ul>
              )}
            </li>
          )) : rows.map(chat => (
            <li key={chat.id} className="lt-chat-row">
              <button type="button" className="lt-chat-open" onClick={() => onOpen(chat)}>
                <span className="lt-chat-title">{chatName(chat)}</span>
                <span className="lt-chat-meta">{chatMeta(chat, now)}</span>
              </button>
              <div className="lt-chat-actions">
                {chat.kind === 'chat' && <button type="button" className="btn btn-secondary btn-sm" aria-label={`Rename ${chatName(chat)}`} disabled={busy} onClick={() => { setConfirming(null); setRenaming({ id: chat.id, value: chat.title }) }}>Rename</button>}
                <button type="button" className="btn btn-secondary btn-sm" aria-label={`Delete ${chatName(chat)}`} data-opener={chat.id} disabled={busy} onClick={() => ask(chat.id)}>Delete</button>
              </div>
              {renaming?.id === chat.id && (
                <form className="lt-chat-rename" onSubmit={event => { event.preventDefault(); if (renaming.value.trim()) void rename(chat, renaming.value) }}>
                  <label className="visually-hidden" htmlFor={'lt-chat-name-' + chat.id}>Chat name</label>
                  <input id={'lt-chat-name-' + chat.id} className="lt-agent-select" maxLength={60} value={renaming.value} autoFocus
                    onChange={event => setRenaming({ id: chat.id, value: event.target.value })} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); setRenaming(null) } }} />
                  <div className="lt-agent-turn-actions">
                    <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !renaming.value.trim()}>Save</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRenaming(null)}>Cancel</button>
                  </div>
                </form>
              )}
              {confirming === chat.id && confirm(chat.id, DELETE_CHAT, 'Delete chat', () => void remove(chat), `Delete ${chatName(chat)}?`)}
            </li>
          ))}
        </ul>
      )}
      <div className="lt-chats-footer">
        {page?.more && <button type="button" className="btn btn-secondary btn-sm" disabled={loading} onClick={() => void older()}>Show older</button>}
        {page && !page.search && rows.length > 0 && (confirming === 'all'
          ? confirm('all', DELETE_ALL, 'Delete all', () => void forgetAll(), 'Delete all your Agent history here?')
          : <button type="button" className="btn btn-link btn-sm lt-chats-forget" data-opener="all" disabled={busy} onClick={() => ask('all')}>Delete all my Agent history here</button>)}
      </div>
    </div>
  )
}

export default function AgentPanel({ active = true, phone = false }) {
  const projectId = getMeta('ol-project_id'), userId = getMeta('ol-user_id')
  const manager = useEditorManagerContext()
  const [turns, setTurns] = useState(null), [access, setAccess] = useState(null)
  const [prompt, setPrompt] = useState(''), [busy, setBusy] = useState(false), [message, setMessage] = useState('')
  const alive = useRef(true), list = useRef(null), reviewed = useRef(null)
  // The chat this tab shows (null: a new one), whether it has older turns than those listed, and the older ones loaded.
  // chatId: the tab's own chat (undefined until the first read, which starts at the person's current chat); it changes
  // only when the person opens a chat, starts a new one or sends in a new chat here, never because another tab did.
  const [chat, setChat] = useState(null), [more, setMore] = useState(false), [earlier, setEarlier] = useState({ turns: [], more: null })
  const chatId = useRef(undefined)
  // 'chat' (the current chat), 'list' (Chats), or a read-only pseudo-chat being read ({ chat, turns, more }).
  const [view, setView] = useState('chat'), [viewing, setViewing] = useState(null)
  const focus = useAgentFocus(projectId)
  // A request another panel prepared (Argument's "Draft from these points"): into the composer of the chat, beside
  // anything already typed. Nothing is sent until the author presses Send.
  useEffect(() => {
    const take = () => {
      const text = takePrepared(projectId)
      if (!text) return
      setPrompt(current => mergePrepared(current, text)); setView('chat'); setViewing(null)
      setTimeout(() => document.getElementById('lt-agent-prompt')?.focus(), 0)
    }
    take()
    return watchPrepared(projectId, take)
  }, [projectId])
  const section = useThisSection(projectId, phone && active && !focus)
  const [skipSection, setSkipSection] = useState(false)
  useEffect(() => { setSkipSection(false) }, [section?.from, section?.path])
  const aboutSection = !focus && section && !skipSection ? section : null
  const { logEntries } = useDetachCompileContext()
  const compileErrors = logEntries?.errors?.length || 0
  const working = (turns ?? []).some(turn => ACTIVE.includes(turn.status))
  const pending = (turns ?? []).some(turn => PENDING.includes(turn.status))
  const waiting = (turns ?? []).filter(turn => turn.status === 'queued').length
  const writer = access?.writer ?? null
  const [modelChoice, setModelChoice] = useState(null), [effort, setEffort] = useState(null)
  // "When the Agent edits" as Writer's server has it (null: not read yet, or it could not be read).
  const [edits, setEdits] = useState(null)
  // The gear in the Agent's bar shows "When the Agent edits" (a setting for all projects, rarely changed), so it does not
  // take a row of a short card every time.
  const [showSettings, setShowSettings] = useState(false)
  // The remembered model and effort, kept only while they are still offered.
  useEffect(() => {
    if (!writer?.canChoose) return
    const offered = id => Boolean(writer.choices?.some(choice => choice.id === id && choice.available))
    const savedModel = remembered(MODEL_KEY), savedEffort = remembered(EFFORT_KEY)
    if (savedModel && !offered(savedModel)) forget(MODEL_KEY)
    if (savedEffort && !effortName(savedEffort)) forget(EFFORT_KEY)
    setModelChoice(current => current && offered(current) ? current : savedModel && offered(savedModel) ? savedModel : 'default')
    setEffort(current => current ?? (effortName(savedEffort) ? savedEffort : effortName(writer.defaults?.effort) ? writer.defaults.effort : 'medium'))
  }, [writer])
  const load = useCallback(async () => {
    try {
      const asked = chatId.current
      const result = await call(projectId, asked === undefined ? '' : query({ chat: asked ?? 'new' }))
      // The tab moved to another chat while this was read: a newer read follows.
      if (!alive.current || chatId.current !== asked) return
      // Another chat (the first read, or the one shown was deleted): its older turns are not loaded yet.
      if (asked !== (result.chat?.id ?? null)) setEarlier({ turns: [], more: null })
      chatId.current = result.chat?.id ?? null
      setChat(result.chat ?? null); setMore(Boolean(result.more))
      setTurns([...result.turns].reverse()); setAccess(result.access); publishAgentAccess(projectId, result.access)
      setEdits(result.settings?.edits ?? null)
      // A turn applied or undone, or places decided: the editor reloads its marks.
      const signature = result.turns.map(turn => `${turn.id}:${turn.status}:${undecidedPlaces(turn) ?? ''}`).join(',')
      if (reviewed.current !== null && reviewed.current !== signature) reviewChanged(projectId, 'agent-panel')
      reviewed.current = signature
    } catch (error) { if (alive.current) { setTurns(current => current ?? []); setMessage(error.message) } }
  }, [projectId])

  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  // Load on mount, not only when the tab opens: a turn still running after a reload must keep being followed.
  useEffect(() => { if (turns === null) void load() }, [turns, load])
  // A reply box asked the Agent (comment-agent.jsx): its request is listed here at once.
  useEffect(() => watchAgentRequests(projectId, () => { void load() }), [projectId, load])
  // Keep or Revert in the editor: the counts here follow.
  useEffect(() => watchReview(projectId, () => { void load() }, 'agent-panel'), [projectId, load])
  // While a turn of yours runs or waits, poll it and let its saves through without the external-update notice.
  useEffect(() => {
    if (!pending) return
    expectAgentUpdates(projectId, userId, 15000)
    const timer = setInterval(() => { expectAgentUpdates(projectId, userId, 15000); void load() }, 2500)
    return () => { clearInterval(timer); expectAgentUpdates(projectId, userId, 8000) }
  }, [pending, projectId, userId, load])
  useEffect(() => { if (active && view === 'chat' && list.current) list.current.scrollTop = list.current.scrollHeight }, [active, view, turns?.length])

  // A read-only pseudo-chat ("Earlier requests", "From comments"), newest 20 first; before: its next page.
  const readChat = useCallback(async (shown, before) => {
    const result = await call(projectId, '/chat' + query({ chat: shown.id, before: before?.at, beforeId: before?.id }))
    return { chat: result.chat, turns: [...result.turns].reverse(), more: result.more }
  }, [projectId])
  const refreshViewing = async () => {
    if (!viewing) return
    try { const fresh = await readChat(viewing.chat); if (alive.current) setViewing(current => (current && current.chat.id === fresh.chat.id ? fresh : current)) } catch (error) { if (alive.current) setMessage(error.message) }
  }
  const act = async (path, body, after) => {
    if (busy) return
    setBusy(true); setMessage('')
    try {
      if (path === '/undo' || path === '/apply') expectAgentUpdates(projectId, userId, 30000)
      if (path === '/start' || path === '/undo') await flushEdits(projectId)
      // Keep / Revert clicked in the editor and not yet sent go first.
      if (['/undo', '/decide', '/revert-file'].includes(path)) await flushReviewDecisions(projectId)
      if (path === '/undo') releaseTurn(projectId, body.turnId)
      const result = await call(projectId, path, body)
      after?.(result)
      await load()
      await refreshViewing()
      // The turn may be outside the listed chat, so the editor's marks are told directly.
      reviewChanged(projectId, 'agent-panel')
    } catch (error) { setMessage(error.message) }
    finally { if (alive.current) setBusy(false) }
  }
  // New chat: the current chat becomes an empty one (stored with its first request).
  const newChat = () => act('/open-chat', { chat: null }, () => { chatId.current = null; setView('chat'); setViewing(null); setEarlier({ turns: [], more: null }) })
  const openList = () => { setMessage(''); setView('list'); setViewing(null) }
  // A chat from the list: a real one becomes the current chat; a pseudo-chat is read where it is.
  const openChat = async shown => {
    if (shown.kind === 'chat') { await act('/open-chat', { chat: shown.id }, result => { if (chatId.current !== (result.chat?.id ?? null)) setEarlier({ turns: [], more: null }); chatId.current = result.chat?.id ?? null; setView('chat'); setViewing(null) }); return }
    setMessage('')
    try { const read = await readChat(shown); if (alive.current) { setViewing(read); setView('read') } } catch (error) { setMessage(error.message) }
  }
  const showEarlier = async () => {
    setMessage('')
    try {
      if (view === 'read' && viewing) {
        const page = await readChat(viewing.chat, turnCursor(viewing.turns))
        if (alive.current) setViewing(current => ({ ...current, turns: [...page.turns, ...current.turns.filter(turn => !page.turns.some(item => item.id === turn.id))], more: page.more }))
        return
      }
      if (!chat) return
      const mine = [...earlier.turns, ...(turns ?? []).filter(turn => turn.chat === chat.id)]
      const page = await readChat(chat, turnCursor(mine))
      if (alive.current) setEarlier(current => ({ turns: [...page.turns, ...current.turns.filter(turn => !page.turns.some(item => item.id === turn.id))], more: page.more }))
    } catch (error) { if (alive.current) setMessage(error.message) }
  }
  // send(): what the person typed; send(text, passage): a quick request (agent-quick.mjs), which leaves the typed text
  // alone; passage false sends neither the selection nor this section (Fix compile errors: the errors say where).
  const send = (text, passage = true) => {
    const quick = typeof text === 'string'
    const request = (quick ? text : prompt).trim()
    if (!request) return
    expectAgentUpdates(projectId, userId, 15000)
    const pointed = !passage ? undefined : focus ? { source: focus.source, path: focus.path, line: focus.line, text: focus.text, ...(focus.source === 'editor' ? { from: focus.from, to: focus.to } : {}) }
      : aboutSection ? { source: 'editor', path: aboutSection.path, line: aboutSection.line, from: aboutSection.from, to: aboutSection.to, text: aboutSection.text } : undefined
    const chosen = writer?.canChoose ? { modelChoice: modelChoice ?? 'default', effort: effort ?? writer.defaults?.effort ?? 'medium' } : {}
    // The last compile's messages at the moment of sending (undefined until the first compile in this browser).
    const compile = logEntries ? { entries: (logEntries.all ?? []).slice(0, 200).map(({ level, file, line, message }) => ({ level, file, line, message })) } : null
    // The chat this tab shows (null: a new chat, which the server creates with this request; the tab then shows it).
    const shownChat = chatId.current === undefined ? chat?.id ?? null : chatId.current
    void act('/start', { prompt: request, chat: shownChat, ...(pointed ? { focus: pointed } : {}), ...chosen, compile, ...(phone ? { review: true } : {}) }, result => {
      if (!quick) setPrompt('')
      if (typeof result.turn?.chat === 'string' && chatId.current === shownChat) chatId.current = result.turn.chat
    })
  }
  const blocked = access && !access.allowed
  // One-tap requests: on the selected passage, or the last compile's errors.
  const quick = quickRequests({ focus, compileErrors })
  // The current chat (older turns first), running first, then the requests waiting their turn (oldest first).
  const listed = turns ? [...earlier.turns.filter(turn => !turns.some(item => item.id === turn.id)), ...turns] : null
  const shown = view === 'read' ? viewing?.turns ?? [] : listed ? [...listed.filter(turn => turn.status !== 'queued'), ...listed.filter(turn => turn.status === 'queued')] : null
  const olderToShow = view === 'read' ? Boolean(viewing?.more) : Boolean(chat) && (earlier.more ?? more)
  const actions = {
    onUndo: turn => act('/undo', { turnId: turn.id }), onStop: turn => act('/cancel', { turnId: turn.id }),
    onRemove: turn => act('/dequeue', { turnId: turn.id }),
    onApply: turn => act('/apply', { turnId: turn.id }), onDiscard: turn => act('/discard', { turnId: turn.id }),
    onKeepAll: turn => act('/decide', { turnId: turn.id, all: 'kept' }),
    onKeepFile: (turn, file) => act('/decide', { turnId: turn.id, file, decisions: [[0, 'kept']] }),
    onRevertFile: (turn, file) => act('/revert-file', { turnId: turn.id, file }),
    onOpen: (docId, review) => { if (review) { requestReviewFocus(projectId, docId); reviewChanged(projectId, 'agent-panel') } manager.openDocWithId(docId) },
  }
  const title = view === 'list' ? 'Chats' : view === 'read' ? chatName(viewing?.chat) : chatName(chat)

  return (
    <div className={classNames('lt-agent', { 'lt-agent-phone': phone })}>
      <div className="lt-agent-bar">
        {view === 'chat'
          ? <button type="button" className="lt-agent-bar-button" aria-label="Your chats in this paper" title="Chats" onClick={openList}><Icon name="forum" size={16} /><span>Chats</span></button>
          : <button type="button" className="lt-agent-bar-button" aria-label={view === 'list' ? 'Back to the chat' : 'Back to your chats'} title="Back" onClick={() => (view === 'list' ? setView('chat') : openList())}><Icon name="back" size={16} /><span>Back</span></button>}
        <span className="lt-agent-bar-title" title={title}>{title}</span>
        {!phone && edits && view === 'chat' && <button type="button" className={classNames('lt-agent-bar-button', { active: showSettings })} aria-label="Agent settings" title="Agent settings" aria-expanded={showSettings} aria-controls="lt-agent-settings" onClick={() => setShowSettings(open => !open)}><Icon name="settings" size={16} /></button>}
        <button type="button" className="lt-agent-bar-button" aria-label="Start a new chat" title="New chat" disabled={busy || (view === 'chat' && !chat)} onClick={() => void newChat()}><Icon name="plus" size={16} /><span>New chat</span></button>
      </div>
      {view === 'list' ? <ChatList projectId={projectId} busy={busy} act={act} onOpen={shown => void openChat(shown)} /> : shown?.length ? (
        <ol className="lt-agent-turns" ref={list}>
          {olderToShow && <li className="lt-agent-older"><button type="button" className="btn btn-secondary btn-sm" onClick={() => void showEarlier()}>Show earlier requests</button></li>}
          {shown.map(turn => <Turn key={turn.id} turn={turn} busy={busy} choices={writer?.choices} {...actions} />)}
        </ol>
      ) : (
        <div className="lt-empty">
          <Icon name="smart_toy" size={16} />
          <p className="lt-empty-title">{view === 'read' ? chatName(viewing?.chat) : 'Agent'}</p>
          <p className="lt-empty-copy">{view === 'read' ? 'Nothing here any more.' : EMPTY_COPY[!phone && edits ? edits : 'mark']}</p>
          {view === 'chat' && !chat && turns !== null && <p className="lt-empty-copy">{NEW_CHAT_COPY}{access?.memory ? ' ' + MEMORY_COPY : ''}</p>}
        </div>
      )}
      {view === 'list' ? (message && <p className="lt-agent-message lt-agent-list-message" role="alert">{message}</p>) : view === 'read' ? (
        <div className="lt-agent-composer lt-agent-readonly">
          {message && <p className="lt-agent-message" role="alert">{message}</p>}
          <p className="lt-agent-note">{READ_ONLY[viewing?.chat?.kind] ?? ''}</p>
          <div className="lt-agent-composer-row"><span /><button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void newChat()}><Icon name="plus" size={14} /> New chat</button></div>
        </div>
      ) : (
      <form className="lt-agent-composer" onSubmit={event => { event.preventDefault(); send() }}>
        {message && <p className="lt-agent-message" role="alert">{message}</p>}
        {blocked ? (
          <p className="lt-agent-note">{access.unavailable ? 'LitraLib is unavailable, so the agent cannot run right now.' : 'The agent is available to LitraLib accounts that can ask Pi (Admin and Editor Pro).'}</p>
        ) : (
          <>
            {(focus || aboutSection || compileErrors > 0) && (
              <div className="lt-agent-context">
                {focus && (
                  <div className="lt-agent-focus" title={focus.text.length > 300 ? focus.text.slice(0, 300) + '…' : focus.text}>
                    <Icon name="quote" size={14} />
                    <span>{focus.source === 'pdf' ? 'PDF selection' : 'Selection'} · {focus.path}, {lines(focus.line, focus.endLine)}</span>
                    <button type="button" className="lt-icon-button" aria-label="Don't send the selection" title="Don't send the selection" onClick={() => clearAgentFocus(projectId)}><Icon name="close" size={14} /></button>
                  </div>
                )}
                {aboutSection && (
                  <div className="lt-agent-focus lt-agent-section">
                    <Icon name="quote" size={14} />
                    <span>This section · {aboutSection.title}, {lines(aboutSection.line, aboutSection.endLine)}</span>
                    <button type="button" className="lt-icon-button" aria-label="Don't send this section" title="Don't send this section" onClick={() => setSkipSection(true)}><Icon name="close" size={14} /></button>
                  </div>
                )}
                {compileErrors > 0 && (
                  <span className="lt-agent-compile" title="The messages of your last compile go with the request">+ {compileErrors} compile {compileErrors === 1 ? 'error' : 'errors'}</span>
                )}
              </div>
            )}
            {writer?.canChoose ? (
              <div className="lt-agent-options">
                <select className="lt-agent-select" aria-label="Model" value={modelChoice ?? 'default'}
                  onChange={event => { setModelChoice(event.target.value); remember(MODEL_KEY, event.target.value) }}>
                  {(writer.choices ?? []).map(choice => (
                    <option key={choice.id} value={choice.id} disabled={!choice.available} title={choice.reason || undefined}>{choice.name}{choice.available ? '' : ' (unavailable)'}</option>
                  ))}
                </select>
                <div className="lt-agent-effort" role="group" aria-label="Effort">
                  {EFFORTS.map(([id, name]) => (
                    <button key={id} type="button" className={classNames('lt-agent-effort-option', { active: effort === id })} aria-pressed={effort === id}
                      onClick={() => { setEffort(id); remember(EFFORT_KEY, id) }}>{name}</button>
                  ))}
                </div>
              </div>
            ) : writer?.defaults ? (
              <p className="lt-agent-note">Model: {writer.defaults.name} · {effortName(writer.defaults.effort)}</p>
            ) : null}
            {!phone && edits && showSettings && (
              <div className="lt-agent-edits" id="lt-agent-settings">
                <label htmlFor="lt-agent-edits">When the Agent edits</label>
                <select id="lt-agent-edits" className="lt-agent-select" value={edits} disabled={busy}
                  onChange={event => { const chosen = event.target.value; void act('/settings', { edits: chosen }, result => setEdits(result.settings?.edits ?? chosen)) }}>
                  {EDIT_MODES.map(mode => <option key={mode.id} value={mode.id}>{mode.name}</option>)}
                </select>
              </div>
            )}
            {quick.length > 0 && (
              <div className="lt-agent-quick" role="group" aria-label="Quick requests">
                {quick.map(item => <button key={item.id} type="button" className="lt-agent-quick-chip" disabled={busy} title={item.request} onClick={() => send(item.request, item.passage)}>{item.label}</button>)}
              </div>
            )}
            <label className="visually-hidden" htmlFor="lt-agent-prompt">Ask the agent</label>
            <textarea id="lt-agent-prompt" className="lt-agent-input" rows={3} maxLength={6000} value={prompt} disabled={busy}
              placeholder={working ? 'Queue another request…' : focus ? 'Ask about the selection, e.g. “Tighten this”' : 'Ask the agent to edit, e.g. “Tighten the introduction”'}
              onChange={event => setPrompt(event.target.value)}
              onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send() } }} />
            <div className="lt-agent-composer-row">
              <span className="lt-agent-allowance">{access && access.limit ? `${access.remaining} of ${access.limit} Pi requests left this week${waiting ? ` · ${waiting} queued` : ''}` : ''}</span>
              {waiting >= 2 && <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => act('/clear', {})}>Clear queue</button>}
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !prompt.trim()}><Icon name="send" size={14} /> {working ? 'Queue' : 'Send'}</button>
            </div>
          </>
        )}
      </form>
      )}
    </div>
  )
}

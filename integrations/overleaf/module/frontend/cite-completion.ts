// SPDX-License-Identifier: AGPL-3.0-only
// \cite{ completion from the whole LitraLib library. Typing two or more characters inside \cite{…} suggests library
// papers (after the paper's own keys). Choosing one inserts its key as an ordinary edit and, on the server, adds the
// entry to the paper's .bib (or links the matching one) and records the link; collaborators see the .bib change live.
// Offered only to people who can edit; read-only editors keep the native completions.
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete'
import getMeta from '@/utils/meta'
import { citeQueryAt, firstAuthor } from '../references/cite-context.mjs'

type Paper = { id: string; title: string; authors: string; year: string; key: string; inProject: boolean }
const cache = new Map<string, Promise<Paper[]>>()
const projectId = () => getMeta('ol-project_id') as string

async function post(path: string, body: unknown, signal?: AbortSignal) {
  const response = await fetch(`/project/${projectId()}/litralib/references/${path}`, {
    method: 'POST', credentials: 'same-origin', signal,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-CSRF-Token': getMeta('ol-csrfToken') as string },
    body: JSON.stringify(body),
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(result.error || 'The library is unavailable.')
  return result
}
function suggestions(query: string): Promise<Paper[]> {
  const key = query.toLowerCase()
  if (!cache.has(key)) {
    const pending = post('complete', { search: query }, AbortSignal.timeout(8000)).then(result => Array.isArray(result.papers) ? result.papers : [])
    pending.catch(() => cache.delete(key))
    cache.set(key, pending)
    if (cache.size > 100) cache.delete(cache.keys().next().value as string)
  }
  return cache.get(key)!
}

let statusTimer: ReturnType<typeof setTimeout> | undefined
function announce(text: string) {
  let node = document.getElementById('litralib-cite-status')
  if (!node) {
    node = document.createElement('div'); node.id = 'litralib-cite-status'; node.setAttribute('role', 'status')
    Object.assign(node.style, { position: 'fixed', left: '16px', bottom: '16px', zIndex: '1000', maxWidth: 'min(480px, calc(100vw - 32px))', padding: '10px 14px', borderRadius: '8px', background: 'var(--bg-dark-primary, #1b222c)', color: '#fff', font: '14px/1.4 system-ui, sans-serif', boxShadow: '0 4px 16px rgba(0,0,0,.25)' })
    document.body.append(node)
  }
  node.textContent = text; node.hidden = false
  clearTimeout(statusTimer); statusTimer = setTimeout(() => { if (node) node.hidden = true }, 8000)
}

// Put the server's key in place of the suggested one if the bibliography changed in between (rare).
function replaceKey(view: EditorView, near: number, before: string, after: string) {
  const doc = view.state.doc, start = Math.max(0, near - 400), text = doc.sliceString(start, Math.min(doc.length, near + 400))
  const pattern = new RegExp(`(?<=[{,\\s])${before.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[,}\\s])`, 'g')
  let best = -1
  for (const match of text.matchAll(pattern)) if (best < 0 || Math.abs(start + match.index! - near) < Math.abs(start + best - near)) best = match.index!
  if (best >= 0) view.dispatch({ changes: { from: start + best, to: start + best + before.length, insert: after }, userEvent: 'input.complete' })
}

function choose(paper: Paper) {
  return (view: EditorView, _completion: Completion, from: number, to: number) => {
    view.dispatch({ changes: { from, to, insert: paper.key }, selection: { anchor: from + paper.key.length }, userEvent: 'input.complete' })
    if (paper.inProject) return
    announce(`Adding ${paper.key} to the bibliography…`)
    post('add', { paperId: paper.id }).then(result => {
      cache.clear()
      if (result.key && result.key !== paper.key) replaceKey(view, from, paper.key, result.key)
      const key = result.key || paper.key
      announce(result.added === false ? `${key} is already in ${result.path}; linked to the library.`
        : result.created ? `Added ${key} to the new ${result.path}.${result.needsBibliography ? ` Add \\bibliography{${String(result.path).replace(/\.bib$/, '')}} to print it.` : ''}`
        : `Added ${key} to ${result.path}. History shows the addition.`)
    }, error => announce(`${paper.key} is in your text, but it could not be added to the bibliography: ${error.message} Add it from Sources.`))
  }
}

async function source(context: CompletionContext): Promise<CompletionResult | null> {
  if (context.state.readOnly) return null
  const line = context.state.doc.lineAt(context.pos)
  const found = citeQueryAt(line.text.slice(Math.max(0, context.pos - line.from - 400), context.pos - line.from))
  if (!found || found.query.trim().length < 2) return null
  await new Promise(resolve => setTimeout(resolve, context.explicit ? 0 : 250))
  if (context.aborted) return null
  let papers: Paper[]
  try { papers = await suggestions(found.query.trim()) } catch { return null }
  if (context.aborted) return null
  const typed = found.query.toLowerCase()
  const options: Completion[] = papers
    // The native completions already list the paper's own keys that match what was typed.
    .filter(paper => !(paper.inProject && paper.key.toLowerCase().startsWith(typed)))
    .map(paper => ({
      label: paper.key, type: 'library', boost: -1,
      detail: [firstAuthor(paper.authors), paper.year].filter(Boolean).join(' ') + (paper.inProject ? ' · in project' : ' · from LitraLib'),
      info: paper.title,
      apply: choose(paper),
    }))
  return options.length ? { from: context.pos - found.query.length, options, filter: false } : null
}

export function extension() {
  return [
    EditorState.languageData.of(() => [{ autocomplete: source }]),
    EditorView.baseTheme({ '.ol-cm-completion-library .ol-cm-completionType': { opacity: 0.8 } }),
  ]
}

// SPDX-License-Identifier: AGPL-3.0-only
// The citation card on the PDF (after Lattice's src/pdf/pdf-citation-hover.tsx, Apache-2.0, pin c8c1908; rewritten
// here). A citation link in the compiled PDF is a hyperref link to "#cite.KEY" (biblatex: "#cite.0@KEY"). Hovering it
// previews the reference; clicking pins the card above the link instead of jumping; Ctrl/Cmd-click (or "Go to
// reference list") jumps as before. The entry comes from the paper's own .bib files or \bibitem, read by Writer's
// source index. Everything is rendered as text, never HTML.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import getMeta from '@/utils/meta'
import { sourceBridge } from '../source-registry'
import { bibliographyFields } from '../bibliography-fields'
import useLibraryHome from './library-home'
import Icon from './icon'

const LINK = '.annotationLayer a[href^="#cite."]'
const HOVER_MS = 250, LEAVE_MS = 200, GAP = 8

export function citationKey(href) {
  if (!href?.startsWith('#cite.')) return null
  let key
  try { key = decodeURIComponent(href.slice(6)) } catch { key = href.slice(6) }
  key = key.replace(/^\d+@/, '')
  return key && key.length <= 256 ? key : null
}

const ACCENTS = { '"': '\u0308', "'": '\u0301', '`': '\u0300', '^': '\u0302', '~': '\u0303', '=': '\u0304', '.': '\u0307', u: '\u0306', v: '\u030C', H: '\u030B', c: '\u0327', k: '\u0328', r: '\u030A' }

// TeX to plain text, enough for a reference card: groups, a few font commands, ties, dashes, escaped specials.
export function plainTeX(value = '') {
  return value
    .replace(/\\(La)?TeX\b\s*/g, (_, la) => (la ? 'LaTeX' : 'TeX')).replace(/\\BibTeX\b\s*/g, 'BibTeX')
    .replace(/\\(?:emph|textit|textbf|textsc|textrm|textsf|texttt|mathrm|mathit|mbox|url|href\{[^}]*\})\s*/g, '')
    .replace(/\\(["'`^~=.uvHckr])\s*\{?\\?([A-Za-z])\}?/g, (_, accent, letter) => letter + (ACCENTS[accent] || ''))
    .replace(/\\(?:ss)\b/g, 'ss').replace(/\\([&%$#_{}])/g, '$1')
    .replace(/[{}]/g, '').replace(/~/g, ' ').replace(/---/g, '—').replace(/--/g, '–')
    .replace(/\\[A-Za-z]+\s*/g, '').replace(/\s+/g, ' ').trim().normalize('NFC')
}

export function authorList(value = '') {
  return value.split(/\s+and\s+/i).map(name => plainTeX(name)).filter(Boolean)
    .map(name => (/,/.test(name) ? name.split(',').slice(1).join(' ').trim() + ' ' + name.split(',')[0].trim() : name).trim())
}

// One bibliography entry starting at "@" in its file: the fields we show.
export function bibEntryFields(text, offset) {
  const open = text.slice(offset, offset + 256).search(/[({]/)
  if (open < 0) return null
  let depth = 0, end = -1
  for (let at = offset + open; at < text.length && at < offset + 200_000; at++) {
    const char = text[at]
    if (char === '\\') { at++; continue }
    if (char === '{' || char === '(') depth++
    else if ((char === '}' || char === ')') && --depth === 0) { end = at; break }
  }
  if (end < 0) return null
  const values = new Map([...bibliographyFields(text.slice(offset + open + 1, end)).values].map(([name, field]) => [name.toLowerCase(), field.value]))
  const get = name => values.get(name)
  return {
    title: plainTeX(get('title')), authors: authorList(get('author') || get('editor')), year: plainTeX(get('year') || get('date')?.slice(0, 4)),
    venue: plainTeX(get('journal') || get('journaltitle') || get('booktitle') || get('publisher') || get('school') || get('institution') || (get('archiveprefix') && get('eprint') ? get('archiveprefix') : '')),
    doi: plainTeX(get('doi')), url: (get('url') || '').trim(), eprint: /arxiv/i.test(get('archiveprefix') || get('eprinttype') || '') ? plainTeX(get('eprint')) : '',
  }
}

export function paperLink(key, fields, home) {
  const library = /^ll([0-9a-f]{32})$/.exec(key)
  if (library && home) { const h = library[1]; return { href: `${home}#paper=${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`, label: 'Open in LitraLib' } }
  if (fields?.doi) return { href: 'https://doi.org/' + encodeURI(fields.doi.replace(/^https?:\/\/(dx\.)?doi\.org\//, '')), label: 'Open paper' }
  if (fields?.eprint) return { href: 'https://arxiv.org/abs/' + encodeURIComponent(fields.eprint), label: 'Open paper' }
  if (/^https?:\/\//i.test(fields?.url || '')) return { href: fields.url, label: 'Open paper' }
  return null
}

async function lookUp(projectId, key) {
  const session = sourceBridge(projectId)?.session
  if (!session) return { state: 'unavailable' }
  // The cached index: a preview must not re-read the whole project on every hover (that made it slow).
  const result = await (session.peek ? session.peek({ kind: 'citation', key }) : session.resolve({ kind: 'citation', key }))
  const entry = result.entries[0]
  if (!entry) return { state: 'missing' }
  const fields = entry.inline
    ? { title: plainTeX(entry.inline.title || ''), authors: (entry.inline.authors || []).map(plainTeX), year: entry.inline.year || '', venue: plainTeX(entry.inline.venue || '') }
    : bibEntryFields(entry.text, entry.offset) || { title: plainTeX(entry.title), authors: [], year: '', venue: '' }
  return { state: 'found', entry, fields, count: result.entries.length, session }
}

export default function PdfCitationCard({ host }) {
  const projectId = getMeta('ol-project_id'), home = useLibraryHome()
  const [card, setCard] = useState(null) // { key, anchor, pinned, data }
  const [position, setPosition] = useState(null), [copied, setCopied] = useState(false), [message, setMessage] = useState('')
  const ref = useRef(null), timers = useRef({}), bypass = useRef(false), current = useRef(null)
  current.current = card

  const close = useCallback((restoreFocus = false) => {
    clearTimeout(timers.current.show); clearTimeout(timers.current.hide)
    const anchor = current.current?.anchor
    setCard(null); setPosition(null); setCopied(false); setMessage('')
    if (restoreFocus) anchor?.focus?.()
  }, [])

  const open = useCallback((anchor, pinned) => {
    const key = citationKey(anchor.getAttribute('href'))
    if (!key) return
    clearTimeout(timers.current.hide)
    const same = current.current?.anchor === anchor
    setCard(previous => ({ key, anchor, pinned: pinned || (same && previous?.pinned), data: same ? previous.data : null }))
    if (same && current.current?.data) return
    setPosition(null); setCopied(false); setMessage('')
    lookUp(projectId, key).then(data => setCard(previous => (previous?.anchor === anchor ? { ...previous, data } : previous)))
      .catch(() => setCard(previous => (previous?.anchor === anchor ? { ...previous, data: { state: 'unavailable' } } : previous)))
  }, [projectId])

  // Listen on the Preview card before pdf.js does: a plain click on a citation pins the card instead of jumping.
  useEffect(() => {
    const root = host.current
    if (!root) return
    const linkOf = target => target instanceof Element ? target.closest(LINK) : null
    const onClick = event => {
      const anchor = linkOf(event.target)
      if (!anchor) return
      if (bypass.current) { bypass.current = false; return }
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return
      event.preventDefault(); event.stopPropagation(); event.stopImmediatePropagation()
      open(anchor, true)
    }
    const onOver = event => {
      sourceBridge(projectId)?.session?.warm?.()
      const anchor = linkOf(event.target)
      if (!anchor || current.current?.pinned) return
      clearTimeout(timers.current.hide); clearTimeout(timers.current.show)
      timers.current.show = setTimeout(() => open(anchor, false), HOVER_MS)
    }
    const onOut = event => {
      if (!linkOf(event.target)) return
      clearTimeout(timers.current.show)
      if (current.current && !current.current.pinned) timers.current.hide = setTimeout(() => { if (!current.current?.pinned && !ref.current?.matches(':hover')) close() }, LEAVE_MS)
    }
    const onFocus = event => { const anchor = linkOf(event.target); if (anchor && !current.current?.pinned) open(anchor, false) }
    const onScroll = () => { if (current.current) close() }
    root.addEventListener('click', onClick, true)
    root.addEventListener('pointerover', onOver, true)
    root.addEventListener('pointerout', onOut, true)
    root.addEventListener('focusin', onFocus, true)
    root.addEventListener('scroll', onScroll, true)
    root.addEventListener('wheel', onScroll, { capture: true, passive: true })
    return () => {
      root.removeEventListener('click', onClick, true); root.removeEventListener('pointerover', onOver, true)
      root.removeEventListener('pointerout', onOut, true); root.removeEventListener('focusin', onFocus, true)
      root.removeEventListener('scroll', onScroll, true); root.removeEventListener('wheel', onScroll, true)
      clearTimeout(timers.current.show); clearTimeout(timers.current.hide)
    }
  }, [host, open, close])

  // Escape, a click elsewhere, a resize, or a new PDF (the link leaves the page) close it.
  useEffect(() => {
    if (!card) return
    const onKey = event => { if (event.key === 'Escape') { event.stopPropagation(); close(true) } }
    const onDown = event => { if (!ref.current?.contains(event.target) && !event.target?.closest?.(LINK)) close() }
    const onResize = () => close()
    document.addEventListener('keydown', onKey, true); document.addEventListener('pointerdown', onDown, true); window.addEventListener('resize', onResize)
    const gone = setInterval(() => { if (!card.anchor.isConnected) close() }, 500)
    return () => { document.removeEventListener('keydown', onKey, true); document.removeEventListener('pointerdown', onDown, true); window.removeEventListener('resize', onResize); clearInterval(gone) }
  }, [card, close])

  // Above the link, 8px away (anchored by its bottom edge, so a late font or a longer entry grows it upward); below
  // when there is no room; kept 8px inside the window. Re-placed whenever the card's size changes.
  const place = useCallback(() => {
    const now = current.current
    if (!now || !ref.current) return
    const link = now.anchor.getBoundingClientRect(), box = ref.current.getBoundingClientRect()
    const left = Math.round(Math.max(GAP, Math.min(link.left + link.width / 2 - box.width / 2, window.innerWidth - GAP - box.width)))
    const next = link.top - GAP - box.height >= GAP
      ? { side: 'above', left, bottom: Math.round(window.innerHeight - link.top + GAP) }
      : { side: 'below', left, top: Math.round(Math.max(GAP, Math.min(link.bottom + GAP, window.innerHeight - GAP - box.height))) }
    setPosition(previous => (previous && previous.side === next.side && previous.left === next.left && previous.top === next.top && previous.bottom === next.bottom ? previous : next))
  }, [])
  useLayoutEffect(() => { place() }, [card, place])
  useEffect(() => {
    if (!card || !ref.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => place())
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [card?.anchor, place])

  useEffect(() => { if (card?.pinned && card.data && ref.current) ref.current.focus({ preventScroll: true }) }, [card?.pinned, card?.data])

  const windowRoot = host.current?.closest('.lt-window') || document.body
  if (!card) return null
  const { key, data } = card, fields = data?.fields, link = data?.state === 'found' ? paperLink(key, fields, home) : null
  const jump = () => { const anchor = card.anchor; close(); bypass.current = true; anchor.click() }
  const copy = () => navigator.clipboard.writeText(key).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }).catch(() => setMessage('Copying needs clipboard access.'))
  const showSource = () => { const { session, entry } = data; close(); void session.navigate({ kind: 'citation', key }, entry, () => true).catch(error => console.warn(error)) }
  const authors = fields?.authors?.length ? fields.authors.slice(0, 3).join(', ') + (fields.authors.length > 3 ? ` +${fields.authors.length - 3}` : '') : ''

  return createPortal(
    <div ref={ref} className="lt-cite-card" data-side={position?.side} role="dialog" aria-label={'Reference ' + key} tabIndex={-1}
      style={position ? (position.side === 'above' ? { bottom: position.bottom, left: position.left } : { top: position.top, left: position.left }) : { top: -9999, left: -9999 }}
      onPointerEnter={() => clearTimeout(timers.current.hide)}
      onPointerLeave={() => { if (!current.current?.pinned) timers.current.hide = setTimeout(() => close(), LEAVE_MS) }}>
      <div className="lt-cite-head">
        <span className="lt-cite-key">{key}</span>
        {card.pinned && <button type="button" className="lt-icon-button" aria-label="Close reference" onClick={() => close(true)}><Icon name="close" /></button>}
      </div>
      {!data && <p className="lt-cite-muted"><Icon name="spinner" /> Looking up the reference…</p>}
      {data?.state === 'missing' && <p className="lt-cite-muted">This key isn't in the paper's bibliography files.</p>}
      {data?.state === 'unavailable' && <p className="lt-cite-muted">The paper's references are not available yet. Try again in a moment.</p>}
      {data?.state === 'found' && <>
        <p className="lt-cite-title">{fields.title || key}</p>
        {authors && <p className="lt-cite-authors">{authors}</p>}
        {(fields.venue || fields.year) && <p className="lt-cite-venue">{[fields.venue, fields.year].filter(Boolean).join(', ')}</p>}
        {data.count > 1 && <p className="lt-cite-muted">Defined {data.count} times in the paper; showing the first.</p>}
      </>}
      {message && <p className="lt-cite-muted" role="alert">{message}</p>}
      <div className="lt-cite-actions">
        <button type="button" className="lt-cite-action" onClick={jump}><Icon name="list" /> Go to reference list</button>
        {data?.state === 'found' && <button type="button" className="lt-cite-action" onClick={showSource}><Icon name="code" /> Show in source</button>}
        {link && <a className="lt-cite-action" href={link.href} target="_blank" rel="noopener noreferrer"><Icon name="external" /> {link.label}</a>}
        <button type="button" className="lt-cite-action" onClick={() => void copy()}><Icon name={copied ? 'check' : 'copy'} /> {copied ? 'Copied' : 'Copy key'}</button>
      </div>
      {!card.pinned && <p className="lt-cite-hint">Click to keep this open · Ctrl-click to jump</p>}
    </div>,
    windowRoot,
  )
}

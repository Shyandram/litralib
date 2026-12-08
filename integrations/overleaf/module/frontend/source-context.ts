// SPDX-License-Identifier: AGPL-3.0-only
import { citationHoverTarget, referenceHoverTarget, CITATION, REFERENCE } from './lattice/context/latex-symbols'
import { LABEL, lineCounter } from './lattice/context/latex-text'
import { findEntryEnd } from './lattice/context/bib-format'
import { inlineReferences, type InlineReference } from './lattice/audit/inline-references'
import { bibliographyFields } from './bibliography-fields'
import { visibleSourceContext, sourceVisibility } from './source-visibility'
export type SourceTarget = { kind: 'citation' | 'reference'; key: string; from?: number; to?: number }
export type SourceDocument = { id: string; path: string; text: string; version: number }
export type FigureAsset = {id:string;path:string;kind:"doc"|"file";hash:string|null;rev:number|null}
export type SourceSnapshot = { documents: SourceDocument[]; revision: string; limited: string[]; rootDocumentId?: string | null; assets?:FigureAsset[] }
export type Definition = { id: string; path: string; offset: number; line: number; title: string; detail: string; text: string; version: number; inline?: InlineReference }
export type SourceIndex = { citations: Map<string, Definition[]>; references: Map<string, Definition[]>; documents: SourceDocument[]; rootDocumentId: string | null; assets?:FigureAsset[]; limited: string[]; revision: string }
const MAX_DEFINITIONS = 10000
const escaped = (text: string, at: number) => {
  let count = 0
  while (at > 0 && text[--at] === '\\') count++
  return count % 2 === 1
}
export function sourceTargetAt(text: string, position: number): SourceTarget | null {
  if (typeof text !== 'string' || text.length > 512 * 1024 || !Number.isInteger(position) || position < 0 || position > text.length) return null
  const visible = visibleSourceContext(text)
  for (const [kind, recognize, pattern] of [
    ['citation', citationHoverTarget, CITATION], ['reference', referenceHoverTarget, REFERENCE],
  ] as const) {
    const target = recognize(visible, position)
    if (!target || target.key.length > 256) continue
    const start = Math.max(0, position - 800)
    for (const match of visible.slice(start, position + 800).matchAll(pattern)) {
      const at = start + match.index
      if (at <= target.from && at + match[0].length >= target.to && !escaped(visible, at)) return { kind, ...target }
    }
  }
  return null
}
export function buildSourceIndex(snapshot: SourceSnapshot): SourceIndex {
  const citations = new Map<string, Definition[]>(), references = new Map<string, Definition[]>()
  const limited = new Set<string>()
  const note = (message: string) => {
    if (limited.size < 63 || limited.has(message.slice(0, 400))) limited.add(message.slice(0, 400))
    else limited.add('Additional source coverage limits were omitted.')
  }
  snapshot.limited.forEach(note)
  let count = 0
  function add(map: Map<string, Definition[]>, key: string, definition: Definition) {
    if (key.length > 256) { note('Some source keys exceed the supported length.'); return }
    if (count++ >= MAX_DEFINITIONS) { note('Source context is limited to 10000 definitions.'); return }
    const entries = map.get(key) || []; entries.push(definition); map.set(key, entries)
  }
  for (const document of snapshot.documents) {
    if (count >= MAX_DEFINITIONS) { note('Source context is limited to 10000 definitions.'); break }
    const { text, path } = document
    const lineAt = lineCounter(text)
    const definition = (offset: number, title: string, detail: string, line = lineAt(offset)): Definition => ({ id: document.id, path, offset, line, title: title.slice(0, 320), detail: detail.slice(0, 400), text, version: document.version })
    if (/\.tex$/i.test(path)) {
      const visibility = sourceVisibility(text), visible = visibility.visible
      if (visibility.limited) note(`Incomplete or unsupported source groups: ${path}`)
      for (const match of visible.matchAll(LABEL)) {
        if (count >= MAX_DEFINITIONS) { note('Source context is limited to 10000 definitions.'); break }
        const key = match[1].trim()
        if (key && !escaped(visible, match.index)) add(references, key, definition(match.index, key, text.slice(Math.max(0, match.index - 80), match.index + 160).trim()))
      }
      const inline = inlineReferences(text, Math.max(0, MAX_DEFINITIONS - count))
      inline.limited.forEach(message => note(message + ' ' + path))
      for (const reference of inline.references) add(citations, reference.key, { ...definition(reference.offset, reference.title || reference.key, [reference.authors.join(', '), reference.year, reference.venue].filter(Boolean).join(' · '), reference.line), inline: reference })
    } else if (/\.bib$/i.test(path)) {
      for (let at = 0; at < text.length && count < MAX_DEFINITIONS;) {
        if (text[at] === '%') { const end = text.indexOf('\n', at); if (end < 0) break; at = end + 1; continue }
        if (text[at] !== '@') { at++; continue }
        const start = at, header = /^@([A-Za-z][A-Za-z0-9_-]*)\s*([({])/.exec(text.slice(at, at + 256))
        if (!header) { if (/^[A-Za-z]/.test(text[at + 1] || '')) note(`Unsupported bibliography header: ${path}`); at++; continue }
        const open = at + header[0].length - 1, bounds = findEntryEnd(text, open)
        if (!bounds) { note(`Unfinished bibliography entry: ${path}`); break }
        at = bounds.end + 1
        if (['string', 'preamble', 'comment'].includes(header[1].toLowerCase())) continue
        const body = text.slice(open + 1, bounds.end), key = /^\s*([^\s,{}()]+)\s*,/.exec(body)?.[1]
        if (!key) { note(`Unsupported bibliography entry: ${path}`); continue }
        const parsed = bibliographyFields(body)
        if (parsed.limited) note(`Some bibliography fields could not be parsed: ${path}`)
        const value = new Map([...parsed.values].map(([name, field]) => [name, field.value]))
        const title = value.get('title') || key
        const detail = [value.get('author')?.slice(0, 160), value.get('year')?.slice(0, 32), (value.get('journal') || value.get('booktitle'))?.slice(0, 160)].filter(Boolean).join(' · ')
        add(citations, key, definition(start, title, detail))
      }
      if (count >= MAX_DEFINITIONS) note('Source context is limited to 10000 definitions.')
    }
  }
  return { citations, references, documents: snapshot.documents, assets:snapshot.assets, rootDocumentId: snapshot.rootDocumentId ?? null, limited: [...limited], revision: snapshot.revision }
}
export function resolveSourceTarget(index: SourceIndex, target: SourceTarget) {
  const entries = (target.kind === 'citation' ? index.citations : index.references).get(target.key) || []
  const status = entries.length > 1 ? 'ambiguous' : index.limited.length ? 'limited' : entries.length === 1 ? 'resolved' : 'missing'
  return { ...target, entries, status, limited: index.limited }
}

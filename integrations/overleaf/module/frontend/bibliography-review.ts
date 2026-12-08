// SPDX-License-Identifier: AGPL-3.0-only
import type { SourceIndex, Definition } from './source-context'
import { bibliographyFields } from './bibliography-fields'
import { findEntryEnd } from './lattice/context/bib-format'
import { localValidation, type Finding } from './lattice/audit/local-validation'
export type BibliographyReviewEntry = { key: string; definition: Definition; findings: Finding[]; inline?: Definition['inline'] }
export type BibliographyReview = { entries: BibliographyReviewEntry[]; limited: string[]; revision: string }
export function buildBibliographyReview(index: SourceIndex): BibliographyReview {
  const entries: BibliographyReviewEntry[] = [], limited = new Set<string>()
  const note = (message: string) => { if (limited.size < 63 || limited.has(message.slice(0, 400))) limited.add(message.slice(0, 400)); else limited.add('Additional coverage details were omitted.') }
  index.limited.forEach(note)
  const groups = [new Map<string, BibliographyReviewEntry[]>(), new Map<string, BibliographyReviewEntry[]>(), new Map<string, BibliographyReviewEntry[]>()]
  for (const [key, definitions] of index.citations) for (const definition of definitions) {
    if (entries.length >= 10000) { note('Bibliography check is limited to 10000 entries.'); break }
    if (definition.inline) { entries.push({key, definition, findings: [], inline: definition.inline}); continue }
    const { text, offset, path } = definition
    const header = /^@([A-Za-z][A-Za-z0-9_-]*)\s*([({])/.exec(text.slice(offset, offset + 256))
    if (!header) { note(`Unsupported bibliography entry: ${path}`); continue }
    const open = offset + header[0].length - 1, bounds = findEntryEnd(text, open)
    if (!bounds) { note(`Unfinished bibliography entry: ${path}`); continue }
    const parsed = bibliographyFields(text.slice(open + 1, bounds.end))
    if (parsed.limited) note(`Some bibliography fields could not be parsed: ${path}`)
    const entry = { key, definition, findings: localValidation(header[1].toLowerCase(), parsed.values, parsed.limited) }
    entries.push(entry)
    const identity = (name: string) => {
      const field = parsed.values.get(name)
      if (!field) return ''
      if (!field.literal || /\\/.test(field.value)) { note('BibTeX expressions and TeX macros are not expanded; publication identity checks cover literal values only.'); return '' }
      return field.value.trim()
    }
    const title = identity('title').toLowerCase().replace(/[{}]/g, '').replace(/\s+/g, ' ').trim()
    const doi = identity('doi').toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//, '').replace(/^doi:\s*/, '')
    const identities = [key.toLowerCase(), /^10\.\d{4,9}\/\S+$/.test(doi) ? doi : '', title]
    identities.forEach((value, i) => { if (value) { const group = groups[i].get(value) || []; group.push(entry); groups[i].set(value, group) } })
    if ([...parsed.values.values()].some(field => !field.literal || /\\/.test(field.value))) note('BibTeX expressions and TeX macros are not expanded; local checks cannot establish their evaluated values.')
  }
  const codes = ['duplicate-key', 'duplicate-doi', 'duplicate-title'], names = ['citation key', 'DOI', 'title']
  groups.forEach((group, i) => { for (const members of group.values()) if (members.length > 1) for (const entry of members) if (entry.findings.length < 20) entry.findings.push({ code: codes[i], message: `Duplicate ${names[i]} in project bibliography source. Review each entry before changing it.` }) })
  entries.sort((a, b) => a.definition.path < b.definition.path ? -1 : a.definition.path > b.definition.path ? 1 : a.definition.offset - b.definition.offset)
  return { entries, limited: [...limited], revision: index.revision }
}

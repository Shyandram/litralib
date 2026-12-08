// SPDX-License-Identifier: AGPL-3.0-only
// Pure planning for library reference links: which .bib entry a library paper matches, the entry to add, and the
// update preview for a linked entry. Plans are applied by the browser editor (native OT/History/undo), never here.
import { createHash } from 'node:crypto'
import { entries } from '../audit/selection.mjs'
import { parseBibEntry } from '../audit/bibtex.mjs'
import { entryDoi, arxivIdentity, normalizedTitle, dropsShortName } from '../audit/identity.mjs'
import { encodeBibtexLiteral, proposeMetadata } from '../audit/proposal.mjs'
import { normalizeDoi } from '../audit/lattice/health.mjs'

export class ReferencePlanError extends Error {
  constructor(status, message) { super(message); this.status = status }
}
export const sha256 = text => createHash('sha256').update(text).digest('hex')
const KINDS = new Set(['article', 'inproceedings', 'incollection', 'book', 'inbook', 'misc', 'phdthesis', 'mastersthesis', 'techreport', 'unpublished', 'proceedings', 'manual'])
const STOP = new Set(['a', 'an', 'the', 'on', 'of', 'for', 'in', 'to', 'and', 'with', 'from', 'towards', 'toward', 'via', 'is', 'are', 'by', 'at', 'as'])
const ascii = value => String(value || '').normalize('NFKD').replace(/[^\x00-\x7f]/g, '')
const arxivId = value => /^(\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})(?:v\d+)?$/i.exec(String(value || '').trim())?.[1].toLowerCase() || null

// Exact identities of a library paper, for matching against project entries.
export function paperIdentity(paper) {
  return { doi: normalizeDoi(String(paper?.doi || '')) || null, arxiv: arxivId(paper?.arxiv) }
}

// A literal BibTeX entry for a library paper. Values are plain text (never TeX from the library).
export function libraryEntry(paper, key) {
  let kind = String(paper.type || '').toLowerCase()
  const venue = paper.journal || paper.booktitle || ''
  if (kind === 'preprint' || !KINDS.has(kind)) kind = paper.booktitle && !paper.journal ? 'inproceedings' : paper.journal && !/arxiv|preprint|corr/i.test(paper.journal) ? 'article' : 'misc'
  const id = paperIdentity(paper)
  const fields = [['title', paper.title], ['author', paper.authors]]
  if (kind === 'inproceedings' || kind === 'incollection') fields.push(['booktitle', venue])
  else if (kind === 'article') fields.push(['journal', venue])
  else if (venue && !/arxiv|preprint|corr/i.test(venue)) fields.push(['howpublished', venue])
  fields.push(['year', paper.year], ['volume', paper.volume], ['number', paper.number], ['pages', String(paper.pages || '').replace(/\s*(?:-{1,3}|[–—−])\s*/, '--')], ['publisher', paper.publisher], ['doi', id.doi || ''])
  if (id.arxiv) fields.push(['eprint', id.arxiv], ['archiveprefix', 'arXiv'])
  if (paper.url && !id.doi && !id.arxiv) fields.push(['url', paper.url])
  const body = fields.filter(([, value]) => String(value ?? '').trim()).map(([name, value]) => `  ${name} = {${encodeBibtexLiteral(String(value))}}`)
  return `@${kind}{${key},\n${body.join(',\n')}\n}`
}

// surnameYEARword, ASCII, with a letter (then number) suffix when taken. Existing keys are never changed.
export function proposeKey(paper, taken) {
  const first = ascii(String(paper.authors || '').split(/\s+and\s+|;/i)[0]).trim()
  const surname = (first.includes(',') ? first.split(',')[0] : first.split(/\s+/).at(-1) || '').toLowerCase().replace(/[^a-z]/g, '') || 'paper'
  const year = /\d{4}/.exec(String(paper.year || ''))?.[0] || 'nd'
  const word = ascii(paper.title).toLowerCase().split(/[^a-z0-9]+/).find(part => part.length > 2 && !STOP.has(part)) || 'untitled'
  const base = (surname + year + word).slice(0, 60), used = new Set([...taken].map(key => key.toLowerCase()))
  if (!used.has(base)) return base
  for (const letter of 'abcdefghijklmnopqrstuvwxyz') if (!used.has(base + letter)) return base + letter
  for (let n = 2; ; n++) if (!used.has(base + n)) return base + n
}

// Every top-level entry of every .bib document in a bibliography snapshot, with its exact identities.
export function scanBibliography(snapshot) {
  const found = []
  for (const document of snapshot.documents) {
    if (!/\.bib$/i.test(document.path)) continue
    for (const entry of entries(document.text)) {
      let parsed; try { parsed = parseBibEntry(entry.before) } catch { continue }
      found.push({ documentId: document.id, path: document.path, version: document.version, key: parsed.key, from: entry.from, to: entry.from + entry.before.length, before: entry.before, doi: entryDoi(parsed), arxiv: arxivIdentity(parsed), title: parsed.fields.get('title')?.value || '', limited: Boolean(parsed.limited) })
    }
  }
  return found
}

// Field text for display: braces, TeX commands and repeated spaces removed (the source keeps the exact entry).
const plainField = value => String(value || '').replace(/\\[a-zA-Z]+\*?\s*/g, '').replace(/\\(.)/g, '$1').replace(/[{}]/g, '').replace(/~/g, ' ').replace(/\s+/g, ' ').trim()
// The paper's references for the Papers panel: every .bib entry in file order, with what a reader needs to tell
// them apart (title, authors, year) and where it is.
export function referenceEntries(snapshot) {
  const found = []
  for (const document of snapshot.documents) {
    if (!/\.bib$/i.test(document.path)) continue
    for (const entry of entries(document.text)) {
      let parsed; try { parsed = parseBibEntry(entry.before) } catch { continue }
      const field = name => plainField(parsed.fields.get(name)?.value)
      found.push({ key: parsed.key, documentId: document.id, path: document.path, from: entry.from, type: parsed.kind,
        title: field('title').slice(0, 400), authors: field('author').slice(0, 400), year: (field('year') || /\d{4}/.exec(field('date'))?.[0] || '').slice(0, 20),
        venue: (field('journal') || field('booktitle') || field('howpublished')).slice(0, 200), doi: entryDoi(parsed), arxiv: arxivIdentity(parsed) })
    }
  }
  return found
}

// How often each key is cited in the manuscript (\cite, \citep, \parencite, \nocite…; % comments skipped).
export const CITES = /\\(?:[A-Za-z]*cite[A-Za-z]*\*?|nocite)(?:\s*\[[^\]\n]*\]){0,2}\s*\{([^{}\n]*)\}/g
// One source line without its % comment (an escaped \% stays).
export const stripComment = line => line.replace(/(^|[^\\])%.*$/, '$1')
export function citedKeys(documents) {
  const counts = new Map()
  for (const document of documents) {
    if (!/\.(tex|ltx|sty|cls|rnw)$/i.test(document.path)) continue
    for (const line of document.text.split('\n')) {
      const code = stripComment(line)
      for (const match of code.matchAll(CITES)) for (const key of match[1].split(',')) { const k = key.trim(); if (k && k !== '*') counts.set(k, (counts.get(k) || 0) + 1) }
    }
  }
  return counts
}

// What adding a library paper would do: link an exact existing entry, or add a new one to a chosen .bib.
export function planAdd({ paper, snapshot, links = [], documentId }) {
  const all = scanBibliography(snapshot), id = paperIdentity(paper)
  const linkedKeys = new Set(links.filter(link => link.paperId === paper.id).map(link => link.key))
  const matches = all.filter(entry => linkedKeys.has(entry.key) || (id.doi && entry.doi === id.doi) || (id.arxiv && entry.arxiv === id.arxiv))
    .map(entry => ({ documentId: entry.documentId, path: entry.path, key: entry.key, from: entry.from, before: entry.before, reason: linkedKeys.has(entry.key) ? 'linked' : id.doi && entry.doi === id.doi ? 'doi' : 'arxiv', linkedTo: links.find(link => link.key === entry.key && link.paperId !== paper.id)?.paperId || null }))
  const bibs = snapshot.documents.filter(document => /\.bib$/i.test(document.path)).map(({ id: docId, path, version, text }) => ({ id: docId, path, version, hash: sha256(text), length: text.length, endsWithNewline: text.endsWith('\n') }))
  const key = proposeKey(paper, new Set(all.map(entry => entry.key)))
  let target = null
  if (documentId !== undefined) {
    target = bibs.find(bib => bib.id === documentId)
    if (!target) throw new ReferencePlanError(409, 'That bibliography file is no longer in the project. Choose another.')
  } else if (bibs.length === 1) target = bibs[0]
  const entry = libraryEntry(paper, key)
  const insert = target ? (target.length === 0 ? '' : target.endsWithNewline ? '\n' : '\n\n') + entry + '\n' : null
  return {
    paperId: paper.id, fingerprint: paper.fingerprint, matches, files: bibs.map(({ id: docId, path }) => ({ id: docId, path })),
    add: target ? { documentId: target.id, path: target.path, version: target.version, hash: target.hash, at: target.length, insert, key, entry } : null,
    limited: snapshot.limited || [],
  }
}

// Linking an existing entry: the key must exist once and must not contradict the paper's DOI/arXiv identity.
function sameTitle(local, remote) {
  if (!local || !remote) return false
  try { const a = normalizedTitle(local), b = normalizedTitle(remote); return Boolean(a) && (a === b || dropsShortName(local, remote)) } catch { return false }
}

export function checkLink({ paper, snapshot, key, documentId }) {
  const found = scanBibliography(snapshot).filter(entry => entry.key === key)
  if (!found.length) throw new ReferencePlanError(409, `No entry with key ${key} is in the project bibliography.`)
  if (found.length > 1) throw new ReferencePlanError(409, `The key ${key} appears more than once. Fix the duplicate first.`)
  const entry = found[0], id = paperIdentity(paper)
  if (documentId && entry.documentId !== documentId) throw new ReferencePlanError(409, `The key ${key} is in ${entry.path}, not the chosen file.`)
  if (entry.doi && id.doi && entry.doi !== id.doi) throw new ReferencePlanError(409, `Entry ${key} has a different DOI from this paper.`)
  if (entry.arxiv && id.arxiv && entry.arxiv !== id.arxiv) throw new ReferencePlanError(409, `Entry ${key} has a different arXiv ID from this paper.`)
  // Without a shared identifier the titles must agree, so a key cannot be pointed at an unrelated record.
  const shared = (id.doi && entry.doi === id.doi) || (id.arxiv && entry.arxiv === id.arxiv)
  if (!shared && !sameTitle(entry.title, paper.title)) throw new ReferencePlanError(409, `Entry ${key} has a different title from this paper.`)
  return entry
}

// Status and update preview for one link against the current bibliography and library record.
export function planUpdate({ link, paper, snapshot }) {
  const found = scanBibliography(snapshot).filter(entry => entry.key === link.key)
  if (!paper) return { key: link.key, status: 'unavailable' }
  if (!found.length) return { key: link.key, status: 'missing' }
  if (found.length > 1) return { key: link.key, status: 'duplicate' }
  const entry = found[0], base = { key: link.key, documentId: entry.documentId, path: entry.path, from: entry.from, version: entry.version, before: entry.before }
  const proposal = proposeMetadata(entry.before, libraryEntry(paper, link.key))
  if (proposal.status === 'unavailable') return { ...base, status: 'conflict', message: proposal.message }
  const after = proposal.after ?? entry.before, changes = proposal.changes || []
  if (!changes.length || after === entry.before) return { ...base, status: link.fingerprint === paper.fingerprint ? 'current' : 'same', fingerprint: paper.fingerprint }
  return { ...base, status: 'changed', after, changes, fingerprint: paper.fingerprint }
}

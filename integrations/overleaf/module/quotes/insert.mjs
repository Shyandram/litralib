// SPDX-License-Identifier: AGPL-3.0-only
// Quote insertions for library highlights: literal, escaped TeX that never comments out the author's line, with an
// inert marker comment so Writer can find the quote again. The page postnote and the reader's own note are opt-in.
import { randomBytes } from 'node:crypto'
import { texText } from '../client.mjs'
import { citationKeyValid } from '../references/store.mjs'
export { frameAt } from './frame.mjs'

export const ANCHOR = /^[a-z2-7]{8}$/
const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567'
const MARKER = /^% litralib:quote ([a-z2-7]{8})[ \t]*$/gm

export class QuoteError extends Error { constructor(status, message) { super(message); this.status = status } }

export function newAnchorId() {
  return [...randomBytes(8)].map(byte => BASE32[byte & 31]).join('')
}

// PDF selection text: ligature code points, soft hyphens and line-break hyphenation ("learn- ing"), runs of spaces.
// Real hyphens ("state-of-the-art") and suspended ones ("pre- and post-") stay.
export function cleanQuote(value) {
  return String(value ?? '')
    .replace(/[ﬀ-ﬆ]/g, char => char.normalize('NFKC'))
    .replace(/­/g, '')
    .replace(/([a-z])-\s+(?!(?:and|or|nor|to)\b)([a-z])/g, '$1$2')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

const commentLines = (label, value) => String(value).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\r]/g, '').split('\n').map((line, index) => '% ' + (index ? '' : label) + line.trimEnd())

// { quote, key, anchorId, lineStart, lineEnd, csquotes, page?, includePage?, note?, includeNote? } -> text to insert at the
// cursor. It always occupies whole lines: a newline before it unless the cursor starts a line, and one after it unless
// the cursor ends a line (the existing line break then follows), so no blank line or commented-out text appears.
export function quoteInsertion({ quote, key, anchorId, lineStart, lineEnd = false, csquotes = false, page, includePage = false, note = '', includeNote = false }) {
  const text = cleanQuote(quote)
  if (!text || text.length > 6000) throw new QuoteError(400, 'Choose a highlight with readable text.')
  if (!citationKeyValid(key)) throw new QuoteError(400, 'Choose a linked citation key.')
  if (typeof anchorId !== 'string' || !ANCHOR.test(anchorId)) throw new QuoteError(400, 'Invalid quote marker.')
  const escaped = texText(text), quoted = csquotes ? `\\enquote{${escaped}}` : `\`\`${escaped}''`
  const postnote = includePage && Number.isInteger(page) && page >= 1 ? `[PDF p.~${page}]` : ''
  const lines = [quoted + `~\\cite${postnote}{${key}}`]
  if (includeNote && String(note).trim()) lines.push(...commentLines('Note: ', String(note).trim().slice(0, 4000)))
  lines.push(`% litralib:quote ${anchorId}`)
  return (lineStart ? '' : '\n') + lines.join('\n') + (lineEnd ? '' : '\n')
}

// anchorId -> [{ documentId, path, version, from }] for marker lines in the paper's TeX/Markdown sources.
export function findQuoteMarkers(snapshot) {
  const found = new Map()
  for (const document of snapshot.documents || []) {
    if (!/\.(tex|ltx|sty|cls|md)$/i.test(document.path)) continue
    for (const match of String(document.text).matchAll(MARKER)) {
      const list = found.get(match[1]) || []
      list.push({ documentId: document.id, path: document.path, version: document.version, from: match.index })
      found.set(match[1], list)
    }
  }
  return found
}

// Whether the project loads csquotes (comments ignored), so \enquote is available.
export function usesCsquotes(snapshot) {
  return (snapshot.documents || []).some(document => /\.(tex|ltx|sty|cls)$/i.test(document.path)
    && /\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{[^}]*\bcsquotes\b[^}]*\}/.test(String(document.text).replace(/(^|[^\\])%.*$/gm, '$1')))
}

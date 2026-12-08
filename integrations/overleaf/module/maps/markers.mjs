// SPDX-License-Identifier: AGPL-3.0-only
// Section links: an inert "% litralib:map <id>" line right after a sectioning command. The heading may be renamed or
// moved with its marker; the marker alone identifies the link.
export const MAP_MARKER_LINE = id => `% litralib:map ${id}`
const MARKER = /^% litralib:map ([a-z2-7]{8})[ \t]*$/gm
const HEADING = /\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)\*?\s*(?:\[[^\]]*\]\s*)?\{/g

const LABELS = /^(?:\s*\\label\s*\{[^{}\n]*\})*\s*$/
const closeBrace = (text, at) => { let depth = 1, end = at; for (; end < text.length && depth; end++) { if (text[end] === '\\') { end++; continue } if (text[end] === '{') depth++; else if (text[end] === '}') depth-- } return depth ? -1 : end }

// The title of the last sectioning command in `text` (plain text, TeX commands dropped), or ''. With `atEnd`, only
// when that command's closing brace ends the text (the marker sits directly under the heading).
export function headingTitle(text, atEnd = false) {
  let last = null
  for (const match of text.matchAll(HEADING)) last = match
  if (!last) return ''
  const at = last.index + last[0].length, end = closeBrace(text, at)
  if (end < 0 || (atEnd && !LABELS.test(text.slice(end)))) return ''
  return plain(text.slice(at, end - 1))
}
const plain = title => title.replace(/\\[a-zA-Z]+\*?/g, ' ').replace(/\\(.)/g, '$1').replace(/[{}~]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200)
// True when `at` sits behind an unescaped % on its line.
export const inComment = (text, at) => /(?<!\\)%/.test(text.slice(text.lastIndexOf('\n', at - 1) + 1, at))

// Every sectioning command outside comments, in order: [{ offset, title }].
export function headingsIn(text) {
  const out = []
  for (const match of text.matchAll(HEADING)) {
    const at = match.index + match[0].length, end = closeBrace(text, at)
    if (end >= 0 && !inComment(text, match.index)) out.push({ offset: match.index, title: plain(text.slice(at, end - 1)) })
  }
  return out
}

// Where the marker goes for the heading starting at `offset`: the end of the heading's last line, when only labels
// and a comment follow its closing brace on that line. null when `offset` is not a heading or prose follows it.
export function headingInsertPoint(text, offset) {
  const heading = new RegExp(HEADING.source, 'y'); heading.lastIndex = offset
  const match = heading.exec(text)
  if (!match) return null
  const end = closeBrace(text, offset + match[0].length)
  if (end < 0) return null
  const lineEnd = text.indexOf('\n', end) < 0 ? text.length : text.indexOf('\n', end)
  const rest = text.slice(end, lineEnd).replace(/(?<!\\)%.*$/, '')
  return LABELS.test(rest) ? lineEnd : null
}

// linkId -> [{ documentId, path, version, from, heading }] for marker lines in TeX sources.
export function findMapMarkers(snapshot) {
  const found = new Map()
  for (const document of snapshot.documents || []) {
    if (!/\.(tex|ltx)$/i.test(document.path)) continue
    const text = String(document.text)
    for (const match of text.matchAll(MARKER)) {
      // Step back over the comment and blank lines above the marker (other links and their notes), however many.
      let end = match.index
      while (end > 0) {
        const start = text.lastIndexOf('\n', end - 2) + 1
        if (!/^[ \t]*(?:%[^\n]*)?\n$/.test(text.slice(start, end))) break
        end = start
      }
      const lines = text.slice(Math.max(0, end - 1200), end).split('\n').slice(-7).join('\n').replace(/(?:[ \t]*(?<!\\)%[^\n]*\n?|\n)+$/, '')
      const list = found.get(match[1]) || []
      list.push({ documentId: document.id, path: document.path, version: document.version, from: match.index, heading: headingTitle(lines, true) })
      found.set(match[1], list)
    }
  }
  return found
}

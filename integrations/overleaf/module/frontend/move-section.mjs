// SPDX-License-Identifier: AGPL-3.0-only
// Move a section of one TeX file (the Outline's drag, or Move up / Move down). A section is its heading line through
// the line before the next heading of the same or a higher level, so subsections, "% litralib:map" markers and comments
// travel with it. \appendix, appendices environments, the bibliography and \end{document} are boundaries: a section
// ends before them and they never move. Headings in % comments, verbatim-like environments, macro bodies (a "#" in the
// title) or the preamble are not sections. A move whose block would split an environment (unbalanced \begin/\end, or a
// heading sharing its line with other text) is refused. Pure: the editor applies the returned change set as one
// transaction (one undo).
const LEVELS = { part: 0, chapter: 1, section: 2, subsection: 3, subsubsection: 4, paragraph: 5, subparagraph: 6 }
const HEADING = /\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)\*?\s*(?:\[[^\]]*\]\s*)?\{/g
const BOUNDARY = /\\(?:appendix\b|bibliography\s*\{|printbibliography\b|begin\s*\{thebibliography\}|(?:begin|end)\s*\{(?:sub)?appendices\}|end\s*\{document\})/g
const ENVIRONMENT = /\\(begin|end)\s*\{([^}]*)\}/g
const BEGIN_DOCUMENT = /\\begin\s*\{document\}/g
const VERBATIM = /\\begin\s*\{(verbatim\*?|Verbatim|lstlisting|minted|comment)\}[\s\S]*?\\end\s*\{\1\}/g

const lineStart = (text, at) => text.lastIndexOf('\n', at - 1) + 1
const inComment = (text, at) => /(?<!\\)%/.test(text.slice(lineStart(text, at), at))
const lineOf = (text, at) => { let line = 1; for (let i = text.indexOf('\n'); i >= 0 && i < at; i = text.indexOf('\n', i + 1)) line++; return line }
const closeBrace = (text, at) => { let depth = 1, end = at; for (; end < text.length && depth; end++) { if (text[end] === '\\') { end++; continue } if (text[end] === '{') depth++; else if (text[end] === '}') depth-- } return depth ? -1 : end }
const plain = (title) => title.replace(/\\[a-zA-Z]+\*?/g, ' ').replace(/\\(.)/g, '$1').replace(/[{}~]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200)

function hidden(text) {
  const ranges = [], verbatim = new RegExp(VERBATIM.source, 'g')
  // A "\begin{verbatim}" inside a % comment starts nothing: look again just after it.
  for (let match; (match = verbatim.exec(text));) {
    if (inComment(text, match.index)) { verbatim.lastIndex = match.index + 1; continue }
    ranges.push([match.index, match.index + match[0].length])
  }
  return (at) => inComment(text, at) || ranges.some(([from, to]) => at >= from && at < to)
}

// Where the body starts (after \begin{document}); 0 for a file without one (an \input chapter).
function bodyStart(text, isHidden) {
  for (const match of text.matchAll(BEGIN_DOCUMENT)) if (!isHidden(match.index)) return match.index + match[0].length
  return 0
}

// Every environment opened in [from, to) is closed there, and nothing is closed that was opened outside.
function balanced(text, from, to, isHidden) {
  const open = []
  for (const match of text.slice(from, to).matchAll(ENVIRONMENT)) {
    if (isHidden(from + match.index)) continue
    if (match[1] === 'begin') open.push(match[2])
    else if (open.pop() !== match[2]) return false
  }
  return open.length === 0
}

// Boundary line starts (outside comments and verbatim), in order.
function boundariesIn(text, isHidden = hidden(text)) {
  const out = []
  for (const match of text.matchAll(BOUNDARY)) if (!isHidden(match.index)) out.push(lineStart(text, match.index))
  return out
}

// [{ line, offset, end, level, title }]: offset is the heading's line start; end is where the section stops.
export function sectionsIn(text) {
  const isHidden = hidden(text)
  const heads = [], body = bodyStart(text, isHidden)
  for (const match of text.matchAll(HEADING)) {
    if (isHidden(match.index) || match.index < body) continue
    const close = closeBrace(text, match.index + match[0].length)
    const raw = close < 0 ? '' : text.slice(match.index + match[0].length, close - 1)
    if (raw.includes('#')) continue
    const offset = lineStart(text, match.index)
    heads.push({ line: lineOf(text, match.index), offset, level: LEVELS[match[1]], title: plain(raw), inline: text.slice(offset, match.index).trim() !== '' })
  }
  const boundaries = boundariesIn(text, isHidden)
  return heads.map((head, index) => {
    const next = heads.slice(index + 1).find((other) => other.level <= head.level)
    const boundary = boundaries.find((at) => at > head.offset)
    return { ...head, end: Math.min(next?.offset ?? text.length, boundary ?? text.length) }
  })
}

// Move the section whose heading is on `fromLine` to just before the section on `beforeLine` (null: the end of its
// parent, or of the part before the next boundary). blocked: [[from, to)] ranges that must not move (open review places).
// -> { text, changes: [{ from, to?, insert? }] (in the original text's positions), at } | { error }
export function moveSection(text, fromLine, beforeLine, { blocked = [] } = {}) {
  const sections = sectionsIn(text)
  const source = sections.find((section) => section.line === fromLine)
  if (!source) return { error: 'NOT_A_SECTION' }
  let at
  if (beforeLine == null) {
    const parent = [...sections].reverse().find((section) => section.offset < source.offset && section.level < source.level && section.end > source.offset)
    const boundary = boundariesIn(text).find((offset) => offset > source.offset)
    at = Math.min(parent?.end ?? text.length, boundary ?? text.length)
  } else {
    const target = sections.find((section) => section.line === beforeLine)
    if (!target) return { error: 'NOT_A_SECTION' }
    if (target.offset > source.offset && target.offset < source.end) return { error: 'INTO_ITSELF' }
    at = target.offset
  }
  if (at === source.end || at === source.offset) return { error: 'NO_CHANGE' }
  if (blocked.some(([from, to]) => from < source.end && to > source.offset)) return { error: 'BLOCKED' }
  const target = beforeLine == null ? null : sections.find((section) => section.line === beforeLine)
  if (source.inline || target?.inline || !balanced(text, source.offset, source.end, hidden(text))) return { error: 'UNBALANCED' }
  let block = text.slice(source.offset, source.end)
  if (!block.endsWith('\n')) block += '\n'
  // Inserting at the very end of a text without a final newline: start the block on its own line.
  const lead = at === text.length && text.length && !text.endsWith('\n') ? '\n' : ''
  const changes = [{ from: source.offset, to: source.end, insert: '' }, { from: at, insert: lead + block }]
  let result = text
  for (const change of [...changes].sort((a, b) => b.from - a.from)) result = result.slice(0, change.from) + change.insert + result.slice(change.to ?? change.from)
  return { text: result, changes, at: (at > source.offset ? at - (source.end - source.offset) : at) + lead.length }
}

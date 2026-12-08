// SPDX-License-Identifier: AGPL-3.0-only
// The manuscript outline the Writer Agent reads as .litralib/outline.md (a read-only note, built when a turn starts
// from the text it sends). It starts at the main document and follows \input, \include, \subfile, \import and
// \subimport in reading order; per file it lists parts, chapters, sections and subsections (line, word count, labels,
// citation keys), figures and tables (caption, label) and bibliography targets, then the files not reached and the
// inputs not found. % comments are skipped. renderOutline keeps it within 40,000 characters, shortening the deepest
// details first and saying so.
import { CITES, stripComment } from '../references/plan.mjs'

export const OUTLINE_LIMIT = 40_000
const LEVELS = ['part', 'chapter', 'section', 'subsection']
const HEADING = /\\(part|chapter|section|subsection)(\*?)\s*(?:\[[^\]\n]*\])?\s*\{/g
const INCLUDE = /\\(input|include|subfile)\s*\{([^{}\n]+)\}|\\(import|subimport)\s*\{([^{}\n]*)\}\s*\{([^{}\n]+)\}/g
const LABEL = /\\label\s*\{([^{}\n]+)\}/g
const FLOAT = /\\begin\s*\{(figure|table)\*?\}/g
const BIBLIOGRAPHY = /\\(?:bibliography|addbibresource)\s*(?:\[[^\]\n]*\])?\s*\{([^{}\n]+)\}/g
const MATH = /\$\$[\s\S]*?\$\$|\$[^$]*\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\\begin\{(equation|align|gather|multline|eqnarray|math|displaymath)(\*?)\}[\s\S]*?\\end\{\1\2\}/g
const ARGUMENT_COMMANDS = /\\(?:label|ref|eqref|cref|Cref|autoref|pageref|[A-Za-z]*cite[A-Za-z]*|nocite|input|include|subfile|import|subimport|includegraphics|bibliography|bibliographystyle|addbibresource|usepackage|documentclass|begin|end|part|chapter|section|subsection|subsubsection|paragraph)\*?(?:\s*\[[^\]]*\])*(?:\s*\{[^{}]*\}){1,2}/g
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu
const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu

// The text inside the braces that open at `open` (balanced), and the index after the closing brace.
function braced(text, open) {
  let depth = 0
  for (let i = open; i < text.length; i++) {
    if (text[i] === '\\') { i++; continue }
    if (text[i] === '{') depth++
    else if (text[i] === '}' && --depth === 0) return { value: text.slice(open + 1, i), end: i + 1 }
  }
  return { value: text.slice(open + 1), end: text.length }
}
const plain = value => value.replace(/\\[A-Za-z@]+\*?\s*/g, '').replace(/\\(.)/g, '$1').replace(/[{}]/g, '').replace(/~/g, ' ').replace(/\s+/g, ' ').trim()
export function countWords(text) {
  const prose = text.replace(MATH, ' ').replace(ARGUMENT_COMMANDS, ' ').replace(/\\[A-Za-z@]+\*?/g, ' ').replace(/\\./g, ' ')
  const cjk = prose.match(CJK)?.length ?? 0
  return cjk + (prose.replace(CJK, ' ').match(WORD)?.length ?? 0)
}
const keysIn = text => [...text.matchAll(CITES)].flatMap(match => match[1].split(',').map(key => key.trim()).filter(key => key && key !== '*'))
const unique = list => [...new Set(list)]

// One file's own entries (not those of the files it includes); `code` is its text without comments.
function scanFile(path, code) {
  const starts = [0]
  for (let i = 0; i < code.length; i++) if (code[i] === '\n') starts.push(i + 1)
  const lineAt = index => { let low = 0, high = starts.length - 1; while (low < high) { const mid = (low + high + 1) >> 1; if (starts[mid] <= index) low = mid; else high = mid - 1 } return low + 1 }
  const lines = starts.length
  const headings = [...code.matchAll(HEADING)].map(match => {
    const { value } = braced(code, match.index + match[0].length - 1)
    return { level: match[1], title: plain(value).slice(0, 300), starred: match[2] === '*', line: lineAt(match.index), index: match.index }
  })
  const sections = headings.map((heading, i) => {
    const rank = LEVELS.indexOf(heading.level)
    const next = headings.slice(i + 1).find(other => LEVELS.indexOf(other.level) <= rank)
    const endLine = next ? next.line - 1 : lines
    const from = starts[heading.line - 1], to = endLine < lines ? starts[endLine] : code.length
    const body = code.slice(from, to)
    return { level: heading.level, title: heading.title, starred: heading.starred, line: heading.line, endLine, words: countWords(body), labels: unique([...body.matchAll(LABEL)].map(match => match[1].trim())), keys: unique(keysIn(body)) }
  })
  const figures = [...code.matchAll(FLOAT)].map(match => {
    const end = code.indexOf(`\\end{${match[1]}`, match.index)
    const body = code.slice(match.index, end < 0 ? code.length : end)
    const at = body.search(/\\caption\s*(?:\[[^\]]*\])?\s*\{/)
    const caption = at < 0 ? '' : plain(braced(body, body.indexOf('{', at + 8)).value).slice(0, 120)
    return { kind: match[1], line: lineAt(match.index), caption, label: [...body.matchAll(LABEL)][0]?.[1].trim() ?? '' }
  })
  const bibliographies = [...code.matchAll(BIBLIOGRAPHY)].flatMap(match => match[1].split(',').map(name => name.trim()).filter(Boolean))
  const includes = [...code.matchAll(INCLUDE)].map(match => match[1]
    ? { name: match[2].trim(), dirs: [], line: lineAt(match.index) }
    : { name: match[5].trim(), dirs: [match[4].trim()], relative: match[3] === 'subimport', line: lineAt(match.index) })
  return { path, sections, figures, bibliographies, includes }
}

export function buildOutline(documents, mainPath) {
  const byPath = new Map(documents.filter(doc => typeof doc?.path === 'string' && typeof doc.text === 'string').map(doc => [doc.path, doc]))
  const folder = path => path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : ''
  const mainDir = folder(mainPath || '')
  const resolve = (include, from) => {
    const joined = include.dirs.length ? include.dirs[0].replace(/\/?$/, '/') + include.name : include.name
    const bases = include.relative ? [folder(from), '', mainDir] : ['', mainDir, folder(from)]
    for (const base of unique(bases)) {
      const candidate = (base + joined).replace(/^\.\//, '').replace(/\/\.\//g, '/')
      for (const name of /\.tex$/i.test(candidate) ? [candidate] : [candidate + '.tex', candidate]) if (byPath.has(name)) return name
    }
    return null
  }
  const files = [], missing = [], seen = new Set()
  const visit = path => {
    if (seen.has(path)) return
    seen.add(path)
    const code = byPath.get(path).text.split('\n').map(stripComment).join('\n')
    const { includes, ...file } = scanFile(path, code)
    files.push(file)
    for (const include of includes) {
      const target = resolve(include, path)
      if (target) visit(target)
      else missing.push({ name: include.name, path, line: include.line })
    }
  }
  if (byPath.has(mainPath)) visit(mainPath)
  const unreached = [...byPath.keys()].filter(path => /\.(tex|ltx)$/i.test(path) && !seen.has(path)).sort()
  return { files, unreached, missing }
}

// The deepest section of `path` whose lines include `line`, or null.
export function sectionAt(outline, path, line) {
  const file = outline?.files?.find(item => item.path === path)
  let found = null
  for (const section of file?.sections ?? []) if (section.line <= line && line <= section.endLine && (!found || LEVELS.indexOf(section.level) >= LEVELS.indexOf(found.level))) found = section
  return found
}

const STAGES = [
  { cites: Infinity, subsections: true, caption: 120, note: '' },
  { cites: 5, subsections: true, caption: 120, note: 'citation keys cut to 5 per section' },
  { cites: 5, subsections: false, caption: 120, note: 'citation keys cut to 5 per section; subsections left out' },
  { cites: 0, subsections: false, caption: 40, note: 'citation keys and subsections left out; captions shortened' },
]
function render(outline, { mainPath, linkedKeys }, stage) {
  const out = ['# Manuscript outline', `Main document: ${mainPath || '(not set)'}. Line numbers start at 1; word counts leave out commands, citations and math.`]
  if (stage.note) out.push(`(Shortened to fit: ${stage.note}.)`)
  const levels = outline.files.flatMap(file => file.sections.map(section => LEVELS.indexOf(section.level)))
  const top = levels.length ? Math.min(...levels) : 0
  for (const file of outline.files) {
    out.push('', `## ${file.path}`)
    for (const section of file.sections) {
      if (!stage.subsections && section.level === 'subsection') continue
      const name = section.level[0].toUpperCase() + section.level.slice(1) + (section.starred ? '*' : '')
      const keys = stage.cites === Infinity ? section.keys : section.keys.slice(0, stage.cites)
      const extra = [section.labels.length ? 'labels: ' + section.labels.join(', ') : '', keys.length ? 'cites: ' + keys.join(', ') + (keys.length < section.keys.length ? ', …' : '') : ''].filter(Boolean)
      out.push(`${'  '.repeat(Math.max(0, LEVELS.indexOf(section.level) - top))}- ${name} "${section.title}" (lines ${section.line}–${section.endLine}, ${section.words} words)${extra.length ? ' · ' + extra.join(' · ') : ''}`)
    }
    for (const figure of file.figures) out.push(`- ${figure.kind === 'figure' ? 'Figure' : 'Table'} (line ${figure.line})${figure.caption ? ' "' + figure.caption.slice(0, stage.caption) + '"' : ''}${figure.label ? ' · label ' + figure.label : ''}`)
    if (file.bibliographies.length) out.push(`- Bibliography: ${file.bibliographies.join(', ')}`)
  }
  if (outline.unreached.length) out.push('', '## Files not reached from the main document', ...outline.unreached.map(path => '- ' + path))
  if (outline.missing.length) out.push('', '## Inputs not found', ...outline.missing.map(item => `- "${item.name}" in ${item.path}, line ${item.line}`))
  if (linkedKeys.length) out.push('', '## Bibliography entries linked to the LitraLib library (leave unchanged)', linkedKeys.join(', '))
  return out.join('\n') + '\n'
}
export function renderOutline(outline, { mainPath = '', linkedKeys = [], limit = OUTLINE_LIMIT } = {}) {
  let text = ''
  for (const stage of STAGES) { text = render(outline, { mainPath, linkedKeys }, stage); if (text.length <= limit) return text }
  const note = '\n… (cut to fit; the rest of the outline is left out)\n'
  return text.slice(0, Math.max(0, limit - note.length)) + note
}

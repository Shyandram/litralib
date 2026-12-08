// SPDX-License-Identifier: AGPL-3.0-only
// Literal extensions preserve offsets before Lattice's indexed visibility scan.
import { visibleLatexSource } from './lattice/context/latex-visible-source.ts'
import { indexedGroupEnd, sourceGroupsIncomplete } from './source-group-boundaries.ts'
const environments = new Set(['verbatim', 'verbatim*', 'Verbatim', 'Verbatim*', 'BVerbatim', 'LVerbatim', 'filecontents', 'filecontents*', 'lstlisting', 'minted', 'comment'])
function space(source: string, at: number, comments = true): number {
  while (at < source.length) {
    if (/\s/.test(source[at])) { at++; continue }
    if (comments && source[at] === '%') { const end = source.indexOf('\n', at); if (end < 0) return source.length; at = end + 1; continue }
    break
  }
  return at
}
function literalGroup(source: string, at: number) {
  if (source[at] !== '{') return null
  let depth = 1
  for (let end = at + 1; end < source.length; end++) {
    if (source[end] === '\\') { end++; continue }
    if (source[end] === '{') depth++
    else if (source[end] === '}' && --depth === 0) return end + 1
  }
  return null
}
let last: { source: string; result: { visible: string; limited: boolean } } | undefined
export function sourceVisibility(source: string) {
  if (last?.source === source) return last.result
  const pieces: string[] = []
  let copied = 0, at = 0, limited = false
  const mask = (start: number, end: number) => {
    pieces.push(source.slice(copied, start), source.slice(start, end).replace(/[^\r\n]/g, ' '))
    copied = end; at = end
  }
  while (at < source.length) {
    if (source[at] === '%') { const end = source.indexOf('\n', at); mask(at, end < 0 ? source.length : end); continue }
    if (source[at] !== '\\') { at++; continue }
    const start = at, command = /^[A-Za-z@]+/.exec(source.slice(at + 1, at + 128))?.[0]
    if (!command) { at += 2; continue }
    at += command.length + 1
    if (command === 'begin') {
      const begin = space(source, at), end = indexedGroupEnd(source, begin)
      if (source[begin] === '{' && !end) { limited = true; mask(start, source.length); continue }
      if (end && end - begin > 256) { limited = true; mask(start, end); continue }
      const name = end && source.slice(begin + 1, end - 1)
      if (name && environments.has(name)) {
        const close = '\\end{' + name + '}', finish = source.indexOf(close, end!)
        if (finish < 0) limited = true
        mask(start, finish < 0 ? source.length : finish + close.length)
      }
      continue
    }
    if (!['verb', 'lstinline', 'mintinline', 'url', 'nolinkurl', 'path', 'detokenize'].includes(command)) continue
    if (source[at] === '*') at++
    at = space(source, at, ['mintinline', 'url', 'nolinkurl', 'path', 'detokenize'].includes(command))
    if (source[at] === '[' && command !== 'verb') {
      const end = indexedGroupEnd(source, at, '[', ']')
      if (!end) { limited = true; mask(start, source.length); continue }
      at = space(source, end, false)
    }
    if (command === 'mintinline') {
      const language = indexedGroupEnd(source, at)
      if (!language) { limited = true; mask(start, source.length); continue }
      at = space(source, language, false)
    }
    if (source[at] === '{' && command !== 'verb') {
      const end = literalGroup(source, at)
      if (!end) { limited = true; mask(start, source.length); continue }
      mask(start, end); continue
    }
    const delimiter = source[at]
    if (!delimiter || /\s/.test(delimiter)) continue
    const newline = source.indexOf('\n', at), finish = source.indexOf(delimiter, at + 1)
    const closed = finish >= 0 && (newline < 0 || finish < newline)
    if (!closed) limited = true
    mask(start, closed ? finish + 1 : newline < 0 ? source.length : newline)
  }
  pieces.push(source.slice(copied))
  const prepared = pieces.join(''), visible = visibleLatexSource(prepared)
  const result = { visible, limited: limited || sourceGroupsIncomplete(prepared) }
  last = { source, result }; return result
}
export const visibleSourceContext = (source: string): string => sourceVisibility(source).visible

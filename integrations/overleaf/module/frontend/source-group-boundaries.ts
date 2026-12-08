// SPDX-License-Identifier: AGPL-3.0-only
// Linear indexes for the unchanged scanner's brace/comment/escape semantics.
let recent: { text: string; braces: Int32Array; brackets: Int32Array; nextBrace: Int32Array; incomplete: boolean } | undefined
function groups(text: string) {
  if (recent?.text === text) return recent
  const braces = new Int32Array(text.length), brackets = new Int32Array(text.length), nextBrace = new Int32Array(text.length + 1)
  const braceClose = new Int32Array(text.length + 1), bracketClose = new Int32Array(text.length + 1)
  let newline = text.length, rawBrace = 0
  // Every entry means "scan starting here in normal lexical state". This
  // also preserves calls whose opener lies inside an earlier comment/escape.
  for (let i = text.length - 1; i >= 0; i--) {
    const char = text[i]
    if (char === '\n') newline = i
    if (char === '{') rawBrace = i + 1
    nextBrace[i] = rawBrace
    if (char === '\\' || char === '%') {
      const skip = char === '\\' ? Math.min(text.length, i + 2) : newline
      braceClose[i] = braceClose[skip]; bracketClose[i] = bracketClose[skip]
    } else if (char === '{') {
      const end = braceClose[i + 1]
      braces[i] = end
      braceClose[i] = end ? braceClose[end] : 0
      bracketClose[i] = end ? bracketClose[end] : 0
    } else {
      braceClose[i] = char === '}' ? i + 1 : braceClose[i + 1]
      bracketClose[i] = char === '}' ? 0 : char === ']' ? i + 1 : bracketClose[i + 1]
      if (char === '[') brackets[i] = bracketClose[i + 1]
    }
  }
  let incomplete = false
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') { i++; continue }
    if (text[i] === '%') { const end = text.indexOf('\n', i); if (end < 0) break; i = end; continue }
    if (text[i] === '}') { incomplete = true; break }
    if (text[i] === '{') { if (!braces[i]) { incomplete = true; break }; i = braces[i] - 1 }
  }
  recent = { text, braces, brackets, nextBrace, incomplete }
  return recent
}
export function indexedGroupEnd(text: string, at: number, open = '{', close = '}'): number | null {
  if (text[at] !== open) return null
  const index = groups(text)
  if (open === '{' && close === '}' || open === '[' && close === ']') {
    const end = (open === '{' ? index.braces : index.brackets)[at]
    if (!end) index.incomplete = true
    return end || null
  }
  // Preserve the original generic API for delimiter pairs unused by this scan.
  let depth = 0
  for (let i = at + 1; i < text.length; i++) {
    if (text[i] === '\\') { i++; continue }
    if (text[i] === '%') { const end = text.indexOf('\n', i); if (end < 0) break; i = end; continue }
    if (text[i] === close && depth === 0) return i + 1
    if (text[i] === '{') depth++
    else if (text[i] === '}') { if (!depth) return null; depth-- }
  }
  index.incomplete = true; return null
}
export const nextSourceBrace = (text: string, at: number): number => (groups(text).nextBrace[at] || 0) - 1
export const sourceGroupsIncomplete = (text: string): boolean => groups(text).incomplete

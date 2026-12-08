// SPDX-License-Identifier: AGPL-3.0-only
// Read one entry body (key plus fields, excluding its outer braces). No macro expansion.
export type BibliographyField = { raw: string; value: string; literal: boolean; from: number; to: number; nameFrom: number; comma: number | null }
export function bibliographyFields(body: string) {
  const values = new Map<string, BibliographyField>()
  let at = body.indexOf(',') + 1, limited = at === 0
  function space() {
    while (at < body.length) {
      if (/\s/.test(body[at])) at++
      else if (body[at] === '%') { const end = body.indexOf('\n', at); at = end < 0 ? body.length : end + 1 }
      else break
    }
  }
  function token(): { value: string; literal: boolean } | null {
    const start = at, open = body[at]
    if (open === '{' || open === '"') {
      at++; let depth = open === '{' ? 1 : 0
      for (; at < body.length; at++) {
        const char = body[at]
        if (char === '\\') { at++; continue }
        if (char === '{') depth++
        else if (char === '}') {
          depth--
          if (open === '{' && depth === 0) return { value: body.slice(start + 1, at++), literal: true }
          if (depth < 0) return null
        } else if (char === '"' && open === '"' && depth === 0) return { value: body.slice(start + 1, at++), literal: true }
      }
      return null
    }
    while (at < body.length && !/[\s,#%]/.test(body[at])) at++
    const value = body.slice(start, at)
    return /^[A-Za-z0-9_:.+/-]+$/.test(value) ? { value, literal: /^\d+$/.test(value) } : null
  }
  while (at > 0 && at < body.length) {
    space()
    if (at >= body.length) break
    if (values.size >= 512) { limited = true; break }
    const nameFrom = at
    const name = /^([A-Za-z][A-Za-z0-9_-]{0,127})\s*=\s*/.exec(body.slice(at, at + 256))
    if (!name) { limited = true; break }
    at += name[0].length; space()
    const start = at, first = token()
    if (!first) { limited = true; break }
    let expression = false, expressionEnd = at
    space()
    while (body[at] === '#') {
      expression = true; at++; space()
      if (!token()) { limited = true; break }
      expressionEnd = at
      space()
    }
    if (limited) break
    const raw = body.slice(start, expressionEnd).trim(), key = name[1].toLowerCase()
    if (values.has(key)) { limited = true; break }
    values.set(key, { raw, value: expression ? raw : first.value, literal: !expression && first.literal, from: start, to: expressionEnd, nameFrom, comma: body[at] === ',' ? at : null })
    if (at >= body.length) break
    if (body[at] !== ',') { limited = true; break }
    at++
  }
  return { values, limited }
}

// SPDX-License-Identifier: AGPL-3.0-only
// The Writer Agent's .bib rules, checked on the Agent's version against the text Writer sent (never the merged text):
// it may fix fields, formatting and duplicates of entries not linked to the library; it may not add an entry (a new
// key, a renamed key, or another entry under a key) and may not change or remove a linked entry (the Papers panel
// updates those). Entries are found the way BibTeX finds them: any "@type{" or "@type(" outside an entry starts one, and
// braces are counted to its end (a % inside an entry is text, e.g. in a URL, never a comment). An entry that does not
// close hides everything after it, so that unreadable tail must be exactly as it was, or the file is not applied.
const OPENER = /^@[ \t]*([A-Za-z]+)[ \t\r\n]*([{(])/
const SKIPPED = new Set(['string', 'preamble', 'comment'])

// { entries: [{ key, text }], tail: offset of an entry that never closes, or null }
export function scanBib(text) {
  const entries = []
  let i = 0, tail = null
  while (i < text.length) {
    const at = text.indexOf('@', i)
    if (at < 0) break
    const match = OPENER.exec(text.slice(at, at + 200))
    if (!match) { i = at + 1; continue }
    const open = at + match[0].length - 1, round = match[2] === '('
    let depth = round ? 0 : 1, end = -1
    for (let j = open + 1; j < text.length; j++) {
      const c = text[j]
      if (c === '{') depth++
      else if (c === '}') { depth--; if (depth < 0) break; if (!round && depth === 0) { end = j; break } }
      else if (round && c === ')' && depth === 0) { end = j; break }
    }
    if (end < 0) { tail = at; break }
    if (!SKIPPED.has(match[1].toLowerCase())) {
      const body = text.slice(open + 1, end), comma = body.indexOf(',')
      entries.push({ key: (comma < 0 ? body : body.slice(0, comma)).trim(), text: text.slice(at, end + 1) })
    }
    i = end + 1
  }
  return { entries, tail }
}

const byKey = scan => {
  const map = new Map()
  for (const entry of scan.entries) { const key = entry.key.toLowerCase(); map.set(key, [...(map.get(key) ?? []), entry.text]) }
  return map
}

export function checkBib({ base, agent, linkedKeys = [] }) {
  const before = scanBib(base), after = scanBib(agent)
  if ((before.tail !== null || after.tail !== null) && (before.tail === null || after.tail === null || base.slice(before.tail) !== agent.slice(after.tail))) return { ok: false, reason: 'unreadable' }
  const was = byKey(before), now = byKey(after)
  for (const key of new Set(linkedKeys.map(value => String(value).toLowerCase()))) {
    const old = was.get(key)
    if (!old) continue
    const next = now.get(key) ?? []
    if (next.length !== old.length || next.some((text, index) => text !== old[index])) return { ok: false, reason: 'bib-linked' }
  }
  for (const [key, list] of now) if (list.length > (was.get(key)?.length ?? 0)) return { ok: false, reason: 'bib-added' }
  return { ok: true }
}

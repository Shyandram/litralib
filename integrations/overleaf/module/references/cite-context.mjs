// SPDX-License-Identifier: AGPL-3.0-only
// The citation being typed inside \cite{…} (natbib/biblatex variants too): the text after the last comma, up to the
// cursor. Library completion searches with it and replaces it with the chosen key.
const CITE = /\\(?:[A-Za-z]*cite[A-Za-z]*\*?|nocite)(?:\s*\[[^\]\n]*\]){0,2}\s*\{([^{}\n\\]*)$/
export function citeQueryAt(before) {
  const match = CITE.exec(String(before).slice(-400))
  if (!match) return null
  const query = match[1].slice(match[1].lastIndexOf(',') + 1).replace(/^\s+/, '')
  return query.length > 100 ? null : { query }
}
// "He, Kaiming and Zhang" -> "He"; "Kaiming He and …" -> "He"
export function firstAuthor(authors = '') {
  const first = String(authors).split(/\s+and\s+|;/i)[0].trim()
  return first.includes(',') ? first.split(',')[0].trim() : first.split(/\s+/).at(-1) || ''
}

// SPDX-License-Identifier: AGPL-3.0-only
// Writer's words (docs/superpowers/specs/2026-11-21-writer-own-transitions-design.md, decision 2): every interface
// string says "Writer" where Overleaf's says "Overleaf", in the browser (i18n.ts) and on server pages
// (Translations.mjs). Only the capitalised product name changes, so addresses such as overleaf.com keep working;
// "an Overleaf" becomes "a Writer".
const article = /\b([Aa])n Overleaf\b/g
const name = /\bOverleaf\b/g

export function writerWords(strings) {
  const result = {}
  for (const [key, value] of Object.entries(strings)) {
    result[key] = typeof value === 'string' ? value.replace(article, '$1 Writer').replace(name, 'Writer') : value
  }
  return result
}

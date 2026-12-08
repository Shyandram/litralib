// SPDX-License-Identifier: AGPL-3.0-only
// Whole-line framing for an insertion at `at` in `text` (shared by server tests and the browser, which frames at the
// exact dispatch position): a newline before unless `at` starts a line, one after unless `at` ends a line. The marker
// comment therefore always ends its own line and never comments out the author's text, and no blank line appears.
export function frameAt(body, text, at) {
  const lineStart = at === 0 || text[at - 1] === '\n', lineEnd = at === text.length || text[at] === '\n'
  return (lineStart ? '' : '\n') + body + (lineEnd ? '' : '\n')
}

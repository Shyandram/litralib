// SPDX-License-Identifier: AGPL-3.0-only
import { headingTitle } from './lattice/latex-heading-title'

// First-party renderer tables at the recorded Lattice pin. Commands outside
// this conservative vocabulary stay in native TeX form, including all their
// arguments/stars/whitespace. Do not partially interpret an unknown macro.
const knownCommands = new Set(`
  textbf textit textsl textsc textup textmd textrm textsf texttt textnormal
  emph underline mbox hbox text uppercase lowercase MakeUppercase MakeLowercase
  label footnote thanks index footnotemark hspace vspace phantom
  protect relax noindent nobreak boldmath unboldmath bfseries itshape scshape
  slshape upshape mdseries rmfamily sffamily ttfamily normalfont bf it sc sl rm sf
  tt em small large Large footnotesize quad qquad newline linebreak ldots dots
  textendash textemdash S P copyright pounds ss o O ae AE oe OE aa AA l L i j
  LaTeX TeX u v H r c k d b texorpdfstring
`.trim().split(/\s+/))

export function formatOutlineTitle(title: string): string {
  // Bound recursive renderer work on the editor thread. Unsupported display
  // math is preserved whole; the original renderer handles inline math only.
  if (title.length > 4096 || /[^\S ]/.test(title) || /\\[\[\]]/.test(title)) return title
  let braces = 0, math: string | null = null
  for (let index = 0; index < title.length; index++) {
    if (title[index] === '\\') {
      const pair = title.slice(index, index + 2)
      if (pair === '\\(' && math === null) math = '\\)'
      else if (pair === '\\)' && math === '\\)') math = null
      else if (pair === '\\)' && math === null) return title
      if (math === null && pair !== '\\)') {
        const word = /^[A-Za-z]+/.exec(title.slice(index + 1))?.[0]
        if (word) {
          if (!knownCommands.has(word) || title[index + 1 + word.length] === '*') return title
          index += word.length
          continue
        }
      }
      index++ // Escaped braces/dollars do not change nesting or math state.
      continue
    }
    if (title[index] === '$' && math !== '\\)') {
      const delimiter = title.startsWith('$$', index) ? '$$' : '$'
      if (math === null) math = delimiter
      else if (math === delimiter) math = null
      index += delimiter.length - 1
    }
    if (title[index] === '{' && ++braces > 64) return title
    if (title[index] === '}' && --braces < 0) return title
  }
  if (braces || math) return title
  try { return headingTitle(title) } catch { return title }
}

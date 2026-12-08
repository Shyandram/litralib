// SPDX-License-Identifier: AGPL-3.0-only
// Reading notes inserted into a draft as TeX comment lines with a provenance header that names the kind:
// original (the paper's abstract), personal (your note) or generated (the saved Pi summary, not reviewed).
// Every line starts with "% ", so nothing reaches the PDF and no line can leak into the prose.
export const SUMMARY_LABELS = { tldr: 'In short', problem: 'Problem', method: 'Method', contributions: 'Contributions', results: 'Results', limitations: 'Limitations', takeaways: 'Takeaways' }
const MAX_LINES = 200

// One logical line per output line: CR/LF, lone CR, U+2028/2029 and other control characters can't start an
// unprefixed line (CodeMirror also splits on a lone CR).
export const noteLines = text => String(text ?? '').replace(/\r\n?|[\u2028\u2029\u0085\v\f]/g, '\n').replace(/[\x00-\x08\x0e-\x1f\x7f]/g, '').replace(/\t/g, ' ').split('\n').map(line => line.trimEnd())
const oneLine = (text, max = 300) => noteLines(text).join(' ').replace(/\s+/g, ' ').trim().slice(0, max)
const where = item => item.source === 'pdf' ? `PDF p. ${item.page}` : /^online:/.test(item.source) ? `online copy p. ${item.page}` : /^slides/.test(item.source) ? `slide ${item.page}` : `p. ${item.page}`

// item: { kind: 'abstract' } | { kind: 'note', note } | { kind: 'summary', field }; notes: the reading notes read for
// `key`; link: library URL for provenance or ''. Returns the comment block (no surrounding newlines) or throws.
export function noteInsertion({ kind, note, field }, notes, key, link = '') {
  const paper = `${oneLine(notes.title) || 'Untitled paper'} [${oneLine(key, 120)}]`
  let header, body
  if (kind === 'abstract') {
    if (!notes.abstract?.trim()) throw new Error('This paper has no abstract in the library.')
    header = `From the paper (abstract) — ${paper}`
    body = noteLines(notes.abstract)
  } else if (kind === 'note') {
    if (!note?.comment?.trim()) throw new Error('Choose one of your notes.')
    header = `My note, ${where(note)} — ${paper}`
    body = [...(note.quote ? [`On: “${oneLine(note.quote, 600)}”`] : []), ...noteLines(note.comment)]
  } else if (kind === 'summary') {
    const values = notes.summary?.fields?.[field]
    if (!SUMMARY_LABELS[field] || !Array.isArray(values) || !values.length) throw new Error('Choose part of the summary.')
    const date = /^\d{4}-\d{2}-\d{2}/.exec(notes.summary.createdAt || '')?.[0]
    header = `Generated summary (Pi${date ? ', ' + date : ''}, ${notes.summary.status === 'outdated' ? 'outdated: the paper changed since' : 'current'}, not reviewed), ${SUMMARY_LABELS[field]} — ${paper}`
    body = values.length === 1 ? noteLines(values[0]) : values.flatMap(value => noteLines(value).map((line, index) => (index ? '  ' : '- ') + line))
  } else throw new Error('Choose a reading note.')
  while (body.length && !body.at(-1).trim()) body.pop()
  while (body.length && !body[0].trim()) body.shift()
  const lines = [header, ...body.slice(0, MAX_LINES), ...(body.length > MAX_LINES ? ['[shortened]'] : []), ...(link ? [`LitraLib: ${oneLine(link, 600)}`] : [])]
  return lines.map(line => line ? '% ' + line : '%').join('\n')
}

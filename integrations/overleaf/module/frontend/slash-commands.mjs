// SPDX-License-Identifier: AGPL-3.0-only
// The slash menu (Release 5, calm editor): the commands "/" offers at the cursor, which of them show for what was
// typed and for whom, and when a typed "/" opens the menu at all. Pure; the editor side is slash-menu.ts.

// needs: 'agent' (the Agent works for this person), 'points' (own research-map points in this section).
export const SLASH_COMMANDS = Object.freeze([
  { id: 'section', title: 'Section', keywords: ['heading', 'chapter'], group: 'Structure' },
  { id: 'subsection', title: 'Subsection', keywords: ['heading'], group: 'Structure' },
  { id: 'subsubsection', title: 'Subsubsection', keywords: ['heading'], group: 'Structure' },
  { id: 'bullets', title: 'Bulleted list', keywords: ['itemize', 'list', 'bullet'], group: 'Structure' },
  { id: 'numbers', title: 'Numbered list', keywords: ['enumerate', 'list', 'number'], group: 'Structure' },
  { id: 'figure', title: 'Figure', keywords: ['image', 'picture', 'graphic', 'includegraphics'], group: 'Insert' },
  { id: 'table', title: 'Table', keywords: ['tabular', 'grid'], group: 'Insert' },
  { id: 'inline-math', title: 'Inline math', keywords: ['formula', 'math', 'dollar'], group: 'Insert' },
  { id: 'display-math', title: 'Display equation', keywords: ['equation', 'formula', 'math'], group: 'Insert' },
  { id: 'footnote', title: 'Footnote', keywords: ['note'], group: 'Insert' },
  { id: 'cite', title: 'Cite a source', keywords: ['citation', 'reference', 'bib', 'paper'], group: 'Cite' },
  { id: 'ask-agent', title: 'Ask the Agent', keywords: ['ai', 'help', 'rewrite'], group: 'Agent', needs: 'agent' },
  { id: 'draft-points', title: 'Draft from these points', keywords: ['argument', 'map', 'write'], group: 'Agent', needs: 'points' },
].map(command => Object.freeze({ ...command, keywords: Object.freeze(command.keywords) })))

export const SLASH_ROWS = 8
const QUERY_MAX = 20

// The commands for `query` (what follows "/"): title prefixes first, then word prefixes in the title, then keyword
// prefixes; each kind keeps the list's order. A person who cannot edit gets none; "Draft from these points" also
// needs the Agent.
export function filterCommands(query, can = {}) {
  if (!can.write) return []
  const allowed = SLASH_COMMANDS.filter(command => !command.needs || (command.needs === 'agent' ? can.agent : can.agent && can.points))
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return allowed.slice(0, SLASH_ROWS)
  const rank = command => {
    const title = command.title.toLowerCase()
    if (title.startsWith(q)) return 0
    if (title.split(/\s+/).some(word => word.startsWith(q))) return 1
    if (command.keywords.some(word => word.startsWith(q))) return 2
    return -1
  }
  return allowed.map(command => [rank(command), command]).filter(([score]) => score >= 0)
    .sort((a, b) => a[0] - b[0]).map(([, command]) => command).slice(0, SLASH_ROWS)
}

// Whether the text before the cursor ends in a slash query: "/" at the line start or after whitespace, followed by
// up to 20 letters or dashes, outside a comment, verbatim text and a command's argument. Returns the offset of the
// "/" within the line and the query, or null.
export function slashTrigger(lineText, column, context = {}) {
  if (context.inComment || context.inVerbatim || context.inArgument || context.inMath) return null
  const before = String(lineText ?? '').slice(0, column)
  const match = /(^|\s)\/([A-Za-z-]*)$/.exec(before)
  if (!match || match[2].length > QUERY_MAX) return null
  return { from: match.index + match[1].length, query: match[2] }
}

// What an insert command types in place of "/query": the text and where the cursor goes in it. The Agent rows
// type nothing (null). "Cite a source" leaves the cursor in \cite{} so the citation completion opens there.
const TEMPLATES = {
  section: '\\section{|}', subsection: '\\subsection{|}', subsubsection: '\\subsubsection{|}',
  bullets: '\\begin{itemize}\n\t\\item |\n\\end{itemize}', numbers: '\\begin{enumerate}\n\t\\item |\n\\end{enumerate}',
  figure: '\\begin{figure}[htbp]\n\t\\centering\n\t\\includegraphics[width=0.8\\linewidth]{|}\n\t\\caption{Caption}\n\t\\label{fig:label}\n\\end{figure}',
  table: '\\begin{table}[htbp]\n\t\\centering\n\t\\begin{tabular}{ll}\n\t\t| & \\\\\n\t\t & \\\\\n\t\\end{tabular}\n\t\\caption{Caption}\n\t\\label{tab:label}\n\\end{table}',
  'inline-math': '\\(|\\)', 'display-math': '\\[\n\t|\n\\]', footnote: '\\footnote{|}', cite: '\\cite{|}',
}
export function slashTemplate(id) {
  const raw = TEMPLATES[id]
  if (!raw) return null
  const cursor = raw.indexOf('|')
  return { text: raw.slice(0, cursor) + raw.slice(cursor + 1), cursor }
}

// Where the cursor is: behind an unescaped % on its line, inside a verbatim-like environment, or inside a command's
// argument that is still open on this line (\url{ ..., \label{ ...). docBefore is the document up to the cursor.
const VERBATIM = /\\(begin|end)\{(verbatim|lstlisting|minted|comment)\*?\}/g
export function slashContext(lineBefore, docBefore) {
  const line = String(lineBefore ?? ''), doc = String(docBefore ?? '')
  let open = 0
  for (const match of doc.matchAll(VERBATIM)) open = match[1] === 'begin' ? open + 1 : Math.max(0, open - 1)
  // Inline math still open on this line: an odd number of unescaped $, or a \( with no \) after it.
  const plain = line.replace(/\\\\/g, '  ')
  const dollars = (plain.match(/(?<!\\)\$/g) || []).length
  const paren = plain.lastIndexOf('\\('), closed = plain.lastIndexOf('\\)')
  return {
    // A % after an even run of backslashes (none, or \\ escaped backslashes) starts a comment.
    inComment: /(^|[^\\])(\\\\)*%/.test(line),
    inMath: dollars % 2 === 1 || paren > closed,
    inVerbatim: open > 0,
    inArgument: /\\[A-Za-z]+\*?(\[[^\]]*\])?\{[^{}]*$/.test(line),
  }
}

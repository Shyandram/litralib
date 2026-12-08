// SPDX-License-Identifier: AGPL-3.0-only
// The last compile's messages for the Writer Agent (.litralib/compile.md). The Agent panel sends the log entries the
// author's PDF preview already holds (the server never reaches into the compiler). Only a wrong outer shape is refused;
// inside, real CE entries vary (no line, a line as text, no file or message, other levels), so odd entries are kept
// as far as they are readable and unknown levels are left out. Errors come first, then warnings, then bad boxes.
import { AgentError } from './client.mjs'

export const COMPILE_LIMITS = Object.freeze({ received: 200, entries: 40, message: 300, file: 500, text: 20_000 })
const LEVELS = ['error', 'warning', 'typesetting']
const UNREADABLE = 'The compile messages could not be read. Compile again.'

// null: no compile in the author's browser. Otherwise { entries, counts } (counts are of every entry received).
export function parseCompile(value) {
  if (value === undefined || value === null) return null
  if (typeof value !== 'object' || Array.isArray(value) || !Array.isArray(value.entries) || value.entries.length > COMPILE_LIMITS.received) throw new AgentError(400, UNREADABLE)
  const kept = []
  for (const item of value.entries) {
    if (!item || typeof item !== 'object' || !LEVELS.includes(item.level)) continue
    const number = typeof item.line === 'number' ? item.line : typeof item.line === 'string' && /^\d+$/.test(item.line.trim()) ? Number(item.line) : NaN
    kept.push({
      level: item.level,
      file: typeof item.file === 'string' ? item.file.trim().slice(0, COMPILE_LIMITS.file) : '',
      line: Number.isSafeInteger(number) && number >= 0 ? number : null,
      message: typeof item.message === 'string' ? item.message.replace(/\s+/g, ' ').trim().slice(0, COMPILE_LIMITS.message) : '',
    })
  }
  const counts = Object.fromEntries(LEVELS.map(level => [level, kept.filter(item => item.level === level).length]))
  const entries = LEVELS.flatMap(level => kept.filter(item => item.level === level)).slice(0, COMPILE_LIMITS.entries)
  return { entries, counts }
}

// A log file name as a project path: "./x", the compile folder's absolute path, or relative to the main document's
// folder; kept as given when no project file matches.
function projectPath(file, paths, mainPath) {
  if (!file) return ''
  const name = file.replace(/^(\.\/)+/, '')
  if (paths.has(name)) return name
  const dir = mainPath.includes('/') ? mainPath.slice(0, mainPath.lastIndexOf('/') + 1) : ''
  if (dir && paths.has(dir + name)) return dir + name
  const parts = name.split('/')
  for (let i = 1; i < parts.length; i++) {
    const tail = parts.slice(i).join('/')
    if (paths.has(tail)) return tail
    if (dir && paths.has(dir + tail)) return dir + tail
  }
  return name
}
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`

export function compileFile(compile, { paths = new Set(), mainPath = '' } = {}) {
  if (!compile) return '# Last compile\nNo compile result was available in the author\'s browser when this request was sent.\n'
  const { counts, entries } = compile
  if (!entries.length) return '# Last compile\nThe last compile had no errors, warnings or bad boxes.\n'
  const head = ['# Last compile', `${plural(counts.error, 'error')}, ${plural(counts.warning, 'warning')}, ${plural(counts.typesetting, 'bad box')}${entries.length < counts.error + counts.warning + counts.typesetting ? ` (the first ${entries.length} are listed, errors first)` : ''}.`, '']
  const lines = entries.map(item => {
    const file = projectPath(item.file, paths, mainPath)
    const where = file ? `${file}${item.line !== null ? ':' + item.line : ''} · ` : ''
    return `- ${item.level === 'typesetting' ? 'bad box' : item.level} · ${where}${item.message || '(no message)'}`
  })
  return (head.join('\n') + '\n' + lines.join('\n') + '\n').slice(0, COMPILE_LIMITS.text)
}

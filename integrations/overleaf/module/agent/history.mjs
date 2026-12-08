// SPDX-License-Identifier: AGPL-3.0-only
// The History note (docs/superpowers/specs/2026-11-11-agent-history-design.md, part 4): .litralib/history.md, a
// read-only digest of the paper's recent History for questions about earlier versions. It lists the versions of the
// last 30 days (when, who, which files, whether the Agent made it, labels), then what changed in three windows (the
// last day, the week, the month) as bounded line diffs. People are named by their names only, never an email.
// Pure: native.mjs reads project-history (readHistory) and passes what it read.
import { lineDiff } from './merge.mjs'

export const HISTORY_LIMITS = Object.freeze({ days: 30, versions: 80, windows: [[0, 1], [1, 7], [7, 30]], files: 8, fileChars: 1500, windowChars: 9000, total: 40_000, diffs: 24, timeoutMs: 8000 })
export const ORIGIN_MARK = Object.freeze({ 'litralib-agent': 'via Agent', 'litralib-agent-undo': 'Agent change undone', 'file-restore': 'restored a file', 'project-restore': 'restored the project', 'litralib-git': 'Git', upload: 'upload' })
const WINDOW_TITLES = ['Last 24 hours', '1–7 days ago', '8–30 days ago']
const DAY = 86_400_000
const MORE = '(more changes not shown)'
const when = ms => new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
const plain = (text, limit) => { const value = String(text ?? '').replace(/\s+/g, ' ').trim(); return value.length <= limit ? value : value.slice(0, limit - 1) + '…' }

// Which window a version ending at endTs falls in (0, 1, 2), or -1 when it is older than the last one.
export function windowOf(endTs, now, limits = HISTORY_LIMITS) {
  const age = Math.max(0, now - endTs) / DAY
  return limits.windows.findIndex(([from, to]) => age >= from && age < to)
}

// What to diff: per window and file, from the first version in the window to the last. Files the request is about
// (prefer) first, then those touched most often; at most `files` a window and `diffs` in all.
export function pickDiffs(versions, { now, prefer = [] }, limits = HISTORY_LIMITS) {
  const windows = limits.windows.map(() => ({ from: Infinity, to: -Infinity, files: new Map() }))
  for (const version of versions) {
    const index = windowOf(version?.meta?.end_ts, now, limits)
    if (index < 0 || !Number.isInteger(version.fromV) || !Number.isInteger(version.toV)) continue
    const window = windows[index]
    window.from = Math.min(window.from, version.fromV); window.to = Math.max(window.to, version.toV)
    for (const pathname of version.pathnames ?? []) window.files.set(pathname, (window.files.get(pathname) ?? 0) + 1)
  }
  const rank = pathname => { const at = prefer.indexOf(pathname); return at < 0 ? prefer.length : at }
  const picks = []
  windows.forEach((window, index) => {
    const order = [...window.files.keys()]
    const files = order.sort((a, b) => rank(a) - rank(b) || window.files.get(b) - window.files.get(a))
    for (const pathname of files.slice(0, limits.files)) picks.push({ window: index, pathname, from: window.from, to: window.to })
  })
  return picks.slice(0, limits.diffs)
}

// A project-history diff ([{ u } | { i } | { d }]) as changed lines (- and +) with one unchanged line around them,
// at most fileChars characters.
export function renderDiff(parts, limits = HISTORY_LIMITS) {
  if (!Array.isArray(parts)) return '(not a text file)'
  const before = parts.map(part => part.u ?? part.d ?? '').join(''), after = parts.map(part => part.u ?? part.i ?? '').join('')
  const { hunks, more } = lineDiff(before, after, { context: 1, lines: 400, chars: 300 })
  const out = []
  let length = 0, cut = more
  fill: for (const [index, hunk] of hunks.entries()) {
    for (const line of [...(index ? ['  …'] : []), ...hunk.lines.map(([kind, text]) => (kind === ' ' ? '  ' : kind + ' ') + text)]) {
      if (length + line.length + 1 + MORE.length > limits.fileChars) { cut = true; break fill }
      out.push(line); length += line.length + 1
    }
  }
  if (cut) out.push(MORE)
  return out.join('\n')
}

const nameOf = (user, names) => {
  if (user === null || user === undefined) return 'Overleaf'
  const id = typeof user === 'string' ? user : String(user.id ?? user._id ?? '')
  return names.get(id) ? plain(names.get(id), 80) : 'A collaborator'
}

// The note itself, at most `total` characters. versions: summarized updates, newest first; labels: project labels;
// names: Map of user id to name; diffs: [{ window, pathname, parts }] (pickDiffs order).
export function historyNote({ versions = [], labels = [], names = new Map(), diffs = [], now }, limits = HISTORY_LIMITS) {
  const head = ['# Project history (read-only)', '', `The project's versions in the last ${limits.days} days, newest first (when · who · files). "via Agent" marks a change the Agent made for someone.`, '']
  let text = head.join('\n'), length = text.length
  const add = piece => { if (length + piece.length > limits.total) return false; text += piece; length += piece.length; return true }
  const recent = versions.filter(version => windowOf(version?.meta?.end_ts, now, limits) >= 0).slice(0, limits.versions)
  for (const version of recent) {
    const users = Array.isArray(version.meta.users) && version.meta.users.length ? version.meta.users : [null]
    const who = [...new Set(users.map(user => nameOf(user, names)))].join(', ')
    const mark = ORIGIN_MARK[version.meta.origin?.kind]
    const paths = version.pathnames ?? []
    const files = paths.length ? paths.slice(0, 6).join(', ') + (paths.length > 6 ? `, and ${paths.length - 6} more` : '') : 'files added, renamed or removed'
    const named = labels.filter(label => Number.isInteger(label?.version) && label.version >= version.fromV && label.version <= version.toV).map(label => ` · label "${plain(label.comment, 120).replaceAll('"', "'")}"`).join('')
    if (!add(plain(`- ${when(version.meta.end_ts)} · ${who}${mark ? ` (${mark})` : ''} · ${files}${named}`, 400) + '\n')) break
  }
  if (!recent.length) add('(No versions in this time.)\n')
  for (const [index, title] of WINDOW_TITLES.entries()) {
    const shown = diffs.filter(diff => diff.window === index)
    if (!shown.length) continue
    let section = `\n## ${title}\n`
    for (const diff of shown) {
      const piece = `\n### ${diff.pathname}\n${renderDiff(diff.parts, limits)}\n`
      if (section.length + piece.length > limits.windowChars) break
      section += piece
    }
    if (!add(section)) break
  }
  return text
}

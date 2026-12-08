// SPDX-License-Identifier: AGPL-3.0-only
// The Git dialogs' wording and small decisions (docs/superpowers/specs/2026-11-10-writer-git-design.md): what a pull,
// push or replace result says, the choice per conflicted file, a replace's preview, skip reasons in plain words, the
// last-sync line, the project name an address suggests, which saved access fits an address, whose job is running, and
// the wording that depends on the hosts in use (the credentials route's `hosts`: GitHub only when the server has it
// switched on), and the git clone line a person may paste from Overleaf's Git menu (read, never run). Plain strings only
// (the dialogs set them as text). No imports, so it also runs under node's test runner.
export const CHANGED_TITLE = 'Changed in Writer:'
export const KEPT_TITLE = 'Left as they are because they were edited meanwhile:'
export const SKIPPED_TITLE = 'Not brought into Writer:'
export const CONFLICT_TITLE = 'These files changed in both places:'
export const WORKING = 'Working...'
export const REWRITTEN_TEXT = 'The repository\'s history was rewritten. Writer will line up with the new history; files that differ will be listed.'
export const CONTINUE_REWRITTEN = 'Continue with the new history'
export const WRITER_ONLY_TITLE = 'In Writer but not in the repository\'s new history:'
export const KIND = { ssh: 'SSH key', overleaf: 'Overleaf token' }
export const ADD_LABEL = { ssh: 'Add SSH key', overleaf: 'Add Overleaf token' }
export const TOKEN_HELP = 'Paste a git authentication token from Overleaf (Account settings > Git integration). It is stored encrypted and never shown again.'
const HINT = {
  both: 'GitHub: git@github.com:owner/name.git with an SSH key. Overleaf: https://git.overleaf.com/<project id> with a git token.',
  overleaf: 'Overleaf: https://git.overleaf.com/<project id>, with a git token from your Overleaf account settings. You can paste the git clone line from Overleaf\'s Git menu.',
}

// The hosts the server offers, in a fixed order; anything it did not send reads as Overleaf only.
export const cleanHosts = hosts => Array.isArray(hosts) && hosts.includes('github') ? ['github', 'overleaf'] : ['overleaf']
const withGithub = hosts => cleanHosts(hosts).includes('github')
export const addressHint = hosts => withGithub(hosts) ? HINT.both : HINT.overleaf
// GitHub takes an SSH key, Overleaf a token.
export const canAddKind = (kind, hosts) => kind === 'overleaf' || (kind === 'ssh' && withGithub(hosts))
export const addKinds = hosts => ['ssh', 'overleaf'].filter(kind => canAddKind(kind, hosts))
// New project's Git item, its dialog's title and its button: "Import from Overleaf" while Overleaf is the only host
// (production; also until the server has said), "From Git" with GitHub on.
export const newProjectWords = hosts => withGithub(hosts)
  ? { menu: 'From Git...', title: 'New project from Git', button: 'Create' }
  : { menu: 'Import from Overleaf...', title: 'Import from Overleaf', button: 'Import' }

// The git clone line from Overleaf's Git menu, or an Overleaf address alone -> { remote, name, branch } | null. A copy of
// the server's module/git/address.mjs readCloneLine (and the library's Writing page's), kept word for word:
// tests/git-clone-line.test.mjs checks the three agree.
const LINE_ADDRESSES = [
  /^https:\/\/(?:[A-Za-z0-9._-]{1,64}@)?git\.overleaf\.com\/([a-f0-9]{24})\/?$/i,
  /^https:\/\/(?:[A-Za-z0-9._-]{1,64}@)?www\.overleaf\.com\/project\/([a-f0-9]{24})\/?$/i,
]
const LINE_FLAGS = new Set(['-q', '--quiet', '-v', '--verbose', '--progress', '--single-branch', '--no-single-branch', '--no-tags'])
const SHELL = /[;&|$`<>\\(){}[\]*?!#~"']/
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/
const NAME_MAX = 150
const goodBranch = name => typeof name === 'string' && BRANCH.test(name) && !name.includes('..') && !name.includes('//') && !name.includes('@{') && !name.endsWith('/') && !name.endsWith('.lock') && !name.endsWith('.')
const lineAddress = text => { for (const form of LINE_ADDRESSES) { const match = form.exec(text); if (match) return 'https://git.overleaf.com/' + match[1].toLowerCase() } return null }
function words(text) {
  const out = []
  let at = 0
  while (at < text.length) {
    const char = text[at]
    if (char === ' ' || char === '\t') { at++; continue }
    if (char === '"' || char === "'") {
      const end = text.indexOf(char, at + 1)
      if (end < 0) return null
      const after = text[end + 1]
      if (after !== undefined && after !== ' ' && after !== '\t') return null
      out.push({ value: text.slice(at + 1, end), quoted: true })
      at = end + 1
      continue
    }
    let end = at
    while (end < text.length && text[end] !== ' ' && text[end] !== '\t') end++
    const value = text.slice(at, end)
    if (SHELL.test(value)) return null
    out.push({ value, quoted: false })
    at = end
  }
  return out
}
export function readCloneLine(text) {
  if (typeof text !== 'string') return null
  text = text.trim()
  if (!text || text.length > 2048 || /[\x00-\x08\x0a-\x1f\x7f]/.test(text)) return null
  const list = words(text)
  if (!list || !list.length) return null
  if (list.length === 1) { const remote = lineAddress(list[0].value); return remote ? { remote, name: '', branch: '' } : null }
  if (list[0].quoted || list[0].value !== 'git' || !list[1] || list[1].quoted || list[1].value !== 'clone') return null
  let at = 2, branch = null
  while (at < list.length && !list[at].quoted && list[at].value.startsWith('-')) {
    const flag = list[at].value
    if (LINE_FLAGS.has(flag)) { at++; continue }
    let value
    if (flag === '-b' || flag === '--branch') { value = list[at + 1]?.value; at += 2 }
    else if (flag.startsWith('--branch=')) { value = flag.slice('--branch='.length); at++ }
    else return null
    if (branch !== null || !goodBranch(value)) return null
    branch = value
  }
  const remote = at < list.length ? lineAddress(list[at].value) : null
  if (!remote) return null
  const rest = list.slice(at + 1)
  if (rest.length > 1) return null
  let name = ''
  if (rest.length) {
    if (!rest[0].quoted && rest[0].value.startsWith('-')) return null
    name = rest[0].value.trim().slice(0, NAME_MAX).trim()
  }
  return { remote, name, branch: branch ?? '' }
}

const REASONS = {
  link: 'a symbolic link',
  submodule: 'a submodule',
  'too large': 'too large for Writer',
  'too many files': 'over the 2000-file limit',
  name: 'a name Writer cannot use',
  'not written': 'Writer could not save it',
}
export const reasonText = reason => REASONS[reason] ?? 'not supported in Writer'
export const skippedLine = item => `${item?.path ?? ''} (${reasonText(item?.reason)})`

const list = value => Array.isArray(value) ? value : []
// The server sends at most 200 entries of a long list and how many more there are (<list>More).
export const moreLine = count => `...and ${count} more`
const withMore = (items, more) => Number.isSafeInteger(more) && more > 0 ? [...items, moreLine(more)] : items
export const skippedItems = (skipped, more) => withMore(list(skipped).map(skippedLine), more)
const defaultDate = at => { const date = new Date(at); return Number.isNaN(date.getTime()) ? '' : date.toLocaleString() }

// A job's result -> { line, conflicts: [path], lists: [{ title, items: [text] }], rewritten? } (empty lists left out;
// rewritten: true when the person may continue with the repository's new history).
export function resultView(action, result) {
  if (!result || typeof result !== 'object') return { line: '', conflicts: [], lists: [] }
  if (result.status === 'rewritten') {
    const items = withMore(list(result.writerOnly).map(String), result.writerOnlyMore)
    return { line: REWRITTEN_TEXT, conflicts: [], lists: items.length ? [{ title: WRITER_ONLY_TITLE, items }] : [], rewritten: true }
  }
  const side = replaceSide(action)
  if (side) {
    const line = result.status === 'retry' ? 'The repository changed again. Try once more.' : result.status === 'done' ? REPLACED_LINE[side] : ''
    const lists = [{ title: KEPT_TITLE, items: list(result.kept).map(String) }, { title: SKIPPED_TITLE, items: skippedItems(result.skipped, result.skippedMore) }].filter(entry => entry.items.length)
    return { line, conflicts: [], lists }
  }
  const line = result.status === 'conflict' ? CONFLICT_TITLE
    : result.status === 'retry' ? 'The repository changed again. Try once more.'
    : result.status === 'up-to-date' ? 'Already up to date.'
    : action === 'push' ? (result.pushed === false ? 'Nothing new to push.' : 'Pushed.')
    : 'Pulled.'
  const lists = [
    { title: CHANGED_TITLE, items: list(result.changed).map(String) },
    { title: KEPT_TITLE, items: list(result.kept).map(String) },
    { title: SKIPPED_TITLE, items: skippedItems(result.skipped, result.skippedMore) },
  ].filter(entry => entry.items.length)
  const conflicts = result.status === 'conflict' ? list(result.conflicts).map(String) : []
  // Only for a conflict, only when any: groups (conflicted paths that must take one side together), conflictsMore
  // (conflicted paths past the listed ones) and note (the server's sentence on why a choice was refused).
  if (result.status !== 'conflict') return { line, conflicts, lists }
  const groups = list(result.groups).filter(Array.isArray).map(group => group.map(String))
  return { line, conflicts, lists, ...(groups.length ? { groups } : {}), ...(Number.isSafeInteger(result.conflictsMore) && result.conflictsMore > 0 ? { conflictsMore: result.conflictsMore } : {}),
    ...(typeof result.message === 'string' && result.message ? { note: result.message } : {}) }
}

// A choice per conflicted file ({ path: 'writer' | 'repository' }, own properties only, so any path is safe as a key).
export const ALL_WRITER = 'Use Writer\'s for all'
export const ALL_REPOSITORY = 'Use the repository\'s for all'
export const CONTINUE = 'Continue'
export const SIDE_LABEL = { writer: 'Writer', repository: 'Repository' }
const isSide = side => side === 'writer' || side === 'repository'
export const choiceOf = (choices, path) => choices && Object.hasOwn(choices, path) && isSide(choices[path]) ? choices[path] : ''
export const choose = (choices, path, side) => isSide(side) ? { ...(choices ?? {}), [path]: side } : { ...(choices ?? {}) }
export const chooseAll = (conflicts, side) => Object.fromEntries(list(conflicts).map(path => [path, side]))
export const allChosen = (conflicts, choices) => list(conflicts).length > 0 && list(conflicts).every(path => choiceOf(choices, path))
// What Continue sends as prefer: a side for every listed file (null until each has one). A list the server cut short
// (more: how many it left out) takes one side for all, sent as that side's word; mixed sides send nothing.
export const conflictsMoreLine = count => `${moreLine(count)}; choose one side for all, or Pull again after sorting these out.`
export function preferBody(conflicts, choices, more = 0) {
  if (!allChosen(conflicts, choices)) return null
  const sides = list(conflicts).map(path => choiceOf(choices, path))
  if (Number.isSafeInteger(more) && more > 0) return sides.every(side => side === sides[0]) ? sides[0] : null
  return Object.fromEntries(list(conflicts).map((path, at) => [path, sides[at]]))
}
// Paths of one conflict (a file renamed or moved on one side) take one side together: one row, one choice. The rows in
// the list's order (a group where its first listed path is); a path the list lacks, or that an earlier group took, is
// left out of a group, and a group left with one path is an ordinary row. -> [{ paths: [path], together }]
export const TOGETHER_TITLE = 'These belong together (a file was renamed or moved):'
export function conflictRows(conflicts, groups) {
  const listed = list(conflicts).map(String), owner = new Map()
  for (const group of list(groups)) {
    const paths = [...new Set(list(group).map(String))].filter(path => listed.includes(path) && !owner.has(path))
    if (paths.length > 1) for (const path of paths) owner.set(path, paths)
  }
  const rows = [], done = new Set()
  for (const path of listed) {
    if (done.has(path)) continue
    const paths = owner.get(path) ?? [path]
    for (const item of paths) done.add(item)
    rows.push({ paths: listed.filter(item => paths.includes(item)), together: paths.length > 1 })
  }
  return rows
}
export const rowLabel = row => row.together ? `${TOGETHER_TITLE} ${row.paths.join(', ')}` : row.paths[0]
export const chooseRow = (choices, row, side) => row.paths.reduce((current, path) => choose(current, path, side), choices ?? {})
export const rowChoice = (choices, row) => { const side = choiceOf(choices, row.paths[0]); return side && row.paths.every(path => choiceOf(choices, path) === side) ? side : '' }

// Replace one side with the other: the section, its two buttons, the preview's summary and sample paths, and the
// finished line. preview: { overwrite, remove, add, sample: { overwrite: [path], remove: [path] } } from the server.
export const REPLACE_TITLE = 'Replace one side'
export const REPLACE_BUTTON = { writer: 'Replace Writer\'s files with the repository\'s...', repository: 'Replace the repository\'s files with Writer\'s...' }
export const REPLACE_CONFIRM = 'Replace'
export const MATCH_TEXT = 'Both sides already match.'
export const OVERWRITTEN_TITLE = 'Overwritten:'
export const REMOVED_TITLE = 'Removed:'
export const REPLACED_LINE = { writer: 'Writer now matches the repository.', repository: 'The repository now matches Writer.' }
const amount = value => Number.isSafeInteger(value) && value > 0 ? value : 0
// The job's action -> its side ('replace-writer' -> 'writer'), or null for any other action.
export const replaceSide = action => action === 'replace-writer' ? 'writer' : action === 'replace-repository' ? 'repository' : null
// What Replace sends as confirm: the counts the person saw and the preview's check (the server decides on the check,
// an opaque hash of exactly which files, so a different file in the same count is refused).
export const replaceConfirm = preview => ({ overwrite: amount(preview?.overwrite), remove: amount(preview?.remove), add: amount(preview?.add), ...(typeof preview?.check === 'string' ? { check: preview.check } : {}) })
export const bothMatch = preview => { const { overwrite, remove, add } = replaceConfirm(preview); return !overwrite && !remove && !add }
export function replaceSummary(side, preview) {
  if (bothMatch(preview)) return MATCH_TEXT
  const { overwrite, remove, add } = replaceConfirm(preview)
  const files = `${overwrite} ${overwrite === 1 ? 'file' : 'files'}`
  return side === 'repository'
    ? `${files} in the repository will be overwritten and ${remove} removed; ${add} added. Earlier versions stay in its Git history.`
    : `${files} in Writer will be overwritten and ${remove} removed; ${add} added. Earlier versions stay in History.`
}
// The sample paths under Overwritten: and Removed:, each ending with how many more there are.
export function replaceSamples(preview) {
  const counts = replaceConfirm(preview)
  return [['overwrite', OVERWRITTEN_TITLE], ['remove', REMOVED_TITLE]].map(([key, title]) => {
    const items = list(preview?.sample?.[key]).map(String).slice(0, counts[key])
    return { title, items: withMore(items, counts[key] - items.length) }
  }).filter(entry => entry.items.length)
}

// The last sync's action in words: a replace says what it replaced; clone, pull and push as they are.
const SYNC_WORDS = { clone: 'clone', pull: 'pull', push: 'push', 'replace-writer': 'replaced Writer\'s files', 'replace-repository': 'replaced the repository\'s files' }
export function lastSyncLine(lastSync, format = defaultDate) {
  if (!lastSync) return 'Not synced yet'
  const action = Object.hasOwn(SYNC_WORDS, lastSync.action) ? SYNC_WORDS[lastSync.action] : 'sync'
  return `Last synced ${format(lastSync.at)} by ${lastSync.name || 'someone'} (${action})`
}

// The repository's name from an address (git@github.com:o/name.git -> name), at most 150 characters.
export function defaultProjectName(address) {
  const text = String(address ?? '').trim().replace(/[\x00-\x1f\x7f]/g, '').replace(/\/+$/, '')
  const last = text.split(/[/:]/).pop() ?? ''
  return last.replace(/\.git$/i, '').slice(0, 150)
}

// What a pasted address fills in while the person has not typed them: the project name (a git clone line's folder
// name, else what the address suggests) and the branch (the line's -b). A line Writer does not read fills in nothing.
export function pastedFields(address) {
  const line = readCloneLine(address)
  if (line) return { name: line.name || defaultProjectName(line.remote), branch: line.branch }
  if (/^git\s/.test(String(address ?? '').trim())) return { name: '', branch: '' }
  return { name: defaultProjectName(address), branch: '' }
}

// Which host an address names, as the server reads it (module/git/address.mjs); null when it is none of them.
export function hostOf(address) {
  if (readCloneLine(address)) return 'overleaf'
  const text = String(address ?? '').trim()
  if (/^git@github\.com:/i.test(text) || /^ssh:\/\/git@github\.com\//i.test(text) || /^https:\/\/github\.com\//i.test(text)) return 'github'
  if (/^https:\/\/(?:[^@/\s]+@)?git\.overleaf\.com\//i.test(text) || /^https:\/\/www\.overleaf\.com\/(?:project|git)\//i.test(text)) return 'overleaf'
  if (/^file:\/\//i.test(text)) return 'test'
  return null
}
// GitHub takes an SSH key, Overleaf a token; the test transport either; an unknown host shows everything.
export const fits = (kind, host) => !host || host === 'test' || (host === 'github' && kind === 'ssh') || (host === 'overleaf' && kind === 'overleaf')
export const credentialsFor = (credentials, address) => { const host = hostOf(address); return list(credentials).filter(item => fits(item?.kind, host)) }

export function credentialLine(credential, format = defaultDate) {
  const date = credential?.createdAt ? format(credential.createdAt) : ''
  return [credential?.label, KIND[credential?.kind] ?? '', credential?.kind === 'ssh' ? credential?.fingerprint : '', date ? 'Added ' + date : ''].filter(Boolean).join(' · ')
}

// The name the server records for a job and a commit (operations.mjs nameOf), from Overleaf's ol-user meta.
export function personName(user) {
  const name = [user?.first_name, user?.last_name].map(part => String(part ?? '').trim()).filter(Boolean).join(' ')
  return name || String(user?.email ?? '').split('@')[0] || 'Writer'
}
// job.mine comes from the server (the job's user is the viewer).
export function jobLine(job) {
  if (!job || job.state !== 'running') return ''
  return job.by && job.mine === false ? `${job.by} is syncing...` : WORKING
}

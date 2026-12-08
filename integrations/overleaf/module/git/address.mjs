// SPDX-License-Identifier: AGPL-3.0-only
// Which repositories Writer may talk to: GitHub over SSH (scp, ssh:// and https:// forms all become one ssh:// address)
// and Overleaf over HTTPS (git, project and git-page addresses become https://git.overleaf.com/<id>). GitHub only when
// the caller says so (github: false refuses every GitHub form, and every refusal then names Overleaf only). A file://
// repository is accepted only inside the test root the caller passes (never set in production). Also the branch and
// Overleaf token checks, and the git clone line Overleaf's Git menu shows (readCloneLine), accepted wherever an address
// is: read, never run.
import fs from 'node:fs'
import path from 'node:path'
import { fail } from '../projects/private.mjs'

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/
const NAME = /^[A-Za-z0-9._-]{1,100}$/
const GITHUB = [/^git@github\.com:([^/]+)\/([^/]+)$/i, /^ssh:\/\/git@github\.com\/([^/]+)\/([^/]+?)\/?$/i, /^https:\/\/github\.com\/([^/]+)\/([^/]+?)\/?$/i]
const OVERLEAF = [/^https:\/\/(?:[A-Za-z0-9._-]{1,64}@)?git\.overleaf\.com\/([a-f0-9]{24})\/?$/i, /^https:\/\/www\.overleaf\.com\/(?:project|git)\/([a-f0-9]{24})\/?$/i]
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/
const TOKEN = /^[A-Za-z0-9_-]{16,256}$/
const refusal = github => () => fail(400, github ? 'Use a GitHub or Overleaf repository address.' : 'Use an Overleaf repository address: https://git.overleaf.com/<project id>.')

function github(owner, name, refused) {
  if (name.endsWith('.git')) name = name.slice(0, -4)
  if (!OWNER.test(owner) || !NAME.test(name) || name === '.' || name === '..') throw refused()
  return { host: 'github', url: `ssh://git@github.com/${owner}/${name}.git`, display: `github.com/${owner}/${name}` }
}

function local(file, testRoot, refused) {
  if (!testRoot || !path.isAbsolute(file)) throw refused()
  let real, root
  try { real = fs.realpathSync(file); root = fs.realpathSync(testRoot) } catch { throw refused() }
  const relative = path.relative(root, real)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw refused()
  return { host: 'test', url: 'file://' + real, display: 'test/' + relative.split(path.sep).join('/') }
}

// The git clone line from Overleaf's Git menu, or an Overleaf address alone: only `git clone`, options that take no value,
// -b/--branch <name>, the address and an optional folder name; anything else (shell syntax outside quotes, other
// options, more words) is refused. -> { remote: 'https://git.overleaf.com/<id>', name, branch } ('' when absent) | null.
// The same rules, word for word, as the library's Writing page (web/public/writing-import.js) and Writer's dialogs
// (frontend/git/git-text.mjs); tests/git-clone-line.test.mjs holds the three to one case table.
const LINE_ADDRESSES = [
  /^https:\/\/(?:[A-Za-z0-9._-]{1,64}@)?git\.overleaf\.com\/([a-f0-9]{24})\/?$/i,
  /^https:\/\/(?:[A-Za-z0-9._-]{1,64}@)?www\.overleaf\.com\/project\/([a-f0-9]{24})\/?$/i,
]
const LINE_FLAGS = new Set(['-q', '--quiet', '-v', '--verbose', '--progress', '--single-branch', '--no-single-branch', '--no-tags'])
const SHELL = /[;&|$`<>\\(){}[\]*?!#~"']/
const NAME_MAX = 150
const goodBranch = name => typeof name === 'string' && BRANCH.test(name) && !name.includes('..') && !name.includes('//') && !name.includes('@{') && !name.endsWith('/') && !name.endsWith('.lock') && !name.endsWith('.')
const lineAddress = text => { for (const form of LINE_ADDRESSES) { const match = form.exec(text); if (match) return 'https://git.overleaf.com/' + match[1].toLowerCase() } return null }
// Words separated by spaces or tabs; a quoted word ('...' or "...") is taken as it is and must stand alone.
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

// An address or a pasted git clone line -> { target: { host, url, display }, name, branch } (name and branch from the
// line, '' otherwise). A line Writer does not read is refused with its own sentence.
export function readRemote(text, options = {}) {
  const line = readCloneLine(text)
  if (line) return { target: parseRemote(line.remote, options), name: line.name, branch: line.branch }
  if (typeof text === 'string' && /^git\s/.test(text.trim())) throw fail(400, 'Paste the address or the git clone line from Overleaf.')
  return { target: parseRemote(text, options), name: '', branch: '' }
}

export function parseRemote(text, { testRoot, github: withGithub = true } = {}) {
  const refused = refusal(withGithub)
  if (typeof text !== 'string') throw refused()
  const line = readCloneLine(text)
  if (line) text = line.remote
  else if (/^git\s/.test(text.trim())) throw fail(400, 'Paste the address or the git clone line from Overleaf.')
  text = text.trim()
  if (!text || text.length > 2048 || /[\s\x00-\x1f\x7f]/.test(text)) throw refused()
  for (const form of GITHUB) { const match = form.exec(text); if (match) { if (!withGithub) throw refused(); return github(match[1], match[2], refused) } }
  for (const form of OVERLEAF) {
    const match = form.exec(text)
    if (match) { const id = match[1].toLowerCase(); return { host: 'overleaf', url: 'https://git.overleaf.com/' + id, display: 'overleaf.com/' + id } }
  }
  if (text.startsWith('file://')) return local(text.slice('file://'.length), testRoot, refused)
  throw refused()
}

// '' means the repository's default branch.
export function cleanBranch(text) {
  if (text === undefined || text === null) return ''
  const name = typeof text === 'string' ? text.trim() : null
  if (name === '') return ''
  if (name === null || !BRANCH.test(name) || name.includes('..') || name.includes('//') || name.includes('@{') || name.endsWith('/') || name.endsWith('.lock') || name.endsWith('.'))
    throw fail(400, 'This branch name cannot be used.')
  return name
}
// The repository's own default branch (found at clone or connect time), checked by the same rule before it is stored.
export function cleanDefaultBranch(text) {
  try { return cleanBranch(text) } catch { throw fail(400, 'This repository\'s default branch name cannot be used in Writer. Choose a branch.') }
}

export function cleanToken(text) {
  const token = typeof text === 'string' ? text.trim() : ''
  if (!TOKEN.test(token)) throw fail(400, 'This does not look like an Overleaf git token.')
  return token
}

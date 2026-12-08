// SPDX-License-Identifier: AGPL-3.0-only
// The Git sync engine: one working copy per linked project, on a local branch `writer`.
//   clone: the repository's branch, checked out without conversions; the files Writer can hold, and what it cannot
//   (symbolic links, submodules, files over the size limit, unusable names).
//   sync: Writer's current files become commit E on `writer` (only paths Writer holds or held are touched), git's own
//   three-way merge joins the repository's branch (M), push sends M without force, and `changes` (E -> M) is what Writer
//   must write. Until settle() confirms Writer took every change, the copy can step back to E, so a change Writer did not
//   take is merged again next time instead of being undone by Writer's older text. A conflict stops the sync with nothing
//   changed; the next one may choose a side for every conflicted path or one per path (a path not chosen for stops it
//   again, listed alone). The paths of one conflict (a file renamed or moved on one side, a file where the other side
//   has a folder) are a group that takes one side as a whole; a choice that splits a group stops it again. A file/folder
//   conflict is listed and resolved under its real paths: git's made-up names (`fig~HEAD`) are never kept or pushed,
//   and a folder renamed on one side never moves the other side's new files into it (merge.directoryRenames=false).
//   More than MAX_CHOICES conflicted paths: the first MAX_CHOICES are listed, and only one side for all is accepted.
//   replace: one side made to match the other for every path Writer can hold, previewed first (see replace below).
// Every path passed to git goes after `--`, as a literal pathspec, or through a NUL-separated pathspec file. Nothing is
// written outside the working copy and no symbolic link is followed. The repository's own .gitattributes cannot convert
// line endings, run filters or change merge drivers (.git/info/attributes overrides them).
import crypto from 'node:crypto'
import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fail } from '../projects/private.mjs'
import { cleanBranch, cleanDefaultBranch } from './address.mjs'

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
const ATTRIBUTES = '* -text !eol -filter -ident !working-tree-encoding !merge\n'
const HELD = 'litralib-held', PENDING = 'litralib-pending', BRANCH = 'litralib-branch', PATHS = 'litralib-paths', UNHELD = 'litralib-unheld'
const FILE = /^100(644|755)$/
const utf8 = new TextDecoder('utf-8', { fatal: true })
const tooLarge = () => fail(400, 'This repository is too large for Writer.')
const historyTooLarge = () => fail(400, 'This paper\'s Git working copy has grown too large. Disconnect and Connect again to start a fresh copy.')

// git's own refusals of ".git" look-alikes (path.c verify_path with core.protectNTFS, on by default, and
// core.protectHFS): NTFS reads a component up to its first '\', '/' or ':' and drops trailing dots and spaces ('.git.',
// 'GIT~1', '.git:x', and again after any backslash); HFS ignores some invisible code points ('.‌git').
const asciiLower = text => text.replace(/[A-Z]/g, letter => letter.toLowerCase())
const ntfsDotgit = piece => /^(?:\.git|git~1)[ .]*$/.test(asciiLower(piece.split(':')[0]))
const hfsDotgit = part => asciiLower(part.replace(/[‌-‏‪-‮⁪-⁯﻿]/g, '')) === '.git'
// A repository-relative path Writer can never use (reason 'name').
export function badName(name) {
  return typeof name !== 'string' || !name || Buffer.byteLength(name) > 1024 || /[\0\n]/.test(name) ||
    name.split('/').some(part => part === '' || part === '.' || part === '..' || hfsDotgit(part) || part.split('\\').some(ntfsDotgit))
}
// A conflict's choice: 'writer' | 'repository' for every conflicted path, or { path: 'writer' | 'repository' } (at most
// MAX_CHOICES paths, each a name Writer could use). -> null | the side | Map(path -> side)
export const MAX_CHOICES = 500
export const ONE_SIDE = 'Too many files changed in both places to choose one by one. Choose one side for all of them.'
export function cleanPrefer(value) {
  if (value === undefined || value === null || value === '') return null
  if (value === 'writer' || value === 'repository') return value
  if (typeof value === 'string') throw fail(400, 'Choose which version to keep.')
  const entries = value instanceof Map ? [...value] : value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value) : null
  if (!entries || entries.length > MAX_CHOICES || entries.some(([name, side]) => badName(name) || (side !== 'writer' && side !== 'repository'))) throw fail(400, 'Choose how to continue.')
  return new Map(entries)
}
// A replace's confirmation: the counts the person saw (kept for display and older pages) and the preview's check, an
// opaque SHA-256 of exactly which files would be overwritten, removed and added on which repository tip. The job runs
// only with the check of what it finds itself. -> { overwrite, remove, add?, check }
export const SAMPLE = 20
const count = value => Number.isSafeInteger(value) && value >= 0
const CHECK = /^[a-f0-9]{64}$/
export function cleanConfirm(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !count(value.overwrite) || !count(value.remove) || (value.add !== undefined && !count(value.add)) || typeof value.check !== 'string' || !CHECK.test(value.check)) throw fail(400, 'Check what will change first.')
  return { overwrite: value.overwrite, remove: value.remove, ...(value.add === undefined ? {} : { add: value.add }), check: value.check }
}
// The check of one replace plan: the side, the repository's tip and the sorted path lists (JSON, so no path can run into
// another, whatever characters it has).
const byName = (a, b) => a < b ? -1 : a > b ? 1 : 0
export const replaceCheck = (side, tip, plan) => crypto.createHash('sha256').update(JSON.stringify([side, tip || '', ...['overwrite', 'remove', 'add'].map(key => [...plan[key]].sort(byName))])).digest('hex')
const records = buffer => { const out = []; let start = 0; for (let at = buffer.indexOf(0); at !== -1; start = at + 1, at = buffer.indexOf(0, start)) out.push(buffer.subarray(start, at)); return out }
const decode = bytes => { try { return { name: utf8.decode(bytes), valid: true } } catch { return { name: bytes.toString('utf8'), valid: false } } }
const latin = buffer => buffer.toString('latin1')
const toLf = buffer => Buffer.from(latin(buffer).replace(/\r\n/g, '\n'), 'latin1')
const crlfOnly = buffer => { const text = latin(buffer); return text.includes('\r\n') && !/(^|[^\r])\n/.test(text) }
const union = (...lists) => [...new Set(lists.flat())].sort()

export function createSync({ git, limits = {} }) {
  // history: the working copy's .git may grow to twice the checkout limit; past that the person starts a fresh copy.
  limits = { bytes: 300 << 20, files: 2000, fileBytes: 50 << 20, ...limits }
  limits.history ??= 2 * limits.bytes
  const run = (dir, args, options = {}) => git.run(args, { cwd: dir, ...options })
  const meta = dir => path.join(dir, '.git')
  const readJson = async (dir, name) => { try { return JSON.parse(await fs.readFile(path.join(meta(dir), name), 'utf8')) } catch { return null } }
  const writeJson = (dir, name, value) => fs.writeFile(path.join(meta(dir), name), JSON.stringify(value) + '\n', { mode: 0o600 })
  const drop = (dir, name) => fs.rm(path.join(meta(dir), name), { force: true })
  const who = author => ['-c', 'user.name=' + (String(author?.name ?? '').replace(/[\x00-\x1f\x7f<>]/g, '').trim() || 'Writer'), '-c', 'user.email=' + (String(author?.email ?? '').replace(/[\x00-\x20\x7f<>]/g, '') || 'writer@localhost')]
  const revParse = (dir, ref) => run(dir, ['rev-parse', '-q', '--verify', ref + '^{commit}']).then(result => result.stdout.trim(), () => null)

  // { path: { mode, size, valid } } of a commit, in git's order.
  async function listTree(dir, commit) {
    if (!commit) return new Map()
    const { stdout } = await run(dir, ['ls-tree', '-r', '-l', '-z', '--full-tree', commit], { raw: true, maxBytes: 64 << 20 })
    return new Map(records(stdout).map(record => {
      const tab = record.indexOf(9), [mode, , sha, size] = latin(record.subarray(0, tab)).split(/ +/), { name, valid } = decode(record.subarray(tab + 1))
      return [name, { mode, sha, size: size === '-' ? 0 : Number(size), valid }]
    }))
  }
  async function readIndex(dir, unmerged = false) {
    const { stdout } = await run(dir, ['ls-files', unmerged ? '-u' : '-s', '-z'], { raw: true, maxBytes: 64 << 20 })
    return records(stdout).map(record => { const tab = record.indexOf(9), [mode, sha, stage] = latin(record.subarray(0, tab)).split(' '); return { mode, sha, stage: Number(stage), ...decode(record.subarray(tab + 1)) } })
  }
  const reasonFor = (name, entry) => !entry.valid || badName(name) ? 'name' : entry.mode === '120000' ? 'link' : entry.mode === '160000' ? 'submodule' : !FILE.test(entry.mode) ? 'name' : entry.size > limits.fileBytes ? 'too large' : null

  // The size watchdog: stops a transfer once `target` passes the byte limit.
  async function measure(target, stop = limits.bytes) {
    let total = 0
    const walk = async dir => {
      let entries
      try { entries = await fs.readdir(dir, { withFileTypes: true }) } catch { return }
      for (const entry of entries) {
        if (total > stop) return
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) await walk(full)
        else total += await fs.lstat(full).then(info => info.size, () => 0)
      }
    }
    await walk(target)
    return total
  }
  // `base`: bytes already there (an existing copy's history), so only what this transfer adds counts.
  async function watched(target, work, base = 0) {
    const stop = base + limits.bytes, controller = new AbortController()
    let over = false, busy = false
    const timer = setInterval(async () => {
      if (busy || over) return
      busy = true
      try { if (await measure(target, stop) > stop) { over = true; controller.abort() } } finally { busy = false }
    }, 250)
    try {
      const result = await work(controller.signal)
      if (over || await measure(target, stop) > stop) throw tooLarge()
      return result
    } catch (error) { throw over ? tooLarge() : error } finally { clearInterval(timer) }
  }

  // A fresh copy without a checkout, attributes neutralised, HEAD on `writer` (unborn). -> { branch, commit }
  async function copyFrom(dir, url, branch, credential) {
    const parent = path.dirname(dir)
    await fs.mkdir(parent, { recursive: true })
    try {
      await watched(dir, signal => git.run(['clone', '-q', '-n', '--no-tags', '--single-branch', ...(branch ? ['--branch', branch] : []), '--', url, dir], { cwd: parent, credential, signal }))
    } catch (error) {
      if (!branch || !/Remote branch .* not found/.test(error?.stderr ?? '')) throw error
      await fs.rm(dir, { recursive: true, force: true })
      if ((await git.run(['ls-remote', '--heads', '--', url], { cwd: parent, credential })).stdout.trim()) throw fail(400, 'This branch is not in the repository.')
      await git.run(['init', '-q', '--', dir], { cwd: parent })
    }
    await fs.mkdir(path.join(meta(dir), 'info'), { recursive: true })
    await fs.writeFile(path.join(meta(dir), 'info', 'attributes'), ATTRIBUTES)
    const head = (await run(dir, ['symbolic-ref', '-q', 'HEAD'])).stdout.trim()
    const commit = await revParse(dir, 'HEAD')
    await run(dir, ['symbolic-ref', 'HEAD', 'refs/heads/writer'])
    await run(dir, ['update-ref', '-d', head]).catch(() => {})
    if (head !== 'refs/heads/writer') await run(dir, ['update-ref', '-d', 'refs/heads/writer']).catch(() => {})
    const actual = branch || (commit ? cleanDefaultBranch(head.replace(/^refs\/heads\//, '')) : 'main')
    await fs.writeFile(path.join(meta(dir), BRANCH), actual + '\n')
    return { branch: actual, commit }
  }
  // Lock files a killed git left (index.lock, HEAD.lock, refs/.../x.lock...). Safe: one job per project at a time, so
  // no git of ours is running in this copy. Objects are left alone; no symbolic link is followed.
  async function clearLocks(target, top = true) {
    const entries = await fs.readdir(target, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      const full = path.join(target, entry.name)
      if (entry.isDirectory() && !(top && entry.name === 'objects')) await clearLocks(full, false)
      else if (entry.isFile() && entry.name.endsWith('.lock')) await fs.rm(full, { force: true })
    }
  }
  async function isRepository(dir) {
    try { return (await fs.lstat(meta(dir))).isDirectory() && (await fs.lstat(path.join(meta(dir), 'HEAD'))).isFile() } catch { return false }
  }
  // The working copy exactly at `commit` (null: the unborn `writer`), nothing else in it.
  async function resetTo(dir, commit) {
    if (commit) await run(dir, ['reset', '-q', '--hard', commit])
    else { await run(dir, ['update-ref', '-d', 'refs/heads/writer']).catch(() => {}); await run(dir, ['read-tree', '--empty']) }
    await run(dir, ['clean', '-q', '-f', '-d', '-x'])
  }

  // Writing one of Writer's files into the copy: no symlink followed, never outside `dir`, a repository CRLF file kept
  // CRLF. -> 'written' | 'same' | a skip reason
  async function copyIn(dir, name, absolute) {
    const parts = name.split('/'), target = path.join(dir, ...parts)
    const relative = path.relative(dir, target)
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return 'name'
    let current = dir
    for (const part of parts.slice(0, -1)) {
      current = path.join(current, part)
      const info = await fs.lstat(current).catch(error => { if (error.code === 'ENOENT') return null; throw error })
      if (!info) await fs.mkdir(current)
      else if (!info.isDirectory()) return info.isSymbolicLink() ? 'link' : 'name'
    }
    const data = await fs.readFile(absolute)
    let existing = null
    const info = await fs.lstat(target).catch(error => { if (error.code === 'ENOENT') return null; throw error })
    if (info?.isSymbolicLink()) return 'link'
    if (info?.isDirectory()) { if (await fs.rmdir(target).then(() => false, () => true)) return 'name' }
    else if (info && !info.isFile()) return 'name'
    else if (info) {
      const handle = await fs.open(target, constants.O_RDONLY | constants.O_NOFOLLOW)
      try { existing = await handle.readFile() } finally { await handle.close() }
    }
    if (existing?.equals(data)) return 'same'
    // Writer keeps text with LF line ends; a repository file that differs only by CRLF is unchanged.
    const text = existing && !existing.includes(0)
    if (text && existing.includes('\r\n') && toLf(existing).equals(data)) return 'same'
    const out = text && crlfOnly(existing) && !data.includes(13) ? Buffer.from(latin(data).replace(/\n/g, '\r\n'), 'latin1') : data
    const handle = await fs.open(target, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o644)
    try { await handle.writeFile(out) } finally { await handle.close() }
    return 'written'
  }
  async function removeFile(dir, name) {
    const parts = name.split('/')
    let current = dir
    for (const part of parts.slice(0, -1)) {
      current = path.join(current, part)
      const info = await fs.lstat(current).catch(() => null)
      if (!info) return true
      if (!info.isDirectory()) return false
    }
    const info = await fs.lstat(path.join(dir, ...parts)).catch(() => null)
    if (info && !info.isFile()) return false
    if (info) await fs.unlink(path.join(dir, ...parts))
    for (let depth = parts.length - 1; depth > 0; depth--) if (await fs.rmdir(path.join(dir, ...parts.slice(0, depth))).then(() => false, () => true)) break
    return true
  }

  // Step 3: Writer's files over the copy, held paths Writer dropped deleted, nothing else touched; commit E if changed.
  // A path the repository side makes unholdable (a link, a submodule, over the size limit... in the copy at `before`
  // or in the repository's tip being merged) is never written or deleted: the repository's bytes stay.
  async function commitWriter(dir, writer, held, before, author, message, skipped, remoteTree = new Map()) {
    const index = new Map((await readIndex(dir)).map(entry => [entry.name, entry.mode]))
    const beforeTree = await listTree(dir, before)
    const blocked = name => {
      const parts = name.split('/')
      for (let depth = 1; depth <= parts.length; depth++) {
        const prefix = parts.slice(0, depth).join('/')
        for (const mode of [index.get(prefix), remoteTree.get(prefix)?.mode]) {
          if (mode === '120000') return 'link'
          if (mode === '160000') return 'submodule'
        }
      }
      for (const tree of [beforeTree, remoteTree]) { const entry = tree.get(name); if (entry) { const reason = reasonFor(name, entry); if (reason) return reason } }
      return null
    }
    const wanted = new Map()
    for (const file of writer) {
      const reason = badName(file.path) ? 'name' : blocked(file.path)
      if (reason) skipped.set(file.path, reason)
      else wanted.set(file.path, file.absolute)
    }
    const touched = []
    for (const name of held) if (!wanted.has(name) && !badName(name) && !blocked(name) && FILE.test(index.get(name) ?? '') && await removeFile(dir, name)) touched.push(name)
    for (const [name, absolute] of wanted) {
      const result = await copyIn(dir, name, absolute)
      if (result === 'written') touched.push(name)
      else if (result !== 'same') { skipped.set(name, result); wanted.delete(name) }
    }
    if (touched.length) {
      await fs.writeFile(path.join(meta(dir), PATHS), touched.map(name => name + '\0').join(''), { mode: 0o600 })
      try { await run(dir, ['--literal-pathspecs', 'add', '-A', '-f', '--pathspec-from-file=' + path.join(meta(dir), PATHS), '--pathspec-file-nul']) } finally { await drop(dir, PATHS) }
    }
    const tree = (await run(dir, ['write-tree'])).stdout.trim()
    const headTree = before ? (await run(dir, ['rev-parse', before + '^{tree}'])).stdout.trim() : EMPTY_TREE
    if (tree !== headTree) await run(dir, [...who(author), 'commit', '-q', '--no-verify', '--message=' + message])
    const heldAtE = [...wanted.keys()].sort()
    await writeJson(dir, HELD, heldAtE)
    return { E: await revParse(dir, 'HEAD'), heldAtE }
  }

  // After `merge -X ours|theirs`, conflicts it cannot settle (one side deleted, add/add of a link...) take the chosen
  // side's index entry, or its deletion, under the path's real name (alias: a name git made up -> the real one). A file
  // chosen where the other side has a folder (a real name in `folders`) takes the path whole: the folder's entries go.
  // Only the index changes (the caller commits it, or reads its tree). -> true when nothing is left unmerged
  async function resolveIndex(dir, prefer, { alias = new Map(), folders = new Set() } = {}) {
    const stage = prefer === 'writer' ? 2 : 3
    const entries = await readIndex(dir, true), byPath = new Map()
    for (const entry of entries) { const name = alias.get(entry.name) ?? entry.name; if (!byPath.has(name)) byPath.set(name, []); byPath.get(name).push(entry) }
    for (const [name, list] of byPath) {
      if (badName(name)) return false
      const chosen = list.find(entry => entry.stage === stage)
      for (const old of new Set(list.map(entry => entry.name))) await run(dir, ['update-index', '--force-remove', '--', old])
      if (!chosen) continue
      if (folders.has(name)) await withPaths(dir, ['rm', '-q', '-r', '-f', '--cached', '--ignore-unmatch'], [name])
      await run(dir, ['update-index', '--add', '--cacheinfo', `${chosen.mode},${chosen.sha},${name}`])
    }
    return !(await readIndex(dir, true)).length
  }
  // -> true when the merge could be committed (the copy then exactly at it)
  async function resolve(dir, prefer, author, names) {
    if (!(await resolveIndex(dir, prefer, names))) return false
    await run(dir, [...who(author), 'commit', '-q', '--no-verify', '--no-edit'])
    await resetTo(dir, await revParse(dir, 'HEAD'))
    return true
  }
  const unmergedPaths = async dir => records((await run(dir, ['diff', '--name-only', '--diff-filter=U', '-z'], { raw: true })).stdout).map(bytes => decode(bytes).name).sort()
  const abortMerge = dir => run(dir, ['merge', '--abort']).catch(() => {})
  // A merge that stopped with conflicts, read under the paths' real names. git's own messages say which paths are one
  // conflict: merge-tree runs the same merge (the same labels, so the same names) and lists each message's paths.
  //   groups: paths that must take one side together, or the file is lost or kept twice: a rename seen differently on
  //   each side (merge.renames=false does not turn rename detection off for git's default merge, ort), and a file on
  //   one side where the other has a folder (the path and the folder's files).
  //   alias: the names git makes up for a file it moves out of the way (fig~HEAD) -> the real path, which is listed
  //   instead; folders: the real paths of file/folder conflicts. A made-up name with no real one stays as it is (and a
  //   merge that keeps it is refused: see invented).
  // A merge-tree that cannot answer puts every conflicted path in one group (one side for all).
  // -> { conflicts: [path] (sorted), groups: [[path, ...]] (more than one path each, sorted, in order), alias, folders }
  async function conflictsOf(dir, E, remote, remoteTree) {
    const treeE = await listTree(dir, E), known = name => treeE.has(name) || remoteTree.has(name)
    const unmerged = [...new Set((await readIndex(dir, true)).map(entry => entry.name))]
    const alias = new Map(), folders = new Set()
    let messages = null
    try {
      const fields = records((await run(dir, ['merge-tree', '--write-tree', '-z', '--name-only', '--messages', '--allow-unrelated-histories', 'HEAD', remote], { raw: true, codes: [1], maxBytes: 64 << 20 })).stdout).map(bytes => decode(bytes).name)
      // The tree, the conflicted paths up to an empty field, then per message: its path count, the paths, a type, the text.
      let at = fields.indexOf('', 1) + 1
      if (at <= 0) throw new Error('merge-tree')
      messages = []
      while (at < fields.length) {
        const count = Number(fields[at])
        if (!Number.isSafeInteger(count) || count < 0 || at + count + 2 >= fields.length) throw new Error('merge-tree')
        messages.push({ paths: fields.slice(at + 1, at + 1 + count), type: fields[at + 1 + count] })
        at += count + 3
      }
    } catch { messages = null }
    for (const { paths, type } of messages ?? []) {
      if (!/^CONFLICT \((?:file\/directory|distinct modes|distinct types)\)$/.test(type)) continue
      const real = paths.filter(known)
      if (real.length !== 1) continue
      for (const name of paths) if (name !== real[0] && !known(name) && unmerged.includes(name)) alias.set(name, real[0])
      if (type === 'CONFLICT (file/directory)') folders.add(real[0])
    }
    const index = folders.size ? await readIndex(dir) : []
    const inside = name => [...new Set(index.filter(entry => entry.name.startsWith(name + '/')).map(entry => entry.name))]
    const conflicts = [...new Set([...unmerged.map(name => alias.get(name) ?? name), ...[...folders].flatMap(inside)])].sort(byName)
    const parent = new Map(conflicts.map(name => [name, name]))
    const find = name => { while (parent.get(name) !== name) name = parent.get(name); return name }
    const join = names => { const listed = names.filter(name => parent.has(name)); for (const name of listed.slice(1)) parent.set(find(name), find(listed[0])) }
    if (!messages) join(conflicts)
    for (const { paths } of messages ?? []) join(paths.map(name => alias.get(name) ?? name))
    for (const name of folders) join([name, ...inside(name)])
    const groups = new Map()
    for (const name of conflicts) { const root = find(name); if (!groups.has(root)) groups.set(root, []); groups.get(root).push(name) }
    return { conflicts, groups: [...groups.values()].filter(group => group.length > 1).map(group => group.sort(byName)).sort((a, b) => byName(a[0], b[0])), alias, folders }
  }
  // The groups among `names` only.
  const within = (groups, names) => { const set = new Set(names); return groups.map(group => group.filter(name => set.has(name))).filter(group => group.length > 1) }
  // A merge result with a path neither side has (a name git made up) is never kept or pushed.
  const invented = (merged, treeE, remoteTree) => [...merged.keys()].some(name => !treeE.has(name) && !remoteTree.has(name))
  const INVENTED = 'Git could not join the two sides without making up a file name, so nothing was changed. Sort out the files in the repository, then try again.'

  // A choice per conflicted path (choices: Map path -> 'writer' | 'repository'; names: conflictsOf's alias and folders):
  // the whole merge of E and the repository's tip runs with -X ours and/or -X theirs (git's own rules; what they cannot
  // settle takes the side's entry or its deletion, as resolve does), and each conflicted path takes its entry from the
  // run of its side. Every other path must come out the same in both runs. The copy ends at M (parents E and the tip).
  // -> M, or null (copy at E)
  async function mergeByFile(dir, E, remote, conflicts, choices, author, branch, names) {
    const runs = {}
    for (const side of [...new Set(conflicts.map(name => choices.get(name)))]) {
      try {
        try {
          await run(dir, [...who(author), 'merge', '-q', '--no-commit', '--no-ff', '--no-edit', '--no-stat', '--allow-unrelated-histories', '-X', side === 'writer' ? 'ours' : 'theirs', remote])
        } catch {
          if (!(await unmergedPaths(dir)).length || !(await resolveIndex(dir, side, names))) return null
        }
        const oid = (await run(dir, ['write-tree'])).stdout.trim()
        runs[side] = { oid, entries: await listTree(dir, oid) }
      } finally { await abortMerge(dir); await resetTo(dir, E) }
    }
    const conflicted = new Set(conflicts), [first, second] = Object.values(runs)
    if (second) {
      for (const name of new Set([...first.entries.keys(), ...second.entries.keys()])) {
        const one = first.entries.get(name), two = second.entries.get(name)
        if (!conflicted.has(name) && (one?.mode !== two?.mode || one?.sha !== two?.sha)) return null
      }
    }
    // The first run's tree, with each conflicted path set to what the run of its side gave (or removed): removals
    // first, so a file can take the place of a folder.
    await run(dir, ['read-tree', first.oid])
    const taken = conflicts.filter(name => runs[choices.get(name)] !== first).map(name => [name, runs[choices.get(name)].entries.get(name)])
    for (const [name, entry] of taken) if (!entry) await run(dir, ['update-index', '--force-remove', '--', name])
    for (const [name, entry] of taken) if (entry) await run(dir, ['update-index', '--add', '--cacheinfo', `${entry.mode},${entry.sha},${name}`])
    const tree = (await run(dir, ['write-tree'])).stdout.trim()
    const M = (await run(dir, [...who(author), 'commit-tree', tree, '-p', E, '-p', remote, '-m', `Merge ${branch} from the repository`])).stdout.trim()
    await resetTo(dir, M)
    return M
  }

  // A checkout over the file or byte limit is refused.
  const overLimits = tree => {
    const blobs = [...tree.values()].filter(entry => entry.mode !== '160000')
    return blobs.length > limits.files || blobs.reduce((sum, entry) => sum + entry.size, 0) > limits.bytes
  }
  // Paths of a tree Writer cannot hold, in git's order.
  const unusable = tree => [...tree].map(([name, entry]) => [name, reasonFor(name, entry)]).filter(([, reason]) => reason)

  // The start a sync and a replace share: the copy (cloned again when lost, with an empty `writer`; an unsettled sync
  // stepped back to its E), the repository's branch fetched, checked against the limits and for a rewritten history.
  // -> { fresh, branch, held, before, tracking, previous, remote, remoteTree, rewritten } (nothing merged or committed)
  async function begin(dir, url, branch, credential) {
    const fresh = !(await isRepository(dir))
    let held
    if (fresh) {
      // A lost copy (or a first Connect): a fresh clone with an empty `writer`, so the first merge joins two
      // unrelated histories and a file that differs on the two sides is a conflict, never a silent overwrite.
      await fs.rm(dir, { recursive: true, force: true })
      try { branch = (await copyFrom(dir, url, branch, credential)).branch } catch (error) { await fs.rm(dir, { recursive: true, force: true }); throw error }
      held = []
    } else {
      await clearLocks(meta(dir))
      branch = branch || (await fs.readFile(path.join(meta(dir), BRANCH), 'utf8').then(text => cleanBranch(text), () => '')) || 'main'
      held = (await readJson(dir, HELD)) ?? []
      // A sync that was never settled: step back to its E, so its changes are merged again.
      const pending = await readJson(dir, PENDING)
      if (pending) { await resetTo(dir, pending.e); held = pending.held; await writeJson(dir, HELD, held); await drop(dir, PENDING) }
    }
    await fs.mkdir(path.join(meta(dir), 'info'), { recursive: true })
    await fs.writeFile(path.join(meta(dir), 'info', 'attributes'), ATTRIBUTES)
    await resetTo(dir, await revParse(dir, 'HEAD'))
    const before = await revParse(dir, 'HEAD')
    const tracking = `refs/remotes/origin/${branch}`
    // What was fetched last time (none for a fresh copy: its clone just set it to the current tip).
    const previous = fresh ? null : await revParse(dir, tracking)
    let remote = null
    const gone = async error => { if (fresh) await fs.rm(dir, { recursive: true, force: true }); throw error }
    const base = await measure(meta(dir), Infinity)
    if (base > limits.history) await gone(historyTooLarge())
    try {
      await watched(meta(dir), signal => run(dir, ['fetch', '-q', '--no-tags', '--', url, `+refs/heads/${branch}:${tracking}`], { credential, signal }), base)
      remote = await revParse(dir, tracking)
    } catch (error) {
      if (!/couldn't find remote ref/i.test(error?.stderr ?? '')) { if (fresh) await fs.rm(dir, { recursive: true, force: true }); throw error }
    }
    if (await measure(meta(dir), limits.history) > limits.history) { if (previous) await run(dir, ['update-ref', tracking, previous]); await gone(historyTooLarge()) }
    // The repository's checkout must fit, as for a clone, before anything is merged or checked out.
    const remoteTree = await listTree(dir, remote)
    if (remote && overLimits(remoteTree)) { if (previous) await run(dir, ['update-ref', tracking, previous]); await gone(tooLarge()) }
    // Fail closed: only git's own "not an ancestor" (exit 1) means rewritten; any other failure stops the sync.
    const rewritten = Boolean(previous && remote && previous !== remote) && await run(dir, ['merge-base', '--is-ancestor', previous, remote]).then(() => false, error => { if (error?.code === 1) return true; throw error })
    return { fresh, branch, held, before, tracking, previous, remote, remoteTree, rewritten }
  }
  // A rewritten history not accepted: the copy stays exactly as it was, the fetched tip included, so the next attempt
  // is refused again. -> Writer's paths the new tip lacks
  async function keepRewound(dir, state, writer) {
    await run(dir, ['update-ref', state.tracking, state.previous])
    return [...new Set(writer.map(file => file.path))].filter(name => !badName(name) && !state.remoteTree.has(name)).sort()
  }
  // `commit` to the repository's branch, never forced. -> 'pushed' | 'retry' (the branch moved since the fetch); any
  // other failure throws.
  async function pushCommit(dir, url, credential, branch, commit, tracking, remote) {
    try {
      await run(dir, ['push', '--no-verify', '--', url, `${commit}:refs/heads/${branch}`], { credential })
    } catch (error) {
      if (/\[rejected\]|non-fast-forward|\(fetch first\)/.test(error?.stderr ?? '')) return 'retry'
      // Whatever the wording: the branch moved since the fetch, so this is a rejection to try again.
      const now = await run(dir, ['ls-remote', '--heads', '--', url, 'refs/heads/' + branch], { credential }).then(found => found.stdout.split(/\s/)[0] || null, () => undefined)
      if (now !== undefined && now !== remote) return 'retry'
      throw error
    }
    // What the repository now has, as a push to a named remote records it: a later force-push that drops this commit
    // is then a rewrite like any other.
    await run(dir, ['update-ref', tracking, commit])
    return 'pushed'
  }
  // Paths Writer could not hold when they arrived (settle's unheld), listed again while the repository has them.
  async function listUnheld(dir, tree, skipped, changing) {
    for (const [name, reason] of Object.entries((await readJson(dir, UNHELD)) ?? {})) if (tree.has(name) && !changing.has(name) && !skipped.has(name)) skipped.set(name, reason)
  }
  // The same file for Writer: equal bytes, or repository text that differs only by CRLF line ends.
  async function sameFile(writerFile, repositoryFile) {
    const [ours, theirs] = await Promise.all([fs.readFile(writerFile), fs.readFile(repositoryFile)])
    return ours.equals(theirs) || (!theirs.includes(0) && theirs.includes('\r\n') && toLf(theirs).equals(ours))
  }
  // git <command> over a NUL-separated pathspec file of literal paths (nothing when the list is empty).
  async function withPaths(dir, command, names) {
    if (!names.length) return
    await fs.writeFile(path.join(meta(dir), PATHS), names.map(name => name + '\0').join(''), { mode: 0o600 })
    try { await run(dir, ['--literal-pathspecs', ...command, '--pathspec-from-file=' + path.join(meta(dir), PATHS), '--pathspec-file-nul']) } finally { await drop(dir, PATHS) }
  }

  return {
    // -> { branch, commit, files: [{ path, absolute, bytes }], skipped: [{ path, reason }] }
    async clone({ dir, url, branch = '', credential = null }) {
      branch = cleanBranch(branch)
      if (await fs.lstat(dir).then(() => true, () => false)) throw fail(409, 'This working copy already exists.')
      try {
        const state = await copyFrom(dir, url, branch, credential)
        const tree = await listTree(dir, state.commit)
        if (overLimits(tree)) throw tooLarge()
        if (state.commit) { await run(dir, ['update-ref', 'refs/heads/writer', state.commit]); await run(dir, ['reset', '-q', '--hard']) }
        await writeJson(dir, HELD, [])
        const files = [...tree].filter(([name, entry]) => !reasonFor(name, entry)).map(([name, entry]) => ({ path: name, absolute: path.join(dir, ...name.split('/')), bytes: entry.size }))
        return { branch: state.branch, commit: state.commit, files, skipped: unusable(tree).map(([name, reason]) => ({ path: name, reason })) }
      } catch (error) { await fs.rm(dir, { recursive: true, force: true }); throw error }
    },

    // -> { status: 'done'|'up-to-date'|'conflict'|'retry'|'rewritten', conflicts, changes: [{ path, action, absolute }], skipped, before, after, pushed, writerOnly? }
    // A conflict lists at most MAX_CHOICES paths (conflictsMore: how many more; then only one side for all is taken, and
    // a choice per path is refused with message ONE_SIDE) and groups: [[path...]] of paths that take one side together.
    // 'rewritten': the repository's branch no longer contains what was fetched last time (a force-push removed
    // commits). Nothing is merged, pushed or kept from the fetch; writerOnly lists Writer's paths the new tip lacks.
    // accept: 'rewritten' then lines Writer up with the new history as a fresh copy would (an unborn `writer`, Writer's
    // current files as a new root commit, merged with the new tip): the removed commits are never merged or pushed.
    async sync({ dir, url, branch = '', credential = null, writer = [], push = false, prefer = null, accept = null, author = {}, message = 'Update from Writer' }) {
      branch = cleanBranch(branch)
      const choice = cleanPrefer(prefer), uniform = typeof choice === 'string' ? choice : null, choices = choice instanceof Map ? choice : null
      if (accept !== null && accept !== 'rewritten') throw fail(400, 'Choose how to continue.')
      message = String(message ?? '').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').trim() || 'Update from Writer'
      const skipped = new Map(), state = await begin(dir, url, branch, credential)
      const { remote, remoteTree } = state
      let { held, before } = state
      branch = state.branch
      if (state.rewritten && accept !== 'rewritten') return { status: 'rewritten', conflicts: [], changes: [], skipped: [], before, after: before, pushed: false, writerOnly: await keepRewound(dir, state, writer) }
      if (state.rewritten) { await resetTo(dir, null); before = null; held = [] }

      const { E, heldAtE } = await commitWriter(dir, writer, held, before, author, message, skipped, remoteTree)
      const result = extra => ({ status: 'done', conflicts: [], changes: [], skipped: [...skipped].map(([name, reason]) => ({ path: name, reason })), before, after: E, pushed: false, ...extra })
      let M = E
      if (remote) {
        await writeJson(dir, PENDING, { e: E, held: heldAtE, changes: [] })
        try {
          await run(dir, [...who(author), 'merge', '-q', '--no-edit', '--no-stat', '--allow-unrelated-histories', `--message=Merge ${branch} from the repository`,
            ...(uniform ? ['-X', uniform === 'writer' ? 'ours' : 'theirs'] : []), remote])
        } catch (error) {
          // Nothing changed anywhere: the copy back at E, these paths listed (at most MAX_CHOICES, and how many more).
          const stop = async (listed, groups, message) => {
            await abortMerge(dir); await resetTo(dir, E); await drop(dir, PENDING)
            const shown = listed.slice(0, MAX_CHOICES), linked = within(groups, shown)
            return result({ status: 'conflict', conflicts: shown, ...(listed.length > shown.length ? { conflictsMore: listed.length - shown.length } : {}), ...(linked.length ? { groups: linked } : {}), ...(message ? { message } : {}), after: E })
          }
          if (!(await unmergedPaths(dir).catch(() => [])).length) { await abortMerge(dir); await resetTo(dir, E); await drop(dir, PENDING); throw error }
          const { conflicts, groups, ...names } = await conflictsOf(dir, E, remote, remoteTree)
          if (uniform) { if (!(await resolve(dir, uniform, author, names).catch(() => false))) return stop(conflicts, groups) }
          else if (choices) {
            // A conflicted path the person was not asked about is never decided for them, and the paths of one conflict
            // take one side together.
            // More conflicted paths than a choice may name: one side for all of them only.
            if (conflicts.length > MAX_CHOICES) return stop(conflicts, groups, ONE_SIDE)
            const open = conflicts.filter(name => !choices.has(name))
            if (open.length) return stop(open, groups)
            if (groups.some(group => group.some(name => choices.get(name) !== choices.get(group[0])))) return stop(conflicts, groups)
            await abortMerge(dir); await resetTo(dir, E)
            if (!(await mergeByFile(dir, E, remote, conflicts, choices, author, branch, names).catch(() => null))) return stop(conflicts, groups)
          } else return stop(conflicts, groups)
        }
        M = await revParse(dir, 'HEAD')
        if (M !== E && invented(await listTree(dir, M), await listTree(dir, E), remoteTree)) { await resetTo(dir, E); await drop(dir, PENDING); throw fail(409, INVENTED) }
      }
      let pushed = false
      if (push && M && M !== remote) {
        const outcome = await pushCommit(dir, url, credential, branch, M, state.tracking, remote).catch(async error => { await resetTo(dir, E); await drop(dir, PENDING); throw error })
        if (outcome === 'retry') { await resetTo(dir, E); await drop(dir, PENDING); return result({ status: 'retry', after: E }) }
        pushed = true
      }

      const [treeE, treeM] = await Promise.all([listTree(dir, E), listTree(dir, M)])
      for (const [name, reason] of unusable(treeM)) skipped.set(name, reason)
      const changes = []
      if (M && M !== E) {
        const fields = records((await run(dir, ['diff', '--name-status', '-z', '--no-renames', E || EMPTY_TREE, M, '--'], { raw: true, maxBytes: 64 << 20 })).stdout)
        for (let at = 0; at + 1 < fields.length; at += 2) {
          const status = latin(fields[at]), { name } = decode(fields[at + 1])
          if (status === 'D') { const old = treeE.get(name); if (old && !reasonFor(name, old)) changes.push({ path: name, action: 'delete', absolute: path.join(dir, ...name.split('/')), added: false }) }
          else if (treeM.has(name) && !reasonFor(name, treeM.get(name))) changes.push({ path: name, action: 'write', absolute: path.join(dir, ...name.split('/')), added: status === 'A' })
        }
        // A repository that grew past the file limit: its newest additions stay out of Writer.
        let excess = [...treeM].filter(([name, entry]) => !reasonFor(name, entry)).length - limits.files
        for (let at = changes.length - 1; at >= 0 && excess > 0; at--) if (changes[at].added) { skipped.set(changes[at].path, 'too many files'); changes.splice(at, 1); excess-- }
      }
      await listUnheld(dir, treeM, skipped, new Set(changes.map(change => change.path)))
      const listed = changes.map(({ path: name, action, absolute }) => ({ path: name, action, absolute }))
      if (listed.length) await writeJson(dir, PENDING, { e: E, held: heldAtE, changes: listed.map(({ path: name, action }) => ({ path: name, action })) })
      else await drop(dir, PENDING)
      const status = E === before && M === before && !pushed ? 'up-to-date' : 'done'
      return result({ status, changes: listed, after: M, pushed })
    },

    // Replace one side with the other, for every path Writer can hold (what it cannot hold is never touched):
    //   side 'writer': Writer takes the repository tip's files. The copy ends at the tip itself (the right base for later
    //   syncs, and Writer's discarded snapshot is in nothing a later push sends); `changes` are what Writer must do
    //   (Writer-only files deleted, then writes); nothing is pushed. A file edited meanwhile steps the copy back to the
    //   merge base of Writer's snapshot and the tip. Refused (409) when the repository has nothing Writer could hold: a
    //   project is never emptied.
    //   side 'repository': the tip takes Writer's files: one commit on it (the tip's tree, every holdable path set to
    //   Writer's or removed; the tip its only parent), pushed without force ('retry' when the branch moved). Writer is not
    //   changed.
    // preview: only the counts and up to SAMPLE paths of each, the copy left exactly as it was (a lost copy removed
    // again), and its check (replaceCheck). Otherwise confirm ({ overwrite, remove, add?, check }) must carry the check of
    // the plan computed here (409, nothing done): the same counts with other files are refused.
    // A rewritten history stops it as it stops a sync, unless accept is 'rewritten'. holds(path): whether Writer can hold
    // a repository path by name (Overleaf's rules); one it cannot is left as it is.
    // -> preview: { status: 'ready', overwrite, remove, add, sample: { overwrite, remove }, check } | { status: 'rewritten', writerOnly }
    //    otherwise: { status: 'done'|'retry'|'rewritten', side, changes, skipped, before, after, pushed, overwrite, remove, add, writerOnly? }
    async replace({ dir, url, branch = '', credential = null, writer = [], side, preview = false, confirm = null, accept = null, holds = () => true, author = {}, message = '' }) {
      branch = cleanBranch(branch)
      if (side !== 'writer' && side !== 'repository') throw fail(400, 'Choose which side to replace.')
      if (accept !== null && accept !== 'rewritten') throw fail(400, 'Choose how to continue.')
      if (!preview) confirm = cleanConfirm(confirm)
      message = String(message ?? '').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').trim() || (side === 'repository' ? 'Replace with Writer\'s files' : 'Replace Writer\'s files with the repository\'s')
      const state = await begin(dir, url, branch, credential)
      const { fresh, tracking, previous, remote, remoteTree } = state, start = state.before
      branch = state.branch
      let { held, before } = state
      const heldText = await fs.readFile(path.join(meta(dir), HELD), 'utf8').catch(() => null)
      // The copy exactly as this call found it (after an unsettled sync's step back); a lost copy is removed again.
      const restore = async () => {
        if (fresh) return fs.rm(dir, { recursive: true, force: true })
        await abortMerge(dir)
        await resetTo(dir, start)
        if (heldText === null) await drop(dir, HELD); else await fs.writeFile(path.join(meta(dir), HELD), heldText, { mode: 0o600 })
        await drop(dir, PENDING)
        if (previous) await run(dir, ['update-ref', tracking, previous]); else await run(dir, ['update-ref', '-d', tracking]).catch(() => {})
      }
      const counted = plan => ({ overwrite: plan.overwrite.length, remove: plan.remove.length, add: plan.add.length })
      if (state.rewritten && accept !== 'rewritten') {
        const writerOnly = await keepRewound(dir, state, writer)
        return preview ? { status: 'rewritten', writerOnly } : { status: 'rewritten', side, changes: [], skipped: [], before, after: before, pushed: false, overwrite: 0, remove: 0, add: 0, writerOnly }
      }
      const holdable = (name, entry) => !reasonFor(name, entry) && holds(name)
      const writerFiles = new Map(writer.map(file => [file.path, file.absolute]))
      // stepBack: where settle's step back (a kept change) or an unsettled job takes the copy: E, except for side 'writer'.
      let E, heldAtE, M, plan, stepBack
      const skipped = new Map(), changes = []
      try {
        if (side === 'writer' && !remote) throw fail(409, 'The repository is empty. There is nothing to replace Writer\'s files with.')
        if (side === 'writer' && ![...remoteTree].some(([name, entry]) => holdable(name, entry))) throw fail(409, 'The repository has no files Writer can hold. There is nothing to replace Writer\'s files with.')
        if (state.rewritten) { await resetTo(dir, null); before = null; held = [] }
        ;({ E, heldAtE } = await commitWriter(dir, writer, held, before, author, side === 'repository' ? message : 'Update from Writer', skipped, remoteTree))
        if (side === 'writer') {
          skipped.clear()
          // The copy becomes the repository's tip itself, so Writer's snapshot E is in nothing a later push sends. A file
          // edited in Writer meanwhile (settle's kept) steps the copy back to the last state both sides shared (the merge
          // base of E and the tip, already in the repository; none for a first Connect), never to E.
          M = remote
          stepBack = E ? await run(dir, ['merge-base', E, remote]).then(found => found.stdout.trim().split('\n')[0] || null, () => null) : null
          await resetTo(dir, M)
          plan = { overwrite: [], remove: [], add: [] }
          const writes = []
          for (const [name, entry] of remoteTree) {
            const reason = reasonFor(name, entry) ?? (holds(name) ? null : 'name')
            if (reason) { skipped.set(name, reason); continue }
            const absolute = path.join(dir, ...name.split('/'))
            if (!writerFiles.has(name)) { plan.add.push(name); writes.push({ path: name, action: 'write', absolute }) }
            else if (!(await sameFile(writerFiles.get(name), absolute))) { plan.overwrite.push(name); writes.push({ path: name, action: 'write', absolute }) }
          }
          // Writer's files the tip lacks go, except under a link or submodule the repository has there.
          const under = name => { const parts = name.split('/'); for (let depth = 1; depth < parts.length; depth++) { const mode = remoteTree.get(parts.slice(0, depth).join('/'))?.mode; if (mode === '120000') return 'link'; if (mode === '160000') return 'submodule' } return null }
          for (const name of [...writerFiles.keys()].sort()) {
            if (remoteTree.has(name)) continue
            const reason = under(name)
            if (reason) { skipped.set(name, reason); continue }
            plan.remove.push(name)
            changes.push({ path: name, action: 'delete', absolute: path.join(dir, ...name.split('/')) })
          }
          changes.push(...writes)
        } else {
          const unheld = new Map(Object.entries((await readJson(dir, UNHELD)) ?? {}))
          // The commit that is pushed sits on the fetched tip alone (a root commit for an empty repository): E's own
          // history (earlier snapshots never pushed; for a first Connect, Writer's whole history) is never sent.
          if (!remote) { M = E && (await run(dir, [...who(author), 'commit-tree', E + '^{tree}', '-m', message])).stdout.trim(); if (M) await resetTo(dir, M) }
          else {
            await run(dir, ['read-tree', remote])
            // -f: the index here is the tip's, so it may differ from both E and the working copy (only the index changes).
            await withPaths(dir, ['rm', '-q', '-f', '--cached', '--ignore-unmatch'], [...remoteTree].filter(([name, entry]) => holdable(name, entry) && !unheld.has(name) && !writerFiles.has(name)).map(([name]) => name))
            // Writer's files as E has them (the working copy is at E).
            await withPaths(dir, ['add', '-f'], heldAtE)
            const tree = (await run(dir, ['write-tree'])).stdout.trim()
            M = tree === (await run(dir, ['rev-parse', remote + '^{tree}'])).stdout.trim() ? remote
              : (await run(dir, [...who(author), 'commit-tree', tree, '-p', remote, '-m', message])).stdout.trim()
            await resetTo(dir, M)
          }
          plan = { overwrite: [], remove: [], add: [] }
          if (M && M !== remote) {
            const fields = records((await run(dir, ['diff', '--name-status', '-z', '--no-renames', remote || EMPTY_TREE, M, '--'], { raw: true, maxBytes: 64 << 20 })).stdout)
            for (let at = 0; at + 1 < fields.length; at += 2) {
              const status = latin(fields[at]), { name } = decode(fields[at + 1])
              plan[status === 'D' ? 'remove' : status === 'A' ? 'add' : 'overwrite'].push(name)
            }
          }
          for (const [name, reason] of unusable(remoteTree)) skipped.set(name, reason)
          await listUnheld(dir, remoteTree, skipped, new Set())
        }
        const numbers = counted(plan), check = replaceCheck(side, remote, plan)
        if (preview) {
          await restore()
          return { status: 'ready', ...numbers, sample: { overwrite: plan.overwrite.slice(0, SAMPLE), remove: plan.remove.slice(0, SAMPLE) }, check }
        }
        if (confirm.check !== check) throw fail(409, 'The files changed since you looked. Check again.')
      } catch (error) { await restore().catch(() => {}); throw error }

      const result = extra => ({ status: 'done', side, changes: [], skipped: [...skipped].map(([name, reason]) => ({ path: name, reason })), before, after: M, pushed: false, ...counted(plan), ...extra })
      if (side !== 'writer') stepBack = E
      await writeJson(dir, PENDING, { e: stepBack, held: heldAtE, changes: [] })
      let pushed = false
      if (side === 'repository' && M && M !== remote) {
        const outcome = await pushCommit(dir, url, credential, branch, M, tracking, remote).catch(async error => { await resetTo(dir, E); await drop(dir, PENDING); throw error })
        if (outcome === 'retry') { await resetTo(dir, E); await drop(dir, PENDING); return result({ status: 'retry', after: E }) }
        pushed = true
      }
      if (changes.length) await writeJson(dir, PENDING, { e: stepBack, held: heldAtE, changes: changes.map(({ path: name, action }) => ({ path: name, action })) })
      else await drop(dir, PENDING)
      return result({ changes, pushed })
    },

    // After the caller wrote `changes` into Writer. held: every path Writer holds now; kept: changes it could not write
    // (edited meanwhile, or a write that failed); unheld: [{ path, reason }] changes Writer can never hold (a name it
    // refuses). An unheld path is never held (so never deleted from the repository), is listed again by every sync
    // while the repository has it, and does not hold the copy back. With nothing kept the copy stays at M; otherwise
    // it steps back to E (the whole copy: git merges with one base for every path) so the next sync merges the kept
    // paths again.
    async settle({ dir, held = [], kept = [], unheld = [] }) {
      const pending = await readJson(dir, PENDING)
      const outside = new Map(Object.entries((await readJson(dir, UNHELD)) ?? {}))
      for (const name of [...held, ...(pending?.changes ?? []).map(change => change.path)]) outside.delete(name)
      for (const item of unheld) outside.set(typeof item === 'string' ? item : item.path, typeof item === 'string' ? 'name' : item.reason || 'name')
      await writeJson(dir, UNHELD, Object.fromEntries([...outside].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)))
      if (!pending) { await writeJson(dir, HELD, union((await readJson(dir, HELD)) ?? [], held).filter(name => !outside.has(name))); return }
      const keep = new Set(kept)
      if (!pending.changes.some(change => keep.has(change.path))) {
        const base = new Set(pending.held)
        for (const change of pending.changes) { if (change.action === 'write' && !outside.has(change.path)) base.add(change.path); else base.delete(change.path) }
        await writeJson(dir, HELD, union([...base], held))
      } else {
        await resetTo(dir, pending.e)
        await writeJson(dir, HELD, union(pending.held, held))
      }
      await drop(dir, PENDING)
    },

    remove: dir => fs.rm(dir, { recursive: true, force: true }),
  }
}

// SPDX-License-Identifier: AGPL-3.0-only
// Writer's side of a Git sync, over Overleaf primitives the caller injects (native.mjs passes Overleaf's own):
//   snapshot: after a flush, every doc and file written to a scratch directory (numbered names, so nothing is written
//   under a project path), each with the mark apply compares: 'doc:' + its text or 'file:' + its hash.
//   apply: the engine's changes written through Overleaf's own update path, deletions first. A path whose mark moved
//   since the snapshot (someone typed, or it appeared or went) is left alone and returned as kept; an existing doc is
//   written only at the version that was read (compare-and-set), so typing between the read and the write is kept too.
//   A name Overleaf refuses, or a path whose write failed, is returned as skipped: it is not in Writer.
// Paths are the engine's: repository-relative with '/'. Overleaf's own paths start with '/'.
import fs from 'node:fs/promises'
import path from 'node:path'

const SOURCE = 'litralib-git'
const utf8 = new TextDecoder('utf-8', { fatal: true })
// Overleaf's SafePath (services/web/app/src/Features/Project/SafePath.mjs at the pin): characters and names it refuses.
const BADCHAR = /[/\\*\u0000-\u001F\u007F\u0080-\u009F\uD800-\uDFFF]/
const BADFILE = /(^\.$)|(^\.\.$)|(^\s+)|(\s+$)/
const BLOCKED = /^(prototype|constructor|toString|toLocaleString|valueOf|hasOwnProperty|isPrototypeOf|propertyIsEnumerable|__defineGetter__|__lookupGetter__|__defineSetter__|__lookupSetter__|__proto__)$/

// A repository path Writer can hold (SafePath.isCleanPath on '/' + name, and no empty segment).
export function writerPath(name) {
  if (typeof name !== 'string' || !name) return false
  const parts = name.split('/')
  return !parts.some(part => !part || part.length > 1024 || BADCHAR.test(part) || BADFILE.test(part)) && !BLOCKED.test(name)
}

const strip = name => String(name).replace(/^\/+/, '')
const refused = error => /^(InvalidNameError|DuplicateNameError)$/.test(error?.name ?? error?.constructor?.name ?? '')

// deps: { create(userId, name) -> projectId, destroy(projectId, userId), setMain(projectId), flush(projectId),
//   docs(projectId) -> [{ path, id, lines }], files(projectId) -> [{ path, id, hash }],
//   tree(projectId) -> { docs: [{ path, id }], files: [{ path, id, hash }] }, readBlob(projectId, hash, target),
//   readDoc(projectId, docId) -> { lines, version } | null, writeDoc(projectId, docId, lines, version, userId, source) -> 'ok'|'conflict',
//   upsertDoc(projectId, path, lines, userId, source), upsertFile(projectId, path, fsPath, userId, source), remove(projectId, path, userId, source),
//   textExtensions, editableFilenames, maxDocLength, onError(error, context) }
export function createWriterProject({ create, destroy, setMain, flush, docs, files, tree, readBlob, readDoc, writeDoc, upsertDoc, upsertFile, remove, textExtensions = [], editableFilenames = [], maxDocLength = 2 * 1024 * 1024, onError = () => {} }) {
  const extensions = new Set(textExtensions.map(ext => '.' + String(ext).toLowerCase())), editable = new Set(editableFilenames.map(name => String(name).toLowerCase()))
  // Overleaf's FileTypeManager: a text name, or an existing doc, holds text that is UTF-8 without NUL or characters
  // outside the BMP and shorter than max_doc_length. Anything else (Latin-1 included) stays a file, byte for byte.
  const textName = name => extensions.has(path.extname(name).toLowerCase()) || editable.has(path.basename(name).toLowerCase())
  function asText(bytes) {
    if (bytes.includes(0)) return null
    let text
    try { text = utf8.decode(bytes) } catch { return null }
    text = text.replace(/\r\n/g, '\n')
    return /[\uD800-\uDFFF]/.test(text) || text.length >= maxDocLength ? null : text
  }
  async function current(projectId) {
    const { docs: docList, files: fileList } = await tree(projectId)
    const map = new Map()
    for (const doc of docList) map.set(strip(doc.path), { kind: 'doc', id: String(doc.id) })
    for (const file of fileList) map.set(strip(file.path), { kind: 'file', id: String(file.id), hash: file.hash })
    return map
  }
  return {
    create, destroy, setMain,
    async paths(projectId) { return [...(await current(projectId)).keys()].sort() },
    async snapshot(projectId, scratch) {
      await flush(projectId)
      const [docList, fileList] = await Promise.all([docs(projectId), files(projectId)])
      const out = []
      let n = 0
      for (const doc of docList) {
        const text = doc.lines.join('\n'), absolute = path.join(scratch, String(n++))
        await fs.writeFile(absolute, text, { mode: 0o600, flag: 'wx' })
        out.push({ path: strip(doc.path), absolute, kind: 'doc', mark: 'doc:' + text })
      }
      for (const file of fileList) {
        const absolute = path.join(scratch, String(n++))
        await readBlob(projectId, file.hash, absolute)
        out.push({ path: strip(file.path), absolute, kind: 'file', mark: 'file:' + file.hash })
      }
      return out.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
    },
    // changes: [{ path, action: 'write'|'delete', absolute }]; marks: Map(path -> mark) from the snapshot (empty for a
    // new project). -> { written, kept, skipped: [{ path, reason }] }
    async apply(projectId, userId, changes, marks) {
      const now = await current(projectId)
      const written = [], kept = [], skipped = []
      const ordered = [...changes.filter(change => change.action === 'delete'), ...changes.filter(change => change.action !== 'delete')]
      for (const change of ordered) {
        const name = change.path, target = '/' + name
        if (!writerPath(name)) { skipped.push({ path: name, reason: 'name' }); continue }
        try {
          const entry = now.get(name)
          let doc = null, mark
          if (entry?.kind === 'doc') { doc = await readDoc(projectId, entry.id); mark = doc ? 'doc:' + doc.lines.join('\n') : undefined }
          else if (entry) mark = 'file:' + entry.hash
          if (mark !== marks.get(name)) { kept.push(name); continue }
          if (change.action === 'delete') {
            if (entry) await remove(projectId, target, userId, SOURCE)
            written.push(name)
            continue
          }
          const info = await fs.lstat(change.absolute)
          if (!info.isFile()) { skipped.push({ path: name, reason: 'name' }); continue }
          const bytes = await fs.readFile(change.absolute)
          const text = entry?.kind === 'file' || (!entry && !textName(name)) ? null : asText(bytes)
          if (text !== null && doc) {
            if (await writeDoc(projectId, entry.id, text.split('\n'), doc.version, userId, SOURCE) === 'conflict') { kept.push(name); continue }
          } else if (text !== null) await upsertDoc(projectId, target, text.split('\n'), userId, SOURCE)
          else await upsertFile(projectId, target, change.absolute, userId, SOURCE)
          written.push(name)
        } catch (error) {
          if (!refused(error)) onError(error, 'git apply')
          skipped.push({ path: name, reason: refused(error) ? 'name' : 'not written' })
        }
      }
      return { written, kept, skipped }
    },
  }
}

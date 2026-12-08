// SPDX-License-Identifier: AGPL-3.0-only
// Read-only project context. The router must apply native project authorization.
import { createHash } from 'node:crypto'
const MAX_DOCS = 80, MAX_DOC_BYTES = 512 * 1024, MAX_BYTES = 4 * 1024 * 1024
const MAX_ENTRIES = 2000, MAX_DEPTH = 32, MAX_PROJECTS = 16
const TIMEOUT_MS = 10000, BATCH_SIZE = 4
const hash = value => createHash('sha256').update(value).digest('hex')
export class SourceContextError extends Error {
  constructor(status, message = 'Project source context is unavailable. Retry.') { super(message); this.status = status }
}
function objectId(value) {
  const id = typeof value === 'string' ? value : value?.toHexString?.()
  if (typeof id !== 'string' || !/^[a-f0-9]{24}$/i.test(id)) throw new SourceContextError(502)
  return id.toLowerCase()
}
function name(value) {
  if (typeof value !== 'string' || !value || value.length > 255 || value === '.' || value === '..' || /[/\\\x00-\x1f\x7f]/.test(value)) throw new SourceContextError(502)
  return value
}
function entries(value) {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new SourceContextError(502)
  return value
}
function note(limited, message) {
  const value = message.slice(0, 400)
  if (!limited.includes(value)) {
    if (limited.length < 63) limited.push(value)
    else if (!limited.includes('Additional source coverage limits were omitted.')) limited.push('Additional source coverage limits were omitted.')
  }
}
function selectDocuments(project, projectId, suffix = /\.(tex|bib|md)$/i, includeAssets = false) {
  if (!project) throw new SourceContextError(404)
  if (objectId(project._id) !== projectId || !Array.isArray(project.rootFolder) || project.rootFolder.length !== 1) throw new SourceContextError(502)
  const selected = [], assets = [], limited = [], identities = new Set(), paths = new Set()
  let count = 0
  const register = (entity, path) => {
    if (++count > MAX_ENTRIES) throw new SourceContextError(413, 'Project source context exceeds the file-tree limit.')
    if (!entity || typeof entity !== 'object') throw new SourceContextError(502)
    const id = objectId(entity._id)
    const canonical = path.endsWith('/') ? path.slice(0, -1) : path
    if (identities.has(id) || paths.has(canonical)) throw new SourceContextError(502)
    identities.add(id); paths.add(canonical)
    return id
  }
  function walk(folder, prefix, depth) {
    if (depth > MAX_DEPTH) throw new SourceContextError(413, 'Project source context exceeds the folder-depth limit.')
    register(folder, prefix)
    for (const field of ['docs', 'fileRefs', 'folders']) {
      const children = entries(folder[field])
      if (count + children.length > MAX_ENTRIES) throw new SourceContextError(413, 'Project source context exceeds the file-tree limit.')
      for (const child of children) {
        const path = prefix + name(child?.name)
        if (field === 'folders') { walk(child, path + '/', depth + 1); continue }
        const id = register(child, path)
        if (includeAssets && /\.(pdf|svg|png|jpe?g|webp|eps)$/i.test(path)) assets.push({id,path,kind:field==='docs'?'doc':'file',hash:typeof child.hash==='string'&&/^[a-f0-9]{40}$/i.test(child.hash)?child.hash.toLowerCase():null,rev:Number.isSafeInteger(child.rev)&&child.rev>=0?child.rev:null})
        if (!suffix.test(path)) continue
        if (field === 'docs') selected.push({ id, path })
        else note(limited, `Uploaded source is not indexed: ${path}`)
      }
    }
  }
  walk(project.rootFolder[0], '', 0)
  selected.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : a.id.localeCompare(b.id))
  if (selected.length > MAX_DOCS) note(limited, 'Only the first 80 source documents are indexed.')
  assets.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)
  const bounded=[];let assetBytes=2
  for(const asset of assets){const bytes=Buffer.byteLength(JSON.stringify(asset))+1;if(bounded.length>=500||assetBytes+bytes>256*1024){note(limited,'Figure metadata is limited to500 assets and256 KiB.');break}bounded.push(asset);assetBytes+=bytes}
  return { selected: selected.slice(0, MAX_DOCS), limited, assets:bounded }
}
// Metadata only: this must never call document-updater while its project lock is held.
export function selectBibliographyManifest(project, input) {
  const projectId = objectId(input)
  const { selected: documents, limited } = selectDocuments(project, projectId, /\.bib$/i)
  const body = { documents, limited }
  if (Buffer.byteLength(JSON.stringify(body)) > 256 * 1024) throw new SourceContextError(413)
  return { projectId, ...body, revision: hash(JSON.stringify(body)) }
}
// Figure transactions call this through the private metadata-only web route.
export function selectFigureManifest(project,input){
  const projectId=objectId(input),{selected,assets,limited}=selectDocuments(project,projectId,/\.tex$/i,true)
  const graphics=assets.filter(asset=>!asset.path.split('/').includes('.research'))
  const documents=[...selected.filter(doc=>!doc.path.split('/').includes('.research')),...graphics.filter(asset=>asset.kind==='doc').map(({id,path})=>({id,path}))].sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)
  if(documents.length>80)throw new SourceContextError(413,'Figure sources exceed80 native documents.')
  const body={documents,assets:graphics,limited}
  if(Buffer.byteLength(JSON.stringify(body))>256*1024)throw new SourceContextError(413,'Figure metadata exceeds its supported size.')
  return{projectId,...body,revision:hash(JSON.stringify(body))}
}
function sourceText(result) {
  if (!result || !Array.isArray(result.lines) || !Number.isSafeInteger(result.version) || result.version < 0) throw new SourceContextError(502)
  if (result.lines.length > MAX_DOC_BYTES + 1) return null
  let bytes = Math.max(0, result.lines.length - 1)
  for (const line of result.lines) {
    if (typeof line !== 'string') throw new SourceContextError(502)
    bytes += Buffer.byteLength(line)
    if (bytes > MAX_DOC_BYTES) return null
  }
  return { text: result.lines.join('\n'), version: result.version, bytes }
}

export function createSourceReader({ getProject, getDocument, bibliography = false, figures = false }) {
  if(figures&&bibliography)throw Error('Choose one native source context.')
  const pending = new Map()
  async function snapshot(projectId, signal) {
    const project = await getProject(projectId)
    signal.throwIfAborted()
    const figureManifest=figures?selectFigureManifest(project,projectId):null
    const { selected, limited, assets } = figureManifest?{selected:figureManifest.documents,limited:[...figureManifest.limited],assets:figureManifest.assets}:selectDocuments(project, projectId, bibliography ? /\.bib$/i : undefined, !bibliography)
    const manifest = figureManifest || (bibliography ? selectBibliographyManifest(project, projectId) : null)
    const documents = []
    let bytes = 0
    for (let at = 0; at < selected.length; at += BATCH_SIZE) {
      signal.throwIfAborted()
      if (bytes === MAX_BYTES) { note(limited, 'Source context is limited to 4 MiB.'); break }
      const batch = selected.slice(at, at + BATCH_SIZE)
      const loaded = await Promise.all(batch.map(async document => {
        signal.throwIfAborted()
        const result = await getDocument(projectId, document.id, signal)
        signal.throwIfAborted()
        return sourceText(result)
      }))
      for (let index = 0; index < batch.length; index++) {
        const source = loaded[index], document = batch[index]
        if (!source) { note(limited, `Source exceeds 512 KiB: ${document.path}`); continue }
        if (bytes + source.bytes > MAX_BYTES) { note(limited, 'Source context is limited to 4 MiB.'); continue }
        bytes += source.bytes
        documents.push({ ...document, text: source.text, version: source.version })
      }
    }
    let rootDocumentId = null
    if (!bibliography && !figures && project.rootDoc_id != null) {
      const main = objectId(project.rootDoc_id)
      if (documents.some(document => document.id === main && /\.tex$/i.test(document.path))) rootDocumentId = main
      else note(limited, 'The main document is not available in the indexed editable TeX sources.')
    }
    if(figures){const fresh=selectFigureManifest(await getProject(projectId),projectId);signal.throwIfAborted();if(fresh.revision!==figureManifest.revision)throw new SourceContextError(409,'Figure files changed. Preview again.')}
    const root = bibliography ? {} : figures?{assets,manifest:figureManifest}:{ rootDocumentId, assets }
    const coverage = [...new Set(limited)].sort()
    const revision = hash(JSON.stringify({ documents: documents.map(({ id, path, version, text }) => ({ id, path, version, hash: hash(text) })), limited: coverage, ...root }))
    return { documents, revision, limited: coverage, ...root, ...(manifest ? { manifestRevision: manifest.revision } : {}) }
  }
  return function readSources(input) {
    let projectId
    try { projectId = objectId(input) } catch { return Promise.reject(new SourceContextError(400, 'Choose a valid writing project.')) }
    if (pending.has(projectId)) return pending.get(projectId)
    if (pending.size >= MAX_PROJECTS) return Promise.reject(new SourceContextError(503, 'Project source context is busy. Retry shortly.'))
    const controller = new AbortController()
    let timer
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const error = new SourceContextError(504, 'Project source context took too long. Retry.')
        controller.abort(error); reject(error)
      }, TIMEOUT_MS)
    })
    const work = Promise.race([snapshot(projectId, controller.signal), deadline]).catch(error => {
      const reason = controller.signal.aborted ? controller.signal.reason : error
      controller.abort(error)
      throw reason instanceof SourceContextError ? reason : new SourceContextError(502)
    }).finally(() => { clearTimeout(timer); pending.delete(projectId) })
    pending.set(projectId, work)
    return work
  }
}

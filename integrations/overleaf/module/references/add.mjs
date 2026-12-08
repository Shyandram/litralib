// SPDX-License-Identifier: AGPL-3.0-only
// Add one library paper to a project's bibliography on the server, without switching the author's open file. Shared by
// "Write in Writer" from LitraLib and by \cite{ completion. The current .bib text comes from document-updater (unflushed
// edits included); the entry is appended through Overleaf's own locked append (OT, History attribution, track changes),
// so collaborators see it arrive live. An exact existing entry is linked instead of duplicated. The author's files are
// never renamed, moved or rewritten; with no .bib at all, a new references.bib (or a free name) is created.
import { ReferencePlanError, planAdd, checkLink, proposeKey, libraryEntry, scanBibliography } from './plan.mjs'

const ROOT_BIB = /\\(?:bibliography|addbibresource|addglobalbib|nobibliography)\s*(?:\[[^\]]*\]\s*)?\{([^}]*)\}/g

// The .bib files the root document names (\bibliography{a,b}, \addbibresource{refs.bib}), as project paths.
export function namedBibliographies(text = '', rootPath = 'main.tex') {
  const dir = rootPath.includes('/') ? rootPath.slice(0, rootPath.lastIndexOf('/') + 1) : ''
  const names = new Set()
  for (const line of String(text).split('\n')) {
    const code = line.replace(/(^|[^\\])%.*$/, '$1')
    for (const match of code.matchAll(ROOT_BIB)) for (const part of match[1].split(',')) {
      const name = part.trim().replace(/^\.\//, '')
      if (!name) continue
      names.add((dir + (/\.bib$/i.test(name) ? name : name + '.bib')).replace(/^\/+/, ''))
    }
  }
  return names
}

// The paper's own bibliography at the root: references.bib, or the references-N.bib made when that name was taken.
const ownBibliography = files => files.map(file => [file, /^references(?:-(\d+))?\.bib$/i.exec(file.path)]).filter(([, match]) => match)
  .sort(([a, x], [b, y]) => (b.path === 'references.bib') - (a.path === 'references.bib') || Number(x[1] ?? 1) - Number(y[1] ?? 1))[0]?.[0] ?? null

// deps: { library, readBibliography(projectId), readSources(projectId), store(), append(projectId, docId, lines, userId),
// createBib(projectId, name, lines, userId) -> documentId }
export function createPaperAdder({ library, readBibliography, readSources, store, append, createBib }) {
  const queues = new Map()
  // One add at a time per project in this process, so a double click links the first entry instead of adding two.
  const serial = (projectId, work) => {
    const previous = queues.get(projectId) || Promise.resolve()
    const next = previous.catch(() => {}).then(work)
    queues.set(projectId, next)
    return next.finally(() => { if (queues.get(projectId) === next) queues.delete(projectId) })
  }
  async function linked(projectId, paper, key, documentId, userId) {
    // The append is applied under the document lock before it returns; allow a short catch-up for the reader.
    let entry
    for (let attempt = 0; attempt < 5; attempt++) {
      try { entry = checkLink({ paper, snapshot: await readBibliography(projectId), key, documentId }); break }
      catch (error) { if (attempt === 4 || error.status !== 409) throw error; await new Promise(resolve => setTimeout(resolve, 200)) }
    }
    await (await store()).link({ projectId, key, paperId: paper.id, documentId: entry.documentId, userId: String(userId), fingerprint: paper.fingerprint })
    return entry
  }
  // ownFile: when the choice between several .bib files is unclear, use the paper's own references.bib at the root
  // (made when missing) instead of asking. Used when a project is started from a research map.
  return function add({ accountId, projectId, userId, paperId, documentId, ownFile = false }) {
    return serial(projectId, async () => {
      const paper = (await library.papers(accountId, [paperId])).get(paperId)
      if (!paper) throw new ReferencePlanError(404, 'This paper is not available to your library account.')
      const [snapshot, links] = await Promise.all([readBibliography(projectId), store().then(s => s.list(projectId))])
      const plan = planAdd({ paper, snapshot, links, documentId })
      const sources = await readSources(projectId).catch(() => null)
      const root = sources?.documents?.find(item => item.id === sources.rootDocumentId)
      const named = root ? namedBibliographies(root.text, root.path) : new Set()
      // Already linked, or the file already has this paper's DOI/arXiv entry: use that key, append nothing.
      const exact = plan.matches.find(match => match.reason === 'linked') || plan.matches.find(match => !match.linkedTo)
      if (exact) {
        if (exact.reason !== 'linked') await linked(projectId, paper, exact.key, exact.documentId, userId)
        return { key: exact.key, path: exact.path, documentId: exact.documentId, added: false, created: false, needsBibliography: !named.has(exact.path) }
      }
      let target = plan.add
      if (!target && plan.files.length > 1) {
        const pick = plan.files.filter(file => named.has(file.path))
        const own = pick.length === 1 ? pick[0] : ownFile ? ownBibliography(plan.files) : null
        if (pick.length !== 1 && !ownFile) throw Object.assign(new ReferencePlanError(409, 'This paper has several bibliography files. Choose one.'), { files: plan.files })
        if (own) target = planAdd({ paper, snapshot, links, documentId: own.id }).add
      }
      if (!target) {
        // No editable .bib: create one at the project root under a free name, never replacing or renaming a file.
        const taken = new Set([...(sources?.documents || []), ...snapshot.documents].map(item => String(item.path).toLowerCase()))
        for (const item of snapshot.limited || []) taken.add(String(item?.path ?? item).toLowerCase())
        let name = 'references.bib'
        for (let n = 2; taken.has(name); n++) name = `references-${n}.bib`
        const key = proposeKey(paper, new Set(scanBibliography(snapshot).map(entry => entry.key)))
        const created = await createBib(projectId, name, [...libraryEntry(paper, key).split('\n'), ''], userId)
        await linked(projectId, paper, key, created, userId)
        return { key, path: name, documentId: created, added: true, created: true, needsBibliography: !named.has(name) }
      }
      // Overleaf's append adds whole lines after the current ones: keep one blank line before the entry and end the
      // file with a newline.
      const current = snapshot.documents.find(item => item.id === target.documentId)?.text ?? ''
      const lines = target.entry.split('\n')
      await append(projectId, target.documentId, current === '' || current.endsWith('\n') ? [...lines, ''] : ['', ...lines, ''], userId)
      await linked(projectId, paper, target.key, target.documentId, userId)
      return { key: target.key, path: target.path, documentId: target.documentId, added: true, created: false, needsBibliography: !named.has(target.path) }
    })
  }
}

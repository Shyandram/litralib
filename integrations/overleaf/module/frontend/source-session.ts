import {buildFigureInventory,type FigureReport,type NativeFigureUse} from './figure-inventory'
import type {FigureAsset} from './source-context'
import {buildSourceChecks,type SourceChecks,type SourceFinding} from './source-checks'
import {highlightPackageContext} from './highlight-package-context'
// SPDX-License-Identifier: AGPL-3.0-only
import {buildProjectOutline,type ProjectOutlineReport,type ProjectOutlineEntry} from './project-outline'
import { buildBibliographyReview } from './bibliography-review'
import { buildSourceIndex, resolveSourceTarget, type Definition, type SourceIndex, type SourceSnapshot, type SourceTarget } from './source-context'
type Operations = {
  flush: (signal: AbortSignal) => Promise<void>
  readSnapshot: (signal: AbortSignal) => Promise<SourceSnapshot>
  openDefinition: (entry: Definition, signal: AbortSignal, navigationCurrent: () => boolean) => Promise<void>
  readAsset?: (asset:FigureAsset,signal:AbortSignal,current:()=>boolean)=>Promise<Blob>
  now?: () => number
}
export function createSourceSession({ flush, readSnapshot, openDefinition, readAsset, now = Date.now }: Operations) {
  let epoch = 0, closed = false, cache: SourceIndex | null = null, cachedAt = 0
  let pending: Promise<SourceIndex> | null = null, loading: AbortController | null = null
  const lifetime = new AbortController()
  function invalidate() { epoch++; cache = null; loading?.abort(new Error('Source context changed. Try again.')); loading = null; pending = null }
  async function load(fresh = false): Promise<SourceIndex> {
    if (closed) throw new Error('Source context is closed.')
    if (fresh) invalidate()
    if (cache && now() - cachedAt < 15000) return cache
    if (pending) return pending
    const version = epoch, controller = new AbortController()
    loading = controller
    const timer = setTimeout(() => controller.abort(new Error('Source context took too long. Retry.')), 15000)
    const check = () => { controller.signal.throwIfAborted(); if (closed || version !== epoch) throw new Error('Source context changed. Try again.') }
    pending = (async () => {
      await flush(controller.signal); check()
      const snapshot = await readSnapshot(controller.signal); check()
      const index = buildSourceIndex(snapshot); check()
      cache = index; cachedAt = now(); return index
    })().finally(() => { clearTimeout(timer); if (loading === controller) { loading = null; pending = null } })
    return pending
  }
  return {
    invalidate,
    async figures(){return buildFigureInventory(await load(true))},
    async navigateFigure(report:FigureReport,selected:NativeFigureUse,navigationCurrent:()=>boolean,reference?:number){
      if(!navigationCurrent())throw Error('The figure view closed or changed.')
      const index=await load(true)
      if(!navigationCurrent()||index.revision!==report.revision)throw Error('Project sources or figures changed. Scan figures again before jumping.')
      const fresh=buildFigureInventory(index),use=fresh.uses.find(use=>use.id===selected.id)
      if(!use)throw Error('The figure use changed. Scan figures again.')
      let definition=use.definition
      if(reference!==undefined){const ref=Number.isSafeInteger(reference)?use.references[reference]:null,doc=ref?index.documents.find(doc=>doc.path===ref.source):null;if(!ref||!doc)throw Error('The figure reference changed. Scan again.');let offset=0;for(let line=1;line<ref.line;line++){const next=doc.text.indexOf('\n',offset);if(next<0)throw Error('The figure reference changed.');offset=next+1}definition={...doc,offset,line:ref.line,title:use.labels.join(', '),detail:'Figure reference'}}
      await openDefinition(definition,lifetime.signal,navigationCurrent)
    },
    async figureAsset(report:FigureReport,asset:FigureAsset,current:()=>boolean,signal:AbortSignal){
      const combined=AbortSignal.any([signal,lifetime.signal,AbortSignal.timeout(20000)]),check=()=>{combined.throwIfAborted();if(!current())throw Error('The figure view closed or changed.')}
      check();const before=await load(true);check()
      const selected=before.assets?.find(file=>file.id===asset.id&&file.path===asset.path&&file.hash===asset.hash)
      if(before.revision!==report.revision||!selected)throw Error('Project sources or figures changed. Scan figures again.')
      if(!readAsset)throw Error('Native figure previews are unavailable.')
      const blob=await readAsset(selected,combined,current);check()
      const after=await load(true);check();if(after.revision!==report.revision)throw Error('Project sources or figures changed. Scan figures again.')
      return blob
    },
    async sourceChecks(){return buildSourceChecks(await load(true))},
    async navigateSourceFinding(report:SourceChecks,selected:SourceFinding,navigationCurrent:()=>boolean){
      if(!navigationCurrent())throw Error('The source checks closed or changed. Scan again before jumping.')
      const index=await load(true)
      if(!navigationCurrent()||index.revision!==report.revision)throw Error('Project sources changed. Scan source checks again before jumping.')
      const fresh=buildSourceChecks(index),entry=fresh[selected.kind]?.find(entry=>entry.id===selected.id)
      if(!entry)throw Error('This source finding changed. Scan source checks again.')
      await openDefinition(entry.definition,lifetime.signal,navigationCurrent)
    },
    async highlightContext() { return highlightPackageContext(await load(true)) },
    async outline(chosenRoot?:string) { return buildProjectOutline(await load(true),chosenRoot) },
    async navigateOutline(report:ProjectOutlineReport, selected:ProjectOutlineEntry, navigationCurrent:()=>boolean) {
      if(!navigationCurrent())throw new Error('The outline closed or changed. Reopen it before jumping.')
      const fresh=buildProjectOutline(await load(true),report.projectRoot?undefined:report.root?.id)
      if(!navigationCurrent()||fresh.root?.id!==report.root?.id)throw new Error('The main document changed. Refresh the whole-paper outline.')
      const entry=fresh.entries.find(entry=>entry.id===selected.id)
      if(!entry||entry.definition.text!==selected.definition.text)throw new Error('The section source changed. Refresh the whole-paper outline before jumping.')
      lifetime.signal.throwIfAborted()
      await openDefinition(entry.definition,lifetime.signal,navigationCurrent)
    },
    async navigateChecklist(id:string,revision:string,navigationCurrent:()=>boolean) {
      if(!navigationCurrent())throw Error('The checklist closed or changed. Reopen it before jumping.')
      const index=await load(true)
      if(!navigationCurrent()||index.revision!==revision)throw Error('The linked source changed. Refresh the checklist before opening it.')
      const doc=index.documents.find(doc=>doc.id===id)
      if(!doc)throw Error('The linked source is unavailable. Refresh the checklist.')
      await openDefinition({...doc,offset:0,line:1,title:doc.path,detail:'Checklist source'},lifetime.signal,navigationCurrent)
    },
    async review(fresh = true) { return buildBibliographyReview(await load(fresh)) },
    dispose() { closed = true; lifetime.abort(); invalidate() },
    async resolve(target: SourceTarget, fresh = false) { return resolveSourceTarget(await load(fresh), target) },
    // For previews (the PDF citation card): answer from the index already built, even if older than 15s, and refresh
    // it in the background; only the first preview waits for the project to be read.
    async peek(target: SourceTarget) {
      if (cache) { if (now() - cachedAt >= 15000) void load().catch(() => {}); return resolveSourceTarget(cache, target) }
      return resolveSourceTarget(await load(), target)
    },
    // Build the index ahead of a preview (the pointer entered the PDF), so the first one is quick too.
    warm() { if (!cache && !pending && !closed) void load().catch(() => {}) },
    async navigate(target: SourceTarget, selected: Definition, originCurrent: () => boolean, navigationCurrent: () => boolean = () => true) {
      const result = resolveSourceTarget(await load(true), target)
      if (!originCurrent()) throw new Error('The active source changed. Open reference help again.')
      const sameFile = result.entries.filter(entry => entry.id === selected.id && entry.path === selected.path)
      const entry = sameFile.length === 1 ? sameFile[0] : sameFile.find(entry => entry.text === selected.text && entry.offset === selected.offset)
      if (!entry) throw new Error('The definition changed or became ambiguous. Open reference help again.')
      lifetime.signal.throwIfAborted()
      await openDefinition(entry, lifetime.signal, navigationCurrent)
    },
  }
}
export type SourceSession = ReturnType<typeof createSourceSession>

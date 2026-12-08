// SPDX-License-Identifier: AGPL-3.0-only
import {useEffect,useRef,useState,useMemo} from 'react'
import FigurePreview from './figure-preview'
import {nativeFigureUrl} from './figure-asset.mjs'
import OLButton from '@/shared/components/ol/ol-button'
function FileArguments({file}){
  const[page,setPage]=useState(0),at=Math.min(page,Math.max(0,Math.ceil(file.changes.length/20)-1))
  return <details open={file.changes.length<=10}><summary>{file.changes.length} image arguments</summary><ol start={at*20+1}>{file.changes.slice(at*20,at*20+20).map((change,n)=><li key={n}><del>{change.before}</del> → <ins>{change.after}</ins></li>)}</ol>{file.changes.length>20&&<div className="writer-checklist-actions"><OLButton variant="secondary" disabled={at===0} onClick={()=>setPage(at-1)}>Previous arguments</OLButton><span>{at*20+1}–{Math.min((at+1)*20,file.changes.length)}</span><OLButton variant="secondary" disabled={(at+1)*20>=file.changes.length} onClick={()=>setPage(at+1)}>Next arguments</OLButton></div>}</details>
}
export default function FigureReplacements({createClient,inventory,selection,onChanged,session,projectId}){
  const container=useRef(null),client=useRef(null),live=useRef(true),generation=useRef(0),[report,setReport]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[target,setTarget]=useState(''),[selected,setSelected]=useState(''),[expanded,setExpanded]=useState(false),[inspecting,setInspecting]=useState(false)
  const current=version=>live.current&&version===generation.current
  async function run(action,arg){
    const version=++generation.current;setBusy(true);setError('')
    try{const result=await client.current[action](arg);if(current(version)){setReport(result);if(action==='preview')setSelected(result.plans[0]?.id||'');if(['apply','undo','recover'].includes(action))onChanged();if(action!=='read')requestAnimationFrame(()=>{if(current(version)){const chosen=result.plans.find(plan=>plan.id===(typeof arg==='string'?arg:result.plans[0]?.id)),targetAction=action==='preview'?'apply':chosen?.files.some(file=>file.state==='applied')?'undo':null;const button=targetAction?container.current?.querySelector('[data-figure-action="'+targetAction+'"]'):null;(button&&!button.disabled?button:container.current?.querySelector('summary'))?.focus({preventScroll:true})}});return true}}
    catch(failure){if(current(version))setError(failure.message)}finally{if(current(version))setBusy(false)}
    return false
  }
  useEffect(()=>{const api=createClient();client.current=api;live.current=true;void run('read');return()=>{live.current=false;generation.current++;api.dispose()}},[createClient])
  useEffect(()=>{if(selection){setTarget('');setExpanded(true);setInspecting(false);const frame=requestAnimationFrame(()=>{container.current?.querySelector('summary')?.scrollIntoView({block:'start',behavior:window.matchMedia?.('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});container.current?.querySelector('[aria-label="Replacement image"]')?.focus({preventScroll:true})});return()=>cancelAnimationFrame(frame)}},[selection])
  const asset=inventory?.assets.find(asset=>asset.path===target),targetUse=useMemo(()=>asset?{file:asset,asset:asset.path,widthInches:null}:null,[asset]),previewCurrent=useRef(null);if(!previewCurrent.current)previewCurrent.current=()=>live.current
  const uses=inventory?.uses.filter(use=>selection?.kind==='asset'?use.asset===selection.value:!use.asset&&use.raw===selection?.value)||[]
  const plan=report?.plans.find(plan=>plan.id===selected)||report?.plans.find(plan=>plan.files.some(file=>['pending','unknown'].includes(file.operation?.phase)))||report?.plans[0],pending=report?.plans.some(plan=>plan.files.some(file=>['pending','unknown'].includes(file.operation?.phase))),disabled=busy||!client.current?.writable(),applied=plan?.files.filter(file=>file.state==='applied').length||0,ready=plan?.files.some(file=>file.state==='preview')&&!plan?.files.some(file=>file.state==='conflict')
  return <details ref={container} className="writer-figure-replacements" open={expanded} onToggle={event=>setExpanded(event.currentTarget.open)}><summary>Replace figures and undo</summary>
    <p>Preview all matching image arguments before applying. Image files stay in place. Saved previews and undo records are private to your Writer account in this paper.</p>
    {busy&&<p role="status">Reading or updating saved figure operations…</p>}{error&&<p role="alert">{error}</p>}{report&&!report.capabilities.write&&<p>Native project writer access is required to replace or undo figures.</p>}
    {selection&&<form onSubmit={event=>{event.preventDefault();void run('preview',{selector:selection,target})}}>
      <p>Replace usages of <strong>{selection.value}</strong></p>
      <label>Replacement image<select aria-label="Replacement image" value={target} disabled={disabled||pending} onChange={event=>{setTarget(event.target.value);setInspecting(false)}}><option value="">Choose a project image</option>{inventory?.assets.filter(asset=>asset.path!==selection.value).map(asset=><option key={asset.id} value={asset.path}>{asset.path}</option>)}</select></label>
      {asset&&<><a href={nativeFigureUrl(projectId,asset)} download>Download target image</a>{/\.(png|jpe?g|webp)$/i.test(asset.path)&&<div className="writer-checklist-actions"><OLButton variant="secondary" disabled={busy} onClick={()=>setInspecting(!inspecting)}>{inspecting?'Hide target image':'Inspect target image'}</OLButton></div>}{inspecting&&targetUse&&<FigurePreview report={inventory} use={targetUse} uses={uses} session={session} current={previewCurrent.current}/>}</>}
      <OLButton type="submit" variant="secondary" disabled={disabled||pending||!target}>Preview replacement</OLButton>
    </form>}
    {!selection&&<p>Scan figures, then choose Replace usages beside an image.</p>}
    {report?.plans.length>0&&<><label>Saved replacement<select aria-label="Saved replacement" value={plan?.id||''} disabled={busy} onChange={event=>setSelected(event.target.value)}>{report.plans.map(item=><option key={item.id} value={item.id}>{item.selector.value} → {item.target} · {new Date(item.createdAt).toLocaleString()}</option>)}</select></label>
      {plan&&<><p role="status">{applied} of {plan.files.length} files recorded as updated.</p><p>These are saved outcomes. Undo rechecks the current source.</p>
        <div className="writer-checklist-actions"><OLButton data-figure-action="apply" variant="primary" disabled={disabled||pending||!ready} onClick={()=>void run('apply',plan.id)}>Apply preview</OLButton><OLButton data-figure-action="undo" variant="secondary" disabled={disabled||pending||!applied} onClick={()=>void run('undo',plan.id)}>Undo replacement</OLButton>{plan?.files.some(file=>['pending','unknown'].includes(file.operation?.phase))&&<OLButton variant="secondary" disabled={disabled} onClick={()=>void run('recover',plan.id)}>Recover pending change</OLButton>}</div>
        {pending&&<p>Outcome pending or uncertain. Recover saved status; do not apply the change again. If proof is unavailable, inspect native History.</p>}
        {plan.files.some(file=>file.state==='conflict')&&<p>Some source or image files changed. Create a fresh preview for remaining usages. Successful files remain undoable.</p>}
        <ol>{plan.files.map(file=><li key={file.documentId}><strong>{file.path}</strong><p>{({preview:'Awaiting approval',applied:'Updated',undone:'Undone',conflict:'Not updated'})[file.state]}{['pending','unknown'].includes(file.operation?.phase)?' · pending recovery':''}</p>{file.message&&<p>{file.message}</p>}<FileArguments file={file}/></li>)}</ol>
      </>}
    </>}
    <OLButton variant="secondary" disabled={busy} onClick={()=>void run('read')}>Refresh saved operations</OLButton>
  </details>
}

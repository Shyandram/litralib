// SPDX-License-Identifier: AGPL-3.0-only
import {useEffect,useRef,useState} from 'react'
import {useProjectContext} from '@/shared/context/project-context'
import OLButton from '@/shared/components/ol/ol-button'
import {nativeFigureUrl} from './figure-asset.mjs'
import FigurePreview from './figure-preview'
import FigureReplacements from './figure-replacements'
import {usePermissionsContext} from '@/features/ide-react/context/permissions-context'
const raster=path=>/\.(png|jpe?g|webp)$/i.test(path)
export default function ChecklistFigures({session,createClient,onNavigate}){
  const {write}=usePermissionsContext(),{projectId}=useProjectContext(),live=useRef(true),generation=useRef(0)
  const [report,setReport]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[query,setQuery]=useState(''),[page,setPage]=useState(0),[selected,setSelected]=useState(''),[scanned,setScanned]=useState(''),[replacement,setReplacement]=useState(null)
  const current=useRef(null);if(!current.current)current.current=()=>live.current
  useEffect(()=>{live.current=true;return()=>{live.current=false;generation.current++;session.invalidate()}},[session])
  async function scan(){const version=++generation.current;setSelected('');setBusy(true);setReport(null);setError('');try{const value=await session.figures();if(live.current&&version===generation.current){setReport(value);setScanned(new Date().toLocaleString());setPage(0)}}catch(failure){if(live.current&&version===generation.current)setError(failure.message)}finally{if(live.current&&version===generation.current)setBusy(false)}}
  async function open(use,reference){const version=generation.current;setBusy(true);setError('');try{await session.navigateFigure(report,use,()=>live.current&&version===generation.current,reference);if(live.current&&version===generation.current)onNavigate()}catch(failure){if(live.current&&version===generation.current)setError(failure.message)}finally{if(live.current&&version===generation.current)setBusy(false)}}
  const filter=query.trim().toLowerCase(),uses=(report?.uses||[]).filter(use=>!filter||[use.raw,use.asset||'',use.caption,use.source,...use.labels].some(value=>value.toLowerCase().includes(filter))),at=Math.min(page,Math.max(0,Math.ceil(uses.length/20)-1))
  return <section className="writer-checklist-figures" aria-label="Figure inventory"><h3>Figures</h3><p>Inspect image paths, captions, labels and references.</p>
    <OLButton variant="secondary" disabled={busy} onClick={()=>void scan()}>Scan figures</OLButton>{busy&&<p role="status">Reading figure sources…</p>}{error&&<p role="alert">{error}</p>}
    <FigureReplacements createClient={createClient} inventory={report} selection={replacement} projectId={projectId} session={session} onChanged={()=>{session.invalidate();setReport(null);setSelected('');setReplacement(null)}}/>
    {report&&<><p role="status">{report.uses.length} graphics uses found</p><p>Scanned {scanned}. Scan again after source or image changes.</p>
      <details><summary>Figure coverage{report.limited.length?' · incomplete':''}</summary><p>Literal indexed TeX sources, including unlinked files, are checked. Project .research files are excluded. Macros, conditionals and package behavior are not executed. Missing captions or references are prompts to review; this scan does not certify submission readiness. Raster previews are limited to8 MiB. PDF/SVG/EPS rendering is not connected yet. Replacement previews and exact undo are available below for native project writers.</p>{report.limited.length>0&&<ul>{report.limited.map((note,n)=><li key={n}>{note}</li>)}</ul>}</details>
      <label>Filter figures<input aria-label="Filter figures" value={query} onChange={event=>{setQuery(event.target.value);setPage(0);setSelected('')}}/></label>
      {!uses.length&&<p>{report.uses.length?'No matching figure uses.':'No literal graphics commands were found in the scanned sources.'}</p>}
      <ol className="writer-figure-uses" start={at*20+1}>{uses.slice(at*20,at*20+20).map(use=><li key={use.id} className="writer-figure-use">
        <strong>{use.asset||use.raw}</strong><div className="writer-checklist-actions"><OLButton variant="secondary" disabled={busy||!write||use.dynamic} onClick={()=>setReplacement({kind:use.asset?'asset':'raw',value:use.asset||use.raw})}>Replace usages</OLButton></div>{!use.asset&&<p>{use.dynamic?'Unresolved path: macro or ambiguous filename.':report.limited.length?'Image not resolved in the available coverage.':'Image missing from the native figure file inventory.'}</p>}
        <p>{use.caption?use.caption.slice(0,2000)+(use.caption.length>2000?'… (open source for full caption)':''):'Empty or unresolved caption'}</p><p>{use.labels.length?'Labels: '+use.labels.slice(0,20).join(', ')+(use.labels.length>20?'…':''):'No literal label'}</p>{use.duplicateLabels.length>0&&<p>Duplicate labels: {use.duplicateLabels.slice(0,20).join(', ')+(use.duplicateLabels.length>20?'…':'')}</p>}
        <div className="writer-checklist-actions"><OLButton variant="secondary" disabled={busy} onClick={()=>void open(use)}>Open {use.source}, line {use.line}</OLButton>{use.references.slice(0,20).map((ref,n)=><OLButton key={n} variant="secondary" disabled={busy} onClick={()=>void open(use,n)}>Reference: {ref.source}, line {ref.line}</OLButton>)}</div>
        {!use.references.length&&<p>No literal references found</p>}{use.references.length>20&&<p>First20 of {use.references.length} references shown.</p>}
        {use.file&&<><a href={nativeFigureUrl(projectId,use.file)} download rel="noopener noreferrer">Download current original</a>{raster(use.file.path)?<div className="writer-checklist-actions"><OLButton variant="secondary" disabled={busy} onClick={()=>setSelected(selected===use.id?'':use.id)}>{selected===use.id?'Hide image':'Inspect image'}</OLButton></div>:<p>Vector-format file · raster DPI is not measured.</p>}{selected===use.id&&<FigurePreview report={report} use={use} session={session} current={current.current}/>}</>}
      </li>)}</ol>
      {uses.length>20&&<div className="writer-checklist-actions"><OLButton variant="secondary" disabled={busy||at===0} onClick={()=>{setPage(at-1);setSelected('')}}>Previous figures</OLButton><span>{at*20+1}–{Math.min((at+1)*20,uses.length)} of {uses.length}</span><OLButton variant="secondary" disabled={busy||(at+1)*20>=uses.length} onClick={()=>{setPage(at+1);setSelected('')}}>Next figures</OLButton></div>}
    </>}
  </section>
}

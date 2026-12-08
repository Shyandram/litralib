// SPDX-License-Identifier: AGPL-3.0-only
import {useEffect,useRef,useState} from 'react'
import OLButton from '@/shared/components/ol/ol-button'
const names={todos:'TODO markers',labels:'Unreferenced label candidates',citations:'Uncited entry candidates'}
export default function ChecklistSourceChecks({session,onNavigate}){
  const live=useRef(true),generation=useRef(0)
  const [report,setReport]=useState(null),[loading,setLoading]=useState(false),[opening,setOpening]=useState(''),[error,setError]=useState(''),[kind,setKind]=useState('todos'),[query,setQuery]=useState(''),[page,setPage]=useState(0),[scannedAt,setScannedAt]=useState('')
  const current=version=>live.current&&version===generation.current
  useEffect(()=>{live.current=true;return()=>{live.current=false;generation.current++;session.invalidate()}},[session])
  async function scan(){const version=++generation.current;setLoading(true);setReport(null);setError('');setOpening('');try{const value=await session.sourceChecks();if(current(version)){setReport(value);setPage(0);setScannedAt(new Date().toLocaleString())}}catch(failure){if(current(version))setError(failure.message)}finally{if(current(version))setLoading(false)}}
  async function open(entry){const version=generation.current;setOpening(entry.id);setError('');try{await session.navigateSourceFinding(report,entry,()=>current(version));if(current(version))onNavigate()}catch(failure){if(current(version))setError(failure.message)}finally{if(current(version))setOpening('')}}
  const busy=loading||Boolean(opening),filter=query.trim().toLowerCase(),entries=(report?.[kind]||[]).filter(row=>!filter||[row.key,row.preview,row.definition.path].some(value=>value.toLowerCase().includes(filter))),at=Math.min(page,Math.max(0,Math.ceil(entries.length/20)-1)),visible=entries.slice(at*20,at*20+20)
  return <section className="writer-checklist-source-checks" aria-label="Source checks">
    <h3>Source checks</h3><p>Find TODOs and source locations to review before submission.</p>
    <OLButton variant="secondary" disabled={busy} onClick={()=>void scan()}>Scan source checks</OLButton>
    {loading&&<p role="status">Scanning saved project sources…</p>}{error&&<p role="alert">{error}</p>}
    {report&&<>
      <p role="status">{Object.keys(names).map(value=>`${names[value]}: ${report[value].length}${report.truncated[value]?'+':''}`).join(' · ')}</p>
      <p>Scanned {scannedAt}. Scan again after source edits.</p>
      <details><summary>Source-check coverage{report.limited.length?' · incomplete':''}</summary><p>Indexed TeX, Bib and Markdown project sources are read, including unlinked files. Project-local .research files are excluded. TODO markers follow lexical comment and todo-command rules, including examples. Symbol candidates use literal commands and bibliography dependencies; macros, package behavior and conditionals are not executed. Candidates may still be needed: inspect the source before changing them. These checks do not establish submission readiness.</p>{report.limited.length>0&&<ul>{report.limited.map((message,index)=><li key={index}>{message}</li>)}</ul>}</details>
      {report.limited.length>0&&<p>Source-check coverage is incomplete. Review the coverage details.</p>}
      <label>Source check kind<select aria-label="Source check kind" value={kind} disabled={busy} onChange={event=>{setKind(event.target.value);setPage(0)}}>{Object.entries(names).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
      <label>Filter findings<input aria-label="Filter source findings" type="search" maxLength={256} value={query} disabled={busy} onChange={event=>{setQuery(event.target.value);setPage(0)}} placeholder="Marker, key, preview or file"/></label>
      {!entries.length&&<p>{filter?'No findings match this filter.':'No matching locations were found in the indexed literal source. This is not a submission-readiness verdict.'}</p>}
      <ol className="writer-checklist-source-findings" start={at*20+1}>{visible.map(row=><li key={row.id}><button type="button" disabled={busy} onClick={()=>void open(row)} aria-label={`Open ${row.key} in ${row.definition.path}, line ${row.definition.line}`}><strong>{row.key}</strong><span>{row.preview}</span><small>{row.definition.path}, line {row.definition.line}</small></button></li>)}</ol>
      {entries.length>20&&<div className="writer-checklist-actions"><OLButton variant="secondary" disabled={busy||at===0} onClick={()=>setPage(at-1)}>Previous findings</OLButton><span>{at*20+1}–{Math.min((at+1)*20,entries.length)} of {entries.length}</span><OLButton variant="secondary" disabled={busy||(at+1)*20>=entries.length} onClick={()=>setPage(at+1)}>Next findings</OLButton></div>}
    </>}
  </section>
}

// SPDX-License-Identifier: AGPL-3.0-only
import {useEffect,useRef,useState} from 'react'
import {OLModal,OLModalHeader,OLModalTitle,OLModalBody,OLModalFooter} from '@/shared/components/ol/ol-modal'
import OLButton from '@/shared/components/ol/ol-button'
import {usePermissionsContext} from '@/features/ide-react/context/permissions-context'
import {itemCondition,itemPasses} from '../checklist/lattice/submission-item-state.mjs'
import {deadlineInstant,deadlineUrgency,durationParts} from '../checklist/lattice/deadline-time.mjs'
import getMeta from '@/utils/meta'
import {reviewResults} from './review-rows.mjs'
import './checklist.scss'
import ChecklistSourceChecks from './checklist-source-checks'
import ChecklistTemplates from './checklist-templates'
import ChecklistFigures from './checklist-figures'
const conditionOf=(item,stat)=>item.requiredPath?'unresolved':itemCondition(item,stat)
const labels={unresolved:'Unresolved source link',todo:'To do',review:'Awaiting review',confirmed:'Confirmed',missing:'Linked source missing',changed:'Source changed since confirmation',pending:'Linked source not read'}
function safeLink(value){try{const url=new URL(value);return['http:','https:'].includes(url.protocol)&&!url.username&&!url.password?url.href:null}catch{return null}}
function Settings({value,disabled,onSave}){
  const deadline=value.deadline||{venue:'',kind:'paper',due:''}
  const [words,setWords]=useState(value.wordBudget??''),[pages,setPages]=useState(value.pageBudget??''),[venue,setVenue]=useState(deadline.venue),[kind,setKind]=useState(deadline.kind),[due,setDue]=useState(deadline.due)
  const budget=text=>text===''?null:Number(text)
  return <details><summary>Budgets and AoE deadline</summary><form onSubmit={event=>{event.preventDefault();void onSave({type:'settings',wordBudget:budget(words),pageBudget:budget(pages),deadline:due?{venue,kind,due}:null})}}>
    <div className="writer-checklist-fields"><label>Word budget<input aria-label="Word budget" type="number" min="0" max="10000000" step="1" value={words} disabled={disabled} onChange={event=>setWords(event.target.value)}/></label><label>Main-body page budget<input aria-label="Main-body page budget" type="number" min="0" max="10000000" step="1" value={pages} disabled={disabled} onChange={event=>setPages(event.target.value)}/></label></div>
    <label>Venue<input aria-label="Venue" maxLength={160} value={venue} disabled={disabled} onChange={event=>setVenue(event.target.value)}/></label>
    <label>Deadline stage<select aria-label="Deadline stage" value={kind} disabled={disabled} onChange={event=>setKind(event.target.value)}><option value="abstract">Abstract</option><option value="paper">Paper</option><option value="rebuttal">Rebuttal</option></select></label>
    <label>Deadline in Anywhere on Earth (UTC−12)<input aria-label="AoE deadline" type="datetime-local" min="2000-01-01T00:00" max="9999-12-31T23:59" step="60" value={due} disabled={disabled} onChange={event=>setDue(event.target.value)}/></label><p>Use the time stated in the call for papers. Clear the date to remove the deadline.</p><OLButton type="submit" variant="secondary" disabled={disabled}>Save budgets and deadline</OLButton>
  </form></details>
}
function Material({item,stat,documents,disabled,onChange,onOpen}){
  const [editing,setEditing]=useState(false),[title,setTitle]=useState(item.title),[owner,setOwner]=useState(item.owner||''),[file,setFile]=useState(item.requiredPath?'unresolved':item.file||''),[source,setSource]=useState(item.source||''),[sourceChecked,setSourceChecked]=useState(item.sourceChecked||''),[status,setStatus]=useState(item.status==='confirmed'?'review':item.status)
  const condition=conditionOf(item,stat),link=safeLink(item.source)
  return <li className="writer-checklist-material"><div className="writer-checklist-item-heading"><strong>{item.title}</strong><span data-condition={condition}>{labels[condition]}</span></div>
    {item.owner&&<p>Owner: {item.owner}</p>}{item.file&&<p>Source: {documents.find(doc=>doc.id===item.file)?.path||item.filePath||'Unavailable source'}</p>}{item.source&&<p>{link?<a href={link} target="_blank" rel="noopener noreferrer">Requirement source</a>:item.source}</p>}
    {item.requiredPath&&<p>Unresolved source: {item.requiredPath}. Choose a current source or explicitly select No linked source when editing.</p>}{item.sourceChecked&&<p>Requirement read: {item.sourceChecked} (recorded by a writer)</p>}
    {item.confirmedAt&&<p>Confirmed {new Date(item.confirmedAt).toLocaleString()}{condition!=='confirmed'?' · confirmation no longer settles this material':''}</p>}
    <div className="writer-checklist-actions">{item.file&&<OLButton variant="secondary" disabled={!stat?.exists||disabled==='busy'} onClick={()=>void onOpen(item.file)}>Open linked source</OLButton>}<OLButton variant="secondary" disabled={Boolean(disabled)} onClick={()=>setEditing(!editing)}>{editing?'Cancel edit':'Edit material'}</OLButton><OLButton variant="secondary" disabled={Boolean(disabled)||Boolean(item.requiredPath||item.file&&!stat?.exists)} onClick={()=>void onChange({type:'confirm',id:item.id})}>{condition==='confirmed'?'Confirm again':'Confirm material'}</OLButton></div>
    {editing&&<form onSubmit={event=>{event.preventDefault();void onChange({type:'update',id:item.id,title,owner,...(file==='unresolved'?{requiredPath:item.requiredPath}:{file}),source,sourceChecked,status})}}>
      <label>Material title<input aria-label="Material title" required maxLength={160} value={title} disabled={Boolean(disabled)} onChange={event=>setTitle(event.target.value)}/></label>
      <label>Material owner<input aria-label="Material owner" maxLength={80} value={owner} disabled={Boolean(disabled)} onChange={event=>setOwner(event.target.value)}/></label>
      <label>Linked source<select aria-label="Linked source" value={file} disabled={Boolean(disabled)} onChange={event=>setFile(event.target.value)}><option value="">No linked source</option>{item.requiredPath&&<option value="unresolved">Unresolved: {item.requiredPath}</option>}{file!=='unresolved'&&file&&!documents.some(doc=>doc.id===file)&&<option value={file}>Previously linked source (unavailable)</option>}{documents.map(doc=><option key={doc.id} value={doc.id}>{doc.path}</option>)}</select></label>
      <label>Requirement URL or note<textarea aria-label="Requirement URL or note" maxLength={2048} value={source} disabled={Boolean(disabled)} onChange={event=>{setSource(event.target.value);setSourceChecked('')}}/></label>
      <label>Requirement last read<input aria-label="Requirement last read" type="date" min="2000-01-01" max="9999-12-31" value={sourceChecked} disabled={Boolean(disabled)||!source.trim()} onChange={event=>setSourceChecked(event.target.value)}/></label><p>Record the day you read the requirement. Changing its URL or note clears this date.</p>
      <label>Material status<select aria-label="Material status" value={status} disabled={Boolean(disabled)} onChange={event=>setStatus(event.target.value)}><option value="todo">To do</option><option value="review">Awaiting review</option></select></label>
      <p>Saving edits clears this material’s confirmation. Confirm it again after reviewing the current source.</p><div className="writer-checklist-actions"><OLButton type="submit" variant="secondary" disabled={Boolean(disabled)}>Save material</OLButton><OLButton variant="secondary" disabled={Boolean(disabled)} onClick={()=>void onChange({type:'delete',id:item.id})}>Delete material</OLButton></div>
    </form>}
  </li>
}
export default function ChecklistDialog({createClient,createFigureClient,session,onClose}){
  const client=useRef(null),{write}=usePermissionsContext(),live=useRef(true),generation=useRef(0),[report,setReport]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(true),[adding,setAdding]=useState(''),[clock,setClock]=useState(Date.now()),[page,setPage]=useState(0),[measurement,setMeasurement]=useState(null),[checkingWords,setCheckingWords]=useState(false)
  const current=version=>live.current&&version===generation.current
  async function run(action){setMeasurement(null);const version=++generation.current;setBusy(true);setError('');try{const next=await(action?client.current.change(action):client.current.read());if(current(version)){setReport(next);setAdding('');return true}}catch(failure){if(current(version))setError(failure.message)}finally{if(current(version))setBusy(false)}return false}
  useEffect(()=>{const api=createClient();client.current=api;live.current=true;void run();const timer=setInterval(()=>setClock(Date.now()),60000);return()=>{live.current=false;generation.current++;clearInterval(timer);api.dispose();session.invalidate()}},[createClient,session])
  const close=()=>{live.current=false;generation.current++;client.current?.dispose();session.invalidate();onClose()}
  async function open(id){const version=generation.current;setBusy(true);setError('');try{await session.navigateChecklist(id,report.sourceRevision,()=>current(version));if(current(version))close()}catch(failure){if(current(version))setError(failure.message)}finally{if(current(version))setBusy(false)}}
  async function checkWords(){setCheckingWords(true);const version=++generation.current;setBusy(true);setError('');setMeasurement(null);try{const result=await client.current.measure();if(current(version))setMeasurement(result)}catch(failure){if(current(version))setError(failure.message)}finally{if(current(version)){setBusy(false);setCheckingWords(false)}}}
  const disabled=busy?'busy':!write||!client.current?.writable()?'readonly':'',confirmed=report?.items.filter(item=>itemPasses(conditionOf(item,report.fileStats[item.file]))===true).length||0,deadline=report?.settings.deadline,remaining=deadline?deadlineInstant(deadline.due)-clock:null,parts=remaining===null?null:durationParts(remaining),pages=Math.ceil((report?.items.length||0)/20),at=Math.min(page,Math.max(0,pages-1))
  // Review (the left column's place) shows this for the rest of the session.
  useEffect(()=>{if(report)reviewResults(getMeta('ol-project_id')).set('checklist',`${confirmed} of ${report.items.length} materials confirmed`)},[report,confirmed])
  return <OLModal show onHide={close} size="lg" className="writer-checklist" aria-labelledby="writer-checklist-title"><OLModalHeader><OLModalTitle id="writer-checklist-title">Submission checklist</OLModalTitle></OLModalHeader><OLModalBody>
    <p>Track shared requirements, source sign-offs, budgets and your deadline.</p>{!write&&<p>Read-only access: inspect the checklist and open linked sources.</p>}{busy&&<p role="status">{checkingWords?'Counting current project words…':'Reading or saving checklist…'}</p>}{error&&<p role="alert">{error}</p>}
    {report&&<>
      {deadline?<p className="writer-checklist-deadline" data-urgency={deadlineUrgency(remaining)}><strong>{deadline.venue||'Submission'} · {deadline.kind}</strong><br/>{deadline.due.replace('T',' ')} AoE (UTC−12)<br/>{remaining<0?'Passed by':'Remaining'} {parts.days?`${parts.days}d `:''}{parts.hours?`${parts.hours}h `:''}{!parts.days?`${parts.minutes}m`:''}</p>:<p>No deadline set.</p>}
      <Settings key={report.revision} value={report.settings} disabled={Boolean(disabled)} onSave={run}/>
      <section className="writer-checklist-word-budget" aria-label="Word budget measurement">
        <h3>Word budget</h3>
        {measurement?<><p><strong>Body words: {measurement.words.total.toLocaleString()}</strong>{measurement.wordBudget!==null?` · target ${measurement.wordBudget.toLocaleString()}`:''}</p>
          <p role="status">{measurement.wordBudget===null?'Set a word budget to compare.':measurement.words.total<=measurement.wordBudget?'Within target at last check.':`${(measurement.words.total-measurement.wordBudget).toLocaleString()} ${measurement.words.total-measurement.wordBudget===1?'word':'words'} over target at last check.`}</p>
          <p>TeXcount · {measurement.root}<br/>Text {measurement.words.text} · headings {measurement.words.headers} · captions {measurement.words.captions}<br/>Checked {new Date(measurement.measuredAt).toLocaleString()}</p></>:<p>Word budget has not been checked in this view.</p>}
        <OLButton variant="secondary" disabled={busy} onClick={()=>void checkWords()}>Check word budget</OLButton><p>Counts include the main document’s linked files. Check again after editing sources or changing the main file.</p>
      </section>
      <ChecklistSourceChecks session={session} onNavigate={close}/>
      <ChecklistFigures session={session} createClient={createFigureClient} onNavigate={close}/>
      <ChecklistTemplates report={report} disabled={Boolean(disabled)} busy={busy} onApply={run}/>
      <p role="status">{confirmed} of {report.items.length} materials confirmed</p>
      <details><summary>Checklist coverage</summary><p>Indexed native TeX, Bib and Markdown sources can be linked here. A source edit requires a fresh confirmation. Requirement-read dates are manual records. Templates are personal to this Writer account in this browser. Binary files and compiled PDFs cannot be linked yet.</p><p>Word counts run when you choose Check word budget; a failed or incomplete count cannot settle the target. Source-check candidates run when you choose Scan source checks. Main-body page counts, build status and anonymity/font review are not measured here yet. Figure paths/captions/references and raster DPI estimates are available through Scan figures. Saved budgets are targets. Materials confirmed here do not establish submission readiness.</p>{report.limited.length>0&&<><p>Linked-source coverage is incomplete:</p><ul>{report.limited.map((message,index)=><li key={index}>{message}</li>)}</ul></>}</details>
      <ol className="writer-checklist-materials" start={at*20+1}>{report.items.slice(at*20,at*20+20).map(item=><Material key={report.revision+':'+item.id} item={item} stat={report.fileStats[item.file]} documents={report.documents} disabled={disabled} onChange={run} onOpen={open}/>)}</ol>
      {!report.items.length&&<p>Add a requirement such as coauthor approval or a source check.</p>}
      {pages>1&&<div className="writer-checklist-actions"><OLButton variant="secondary" disabled={busy||at===0} onClick={()=>setPage(at-1)}>Previous materials</OLButton><span>Page {at+1} of {pages}</span><OLButton variant="secondary" disabled={busy||at+1>=pages} onClick={()=>setPage(at+1)}>Next materials</OLButton></div>}
      <form onSubmit={event=>{event.preventDefault();void run({type:'add',title:adding})}}><label>New material<input aria-label="New material" required maxLength={160} value={adding} disabled={Boolean(disabled)} onChange={event=>setAdding(event.target.value)}/></label><OLButton type="submit" variant="secondary" disabled={Boolean(disabled)||!adding.trim()||report.items.length>=100}>Add material</OLButton></form>
    </>}
  </OLModalBody><OLModalFooter><OLButton variant="secondary" disabled={busy} onClick={()=>void run()}>Refresh checklist</OLButton><OLButton variant="secondary" onClick={close}>Close checklist</OLButton></OLModalFooter></OLModal>
}

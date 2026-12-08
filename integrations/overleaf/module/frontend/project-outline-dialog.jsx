// SPDX-License-Identifier: AGPL-3.0-only
import {useEffect,useRef,useState} from 'react'
import {OLModal,OLModalHeader,OLModalTitle,OLModalBody,OLModalFooter} from '@/shared/components/ol/ol-modal'
import OLButton from '@/shared/components/ol/ol-button'
import './project-outline.scss'
const PAGE_SIZE=50
export default function ProjectOutlineDialog({session,onClose}){
  const live=useRef(true),generation=useRef(0),buttons=useRef(new Map())
  const [report,setReport]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[opening,setOpening]=useState('')
  const [chosenRoot,setChosenRoot]=useState(''),[query,setQuery]=useState(''),[page,setPage]=useState(0),[focusId,setFocusId]=useState('')
  const current=version=>live.current&&version===generation.current
  async function refresh(root=chosenRoot){
    const version=++generation.current
    setLoading(true);setReport(null);setError('');setOpening('');setFocusId('')
    try{const result=await session.outline(root||undefined);if(current(version)){setReport(result);setPage(0)}}
    catch(failure){if(current(version))setError(failure.message||'The whole-paper outline is unavailable. Refresh and retry.')}
    finally{if(current(version))setLoading(false)}
  }
  useEffect(()=>{live.current=true;void refresh('');return()=>{live.current=false;generation.current++;session.invalidate()}},[session])
  useEffect(()=>{if(focusId)buttons.current.get(focusId)?.focus()},[focusId,page,report])
  const close=()=>{live.current=false;generation.current++;session.invalidate();onClose()}
  async function open(entry){
    const version=generation.current
    setError('');setOpening(entry.id)
    try{await session.navigateOutline(report,entry,()=>current(version));if(current(version))close()}
    catch(failure){if(current(version))setError(failure.message||'The section could not be opened. Refresh before trying again.')}
    finally{if(current(version))setOpening('')}
  }
  const filter=query.trim().toLowerCase(),entries=(report?.entries||[]).filter(entry=>!filter||[entry.title,entry.number,entry.definition.path].some(value=>value.toLowerCase().includes(filter)))
  const currentPage=Math.min(page,Math.max(0,Math.ceil(entries.length/PAGE_SIZE)-1)),visible=entries.slice(currentPage*PAGE_SIZE,(currentPage+1)*PAGE_SIZE),busy=loading||Boolean(opening)
  function move(event,entry){
    if(!['ArrowUp','ArrowDown','Home','End'].includes(event.key)||event.altKey||event.ctrlKey||event.metaKey)return
    event.preventDefault()
    const at=entries.indexOf(entry),next=event.key==='Home'?0:event.key==='End'?entries.length-1:at+(event.key==='ArrowDown'?1:-1),target=entries[next]
    if(target){setPage(Math.floor(next/PAGE_SIZE));setFocusId(target.id)}
  }
  return <OLModal show onHide={close} size="lg" className="writer-project-outline" aria-labelledby="writer-project-outline-title">
    <OLModalHeader><OLModalTitle id="writer-project-outline-title">Whole-paper outline</OLModalTitle></OLModalHeader>
    <OLModalBody>
      <p>Sections across the main document and its linked TeX files. Choose a section to open its source.</p>
      {loading&&<p role="status">Reading the paper’s sections…</p>}
      {error&&<p role="alert">{error}</p>}
      {report&&<>
        <label htmlFor="writer-outline-root">Outline starting file</label>
        <select id="writer-outline-root" value={chosenRoot} disabled={busy} onChange={event=>{const value=event.target.value;setChosenRoot(value);void refresh(value)}}>
          <option value="">Main document</option>{chosenRoot&&!report.documents.some(document=>document.id===chosenRoot)&&<option value={chosenRoot} disabled>Selected starting file is unavailable</option>}{report.documents.map(document=><option key={document.id} value={document.id}>{document.path}</option>)}
        </select>
        <p className="writer-outline-context">{report.root?`Reading from ${report.root.path}. `:'Choose a starting file. '}This choice affects the outline; the paper’s compile setting stays as configured.</p>
        <details className="writer-outline-coverage"><summary>How this outline is read{report.limited.length?' · incomplete coverage':''}</summary>
          <p>Literal headings and braced input/include links are read from project sources. Macros, conditionals and package behavior are not executed. Section numbers follow standard classes; PDF numbering may differ. Unlinked files appear when chosen as the starting file.</p>
          {report.limited.length>0&&<ul>{report.limited.map((message,index)=><li key={index}>{message}</li>)}</ul>}
        </details>
        {report.limited.length>0&&<p className="writer-outline-limit">Outline coverage is incomplete. Review the coverage details.</p>}
        <label htmlFor="writer-outline-filter">Filter sections or files</label>
        <input id="writer-outline-filter" type="search" maxLength={256} value={query} disabled={busy} onChange={event=>{setQuery(event.target.value);setPage(0);setFocusId('')}} placeholder="Section title or file"/>
        <p role="status">{report.entries.length} sections{filter?` · ${entries.length} matching this filter`:""}</p>
        {!entries.length&&<p>{report.entries.length?'No sections match this filter.':'No sections were found in the selected source links.'}</p>}
        <ol className="writer-outline-entries" aria-label="Sections of the paper" start={currentPage*PAGE_SIZE+1}>
          {visible.map(entry=><li key={entry.id} style={{paddingInlineStart:Math.min(entry.depth,6)*12}}>
            <button type="button" className="writer-outline-section" ref={node=>{if(node)buttons.current.set(entry.id,node);else buttons.current.delete(entry.id)}} disabled={busy} onClick={()=>void open(entry)} onKeyDown={event=>move(event,entry)} aria-label={`Open ${entry.title} in ${entry.definition.path}, line ${entry.definition.line}`}>
              <span className="writer-outline-heading">{entry.number&&<span className="writer-outline-number">{entry.number} </span>}{entry.title}</span>
              <span className="writer-outline-file">{entry.definition.path}, line {entry.definition.line}{entry.starred?' · unnumbered':''}{entry.appendix?' · appendix':''}</span>
            </button>
          </li>)}
        </ol>
        <nav className="writer-outline-pages" aria-label="Outline pages">
          <OLButton variant="secondary" disabled={busy||currentPage===0} onClick={()=>{setPage(currentPage-1);setFocusId('')}}>Previous sections</OLButton>
          <span>{entries.length?`${currentPage*PAGE_SIZE+1}–${Math.min((currentPage+1)*PAGE_SIZE,entries.length)} of ${entries.length}`:'0 sections'}</span>
          <OLButton variant="secondary" disabled={busy||(currentPage+1)*PAGE_SIZE>=entries.length} onClick={()=>{setPage(currentPage+1);setFocusId('')}}>Next sections</OLButton>
        </nav>
        <p className="writer-outline-context">Arrow keys move between sections. Enter opens the selected source.</p>
      </>}
    </OLModalBody>
    <OLModalFooter><OLButton variant="secondary" disabled={busy} onClick={()=>void refresh()}>Refresh outline</OLButton><OLButton variant="secondary" onClick={close}>Close outline</OLButton></OLModalFooter>
  </OLModal>
}

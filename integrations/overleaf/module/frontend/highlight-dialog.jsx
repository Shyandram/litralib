// SPDX-License-Identifier: AGPL-3.0-only
import {useEffect,useState,useRef,useMemo} from 'react'
import {OLModal,OLModalHeader,OLModalTitle,OLModalBody,OLModalFooter} from '@/shared/components/ol/ol-modal'
import OLButton from '@/shared/components/ol/ol-button'
import {HIGHLIGHTERS,highlighterOf,useHighlightPrefs,rememberHighlight,saveHighlightMeanings,readsDarkOn} from './lattice/highlights/highlighters'
import {currentHighlight} from './highlight-core'
import {highlightPreamble} from './highlight-package-context'
import {captureHighlight,highlightWritable,assertHighlightCurrent,assertHighlightScope,applyCapturedHighlight,selectCapturedHighlight} from './highlight-edit'
import {highlightPreferencesPersisted} from './highlight-preference-native'
import './highlights.scss'
export default function HighlightDialog({initial,session,onClose}){
  const [capture,setCapture]=useState(initial),[context,setContext]=useState(null),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[status,setStatus]=useState('')
  const [addPackage,setAddPackage]=useState(false),[acknowledged,setAcknowledged]=useState(false),[custom,setCustom]=useState('#FFF1A6'),[offset,setOffset]=useState(0)
  const prefs=useHighlightPrefs(),[meanings,setMeanings]=useState(()=>Object.fromEntries(HIGHLIGHTERS.map(item=>[item.hex,prefs.meaningOf(item)]))),live=useRef(true),generation=useRef(0)
  const range=capture.selection.main,around=useMemo(()=>currentHighlight(capture.frame.text,range.from,range.to,capture.frame.scan.visible),[capture]),writable=highlightWritable(capture),single=capture.selection.ranges.length===1,local=useMemo(()=>highlightPreamble(capture.frame.text),[capture])
  const declared=Boolean(context?.declared||local.declared),canAdd=context?.root?.id===capture.identity.docId&&context.root.text===capture.frame.text&&local.insertion!==null
  const ready=Boolean(context)&&(declared||acknowledged||canAdd&&addPackage),canApply=writable&&single&&!loading&&!busy&&ready&&Boolean(!range.empty||around),marks=capture.frame.scan.marks
  const meaning=color=>{const item=highlighterOf(color);return item?prefs.meaningOf(item):color===null?'Unspecified highlight':String(color).slice(0,80)}
  useEffect(()=>{
    const version=++generation.current;live.current=true;setLoading(true);setError('');setContext(null);setAddPackage(false);setAcknowledged(false);setOffset(0)
    session.highlightContext().then(value=>{if(live.current&&generation.current===version)setContext(value)}).catch(failure=>{if(live.current&&generation.current===version)setError(failure.message)}).finally(()=>{if(live.current&&generation.current===version)setLoading(false)})
    return()=>{live.current=false;generation.current++;session.invalidate()}
  },[capture,session])
  const close=()=>{live.current=false;generation.current++;session.invalidate();onClose()}
  async function apply(action,color){
    setBusy(true);setError('');const version=generation.current
    try{
      assertHighlightCurrent(capture,true)
      const fresh=await session.highlightContext()
      if(!live.current||version!==generation.current)return
      assertHighlightCurrent(capture,true)
      if(!context||fresh.signature!==context.signature)throw Error('The main preamble changed. Refresh the selection before highlighting.')
      if(action==='apply'&&!ready)throw Error('Declare xcolor or confirm that your document already loads it.')
      applyCapturedHighlight(capture,{action,color,addPackage:action==='apply'&&!declared&&addPackage&&canAdd})
      if(action==='apply')rememberHighlight(color)
      close()
    }catch(failure){if(live.current)setError(failure.message||'The highlight could not be changed. Refresh the selection.')}
    finally{if(live.current)setBusy(false)}
  }
  function refresh(){try{assertHighlightScope(capture);setCapture(captureHighlight(capture.view));setStatus('');setError('')}catch(failure){setError(failure.message)}}
  function select(mark){try{assertHighlightCurrent(capture);selectCapturedHighlight(capture,mark.contentFrom,mark.contentTo);close()}catch(failure){setError(failure.message)}}
  function saveNames(event){event.preventDefault();try{assertHighlightScope(capture);saveHighlightMeanings(meanings);setStatus(highlightPreferencesPersisted()?'Your highlight meanings are saved.':'Meanings changed for this session; browser storage is unavailable.')}catch(failure){setError(failure.message)}}
  return <OLModal show onHide={close} className="writer-highlights" aria-labelledby="writer-highlights-title"><OLModalHeader><OLModalTitle id="writer-highlights-title">Highlights</OLModalTitle></OLModalHeader>
    <OLModalBody onKeyDown={event=>{if(!event.ctrlKey&&!event.metaKey&&!event.altKey&&!['INPUT','TEXTAREA','SELECT'].includes(event.target.tagName)){const item=HIGHLIGHTERS.find(item=>item.key===event.key);if(item&&canApply){event.preventDefault();void apply('apply',item.hex)}}}}>
      <p>Mark short inline passages in shared TeX source. Meanings and recent colors are personal to this Writer account in this browser.</p>
      {!writable&&<p>Read-only source: you can inspect highlights and jump to them.</p>}{writable&&!single&&<p>Use one source selection to change highlights.</p>}
      {loading&&<p role="status">Checking the main preamble…</p>}{error&&<p role="alert">{error}</p>}{status&&<p role="status">{status}</p>}
      <p className="writer-highlight-selection">{around?`Current highlight: ${meaning(around.color)}`:range.empty?'Select text in the editor to add a highlight.':`Selected: ${capture.frame.text.slice(range.from,Math.min(range.to,range.from+160))}${range.to-range.from>160?'…':''}`}</p>
      {writable&&context&&!declared&&<div className="writer-highlight-package">
        <p>Printed color highlights need <code>xcolor</code> in the main preamble: <code>{'\\usepackage{xcolor}'}</code>.</p>
        {canAdd&&<label><input type="checkbox" checked={addPackage} disabled={busy} onChange={event=>{setAddPackage(event.target.checked);setAcknowledged(false)}}/> Add this package line to the main document with the highlight, in one undo step.</label>}
        <label><input type="checkbox" checked={acknowledged} disabled={busy} onChange={event=>{setAcknowledged(event.target.checked);setAddPackage(false)}}/> My main preamble or document class already loads xcolor.</label>
      </div>}
      <div className="writer-highlight-colors" role="group" aria-label="Highlight meanings">
        {HIGHLIGHTERS.map(item=><button key={item.hex} type="button" disabled={!canApply} aria-label={`Highlight: ${prefs.meaningOf(item)}, ${item.name}`} aria-pressed={prefs.last===item.hex} onClick={()=>void apply('apply',item.hex)} style={{background:item.hex,color:'#242426'}}><span>{prefs.meaningOf(item)}</span><small>{item.name} · {item.key}</small></button>)}
      </div>
      <label className="writer-highlight-custom">Custom highlight color<input type="text" value={custom} maxLength={7} onChange={event=>setCustom(event.target.value.toUpperCase())} placeholder="#RRGGBB" aria-label="Custom highlight color"/></label>
      <div className="writer-highlight-actions"><OLButton variant="secondary" disabled={!canApply||!/^#[0-9A-F]{6}$/.test(custom)||!readsDarkOn(custom)} onClick={()=>void apply('apply',custom)}>Use custom color</OLButton><OLButton variant="secondary" disabled={!writable||!single||loading||busy||!around||!context} onClick={()=>void apply('remove')}>Remove current highlight</OLButton></div>
      {/^#[0-9A-F]{6}$/.test(custom)&&!readsDarkOn(custom)&&<p>Choose a lighter color so printed dark text stays readable.</p>}
      {prefs.custom.length>0&&<div className="writer-highlight-actions" aria-label="Your recent colors">{prefs.custom.map(color=><button type="button" key={color} disabled={!canApply||!readsDarkOn(color)} onClick={()=>void apply('apply',color)}>{color}</button>)}</div>}
      <details><summary>Customize your meanings</summary><form onSubmit={saveNames}>{HIGHLIGHTERS.map(item=><label key={item.hex}>{item.name}<input aria-label={`Meaning of ${item.name}`} maxLength={40} value={meanings[item.hex]||''} onChange={event=>setMeanings(value=>({...value,[item.hex]:event.target.value}))}/></label>)}<OLButton type="submit" variant="secondary" disabled={busy}>Save meanings</OLButton></form></details>
      <details><summary>Highlights in this document · {marks.length}</summary>{capture.frame.scan.limited.map((message,index)=><p key={index}>{message}</p>)}{!marks.length&&<p>No recognized source highlights were found.</p>}<ol className="writer-highlight-list">{marks.slice(offset,offset+20).map(mark=><li key={mark.from}><button type="button" disabled={busy} onClick={()=>select(mark)}>{meaning(mark.color)} · {capture.frame.text.slice(mark.contentFrom,Math.min(mark.contentTo,mark.contentFrom+80)).replace(/\s+/g,' ')}</button></li>)}</ol><div className="writer-highlight-actions"><OLButton variant="secondary" disabled={busy||offset===0} onClick={()=>setOffset(Math.max(0,offset-20))}>Previous highlights</OLButton><OLButton variant="secondary" disabled={busy||offset+20>=marks.length} onClick={()=>setOffset(offset+20)}>Next highlights</OLButton></div></details>
      <p className="writer-highlight-note">These are inline color boxes; long passages may not wrap in the PDF. TeX Undo restores both the wrapper and any package line added with it.</p>
    </OLModalBody><OLModalFooter><OLButton variant="secondary" disabled={busy} onClick={refresh}>Refresh selection</OLButton><OLButton variant="secondary" onClick={close}>Close highlights</OLButton></OLModalFooter>
  </OLModal>
}

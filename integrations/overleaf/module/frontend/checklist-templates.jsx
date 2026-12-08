// SPDX-License-Identifier: AGPL-3.0-only
import {useEffect,useState} from 'react'
import OLButton from '@/shared/components/ol/ol-button'
import {checklistTemplatePreferences} from './checklist-template-native'
export default function ChecklistTemplates({report,disabled,busy,onApply,preferences=checklistTemplatePreferences}){
  const[account]=useState(()=>preferences.scope()),[templates,setTemplates]=useState([]),[name,setName]=useState(''),[selected,setSelected]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState('')
  useEffect(()=>{try{setTemplates(preferences.read(account))}catch(failure){setError(failure.message)}},[preferences,account])
  function act(change){setError('');setNotice('');try{const next=change();setTemplates(next);return true}catch(failure){setError(failure.message);return false}}
  function save(event){event.preventDefault();if(act(()=>preferences.save(account,name,report.items,report.documents))){setSelected(name.trim());setNotice('Template saved in this browser.')}}
  function remove(){if(act(()=>preferences.remove(account,selected))){setSelected('');setNotice('Personal template removed.')}}
  async function apply(){setError('');setNotice('');try{const latest=preferences.read(account),template=latest.find(item=>item.name===selected);setTemplates(latest);if(!template)throw Error('Choose a current personal template.');if(await onApply({type:'template',items:template.items}))setNotice('Requirements added. Existing titles and confirmations were kept.')}catch(failure){setError(failure.message)}}
  return <details className="writer-checklist-templates"><summary>Personal checklist templates</summary>
    <p>Saved for this Writer account in this browser. Templates contain material titles, source paths and requirement notes. They do not include owners, review dates or confirmations. Applying adds new titles as To do; existing titles stay unchanged.</p>
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
    <form onSubmit={save}><label>Template name<input aria-label="Template name" required maxLength={80} value={name} disabled={busy} onChange={event=>setName(event.target.value)}/></label><OLButton type="submit" variant="secondary" disabled={busy||!name.trim()||!report.items.length}>Save current materials as template</OLButton><p>Using an existing name replaces that personal template.</p></form>
    {templates.length>0?<><label>Saved template<select aria-label="Saved template" value={selected} disabled={busy} onChange={event=>setSelected(event.target.value)}><option value="">Choose a template</option>{templates.map(item=><option key={item.name} value={item.name}>{item.name} · {item.items.length} materials</option>)}</select></label>
      <div className="writer-checklist-actions"><OLButton variant="secondary" disabled={disabled||!selected} onClick={()=>void apply()}>Add template requirements</OLButton><OLButton variant="secondary" disabled={busy||!selected} onClick={remove}>Delete personal template</OLButton></div><p>Source paths are matched in this paper. Resolve any unavailable link before confirming its material.</p></>:<p>No personal templates saved.</p>}
  </details>
}

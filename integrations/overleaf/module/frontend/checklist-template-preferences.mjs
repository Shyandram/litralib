// SPDX-License-Identifier: AGPL-3.0-only
import {loadSubmissionTemplates} from './lattice/checklist/submission-templates.mjs'
import {only,templateText,templateItems} from '../checklist/template-fields.mjs'
const MAX=512*1024
export function createTemplatePreferences({owner,storage}){
  const scope=()=>{const id=owner();return typeof id==='string'&&/^[a-f0-9]{24}$/i.test(id)?id.toLowerCase():null}
  function key(account){if(!account||scope()!==account)throw Error('Your Writer account changed. Reopen the checklist.');return'litralib.writer.submission-templates:'+account+':v1'}
  function read(account){const target=key(account);try{const raw=storage()?.getItem(target);if(raw==null)return[];if(typeof raw!=='string'||raw.length>MAX)throw Error();const list=JSON.parse(raw);if(!Array.isArray(list)||list.length>20)throw Error();const names=new Set();for(const template of list){if(!only(template,['name','items']))throw Error();const name=templateText(template.name,80,true);if(names.has(name))throw Error();names.add(name);templateItems(template.items)}return loadSubmissionTemplates(()=>raw)}catch{throw Error('Personal templates cannot be read. Use a browser with available, valid Writer storage.')}}
  function persist(account,list){const target=key(account),raw=JSON.stringify(list);if(raw.length>MAX)throw Error('Personal templates exceed the storage limit. Remove an unused template.');try{const destination=storage();if(!destination)throw Error();destination.setItem(target,raw)}catch{throw Error('Personal templates could not be saved in this browser.')}return list}
  return{scope,read,
    save(account,name,items,documents){name=templateText(name,80,true);const latest=read(account);const paths=new Map(documents.map(doc=>[doc.id,doc.path]));const mapped=items.map(item=>{const file=item.requiredPath||paths.get(item.file)||item.filePath||(item.file?null:undefined);if(file===null)throw Error('A linked source path is unavailable. Refresh or explicitly remove its link before saving a template.');return{...item,file}})
      // Same reusable projection as pinned Lattice SubmissionItems: no owners, dates, IDs or approvals.
      const lines = mapped.map(({ title, file, source }) => ({ title, file, source }));
      const next=[...latest.filter(template=>template.name!==name),{name,items:templateItems(lines)}];if(next.length>20)throw Error('Up to20 personal templates can be saved. Remove an unused template.');return persist(account,next)},
    remove(account,name){return persist(account,read(account).filter(template=>template.name!==name))},
  }
}

// SPDX-License-Identifier: AGPL-3.0-only
// Personal browser settings only; no project text, tokens or document identifiers.
const keys=new Set(['lattice.highlight-meanings.v1','lattice.highlight-last.v1','lattice.highlight-custom.v1'])
export function createHighlightPreferenceStorage({owner,storage}){
  let persisted=true
  const scope=()=>{const id=owner();return typeof id==='string'&&/^[a-f0-9]{24}$/i.test(id)?id.toLowerCase():null}
  const key=name=>{const id=scope();return id&&keys.has(name)?'litralib.writer.highlights:'+id+':'+name:null}
  return{scope,persisted:()=>persisted,
    read(name){const target=key(name);if(!target)return null;try{const value=storage()?.getItem(target);return typeof value==='string'&&value.length<=4096?value:null}catch{return null}},
    write(name,value){const target=key(name);if(!target||typeof value!=='string'||value.length>4096){persisted=false;return false}try{const targetStorage=storage();if(!targetStorage)throw Error();targetStorage.setItem(target,value);persisted=true;return true}catch{persisted=false;return false}},
  }
}

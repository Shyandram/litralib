import test from 'node:test'
import assert from 'node:assert/strict'
import {createManifestHandler} from '../module/audit/manifest-handler.mjs'
import {selectFigureManifest} from '../module/project-sources.mjs'
const id=n=>n.toString(16).padStart(24,'0'),projectId=id(1),userId=id(9),project={_id:projectId,rootFolder:[{_id:id(2),docs:[{_id:id(3),name:'main.tex'},{_id:id(4),name:'editable.svg'},{_id:id(5),name:'refs.bib'}],fileRefs:[{_id:id(6),name:'plot.png',hash:'a'.repeat(40),rev:1,linkedFileData:{secret:'NEVER_RETURN'}}]}]}
const response=()=>({code:200,set(key,value){this[key]=value},status(code){this.code=code;return this},json(body){this.body=body}})
test('private figure manifest exposes native metadata only, with TeX and editable graphics in the vector',async()=>{
  let checks=0
  const handler=createManifestHandler({selectManifest:selectFigureManifest,label:'figure',readRequest:()=>({params:{project_id:projectId},query:{user_id:userId}}),getProject:async()=>project,canWrite:async()=>{checks++;return true}})
  const res=response();await handler({},res);assert.equal(res.code,200);assert.equal(checks,2);assert.equal(res['Cache-Control'],'private, no-store');assert.deepEqual(res.body.documents.map(doc=>doc.path),['editable.svg','main.tex']);assert.equal(res.body.assets.length,2);assert.doesNotMatch(JSON.stringify(res.body),/linkedFileData|NEVER_RETURN|text|lines/)
})
test('private figure metadata refuses a reader, revoked writer, invalid scope and internal failures',async()=>{
  for(const mode of['reader','revoked','invalid','failed']){
    let checks=0
    const handler=createManifestHandler({selectManifest:selectFigureManifest,label:'figure',readRequest:()=>({params:{project_id:mode==='invalid'?'bad':projectId},query:{user_id:userId}}),getProject:async()=>{if(mode==='failed')throw Error('PRIVATE DATABASE');return project},canWrite:async()=>mode==='reader'?false:mode==='revoked'?++checks===1:true})
    const res=response();await handler({},res);assert.equal(res.code,mode==='invalid'?400:mode==='failed'?502:403);assert.match(res.body.error,/figure|Figure|access/);assert.doesNotMatch(JSON.stringify(res.body),/PRIVATE DATABASE/)
  }
})

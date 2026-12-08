// Real native CodeMirror state/history; fixture metadata and view transport only.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import {createRequire,stripTypeScriptTypes} from 'node:module'
import {fileURLToPath} from 'node:url'
const upstream=new URL('../../../../overleaf-writing-upstream/',import.meta.url),here=createRequire(import.meta.url);here(new URL('.pnp.cjs',upstream).pathname).setup()
const native=createRequire(new URL('services/web/package.json',upstream)),{EditorState}=native('@codemirror/state'),{history,undo}=native('@codemirror/commands'),babel=native('@babel/core'),preset=createRequire(native.resolve('@babel/preset-env'))
const frontend=fileURLToPath(new URL('../module/frontend/',import.meta.url)),pid='a'.repeat(24),did='b'.repeat(24)
function fixture(source='Hello phrase.',readonly=false){
  const user={id:'c'.repeat(24)},cache=new Map();let rootId=did
  function load(filename){
    if(cache.has(filename))return cache.get(filename)
    const exported={};cache.set(filename,exported)
    const source=stripTypeScriptTypes(fs.readFileSync(filename,'utf8')),code=babel.transformSync(source,{configFile:false,babelrc:false,plugins:[preset.resolve('@babel/plugin-transform-modules-commonjs')]}).code
    vm.runInNewContext(code,{exports:exported,performance,require:name=>name==='@/utils/meta'?{__esModule:true,default:()=>user}:name.startsWith('.')?load(path.resolve(path.dirname(filename),name.replace(/\.ts$/,'')+'.ts')):native(name)})
    return exported
  }
  const controller=load(path.join(frontend,'highlight-edit.ts')),registry=load(path.join(frontend,'source-registry.ts'))
  const view={state:EditorState.create({doc:source,selection:{anchor:source.indexOf('phrase'),head:source.indexOf('phrase')+6},extensions:[history(),EditorState.readOnly.of(readonly)]}),composing:false,dom:{isConnected:true},dispatch(spec){this.state=this.state.update(spec).state}}
  view.dispatch=spec=>{view.state=spec.startState?spec.state:view.state.update(spec).state}
  registry.registerSourceView(view,pid,did,true);registry.registerSourceBridge(pid,{session:{dispose(){}},rootDocumentId:()=>rootId})
  return{...controller,view,user,root:value=>rootId=value,capture:()=>controller.captureHighlight(view)}
}
test('native highlight and package edits undo in one real CodeMirror history step',()=>{
  const source='\\documentclass{article}\n\\begin{document}\nphrase\n\\end{document}',f=fixture(source),captured=f.capture()
  f.applyCapturedHighlight(captured,{action:'apply',color:'#FFF1A6',addPackage:true})
  assert.match(f.view.state.doc.toString(),/\\usepackage\{xcolor\}/);assert.match(f.view.state.doc.toString(),/\\colorbox\[HTML\]\{FFF1A6\}\{phrase\}/)
  assert.equal(undo(f.view),true);assert.equal(f.view.state.doc.toString(),source)
})
test('read-only, stale selection/source, changed roots and detached views cannot dispatch an edit',()=>{
  const reader=fixture('Hello phrase.',true),before=reader.view.state.doc.toString();assert.throws(()=>reader.applyCapturedHighlight(reader.capture(),{action:'apply',color:'#FFF1A6'}));assert.equal(reader.view.state.doc.toString(),before)
  for(const change of [f=>f.view.state=f.view.state.update({changes:{from:0,insert:'Changed '}}).state,f=>f.view.state=f.view.state.update({selection:{anchor:0}}).state,f=>f.root('e'.repeat(24)),f=>f.view.dom.isConnected=false]){
    const f=fixture(),captured=f.capture();change(f);const current=f.view.state.doc.toString();assert.throws(()=>f.applyCapturedHighlight(captured,{action:'apply',color:'#FFF1A6'}));assert.equal(f.view.state.doc.toString(),current)
  }
})
test('personal preference actions retain their writer scope even when source changes or the account changes',()=>{
  const f=fixture(),captured=f.capture();f.view.state=f.view.state.update({changes:{from:0,insert:'An edit '}}).state
  assert.doesNotThrow(()=>f.assertHighlightScope(captured));f.user.id='d'.repeat(24);assert.throws(()=>f.assertHighlightScope(captured),/account|project/i)
})

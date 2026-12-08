// Actual native React/Babel/JSDOM render: metadata sharing disclosure and parsed identifier.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import {createRequire} from 'node:module'
const here=createRequire(import.meta.url),upstream=new URL('../../../../overleaf-writing-upstream/',import.meta.url)
here(new URL('.pnp.cjs',upstream).pathname).setup()
const native=createRequire(new URL('services/web/package.json',upstream)),React=native('react'),{createRoot}=native('react-dom/client'),{JSDOM}=native('jsdom'),babel=native('@babel/core'),preset=createRequire(native.resolve('@babel/preset-env'))
test('arXiv identity is visible before explicit consent enables the selected check, with accurate saved provider coverage',async()=>{
  const dom=new JSDOM('<!doctype html><div id="root"></div>',{url:'http://127.0.0.1:18320/writer/project/example'}),previous=new Map()
  for(const [name,value] of Object.entries({window:dom.window,document:dom.window.document,navigator:dom.window.navigator,IS_REACT_ACT_ENVIRONMENT:true})){previous.set(name,Object.getOwnPropertyDescriptor(globalThis,name));Object.defineProperty(globalThis,name,{value,configurable:true,writable:true})}
  const entry={key:'arxivExample',definition:{id:'doc',offset:0,line:1,path:'main.tex',title:'A Study'},findings:[],inline:{arxiv:'2401.12345v2',doi:'10.1234/published',title:'A Study',authors:['A. Smith'],truncated:true,text:'Original inline prose'}}
  const row={id:'saved',revision:1,kind:'inline',decision:'review',result:{readOnly:true,message:'Review metadata',sources:[{source:'arxiv',outcome:'matched'},{source:'crossref',outcome:'selected'}],coverage:{providers:['arxiv','crossref'],limitations:['publisher-proceedings-refinement']},reference:'@article{metadata,title={A Study}}',changes:[]}}
  let checks=0
  const audit={capabilities:{apply:true},cancel(){},load:async()=>{},unresolved:()=>[],reviewFor:()=>row,checkBatch:async(entries,options)=>{assert.equal(options.confirmed,true);assert.equal(entries[0],entry);checks++;return{completed:1,errors:[]}}}
  const session={review:async()=>({entries:[entry],limited:[]})}
  const wrap=({children})=>React.createElement('div',null,children)
  const modules={react:React,'./bibliography-review.scss':{},'@/shared/components/ol/ol-modal':Object.fromEntries(['OLModal','OLModalHeader','OLModalTitle','OLModalBody','OLModalFooter'].map(name=>[name,wrap])),'@/shared/components/ol/ol-button':{__esModule:true,default:({children,onClick,disabled})=>React.createElement('button',{onClick,disabled},children)}}
  const compiled=babel.transformSync(fs.readFileSync(new URL('../module/frontend/bibliography-review-dialog.jsx',import.meta.url),'utf8'),{filename:'audit-dialog-fixture.jsx',configFile:false,babelrc:false,presets:[native.resolve('@babel/preset-react')],plugins:[preset.resolve('@babel/plugin-transform-modules-commonjs')]}).code
  const exported={};vm.runInNewContext(compiled,{React,exports:exported,require:name=>{if(name in modules)return modules[name];throw Error('Unexpected import '+name)}})
  const root=createRoot(document.querySelector('#root')),act=React.act
  try{
    await act(async()=>root.render(React.createElement(exported.default,{session,audit,onClose(){}})))
    assert.match(document.querySelector('.writer-audit-lookup').textContent,/arXiv 2401\.12345v2/)
    assert.match(document.querySelector('.writer-audit-lookup').textContent,/DOI 10\.1234\/published/)
    const consent=document.querySelector('.writer-audit-consent'),checkbox=consent.querySelector('input'),select=document.querySelector('.writer-audit-select input')
    assert.match(consent.textContent,/arXiv IDs to arXiv/);assert.match(consent.textContent,/Crossref/)
    const button=()=>[...document.querySelectorAll('button')].find(node=>node.textContent.startsWith('Check selected online'))
    await act(async()=>select.click());assert.equal(button().disabled,true)
    await act(async()=>checkbox.click());assert.equal(button().disabled,false)
    await act(async()=>button().click());assert.equal(checks,1)
    assert.doesNotMatch(document.querySelector('.writer-audit-result').textContent,/Crossref metadata only/)
    assert.match(document.querySelector('.writer-audit-result .writer-audit-limits').textContent,/arxiv|arXiv/)
    assert.ok(![...document.querySelectorAll('button')].some(node=>/Apply/.test(node.textContent)))
  }finally{await act(async()=>root.unmount());dom.window.close();for(const [name,descriptor]of previous){if(descriptor)Object.defineProperty(globalThis,name,descriptor);else delete globalThis[name]}}
})

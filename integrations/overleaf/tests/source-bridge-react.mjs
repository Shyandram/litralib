// Requires the real pinned native React/Babel/JSDOM dependency installation.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
const upstream = fileURLToPath(new URL('../../../../overleaf-writing-upstream/', import.meta.url))
const requireUpstream = createRequire(path.join(upstream, 'services/web/package.json'))
const React = requireUpstream('react'), { createRoot } = requireUpstream('react-dom/client'), { JSDOM } = requireUpstream('jsdom')
const babel = requireUpstream('@babel/core'), requirePreset = createRequire(requireUpstream.resolve('@babel/preset-env'))
test('native bridge closes a report on project exit and never renders another project session', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url:'http://127.0.0.1:18320/writer/project/a' })
  const previous = new Map()
  for (const [name,value] of Object.entries({window:dom.window,document:dom.window.document,navigator:dom.window.navigator,IS_REACT_ACT_ENVIRONMENT:true})) {
    previous.set(name,Object.getOwnPropertyDescriptor(globalThis,name));Object.defineProperty(globalThis,name,{value,configurable:true,writable:true})
  }
  const bridges=new Map(), tree={}, manager={openDocs:{awaitBufferedOps:async()=>{}}}, sessions=[], shown=[], callbacks=[]
  let projectId='a',userId='fixture-user'
  const source=fs.readFileSync(new URL('../module/frontend/source-context-bridge.jsx',import.meta.url),'utf8')
  const compiled=babel.transformSync(source,{filename:path.join(upstream,'services/web/frontend/js/bridge-fixture.jsx'),configFile:false,babelrc:false,presets:[requireUpstream.resolve('@babel/preset-react')],plugins:[requirePreset.resolve('@babel/plugin-transform-modules-commonjs')]}).code
  const modules={
    react:React,
    '@/shared/context/project-context':{useProjectContext:()=>({projectId})},
    '@/shared/context/file-tree-data-context':{useFileTreeData:()=>({fileTreeData:tree})},
    '@/features/ide-react/context/editor-manager-context':{useEditorManagerContext:()=>manager},
    '@/utils/meta':{__esModule:true,default:key=>key==='ol-user'?{id:userId}:'fixture-csrf'},
    './audit-session.mjs':{createAuditSession:()=>({cancel(){},dispose(){}})},
    './figure-asset.mjs':{loadFigureAsset:()=>assert.fail('A closed account must not read image bytes')},
    './source-navigation':{openNativeDefinition:async()=>{}},
    './source-session':{createSourceSession:options=>{callbacks.push(options);const session={owner:projectId,invalidate(){},disposed:false,dispose(){this.disposed=true}};sessions.push(session);return session}},
    './source-registry':{registerSourceBridge:(id,bridge)=>{bridges.set(id,bridge);return()=>{bridges.delete(id);bridge.session.dispose()}},sourceView:()=>undefined},
    './bibliography-review-dialog':{__esModule:true,default:({session})=>{shown.push([projectId,session.owner]);return React.createElement('div',{role:'dialog','data-owner':session.owner,'data-kind':'review'})}},
    './project-outline-dialog':{__esModule:true,default:({session})=>{shown.push([projectId,session.owner]);return React.createElement('div',{role:'dialog','data-owner':session.owner,'data-kind':'outline'})}},
    './figure-client.mjs':{createFigureClient:()=>({dispose(){}})},
    './checklist-client.mjs':{createChecklistClient:()=>({dispose(){}})},
    './checklist-dialog':{__esModule:true,default:({session})=>{shown.push([projectId,session.owner]);return React.createElement('div',{role:'dialog','data-owner':session.owner,'data-kind':'checklist'})}},
    './highlight-dialog':{__esModule:true,default:({session})=>{shown.push([projectId,session.owner]);return React.createElement('div',{role:'dialog','data-owner':session.owner,'data-kind':'highlight'})}},
    './source-reference.scss':{},
  }
  const exported={};vm.runInNewContext(compiled,{React,exports:exported,require:name=>{if(name in modules)return modules[name];throw Error('Unexpected fixture import '+name)},fetch:async()=>({status:200,ok:true,json:async()=>({revision:'test',limited:[],rootDocumentId:'bad',documents:[null]})})})
  const Bridge=exported.default,root=createRoot(document.querySelector('#root')),act=React.act
  try {
    await act(async()=>root.render(React.createElement(Bridge)))
    await assert.rejects(callbacks.at(-1).readSnapshot(new AbortController().signal),error=>/Project source context is unavailable/.test(error.message))
    userId='other-user';await assert.rejects(callbacks.at(-1).readAsset({},new AbortController().signal,()=>true),/account changed/);userId='fixture-user'
    await act(async()=>bridges.get('a').openOutline())
    assert.equal(document.querySelector('[role="dialog"]').dataset.owner,'a')
    assert.equal(document.querySelector('[role="dialog"]').dataset.kind,'outline')
    await act(async()=>bridges.get('a').openReview())
    assert.equal(document.querySelectorAll('[role="dialog"]').length,1)
    assert.equal(document.querySelector('[role="dialog"]').dataset.kind,'review')
    await act(async()=>bridges.get('a').openHighlights({identity:{projectId:'foreign'}}))
    assert.equal(document.querySelector('[role="dialog"]').dataset.kind,'review')
    await act(async()=>bridges.get('a').openHighlights({identity:{projectId:'a'}}))
    assert.equal(document.querySelectorAll('[role="dialog"]').length,1)
    assert.equal(document.querySelector('[role="dialog"]').dataset.kind,'highlight')
    await act(async()=>bridges.get('a').openOutline())
    assert.equal(document.querySelectorAll('[role="dialog"]').length,1)
    assert.equal(document.querySelector('[role="dialog"]').dataset.kind,'outline')
    await act(async()=>bridges.get('a').openHighlights({identity:{projectId:'a'}}))
    await act(async()=>bridges.get('a').openChecklist())
    assert.equal(document.querySelectorAll('[role="dialog"]').length,1)
    assert.equal(document.querySelector('[role="dialog"]').dataset.kind,'checklist')
    await act(async()=>bridges.get('a').openReview())
    assert.equal(document.querySelectorAll('[role="dialog"]').length,1)
    assert.equal(document.querySelector('[role="dialog"]').dataset.kind,'review')
    await act(async()=>bridges.get('a').openChecklist())
    projectId='b';await act(async()=>root.render(React.createElement(Bridge)))
    assert.equal(document.querySelector('[role="dialog"]'),null)
    assert.equal(sessions[0].disposed,true)
    projectId='a';await act(async()=>root.render(React.createElement(Bridge)))
    assert.equal(document.querySelector('[role="dialog"]'),null,'Returning to a project must not reopen an old report')
    assert.ok(shown.every(([current,owner])=>current===owner),'A report may only receive its current project session')
    await act(async()=>bridges.get('a').openReview())
    assert.equal(document.querySelector('[role="dialog"]').dataset.owner,'a')
  } finally {
    await act(async()=>root.unmount());dom.window.close()
    for(const [name,descriptor] of previous)if(descriptor)Object.defineProperty(globalThis,name,descriptor);else delete globalThis[name]
  }
})

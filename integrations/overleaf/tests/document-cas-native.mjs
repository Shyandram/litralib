// Requires the pinned native upstream checkout; executes the real native modules with controlled dependencies.
import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import patches from '../document-cas-patches.mjs'
const upstream = new URL('../../../../overleaf-writing-upstream/', import.meta.url)
function prepared(file) {
  let source = execFileSync('git', ['show', 'e039ad26c5bf5422eb57b89fc7e57c75055e631d:' + file], {cwd:upstream,encoding:'utf8'})
  for(const [name,replacements] of patches)if(name===file)for(const [before,after] of replacements){assert.equal(source.split(before).length,2);source=source.replace(before,()=>after)}
  return source
}
function loadModule(source,mocks) {
  const module={exports:{}}
  vm.runInNewContext(source,{module,exports:module.exports,require:name=>name in mocks?mocks[name]:{},console,Number,Date,Error,process},{timeout:1000})
  return module.exports
}
function fixture({type='sharejs',queued=false,flushError=false,cold=false}={}) {
  const calls=[],state={lines:['original'],version:8,alreadyLoaded:true,type}
  let desired
  state.loaded=!cold
  const apply=async(_project,_doc,update)=>{calls.push(['apply',update]);state.lines=desired;state.version++}
  const document={promises:null},updates={promises:null}
  const shared={
    '@overleaf/promise-utils':{callbackifyAll:()=>({})},
    '@overleaf/logger':{debug(){},warn(){}},'@overleaf/settings':{},
    './RedisManager':{promises:{getDoc:async()=>{calls.push('redis-read');return state.loaded?{...state}:{lines:null,version:null}},putDocInMemory:async()=>{calls.push('redis-load');state.loaded=true},removeDocFromMemory:async()=>{calls.push('redis-remove');state.loaded=false}}},
    './PersistenceManager':{promises:{getDoc:async()=>{calls.push('persistence-read');return {...state,ranges:{},resolvedCommentIds:[]}}}},
    './Metrics':{inc(){}},'./DocumentManager':document,'./UpdateManager':updates,
    './Utils':{extractOriginOrSource:source=>({source})},
    './DiffCodec':{diffAsShareJsOp:(_old,next)=>{desired=Array.from(next);calls.push('diff');return[{p:0,i:'replacement'}]}},
    './HistoryOTUpdateManager':{applyUpdate:apply},
    'overleaf-editor-core':{StringFileData:{fromRaw:lines=>lines}},
    'overleaf-editor-core/lib/diff_as_text_operation':{diffAsTextOperation:(_file,text)=>{desired=text.split('\n');calls.push('history-diff');return{isNoop:()=>false,toJSON:()=>({ops:[text]})}}},
    '@overleaf/ranges-tracker':{generateIdSeed:()=> 'tracking-seed'},
    './Profiler':class{log(){return this}end(){}},
    './ProjectLockManager':{promises:{getLock:async()=>{calls.push('lock');return'lock-value'},extendLock:async()=>calls.push('extend'),releaseLock:async()=>calls.push('release')}},
  }
  document.promises=loadModule(prepared('services/document-updater/app/js/DocumentManager.js'),shared).promises
  updates.promises=loadModule(execFileSync('git',['show','e039ad26c5bf5422eb57b89fc7e57c75055e631d:services/document-updater/app/js/UpdateManager.js'],{cwd:upstream,encoding:'utf8'}),shared).promises
  if(!cold)document.promises.getDoc=async()=>{calls.push('read');return state}
  document.promises.flushDocIfLoaded=async()=>{calls.push('flush');if(flushError)throw Error('Native flush failed after OT');return{modified:true}}
  updates.promises.applyUpdate=apply
  updates.promises.fetchAndApplyProjectUpdates=async()=>{calls.push('drain');if(queued===true){state.lines=['collaborator edit'];state.version++}}
  updates.promises.continueProcessingUpdatesWithLock=async()=>{calls.push('continue');if(queued==='later'){state.lines.push('later collaborator edit');state.version++}}
  return {calls,state,set:expected=>document.promises.setDocWithLock('p','d',['replacement'],'litralib-review','u',false,true,false,expected)}
}

test('native CAS compares inside the actual project lock after queued updates drain',async()=>{
  const {calls,state,set}=fixture({queued:true})
  const result=await set(8)
  assert.equal(result.litralibVersionConflict,true)
  assert.deepEqual(Array.from(state.lines),['collaborator edit'])
  assert.equal(state.version,9)
  assert.deepEqual(calls,['lock','drain','extend','read','release','continue'])
})
test('matching native versions retain normal sharejs/history-OT updates and user/source history attribution',async()=>{
  for(const type of ['sharejs','history-ot']){
    const {calls,state,set}=fixture({type})
    assert.equal((await set(8)).modified,true)
    assert.deepEqual(Array.from(state.lines),['replacement']);assert.equal(state.version,9)
    const update=calls.find(call=>Array.isArray(call)&&call[0]==='apply')[1]
    assert.equal(update.v,8);assert.equal(update.meta.user_id,'u');assert.equal(update.meta.source,'litralib-review');assert.equal(update.meta.type,'external')
    assert.ok(calls.indexOf('lock')<calls.indexOf('read'));assert.ok(calls.indexOf('read')<calls.indexOf('release'));assert.ok(calls.includes('flush'))
  }
})
test('stale or invalid private expected versions cannot compute/apply a diff',async()=>{
  for(const version of [7,9,null,-1,0.5,'8',Number.MAX_SAFE_INTEGER+1]){
    const {calls,state,set}=fixture()
    assert.equal((await set(version)).litralibVersionConflict,true)
    assert.deepEqual(Array.from(state.lines),['original']);assert.equal(state.version,8)
    assert.ok(!calls.some(call=>Array.isArray(call)&&call[0]==='apply'));assert.ok(!calls.includes('diff'))
  }
})
test('omitting expectedVersion preserves existing private setDoc behavior',async()=>{
  const {state,set}=fixture({queued:true})
  assert.equal((await set(undefined)).modified,true)
  assert.deepEqual(Array.from(state.lines),['replacement']);assert.equal(state.version,10)
})

test('native audit update serializers do not retain source text for arrays, history objects or operations',()=>{
  const serializers=loadModule(prepared('services/document-updater/app/js/LoggerSerializers.js'),{lodash:{cloneDeep:value=>structuredClone(value)}})
  const secret='PRIVATE_BIBLIOGRAPHY_SENTINEL'
  for(const field of ['lines','oldLines','newLines','docLines','newDocLines','ranges'])for(const value of [[secret],{content:secret},secret])assert.ok(!JSON.stringify(serializers[field](value)).includes(secret),field)
  for(const update of [{doc:'d',v:1,op:[{p:0,i:secret}]},{doc:'d',v:1,op:[{type:'text',value:secret}]},{doc:'d',v:1,op:{content:secret}}])assert.ok(!JSON.stringify(serializers.update(update)).includes(secret))
})

test('edits enqueued after the drained batch remain later native operations, not guaranteed CAS conflicts',async()=>{
  const {state,calls,set}=fixture({queued:'later'})
  assert.equal((await set(8)).modified,true)
  assert.deepEqual(Array.from(state.lines),['replacement','later collaborator edit'])
  assert.equal(state.version,10)
  assert.equal(calls.find(call=>Array.isArray(call)&&call[0]==='apply')[1].v,8)
})
test('a native flush error may follow successful OT application and must remain an unknown response outcome',async()=>{
  const {state,set}=fixture({flushError:true})
  await assert.rejects(set(8),/Native flush failed after OT/)
  assert.deepEqual(Array.from(state.lines),['replacement'])
  assert.equal(state.version,9)
})

test('a CAS conflict evicts only a cold-loaded document without writing or history flushing',async()=>{
  const cold=fixture({cold:true})
  assert.equal((await cold.set(7)).litralibVersionConflict,true)
  assert.equal(cold.state.loaded,false)
  assert.ok(cold.calls.includes('redis-load'));assert.ok(cold.calls.includes('redis-remove'))
  assert.ok(!cold.calls.includes('flush'));assert.ok(!cold.calls.some(call=>Array.isArray(call)&&call[0]==='apply'))
  const warm=fixture()
  assert.equal((await warm.set(7)).litralibVersionConflict,true)
  assert.equal(warm.state.loaded,true);assert.ok(!warm.calls.includes('redis-remove'))
})

test('actual HTTP controller respects native locked input and explicitly validates versions in log-only mode',async()=>{
  const requireHere=createRequire(import.meta.url)
  requireHere(new URL('.pnp.cjs',upstream).pathname).setup()
  const requireNative=createRequire(new URL('services/document-updater/package.json',upstream))
  const validation=requireNative('@overleaf/validation-tools')
  validation.setLogger({warn(){}})
  const oldMode=process.env.REQ_VALIDATION_MODE;process.env.REQ_VALIDATION_MODE='log'
  try{
    for(const expected of [undefined,8,'8',null,-1,0.5]){
      let calls=0,forwarded
      const controller=loadModule(prepared('services/document-updater/app/js/HttpController.js'),{
        '@overleaf/promise-utils':{expressify:fn=>fn},'@overleaf/validation-tools':validation,
        'overleaf-editor-core/lib/schemas':requireNative('overleaf-editor-core/lib/schemas'),
        '@overleaf/ranges-tracker/schemas':requireNative('@overleaf/ranges-tracker/schemas'),
        './DocumentManager':{promises:{setDocWithLock:async(...args)=>{calls++;forwarded=args;return{modified:true}}}},
        '@overleaf/logger':{debug(){},warn(){}},'@overleaf/settings':{max_doc_length:1000},
        './Metrics':{Timer:class{done(){}}},'./Limits':{getTotalSizeOfLines:()=>1},
      })
      const req={body:null,params:null,query:null}
      req[Symbol.for('overleaf.lockdown.installed')]=true
      req[Symbol.for('overleaf.lockdown.rawBody')]={lines:['literal'],source:'fixture',...(expected===undefined?{}:{expectedVersion:expected})}
      req[Symbol.for('overleaf.lockdown.rawParams')]={project_id:'a'.repeat(24),doc_id:'b'.repeat(24)}
      req[Symbol.for('overleaf.lockdown.rawQuery')]={}
      for(const name of ['body','params','query'])Object.defineProperty(req,name,{get(){throw Error('ERR_RAW_REQ_INPUT')}})
      const res={statusCode:200,status(code){this.statusCode=code;return this},json(body){this.body=body;return this}}
      await controller.setDoc(req,res)
      const valid=expected===undefined||expected===8
      assert.equal(res.statusCode,valid?200:400)
      assert.equal(calls,valid?1:0)
      if(valid)assert.equal(forwarded[8],expected)
    }
  }finally{if(oldMode===undefined)delete process.env.REQ_VALIDATION_MODE;else process.env.REQ_VALIDATION_MODE=oldMode}
})

test('dedicated CAS rejects a missing precondition without falling back to legacy replacement',async()=>{
  const requireHere=createRequire(import.meta.url);requireHere(new URL('.pnp.cjs',upstream).pathname).setup()
  const requireNative=createRequire(new URL('services/document-updater/package.json',upstream)),validation=requireNative('@overleaf/validation-tools')
  let calls=0
  const controller=loadModule(prepared('services/document-updater/app/js/HttpController.js'),{
    '@overleaf/promise-utils':{expressify:fn=>fn},'@overleaf/validation-tools':validation,
    'overleaf-editor-core/lib/schemas':requireNative('overleaf-editor-core/lib/schemas'),
    '@overleaf/ranges-tracker/schemas':requireNative('@overleaf/ranges-tracker/schemas'),
    './DocumentManager':{promises:{setDocWithLock:async()=>{calls++;return{modified:true}}}},
    '@overleaf/logger':{debug(){},warn(){}},'@overleaf/settings':{max_doc_length:1000},
    './Metrics':{Timer:class{done(){}}},'./Limits':{getTotalSizeOfLines:()=>1},
  })
  const req={params:{project_id:'a'.repeat(24),doc_id:'b'.repeat(24)},query:{},body:{lines:['literal'],source:'fixture'}}
  const res={statusCode:200,status(code){this.statusCode=code;return this},json(body){this.body=body;return this}}
  await controller.compareAndSetDoc(req,res)
  assert.equal(res.statusCode,400);assert.equal(calls,0)
})

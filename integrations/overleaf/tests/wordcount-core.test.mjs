import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {createStrictWordCount} from '../compiler/wordcount-core.mjs'
import {wordcountFingerprint} from '../module/checklist/wordcount-proof.mjs'
const project='a'.repeat(24)
const body={compile:{rootResourcePath:'main.tex',options:{syncType:'full'},resources:[{path:'main.tex',content:'One two.'}]}}
const summary='Words in text: 2\nWords in headers: 0\nWords outside text (captions, etc.): 0\n'
const parsed=()=>({textWords:2,headWords:0,outside:0,errors:0,messages:''})
test('strict counting holds native project lock while ordinary working files remain isolated from concurrent snapshots',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'writer-wordcount-'))
  t.after(()=>fs.rm(directory,{recursive:true,force:true}))
  const root=path.join(directory,project)
  await fs.mkdir(root)
  await fs.writeFile(path.join(root,'output.pdf'),'existing PDF')
  let locked=false,seen
  const count=createStrictWordCount({fs,compilesDir:directory,fingerprint:wordcountFingerprint,
    acquire:key=>{assert.equal(key,root);assert.equal(locked,false);locked=true;return{release(){locked=false}}},
    sync:async(_request,temporary)=>{
      assert.equal(locked,true)
      assert.deepEqual(await fs.readdir(root),['output.pdf'],'a concurrent legacy snapshot sees only regular compile files')
      assert.equal(path.dirname(temporary),directory)
      assert.match(path.basename(temporary),new RegExp('^'+project+'-[a-f0-9]{24}$'))
      seen=temporary
      await fs.writeFile(path.join(temporary,'main.tex'),'One two.')
    },
    run:async(id,args,temporary,_image,timeout)=>{
      assert.equal(locked,true)
      assert.equal(id,path.basename(temporary))
      assert.deepEqual(args,['texcount','-nocol','-inc','$COMPILE_DIR/main.tex'])
      assert.equal(temporary,seen)
      assert.equal(timeout,60000)
      return{stdout:summary,exitCode:0}
    },parse:parsed,
  })
  const result=await count({projectId:project,body,request:{syncType:'full'}})
  assert.equal(result.writerCount.fingerprint,wordcountFingerprint(body))
  assert.equal(locked,false)
  assert.equal(await fs.readFile(path.join(root,'output.pdf'),'utf8'),'existing PDF')
  assert.deepEqual(await fs.readdir(root),['output.pdf'])
  assert.deepEqual(await fs.readdir(directory),[project])
})
test('failed sync, execution, incomplete output and nonzero exit clean up the count namespace and release its lock',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'writer-wordcount-fail-'))
  t.after(()=>fs.rm(directory,{recursive:true,force:true}))
  for(const stage of['sync','run','summary','exit']){
    let released=false
    const count=createStrictWordCount({fs,compilesDir:directory,fingerprint:wordcountFingerprint,
      acquire:()=>({release(){released=true}}),
      sync:async()=>{if(stage==='sync')throw Error('sync refused')},
      run:async()=>{if(stage==='run')throw Error('sandbox refused');return{stdout:stage==='exit'?summary:'No summary',exitCode:stage==='exit'?1:0}},
      parse:parsed,
    })
    await assert.rejects(count({projectId:project,body,request:{syncType:'full'}}))
    assert.equal(released,true)
    assert.deepEqual(await fs.readdir(directory),[])
  }
})
test('exclusive count identity refuses a preexisting directory without removing its files',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'writer-wordcount-collision-'))
  t.after(()=>fs.rm(directory,{recursive:true,force:true}))
  const token='b'.repeat(24),occupied=path.join(directory,project+'-'+token)
  await fs.mkdir(occupied)
  await fs.writeFile(path.join(occupied,'keep.txt'),'existing')
  let released=false
  const count=createStrictWordCount({fs,compilesDir:directory,fingerprint:wordcountFingerprint,nonce:()=>token,acquire:()=>({release(){released=true}}),sync:()=>assert.fail(),run:()=>assert.fail(),parse:()=>assert.fail()})
  await assert.rejects(count({projectId:project,body,request:{syncType:'full'}}),error=>error.code==='EEXIST')
  assert.equal(released,true)
  assert.equal(await fs.readFile(path.join(occupied,'keep.txt'),'utf8'),'existing')
})

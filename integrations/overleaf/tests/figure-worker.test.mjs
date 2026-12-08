import test from 'node:test'
import assert from 'node:assert/strict'
import {selectFigureManifest} from '../module/project-sources.mjs'
import {runFigurePlanner} from '../module/figures/bounded-planner.mjs'
const id=n=>n.toString(16).padStart(24,'0')
function input(text='\\includegraphics{old.png}'){
  const manifest=selectFigureManifest({_id:id(1),rootFolder:[{_id:id(2),docs:[{_id:id(3),name:'main.tex'}],fileRefs:[{_id:id(4),name:'old.png',hash:'a'.repeat(40),rev:0},{_id:id(5),name:'new.png',hash:'b'.repeat(40),rev:0}]}]},id(1))
  return{manifest,snapshots:[{id:id(3),path:'main.tex',version:1,text}],selector:{kind:'asset',value:'old.png'},target:'new.png'}
}
test('original figure planning runs off the event loop and returns the exact argument change',async()=>{
  const result=await runFigurePlanner('plan',input());assert.equal(result.files[0].after,'\\includegraphics{\\detokenize{new.png}}')
})
test('malformed-source planning is terminated within its budget while normal requests remain responsive',async()=>{
  let responsive=false;const timer=setTimeout(()=>responsive=true,10)
  await assert.rejects(runFigurePlanner('plan',input('\\begin{figure}\n'.repeat(30000)+'\\includegraphics{old.png}'),{timeoutMs:100}),error=>error.status===413)
  clearTimeout(timer);assert.equal(responsive,true)
  assert.equal((await runFigurePlanner('plan',input())).uses,1)
})
test('cancellation stops pending work and releases the worker slot',async()=>{
  const control=new AbortController(),pending=runFigurePlanner('plan',input('\\begin{figure}\n'.repeat(30000)+'\\includegraphics{old.png}'),{signal:control.signal});control.abort()
  await assert.rejects(pending,/abort/i);assert.equal((await runFigurePlanner('plan',input())).uses,1)
})

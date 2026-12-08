import test from 'node:test'
import assert from 'node:assert/strict'
import {createHighlightPreferenceStorage} from '../module/frontend/highlight-preferences.mjs'
test('highlight preference keys isolate writers and contain only bounded recognized settings',()=>{
  let user='a'.repeat(24);const data=new Map(),storage={getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value)},prefs=createHighlightPreferenceStorage({owner:()=>user,storage:()=>storage})
  assert.equal(prefs.read('lattice.highlight-last.v1'),null);assert.equal(prefs.write('lattice.highlight-last.v1','"#FFF1A6"'),true)
  const firstScope=prefs.scope();user='b'.repeat(24);assert.notEqual(prefs.scope(),firstScope);assert.equal(prefs.read('lattice.highlight-last.v1'),null)
  prefs.write('lattice.highlight-meanings.v1','{"#FFF1A6":"Private meaning"}');assert.equal(data.size,2)
  user='a'.repeat(24);assert.equal(prefs.read('lattice.highlight-last.v1'),'"#FFF1A6"');assert.equal(prefs.read('lattice.highlight-meanings.v1'),null)
  assert.equal(prefs.write('manuscript','PRIVATE SOURCE'),false);assert.equal(prefs.write('lattice.highlight-last.v1','x'.repeat(4097)),false)
  assert.ok([...data.keys()].every(key=>key.startsWith('litralib.writer.highlights:')));assert.ok(!JSON.stringify([...data]).includes('PRIVATE SOURCE'))
})
test('invalid account or unavailable browser storage never falls back to another account key',()=>{
  let user='',calls=0;const prefs=createHighlightPreferenceStorage({owner:()=>user,storage:()=>({getItem(){calls++;throw Error('blocked')},setItem(){calls++;throw Error('blocked')}})})
  assert.equal(prefs.read('lattice.highlight-last.v1'),null);assert.equal(prefs.write('lattice.highlight-last.v1','"#FFF1A6"'),false);assert.equal(calls,0)
  user='a'.repeat(24);assert.equal(prefs.read('lattice.highlight-last.v1'),null);assert.equal(prefs.write('lattice.highlight-last.v1','"#FFF1A6"'),false);assert.equal(prefs.persisted(),false)
})

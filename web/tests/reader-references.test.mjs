import assert from 'node:assert/strict';
import {test} from 'node:test';
import {referenceExcerpt,resolvePdfDestination} from '../public/reader-references.js';
const item=(str,x,y)=>({str,transform:[12,0,0,12,x,y]});
test('Reference excerpts isolate the destination, stop before the next reference and select the correct column',()=>{
  const items=[item('[0] Above.',50,700),item('[1] Target reference.',50,360),item('Continued evidence.',50,345),item('[2] Next reference.',50,310),item('[8] Right column.',320,360),item('Right continuation.',320,345)];
  assert.equal(referenceExcerpt(items,{x:50,y:370,width:612}),'[1] Target reference. Continued evidence.');
  assert.equal(referenceExcerpt(items,{x:320,y:370,width:612}),'[8] Right column. Right continuation.');
  assert.equal(referenceExcerpt([],{x:50,y:370,width:612}),'');
});
test('PDF destinations retain named reference coordinates, FitH positions and page references',async()=>{
  const page={view:[0,0,612,792]},document={numPages:3,getPageIndex:async()=>2,getPage:async()=>page,getDestination:async()=>[{num:7,gen:0},{name:'XYZ'},50,360,null]};
  const named=await resolvePdfDestination(document,'cite.reader');assert.equal(named.pageNumber,3);assert.equal(named.x,50);assert.equal(named.y,360);
  assert.equal((await resolvePdfDestination(document,[1,{name:'FitH'},430])).y,430);
  assert.equal((await resolvePdfDestination(document,[0,{name:'Fit'}])).y,792);
  await assert.rejects(resolvePdfDestination(document,[99,{name:'Fit'}]),/missing page/);
  await assert.rejects(resolvePdfDestination({...document,getDestination:async()=>null},'missing'),/no usable destination/);
});

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {buildPaperGraph,filterPaperGraph,paperMindMap,paperNeighborhood,rankPaperConnections} from '../public/paper-graph-model.js';
import {createPaperlibServer} from '../src/server.mjs';
import {paperFingerprint} from '../src/pi-paper.mjs';

const papers=[{id:'a',title:'Restoration A',authors:'Ada; Lin',folders:['Vision'],privateTags:['Read soon']},{id:'b',title:'Restoration B',folders:['Vision']},{id:'c',title:'Unrelated paper',folders:[]}];
test('Topic graph explains visible-tag and keyword relationships without inventing citations',()=>{
  const graph=buildPaperGraph(papers,{keywordsFor:id=>id!=='c'?['Super-resolution']:[]});
  assert.equal(graph.meta.kind,'insight-led-similarity');assert.equal(graph.edges.length,1);assert.equal(graph.edges[0].score,4);
  assert.deepEqual(graph.edges[0].reasons.map(r=>r.kind),['public-tag','keyword']);
  assert.equal(filterPaperGraph(graph,{search:'Ada'}).nodes.length,1);
  assert.equal(filterPaperGraph(graph,{kind:'tags'}).edges[0].reasons.length,1);
  assert.equal(filterPaperGraph(graph,{paperIds:['c']}).edges.length,0);
  const mindmap=paperMindMap(graph,'a');assert.equal(mindmap.nodes.length,2);assert.equal(mindmap.edges[0].source,'a');
  const topic=graph.topics.find(t=>t.label==='Vision');assert.equal(paperMindMap(graph,'topic:'+topic.id).nodes.length,3);
  assert.equal(paperMindMap(graph,'missing').nodes.length,0);
});
test('Large topic groups remain bounded and per-paper link limits are respected',()=>{
  const many=Array.from({length:150},(_,i)=>({id:String(i),title:'Paper '+i,folders:['Shared topic']}));
  const graph=buildPaperGraph(many,{maxNodes:100,maxEdges:250});assert.equal(graph.nodes.length,100);assert.ok(graph.edges.length<=250);assert.equal(graph.meta.truncated,true);assert.equal(graph.meta.sampled,true);
  for(const node of graph.nodes)assert.ok(graph.edges.filter(e=>e.source===node.id||e.target===node.id).length<=8);
  assert.equal(paperMindMap(graph,'topic:public-tag:shared topic').nodes.length,60);
});
test('Focused results and scoped filtering recover links excluded by overview pruning',()=>{
  const many=Array.from({length:100},(_,i)=>({id:String(i),title:'Paper '+i,folders:['Vision']}));
  const graph=buildPaperGraph(many,{maxEdges:1});
  assert.equal(graph.edges.length,1);
  assert.equal(rankPaperConnections(graph,'99').length,99);
  const scoped=filterPaperGraph(graph,{paperIds:['0','99']});
  assert.equal(scoped.edges.length,1);
  assert.equal(scoped.edges[0].reasons[0].label,'Vision');
  const neighborhood=paperNeighborhood(graph,'99',{limit:20,search:'Paper 0'});
  assert.deepEqual(neighborhood.nodes.map(n=>n.id),['99','0']);
  assert.equal(neighborhood.truncated,false);
  assert.equal(paperNeighborhood(graph,'99',{limit:20}).total,99);
});
test('Specific topics outrank ubiquitous tags and evidence filtering recalculates scores',()=>{
  const input=[{id:'seed',title:'Seed',folders:['General','Rare']},{id:'specific',title:'Specific',folders:['Rare'],year:2020},...Array.from({length:50},(_,i)=>({id:'b'+i,title:'Broad '+i,folders:['General'],year:2026}))];
  const graph=buildPaperGraph(input,{keywordsFor:()=>['Saved keyword']});
  assert.equal(rankPaperConnections(graph,'seed')[0].node.id,'specific');
  assert.equal(rankPaperConnections(graph,'seed',{sort:'newest'})[0].node.year,2026);
  const tags=filterPaperGraph(graph,{kind:'tags'}),keywords=filterPaperGraph(graph,{kind:'keywords'});
  const match=rankPaperConnections(tags,'seed')[0].edge;
  assert.deepEqual(match.reasons.map(r=>r.kind),['public-tag']);
  assert.equal(match.score,3);
  assert.ok(keywords.edges.every(edge=>edge.score<1&&edge.reasons.every(r=>r.kind==='keyword')));
  assert.equal(filterPaperGraph(graph,{kind:'tags',search:'Saved keyword'}).nodes.length,0);
});
test('Capped graphs include a late selected seed and its strongest matches',()=>{
  const input=[...Array.from({length:650},(_,i)=>({id:'other'+i,title:'Other '+i,folders:['General']})),{id:'match',title:'Relevant match',folders:['Specific']},{id:'seed',title:'Long title '.repeat(30),folders:['Specific']}];
  const graph=buildPaperGraph(input,{focusId:'seed',maxNodes:100});
  assert.equal(graph.nodes[0].id,'seed');assert.equal(graph.nodes[1].id,'match');
  assert.ok(graph.nodes[0].title.length>140);
  assert.equal(rankPaperConnections(graph,'seed')[0].node.id,'match');
  assert.equal(graph.meta.totalPapers,652);assert.equal(graph.meta.truncated,true);
});
test('Topic centers and mind maps report limits accurately and preserve second-hop evidence',()=>{
  const graph=buildPaperGraph([{id:'a',title:'A',folders:['AB']},{id:'b',title:'B',folders:['AB','BC']},{id:'c',title:'C',folders:['BC']}],{maxEdges:0});
  const tree=paperMindMap(graph,'a',{maxNodes:3});
  assert.deepEqual(tree.nodes.map(n=>n.id),['a','b','c']);assert.equal(tree.truncated,false);
  assert.equal(tree.edges[1].reasons[0].label,'BC');
  assert.equal(paperMindMap(graph,'a',{maxNodes:2}).truncated,true);
  assert.equal(paperNeighborhood(graph,'topic:public-tag:ab').total,2);
  assert.deepEqual(paperMindMap(graph,'topic:public-tag:ab').nodes.map(n=>n.id).sort(),['a','b','topic:public-tag:ab']);
  assert.equal(paperNeighborhood(graph,'missing').nodes.length,0);
});
test('Graph API excludes other users private/shared tags, restricted insights, chats and quota records',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'litralib-graph-'));
  const app=await createPaperlibServer({dataDir:dir,pdfDir:dir+'/pdfs',password:'graph-admin-password'});
  const alice=await app.settingsStore.createAccount({username:'graph-alice',role:'user',password:'graph-alice-password'});
  const bob=await app.settingsStore.createAccount({username:'graph-bob',role:'editor',password:'graph-bob-password'});
  await app.settingsStore.createAccount({username:'graph-visitor',role:'visitor',password:'graph-visitor-password'});
  for(let i=0;i<2;i++){
    const paper=await app.store.create({title:'Graph paper '+i,folders:['PUBLIC_TOPIC']});
    paper.privateTagsByOwner={[alice.id]:['ALICE_ONLY'],[bob.id]:['BOB_SECRET']};
    app.paperAssistant.data.sessions[paper.id]={pi:{summary:{keywords:['RESTRICTED_INSIGHT'],categoryTags:['SECRET_CATEGORY'],problem:['PRIVATE_PROBLEM_CONTENT drainage flooding'],method:['PRIVATE_METHOD_CONTENT watershed hydrology'],fingerprint:paperFingerprint(paper)},chats:{[bob.id]:[{content:'PRIVATE_CHAT_NEVER_IN_GRAPH'}]}}};
  }
  await app.store.persist();
  app.settingsStore.data.sharedTags.push({id:'bob-shared',name:'BOB_SHARED_SECRET',ownerId:bob.id,memberIds:[bob.id],paperIds:app.store.data.papers.map(p=>p.id)});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${app.server.address().port}`;
  const login=async(username,password)=>{const r=await fetch(origin+'/api/session',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({username,password})});assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0];};
  const graph=async (cookie,focus='')=>{const response=await fetch(origin+'/api/graph'+(focus?'?focus='+encodeURIComponent(focus):''),{headers:{Cookie:cookie}});assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');return response.json();};
  try{
    assert.equal((await fetch(origin+'/api/graph')).status,401);
    const aliceCookie=await login('graph-alice','graph-alice-password'),bobCookie=await login('graph-bob','graph-bob-password'),visitor=await login('graph-visitor','graph-visitor-password');
    const a=await graph(aliceCookie),aText=JSON.stringify(a);assert.match(aText,/ALICE_ONLY/);assert.match(aText,/PUBLIC_TOPIC/);assert.doesNotMatch(aText,/BOB_SECRET|BOB_SHARED_SECRET|RESTRICTED_INSIGHT|SECRET_CATEGORY|PRIVATE_CHAT|PRIVATE_PROBLEM_CONTENT|PRIVATE_METHOD_CONTENT|watershed|drainage/);assert.equal(a.data.meta.insightsIncluded,false);
    const focus=app.store.data.papers[1].id,focused=await graph(aliceCookie,focus);assert.equal(focused.data.nodes[0].id,focus);assert.doesNotMatch(JSON.stringify(focused),/BOB_SECRET|BOB_SHARED_SECRET|RESTRICTED_INSIGHT|SECRET_CATEGORY|PRIVATE_CHAT/);
    const b=JSON.stringify(await graph(bobCookie));assert.match(b,/BOB_SECRET/);assert.match(b,/RESTRICTED_INSIGHT/);assert.match(b,/BOB_SHARED_SECRET/);assert.doesNotMatch(b,/ALICE_ONLY|PRIVATE_CHAT/);
    const v=JSON.stringify(await graph(visitor));assert.match(v,/PUBLIC_TOPIC/);assert.doesNotMatch(v,/ALICE_ONLY|BOB_SECRET|BOB_SHARED_SECRET|RESTRICTED_INSIGHT|SECRET_CATEGORY|PRIVATE_CHAT/);
    app.settingsStore.data.piInsightsShared=true;assert.match(JSON.stringify(await graph(aliceCookie)),/RESTRICTED_INSIGHT/);
    app.settingsStore.data.piInsightsShared=false;assert.doesNotMatch(JSON.stringify(await graph(aliceCookie)),/RESTRICTED_INSIGHT/);
    const changed=app.store.data.papers[0];changed.abstract='Changed source metadata';
    const stale=await graph(bobCookie);assert.equal(stale.data.nodes.find(node=>node.id===changed.id).insight.status,'outdated');assert.deepEqual(stale.data.nodes.find(node=>node.id===changed.id).insight.fields,{});
    assert.equal(stale.data.edges.some(edge=>edge.reasons.some(reason=>reason.kind==='insight')),false);
  }finally{app.server.closeAllConnections();await new Promise(resolve=>app.server.close(resolve));await fs.rm(dir,{recursive:true,force:true});}
});

test('Login background uses selected LitraLib artwork without changing password form semantics',async()=>{
  const css=await fs.readFile(new URL('../public/design.css',import.meta.url),'utf8');assert.doesNotMatch(css,/\/brand\/icon\.png/);assert.match(css,/litralib-bookmark-v1-512\.png/);
  const markup=await fs.readFile(new URL('../public/index.html',import.meta.url),'utf8');assert.match(markup,/id="login-form"[^>]*method="post" action="\/api\/session"/);assert.match(markup,/login-background\.css/);assert.match(markup,/id="paper-graph-button"/);
});

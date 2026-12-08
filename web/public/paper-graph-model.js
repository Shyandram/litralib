import { buildInsightProfiles, compareInsightProfiles } from './paper-similarity.js?v=1';
const clean = (value, limit=140) => String(value ?? '').normalize('NFKC').trim().slice(0,limit);
const normalized = value => clean(value,4000).toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const baseWeight = kind => kind==='keyword'?1:3;
const topicWeight = topic => topic.weight ?? baseWeight(topic.kind)/Math.log2(Math.max(2,topic.paperIds.length));
const byStrength = (a,b) => Number(b.basis==='insights')-Number(a.basis==='insights') || b.relevance-a.relevance || b.score-a.score || a.id.localeCompare(b.id);

function connection(source,target,topics,byNode=new Map(),kind='all') {
  const shared=topics.filter(topic=>topic.paperIds.includes(source)&&topic.paperIds.includes(target));
  const ids=[source,target].sort();
  const insights=kind==='tags'?null:compareInsightProfiles(byNode.get(ids[0])?.insight,byNode.get(ids[1])?.insight);
  if(!shared.length&&!insights)return null;
  const score=shared.reduce((sum,topic)=>sum+topicWeight(topic),0);
  const union=topics.filter(topic=>topic.paperIds.includes(source)||topic.paperIds.includes(target)).reduce((sum,topic)=>sum+topicWeight(topic),0);
  const topicRelevance=union?score/union:0;
  return {id:'edge:'+JSON.stringify(ids),source:ids[0],target:ids[1],score:score+10*(insights?.score??0),relevance:kind==='tags'?topicRelevance:.85*(insights?.score??0)+.15*topicRelevance,
    basis:insights?'insights':'topics',insightScore:insights?.score??0,insightCoverage:insights?.coverage??0,topicScore:topicRelevance,
    reasons:[...(insights?.dimensions.slice(0,3)??[]),...shared.sort((a,b)=>topicWeight(b)-topicWeight(a)||a.id.localeCompare(b.id)).map(topic=>({id:topic.id,label:topic.label,kind:topic.kind,weight:topicWeight(topic)}))]};
}

// Sparse overview edges are only for drawing. Focused results use complete topic memberships.
function overviewEdges(nodes,topics,maxEdges=1800,kind='all') {
  const pairs=new Map();let sampled=false;
  for(const topic of topics) {
    const ids=[...topic.paperIds].sort();
    if(ids.length>40)sampled=true;
    for(let i=0;i<ids.length;i++)for(let j=1;j<=(ids.length>40?6:ids.length-i-1);j++){
      const target=ids[(i+j)%ids.length];if(target===ids[i])continue;
      const pair=[ids[i],target].sort();pairs.set(JSON.stringify(pair),pair);
    }
  }
  const byNode=new Map(nodes.map(node=>[node.id,node]));
  if(kind!=='tags'){
    const available=nodes.filter(node=>node.insight?.status==='current');
    const strongest=new Map(available.map(node=>[node.id,[]]));
    const order=new Map(available.map((node,index)=>[node.id,index]));
    const retain=(source,target,score)=>{const matches=strongest.get(source),distance=id=>(order.get(id)-order.get(source)+available.length)%available.length;matches.push({target,score});matches.sort((a,b)=>b.score-a.score||distance(a.target)-distance(b.target));if(matches.length>8){matches.pop();sampled=true;}};
    for(let i=0;i<available.length;i++)for(let j=i+1;j<available.length;j++){
      const pair=[available[i].id,available[j].id].sort();
      const match=compareInsightProfiles(byNode.get(pair[0]).insight,byNode.get(pair[1]).insight,{explain:false});
      if(match){retain(pair[0],pair[1],match.score);retain(pair[1],pair[0],match.score);}
    }
    for(const[source,matches]of strongest)for(const{target}of matches){const pair=[source,target].sort();pairs.set(JSON.stringify(pair),pair);}
  }
  const memberships=new Map(nodes.map(node=>[node.id,new Set(node.topicIds)]));
  const byTopic=new Map(topics.map(topic=>[topic.id,topic]));
  const candidates=[...pairs.values()].map(([source,target])=>connection(source,target,[...new Set([...memberships.get(source),...memberships.get(target)])].map(id=>byTopic.get(id)).filter(Boolean),byNode,kind)).filter(Boolean).sort(byStrength);
  const degrees=new Map(),edges=[];
  for(const pair of candidates){
    if(edges.length>=maxEdges)break;
    if((degrees.get(pair.source)||0)>=8||(degrees.get(pair.target)||0)>=8)continue;
    edges.push(pair);degrees.set(pair.source,(degrees.get(pair.source)||0)+1);degrees.set(pair.target,(degrees.get(pair.target)||0)+1);
  }
  return {edges,sampled:sampled||candidates.length>edges.length};
}

// Input papers must already be filtered for the signed-in account. Never pass raw private state here.
export function buildPaperGraph(papers, { keywordsFor=()=>[], insightsFor=()=>null, maxNodes=600, maxEdges=1800, focusId }={}) {
  const topics=new Map(),allNodes=[];
  const profiles=buildInsightProfiles(papers,insightsFor);
  for(const paper of papers) {
    const tokens=new Map();
    const add=(kind,value,identity='')=>{
      const label=clean(value),key=normalized(label);if(!key||tokens.size>=40)return;
      const id=kind+':'+(identity||key);tokens.set(id,{id,label,kind});
    };
    for(const name of paper.folders||[])add('public-tag',name);
    for(const name of paper.privateTags||[])add('private-tag',name);
    for(const tag of paper.graphSharedTags||[])add('shared-tag',tag.name,tag.id);
    for(const keyword of keywordsFor(paper.id))add('keyword',keyword);
    allNodes.push({id:paper.id,title:clean(paper.title,2000),label:clean(paper.titleAbbr||paper.title),authors:clean(paper.authors,1000),year:paper.year||'',topicIds:[...tokens.keys()],type:'paper',insight:profiles.get(paper.id)});
    for(const token of tokens.values()){
      if(!topics.has(token.id))topics.set(token.id,{...token,paperIds:[]});
      topics.get(token.id).paperIds.push(paper.id);
    }
  }
  for(const topic of topics.values())topic.weight=topicWeight(topic);
  let ordered=allNodes;
  // Keep the requested seed and strongest matches even when the library exceeds the cap.
  if(focusId&&allNodes.some(node=>node.id===focusId)){
    const ranked=rankPaperConnections({nodes:allNodes,topics:[...topics.values()]},focusId);
    const priority=new Map([focusId,...ranked.map(item=>item.node.id)].map((id,i)=>[id,i]));
    ordered=[...allNodes].sort((a,b)=>(priority.get(a.id)??allNodes.length)-(priority.get(b.id)??allNodes.length));
  }
  const nodes=ordered.slice(0,maxNodes),ids=new Set(nodes.map(node=>node.id));
  const visibleTopics=[...topics.values()].map(topic=>({...topic,paperIds:topic.paperIds.filter(id=>ids.has(id))})).filter(topic=>topic.paperIds.length).sort((a,b)=>b.paperIds.length-a.paperIds.length||a.label.localeCompare(b.label));
  const {edges,sampled}=overviewEdges(nodes,visibleTopics,maxEdges);
  return {nodes,edges,topics:visibleTopics,meta:{totalPapers:papers.length,shownPapers:nodes.length,truncated:papers.length>nodes.length,sampled,kind:'insight-led-similarity',evidenceKind:'all',currentInsights:nodes.filter(node=>node.insight.status==='current'&&Object.keys(node.insight.fields).length).length,maxLinksPerPaper:8,maxEdges}};
}

export function filterPaperGraph(graph,{paperIds,search='',kind=graph.meta?.evidenceKind??'all',includeEdges=true}={}){
  const scope=paperIds?new Set(paperIds):null,query=normalized(search);
  const allowedTopics=graph.topics.filter(topic=>kind==='all'||(kind==='tags'?topic.kind!=='keyword':topic.kind==='keyword'));
  const topicMatches=new Set(allowedTopics.filter(topic=>normalized(topic.label).includes(query)).flatMap(topic=>topic.paperIds));
  const nodes=graph.nodes.filter(node=>(!scope||scope.has(node.id))&&(!query||normalized(`${node.title} ${node.label} ${node.authors} ${node.year} ${kind==='tags'?'':Object.values(node.insight?.fields??{}).flatMap(field=>field.excerpts).join(' ')}`).includes(query)||topicMatches.has(node.id)));
  const ids=new Set(nodes.map(node=>node.id));
  const topics=allowedTopics.map(topic=>({...topic,paperIds:topic.paperIds.filter(id=>ids.has(id))})).filter(topic=>topic.paperIds.length);
  const {edges,sampled}=includeEdges?overviewEdges(nodes,topics,graph.meta?.maxEdges??1800,kind):{edges:[],sampled:false};
  return {...graph,nodes,edges,topics,meta:{...graph.meta,sampled,evidenceKind:kind}};
}

export function rankPaperConnections(graph,rootId,{search='',sort='relevance'}={}){
  const rootTopic=graph.topics.find(topic=>'topic:'+topic.id===rootId);
  const root=graph.nodes.find(node=>node.id===rootId);
  if(!rootTopic&&!root)return [];
  const relevantTopics=rootTopic?[rootTopic]:graph.topics.filter(topic=>root.topicIds.includes(topic.id));
  const candidates=new Set(relevantTopics.flatMap(topic=>topic.paperIds));candidates.delete(rootId);
  if(!rootTopic&&graph.meta?.evidenceKind!=='tags'&&root.insight?.status==='current')for(const node of graph.nodes)if(node.id!==rootId&&node.insight?.status==='current')candidates.add(node.id);
  const byNode=new Map(graph.nodes.map(node=>[node.id,node]));
  const query=normalized(search),results=[];
  for(const node of graph.nodes){
    if(!candidates.has(node.id))continue;
    const shared=relevantTopics.filter(topic=>topic.paperIds.includes(node.id));
    if(query&&!normalized(`${node.title} ${node.label} ${node.authors} ${node.year} ${shared.map(t=>t.label).join(' ')} ${graph.meta?.evidenceKind==='tags'?'':Object.values(node.insight?.fields??{}).flatMap(field=>field.excerpts).join(' ')}`).includes(query))continue;
    const edge=rootTopic?{id:rootId+'|'+node.id,source:rootId,target:node.id,score:topicWeight(rootTopic),relevance:1,basis:'topics',reasons:[{id:rootTopic.id,label:rootTopic.label,kind:rootTopic.kind,weight:topicWeight(rootTopic)}]}:connection(rootId,node.id,graph.topics.filter(topic=>root.topicIds.includes(topic.id)||node.topicIds.includes(topic.id)),byNode,graph.meta?.evidenceKind);
    if(!edge)continue;
    results.push({node,edge});
  }
  return results.sort((a,b)=>(sort==='newest'?(Number(b.node.year)||0)-(Number(a.node.year)||0):0)||byStrength(a.edge,b.edge)||a.node.title.localeCompare(b.node.title));
}

export function paperNeighborhood(graph,rootId,{limit=20,search='',sort='relevance'}={}){
  const ranked=rankPaperConnections(graph,rootId,{search,sort}),shown=ranked.slice(0,limit);
  const topic=graph.topics.find(topic=>'topic:'+topic.id===rootId);
  const root=topic?{id:rootId,label:topic.label,title:topic.label,type:'topic',topicIds:[topic.id]}:graph.nodes.find(node=>node.id===rootId);
  return {nodes:root?[root,...shown.map(item=>item.node)]:[],edges:shown.map(item=>item.edge),results:shown,total:ranked.length,truncated:ranked.length>shown.length};
}

export function paperMindMap(graph,rootId,{maxNodes=60,depth=2}={}){
  const first=paperNeighborhood(graph,rootId,{limit:maxNodes-1});
  if(!first.nodes.length)return first;
  if(first.nodes[0].type==='topic')return first;
  const nodes=[first.nodes[0]],edges=[],visited=new Set([rootId]),queue=[[rootId,0]];let truncated=false;
  for(let i=0;i<queue.length;i++){
    const[parent,level]=queue[i];if(level>=depth)continue;
    for(const {node,edge} of rankPaperConnections(graph,parent)){
      if(visited.has(node.id))continue;
      if(visited.size>=maxNodes){truncated=true;continue;}
      visited.add(node.id);nodes.push(node);queue.push([node.id,level+1]);edges.push({...edge,source:parent,target:node.id});
    }
  }
  return {nodes,edges,truncated};
}

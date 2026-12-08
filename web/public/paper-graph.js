import { renderPaperRelation, paperRelationSummary } from './paper-relations-view.js?v=2';
import {researchPageLink} from './research-page-link.js?v=1';
import { filterPaperGraph, paperMindMap, paperNeighborhood, rankPaperConnections } from './paper-graph-model.js?v=0.26.0-insights-1';
import { createResearchWorkbench } from './research-workbench.js?v=8';
let active;
const labels = {'public-tag':'Public tag','private-tag':'Private tag','shared-tag':'Shared tag',keyword:'Insight keyword',insight:'Insight'};
function el(tag,cls='',text){const node=document.createElement(tag);node.className=cls;if(text!==undefined)node.textContent=text;return node;}
function button(text,label,action){const node=el('button','button ghost',text);node.type='button';node.title=label;node.setAttribute('aria-label',label);node.addEventListener('click',action);return node;}
export function closePaperGraph(){const previous=active;if(!previous)return;active=null;previous.onBeforeClose?.();previous.research?.destroy();clearTimeout(previous.searchTimer);previous.resize?.disconnect();previous.theme?.disconnect();previous.cy?.destroy();if(previous.dialog instanceof HTMLDialogElement)previous.dialog.close();previous.dialog.remove();previous.onClose?.();previous.opener?.focus();}
export function isPaperGraphOpen(){return Boolean(active);}
export function canLeavePaperGraph(){return active?.research?.canLeave()??true;}

export async function openPaperGraph({loadGraph,openPaper,paperIds,selectedId,onActivity,mount,onOpen,onBeforeClose,onClose,research,startInvestigation=false,onWorkflowChange}){
  closePaperGraph();const context={opener:document.activeElement,onBeforeClose,onClose,trail:[],drawVersion:0};active=context;
  const dialog=context.dialog=el(mount?'div':'dialog',`graph-dialog${mount?' graph-embedded':''}`);dialog.setAttribute('aria-labelledby','graph-title');
  if(mount){dialog.setAttribute('role','region');dialog.tabIndex=-1;}
  const shell=el('div','graph-shell'),head=el('header','graph-head'),title=el('h2','','Paper connections');title.id='graph-title';
  const requestClose=()=>{if(context.research&&!context.research.canLeave())return;closePaperGraph();};
  const reload=button('Refresh','Refresh paper connections',()=>load());head.append(title,button('×','Close paper connections',requestClose));
  const toolbar=el('div','graph-toolbar');
  const options=el('details','graph-options'),optionsBody=el('div','graph-option-fields');options.append(el('summary','','Options'),optionsBody);
  const field=(text,input,cls='',target=toolbar)=>{const label=el('label',cls,text);label.append(input);target.append(label);return input;};
  const select=(id,options)=>{const input=el('select');input.id=id;for(const[value,text]of options){const option=el('option','',text);option.value=value;input.append(option);}return input;};
  const mode=field('View',select('graph-mode',[['related','Related papers'],['network','Local network'],['mindmap','Mind map'],['overview','Library map']]),'',optionsBody);
  const root=field('Starting paper or topic',select('graph-root',[]),'graph-root-field');
  const kind=field('Match using',select('graph-link-kind',[['all','Insight text and topics'],['tags','Tags only'],['keywords','Insight text only']]),'',optionsBody);
  const search=el('input');search.id='graph-search';search.type='search';search.placeholder='Search related papers';search.maxLength=160;field('Search',search,'graph-search');
  const scope=field('Scope',select('graph-scope',[['current','Current library view'],['all','Whole library']]),'',optionsBody);
  const limit=field('Results',select('graph-limit',[['10','10'],['20','20'],['40','40']]),'',optionsBody);limit.value='10';
  const sort=field('Order',select('graph-sort',[['relevance','Most related'],['newest','Newest first']]),'',optionsBody);
  const back=button('← Back','Back to previous connection center',()=>{const id=context.trail.pop();if(id){root.value=id;context.rootId=id;context.selected=null;draw();}});back.hidden=true;toolbar.append(back);
  const showDetails=button('Details','Show selected connection details',()=>inspect(context.selected||(mode.value==='overview'?context.display?.nodes[0]?.id:root.value)));showDetails.hidden=true;
  const zoom=el('div','graph-zoom');zoom.append(button('Fit','Fit graph to screen',()=>context.cy?.fit(undefined,35)),button('+','Zoom graph in',()=>context.cy?.zoom(context.cy.zoom()*1.3)),button('−','Zoom graph out',()=>context.cy?.zoom(context.cy.zoom()/1.3)),showDetails);optionsBody.append(reload);toolbar.append(options,zoom);
  const about=el('details','graph-about'),aboutText=el('p');about.append(el('summary','','About these connections'),aboutText);options.append(about);
  const caption=el('p','graph-caption','Loading relationships…');caption.setAttribute('role','status');caption.setAttribute('aria-live','polite');
  const workspace=el('div','graph-workspace'),canvas=el('div','graph-canvas');canvas.setAttribute('aria-label','Related papers and relationship graph');
  const inspector=el('aside','graph-inspector');inspector.hidden=true;inspector.setAttribute('aria-label','Selected paper and connection reasons');
  workspace.append(canvas,inspector);shell.append(head,toolbar,caption,workspace);dialog.append(shell);
  const workflow=research?button('Advanced investigation','Advanced investigation tools',switchWorkflow):null;
  if(workflow){workflow.classList.add('graph-workflow-toggle');optionsBody.prepend(workflow);}
  async function switchWorkflow(){
    if(context.investigating){
      if(!context.research.canLeave())return;
      context.research.destroy();context.research=null;context.investigating=false;
      toolbar.dataset.workflow='connections';workspace.classList.remove('graph-investigating');canvas.classList.remove('graph-research-view');
      title.textContent='Paper connections';workflow.textContent='Advanced investigation';workflow.setAttribute('aria-label','Advanced investigation tools');onWorkflowChange?.(false);await draw();
      optionsBody.prepend(workflow);caption.hidden=false;options.open=true;
    }else{
      context.investigating=true;context.drawVersion++;context.cy?.destroy();context.cy=null;hideInspector();
      toolbar.dataset.workflow='investigation';workspace.classList.add('graph-investigating');canvas.classList.remove('graph-results-view');canvas.classList.add('graph-research-view');
      title.textContent='Research questions';caption.textContent='Private question → comparison → evidence → working answer';caption.hidden=true;
      workflow.textContent='← Papers';head.insertBefore(workflow,head.lastElementChild);workflow.setAttribute('aria-label','Return to related papers');onWorkflowChange?.(true);
      context.research=createResearchWorkbench({host:canvas,api:research.api,openPaper,initialPaperIds:research.initialPaperIds??(selectedId?[selectedId]:[])});
    }
  }
  if(mount){mount.append(dialog);onOpen?.();dialog.focus({preventScroll:true});}else{document.body.append(dialog);dialog.showModal();}
  const colors=()=>{const css=getComputedStyle(document.documentElement);return{name:css.getPropertyValue('--text').trim(),muted:css.getPropertyValue('--text-muted').trim(),line:css.getPropertyValue('--border-strong').trim(),surface:css.getPropertyValue('--surface-raised').trim(),accent:css.getPropertyValue('--accent').trim()};};
  function reasons(container,items){
    const group=el('div','graph-reasons');
    for(const reason of items.slice(0,6))group.append(el('span','graph-reason',`${labels[reason.kind]||'Topic'}: ${reason.label}${reason.terms?.length?' · '+reason.terms.slice(0,2).join(', '):''}`));
    if(items.length>6)group.append(el('span','graph-reason',`+${items.length-6} more shared topics`));container.append(group);
  }
  function explain(container,edge){renderPaperRelation(container,edge,{papers:context.data.nodes,openPaper:id=>{closePaperGraph();openPaper(id);}});}
  function researchPair(id) {
    if (!research) return null;
    const ids = [...new Set([root.value, id].filter(value => context.filtered.nodes.some(paper => paper.id === value)))];
    const link = el('a', 'button primary', ids.length === 2 ? 'Use both in research ↗' : 'Use in research ↗');
    link.href = researchPageLink(ids); link.target = '_blank'; link.rel = 'noopener';
    link.title = 'Open an unsaved research map with these papers. No evidence or conclusions are added automatically.';
    return link;
  }
  function navigate(id){
    if(root.value!==id){if(root.value)context.trail.push(root.value);root.value=id;context.rootId=id;}
    search.value='';if(mode.value==='overview')mode.value='network';context.selected=null;draw();
  }
  function hideInspector(){if(inspector.contains(document.activeElement))showDetails.focus({preventScroll:true});inspector.hidden=true;workspace.classList.remove('graph-inspecting');context.cy?.resize();}
  function revealInspector(){inspector.hidden=false;workspace.classList.add('graph-inspecting');context.cy?.resize();}
  function addNodePicker(){
    const picker=el('select','graph-node-list');picker.setAttribute('aria-label','Select a graph paper or topic');
    const placeholder=el('option','','Select a paper or topic…');placeholder.value='';picker.append(placeholder);
    for(const node of context.display.nodes){const option=el('option','',node.title);option.value=node.id;picker.append(option);}if(context.selected)picker.value=context.selected;
    picker.addEventListener('change',()=>selectNode(picker.value));inspector.append(picker);
  }
  function inspect(id){
    const node=context.display?.nodes.find(node=>node.id===id)||context.filtered?.nodes.find(node=>node.id===id);if(!node)return;
    context.selected=id;revealInspector();inspector.replaceChildren(button('×','Close connection details',hideInspector),el('h3','',node.title));
    if(node.type==='paper'){
      inspector.append(el('p','graph-byline',[node.authors,node.year].filter(Boolean).join(' · ')));
      const actions=el('div','graph-actions');actions.append(button('Open paper','Open this paper in the library',()=>{closePaperGraph();openPaper(id);}));
      if(id!==root.value)actions.append(button('Explore from here','Explore connections from '+node.title,()=>navigate(id)));
      const pairAction=researchPair(id);if(pairAction)actions.append(pairAction);inspector.append(actions);
      const fromRoot=context.neighborhood?.results.find(item=>item.node.id===id);
      if(fromRoot){inspector.append(el('h4','','Shared with your starting paper'));explain(inspector,fromRoot.edge);}
      inspector.append(el('p','muted',node.insight?.status==='current'?'Current saved insights are available for comparison.':`Insight content: ${node.insight?.status??'missing'}. Topic matches remain available.`));
      const topics=context.filtered.topics.filter(topic=>node.topicIds.includes(topic.id));
      if(topics.length){inspector.append(el('h4','','Explore a topic'));const list=el('div','graph-topic-list');for(const topic of topics.slice(0,12))list.append(topic.paperIds.length>1?button(`${topic.label} (${topic.paperIds.length})`,`${labels[topic.kind]}: ${topic.label}`,()=>navigate('topic:'+topic.id)):el('span','graph-reason',`${topic.label} (1)`));inspector.append(list);}
    }else inspector.append(el('p','','Papers sharing this topic in your library. Choose a paper to explore its other connections.'));
    const related=rankPaperConnections(context.filtered,id);
    const more=el('details','graph-related-more');more.append(el('summary','',`${related.length} related papers`));const neighbors=el('div','graph-neighbors');
    for(const {node:other,edge} of related.slice(0,8)){
      const item=button(other.title,'Inspect '+other.title,()=>selectNode(other.id));reasons(item,edge.reasons);neighbors.append(item);
    }
      if(!related.length)neighbors.append(el('p','muted','No matching insights or shared topics in this scope. Try the whole library or generate current insights for more papers.'));
    more.append(neighbors);inspector.append(more);if(mode.value!=='related')addNodePicker();
  }
  function selectNode(id){
    context.cy?.elements().removeClass('focused');const node=context.cy?.getElementById(id);
    if(node?.length){node.addClass('focused');context.cy.center(node);}inspect(id);
    for(const card of canvas.querySelectorAll('.graph-result'))card.classList.toggle('selected',card.dataset.paperId===id);
  }
  function chooseRoot(){
    const previous=root.value;root.replaceChildren();
    for(const[groupName,options]of [['Papers',context.filtered.nodes.map(n=>[n.id,n.title])],['Topics',context.filtered.topics.filter(t=>t.paperIds.length>1).map(t=>['topic:'+t.id,`${t.label} (${t.paperIds.length})`])]]){
      const group=el('optgroup');group.label=groupName;for(const[value,text]of options){const option=el('option','',text);option.value=value;group.append(option);}root.append(group);
    }
    const exists=id=>[...root.options].some(option=>option.value===id);
    if(exists(previous))root.value=previous;
    else if(exists(selectedId))root.value=selectedId;
    else {const paper=context.filtered.nodes.find(node=>node.insight?.status==='current'&&Object.keys(node.insight.fields).length)||context.filtered.nodes[0];if(paper)root.value=paper.id;}
    context.rootId=root.value;
  }
  function renderResults(){
    canvas.classList.add('graph-results-view');
    const seed=context.neighborhood.nodes[0];
    if(seed){const intro=el('section','graph-starting-paper');intro.append(el('p','eyebrow',seed.type==='topic'?'Exploring a topic':'Starting paper'),el('h3','',seed.title),el('p','', 'Open a result to compare sources, then read it or use the pair in your research. Connections show similarity, not citations or agreement.'));canvas.append(intro);}
    if(!context.neighborhood.total){
      const empty=el('div','graph-results-empty');empty.append(el('h3','','No related papers in this view'),el('p','',search.value?'Try a different title, author, year or shared topic.':'Choose another starting paper or topic, or broaden the scope to your whole library.'));
      if(search.value)empty.append(button('Clear search','Clear connection search',()=>{search.value='';draw();}));
      if(scope.value==='current')empty.append(button('Search whole library','Show connections across the whole library',()=>{scope.value='all';draw();}));canvas.append(empty);return;
    }
    const list=el('ol','graph-results');
    for(const {node,edge} of context.neighborhood.results){
      const item=el('li','graph-result');item.dataset.paperId=node.id;
      const disclosure=el('details','graph-result-details'),summary=el('summary');
      summary.append(el('span','graph-result-title',node.title),el('span','graph-result-hint',[node.year,paperRelationSummary(edge)].filter(Boolean).join(' · ')));
      const body=el('div','graph-result-body');body.append(el('p','graph-byline',[node.authors,node.year].filter(Boolean).join(' · ')));explain(body,edge);
      const actions=el('div','graph-actions');actions.append(button('Open paper','Open '+node.title+' in the library',()=>{closePaperGraph();openPaper(node.id);}),button('Explore from here','Explore connections from '+node.title,()=>navigate(node.id)));const pairAction=researchPair(node.id);if(pairAction)actions.append(pairAction);body.prepend(actions);disclosure.append(summary,body);
      disclosure.addEventListener('toggle',()=>{if(disclosure.open)for(const other of list.querySelectorAll('.graph-result-details[open]'))if(other!==disclosure)other.open=false;});
      item.append(disclosure);list.append(item);
    }
    canvas.append(list);
    if(context.neighborhood.truncated&&limit.value!=='40')canvas.append(button('Show more','Show more related papers',()=>{limit.value=limit.value==='10'?'20':'40';draw();}));
  }
  function graphStyle(){const p=colors();return [
    {selector:'node',style:{label:'data(label)',color:p.name,'font-family':'Arial, sans-serif','font-size':11,'text-valign':'bottom','text-margin-y':7,'text-wrap':'ellipsis','text-max-width':155,'background-color':p.muted,'border-color':p.surface,'border-width':2,width:18,height:18}},
    {selector:'node[type="topic"], node.seed',style:{'background-color':p.accent,width:28,height:28}},
    {selector:'node.focused',style:{'background-color':p.accent,'border-width':4}},
    {selector:'node.mindmap-node',style:{shape:'round-rectangle',width:180,height:58,'background-color':p.surface,'border-color':p.line,'border-width':1,'text-valign':'center','text-margin-y':0,'text-wrap':'wrap','text-max-width':160,'font-size':12}},
    {selector:'node.mindmap-node.seed',style:{'border-color':p.accent,'border-width':3}},
    {selector:'edge',style:{width:'data(weight)','line-color':p.line,opacity:.65,'curve-style':'bezier'}},
    {selector:'edge:selected',style:{'line-color':p.accent,opacity:1,width:3}}
  ];}
  async function draw(){
    if(!context.data||active!==context||context.investigating)return;
    const version=++context.drawVersion;
    context.filtered=filterPaperGraph(context.data,{paperIds:scope.value==='current'?paperIds:undefined,kind:kind.value,includeEdges:false});chooseRoot();
    const count=Number(limit.value),tree=mode.value==='mindmap',list=mode.value==='related',overview=mode.value==='overview';
    context.neighborhood=paperNeighborhood(context.filtered,root.value,{limit:count,search:search.value,sort:sort.value});
    if(overview){
      const graph=filterPaperGraph(context.filtered,{search:search.value}),degrees=new Map();for(const edge of graph.edges)for(const id of [edge.source,edge.target])degrees.set(id,(degrees.get(id)||0)+edge.score);
      const nodes=[...graph.nodes].sort((a,b)=>(degrees.get(b.id)||0)-(degrees.get(a.id)||0)||a.id.localeCompare(b.id)).slice(0,count),ids=new Set(nodes.map(n=>n.id));
      context.display={nodes,edges:graph.edges.filter(edge=>ids.has(edge.source)&&ids.has(edge.target)),truncated:nodes.length<graph.nodes.length,total:graph.nodes.length};
    }else if(tree&&!search.value)context.display=paperMindMap(context.filtered,root.value,{maxNodes:count+1});
    else context.display=context.neighborhood;
    root.disabled=overview;sort.disabled=overview||tree;zoom.hidden=list;showDetails.hidden=list;back.hidden=!context.trail.length;
    context.cy?.destroy();context.cy=null;canvas.replaceChildren();canvas.classList.remove('graph-results-view');
    const visibleCount=context.display.nodes.filter(n=>n.type==='paper').length;
    const basis=kind.value==='tags'?'Shared tags':kind.value==='keywords'?'Saved insight text':'Saved insight text and shared topics';
    caption.textContent=list?`${context.neighborhood.results.length} of ${context.neighborhood.total} related papers · ${basis}`:`${visibleCount} papers · ${context.display.edges.length} connections · ${basis}`;
    if(context.data.meta.truncated)caption.textContent+=` · Limited to ${context.data.nodes.length} of ${context.data.meta.totalPapers} papers`;
    aboutText.textContent=`Similarity compares saved insight content within the same fields. Research problem (25%), method (30%) and results (16%) carry most of the content score; contributions, limitations, takeaways and overview supply the rest. Qualifying content matches rank ahead of topic-only links; within those groups, default ranking weights insight content 85% and shared topics 15%. Missing, outdated or restricted insights fall back to topic matches. ${context.data.meta.currentInsights??0} of ${context.data.nodes.length} papers have current permitted insights. Matching uses local text overlap, not semantic embeddings or verified citations; similar text can describe opposing findings. ${context.data.meta.insightsIncluded?'Inspect matching excerpts to check the relationship.':'Insights are unavailable for this account.'}${context.data.meta.truncated?' Open connections from a selected paper to prioritize its matches in a large library.':''}`;
    inspector.replaceChildren();hideInspector();
    if(!context.display.nodes.length){canvas.append(el('div','graph-empty','No papers in this scope. Try the whole library.'));return;}
    if(!context.display.nodes.some(n=>n.id===context.selected))context.selected=null;
    showDetails.disabled=!context.display.nodes.length;
    if(list){renderResults();return;}
    try{
      context.cytoscape??=(await import('/vendor/cytoscape-3.34.4/cytoscape.esm.min.mjs')).default;
      if(active!==context||context.drawVersion!==version)return;
      context.cy=context.cytoscape({container:canvas,elements:[...context.display.nodes.map(node=>({classes:[tree?'mindmap-node':'',node.id===root.value?'seed':'',node.id===context.selected?'focused':''].join(' '),data:{id:node.id,label:node.label.length>58?node.label.slice(0,55)+'…':node.label,type:node.type}})),...context.display.edges.map(edge=>({data:{...edge,weight:1+2*(edge.relevance||0)}}))],layout:{name:'preset'},minZoom:.12,maxZoom:3,wheelSensitivity:.3,pixelRatio:Math.min(window.devicePixelRatio||1,2),style:graphStyle()});
      context.cy.on('tap','node',event=>selectNode(event.target.id()));
      context.cy.on('tap','edge',event=>{revealInspector();inspector.replaceChildren(button('×','Close connection details',hideInspector),el('h3','','Why these papers connect'));explain(inspector,event.target.data());for(const id of [event.target.data('source'),event.target.data('target')]){const node=context.display.nodes.find(n=>n.id===id);if(node)inspector.append(button(node.title,'Inspect '+node.title,()=>selectNode(id)));}addNodePicker();});
      // Stable, bounded layouts keep the seed obvious and avoid a random force-layout jump on each filter.
      context.cy.layout(tree?{name:'breadthfirst',directed:true,roots:context.cy.getElementById(root.value),spacingFactor:1.5,padding:30,animate:false}:{name:'concentric',concentric:node=>node.id()===root.value?2:1,levelWidth:()=>1,minNodeSpacing:90,padding:35,animate:false}).run();
    }catch(error){if(active===context&&context.drawVersion===version){caption.textContent='The graph could not load. Related papers are still available.';canvas.append(button('Show related papers','Switch to related-paper list',()=>{mode.value='related';draw();}));}}
  }
  root.addEventListener('change',()=>{if(context.rootId&&context.rootId!==root.value)context.trail.push(context.rootId);context.selected=null;context.rootId=root.value;search.value='';draw();});
  for(const input of [mode,kind,scope,limit,sort])input.addEventListener('change',()=>{context.selected=null;draw();});
  search.addEventListener('input',()=>{clearTimeout(context.searchTimer);context.searchTimer=setTimeout(()=>{context.selected=null;draw();},200);});
  dialog.addEventListener('cancel',event=>{event.preventDefault();requestClose();});
  dialog.addEventListener('keydown',event=>{onActivity?.();if(event.key==='Escape'){event.preventDefault();requestClose();}event.stopPropagation();});
  dialog.addEventListener('pointerdown',()=>onActivity?.());
  context.resize=new ResizeObserver(()=>context.cy?.resize());context.resize.observe(canvas);
  context.theme=new MutationObserver(()=>context.cy?.style(graphStyle()));context.theme.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  async function load(){
    reload.disabled=true;caption.textContent='Loading relationships…';
    try{
      const data=await loadGraph();if(active!==context)return;context.data=data;
      kind.querySelector('option[value="keywords"]').disabled=!data.meta.insightsIncluded;
      if(!data.meta.insightsIncluded&&kind.value==='keywords')kind.value='all';
      await draw();
    }catch(error){if(active===context){context.data=null;context.display=null;context.filtered=null;context.cy?.destroy();context.cy=null;canvas.replaceChildren();caption.textContent='Could not load paper connections. Use Refresh to retry.';inspector.replaceChildren(el('p','muted',error.message));}}
    finally{if(active===context)reload.disabled=false;}
  }
  await load();
  if(startInvestigation&&workflow&&active===context)await switchWorkflow();
}

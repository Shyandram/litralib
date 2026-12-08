import { communityIcon } from './community-icons.js?v=0.26.0-discussion-2';

const drafts = new Map();
const node = (tag, className, text) => { const item=document.createElement(tag);if(className)item.className=className;if(text!==undefined)item.textContent=text;return item; };
const action = (text, run) => { const item=node('button','community-action',text);item.type='button';item.addEventListener('click',run);return item; };
function iconAction(icon, label, run, text = '') {
  const button=action('',run);button.title=label;button.setAttribute('aria-label',label);button.classList.add(text?'community-labeled-action':'community-icon-action');button.append(communityIcon(icon));
  if(text)button.append(node('span','',text));return button;
}

// A quoted passage on a comment: the quote in an accent-bordered block with its page. `currentDocument()` gives
// the open document ({ source, fingerprint }) so a passage quoted on another version or copy says so;
// `onShowPassage(anchor)` moves the open reader to its page.
function quoteBlock(anchor, { currentDocument, onShowPassage } = {}) {
  if (anchor.restricted) return node('p','community-quote-note',`Quotes a passage on p.${anchor.page} of a copy you cannot open.`);
  const block=node('blockquote','community-quote'), head=node('div','community-quote-head');
  const open=currentDocument?.(), elsewhere=open && (open.source!==anchor.source || open.fingerprint!==anchor.fingerprint);
  const where=!elsewhere?'':anchor.source===open.source?'Earlier version of this PDF':anchor.source==='pdf'?'In the uploaded PDF':'In the online copy';
  if(onShowPassage){const page=action(`p.${anchor.page}`,()=>onShowPassage(anchor));page.classList.add('community-quote-page');page.setAttribute('aria-label',`Show page ${anchor.page}${where?` (${where.toLowerCase()})`:''}`);head.append(page);}
  else head.append(node('span','community-quote-page',`p.${anchor.page}`));
  if(where)head.append(node('span','community-quote-version',where));
  block.append(head,node('p','',anchor.quote));return block;
}

// A comment body with its @mentions marked; a mention of the viewer stands out.
function commentBody(text, mentions = []) {
  const body=node('p','community-comment-body');
  const names=[...new Set(mentions.map(item=>item.name))].sort((a,b)=>b.length-a.length);
  if(!names.length){body.textContent=text;return body;}
  const you=new Set(mentions.filter(item=>item.isYou).map(item=>item.name));
  const pattern=new RegExp(`@(${names.map(name=>name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|')})`,'g');
  let last=0;
  for(const match of text.matchAll(pattern)){
    body.append(text.slice(last,match.index),node('span',`community-mention${you.has(match[1])?' community-mention-you':''}`,match[0]));
    last=match.index+match[0].length;
  }
  body.append(text.slice(last));return body;
}
// The people a comment mentions: those in this discussion whose "@Name" is still in the text.
const mentionedRefs=(body,people=[])=>people.filter(person=>body.includes(`@${person.name}`)).map(person=>person.ref);

export function communitySection({ paper, identity, api, currentDocument, onShowPassage, onPosted }) {
  const section=node('details','detail-block folded-detail community-block');
  const heading=node('summary','community-heading');heading.setAttribute('aria-label','Community discussion');heading.append(communityIcon('discussion'),node('span','','Discussion'),communityIcon('chevron'));section.append(heading);
  const tabs=node('div','community-tabs');tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','Discussion topic');
  const panel=node('div','community-panel');panel.id=`community-${paper.id}`;panel.setAttribute('role','tabpanel');
  const buttons=new Map();let target='paper', data, sequence=0, writing=false, editing, replying, loaded=false, quoting=null, reveal='';
  for(const [kind,label] of [['paper','Paper'],...(paper.slides?[['slides','Uploaded slides']]:[])]) {
    const tab=action('',()=>switchTarget(kind));tab.append(communityIcon(kind),node('span','',kind==='slides'?'Slides':label));tab.setAttribute('aria-label',label);tab.title=label;tab.setAttribute('role','tab');tab.setAttribute('aria-controls',panel.id);tab.id=`${panel.id}-${kind}`;tab.dataset.target=kind;buttons.set(kind,tab);tabs.append(tab);
  }
  tabs.hidden=buttons.size<2;
  if(tabs.hidden){panel.setAttribute('role','region');panel.setAttribute('aria-label','Paper discussion');}
  tabs.addEventListener('keydown',event=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)||writing)return;
    event.preventDefault();const keys=[...buttons.keys()],index=keys.indexOf(target);
    const next=event.key==='Home'?keys[0]:event.key==='End'?keys.at(-1):keys[(index+(event.key==='ArrowLeft'?-1:1)+keys.length)%keys.length];
    switchTarget(next);buttons.get(next).focus();
  });
  const tools=node('div','community-tools'), count=node('span','muted'), refresh=iconAction('refresh','Refresh',()=>load());tools.append(count,refresh);
  const status=node('p','community-status');status.setAttribute('role','status');
  const earlier=action('Load earlier comments',()=>load(true));earlier.hidden=true;
  const list=node('ol','community-list');list.setAttribute('aria-label','Community comments');
  const empty=node('p','community-empty');
  const form=node('form','community-form'), label=node('label','','Add a comment');
  const input=node('textarea');input.rows=2;input.maxLength=2000;input.required=true;input.id=`${panel.id}-message`;label.htmlFor=input.id;label.classList.add('sr-only');input.setAttribute('aria-label','Community comment');input.placeholder='Write a comment…';
  const context=node('div','community-compose-context');context.hidden=true;
  const composeActions=node('div','community-compose-actions');
  const post=node('button','button primary community-send');post.type='submit';
  const cancel=action('Cancel',()=>{if(!editing)drafts.set(key(),{body:input.value});quoting=null;resetComposer();});cancel.hidden=true;composeActions.append(post,cancel);
  // Typing "@" suggests people who already commented in this discussion (nobody else, by the owner's choice).
  const suggestions=node('div','community-mentions');suggestions.id=`${panel.id}-mentions`;suggestions.setAttribute('role','listbox');suggestions.setAttribute('aria-label','People in this discussion');suggestions.hidden=true;
  input.setAttribute('aria-controls',suggestions.id);input.setAttribute('aria-autocomplete','list');
  let mentionMatch=null, mentionIndex=0;
  function mentionToken(){const before=input.value.slice(0,input.selectionStart);const match=before.match(/(?:^|\s)@([^@\n]{0,40})$/);return match?{query:match[1].toLowerCase(),start:before.length-match[1].length-1,end:input.selectionStart}:null;}
  function closeMentions(){suggestions.hidden=true;suggestions.replaceChildren();mentionMatch=null;input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');}
  function choose(person){
    if(!mentionMatch)return;const text=`@${person.name} `;
    input.setRangeText(text,mentionMatch.start,mentionMatch.end,'end');closeMentions();input.dispatchEvent(new Event('input'));input.focus();
  }
  function showMentions(){
    const token=data?.canComment&&data.people?.length?mentionToken():null;
    const matches=token?data.people.filter(person=>person.name.toLowerCase().includes(token.query)).slice(0,6):[];
    if(!matches.length){closeMentions();return;}
    mentionMatch={...token,matches};mentionIndex=Math.min(mentionIndex,matches.length-1);suggestions.replaceChildren();
    matches.forEach((person,index)=>{
      const option=node('button','community-mention-option',person.name);option.type='button';option.id=`${suggestions.id}-${index}`;option.setAttribute('role','option');option.setAttribute('aria-selected',String(index===mentionIndex));option.tabIndex=-1;
      option.addEventListener('pointerdown',event=>event.preventDefault());option.addEventListener('click',()=>choose(person));suggestions.append(option);
    });
    suggestions.hidden=false;input.setAttribute('aria-expanded','true');input.setAttribute('aria-activedescendant',`${suggestions.id}-${mentionIndex}`);
  }
  input.addEventListener('input',()=>{mentionIndex=0;showMentions();});
  input.addEventListener('blur',()=>setTimeout(closeMentions,120));
  input.addEventListener('keydown',event=>{
    if(!mentionMatch)return;
    if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();mentionIndex=(mentionIndex+(event.key==='ArrowDown'?1:-1)+mentionMatch.matches.length)%mentionMatch.matches.length;showMentions();}
    else if(event.key==='Enter'&&!event.ctrlKey&&!event.metaKey||event.key==='Tab'){event.preventDefault();choose(mentionMatch.matches[mentionIndex]);}
    else if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeMentions();}
  });
  form.append(label,context,input,suggestions,composeActions);
  const readOnly=node('p','muted','Visitors can read paper discussions. Sign in with a member account to comment.');readOnly.hidden=true;
  panel.append(tools,status,earlier,list,empty,form,readOnly);section.append(tabs,panel);
  const key=()=>`${identity.accountId}:${paper.id}:${target}:${data?.version || ''}`;
  const saveDraft=()=>{if(!editing){if(drafts.size>100)drafts.delete(drafts.keys().next().value);drafts.set(key(),{body:input.value,replyTo:replying});}};
  input.addEventListener('input',saveDraft);
  input.addEventListener('input',()=>{post.disabled=writing || !input.value.trim();});
  input.addEventListener('keydown',event=>{if((event.ctrlKey||event.metaKey)&&event.key==='Enter'){event.preventDefault();if(!post.disabled)form.requestSubmit();}});
  function syncPost() {const name=editing?'Save changes':replying?'Post reply':'Post comment';post.replaceChildren(communityIcon(editing?'check':'send'));post.setAttribute('aria-label',name);post.title=`${name} (Ctrl/⌘ Enter)`;post.disabled=writing || !input.value.trim();}
  function setBusy(value) {writing=value;for(const item of [input,cancel,refresh,earlier,...buttons.values()])item.disabled=value;syncPost();}
  function syncTabs() {for(const [kind,tab] of buttons){tab.setAttribute('aria-selected',String(kind===target));tab.tabIndex=kind===target?0:-1;}if(!tabs.hidden)panel.setAttribute('aria-labelledby',buttons.get(target).id);}
  function resetComposer() {
    const draft=drafts.get(key());editing=undefined;replying=draft?.replyTo;
    if(replying)quoting=null;
    context.replaceChildren();context.hidden=!replying && !quoting;
    if(replying)context.append(node('strong','',`Replying to ${replying.author.name}`),node('p','',replying.body.slice(0,160)));
    else if(quoting){const remove=action('Remove quote',()=>{quoting=null;resetComposer();});remove.classList.add('community-quote-remove');context.append(quoteBlock(quoting,{currentDocument}),remove);}
    label.textContent=replying?'Add a reply':quoting?'Comment on this passage':'Add a comment';label.classList.add('sr-only');cancel.hidden=!replying && !quoting;input.value=draft?.body || '';syncPost();
  }
  function edit(item) {if(writing)return;editing=item;replying=undefined;label.textContent='Edit your comment';label.classList.remove('sr-only');input.value=item.body;syncPost();context.hidden=true;cancel.hidden=false;input.focus();}
  function reply(item) {if(writing)return;editing=undefined;replying=item;input.value=drafts.get(key())?.body || '';saveDraft();resetComposer();input.focus();}
  function draw() {
    count.textContent=data.total?`${data.total} ${data.total===1?'comment':'comments'}`:'';
    list.replaceChildren();earlier.hidden=!data.nextBefore;
    empty.textContent=data.canComment?'Start the conversation.':'No comments yet.';empty.hidden=data.comments.length>0;
    form.hidden=!data.canComment;readOnly.hidden=data.canComment;
    for(const item of data.comments) {
      const row=node('li','community-comment');row.dataset.commentId=item.id;
      const header=node('div','community-comment-head'), author=node('strong','',`${item.author.name}${item.author.isYou?' · You':''}`), date=node('time','',new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(new Date(item.createdAt)));date.dateTime=item.createdAt;date.title=item.createdAt;
      header.append(author,date);row.append(header);
      if(item.replyTo) row.append(node('p','community-reply-to',`↳ ${item.replyTo.author}${item.replyTo.excerpt?': '+item.replyTo.excerpt:''}`));
      if(item.anchor) row.append(quoteBlock(item.anchor,{currentDocument,onShowPassage}));
      row.append(item.deleted?node('p','community-comment-body','This comment was removed.'):commentBody(item.body,item.mentions));
      const actions=node('div','community-comment-actions');
      if(!item.deleted && data.canComment) actions.append(iconAction('reply','Reply',()=>reply(item),'Reply'));
      if(item.permissions.canEdit || item.permissions.canDelete) {
        const more=node('details','community-comment-more'), toggle=node('summary','community-icon-action');toggle.title='Comment actions';toggle.setAttribute('aria-label','Comment actions');toggle.append(communityIcon('more'));
        const menu=node('div','community-comment-menu');
        if(item.permissions.canEdit)menu.append(iconAction('edit','Edit',()=>{more.open=false;edit(item);},'Edit'));
        if(item.permissions.canDelete)menu.append(iconAction('remove','Delete',()=>{
          more.open=false;actions.replaceChildren(node('span','','Remove this comment?'),action('Confirm delete',()=>remove(item)),action('Cancel',draw));
        },'Delete'));
        more.append(toggle,menu);actions.append(more);
      }
      if(!item.deleted && item.updatedAt!==item.createdAt) actions.append(node('span','muted','Edited'));
      row.append(actions);list.append(row);
    }
  }
  async function load(append=false) {
    if(writing)return;
    const request=++sequence, selected=target, previous=data;
    status.textContent='Loading comments…';refresh.disabled=earlier.disabled=true;
    try {
      const endpoint=`/api/papers/${paper.id}/${selected==='slides'?'slides/':''}comments`;
      const response=await api(endpoint+(append&&previous?.nextBefore?'?before='+encodeURIComponent(previous.nextBefore):''));
      if(request!==sequence || !section.isConnected)return;
      const changed=previous && response.version!==previous.version;
      if(changed) {saveDraft();input.value='';editing=replying=undefined;}
      data={...response,comments:append&&!changed?[...response.comments,...previous.comments.filter(item=>!response.comments.some(next=>next.id===item.id))]:response.comments};loaded=true;draw();
      if(!editing&&!replying){resetComposer();if(quoting&&!form.hidden)input.focus();}
      status.textContent=changed?'The uploaded slides changed. This discussion is for the latest upload.':'';
      if(reveal){const row=list.querySelector(`[data-comment-id="${CSS.escape(reveal)}"]`);reveal='';if(row){row.classList.add('community-comment-focus');row.scrollIntoView({block:'nearest'});setTimeout(()=>row.classList.remove('community-comment-focus'),2400);}}
    } catch(error) {if(request===sequence&&section.isConnected)status.textContent=error.message;}
    finally {if(request===sequence){refresh.disabled=earlier.disabled=false;}}
  }
  function switchTarget(next) {
    if(!buttons.has(next)||writing)return;
    if(target!==next){saveDraft();target=next;data=undefined;loaded=false;editing=replying=undefined;input.value='';list.replaceChildren();count.textContent='';earlier.hidden=true;form.hidden=true;readOnly.hidden=true;empty.hidden=true;}
    syncTabs();if(section.open)void load();
  }
  async function remove(item) {
    if(writing)return;setBusy(true);status.textContent='Removing comment…';
    try {await api(`/api/papers/${paper.id}/${target==='slides'?'slides/':''}comments/${item.id}`,{method:'DELETE',body:{version:data.version,updatedAt:item.updatedAt}});if(editing?.id===item.id)resetComposer();setBusy(false);await load();}
    catch(error){status.textContent=error.message;setBusy(false);}
  }
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(writing||!data?.canComment)return;
    const body=input.value.trim();if(!body)return;closeMentions();
    setBusy(true);status.textContent=editing?'Saving changes…':'Posting comment…';
    try {
      await api(`/api/papers/${paper.id}/${target==='slides'?'slides/':''}comments${editing?'/'+editing.id:''}`,{method:editing?'PATCH':'POST',body:{body,version:data.version,mentions:mentionedRefs(body,data.people),...(editing?{updatedAt:editing.updatedAt}:{parentId:replying?.id || '',...(quoting&&!replying?{anchor:quoting}:{})})}});
      const quoted=Boolean(quoting&&!editing&&!replying);
      drafts.delete(key());quoting=null;resetComposer();setBusy(false);await load();if(quoted)onPosted?.();
    } catch(error){status.textContent=error.message;setBusy(false);}
  });
  section.addEventListener('toggle',()=>{if(section.open&&!loaded)void load();});
  section.addEventListener('open-community',event=>{section.open=true;reveal=event.detail?.commentId || '';const next=event.detail?.target || 'paper';if(loaded&&next===target&&reveal)void load();else switchTarget(next);});
  // A passage selected in the reader: start a new paper comment that quotes it.
  section.addEventListener('quote-community',event=>{
    if(writing||!event.detail)return;section.open=true;
    if(target!=='paper')switchTarget('paper');else if(!loaded)void load();
    editing=replying=undefined;saveDraft();quoting=event.detail;resetComposer();
    form.hidden=Boolean(data&&!data.canComment);input.focus();
  });
  section.addEventListener('pointerdown',event=>{for(const menu of section.querySelectorAll('.community-comment-more[open]'))if(!menu.contains(event.target))menu.open=false;});
  section.addEventListener('keydown',event=>{if(event.key==='Escape'){const menu=section.querySelector('.community-comment-more[open]');if(menu){event.preventDefault();event.stopPropagation();menu.open=false;menu.querySelector('summary').focus();}}});
  syncTabs();syncPost();form.hidden=true;
  return section;
}

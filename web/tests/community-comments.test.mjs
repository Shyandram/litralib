import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {createPaperlibServer} from '../src/server.mjs';
import {LibraryStore} from '../src/store.mjs';
import {createSystemBackup,prepareSystemRestore} from '../src/system-backup.mjs';
import {writeCommunityComment} from '../src/community-comments.mjs';
import {paperFingerprint} from '../src/pi-paper.mjs';
import {readerTestPdf} from './fixtures/reader-pdf.mjs';

async function fixture(run) {
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'litralib-community-'));
 const app=await createPaperlibServer({dataDir:dir,pdfDir:dir+'/pdfs',password:'community-admin-password',pdfUploadEnabled:true});
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const origin=`http://127.0.0.1:${app.server.address().port}`;
 const request=async(route,cookie='',method='GET',body,headers={})=>{
  const response=await fetch(origin+route,{method,headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json',...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
  return {status:response.status,...await response.json()};
 };
 const login=async(username,password)=>{const response=await fetch(origin+'/api/session',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({username,password})});assert.equal(response.status,200);return response.headers.get('set-cookie').split(';')[0];};
 const cookies={admin:await login('admin','community-admin-password')},accounts={};
 for(const role of ['user','user-pro','editor','editor-pro','visitor']) {
  accounts[role]=await app.settingsStore.createAccount({username:'community-'+role,displayName:'Community '+role,role,password:'community-member-password'});
  cookies[role]=await login('community-'+role,'community-member-password');
 }
 const paper=await app.store.create({title:'A community paper without a PDF'}),other=await app.store.create({title:'A separate community paper'}),route=`/api/papers/${paper.id}/comments`;
 try{await run({app,dir,request,cookies,accounts,paper,other,route,origin});}
 finally{app.piService.invalidate();app.slidesService.invalidate();app.server.closeAllConnections();await new Promise(resolve=>app.server.close(resolve));await fs.rm(dir,{recursive:true,force:true});}
}

test('Community membership, ownership, moderation and reply tombstones are enforced without metadata changes',()=>fixture(async({app,request,cookies,accounts,paper,other,route})=>{
 assert.equal((await request(route)).status,401);
 assert.equal((await request(route,cookies.user,'POST',{body:'Cross origin'},{Origin:'https://attacker.test'})).status,403);
 assert.equal((await request(route,cookies.visitor)).data.canComment,false);
 assert.equal((await request(route,cookies.visitor,'POST',{body:'Visitor post'})).status,403);
 const originalUpdate=paper.updatedAt,fingerprint=paperFingerprint(paper);
 for(const role of ['admin','user','user-pro','editor','editor-pro'])assert.equal((await request(route,cookies[role],'POST',{body:`Post from ${role}`,accountId:'admin'})).status,201);
 let thread=(await request(route,cookies.user)).data;
 assert.equal(thread.total,5);const own=thread.comments.find(item=>item.body==='Post from user'),admin=thread.comments.find(item=>item.body==='Post from admin');
 assert.equal(own.author.isYou,true);assert.equal(own.author.name,'Community user');assert.equal(own.permissions.canEdit,true);assert.equal(admin.permissions.canDelete,false);
 assert.equal(paper.communityComments.find(item=>item.id===own.id).accountId,accounts.user.id);
 assert.equal((await request(route+'/'+admin.id,cookies.user,'PATCH',{body:'Not mine',updatedAt:admin.updatedAt})).status,403);
 assert.equal((await request(route+'/'+own.id,cookies.admin,'PATCH',{body:'Admin cannot edit others',updatedAt:own.updatedAt})).status,403);
 assert.equal((await request(route+'/'+own.id,cookies.user,'PATCH',{body:'Edited own comment',updatedAt:own.updatedAt})).status,200);
 assert.equal((await request(route+'/'+own.id,cookies.user,'PATCH',{body:'Stale editor',updatedAt:own.updatedAt})).status,409);
 assert.equal((await request(route,cookies.editor,'POST',{body:'A community reply',parentId:own.id})).status,201);
 assert.equal((await request(`/api/papers/${other.id}/comments`,cookies.user,'POST',{body:'Wrong paper',parentId:own.id})).status,409);
 thread=(await request(route,cookies.admin)).data;const updated=thread.comments.find(item=>item.id===own.id);
 assert.equal((await request(route+'/'+own.id,cookies.editor,'DELETE',{updatedAt:updated.updatedAt})).status,403);
 assert.equal((await request(route+'/'+own.id,cookies.admin,'DELETE',{updatedAt:updated.updatedAt})).status,200);
 thread=(await request(route,cookies.visitor)).data;
 assert.equal(thread.comments.find(item=>item.id===own.id).body,'');assert.equal(thread.comments.find(item=>item.body==='A community reply').replyTo.author,'Removed comment');
 assert.equal((await request(route,cookies.user,'POST',{body:'Reply to removed',parentId:own.id})).status,409);
 for(const body of ['', ' '.repeat(5), 'x'.repeat(2001), {fake:'text'}])assert.equal((await request(route,cookies.user,'POST',{body})).status,400);
 assert.equal(paper.updatedAt,originalUpdate);assert.equal(paperFingerprint(paper),fingerprint);
 assert.equal(Object.hasOwn((await request('/api/papers/'+paper.id,cookies.visitor)).data,'communityComments'),false);
 assert.equal(JSON.stringify(thread).includes(accounts.user.id),false);
 const prior=paper.communityComments.length;await request('/api/papers/'+paper.id,cookies.admin,'PATCH',{communityComments:[],title:paper.title});
 assert.equal(app.store.get(paper.id).communityComments.length,prior);
}));

test('Uploaded slides have a separate discussion per file version and reject stale posts and generated-slide threads',()=>fixture(async({request,cookies,paper,route,origin})=>{
 const slides=`/api/papers/${paper.id}/slides/comments`;
 assert.equal((await request(slides,cookies.user)).status,404);assert.equal((await request(`/api/papers/${paper.id}/generated-slides/comments`,cookies.user)).status,404);
 const upload=async()=>{const response=await fetch(origin+`/api/papers/${paper.id}/slides`,{method:'PUT',headers:{Origin:origin,Cookie:cookies.admin,'Content-Type':'application/pdf','X-File-Name':'uploaded.pdf'},body:readerTestPdf()});assert.equal(response.status,200);};
 await upload();assert.equal((await request(slides,cookies.visitor)).status,403);
 let thread=(await request(slides,cookies.user)).data;const version=thread.version;assert.match(version,/^[a-f0-9]{64}$/);
 assert.equal((await request(slides,cookies.user,'POST',{body:'Needs current version'})).status,409);
 const posted=await request(slides,cookies.user,'POST',{body:'Uploaded slide feedback',version});assert.equal(posted.status,201);
 assert.equal((await request(route,cookies.user)).data.total,0);assert.equal((await request(slides,cookies.user)).data.total,1);
 await upload();thread=(await request(slides,cookies.user)).data;assert.notEqual(thread.version,version);assert.equal(thread.total,0);
 assert.equal((await request(slides,cookies.user,'POST',{body:'Stale draft',version})).status,409);
 assert.equal((await request(slides+'/'+posted.data.id,cookies.user,'DELETE',{version:thread.version,updatedAt:new Date().toISOString()})).status,404);
 assert.equal((await request(slides,cookies.user,'POST',{body:'Current upload feedback',version:thread.version})).status,201);
 assert.equal((await request(`/api/papers/${paper.id}/slides`,cookies.admin,'DELETE',{})).status,200);assert.equal((await request(slides,cookies.user)).status,404);assert.equal((await request(route,cookies.user)).status,200);
}));

test('Comments survive restart/backup, serialize concurrent posts, paginate without duplicates and roll back failed writes',()=>fixture(async({app,dir,request,cookies,paper,route})=>{
 const posts=await Promise.all(Array.from({length:35},(_,i)=>request(route,cookies.user,'POST',{body:`Concurrent post ${i}`})));assert.equal(posts.filter(item=>item.status===201).length,35);
 const latest=(await request(route+'?limit=20',cookies.user)).data;assert.equal(latest.comments.length,20);assert.ok(latest.nextBefore);
 const earlier=(await request(route+'?limit=20&before='+latest.nextBefore,cookies.user)).data;assert.equal(earlier.comments.length,15);assert.equal(new Set([...earlier.comments,...latest.comments].map(item=>item.id)).size,35);
 assert.equal((await request(route+'?limit=1000',cookies.user)).status,400);
 const backup=await createSystemBackup(app),prepared=prepareSystemRestore(backup,app);assert.equal(prepared.library.papers.find(item=>item.id===paper.id).communityComments.length,35);
 const reloaded=new LibraryStore({databaseFile:dir+'/library.json',pdfDir:dir+'/pdfs'});await reloaded.initialize();assert.deepEqual(reloaded.get(paper.id).communityComments,app.store.get(paper.id).communityComments);
 const originalPersist=app.store.persist;app.store.persist=async()=>{throw new Error('Storage unavailable');};
 await assert.rejects(writeCommunityComment(app.store,paper.id,'paper',{accountId:'admin',role:'admin'},'create',{body:'Must roll back'}),/Storage unavailable/);
 app.store.persist=originalPersist;assert.equal(app.store.get(paper.id).communityComments.length,35);assert.equal((await request(route,cookies.user,'POST',{body:'Queue recovers'})).status,201);
 app.store.communityPaused=true;assert.equal((await request(route,cookies.user,'POST',{body:'Blocked during restore'})).status,503);app.store.communityPaused=false;
}));

test('Quoted comments: a top-level paper comment carries its passage; viewers who cannot open the document see only that one is quoted',()=>fixture(async({app,dir,request,cookies,paper,route})=>{
 paper.pdf={storedName:'community.pdf',name:'community.pdf',size:100,uploadedAt:'2026-11-08'};
 const fingerprint='e'.repeat(32);
 const anchor={source:'pdf',fingerprint,page:3,quote:'The kernel is estimated from the image itself.',rects:[{x:.1,y:.2,width:.6,height:.02}]};
 const posted=await request(route,cookies.user,'POST',{body:'Does this hold for real photos?',anchor});assert.equal(posted.status,201);
 const thread=(await request(route,cookies.editor)).data;
 const comment=thread.comments.find(item=>item.id===posted.data.id);
 assert.deepEqual(comment.anchor,{source:'pdf',fingerprint,page:3,quote:anchor.quote,rects:anchor.rects});
 // Visitors can open the uploaded PDF, so they see the quote too.
 assert.equal((await request(route,cookies.visitor)).data.comments.find(item=>item.id===posted.data.id).anchor.quote,anchor.quote);
 // Highlights for the reader: this document version only.
 const anchors=await request(`/api/papers/${paper.id}/comments/anchors?document=pdf&fingerprint=${fingerprint}`,cookies.visitor);
 assert.deepEqual(anchors.data.anchors,[{id:posted.data.id,page:3,rects:anchor.rects}]);
 assert.deepEqual((await request(`/api/papers/${paper.id}/comments/anchors?document=pdf&fingerprint=${'f'.repeat(32)}`,cookies.user)).data.anchors,[]);
 assert.equal((await request(`/api/papers/${paper.id}/comments/anchors?document=pdf&fingerprint=nope`,cookies.user)).status,400);
 // Replies inherit the passage; they cannot quote another one. Slides threads and invalid anchors are refused.
 assert.equal((await request(route,cookies.editor,'POST',{body:'Reply',parentId:posted.data.id,anchor})).status,400);
 const reply=await request(route,cookies.editor,'POST',{body:'Reply',parentId:posted.data.id});assert.equal(reply.status,201);
 assert.equal((await request(route,cookies.user)).data.comments.find(item=>item.id===reply.data.id).anchor,null);
 for(const bad of [{...anchor,source:'slides'},{...anchor,page:0},{...anchor,quote:''},{...anchor,quote:'x'.repeat(1501)},{...anchor,rects:[]},{...anchor,rects:[{x:.9,y:.1,width:.5,height:.1}]},{...anchor,fingerprint:'xyz'},'text'])
  assert.equal((await request(route,cookies.user,'POST',{body:'Bad anchor',anchor:bad})).status,400,JSON.stringify(bad));
 // An online copy is not available to quote when the paper has none.
 assert.equal((await request(route,cookies.user,'POST',{body:'Online',anchor:{...anchor,source:'online:arxiv'}})).status,403);
 // Editing keeps the passage; the passage itself cannot be changed.
 const mine=(await request(route,cookies.user)).data.comments.find(item=>item.id===posted.data.id);
 assert.equal((await request(`${route}/${mine.id}`,cookies.user,'PATCH',{body:'Edited',updatedAt:mine.updatedAt,anchor:{...anchor,page:4}})).status,400);
 assert.equal((await request(`${route}/${mine.id}`,cookies.user,'PATCH',{body:'Edited',updatedAt:mine.updatedAt})).status,200);
 assert.equal((await request(route,cookies.user)).data.comments.find(item=>item.id===mine.id).anchor.page,3);
 // Survives backup and reload.
 const backup=await createSystemBackup(app),prepared=prepareSystemRestore(backup,app);
 assert.equal(prepared.library.papers.find(item=>item.id===paper.id).communityComments.find(item=>item.id===mine.id).anchor.quote,anchor.quote);
 await app.store.persist();
 const reloaded=new LibraryStore({databaseFile:dir+'/library.json',pdfDir:dir+'/pdfs'});await reloaded.initialize();
 assert.deepEqual(reloaded.get(paper.id).communityComments.find(item=>item.id===mine.id).anchor,app.store.get(paper.id).communityComments.find(item=>item.id===mine.id).anchor);
 // A viewer who cannot open the quoted document learns only its page.
 const online={...anchor,source:'online:arxiv'};
 paper.url='https://arxiv.org/abs/1909.06581';
 const onlinePost=await request(route,cookies.user,'POST',{body:'Online copy',anchor:online});assert.equal(onlinePost.status,201);
 assert.deepEqual((await request(route,cookies.visitor)).data.comments.find(item=>item.id===onlinePost.data.id).anchor,{source:'online:arxiv',page:3,restricted:true});
 assert.deepEqual((await request(`/api/papers/${paper.id}/comments/anchors?document=online:arxiv&fingerprint=${fingerprint}`,cookies.visitor)).data.anchors,[]);
 // Removing the comment removes its passage and highlight.
 const current=(await request(route,cookies.user)).data.comments.find(item=>item.id===mine.id);
 assert.equal((await request(`${route}/${mine.id}`,cookies.user,'DELETE',{updatedAt:current.updatedAt})).status,200);
 assert.deepEqual((await request(`/api/papers/${paper.id}/comments/anchors?document=pdf&fingerprint=${fingerprint}`,cookies.user)).data.anchors,[]);
}));

test('Mentions reach only people already in the thread, and "for you" lists replies and mentions once read',()=>fixture(async({request,cookies,paper,other,route})=>{
 // Nobody has commented yet: there is nobody to mention, and an invented reference is refused.
 let thread=(await request(route,cookies.user)).data;
 assert.deepEqual(thread.people,[]);
 assert.equal((await request(route,cookies.user,'POST',{body:'@Someone hello',mentions:['0123456789abcdef']})).status,400);
 assert.deepEqual((await request(route,cookies.visitor)).data.people,[],'visitors get no names to mention');
 // The inbox clock starts at the first check, before anything below happens.
 for(const role of ['user','editor'])assert.equal((await request('/api/discussion/inbox',cookies[role])).data.unread,0);
 assert.equal((await request('/api/discussion/inbox',cookies.visitor)).status,403);
 const root=(await request(route,cookies.user,'POST',{body:'Is the ablation in Table 2 fair?'})).data.id;
 thread=(await request(route,cookies.editor)).data;
 assert.deepEqual(thread.people.map(person=>person.name),['Community user']);
 assert.match(thread.people[0].ref,/^[a-f0-9]{16}$/);
 assert.equal(JSON.stringify(thread.people).includes('accountId'),false);
 // The editor replies and mentions the user; the mention is shown by name, marked for the user.
 const reply=(await request(route,cookies.editor,'POST',{body:'@Community user it holds for the small model.',parentId:root,mentions:[thread.people[0].ref]})).data.id;
 const forUser=(await request(route,cookies.user)).data.comments.find(item=>item.id===reply);
 assert.deepEqual(forUser.mentions,[{name:'Community user',isYou:true}]);
 // A reference from another paper's discussion does not work here.
 const elsewhere=(await request(`/api/papers/${other.id}/comments`,cookies.editor)).data.people;
 assert.deepEqual(elsewhere,[]);
 assert.equal((await request(route,cookies.editor,'POST',{body:'Too many',mentions:Array(11).fill(thread.people[0].ref)})).status,400);
 // The user sees one item (a reply that also mentions them counts once, as a mention); the editor sees none of their own.
 let inbox=(await request('/api/discussion/inbox',cookies.user)).data;
 assert.equal(inbox.unread,1);
 assert.deepEqual(inbox.items.map(item=>[item.paperId,item.commentId,item.kind,item.author]),[[paper.id,reply,'mention','Community editor']]);
 assert.equal((await request('/api/discussion/inbox',cookies.editor)).data.items.length,0);
 // A plain reply from a third person in a thread the user wrote in also counts.
 await request(route,cookies['editor-pro'],'POST',{body:'Agreed.',parentId:root});
 inbox=(await request('/api/discussion/inbox',cookies.user)).data;
 assert.deepEqual(inbox.items.map(item=>item.kind),['reply','mention']);
 assert.equal(inbox.unread,2);
 // Opening the list marks it read; the items stay listed.
 assert.equal((await request('/api/discussion/inbox/seen',cookies.user,'PUT',{})).status,200);
 inbox=(await request('/api/discussion/inbox',cookies.user)).data;
 assert.equal(inbox.unread,0);
 assert.equal(inbox.items.length,2);
 // Editing can drop a mention; a removed comment leaves the list.
 const current=(await request(route,cookies.editor)).data.comments.find(item=>item.id===reply);
 assert.equal((await request(`${route}/${reply}`,cookies.editor,'PATCH',{body:'It holds for the small model.',mentions:[],updatedAt:current.updatedAt})).status,200);
 inbox=(await request('/api/discussion/inbox',cookies.user)).data;
 assert.deepEqual(inbox.items.map(item=>item.kind),['reply','reply']);
}));

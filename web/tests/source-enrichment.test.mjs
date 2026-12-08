import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { sourceEnrichment } from "../src/source-enrichment.mjs";
import { createPaperlibServer } from "../src/server.mjs";

test("Duplicate sources retain official links, promote publication metadata and reject conflicts", () => {
  const saved={id:"saved",title:"Paper",url:"https://arxiv.org/abs/2501.12345",journal:"arXiv",year:"2025",type:"preprint"};
  const published={title:"Paper",url:"https://openaccess.thecvf.com/content/CVPR2026/html/Paper.html",doi:"10.1109/example.2026",booktitle:"IEEE/CVF Conference on Computer Vision and Pattern Recognition",year:"2026",type:"inproceedings",note:"do not copy",folders:["do not copy"],titleAbbr:"do not copy"};
  const patch=sourceEnrichment(saved,published);
  assert.equal(patch.arxiv,"2501.12345");assert.equal(patch.url,published.url);
  assert.equal(patch.doi,published.doi);assert.equal(patch.year,"2026");assert.equal(patch.journal,"");
  for(const key of ["note","folders","titleAbbr","title"]) assert.equal(Object.hasOwn(patch,key),false);
  const official={...saved,...patch};
  assert.deepEqual(sourceEnrichment(official,{url:"https://arxiv.org/html/2501.12345v2",year:"2025",journal:"arXiv",type:"preprint"}),{arxiv:"2501.12345v2"});
  assert.equal(sourceEnrichment({...official,arxiv:"2501.12345v2"},{arxiv:"2501.12345v1"}),null);
  assert.equal(sourceEnrichment(official,{arxiv:"2501.99999"}),null);
  assert.equal(sourceEnrichment(official,{doi:"10.1000/different"}),null);
  for(const url of ["https://openaccess.thecvf.com.evil.test/paper", "https://user:pwd@nature.com/paper", "javascript:alert(1)","https://nature.com/"]) assert.equal(sourceEnrichment({title:"Paper"},{url}),null);
  assert.equal(sourceEnrichment({title:"Paper"},{url:"https://doi.org/%ZZ"}),null);
  assert.equal(sourceEnrichment(saved,published,[{id:"other",doi:published.doi}]),null);
  assert.equal(sourceEnrichment({id:"saved",doi:"10.48550/arXiv.2501.12345"},published).doi,published.doi);
});

test("Automatic source updates preserve all personal state and enforce account permissions in add/import", async () => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"paperlib-source-merge-"));
  const app=await createPaperlibServer({dataDir:dir,pdfDir:path.join(dir,"pdfs"),password:"source-test-password"});
  await new Promise(resolve=>app.server.listen(0,"127.0.0.1",resolve));
  const base=`http://127.0.0.1:${app.server.address().port}`;
  const req=(pathname,cookie,method="GET",body)=>fetch(base+pathname,{method,headers:{Cookie:cookie,Origin:base,"Content-Type":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const login=async(username,password)=>{const r=await req("/api/session","","POST",{username,password});assert.equal(r.status,200);return r.headers.get("set-cookie").split(";")[0];};
  try {
    const admin=await login("admin","source-test-password");
    const user=await app.settingsStore.createAccount({username:"source-user",password:"source-user-password",role:"user"});
    const editor=await app.settingsStore.createAccount({username:"source-editor",password:"source-editor-password",role:"editor"});
    const userCookie=await login(user.username,"source-user-password"), editorCookie=await login(editor.username,"source-editor-password");
    const paper=await app.store.create({title:"Source Merge Paper",authors:"Ada Lovelace",journal:"arXiv",year:"2025",type:"preprint",url:"https://arxiv.org/pdf/2501.12345",titleAbbr:"My short title",folders:["Existing public tag"],note:"Keep note"});
    await app.store.setStarred(paper.id,user.id,true);await app.store.setPriority(paper.id,user.id,3);
    await app.store.update(paper.id,{privateTagsByOwner:{}});
    await app.store.setPrivateTags(paper.id,user.id,["Existing private tag"]);
    const stored=app.store.get(paper.id);
    stored.pdf={storedName:"keep-paper.pdf",originalName:"paper.pdf"};
    stored.slides={storedName:"keep-slides.pdf",originalName:"slides.pdf"};
    await app.store.persist();
    const before=structuredClone(app.store.get(paper.id));
    const incoming={title:paper.title,url:"https://openreview.net/forum?id=ExamplePaper1",doi:"10.1000/source-paper",journal:"International Conference on Learning Representations",year:"2026",type:"inproceedings",note:"Overwrite?",flagged:false};
    assert.equal((await req("/api/papers",userCookie,"POST",incoming)).status,409);
    const r=await req("/api/papers",editorCookie,"POST",incoming);
    assert.equal(r.status,200);assert.equal(r.headers.get("X-Paperlib-Duplicate-Action"),"merge-sources");
    const merged=(await r.json()).data;assert.equal(merged.id,paper.id);assert.equal(merged.arxiv,"2501.12345");assert.equal(merged.year,"2026");
    const current=app.store.get(paper.id);
    for(const key of ["id","ownerId","createdAt","titleAbbr","folders","note","privateTagsByOwner","starredBy","priorityByOwner","pdf","slides"]) assert.deepEqual(current[key],before[key],key);
    assert.equal(app.store.list({search:"2501.12345"}).length,1);
    assert.equal((await req("/api/papers",admin,"POST",{...incoming,doi:"10.1000/conflicting"})).status,409);
    assert.equal((await req("/api/papers",admin,"POST",{...incoming,_duplicateAction:"create"})).status,201);
    const own=await app.store.create({title:"Own Source Paper",authors:"Ada Lovelace",year:"2025"},{ownerId:user.id});
    const imports={papers:[{title:own.title,authors:"Ada Lovelace",year:"2025",url:"https://arxiv.org/abs/2502.12345"},{title:paper.title,authors:"Ada Lovelace",year:"2026",arxiv:"2501.12345v3"}]};
    const imported=await req("/api/import/json",userCookie,"POST",imports);
    assert.equal(imported.status,200);const counts=(await imported.json()).data;
    assert.equal(counts.updatedSources,1);assert.equal(counts.skippedDuplicate,1);
    assert.equal(app.store.get(own.id).arxiv,"2502.12345");assert.equal(app.store.get(paper.id).arxiv,"2501.12345");
  } finally {app.piService.invalidate();await new Promise(resolve=>app.server.close(resolve));await fs.rm(dir,{recursive:true,force:true});}
});

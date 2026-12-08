import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {AiConnectionStore, TERRA_MODEL} from '../src/ai-connection.mjs';
import {createPaperlibServer} from '../src/server.mjs';
import {runPiWorker} from '../src/pi-paper.mjs';
import {PI_PROVIDER,PI_MODEL} from '../src/pi-usage.mjs';
const catalog=async()=>['openai','anthropic','google'].map(id=>({id,name:id,models:[{id:'model-1',name:'Model 1'},{id:'model-2',name:'Model 2'}]}));
const exec=promisify(execFile);

test('AI credentials are atomic, private, restartable and redacted; validation preserves the current connection',async()=>{
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'ai-settings-'));
  try{
    const accountCatalog=async()=>[...await catalog(),{id:PI_PROVIDER,models:[{id:TERRA_MODEL,name:'Terra'}]}];
    const store=new AiConnectionStore({dataDir},{catalog:accountCatalog});await store.initialize();
    assert.deepEqual(store.model(),{provider:PI_PROVIDER,model:PI_MODEL});
    for(const id of ['openai','anthropic','google']){
      const data=await store.update({mode:'api',provider:id,model:'model-1',apiKey:'fixture-secret-'+id});
      assert.equal(data.provider,id);assert.equal(data.providers.find(p=>p.id===id).apiKeyConfigured,true);
      assert.doesNotMatch(JSON.stringify(data),/fixture-secret/);
    }
    assert.equal((await fs.stat(store.file)).mode&0o777,0o600);
    const restored=new AiConnectionStore({dataDir},{catalog:accountCatalog});await restored.initialize();
    assert.deepEqual(restored.resolve(),{provider:'google',model:'model-1',credential:{type:'api_key',key:'fixture-secret-google'}});
    await restored.update({mode:'api',provider:'google',model:'model-2'});
    assert.equal(restored.resolve().credential.key,'fixture-secret-google','Blank UI keeps a saved key');
    for(const input of [
      {provider:'custom',model:'model-1',apiKey:'secret'},
      {provider:'openai',model:'invented',apiKey:'secret'},
      {provider:'openai',model:'model-1',apiKey:'!cat /secret'},
      {provider:'openai',model:'model-1',apiKey:'header\ninjection'},
      {provider:'openai',model:'model-1',apiKey:'x'.repeat(4097)},
      {provider:'__proto__',model:'model-1',apiKey:'secret'},
      {provider:'openai',model:'model-1',apiKey:['secret']},
    ])await assert.rejects(restored.update({mode:'api',...input}));
    assert.equal(restored.model().model,'model-2');
    const originalFile=restored.file;restored.file=path.join(dataDir,'missing','connection.json');
    await assert.rejects(restored.update({mode:'account'}));
    assert.equal(restored.model().model,'model-2','Failed persistence retains the active connection');
    restored.file=originalFile;
    await assert.rejects(restored.update({mode:'api',provider:'google',clearApiKey:true}));
    await restored.update({mode:'account',provider:'google',clearApiKey:true});
    assert.equal(restored.resolve(),null);
    assert.equal((await restored.publicSettings()).providers.find(p=>p.id==='google').apiKeyConfigured,false);
    assert.equal(await fs.readFile(store.file,'utf8').then(text=>text.includes('fixture-secret-google')),false);
    await assert.rejects(restored.update({mode:'account',accountModel:'unsupported-account-model'}),{status:400});
    await restored.update({mode:'account',accountModel:TERRA_MODEL});
    await restored.update({mode:'api',provider:'openai',model:'model-2'});
    await restored.update({mode:'account'});
    const latest=new AiConnectionStore({dataDir},{catalog:accountCatalog});await latest.initialize();
    assert.deepEqual(await latest.resolveInsightModel(),{provider:PI_PROVIDER,model:TERRA_MODEL,connection:null});
    assert.equal((await latest.resolveInsightModel('luna')).model,PI_MODEL);
    assert.deepEqual((await fs.readdir(dataDir)).sort(),['ai-connection.json']);
  }finally{await fs.rm(dataDir,{recursive:true,force:true});}
});

test('Only Admin can change AI connections; accepted tasks retain the connection and usage names the selected model',async()=>{
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'ai-admin-api-'));
  let connection;
  const app=await createPaperlibServer({dataDir,pdfDir:dataDir+'/pdfs',password:'ai-admin-password',aiConnectionOptions:{catalog},piOptions:{
    sourceReader:async()=>({text:'Research source',source:{kind:'abstract'}}),
    runner:async({config})=>{connection=config.resolvePiConnection();return{answer:JSON.stringify({tldr:'Source-based summary',method:['Method'],limitations:['Limited evidence']}),...config.piConnectionModel()};},
  }});
  try{
    await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
    const origin=`http://127.0.0.1:${app.server.address().port}`;
    const login=async(username,password)=>{const r=await fetch(origin+'/api/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password})});assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0];};
    const admin=await login('admin','ai-admin-password');
    const request=(cookie,method,body)=>fetch(origin+'/api/admin/ai-connection',{method,headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
    for(const role of ['editor','editor-pro','user','user-pro','visitor']){
      await app.settingsStore.createAccount({username:role,role,password:'ai-user-password'});
      const cookie=await login(role,'ai-user-password');
      assert.equal((await request(cookie,'GET')).status,403);
      assert.equal((await request(cookie,'PATCH',{mode:'account'})).status,403);
    }
    assert.equal((await request('','GET')).status,401);
    assert.equal((await request(admin,'PATCH',{mode:'account',accountModel:'unknown-model'})).status,400);
    let response=await request(admin,'PATCH',{mode:'api',provider:'openai',model:'model-1',apiKey:'fixture-private-secret'});
    assert.equal(response.status,200);assert.doesNotMatch(await response.text(),/fixture-private-secret/);
    response=await fetch(origin+'/api/settings',{headers:{Cookie:admin}});assert.doesNotMatch(await response.text(),/fixture-private-secret/);
    const paper=await app.store.create({title:'API-configured generation',arxiv:'2601.12345'});
    await app.piService.usage.reserve({id:'pending-fixture',action:'summarize'},paper,{accountId:'admin',role:'admin'});
    assert.equal((await request(admin,'PATCH',{mode:'account'})).status,409);
    assert.equal(app.aiConnection.model().provider,'openai');
    await app.piService.usage.update('pending-fixture','cancelled');
    const started=await fetch(origin+'/api/papers/'+paper.id+'/pi',{method:'POST',headers:{Cookie:admin,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({action:'summarize'})});
    assert.equal(started.status,202);await app.piService.queue;
    assert.equal(connection.provider,'openai');assert.equal(connection.credential.key,'fixture-private-secret');
    const history=app.piService.usage.history('admin');
    assert.equal(history[0].provider,'openai');assert.equal(history[0].model,'model-1');assert.equal(history[0].status,'completed');
    assert.doesNotMatch(JSON.stringify(history),/fixture-private-secret/);
    assert.equal((await request(admin,'PATCH',{mode:'account'})).status,200);
    assert.equal(app.piService.usage.records().length,2,'Saving keys does not reserve AI allowance');
  }finally{app.server.closeAllConnections();await new Promise(resolve=>app.server.close(resolve));await fs.rm(dataDir,{recursive:true,force:true});}
});

test('Admin tests the real connection path with a fixed prompt and gets a redacted result without using workspace quota',async()=>{
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'ai-connection-probe-'));
  const calls=[];
  const probeCatalog=async()=>[...await catalog(),{id:PI_PROVIDER,models:[{id:'account-extra',name:'Pi extra'}]}];
  const app=await createPaperlibServer({dataDir,pdfDir:dataDir+'/pdfs',password:'probe-admin-password',aiConnectionOptions:{catalog:probeCatalog},
    aiTestRunner:async({prompt,config})=>{
      const connection=config.resolvePiConnection();
      calls.push({prompt,connection});
      if(config.piModel==='model-2') throw Object.assign(new Error('fixture-secret in provider error'),{code:'TIMEOUT'});
      return {provider:config.piProvider,model:config.piModel,answer:'fixture-private-result',tokens:{input:6,output:1,totalTokens:7}};
    },
  });
  try{
    await app.settingsStore.createAccount({username:'editor',role:'editor',password:'probe-editor-password'});
    await app.aiConnection.update({mode:'credential',provider:'google',apiKey:'fixture-secret'});
    await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
    const origin=`http://127.0.0.1:${app.server.address().port}`;
    const login=async(username,password)=>{
      const response=await fetch(origin+'/api/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password})});
      return response.headers.get('set-cookie').split(';')[0];
    };
    const admin=await login('admin','probe-admin-password');
    const editor=await login('editor','probe-editor-password');
    const probe=(cookie,body)=>fetch(origin+'/api/admin/ai-connection/test',{method:'POST',headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
    assert.equal((await probe(editor,{target:'default'})).status,403);
    assert.equal((await probe(admin,{target:'provider',provider:'google',model:'unknown'})).status,400);
    assert.equal((await probe(admin,{target:'provider',provider:'openai',model:'model-1'})).status,400);
    const pi=(await(await probe(admin,{target:'default'})).json()).data;
    assert.equal(pi.valid,true);assert.equal(pi.provider,PI_PROVIDER);assert.equal(calls[0].connection,null);
    const google=(await(await probe(admin,{target:'provider',provider:'google',model:'model-1',prompt:'discard this input'})).json()).data;
    assert.equal(google.valid,true);assert.equal(google.model,'model-1');assert.ok(Number.isFinite(Date.parse(google.testedAt)));
    assert.deepEqual(calls[1],{prompt:'Reply with only OK.',connection:{provider:'google',model:'model-1',credential:{type:'api_key',key:'fixture-secret'}}});
    assert.doesNotMatch(JSON.stringify(google),/fixture-secret|fixture-private-result/);
    const failed=(await(await probe(admin,{target:'provider',provider:'google',model:'model-2'})).json()).data;
    assert.equal(failed.valid,false);assert.match(failed.reason,/in time/);assert.doesNotMatch(JSON.stringify(failed),/fixture-secret/);
    await assert.rejects(app.aiConnection.resolveSelectableModel('google/model-1'),{status:400});
    for(const [provider,model] of [['google','model-1'],[PI_PROVIDER,'account-extra']]) {
      const change=enabled=>app.aiConnection.update({mode:'catalog-model',provider,model,enabled});
      const choice=provider+'/'+model;
      await change(true);
      const restored=new AiConnectionStore({dataDir},{catalog:probeCatalog});await restored.initialize();
      const selected=await restored.resolveSelectableModel(choice);
      assert.equal(selected.model,model);assert.equal(Boolean(selected.connection),provider==='google');
      assert.ok((await restored.selectableModels()).some(item=>item.id===choice&&item.available));
      assert.equal((await(await probe(admin,{target:'model',modelChoice:choice})).json()).data.valid,true);
      await change(false);
      await assert.rejects(app.aiConnection.resolveSelectableModel(choice),{status:400});
    }
    await assert.rejects(app.aiConnection.update({mode:'catalog-model',provider:'google',model:'unknown',enabled:true}),{status:400});
    assert.equal(app.piService.usage.overview('admin').used,0);
    assert.equal(app.piService.usage.records().length,4,'Tests with reported tokens are logged separately');
    assert.deepEqual(app.piService.usage.history('admin')[0].tokens,{input:6,output:1,cacheRead:0,cacheWrite:0,totalTokens:7});
    assert.equal(app.aiConnection.resolve(),null);
  }finally{app.server.closeAllConnections();await new Promise(resolve=>app.server.close(resolve));await fs.rm(dataDir,{recursive:true,force:true});}
});

test('The isolated Pi worker uses only the selected API credential and model, without a host account login',async()=>{
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'ai-key-worker-'));
  try{
    const sandbox=path.join(dataDir,'sandbox');
    await exec('cc',['-O2','-Wall','-Wextra','-Werror',new URL('../src/pi-sandbox.c',import.meta.url).pathname,'-o',sandbox]);
    const sdkDir=path.join(dataDir,'sdk/dist');await fs.mkdir(sdkDir,{recursive:true});
    const sdkPath=path.join(sdkDir,'index.mjs');
    await fs.writeFile(sdkPath,`import fs from 'node:fs';
      export class SettingsManager {static inMemory(){return {}}}
      export class SessionManager {static inMemory(){return {}}}
      export class DefaultResourceLoader {async reload(){}}
      export class ModelRuntime {static async create(options){
        const data=JSON.parse(fs.readFileSync(options.authPath,'utf8'));
        const keys={openai:'isolated-fixture-secret','openai-codex':'isolated-pi-account'};
        const provider=Object.keys(data)[0];
        if(Object.keys(data).length!==1||data[provider]?.key!==keys[provider])throw Error('Wrong credentials');
        if(process.env.OPENAI_API_KEY||process.env.PAPERLIB_PASSWORD)throw Error('Host env leaked');
        return {getModel:(provider,id)=>({provider,id})};}}
      export async function createAgentSession(options){
        const ids={openai:'model-1','openai-codex':'gpt-6.1-terra'};
        if(options.noTools!=='all'||options.tools.length||options.model.id!==ids[options.model.provider])throw Error('Wrong configuration');
        return {session:{model:options.model,prompt:async()=>{},messages:[{role:'assistant',usage:{input:20,output:3,totalTokens:23},content:[]},{role:'assistant',usage:{input:4,output:7,cacheRead:20,cacheWrite:5,totalTokens:36},content:[{type:'text',text:'Fixture answer'}]}],dispose(){}}};}
    `);
    const workerDir=path.join(dataDir,'work');await fs.mkdir(workerDir);
    const result=await runPiWorker({prompt:'Fixture',signal:new AbortController().signal,config:{dataDir:workerDir,piProvider:PI_PROVIDER,piModel:PI_MODEL,piAgentDir:path.join(dataDir,'missing-host-login'),piSdkPath:sdkPath,piNodeCommand:await fs.realpath(process.execPath),piSandboxCommand:sandbox,piTimeoutMs:10000,resolvePiConnection:()=>({provider:'openai',model:'model-1',credential:{type:'api_key',key:'isolated-fixture-secret'}})}});
    assert.equal(result.provider,'openai');assert.equal(result.model,'model-1');assert.equal(result.answer,'Fixture answer');
    assert.deepEqual(result.tokens,{input:24,output:10,cacheRead:20,cacheWrite:5,totalTokens:59});
    const agentDir=path.join(dataDir,'agent');await fs.mkdir(agentDir);
    await fs.writeFile(path.join(agentDir,'auth.json'),JSON.stringify({[PI_PROVIDER]:{type:'api_key',key:'isolated-pi-account'}}));
    const accountResult=await runPiWorker({prompt:'Fixture',signal:new AbortController().signal,config:{dataDir:workerDir,piProvider:PI_PROVIDER,piModel:PI_MODEL,piAgentDir:agentDir,piSdkPath:sdkPath,piNodeCommand:await fs.realpath(process.execPath),piSandboxCommand:sandbox,piTimeoutMs:10000,piConnectionModel:()=>({provider:PI_PROVIDER,model:TERRA_MODEL}),resolvePiConnection:()=>null}});
    assert.equal(accountResult.provider,PI_PROVIDER);assert.equal(accountResult.model,TERRA_MODEL);
    assert.deepEqual(await fs.readdir(workerDir),[],'Worker credential copy is removed');
  }finally{await fs.rm(dataDir,{recursive:true,force:true});}
});

test('The sandbox receives only the reused Pi Claude API credential, never other Pi logins',async()=>{
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'pi-claude-worker-'));
  try{
    const sandbox=path.join(dataDir,'sandbox');
    await exec('cc',['-O2','-Wall','-Wextra','-Werror',new URL('../src/pi-sandbox.c',import.meta.url).pathname,'-o',sandbox]);
    const agentDir=path.join(dataDir,'agent');await fs.mkdir(agentDir);
    const auth=JSON.stringify({anthropic:{type:'api_key',key:'fixture-reused-claude-key'},'openai-codex':{type:'api_key',key:'fixture-other-provider-secret'}});
    await fs.writeFile(path.join(agentDir,'auth.json'),auth,{mode:0o600});
    const store=new AiConnectionStore({dataDir,piAgentDir:agentDir},{catalog:async()=>[{id:'anthropic',name:'Anthropic',models:[{id:'claude-haiku-5-5',name:'Haiku'}]}]});
    const chosen=await store.resolveInsightModel('haiku');
    const sdkDir=path.join(dataDir,'sdk/dist');await fs.mkdir(sdkDir,{recursive:true});
    const sdkPath=path.join(sdkDir,'index.mjs');
    await fs.writeFile(sdkPath,`import fs from 'node:fs';
      export class SettingsManager {static inMemory(){return {}}}
      export class SessionManager {static inMemory(){return {}}}
      export class DefaultResourceLoader {async reload(){}}
      export class ModelRuntime {static async create(options){
        const data=JSON.parse(fs.readFileSync(options.authPath,'utf8'));
        if(Object.keys(data).length!==1||data.anthropic?.key!=='fixture-reused-claude-key')throw Error('Wrong credential isolation');
        return {getModel:(provider,id)=>({provider,id})};}}
      export async function createAgentSession(options){
        if(options.noTools!=='all'||options.tools.length||options.model.provider!=='anthropic'||options.model.id!=='claude-haiku-5-5')throw Error('Wrong configuration');
        return {session:{model:options.model,prompt:async()=>{},messages:[{role:'assistant',content:[{type:'text',text:'Isolated Claude fixture answer'}]}],dispose(){}}};}
    `);
    const workdir=path.join(dataDir,'work');await fs.mkdir(workdir);
    const result=await runPiWorker({prompt:'Fixture only',signal:new AbortController().signal,config:{dataDir:workdir,piProvider:chosen.provider,piModel:chosen.model,piAgentDir:path.join(dataDir,'not-readable-host-config'),piSdkPath:sdkPath,piNodeCommand:await fs.realpath(process.execPath),piSandboxCommand:sandbox,piTimeoutMs:10000,resolvePiConnection:()=>chosen.connection}});
    assert.equal(result.provider,'anthropic');assert.equal(result.model,'claude-haiku-5-5');
    assert.equal(result.answer,'Isolated Claude fixture answer');
    assert.deepEqual(await fs.readdir(workdir),[],'Temporary credential copy is removed');
    assert.equal(await fs.readFile(path.join(agentDir,'auth.json'),'utf8'),auth,'Pi auth remains byte-for-byte unchanged');
  }finally{await fs.rm(dataDir,{recursive:true,force:true});}
});

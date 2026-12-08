import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPaperlibServer } from '../src/server.mjs';
import { PI_MODEL, PI_PROVIDER } from '../src/pi-usage.mjs';
import { AiConnectionStore, SONNET_MODEL, TERRA_MODEL, HYDROGEN_MODEL, newestGemini } from '../src/ai-connection.mjs';

const catalog = async () => [{id:'anthropic',name:'Anthropic',models:[{id:'claude-haiku-5-5',name:'Haiku'},{id:'claude-sonnet-fixture',name:'Sonnet'}]}];
test('Haiku directly reuses the existing Pi API key without exposing or changing Pi configuration', async () => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pi-existing-claude-'));
  try {
    const piAgentDir=path.join(dir,'pi');await fs.mkdir(piAgentDir);
    const authFile=path.join(piAgentDir,'auth.json');
    const original=JSON.stringify({anthropic:{type:'api_key',key:'fixture-pi-claude-secret'},'openai-codex':{type:'oauth',access:'fixture-unrelated-private-token'}});
    await fs.writeFile(authFile,original,{mode:0o600});
    const store=new AiConnectionStore({dataDir:dir,piAgentDir},{catalog});await store.initialize();
    const models=await store.insightModels();assert.equal(models.find(m=>m.id==='haiku').available,true);
    assert.doesNotMatch(JSON.stringify(models),/fixture-pi-claude-secret|private-token|credential/);
    const resolved=await store.resolveInsightModel('haiku');
    assert.equal(resolved.provider,'anthropic');assert.equal(resolved.model,'claude-haiku-5-5');
    assert.deepEqual(resolved.connection.credential,{type:'api_key',key:'fixture-pi-claude-secret'});
    assert.equal(await fs.readFile(authFile,'utf8'),original,'Host Pi configuration is unchanged');
    await assert.rejects(fs.stat(store.file),{code:'ENOENT'},'Reusing Pi does not copy its key into website settings');
    assert.deepEqual(await store.resolveInsightModel('luna'),{provider:PI_PROVIDER,model:PI_MODEL,connection:null});
    assert.doesNotMatch(JSON.stringify(await store.publicSettings()),/fixture-pi-claude-secret|private-token/);
    await fs.writeFile(authFile,JSON.stringify({anthropic:{type:'api_key',key:'fixture-new-pi-key'}}));
    assert.equal((await store.resolveInsightModel('haiku')).connection.credential.key,'fixture-new-pi-key');
    assert.equal(resolved.connection.credential.key,'fixture-pi-claude-secret','Accepted connections retain their credential snapshot');
    for(const credential of [{type:'api_key',key:'!touch /tmp/never-execute-pi-command'},{type:'api_key',key:'line\nbreak'}, {type:'api_key',key:['not-a-key']},{type:'oauth',access:'not-a-plain-api-key'}]) {
      await fs.writeFile(authFile,JSON.stringify({anthropic:credential}));
      assert.equal((await store.insightModels()).find(m=>m.id==='haiku').available,false);
      await assert.rejects(store.resolveInsightModel('haiku'),{status:503});
    }
    await fs.writeFile(authFile,'invalid JSON');
    assert.equal((await store.insightModels()).find(m=>m.id==='haiku').available,false);
    await store.update({mode:'api',provider:'anthropic',model:'claude-haiku-5-5',apiKey:'fixture-explicit-admin-key'});
    await store.update({mode:'account'});
    assert.equal((await store.resolveInsightModel('haiku')).connection.credential.key,'fixture-explicit-admin-key','Explicit Admin credentials remain supported');
  } finally {await fs.rm(dir,{recursive:true,force:true});}
});

test('Pro model choices are allowlisted, secret-free, account-scoped and share existing quotas', async () => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pi-model-choice-'));
  const calls=[];
  const app=await createPaperlibServer({dataDir:dir,pdfDir:dir+'/pdfs',password:'model-choice-password',aiConnectionOptions:{catalog,piApiCredential:async()=>null},piOptions:{
    sourceReader:async()=>({text:'The measured method improves the tested task.',source:{kind:'arxiv-html'}}),
    runner:async({config,prompt})=>{const model=config.piConnectionModel();calls.push({...model,connection:config.resolvePiConnection()});return {...model,answer:prompt.startsWith('Answer the user')?'A source-based answer.':JSON.stringify({tldr:'Measured improvement.',method:['Tested method'],limitations:['Limited dataset']})};},
  }});
  try {
    await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
    const origin=`http://127.0.0.1:${app.server.address().port}`;
    const login=async(username,password)=>{const r=await fetch(origin+'/api/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password})});assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0];};
    const request=(cookie,url,method='GET',body)=>fetch(origin+url,{method,headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
    const paper=await app.store.create({title:'A model-choice fixture',arxiv:'2601.12345'});
    const admin=await login('admin','model-choice-password');
    let choices=(await (await request(admin,'/api/pi/usage')).json()).data;
    assert.equal(choices.modelChoices.find(m=>m.id==='haiku').available,false);
    assert.equal((await request(admin,`/api/papers/${paper.id}/pi`,'POST',{modelChoice:'haiku'})).status,503);
    assert.equal(app.piService.usage.records().length,0,'Unavailable choices do not reserve quota');
    await app.aiConnection.update({mode:'api',provider:'anthropic',model:'claude-haiku-5-5',apiKey:'fixture-private-haiku-key'});
    const updateAccess=(modelChoice,enabled)=>request(admin,'/api/admin/ai-connection','PATCH',{mode:'model-access',modelChoice,enabled});
    assert.equal((await updateAccess('haiku',false)).status,200);
    choices=(await (await request(admin,'/api/pi/usage')).json()).data;
    assert.equal(choices.modelChoices.some(m=>m.id==='haiku'),false);
    assert.equal((await request(admin,`/api/papers/${paper.id}/pi`,'POST',{modelChoice:'haiku'})).status,403);
    assert.equal(app.piService.usage.records().length,0,'Turning off a personal model rejects direct requests before quota');
    assert.equal((await app.aiConnection.resolveSelectableModel()).connection.credential.key,'fixture-private-haiku-key','The same model can remain the Admin default');
    const reloaded=new AiConnectionStore({dataDir:dir},{catalog});
    await reloaded.initialize();
    await assert.rejects(reloaded.resolveSelectableModel('haiku'),{status:403});
    assert.equal((await updateAccess('haiku',true)).status,200);
    await app.aiConnection.update({mode:'account'});
    app.settingsStore.data.piInsightsShared=true;
    for(const role of ['user-pro','editor-pro','editor','user','visitor']) {
      const account=await app.settingsStore.createAccount({username:role,role,password:'model-choice-user-password'});
      const cookie=await login(role,'model-choice-user-password');
      const usage=await request(cookie,'/api/pi/usage');
      if(['user','visitor'].includes(role)) {assert.equal(usage.status,403);assert.equal((await request(cookie,`/api/papers/${paper.id}/pi`,'POST',{modelChoice:'luna'})).status,403);continue;}
      choices=(await usage.json()).data;
      assert.equal(choices.canChooseModel,role!=='editor');
      assert.doesNotMatch(JSON.stringify(choices),/fixture-private-haiku-key|apiKeyConfigured|credential/);
      if(role==='editor') {assert.deepEqual(choices.modelChoices,[]);assert.equal((await request(cookie,`/api/papers/${paper.id}/pi`,'POST',{modelChoice:'haiku'})).status,403);assert.equal(app.piService.usage.overview(account.id).used,0);continue;}
      for(const choice of ['haiku','luna']) {
        const response=await request(cookie,`/api/papers/${paper.id}/pi`,'POST',{modelChoice:choice});
        assert.equal(response.status,202);const job=(await response.json()).data;
        assert.doesNotMatch(JSON.stringify(job),/fixture-private-haiku-key|credential|connection/);
        await app.piService.queue;
        const call=calls.at(-1);
        assert.equal(call.model,choice==='haiku'?'claude-haiku-5-5':PI_MODEL);
        assert.equal(call.provider,choice==='haiku'?'anthropic':PI_PROVIDER);
        if(choice==='haiku')assert.equal(call.connection.credential.key,'fixture-private-haiku-key');else assert.equal(call.connection,null);
        assert.equal(app.piService.history(paper,account.id).summary.model,call.model);
      }
      assert.equal(app.piService.usage.overview(account.id).used,2);
      assert.deepEqual(app.piService.usage.history(account.id).map(r=>r.model),[PI_MODEL,'claude-haiku-5-5']);
      assert.equal((await request(cookie,`/api/papers/${paper.id}/pi`,'POST',{modelChoice:'arbitrary-model',provider:'attacker'})).status,400);
      assert.equal(app.piService.usage.overview(account.id).used,2);
      assert.equal((await request(cookie,'/api/admin/ai-connection')).status,403);
      if(role==='user-pro') {
        for(let i=0;i<8;i++)await app.piService.usage.reserve({id:'quota-'+i,action:'ask'},paper,{accountId:account.id,role});
        assert.equal((await request(cookie,`/api/papers/${paper.id}/pi`,'POST',{modelChoice:'haiku'})).status,429);
        assert.equal((await request(cookie,`/api/papers/${paper.id}/pi`,'POST',{modelChoice:'luna'})).status,429);
        assert.equal(app.piService.usage.overview(account.id).used,10);
        app.settingsStore.data.piInsightsShared=false;
        assert.equal((await request(cookie,`/api/papers/${paper.id}/pi`,'POST',{modelChoice:'luna'})).status,403);
        assert.equal((await(await request(cookie,'/api/pi/usage')).json()).data.canChooseModel,false);
        app.settingsStore.data.piInsightsShared=true;
      }
    }
    // Accepted work captures only its selected credential; later configuration cannot switch it.
    let release;app.piService.queue=new Promise(resolve=>release=resolve);
    const accepted=await request(admin,`/api/papers/${paper.id}/pi`,'POST',{modelChoice:'haiku'});
    assert.equal(accepted.status,202);
    const conflict=await request(admin,`/api/papers/${paper.id}/pi`,'POST',{modelChoice:'luna'});assert.equal(conflict.status,409);
    await app.aiConnection.update({mode:'api',provider:'anthropic',model:'claude-haiku-5-5',apiKey:'fixture-newer-private-key'});
    release();await app.piService.queue;
    assert.equal(calls.at(-1).connection.credential.key,'fixture-private-haiku-key');
    assert.equal(app.piService.usage.history('admin')[0].model,'claude-haiku-5-5');
    assert.doesNotMatch(JSON.stringify(app.piService.usage.history('admin')),/fixture-private|credential/);
  } finally {app.server.closeAllConnections();await new Promise(resolve=>app.server.close(resolve));await fs.rm(dir,{recursive:true,force:true});}
});

test('Terra runs on the Pi account login and Sonnet on the Anthropic key, each only when Pi lists the model', async () => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pi-terra-sonnet-'));
  try {
    const piAgentDir=path.join(dir,'pi');await fs.mkdir(piAgentDir);
    await fs.writeFile(path.join(piAgentDir,'auth.json'),JSON.stringify({anthropic:{type:'api_key',key:'fixture-sonnet-key'}}),{mode:0o600});
    const full=async()=>[{id:'anthropic',name:'Anthropic',models:[{id:'claude-haiku-5-5'},{id:'claude-sonnet-5-5'}]},{id:PI_PROVIDER,name:'Pi account',models:[{id:PI_MODEL},{id:TERRA_MODEL}]}];
    const store=new AiConnectionStore({dataDir:dir,piAgentDir},{catalog:full});await store.initialize();
    assert.deepEqual((await store.insightModels()).map(m=>[m.id,m.model,m.available]),[['luna',PI_MODEL,true],['terra','gpt-6.1-terra',true],['haiku','claude-haiku-5-5',true],['sonnet','claude-sonnet-5-5',true],['gemini-flash','',false],['gemini-pro','',false],['gemini-hydrogen','',false]]);
    assert.deepEqual(await store.resolveInsightModel('terra'),{provider:PI_PROVIDER,model:'gpt-6.1-terra',connection:null},'Terra carries no credential');
    const sonnet=await store.resolveInsightModel('sonnet');
    assert.equal(sonnet.model,SONNET_MODEL);assert.equal(sonnet.connection.credential.key,'fixture-sonnet-key');
    assert.doesNotMatch(JSON.stringify(await store.insightModels()),/fixture-sonnet-key/);
    // An older Pi without Terra, and no Anthropic key: both choices say why and refuse.
    await fs.writeFile(path.join(piAgentDir,'auth.json'),'{}');
    const old=new AiConnectionStore({dataDir:dir,piAgentDir},{catalog:async()=>[{id:'anthropic',name:'Anthropic',models:[{id:'claude-sonnet-5-5'}]},{id:PI_PROVIDER,name:'Pi account',models:[{id:PI_MODEL}]}]});await old.initialize();
    const choices=await old.insightModels();
    assert.match(choices.find(m=>m.id==='terra').reason,/Pi 1\.5/);
    assert.match(choices.find(m=>m.id==='sonnet').reason,/Anthropic API key/);
    await assert.rejects(old.resolveInsightModel('terra'),{status:503});
    await assert.rejects(old.resolveInsightModel('sonnet'),{status:503});
    await assert.rejects(old.resolveInsightModel('gpt-6.1-terra'),{status:400},'only named choices are accepted');
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
});

test('Gemini Flash and Gemini Pro run on a Google API key (Pi or Admin) and pick the newest numbered model', async () => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pi-gemini-'));
  try {
    const piAgentDir=path.join(dir,'pi');await fs.mkdir(piAgentDir);
    const authFile=path.join(piAgentDir,'auth.json');
    const ids=['gemini-2.5-flash','gemini-3-flash-preview','gemini-3.8-flash','gemini-3.8-flash-lite','gemini-flash-latest','gemini-2.5-pro','gemini-3.1-pro-preview','gemini-3.1-pro-preview-customtools','gemini-pro-latest','gemini-4-argon','gemma-4-31b-it'];
    const google=ids.map(id=>({id,name:id}));
    assert.equal(newestGemini(google,'flash').id,'gemini-3.8-flash','Lite and -latest aliases are not Flash');
    assert.equal(newestGemini(google,'pro').id,'gemini-3.1-pro-preview','custom-tools variants are not Pro');
    assert.equal(newestGemini([{id:'gemini-3.1-pro-preview'},{id:'gemini-3.1-pro'}],'pro').id,'gemini-3.1-pro','a stable release beats its preview');
    assert.equal(newestGemini([{id:'gemini-3.10-flash'},{id:'gemini-3.9-flash'}],'flash').id,'gemini-3.10-flash','versions compare as numbers');
    assert.equal(newestGemini([{id:'gemini-flash-latest'}],'flash'),undefined);
    const catalog=async()=>[{id:'google',name:'Google',models:google},{id:'anthropic',name:'Anthropic',models:[]},{id:'openai',name:'OpenAI',models:[{id:'gpt-5.4-mini'}]}];
    const store=new AiConnectionStore({dataDir:dir,piAgentDir},{catalog});await store.initialize();
    // No Google key anywhere: both choices say why and refuse.
    let choices=await store.insightModels();
    assert.deepEqual(choices.filter(m=>m.provider==='google').map(m=>[m.id,m.name,m.model,m.available]),[['gemini-flash','Gemini Flash','gemini-3.8-flash',false],['gemini-pro','Gemini Pro','gemini-3.1-pro-preview',false],['gemini-hydrogen','Gemini 4 Hydrogen','',false]]);
    assert.match(choices.find(m=>m.id==='gemini-hydrogen').reason,/Google API key/,'the missing key is named first');
    assert.match(choices.find(m=>m.id==='gemini-pro').reason,/Google API key/);
    await assert.rejects(store.resolveInsightModel('gemini-flash'),{status:503});
    await assert.rejects(store.resolveInsightModel('gemini-3.8-flash'),{status:400},'only named choices are accepted');
    // A plain Google API key in Pi's auth is used as-is, never copied into website settings.
    await fs.writeFile(authFile,JSON.stringify({google:{type:'api_key',key:'fixture-pi-google-key'}}),{mode:0o600});
    const pro=await store.resolveInsightModel('gemini-pro');
    assert.deepEqual(pro,{provider:'google',model:'gemini-3.1-pro-preview',connection:{provider:'google',model:'gemini-3.1-pro-preview',credential:{type:'api_key',key:'fixture-pi-google-key'}}});
    assert.equal((await store.insightModels()).find(m=>m.id==='haiku').available,false,'a Google key does not unlock Anthropic choices');
    // Pi 1.5 has no Gemini 4 Hydrogen: the choice says Pi needs updating and refuses; Pi 1.7 lists it.
    assert.match((await store.insightModels()).find(m=>m.id==='gemini-hydrogen').reason,/Pi 1\.7/);
    await assert.rejects(store.resolveInsightModel('gemini-hydrogen'),{status:503});
    const pi17=new AiConnectionStore({dataDir:dir,piAgentDir},{catalog:async()=>[{id:'google',name:'Google',models:[...google,{id:HYDROGEN_MODEL,name:'Gemini 4 Hydrogen'}]}]});await pi17.initialize();
    assert.deepEqual(await pi17.resolveInsightModel('gemini-hydrogen'),{provider:'google',model:HYDROGEN_MODEL,connection:{provider:'google',model:HYDROGEN_MODEL,credential:{type:'api_key',key:'fixture-pi-google-key'}}});
    assert.doesNotMatch(JSON.stringify(await store.insightModels()),/fixture-pi-google-key/);
    await assert.rejects(fs.stat(store.file),{code:'ENOENT'});
    // The Admin saves a Google key while staying on the Pi account login.
    await fs.writeFile(authFile,'{}');
    const before=store.model();
    await assert.rejects(store.update({mode:'account',provider:'google',apiKey:''}),{status:400});
    await assert.rejects(store.update({mode:'account',provider:'mistral',apiKey:'fixture-x'}),{status:400});
    const settings=await store.update({mode:'account',provider:'google',apiKey:' fixture-admin-google-key '});
    assert.equal(settings.mode,'account');assert.deepEqual(store.model(),before,'the server default stays on the Pi login');assert.equal(store.resolve(),null);
    assert.deepEqual(store.data.providers.google,{key:'fixture-admin-google-key',model:'gemini-3.8-flash'},'the key records the newest Flash');
    assert.equal(settings.providers.find(p=>p.id==='google').apiKeyConfigured,true);
    assert.doesNotMatch(JSON.stringify(settings),/fixture-admin-google-key/);
    assert.equal((await store.resolveInsightModel('gemini-flash')).connection.credential.key,'fixture-admin-google-key');
    assert.equal(((await fs.stat(store.file)).mode&0o777),0o600);
    // An Admin's chosen Google model (from API mode) steers its tier; the key survives the switch back.
    await store.update({mode:'api',provider:'google',model:'gemini-2.5-pro'});
    assert.equal(store.data.providers.google.key,'fixture-admin-google-key','a blank key keeps the saved key');
    await store.update({mode:'account'});
    choices=await store.insightModels();
    assert.equal(choices.find(m=>m.id==='gemini-pro').model,'gemini-2.5-pro');assert.equal(choices.find(m=>m.id==='gemini-flash').model,'gemini-3.8-flash');
    await store.update({mode:'account',provider:'google',apiKey:'fixture-rotated-google-key'});
    assert.deepEqual(store.data.providers.google,{key:'fixture-rotated-google-key',model:'gemini-2.5-pro'},'replacing a key keeps its saved model');
    await store.update({mode:'account',provider:'openai',apiKey:'fixture-openai-key'});
    assert.equal(store.data.providers.openai.model,'gpt-5.4-mini');
    const reloaded=new AiConnectionStore({dataDir:dir,piAgentDir},{catalog});await reloaded.initialize();
    assert.equal((await reloaded.resolveInsightModel('gemini-pro')).connection.credential.key,'fixture-rotated-google-key');
    await store.update({mode:'account',provider:'google',clearApiKey:true});
    assert.equal((await store.insightModels()).find(m=>m.id==='gemini-flash').available,false);
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
});

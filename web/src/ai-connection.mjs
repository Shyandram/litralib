import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {PI_PROVIDER, PI_MODEL} from './pi-usage.mjs';

const supported = {openai:'OpenAI',anthropic:'Anthropic',google:'Google'};
export const TERRA_MODEL = 'gpt-6.1-terra';
export const SONNET_MODEL = 'claude-sonnet-5-5';
const INSIGHT_CHOICES = ['luna','terra','haiku','sonnet','gemini-flash','gemini-pro','gemini-hydrogen'];
export const HYDROGEN_MODEL = 'gemini-4-hydrogen';
const KEY_NAMES = {anthropic:'Anthropic',google:'Google'};
const knownSource = id => id===PI_PROVIDER||Object.hasOwn(supported,id);
const validModelId = id => typeof id==='string'&&id.length>0&&id.length<=200&&id===id.trim()&&!/[\u0000-\u001f\u007f]/.test(id);
const catalogChoiceId = (provider,model) => `${provider}/${model}`;
export function isCatalogModelChoice(choice) {
  if(typeof choice!=='string')return false;
  const slash=choice.indexOf('/');
  return slash>0&&knownSource(choice.slice(0,slash))&&validModelId(choice.slice(slash+1));
}
// A Gemini tier is its numbered models only (gemini-<version>-flash or -pro, optionally -preview): Lite, the
// "-latest" aliases, custom-tools and other variants are left out, so each choice names a fixed model.
const GEMINI_TIERS = {flash:/^gemini-(\d+(?:\.\d+)?)-flash(-preview)?$/, pro:/^gemini-(\d+(?:\.\d+)?)-pro(-preview)?$/};
// The newest model of a tier; at the same version a stable release beats its preview.
export function newestGemini(models,tier) {
  const rank=model=>{const match=GEMINI_TIERS[tier].exec(model.id);return match&&[...match[1].split('.').map(Number),match[2]?0:1];};
  const ranked=models.map(model=>[model,rank(model)]).filter(([,r])=>r);
  const later=(a,b)=>{for(let i=0;i<3;i++)if((a[i]??0)!==(b[i]??0))return (a[i]??0)>(b[i]??0);return false;};
  return ranked.reduce((best,item)=>!best||later(item[1],best[1])?item:best,null)?.[0];
}
const fail = (message,status=400) => Object.assign(new Error(message),{status,code:'AI_CONNECTION_INVALID'});
const validKey = value => typeof value === 'string' && value.length <= 4096 && /^[\x21-\x7e]+$/.test(value) && !value.startsWith('!');
const empty = () => ({version:1,mode:'account',accountModel:PI_MODEL,providers:{},disabledModels:[],addedModels:[]});
// Read only the explicitly configured plain API key; never run Pi command credentials.
async function readPiApiCredential(config,provider) {
  if(!config.piAgentDir)return null;
  try {
    const credential=JSON.parse(await fs.readFile(path.join(config.piAgentDir,'auth.json'),'utf8'))[provider];
    return credential?.type==='api_key'&&validKey(credential.key)?{type:'api_key',key:credential.key}:null;
  } catch {return null;}
}

// Catalog discovery is local and credential-free. It never calls a model/provider.
export async function sdkConnectionCatalog(config) {
  const dir = await fs.mkdtemp(path.join(config.dataDir,'pi-catalog-'));
  try {
    const {ModelRuntime} = await import(pathToFileURL(config.piSdkPath).href);
    const runtime = await ModelRuntime.create({authPath:path.join(dir,'auth.json'),modelsPath:null,modelsStorePath:path.join(dir,'models-store.json'),allowModelNetwork:false,refreshOnCreate:false});
    // The Pi account provider is listed too, for account-login choices such as Terra; settings show only `supported`.
    return [...Object.entries(supported),[PI_PROVIDER,'Pi account']].map(([id,name])=>({id,name,models:runtime.getModels(id).map(model=>({id:model.id,name:model.name||model.id}))}));
  } catch { throw fail('The Pi SDK model catalog is unavailable. Check the server’s Pi installation.',503); }
  finally { await fs.rm(dir,{recursive:true,force:true}); }
}
// The model a provider's saved key records when the key is added on account login.
const defaultModel=(id,models)=>(id==='google'?newestGemini(models,'flash'):id==='openai'?models.find(model=>model.id==='gpt-5.4-mini'):null)?.id||models[0]?.id;
export class AiConnectionStore {
  constructor(config,{catalog=()=>sdkConnectionCatalog(config),piApiCredential=provider=>readPiApiCredential(config,provider)}={}) {
    this.config=config;
    this.file=path.join(config.dataDir,'ai-connection.json');
    this.catalog=catalog;
    this.piApiCredential=piApiCredential;
    this.data=empty();
    this.queue=Promise.resolve();
  }
  async initialize() {
    let raw;
    try {raw=JSON.parse(await fs.readFile(this.file,'utf8'));}
    catch(error) {if(error.code==='ENOENT')return;throw new Error('Could not read private AI connection settings.');}
    if(raw?.version!==1 || !['account','api'].includes(raw.mode) || raw.mode==='api'&&!Object.hasOwn(supported,raw.provider))throw new Error('Invalid private AI connection settings.');
    const data={...empty(),mode:raw.mode,...(Object.hasOwn(supported,raw.provider)?{provider:raw.provider}:{})};
    if(Object.hasOwn(raw,'accountModel')) {
      if(!validModelId(raw.accountModel))throw new Error('Invalid private Pi account model.');
      data.accountModel=raw.accountModel;
    }
    if(Array.isArray(raw.disabledModels)) data.disabledModels=INSIGHT_CHOICES.filter(id=>raw.disabledModels.includes(id));
    if(Array.isArray(raw.addedModels)) data.addedModels=raw.addedModels.filter(item=>item&&knownSource(item.provider)&&validModelId(item.model)&&typeof item.name==='string');
    for(const id of Object.keys(supported)) {
      const entry=raw.providers?.[id];
      if(!entry)continue;
      if(!validKey(entry.key)||typeof entry.model!=='string'||!entry.model.trim()||entry.model.length>200)throw new Error('Invalid private AI connection settings.');
      data.providers[id]={key:entry.key,model:entry.model};
    }
    if(data.mode==='api'&&!data.providers[data.provider])throw new Error('Missing private AI connection credential.');
    this.data=data;
    await fs.chmod(this.file,0o600);
  }
  model() {
    return this.data.mode==='api'?{provider:this.data.provider,model:this.data.providers[this.data.provider].model}:{provider:PI_PROVIDER,model:this.data.accountModel};
  }
  async allowanceCatalog(savedRules) {
    const installed = await this.catalog().catch(() => []);
    const sources = [[PI_PROVIDER, 'Pi account'], ...Object.entries(supported).map(([id, name]) => [id, `${name} API`])];
    const catalog = sources.map(([id, name]) => ({ id, name, models: [...(installed.find(item => item.id === id)?.models ?? [])] }));
    for (const entry of [...savedRules, this.model()]) {
      const source = catalog.find(item => item.id === entry.provider);
      if (source && entry.model && !source.models.some(model => model.id === entry.model)) source.models.push({ id: entry.model, name: entry.model });
    }
    return catalog;
  }
  resolve() {
    return this.data.mode==='api'?{...this.model(),credential:{type:'api_key',key:this.data.providers[this.data.provider].key}}:null;
  }
  // Keyed choices (Haiku, Sonnet: Anthropic; Gemini Flash, Gemini Pro, Gemini 4 Hydrogen: Google) use the Admin's saved key for
  // that provider, else the plain API key in Pi's auth.
  resolveSavedApiKey(provider) {
    const key=this.data.providers[provider]?.key;
    return key?{type:'api_key',key}:null;
  }
  async providerCredential(provider) {
    return this.resolveSavedApiKey(provider)??(Object.hasOwn(KEY_NAMES,provider)?await this.piApiCredential(provider):null);
  }
  anthropicCredential() { return this.providerCredential('anthropic'); }
  haikuCredential() { return this.anthropicCredential(); }
  // Personal model choices for insights, questions and slides. Luna and Terra run on the server's Pi
  // account login; Haiku and Sonnet need an Anthropic key, Gemini Flash, Gemini Pro and Gemini 4 Hydrogen a Google
  // key. A choice is offered only when the installed Pi catalog has its model (Hydrogen needs Pi 1.7).
  async insightModels(providers, keySources) {
    providers??=await this.catalog().catch(()=>[]);
    const models=id=>providers.find(provider=>provider.id===id)?.models||[];
    const anthropic=models('anthropic');
    const saved=this.data.providers.anthropic;
    const keyed=keySources ? Boolean(keySources.anthropic) : Boolean(await this.providerCredential('anthropic'));
    const googleKeyed=keySources ? Boolean(keySources.google) : Boolean(await this.providerCredential('google'));
    const apiKeyed={anthropic:keyed,google:googleKeyed,openai:Boolean(this.data.providers.openai?.key)};
    const google=models('google');
    const savedGoogle=this.data.providers.google?.model;
    const gemini=tier=>{const family=google.filter(model=>GEMINI_TIERS[tier].test(model.id));return family.find(model=>model.id===savedGoogle)||newestGemini(family,tier);};
    const pick=(pattern,preferred)=>{
      const family=anthropic.filter(model=>pattern.test(model.id));
      return family.find(model=>model.id===saved?.model)||preferred.map(id=>family.find(model=>model.id===id)).find(Boolean)||family[0];
    };
    const haiku=pick(/haiku/i,['claude-haiku-5-5','claude-haiku-4-5']);
    const sonnet=anthropic.find(model=>model.id===SONNET_MODEL);
    const terra=models(PI_PROVIDER).find(model=>model.id===TERRA_MODEL);
    const keyedChoice=(id,name,model,missing,provider='anthropic',hasKey=keyed)=>({id,name,provider,model:model?.id||'',available:Boolean(hasKey&&model),reason:!hasKey?`Configure the ${KEY_NAMES[provider]} API key in Pi or Admin AI settings.`:!model?missing:''});
    return [
      {id:'luna',name:'Luna',provider:PI_PROVIDER,model:PI_MODEL,available:true},
      {id:'terra',name:'Terra',provider:PI_PROVIDER,model:TERRA_MODEL,available:Boolean(terra),reason:terra?'':'GPT 6.1 Terra needs Pi 1.5 or later on the server.'},
      keyedChoice('haiku','Haiku',haiku,'Haiku is unavailable in the installed Pi catalog.'),
      keyedChoice('sonnet','Sonnet',sonnet,'Sonnet 5.5 is unavailable in the installed Pi catalog.'),
      keyedChoice('gemini-flash','Gemini Flash',gemini('flash'),'Gemini Flash is unavailable in the installed Pi catalog.','google',googleKeyed),
      keyedChoice('gemini-pro','Gemini Pro',gemini('pro'),'Gemini Pro is unavailable in the installed Pi catalog.','google',googleKeyed),
      keyedChoice('gemini-hydrogen','Gemini 4 Hydrogen',google.find(model=>model.id===HYDROGEN_MODEL),'Gemini 4 Hydrogen needs Pi 1.7 or later on the server.','google',googleKeyed),
      ...this.data.addedModels.map(({provider,model,name})=>{
        const inCatalog=models(provider).some(item=>item.id===model);
        const hasKey=provider===PI_PROVIDER||apiKeyed[provider];
        const reason=!inCatalog?'This model is unavailable in the installed Pi catalog.':!hasKey?`Configure a ${supported[provider]} API key in AI connection.`:'';
        return {id:catalogChoiceId(provider,model),name,provider,model,available:!reason,reason,added:true};
      }),
    ];
  }
  async selectableModels() {
    const models=await this.insightModels();
    return models.filter(model=>!this.data.disabledModels.includes(model.id));
  }
  async resolveSelectableModel(choice) {
    if(this.data.disabledModels.includes(choice)) throw fail('This model is turned off for personal selection by an administrator.',403);
    return this.resolveInsightModel(choice);
  }
  async resolveInsightModel(choice='default') {
    if(choice==='default')return {...this.model(),connection:this.resolve()};
    if(choice==='luna')return {provider:PI_PROVIDER,model:PI_MODEL,connection:null};
    if(!INSIGHT_CHOICES.includes(choice)&&!(isCatalogModelChoice(choice)&&this.data.addedModels.some(item=>catalogChoiceId(item.provider,item.model)===choice)))
      throw fail('Choose Admin default or a model offered by an administrator.');
    const item=(await this.insightModels()).find(item=>item.id===choice);
    if(!item?.available)throw fail(item?.reason||'This model is unavailable.',503);
    // Account-login choices carry no credential: the Pi worker uses the server's own Pi login.
    if(item.provider===PI_PROVIDER)return {provider:item.provider,model:item.model,connection:null};
    const credential=await this.providerCredential(item.provider);
    if(!credential)throw fail(`The ${supported[item.provider]} API key is no longer available. Check Pi or Admin AI settings.`,503);
    return {provider:item.provider,model:item.model,connection:{provider:item.provider,model:item.model,credential}};
  }
  async probeTarget(input) {
    if(input?.target==='default') return this.resolveInsightModel();
    if(input?.target==='model'&&input.modelChoice!=='default') return this.resolveInsightModel(input.modelChoice??null);
    if(input?.target!=='provider'||!Object.hasOwn(supported,input.provider)) throw fail('Choose a connection or model to test.');
    const {provider,model}=input;
    const catalog=await this.catalog();
    if(!catalog.find(item=>item.id===provider)?.models.some(item=>item.id===model))
      throw fail('Choose a model available in the installed Pi SDK.');
    const credential=await this.providerCredential(provider);
    if(!credential) throw fail('Save an API key for this provider before testing it.');
    return {provider,model,connection:{provider,model,credential}};
  }
  async publicSettings() {
    let providers=[],catalogError='';
    try {providers=await this.catalog();}catch(error){catalogError=error.status?error.message:'The Pi SDK model catalog is unavailable.';providers=Object.entries(supported).map(([id,name])=>({id,name,models:[]}));}
    const configuredProviders=await Promise.all(Object.entries(supported).map(async ([id,name])=>{
      const saved=this.data.providers[id];
      const catalogModels=providers.find(provider=>provider.id===id)?.models??[];
      const keySource=saved?'settings':Object.hasOwn(KEY_NAMES,id)&&await this.piApiCredential(id)?'pi':null;
      return {id,name,models:catalogModels,apiKeyConfigured:Boolean(saved),keySource,model:saved?.model||''};
    }));
    const keySources=Object.fromEntries(configuredProviders.map(({id,keySource})=>[id,keySource]));
    const selectableModels=(await this.insightModels(providers,keySources)).map(model=>({
      ...model,
      enabled:!this.data.disabledModels.includes(model.id),
    }));
    const accountModels=providers.find(provider=>provider.id===PI_PROVIDER)?.models??[];
    const models=accountModels.some(item=>item.id===PI_MODEL)?accountModels:[{id:PI_MODEL,name:'Luna'},...accountModels];
    return {mode:this.data.mode,...this.model(),account:{provider:PI_PROVIDER,model:this.data.accountModel,models},connectionTestAvailable:true,defaultModelConfigurable:true,
      providers:configuredProviders,selectableModels,
      ...(catalogError?{catalogError}:{})};
  }
  update(input) {
    const task=this.queue.catch(()=>{}).then(async()=>{
      if(!input||!['account','api','credential','model-access','catalog-model'].includes(input.mode))throw fail('Choose an AI connection setting to update.');
      const next=structuredClone(this.data);
      if(Object.hasOwn(input,'accountModel')) {
        if(input.mode!=='account'||!validModelId(input.accountModel))throw fail('Choose a valid Pi account model.');
        if(input.accountModel!==PI_MODEL&&!(await this.catalog()).find(item=>item.id===PI_PROVIDER)?.models.some(item=>item.id===input.accountModel))
          throw fail('Choose a Pi account model available in the installed Pi SDK.');
        next.accountModel=input.accountModel;
      }
      const credentialOnly=input.mode==='credential';
      if(input.mode==='model-access') {
        const {modelChoice,enabled}=input;
        if(!INSIGHT_CHOICES.includes(modelChoice)||typeof enabled!=='boolean') throw fail('Choose a listed model and whether to offer it.');
        next.disabledModels=INSIGHT_CHOICES.filter(id=>id===modelChoice?!enabled:next.disabledModels.includes(id));
      }
      if(input.mode==='catalog-model') {
        const {provider,model,enabled}=input;
        if(!knownSource(provider)||!validModelId(model)||typeof enabled!=='boolean')throw fail('Choose a model from the catalog.');
        const entries=next.addedModels.filter(item=>item.provider!==provider||item.model!==model);
        if(enabled) {
          const item=(await this.catalog()).find(item=>item.id===provider)?.models.find(item=>item.id===model);
          if(!item)throw fail('Choose a model available in the installed Pi SDK.');
          entries.push({provider,model,name:item.name||model});
        }
        next.addedModels=entries;
      }
      // On account login a key can still be saved, for personal choices (Haiku, Sonnet, Gemini): the provider keeps
      // its saved model, else a default from the catalog, and the server default stays on the Pi login.
      const keyOnly=credentialOnly||input.mode==='account'&&input.clearApiKey!==true&&Object.hasOwn(input,'apiKey');
      if(input.mode==='api'||input.mode==='account'&&input.clearApiKey===true||keyOnly) {
        const id=input.provider;
        if(!Object.hasOwn(supported,id))throw fail('Choose a supported AI provider.');
        if(input.clearApiKey===true) {
          if(input.mode==='api')throw fail('Switch to account login before removing this API key.');
          if(credentialOnly&&next.mode==='api'&&next.provider===id)throw fail('Choose another default connection before removing this API key.',409);
          delete next.providers[id];
        } else {
          let model=credentialOnly?next.providers[id]?.model:undefined;
          if(!model) {
            const models=(await this.catalog()).find(provider=>provider.id===id)?.models||[];
            const known=value=>models.some(item=>item.id===value);
            model=keyOnly?[next.providers[id]?.model,input.model].find(known)||defaultModel(id,models):input.model;
            if(!known(model))throw fail('Choose a model available in the installed Pi SDK.');
          }
          if(Object.hasOwn(input,'apiKey')&&typeof input.apiKey!=='string')throw fail('Enter a plain-text API key.');
          const key=Object.hasOwn(input,'apiKey')?input.apiKey.trim():next.providers[id]?.key;
          if(!validKey(key))throw fail('Enter an API key without spaces or command syntax (up to 4096 characters).');
          next.providers[id]={key,model};
          if(!keyOnly)next.provider=id;
        }
      }
      if(input.mode==='account'||input.mode==='api')next.mode=input.mode;
      const temp=this.file+'.'+crypto.randomUUID()+'.tmp';
      try {await fs.writeFile(temp,JSON.stringify(next),{mode:0o600});await fs.rename(temp,this.file);}
      catch {throw fail('Could not save the private AI connection settings.',503);}
      finally {await fs.rm(temp,{force:true});}
      this.data=next;
      return this.publicSettings();
    });
    this.queue=task.catch(()=>{});
    return task;
  }
}

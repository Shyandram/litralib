import { modelTokenSummary } from './pi-token-estimate.js?v=1';

const el=(tag,text='',cls='')=>{const node=document.createElement(tag);node.textContent=text;node.className=cls;return node;};
const field=(text,input)=>{const label=el('label',text);label.append(input);return label;};
const button=(text,action,cls='button ghost')=>{const node=el('button',text,cls);node.type='button';node.onclick=action;return node;};
const keyStatus=item=>item.keySource==='pi'?'API key from Pi':item.apiKeyConfigured?'API key saved':'No API key';
export function createAiConnectionView({host,api,isAdmin,onSaved=()=>{}}) {
  let version=0;
  let probeController=null;
  function cancelProbe(){probeController?.abort();probeController=null;}
  function reset(){cancelProbe();version++;host.replaceChildren();}
  async function load(){
    cancelProbe();
    const current=++version;
    if(!isAdmin())return reset();
    host.replaceChildren(el('p','Loading AI connection…','muted'));
    try{const data=await api('/api/admin/ai-connection');if(current===version&&isAdmin())draw(data);}
    catch(error){if(current===version&&isAdmin()){host.replaceChildren(el('p',error.message,'form-error'),button('Retry loading AI connection',load));}}
  }
  // shown: the provider to keep on screen after a save (a key saved on account login does not change data.provider).
  function draw(data,message='',shown=''){
    host.replaceChildren();
    const activeProvider=data.providers.find(item=>item.id===data.provider);
    const active=el('div','','ai-connection-current');
    const defaultResult=el('small','','ai-test-result');defaultResult.setAttribute('role','status');
    const defaultTest=button('Test default',()=>void testConnection({target:'default'},defaultResult));
    const defaultDetails=el('div',`Admin default: ${activeProvider?.name||'Pi account'} · ${data.model}`);
    defaultDetails.append(el('small',modelTokenSummary(data.tokenAverages,data),'ai-test-result muted'),defaultResult);
    active.append(defaultDetails);
    if(data.connectionTestAvailable)active.append(defaultTest);
    const overview=el('ul','','ai-provider-list');
    overview.setAttribute('aria-label','API providers');
    const form=el('form','','settings-form ai-connection-form');
    form.setAttribute('aria-label','AI connection settings');
    const fields=el('fieldset','','ai-connection-fields');
    fields.append(el('legend','Connection and credentials','sr-only'));
    const mode=el('select');mode.name='mode';
    mode.append(new Option('Pi account login (existing server login)','account'),new Option('API key','api'));mode.value=data.mode;
    fields.append(field('Connection method',mode));
    const apiFields=el('div','','ai-api-fields');
    const provider=el('select');provider.name='provider';
    for(const item of data.providers)provider.append(new Option(item.name,item.id));
    provider.value=[shown,data.provider].find(id=>data.providers.some(item=>item.id===id))||data.providers[0]?.id||'';
    const model=el('select');model.name='model';
    model.setAttribute('aria-label','Model');
    const providerEstimate=el('small','','muted');providerEstimate.setAttribute('aria-live','polite');
    const key=el('input');key.type='password';key.name='apiKey';key.autocomplete='off';key.maxLength=4096;key.spellcheck=false;key.autocapitalize='none';
    key.id='ai-provider-api-key';
    const keyLabel=el('label','API key');keyLabel.htmlFor=key.id;
    const reveal=button('Show key',()=>{const hidden=key.type==='password';key.type=hidden?'text':'password';reveal.textContent=hidden?'Hide key':'Show key';reveal.setAttribute('aria-pressed',String(hidden));});
    reveal.setAttribute('aria-controls',key.id);reveal.setAttribute('aria-pressed','false');
    const keyControl=el('div','','ai-key-control');keyControl.append(key,reveal);
    const keyField=el('div','','ai-key-field');keyField.append(keyLabel,keyControl);
    const saved=el('p','','ai-key-status');saved.setAttribute('role','status');
    const remove=button('Remove saved key',()=>void submit({mode:provider.value===activeProvider?.id?'account':'credential',provider:provider.value,clearApiKey:true}));
    const saveKey=button('Save API key only',()=>void submit({mode:'credential',provider:provider.value,apiKey:key.value.trim()}));
    const providerResult=el('small','','ai-test-result');providerResult.setAttribute('role','status');
    const providerTest=button('Test API connection',()=>void testConnection({target:'provider',provider:provider.value,model:model.value},providerResult));
    const keyActions=el('div','','ai-setting-actions');keyActions.append(saveKey,remove);
    if(data.connectionTestAvailable)keyActions.append(providerTest);
    const modelField=field('Model',model);
    modelField.append(providerEstimate);
    apiFields.append(field('AI provider',provider),modelField,keyField,saved,keyActions,providerResult);
    fields.append(apiFields);
    const note=el('p','One key per provider covers its models. Save API key only keeps Admin default. Tests use saved credentials and send a short request that may incur provider charges.','muted');
    fields.append(note);
    const error=el('p','','form-error');error.setAttribute('role','alert');
    const status=el('p',message,'ai-connection-status');status.setAttribute('role','status');
    const save=button('Save AI connection',()=>{},'button primary');save.type='submit';
    fields.append(save);
    form.append(fields,error,status);
    const modelAccess=el('fieldset','','ai-model-access');
    const modelHelp=el('p','Choose which models eligible accounts can select. Admin default is always available.','muted');
    const modelStatus=el('p','','ai-connection-status');modelStatus.setAttribute('role','status');
    const modelError=el('p','','form-error');modelError.setAttribute('role','alert');
    const reload=button('Reload connection',load);
    if(data.catalogError)host.append(el('p',data.catalogError,'form-error'));
    host.append(active,overview,form,modelAccess,modelError,modelStatus,reload);
    for(const item of data.providers){
      const row=el('li');
      const details=el('div');
      details.append(el('strong',item.name),el('small',keyStatus(item),'muted'));
      const action=item.apiKeyConfigured?'Manage':'Add';
      row.append(details,button(`${action} ${item.name} key`,()=>{
        if(fields.disabled)return;
        if(provider.value!==item.id){provider.value=item.id;refreshProvider();}
        key.focus();
      }));
      overview.append(row);
    }
    const modelList=el('ul','','ai-provider-list');
    const catalogFields=el('div','','ai-model-catalog');
    const catalogSource=el('select');
    const catalogModel=el('select');
    const filter=el('input');filter.type='search';
    const addModel=button('Add model',()=>void submit({mode:'catalog-model',provider:catalogSource.value,model:catalogModel.value,enabled:true}));
    catalogFields.append(field('Model source',catalogSource),field('Filter models',filter),field('Model to add',catalogModel),addModel);
    let modelSettings=data;
    const sources=[{id:data.account.provider,name:'Pi account',models:data.account.models||[]},...data.providers.map(provider=>({...provider,name:`${provider.name} API`}))];
    catalogSource.append(...sources.map(source=>new Option(source.name,source.id)));
    function refreshCatalog(){
      const models=sources.find(source=>source.id===catalogSource.value)?.models||[];
      const query=filter.value.trim().toLowerCase();
      const retained=catalogModel.value;
      const offered=new Set(modelSettings.selectableModels.filter(item=>item.provider===catalogSource.value&&item.enabled).map(item=>item.model));
      const choices=models.filter(item=>!offered.has(item.id)&&`${item.name} ${item.id}`.toLowerCase().includes(query));
      catalogModel.replaceChildren(...choices.map(item=>new Option(item.name===item.id?item.name:`${item.name} · ${item.id}`,item.id)));
      if(choices.some(item=>item.id===retained))catalogModel.value=retained;
      if(!choices.length)catalogModel.append(new Option('No matching models',''));
      addModel.disabled=!choices.length;
    }
    catalogSource.onchange=()=>{filter.value='';refreshCatalog();};
    filter.oninput=refreshCatalog;
    function renderPersonalModels(settings){
      modelSettings=settings;
      modelList.replaceChildren();
      for(const item of settings.selectableModels||[]){
        const row=el('li');
        const details=el('div');
        const source=settings.providers.find(provider=>provider.id===item.provider);
        const transport=source?`${source.name} API${source.keySource==='pi'?' · key from Pi':''}`:'Pi account';
        details.append(el('strong',item.name),el('small',item.model?`${transport} · ${item.model}`:transport,'muted'));
        if(item.model)details.append(el('small',modelTokenSummary(settings.tokenAverages,item),'muted'));
        if(!item.available)details.append(el('small',item.reason,'muted'));
        const actions=el('div','','ai-model-actions');
        if(item.added){
          const remove=button('Remove',()=>void submit({mode:'catalog-model',provider:item.provider,model:item.model,enabled:false}));
          remove.setAttribute('aria-label',`Remove ${item.name}`);actions.append(remove);
        }else{
          const control=el('input');control.type='checkbox';control.checked=item.enabled;
          control.setAttribute('aria-label',`Offer ${item.name}`);
          control.onchange=()=>void submit({mode:'model-access',modelChoice:item.id,enabled:control.checked},control);
          const toggle=el('label','','switch-label');toggle.append(control,el('span','Offer'));actions.append(toggle);
        }
        if(data.connectionTestAvailable&&item.available){
          const result=el('small','','ai-test-result');result.setAttribute('role','status');details.append(result);
          const test=button('Test',()=>void testConnection({target:'model',modelChoice:item.id},result));
          test.setAttribute('aria-label',`Test ${item.name}`);actions.append(test);
        }
        row.append(details,actions);modelList.append(row);
      }
      if(settings.account.models)refreshCatalog();
    }
    renderPersonalModels(data);
    modelAccess.append(el('legend','Personal model choices'),modelHelp);
    if(data.account.models)modelAccess.append(catalogFields);
    modelAccess.append(modelList);
    function refreshProvider(){
      const item=data.providers.find(item=>item.id===provider.value);
      model.replaceChildren(...(item?.models||[]).map(item=>new Option(item.name,item.id)));
      const preferred=item?.model||(item?.models.some(m=>m.id==='gpt-5.4-mini')?'gpt-5.4-mini':item?.models[0]?.id);
      if(item?.models.some(option=>option.id===preferred))model.value=preferred;
      refreshProviderEstimate();
      providerTest.disabled=!item?.keySource||!model.value;
      providerResult.textContent='';
      key.value='';key.type='password';reveal.textContent='Show key';reveal.setAttribute('aria-pressed','false');
      key.placeholder=item?.apiKeyConfigured?'Saved on server · enter a new key to replace':'Paste your '+(item?.name||'provider')+' API key';
      saved.textContent=item?.apiKeyConfigured?'Saved key on server · value hidden':item?.keySource==='pi'?'Personal models use the API key from Pi':'No saved API key for this provider';
      remove.hidden=!item?.apiKeyConfigured;
      remove.textContent=item?.id===activeProvider?.id?'Remove key and use account login':'Remove saved key';
      saveKey.disabled=true;
    }
    function refreshProviderEstimate(){
      providerEstimate.textContent=model.value?modelTokenSummary(data.tokenAverages,{provider:provider.value,model:model.value}):'';
    }
    // Account login still shows provider and key (for personal keyed choices); the model applies only to API mode.
    function refreshMode(){const api=mode.value==='api';modelField.hidden=!api;model.disabled=!api;}
    refreshProvider();refreshMode();
    key.oninput=()=>{saveKey.disabled=!key.value.trim();};
    provider.onchange=refreshProvider;mode.onchange=()=>{key.value='';key.oninput();refreshMode();};
    model.onchange=()=>{providerResult.textContent='';refreshProviderEstimate();};
    form.onsubmit=event=>{event.preventDefault();const body={mode:mode.value};if(mode.value==='api'){body.provider=provider.value;body.model=model.value;if(key.value.trim())body.apiKey=key.value.trim();}else if(key.value.trim()){body.provider=provider.value;body.apiKey=key.value.trim();}void submit(body);};
    function setBusy(busy){fields.disabled=busy;modelAccess.disabled=busy;reload.disabled=busy;defaultTest.disabled=busy;}
    async function testConnection(body,feedback){
      if(!isAdmin()||fields.disabled)return;
      const controller=new AbortController();
      probeController=controller;
      setBusy(true);
      feedback.classList.remove('form-error');feedback.textContent='Testing connection…';
      try{
        const result=await api('/api/admin/ai-connection/test',{method:'POST',body,signal:controller.signal});
        if(controller.signal.aborted)return;
        const time=new Date(result.testedAt).toLocaleTimeString();
        feedback.classList.toggle('form-error',!result.valid);
        feedback.textContent=result.valid?`Connection valid · ${result.model} · ${time}`:`Could not verify ${result.model} · ${time}. ${result.reason}`;
      }catch(failure){
        if(!controller.signal.aborted){feedback.classList.add('form-error');feedback.textContent=failure.message;}
      }finally{
        if(probeController===controller){probeController=null;setBusy(false);}
      }
    }
    async function submit(body,toggle){
      if(!isAdmin()||fields.disabled)return;
      const current=version;
      const manageModel=toggle||body.mode==='catalog-model';
      const feedback=manageModel?modelStatus:status;
      const failureMessage=manageModel?modelError:error;
      setBusy(true);failureMessage.textContent='';feedback.textContent='Saving…';key.type='password';reveal.textContent='Show key';reveal.setAttribute('aria-pressed','false');
      try{
        const updated=await api('/api/admin/ai-connection',{method:'PATCH',body});
        if(current!==version||!isAdmin())return;
        if(toggle){
          const changed=updated.selectableModels.find(choice=>choice.id===body.modelChoice);
          toggle.checked=changed.enabled;
          modelSettings=updated;
          if(updated.account.models)refreshCatalog();
          feedback.textContent=`${changed.name} ${changed.enabled?'offered':'turned off'} for personal selection.`;
        }else if(body.mode==='catalog-model'){
          renderPersonalModels(updated);
          feedback.textContent=`${body.model} ${body.enabled?'added to':'removed from'} personal model choices.`;
        }else{
          const message=body.mode==='credential'?(body.clearApiKey?'API key removed.':'API key saved.'):'AI connection saved.';
          draw(updated,message,body.provider);
        }
        void Promise.resolve(onSaved()).catch(()=>{});
      }catch(failure){if(current===version&&isAdmin()){if(toggle)toggle.checked=!body.enabled;failureMessage.textContent=failure.message;feedback.textContent='';}}
      finally{if(current===version&&form.isConnected){setBusy(false);if(toggle)toggle.focus();else if(body.mode==='catalog-model')filter.focus();}}
    }
  }
  return {load,reset};
}

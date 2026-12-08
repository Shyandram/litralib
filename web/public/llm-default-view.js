import { modelTokenSummary } from './pi-token-estimate.js?v=1';

function element(tag, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

function field(text, control) {
  const label = element('label', text);
  label.append(control);
  return label;
}

export function createLlmDefaultView({ host, api, isAdmin, onSaved, onManage }) {
  let generation = 0;

  function reset() {
    generation++;
    host.replaceChildren();
  }

  async function load() {
    reset();
    if (!isAdmin()) return;
    const current = generation;
    host.append(element('p', 'Loading the default model…', 'muted'));
    try {
      const settings = await api('/api/admin/ai-connection');
      if (!settings.defaultModelConfigurable) throw new Error('The default model picker will be available after the server update.');
      if (current === generation && isAdmin()) draw(settings);
    } catch (error) {
      if (current !== generation || !isAdmin()) return;
      const retry = element('button', 'Retry', 'button ghost');
      retry.type = 'button';
      retry.onclick = load;
      host.replaceChildren(element('p', error.message, 'form-error'), retry);
    }
  }

  function draw(settings, message = '') {
    const sources = [
      { ...settings.account, id: settings.account.provider, name: 'Pi account' },
      ...settings.providers.filter(provider => provider.apiKeyConfigured).map(provider => ({ ...provider, name: `${provider.name} API` })),
    ];
    const form = element('form', '', 'settings-form');
    form.setAttribute('aria-label', 'Admin default model');
    const source = element('select');
    source.append(...sources.map(item => new Option(item.name, item.id)));
    source.value = settings.provider;
    const model = element('select');
    const summary = element('p', '', 'muted');
    summary.setAttribute('aria-live', 'polite');
    const actions = element('div', '', 'ai-setting-actions');
    const save = element('button', 'Save default model', 'button primary');
    const manage = element('button', 'Manage API keys', 'button ghost');
    manage.type = 'button';
    manage.onclick = onManage;
    actions.append(save, manage);
    const notice = element('p', message || settings.catalogError, 'muted');
    notice.setAttribute('role', 'status');
    notice.hidden = !notice.textContent;
    const active = sources.find(item => item.id === settings.provider);
    form.append(element('h4', 'Admin default'), element('p', `${active?.name ?? settings.provider} · ${settings.model}`, 'muted'),
      field('Source for Admin default', source), field('Default model', model), summary, actions, notice);
    host.replaceChildren(form);

    let saving = false;
    const current = generation;
    function updateEstimate() {
      save.disabled = saving || !model.value || model.selectedOptions[0]?.disabled
        || (source.value === settings.provider && model.value === settings.model);
      summary.textContent = model.value ? modelTokenSummary(settings.tokenAverages, { provider: source.value, model: model.value }) : 'No models are available from this source.';
    }
    function updateModels() {
      const selected = sources.find(item => item.id === source.value);
      const models = selected?.models ?? [];
      model.replaceChildren(...models.map(item => new Option(item.name === item.id ? item.id : `${item.name} · ${item.id}`, item.id)));
      if (selected?.model) {
        if (!models.some(item => item.id === selected.model)) {
          const unavailable = new Option(`${selected.model} · unavailable`, selected.model);
          unavailable.disabled = true;
          model.prepend(unavailable);
        }
        model.value = selected.model;
      }
      model.disabled = !models.length;
      updateEstimate();
    }
    source.onchange = updateModels;
    model.onchange = updateEstimate;
    updateModels();
    form.onsubmit = async event => {
      event.preventDefault();
      if (!isAdmin() || save.disabled) return;
      const body = source.value === settings.account.provider
        ? { mode: 'account', accountModel: model.value }
        : { mode: 'api', provider: source.value, model: model.value };
      saving = true;
      save.disabled = source.disabled = model.disabled = true;
      notice.hidden = false;
      notice.textContent = 'Saving…';
      try {
        const updated = await api('/api/admin/ai-connection', { method: 'PATCH', body });
        if (current !== generation || !isAdmin()) return;
        draw(updated, 'Default model saved.');
        void onSaved?.();
      } catch (error) {
        if (current !== generation || !isAdmin()) return;
        notice.textContent = error.message;
        saving = source.disabled = model.disabled = false;
        updateEstimate();
      }
    };
  }

  return { load, reset };
}

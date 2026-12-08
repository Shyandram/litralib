const roles = { admin: 'Admin', 'editor-pro': 'Editor Pro', editor: 'Editor', 'user-pro': 'User Pro' };
const budgets = { requests: 'Weekly requests', regular: 'Weekly regular units', grace: 'Weekly grace units' };

function element(tag, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function field(name, control) {
  const label = element('label', name);
  control.setAttribute('aria-label', name);
  label.append(control);
  return label;
}

function number(value, max) {
  const input = element('input');
  input.type = 'number';
  input.min = '0';
  input.step = '1';
  input.max = String(max);
  input.value = value;
  return input;
}

export function allowanceSummary(usage) {
  const remaining = usage.remaining.toLocaleString();
  if (usage.mode !== 'tokens') return `${(usage.settled ?? usage.used).toLocaleString()} / ${usage.limit.toLocaleString()} requests used${usage.reserved ? ` · ${usage.reserved.toLocaleString()} reserved` : ''} · ${remaining} remaining`;
  const units = `${usage.settled.toLocaleString()} settled · ${usage.reserved.toLocaleString()} reserved`;
  const balance = `${usage.regularRemaining.toLocaleString()} regular left · ${usage.graceRemaining.toLocaleString()} grace left`;
  return `Token cost units · ${units} · ${balance}${usage.overrun ? ` · ${usage.overrun.toLocaleString()} over budget` : ''}`;
}

export function createPiAllowanceView({ host, api, onSaved }) {
  const status = element('p', '', 'muted');
  status.setAttribute('role', 'status');
  const form = element('form', '', 'allowance-form');
  const refresh = element('button', 'Reload policy', 'button ghost');
  refresh.type = 'button';
  host.append(element('h4', 'Allowance policy'), refresh, form, status);
  let request = 0;

  function draw({ policy, catalog }) {
    const mode = element('select');
    mode.append(new Option('Requests', 'requests'), new Option('Token cost', 'tokens'));
    mode.value = policy.mode;
    const roleControls = new Map();
    const roleFields = element('div', '', 'allowance-roles');
    for (const [role, name] of Object.entries(roles)) {
      const card = element('fieldset', '', 'allowance-role');
      card.append(element('legend', name));
      const entries = [];
      for (const [key, label] of Object.entries(budgets)) {
        const input = number(policy.roles[role][key], 1_000_000_000_000);
        input.required = true;
        const wrapper = field(label, input);
        card.append(wrapper);
        entries.push({ key, input, wrapper });
      }
      roleFields.append(card);
      roleControls.set(role, entries);
    }
    const updateMode = () => {
      for (const entries of roleControls.values()) for (const { key, input, wrapper } of entries) {
        wrapper.hidden = input.disabled = (key === 'requests') !== (mode.value === 'requests');
      }
    };
    mode.addEventListener('change', updateMode);
    updateMode();

    const ruleList = element('div', '', 'allowance-rules');
    const ruleControls = new Map();
    const add = element('button', 'Add rule', 'button ghost');
    add.type = 'button';
    function appendRule(rule) {
      const row = element('fieldset', '', 'allowance-rule');
      const source = element('select');
      const model = element('select');
      const enabled = element('input');
      enabled.type = 'checkbox';
      enabled.checked = rule.enabled;
      const rate = number(rule.rate ?? '', 1_000_000);
      rate.placeholder = 'Inherit';
      const remove = element('button', 'Remove rule', 'button ghost');
      remove.type = 'button';
      for (const entry of catalog) source.add(new Option(entry.name, entry.id));
      source.value = rule.provider;
      function updateModels(selected = '') {
        model.replaceChildren(new Option('All models', ''));
        for (const choice of catalog.find(entry => entry.id === source.value)?.models ?? []) model.add(new Option(choice.name, choice.id));
        model.value = selected;
      }
      updateModels(rule.model);
      source.addEventListener('change', () => updateModels());
      remove.addEventListener('click', () => { ruleControls.delete(row); row.remove(); add.focus(); });
      row.append(field('Source', source), field('Model', model), field('Units per 100 tokens', rate), field('Allow new tasks', enabled), remove);
      ruleControls.set(row, { source, model, enabled, rate });
      ruleList.append(row);
      return source;
    }
    for (const rule of policy.rules) appendRule(rule);
    add.disabled = !catalog.length;
    add.addEventListener('click', () => appendRule({ provider: catalog[0].id, model: '', enabled: true, rate: null }).focus());
    const save = element('button', 'Save allowance policy', 'button primary');
    save.type = 'submit';
    form.replaceChildren(field('Accounting mode', mode), roleFields, element('h5', 'Source and model rules'),
      element('p', 'A source rule applies to all its models. A model can inherit the source rate or set its own. The default is 100 units per 100 tokens.', 'muted'), ruleList, add, save);
    form.onsubmit = async event => {
      event.preventDefault();
      const next = {
        mode: mode.value,
        roles: Object.fromEntries([...roleControls].map(([role, entries]) => [role, Object.fromEntries(entries.map(({ key, input }) => [key, input.valueAsNumber]))])),
        rules: [...ruleControls.values()].map(({ source, model, enabled, rate }) => ({ provider: source.value, model: model.value, enabled: enabled.checked, rate: rate.value === '' ? null : rate.valueAsNumber })),
      };
      if (Object.values(next.roles).some(budget => Object.values(budget).some(value => !Number.isSafeInteger(value) || value < 0 || value > 1_000_000_000_000))) {
        status.textContent = 'Enter valid budgets in both modes before saving.';
        return;
      }
      const sequence = ++request;
      save.disabled = refresh.disabled = true;
      status.textContent = 'Saving…';
      try {
        const data = await api('/api/admin/pi/allowance', { method: 'PATCH', body: next });
        if (sequence !== request) return;
        draw(data);
        status.textContent = 'Saved. The policy applies to new tasks.';
        onSaved();
      } catch (error) { if (sequence === request) status.textContent = error.message; }
      finally { if (sequence === request) save.disabled = refresh.disabled = false; }
    };
  }

  async function load() {
    const sequence = ++request;
    form.hidden = true;
    refresh.disabled = true;
    status.textContent = 'Loading allowance policy…';
    try {
      const data = await api('/api/admin/pi/allowance');
      if (sequence !== request) return;
      draw(data);
      form.hidden = false;
      status.textContent = '';
    } catch (error) {
      if (sequence === request) status.textContent = error.status === 404 ? 'Allowance policy becomes available after the server update.' : error.message;
    }
    finally { if (sequence === request) refresh.disabled = false; }
  }
  refresh.addEventListener('click', load);
  return { load };
}

// Personal model preference only. Provider credentials never enter this view.
import { modelTokenSummary } from './pi-token-estimate.js?v=1';

export function createPiModelChoice({ identity }) {
  const mounts = new Map();
  let choice = 'default', usage = null, loadedAccount = null;
  const storageKey = () => 'litralib-pi-model:' + (identity()?.accountId || '');
  function draw(label, { select, caption, estimate, features, title }) {
    label.hidden = !usage;
    select.hidden = !usage?.canChooseModel;
    caption.textContent = select.hidden ? `Admin default${usage?.model ? ` · ${usage.model}` : ''}` : title;
    select.replaceChildren(new Option('Admin default' + (usage?.model ? ' · ' + usage.model : ''), 'default'));
    for (const item of usage?.modelChoices || []) {
      const option = new Option(item.name + (item.available ? ' · ' + item.model : ' · Admin setup required'), item.id);
      option.disabled = !item.available;
      option.title = item.reason || item.model;
      select.append(option);
    }
    select.value = choice;
    const target = choice === 'default' ? usage : usage?.modelChoices?.find(item => item.id === choice);
    estimate.textContent = modelTokenSummary(usage?.tokenAverages, target, features, true);
  }
  function redraw() {
    for (const [label, controls] of mounts) { if (!label.isConnected) mounts.delete(label); else draw(label, controls); }
  }
  return {
    mount({ features = ['summarize', 'ask', 'slides'], title = 'Model for insights, questions and slides' } = {}) {
      const label = document.createElement('label');
      label.className = 'pi-model-choice';
      const caption = document.createElement('span');
      const select = document.createElement('select');
      select.setAttribute('aria-label', title);
      select.onchange = () => {
        if (!usage?.canChooseModel) return;
        choice = select.value;
        try { localStorage.setItem(storageKey(), choice); } catch {}
        redraw();
      };
      const estimate = document.createElement('small');
      estimate.className = 'pi-model-token-estimate';
      estimate.setAttribute('aria-live', 'polite');
      const help = document.createElement('small');
      help.textContent = 'Insights, questions and slides share your weekly allowance. Regeneration replaces shared insights or slides. Research map reviews use Admin default.';
      label.append(caption, select, estimate, help);
      const controls = { select, caption, estimate, features, title };
      mounts.set(label, controls);
      draw(label, controls);
      return label;
    },
    update(value) {
      usage = value;
      if (loadedAccount !== identity()?.accountId) {
        loadedAccount = identity()?.accountId;
        try { choice = localStorage.getItem(storageKey()) || 'default'; } catch { choice = 'default'; }
      }
      if (!usage.canChooseModel || choice !== 'default' && !usage.modelChoices?.some(item => item.id === choice && item.available)) choice = 'default';
      redraw();
    },
    value: () => usage?.canChooseModel ? choice : undefined,
    reset() { choice = 'default'; usage = null; loadedAccount = null; redraw(); },
  };
}

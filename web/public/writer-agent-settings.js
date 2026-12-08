// Writer Agent settings (Admin): the model and effort Writer's Agent uses by default, whether Editor Pro and User Pro
// may choose their own, how many file actions a request may take, and how many Writer requests run at once.
// Paper insights keep their own settings. Model names come from the library's model list; text is set, never HTML.
import { modelTokenAverage, tokenAverageText } from './pi-token-estimate.js?v=1';

const el = (tag, text = '', cls = '') => { const node = document.createElement(tag); node.textContent = text; node.className = cls; return node; };
const field = (text, input) => { const label = el('label', text); label.append(input); return label; };
const EFFORT = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']];

export function createWriterAgentSettings({ host, api, isAdmin }) {
  let version = 0;
  async function load() {
    const current = ++version;
    if (!isAdmin()) { host.replaceChildren(); return; }
    host.replaceChildren(el('p', 'Loading Writer Agent settings…', 'muted'));
    try { const data = await api('/api/admin/writer-agent'); if (current === version) draw(data); }
    catch (error) { if (current === version) host.replaceChildren(el('p', error.message, 'form-error')); }
  }
  function draw({ settings, models, defaultModel, tokenAverages }, message = '') {
    const form = el('form', '', 'settings-form writer-agent-form');
    form.setAttribute('aria-label', 'Writer Agent settings');
    const model = el('select'); model.name = 'model';
    model.setAttribute('aria-label', 'Default model');
    model.append(new Option('Admin default (AI connection)', 'default'));
    for (const item of models || []) { const option = new Option(item.name + (item.available ? '' : ' · ' + (item.reason || 'unavailable')), item.id); option.disabled = !item.available && item.id !== settings.model; model.append(option); }
    model.value = settings.model;
    const estimate = el('small', '', 'muted');
    estimate.setAttribute('aria-live', 'polite');
    const refreshEstimate = () => {
      const target = model.value === 'default' ? defaultModel : models?.find(item => item.id === model.value);
      estimate.textContent = tokenAverageText(modelTokenAverage(tokenAverages, target, 'writer-agent'));
    };
    const modelField = field('Default model', model);
    modelField.append(estimate);
    refreshEstimate();
    const effort = el('select'); effort.name = 'effort';
    for (const [value, label] of EFFORT) effort.append(new Option(label, value));
    effort.value = settings.effort;
    const steps = el('select'); steps.name = 'steps';
    for (const [value, label] of [[80, '80 (up to 10 minutes)'], [150, '150 (up to 15 minutes)'], [300, '300 (up to 25 minutes)']]) steps.append(new Option(label, String(value)));
    steps.value = String(settings.steps);
    const lane = el('select'); lane.name = 'lane';
    for (const value of [1, 2]) lane.append(new Option(String(value), String(value)));
    lane.value = String(settings.lane);
    const choose = el('input'); choose.type = 'checkbox'; choose.name = 'choose'; choose.checked = settings.choose;
    const chooseLabel = el('label', '', 'switch-label'); chooseLabel.append(choose, el('span', 'Let Editor Pro and User Pro choose the model and effort'));
    const status = el('p', message, 'muted'); status.setAttribute('role', 'status');
    form.append(modelField, field('Default effort', effort), field('File actions per request', steps), field('Writer requests at a time', lane), chooseLabel,
      el('p', 'Admin can always choose. These apply to the Agent in Writer only; paper insights keep their own settings.', 'muted'), status);
    form.addEventListener('change', async () => {
      refreshEstimate();
      const change = { model: model.value, effort: effort.value, steps: Number(steps.value), lane: Number(lane.value), choose: choose.checked };
      status.textContent = 'Saving…';
      try { const saved = await api('/api/admin/writer-agent', { method: 'PATCH', body: change }); draw({ settings: saved.settings, models, defaultModel, tokenAverages }, 'Saved.'); }
      catch (error) { status.textContent = error.message; }
    });
    host.replaceChildren(el('h4', 'Writer Agent'), form);
  }
  return { load };
}

import { researchEvidenceLabel, researchFieldLabels } from './research-model.js?v=5';

const el = (tag, text = '', className = '') => {
  const element = document.createElement(tag);
  element.textContent = text;
  element.className = className;
  return element;
};
const button = (text, action, className = 'button ghost') => {
  const element = el('button', text, className);
  element.type = 'button';
  element.onclick = action;
  return element;
};

export function createResearchCandidatesView({ trigger, isSaved, onKeep, sourceLink }) {
  let result = null, selectedId = null, busy = false, listScroll = 0;
  const dialog = el('dialog', '', 'map-candidates-dialog');
  dialog.setAttribute('aria-label', 'Search candidates');
  const heading = el('div', '', 'map-candidates-heading');
  const close = button('Close candidates', () => dialog.close());
  heading.append(el('h2', 'Candidates'), close);
  const scope = el('p', '', 'map-candidates-scope');
  const searchLabel = el('label', 'Filter candidates');
  const filter = el('input');
  filter.type = 'search';
  filter.placeholder = 'Paper title or passage';
  filter.maxLength = 300;
  searchLabel.append(filter);
  const summary = el('p', '', 'map-candidates-summary');
  summary.setAttribute('role', 'status');
  const body = el('div', '', 'map-candidates-body');
  const list = el('ul', '', 'map-candidates-list');
  list.setAttribute('aria-label', 'Candidate passages');
  const detail = el('section', '', 'map-candidates-detail');
  detail.setAttribute('aria-label', 'Candidate preview');
  body.append(list, detail);
  dialog.append(heading, scope, searchLabel, summary, body);
  document.body.append(dialog);
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.setAttribute('aria-expanded', 'false');
  const metadata = (item) => [
    researchEvidenceLabel(item.evidence.kind),
    researchFieldLabels[item.evidence.field],
    item.evidence.source?.page ? 'p. ' + item.evidence.source.page : '',
  ].filter(Boolean).join(' · ');

  function draw() {
    const items = result?.evidence || [];
    const query = filter.value.trim().toLocaleLowerCase();
    const shown = items.filter(item => [item.title, item.evidence.quote, metadata(item)]
      .join(' ').toLocaleLowerCase().includes(query));
    if (!shown.some(item => item.id === selectedId)) selectedId = null;
    summary.textContent = `${shown.length} of ${items.length} candidates · ${items.filter(isSaved).length} already kept`;
    list.replaceChildren();
    for (const item of shown) {
      const row = el('li');
      const select = button('', () => {
        listScroll = list.scrollTop;
        selectedId = item.id;
        draw();
        detail.querySelector('h3').focus();
      }, 'map-candidate-item');
      select.dataset.candidateId = item.id;
      select.disabled = busy;
      select.setAttribute('aria-pressed', String(item.id === selectedId));
      select.append(el('strong', item.title), el('span', metadata(item)),
        el('span', item.evidence.quote, 'map-candidate-snippet'));
      if (isSaved(item)) select.append(el('span', 'Kept as evidence', 'map-candidate-kept'));
      row.append(select);
      list.append(row);
    }
    if (!shown.length) list.append(el('li', items.length ? 'No matching candidates.' : 'No passages found. Try a different question or search scope.', 'map-candidates-empty'));
    detail.replaceChildren();
    const selected = shown.find(item => item.id === selectedId);
    dialog.classList.toggle('candidate-selected', Boolean(selected));
    if (!selected) list.scrollTop = listScroll;
    if (!selected) {
      detail.append(el('p', 'Choose a candidate to read its passage and inspect its source.'));
      return;
    }
    const back = button('Back to candidates', () => {
      const previous = selectedId;
      selectedId = null;
      draw();
      [...list.querySelectorAll('button')].find(b => b.dataset.candidateId === previous)?.focus({ preventScroll: true });
      list.scrollTop = listScroll;
    }, 'button ghost map-candidates-back');
    const title = el('h3', selected.title);
    title.tabIndex = -1;
    const keep = button(isSaved(selected) ? 'Already kept in this branch' : 'Keep as evidence', () => {
      if (busy || isSaved(selected)) return;
      const outcome = onKeep(selected.evidence, result.target);
      if (outcome === true) dialog.close();
      else if (typeof outcome === 'string') summary.textContent = outcome;
    }, 'button primary');
    keep.disabled = busy || isSaved(selected);
    const actions = el('div', '', 'map-candidates-actions');
    actions.append(keep, sourceLink(selected.evidence));
    detail.append(back, title, el('p', metadata(selected), 'map-candidates-meta'),
      el('p', isSaved(selected) ? 'Passage kept in this branch.' : 'Candidate passage · not saved to your map'),
      el('blockquote', selected.evidence.quote), actions);
  }
  filter.oninput = () => { listScroll = 0; selectedId = null; draw(); };
  dialog.addEventListener('close', () => {
    trigger.setAttribute('aria-expanded', 'false');
    if (!trigger.hidden && !trigger.disabled) trigger.focus();
  });
  return {
    update(value, context = '') {
      const changed = result !== value;
      result = value;
      trigger.hidden = !value;
      trigger.disabled = busy || !value;
      trigger.textContent = `Candidates (${value?.evidence.length || 0})`;
      if (!value) {
        dialog.close();
        selectedId = null;
        filter.value = '';
        list.replaceChildren();
        detail.replaceChildren();
        scope.textContent = '';
        summary.textContent = '';
        return;
      }
      if (changed) {
        selectedId = null;
        filter.value = '';
        listScroll = 0;
        list.scrollTop = 0;
      }
      scope.textContent = 'Keep a passage to add it to the map. Candidates stay in this tab until a new search or a different map is opened.';
      scope.title = context ? 'For: ' + context : '';
      draw();
    },
    open() {
      if (!result) return;
      draw();
      if (!dialog.open) dialog.showModal();
      trigger.setAttribute('aria-expanded', 'true');
      if (filter.getClientRects().length) filter.focus();
      else detail.querySelector('h3')?.focus();
    },
    setBusy(value) {
      busy = value;
      trigger.disabled = value || !result;
      filter.disabled = value;
      dialog.querySelectorAll('.map-candidate-item').forEach(b => b.disabled = value);
      const keep = detail.querySelector('.primary');
      if (keep) keep.disabled = value || isSaved(result.evidence.find(item => item.id === selectedId));
    },
    reset() { this.update(null); },
    destroy() { this.reset(); dialog.remove(); },
  };
}

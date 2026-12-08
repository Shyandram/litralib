// Settings → Reading: the language AI answers are written in, and the reader's memory (short standing preferences that
// shape their own Ask answers; shared notes never use them).
const MEMORY_LIMIT = 20;
const MEMORY_TEXT_MAX = 300;
const el = (tag, text = '', cls = '') => { const node = document.createElement(tag); node.textContent = text; node.className = cls; return node; };
const button = (text, action, cls = 'button ghost') => { const node = el('button', text, cls); node.type = 'button'; node.onclick = action; return node; };

export function createReadingSettingsView({ host, api, toast }) {
  let version = 0, loaded = false, prefs = null, editing = '';
  function reset() { version++; loaded = false; prefs = null; editing = ''; host.replaceChildren(); }
  async function load() {
    const current = ++version;
    loaded = true;
    host.replaceChildren(el('p', 'Loading reading settings…', 'muted'));
    try {
      const data = await api('/api/reading-preferences');
      if (current !== version) return;
      prefs = data;
      draw();
    } catch (error) {
      if (current === version) { loaded = false; host.replaceChildren(el('p', error.message, 'form-error'), button('Retry loading reading settings', load)); }
    }
  }
  // Each change goes to the server first; the list is redrawn from the answer so the page never shows what was not saved.
  async function change(run) {
    const current = version;
    try {
      await run();
      if (current !== version) return false;
      editing = '';
      prefs = await api('/api/reading-preferences');
      if (current === version) draw();
      return true;
    } catch (error) {
      toast?.(error.message, true);
      return false;
    }
  }
  const counter = (length) => el('small', `${length}/${MEMORY_TEXT_MAX}`, 'memory-counter');

  function languageField() {
    const select = el('select');
    select.id = 'reading-language';
    for (const language of prefs.languages) select.append(new Option(language.label, language.code));
    select.value = prefs.language;
    select.onchange = async () => {
      select.disabled = true;
      try { await api('/api/reading-preferences', { method: 'PUT', body: { language: select.value } }); prefs.language = select.value; }
      catch (error) { select.value = prefs.language; toast?.(error.message, true); }
      finally { select.disabled = false; }
    };
    const label = el('label', 'Answer language');
    label.append(select, el('small', 'Ask answers and the notes you ask for are written in this language. The default key points stay in English.'));
    return label;
  }

  function memoryItem(item) {
    const row = el('li', '', 'memory-item');
    if (editing !== item.id) {
      row.append(el('span', item.text, 'memory-text'));
      const actions = el('span', '', 'memory-actions');
      actions.append(button('Edit', () => { editing = item.id; draw(); focusEdit(); }, 'button ghost memory-edit'), button('Delete', () => change(() => api(`/api/reading-preferences/memory/${encodeURIComponent(item.id)}`, { method: 'DELETE' })), 'button ghost danger memory-delete'));
      row.append(actions);
      return row;
    }
    const input = el('input', '', 'memory-edit-input');
    input.value = item.text;
    input.maxLength = MEMORY_TEXT_MAX;
    input.setAttribute('aria-label', 'Edit this memory item');
    const count = counter(input.value.length);
    input.oninput = () => { count.textContent = `${input.value.length}/${MEMORY_TEXT_MAX}`; save.disabled = !input.value.trim(); };
    const save = button('Save', async () => {
      const text = input.value.trim();
      if (!text) return;
      save.disabled = true;
      if (!await change(() => api(`/api/reading-preferences/memory/${encodeURIComponent(item.id)}`, { method: 'PATCH', body: { text } }))) save.disabled = false;
    }, 'button primary');
    const cancel = button('Cancel', () => { editing = ''; draw(); });
    input.onkeydown = (event) => {
      if (event.key === 'Enter') { event.preventDefault(); save.click(); }
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel.click(); }
    };
    const actions = el('span', '', 'memory-actions');
    actions.append(save, cancel);
    row.classList.add('memory-editing');
    row.append(input, count, actions);
    return row;
  }
  function focusEdit() { host.querySelector('.memory-edit-input')?.focus(); }

  function addForm(full) {
    const form = el('form', '', 'memory-add');
    form.setAttribute('aria-label', 'Add to memory');
    const input = el('input');
    input.name = 'text';
    input.maxLength = MEMORY_TEXT_MAX;
    input.placeholder = 'For example: keep answers short';
    input.setAttribute('aria-label', 'New memory item');
    input.disabled = full;
    const count = counter(0);
    const add = el('button', 'Add', 'button primary');
    add.type = 'submit';
    add.disabled = true;
    input.oninput = () => { count.textContent = `${input.value.length}/${MEMORY_TEXT_MAX}`; add.disabled = full || !input.value.trim(); };
    form.onsubmit = async (event) => {
      event.preventDefault();
      const text = input.value.trim();
      if (full || !text) return;
      add.disabled = true;
      if (!await change(() => api('/api/reading-preferences/memory', { method: 'POST', body: { text } }))) add.disabled = false;
      else host.querySelector('.memory-add input')?.focus();
    };
    form.append(input, add, count);
    return form;
  }

  function draw() {
    const memory = prefs.memory;
    const full = memory.length >= MEMORY_LIMIT;
    const head = el('div', '', 'memory-head');
    head.append(el('h4', `Memory (${memory.length} of ${MEMORY_LIMIT})`));
    if (memory.length) head.append(button('Clear all', async () => {
      if (!window.confirm('Clear all memory? Every saved preference is removed and this cannot be undone.')) return;
      await change(() => api('/api/reading-preferences/memory', { method: 'DELETE' }));
    }, 'button ghost danger memory-clear'));
    const list = el('ul', '', 'memory-list');
    for (const item of memory) list.append(memoryItem(item));
    const nodes = [languageField(), el('p', 'Memory shapes your own Ask answers. Shared notes are not affected.', 'muted memory-help'), head, ...(memory.length ? [list] : [el('p', 'No memory yet.', 'muted memory-empty')]), addForm(full)];
    if (full) nodes.push(el('p', 'Memory is full. Delete an item to add another.', 'form-error memory-full'));
    host.replaceChildren(...nodes);
    if (editing) focusEdit();
  }
  return { load, reset, isLoaded: () => loaded };
}

// Draws the editable Storyline (see researchPrompts in research-storyline-edit.js): each prompt with its points and a
// line to type the next one, Related work read-only, Statements and Notes editable. Every piece of map text is set as
// text. What the author is typing survives a repaint: inputs keep their value and caret by data-storyline-key.
const el = (tag, text = '', cls = '') => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
const names = { motivation: 'Motivation', challenge: 'Challenge', question: 'Question', subquestion: 'Question', claim: 'Claim', idea: 'Idea', statement: 'Statement', experiment: 'Experiment', evidence: 'Passage', paper: 'Paper', answer: 'Answer', next: 'Next check', note: 'Note' };
const promptNames = { question: 'Question', motivation: 'Motivation', challenge: 'Challenge', claim: 'Claim', idea: 'Idea', experiment: 'Experiment', answer: 'Answer', next: 'Next check' };
const lineLabels = { idea: 'Add an idea for this', test: 'Add a test for this' };
const EXCERPT = 240;
const excerpt = (text) => (text.length > EXCERPT ? text.slice(0, EXCERPT).trimEnd() + '…' : text);
// While an input method is composing (Chinese, Japanese, …), Enter and Escape belong to its candidate window.
const composing = (event) => event.isComposing || event.keyCode === 229;
const isEnter = (event) => event.key === 'Enter' && !event.shiftKey && !composing(event);
const isEscape = (event) => event.key === 'Escape' && !composing(event);

function tag(item) {
  const parts = [names[item.type] || 'Node'];
  if (item.type === 'experiment') parts.push(item.experimentStatus === 'planned' ? 'planned' : 'recorded');
  if (item.type === 'evidence' && item.position) parts.push(item.position);
  if (item.origin === 'pi') parts.push('from Pi');
  if (item.origin === 'agent') parts.push('from ' + (item.agentName || 'an agent'));
  return parts.join(' · ');
}

const WRITTEN_LINKS = 5;
// Where a point is written: one link per Writer section, beside the row's button (a link cannot sit inside a button).
// places: [{ label, url }]
function writtenLine(places) {
  const line = el('p', 'Written in: ', 'storyline-written');
  places.slice(0, WRITTEN_LINKS).forEach((place, index) => {
    if (index) line.append('; ');
    const link = el('a', place.label);
    link.href = place.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
    line.append(link);
  });
  if (places.length > WRITTEN_LINKS) line.append(`; +${places.length - WRITTEN_LINKS} more`);
  return line;
}

// One state per container: the point being edited in place, and an edit left open when focus moved to another control
// in the list (it is committed before that control acts, so a click on it is not lost to the repaint).
const states = new WeakMap();
function stateFor(container) {
  let state = states.get(container);
  if (state) return state;
  state = { editing: null, pending: false, pointer: false, drawing: false, focus: '', prompts: null, handlers: {} };
  states.set(container, state);
  container.addEventListener('pointerdown', () => { state.pointer = true; }, true);
  document.addEventListener('pointerup', () => {
    if (!state.pointer) return;
    state.pointer = false;
    setTimeout(() => flush(container, state), 0);
  }, true);
  container.addEventListener('focusout', (event) => {
    // A repaint that removes the focused edit is not the author leaving it.
    if (state.drawing || !state.editing || !event.target.matches?.('.storyline-edit')) return;
    if (event.relatedTarget && container.contains(event.relatedTarget)) {
      state.pending = true;
      if (!state.pointer) setTimeout(() => flush(container, state), 0);
    } else if (!event.target.value.trim()) {
      // Leaving the list with the text cleared is not a request to delete it: the old text comes back, and focus
      // stays where the author put it.
      state.editing = null;
      state.pending = false;
      draw(container, state);
    } else commit(container, state, false);
  });
  return state;
}
const find = (container, key) => [...container.querySelectorAll('[data-storyline-key]')].find((node) => node.dataset.storylineKey === key);
function commit(container, state, refocus) {
  const editing = state.editing;
  if (!editing) return;
  const input = find(container, editing.key + '/edit');
  const value = input ? input.value : editing.value;
  state.editing = null;
  state.pending = false;
  const accepted = state.handlers.onEdit?.(editing.id, value);
  if (accepted === false) {
    state.editing = { ...editing, value };
    state.focus = editing.key + '/edit';
  } else if (refocus) state.focus = editing.key;
  draw(container, state);
}
function flush(container, state) {
  if (state.pending) commit(container, state, false);
}

// handlers: { selectedId, written: { <point id>: [{ label, url }] }, onChoose(id), onSelect(id), onShowOnMap(id),
//   onAdd(key, text, under) -> boolean, onEdit(id, text) -> boolean, onMove(id, dir), onMoveTo(id, key), onDelete(id),
//   onSearchEvidence(pointId, query) -> [choice], onFile(pointId, choice) -> boolean, onUnfile(pointId, endpoint) }
export function renderStoryline(container, prompts, handlers = {}) {
  const state = stateFor(container);
  state.prompts = prompts;
  state.handlers = handlers;
  draw(container, state);
}

// An edit still open when the map is saved or left: closed here and handed back ({ id, value }, or null when none is
// open), so the page applies it before it saves, even while busy.
export function takeStorylineEdit(container) {
  const state = states.get(container);
  const editing = state?.editing;
  if (!editing) return null;
  const input = find(container, editing.key + '/edit');
  const value = input ? input.value : editing.value;
  state.editing = null;
  state.pending = false;
  if (container.contains(document.activeElement)) state.focus = editing.key;
  draw(container, state);
  return { id: editing.id, value };
}

function draw(container, state) {
  const prompts = state.prompts, handlers = state.handlers;
  const { selectedId = '', written = {} } = handlers;
  const scroll = container.scrollTop;
  const active = container.contains(document.activeElement) ? document.activeElement.dataset.storylineKey || '' : '';
  const typed = new Map([...container.querySelectorAll('input[data-storyline-key], textarea[data-storyline-key]')].map((node) => [node.dataset.storylineKey, { value: node.value, start: node.selectionStart, end: node.selectionEnd }]));
  // Each action first commits an edit left open, then acts.
  const act = (fn) => (...args) => { flush(container, state); return fn?.(...args); };
  let editingShown = false;

  const startEdit = (item, key) => {
    flush(container, state);
    state.editing = { id: item.id, key, value: item.id === 'answer' || item.id === 'next' ? item.text : item.label };
    state.focus = key + '/edit';
    draw(container, state);
  };
  const addLine = (key, label, placeholder, run, allowed = true) => {
    const line = el('input', '', 'storyline-line');
    line.type = 'text';
    line.maxLength = 800;
    line.dataset.storylineKey = key;
    line.setAttribute('aria-label', label);
    line.placeholder = placeholder;
    line.disabled = !allowed;
    line.onkeydown = (event) => {
      if (isEscape(event)) { line.value = ''; return; }
      if (!isEnter(event)) return;
      event.preventDefault();
      const text = line.value;
      if (!text.trim()) return;
      // Cleared first, so the repaint the add causes keeps the line empty; a refused add gets its text back.
      line.value = '';
      if (act(run)(text) === false) {
        const current = find(container, key) || line;
        current.value = text;
      }
    };
    return line;
  };
  // "Add evidence": a combobox over this map's passages, excerpts and papers (up to 8; worked out on the page, no request).
  const evidenceLine = (item, key) => {
    const box = el('div', '', 'storyline-search');
    const input = el('input', '', 'storyline-line storyline-search-input');
    const list = el('ul', '', 'storyline-options');
    const listId = 'storyline-options-' + item.id;
    input.type = 'text';
    input.maxLength = 300;
    input.dataset.storylineKey = key + '/evidence';
    input.placeholder = 'Add evidence: search this map’s passages and papers';
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-label', 'Add evidence');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-controls', listId);
    list.id = listId;
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', 'Evidence for ' + (item.label || 'this point'));
    list.hidden = true;
    let options = [], current = -1;
    const kinds = { passage: 'Saved passage', paper: 'Paper' }, fields = { abstract: 'Abstract', highlights: 'Your highlight' };
    const hide = () => {
      options = []; current = -1; list.hidden = true; list.replaceChildren();
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    };
    const paint = () => {
      list.replaceChildren(...options.map((choice, index) => {
        const option = el('li', '', 'storyline-option');
        option.id = listId + '-' + index;
        option.setAttribute('role', 'option');
        option.setAttribute('aria-selected', String(index === current));
        option.append(el('span', kinds[choice.kind] || fields[choice.evidence?.field] || 'Saved insight', 'storyline-type'), el('span', choice.title, 'storyline-label'));
        if (choice.text) option.append(el('span', excerpt(choice.text), 'storyline-text'));
        // Choosing keeps focus in the line, so nothing blurs before the choice lands.
        option.onmousedown = (event) => event.preventDefault();
        option.onclick = () => choose(choice);
        return option;
      }));
      list.hidden = !options.length;
      input.setAttribute('aria-expanded', String(!list.hidden));
      if (current >= 0) input.setAttribute('aria-activedescendant', listId + '-' + current);
      else input.removeAttribute('aria-activedescendant');
    };
    const show = () => {
      options = handlers.onSearchEvidence?.(item.id, input.value) || [];
      current = Math.min(current, options.length - 1);
      paint();
    };
    const choose = (choice) => {
      const text = input.value;
      input.value = '';
      hide();
      if (act(() => handlers.onFile?.(item.id, choice))() === false) {
        const again = find(container, key + '/evidence') || input;
        again.value = text;
      }
    };
    input.oninput = () => { current = -1; show(); };
    input.onfocus = () => { if (input.value.trim()) show(); };
    input.onblur = hide;
    input.onkeydown = (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (list.hidden) show();
        if (!options.length) return;
        current = event.key === 'ArrowDown' ? (current + 1) % options.length : (current <= 0 ? options.length - 1 : current - 1);
        paint();
      } else if (isEscape(event)) {
        if (!list.hidden) { event.preventDefault(); hide(); }
        else input.value = '';
      } else if (isEnter(event)) {
        event.preventDefault();
        if (list.hidden) show();
        const choice = options[current >= 0 ? current : options.length === 1 ? 0 : -1];
        if (choice) choose(choice);
      }
    };
    box.append(input, list);
    return box;
  };
  // before/after: the rows around this one. A Delete or Move to that takes this row away leaves focus on the next
  // row, or on the prompt's add line after the last, or on the row before.
  const row = (item, groupKey, before, after) => {
    const key = groupKey + '/' + item.id, chosen = item.id === selectedId;
    const away = (run) => (...args) => {
      const out = run(...args);
      if (!container.contains(document.activeElement)) {
        const next = [after && groupKey + '/' + after.id, groupKey.startsWith('prompt:') && 'add/' + groupKey.slice(7), before && groupKey + '/' + before.id]
          .map((k) => k && find(container, k)).find((node) => node && !node.disabled);
        next?.focus({ preventScroll: true });
      }
      return out;
    };
    const line = el('li', '', 'storyline-row');
    line.dataset.id = item.id;
    if (state.editing?.id === item.id && state.editing.key === key) {
      editingShown = true;
      const box = el('div', '', 'storyline-item storyline-editing');
      const long = item.id === 'answer' || item.id === 'next';
      const input = el(long ? 'textarea' : 'input', '', 'storyline-edit');
      if (!long) input.type = 'text';
      else input.rows = 3;
      input.maxLength = item.id === 'answer' ? 8000 : item.id === 'next' ? 4000 : 800;
      input.value = state.editing.value;
      input.dataset.storylineKey = key + '/edit';
      input.setAttribute('aria-label', 'Edit ' + (names[item.type] || 'point').toLowerCase());
      input.onkeydown = (event) => {
        if (isEscape(event)) { event.preventDefault(); state.editing = null; state.pending = false; state.focus = key; draw(container, state); }
        else if (isEnter(event)) { event.preventDefault(); commit(container, state, true); }
      };
      box.append(el('span', tag(item), 'storyline-type'), input);
      line.append(box);
    } else {
      const choose = el('button', '', 'storyline-item');
      choose.type = 'button';
      choose.dataset.storylineKey = key;
      if (chosen) choose.setAttribute('aria-current', 'true');
      const label = el('span', item.label || 'Untitled', 'storyline-label');
      if (item.editable) label.title = 'Click to edit';
      choose.append(el('span', tag(item), 'storyline-type'), label);
      const text = excerpt(item.text);
      if (text) choose.append(el('span', text, 'storyline-text'));
      if (item.interpretation) choose.append(el('span', excerpt(item.interpretation), 'storyline-text storyline-reading'));
      choose.onclick = act((event) => {
        // The label edits in place; choosing a point that is already chosen edits it too (Enter, from the keyboard).
        if (item.editable && (event.target.closest('.storyline-label') || chosen)) startEdit(item, key);
        else if (item.editable) handlers.onChoose?.(item.id);
        else handlers.onSelect?.(item.id);
      });
      choose.onkeydown = (event) => {
        if (!event.altKey || !item.movable || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        act(handlers.onMove)(item.id, event.key === 'ArrowUp' ? -1 : 1);
      };
      line.append(choose);
    }
    if (chosen && item.editable) {
      const actions = el('div', '', 'storyline-actions');
      const button = (text, name, run) => {
        const control = el('button', text, 'button ghost');
        control.type = 'button';
        control.dataset.storylineKey = key + '/' + name;
        control.onclick = act(run);
        actions.append(control);
        return control;
      };
      button('Details', 'details', () => handlers.onSelect?.(item.id));
      button('Show on map', 'show', () => handlers.onShowOnMap?.(item.id)).classList.add('storyline-show');
      if (item.movable) {
        button('Move up', 'up', () => handlers.onMove?.(item.id, -1));
        button('Move down', 'down', () => handlers.onMove?.(item.id, 1));
      }
      if (item.moveTo.length) {
        const move = el('select', '', 'storyline-move');
        move.dataset.storylineKey = key + '/move';
        move.setAttribute('aria-label', 'Move to…');
        move.add(new Option('Move to…', ''));
        for (const target of item.moveTo) move.add(new Option(promptNames[target] || target, target));
        actions.append(move);
        // Choosing only picks the prompt; Move acts. (On Windows an arrow key on the closed list changes the choice.)
        button('Move', 'move-go', away(() => { if (move.value) handlers.onMoveTo?.(item.id, move.value); else move.focus(); }));
      }
      if (item.id !== 'question') button('Delete', 'delete', away(() => handlers.onDelete?.(item.id))).classList.replace('ghost', 'danger');
      line.append(actions);
    } else if (chosen) {
      const show = el('button', 'Show on map', 'button ghost storyline-show');
      show.type = 'button';
      show.dataset.storylineKey = key + '/show';
      show.onclick = act(() => handlers.onShowOnMap?.(item.id));
      line.append(show);
    }
    const places = Object.hasOwn(written, item.id) ? written[item.id] : null;
    if (places?.length) line.append(writtenLine(places));
    if (item.evidence?.length) {
      const filed = el('ul', '', 'storyline-evidence');
      filed.setAttribute('aria-label', 'Evidence for ' + (item.label || 'this point'));
      for (const piece of item.evidence) {
        const entry = el('li', '', 'storyline-evidence-item');
        entry.dataset.id = piece.id;
        entry.append(el('span', tag(piece), 'storyline-type'), el('span', piece.label || 'Source', 'storyline-label'));
        if (piece.text) entry.append(el('span', excerpt(piece.text), 'storyline-text'));
        const remove = el('button', 'Remove from this point', 'button ghost storyline-unfile');
        remove.type = 'button';
        remove.dataset.storylineKey = key + '/unfile/' + piece.id;
        remove.onclick = act(() => handlers.onUnfile?.(item.id, piece.id));
        entry.append(remove);
        filed.append(entry);
      }
      line.append(filed);
    }
    if (chosen) for (const kind of (item.lines || []).filter((k) => k !== 'evidence'))
      line.append(addLine(key + '/' + kind, lineLabels[kind], lineLabels[kind] + ', then press Enter', (text) => handlers.onAdd?.(kind === 'idea' ? 'idea' : 'experiment', text, item.id)));
    if ((item.lines || []).includes('evidence')) line.append(evidenceLine(item, key));
    return line;
  };
  const list = (items, groupKey) => {
    const ul = el('ul', '', 'storyline-items');
    ul.append(...items.map((item, index) => row(item, groupKey, items[index - 1], items[index + 1])));
    return ul;
  };
  const groupIds = { question: 'question', motivation: 'motivations', challenge: 'challenges', claim: 'claims', idea: 'ideas', experiment: 'experiments', answer: 'answer', next: 'next' };
  const sections = prompts.sections.map((section) => {
    const part = el('section', '', 'storyline-section');
    part.dataset.section = section.id;
    part.append(el('h2', section.title));
    if (section.missing) part.append(el('p', section.missing, 'storyline-missing'));
    for (const prompt of section.prompts) {
      const block = el('div', '', 'storyline-group storyline-prompt');
      block.dataset.group = groupIds[prompt.key];
      block.dataset.prompt = prompt.key;
      block.append(el('h3', prompt.text));
      if (prompt.rows.length) block.append(list(prompt.rows, 'prompt:' + prompt.key));
      block.append(addLine('add/' + prompt.key, prompt.text, prompt.rows.length ? 'Add another, then press Enter' : prompt.example, (text) => handlers.onAdd?.(prompt.key, text, ''), prompt.add.allowed));
      if (!prompt.add.allowed) block.append(el('p', prompt.add.reason, 'storyline-limit'));
      part.append(block);
    }
    for (const group of section.groups) {
      if (!group.items.length && !group.missing) continue;
      const block = el('div', '', 'storyline-group');
      block.dataset.group = group.id;
      const title = section.id !== 'related' ? group.title : group.pointType ? `Informs the ${group.pointType}: ${group.title}` : 'Background';
      block.append(el('h3', title));
      if (group.items.length) block.append(list(group.items, section.id + ':' + group.id));
      else block.append(el('p', group.missing, 'storyline-missing'));
      part.append(block);
    }
    return part;
  });
  if (prompts.notes.length) {
    const part = el('section', '', 'storyline-section storyline-notes');
    part.dataset.section = 'notes';
    part.append(el('h2', 'Not in the storyline'), el('p', 'Notes are working material. They stay on the map and are not part of the paper outline.', 'storyline-missing'), list(prompts.notes, 'notes'));
    sections.push(part);
  }
  if (!editingShown) state.editing = null;
  state.drawing = true;
  try { container.replaceChildren(...sections); } finally { state.drawing = false; }
  container.scrollTop = scroll;
  for (const [key, entry] of typed) {
    const node = find(container, key);
    if (node && (node.tagName === 'INPUT' || node.tagName === 'TEXTAREA') && !node.disabled && node.value !== entry.value) node.value = entry.value;
  }
  const focusKey = state.focus || active;
  state.focus = '';
  const target = focusKey && find(container, focusKey);
  if (target) {
    target.focus({ preventScroll: true });
    const entry = typed.get(focusKey);
    if ((target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') && entry && entry.start != null && focusKey === active) try { target.setSelectionRange(entry.start, entry.end); } catch {}
    else if (target.classList.contains('storyline-edit')) target.setSelectionRange(target.value.length, target.value.length);
  }
}

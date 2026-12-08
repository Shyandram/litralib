// Writing projects in LitraLib: list the account's Writer projects, create and manage them (rename, copy, download,
// archive, trash, delete, leave), and (from a paper or a map page) add that paper to a project's bibliography or open
// a project with that map in its Argument panel, or import a project from Overleaf. Writer carries out every action and
// checks who may do it.
import { applyTheme, watchTheme } from '/theme.js?v=2026-11-readray-1';
import { outlineReport, outlineNeedsAttention } from '/writing-outline.js?v=2';
import { installDialogMotion } from '/workspace-motion.js?v=4-shadow';
installDialogMotion();
import { readCloneLine, skippedLines } from '/writing-import.js?v=1';
import { LABELS, SORT_KEYS, inView, counts, sortProjects, ownerLabel, updatedLine, rowActions, bulkActions, bulkSummary, doneMessage, confirmText, copySources, canAddPaper } from '/writing-manage.js?v=1';
const $ = (selector) => document.querySelector(selector);
const status = $('#writing-status');
const params = new URLSearchParams(location.search);
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const paperId = UUID.test(params.get('paper') || '') ? params.get('paper') : null;
const mapId = !paperId && UUID.test(params.get('map') || '') ? params.get('map') : null;
const newRequestId = () => crypto.randomUUID();
let requestId = newRequestId(), busy = false, newUrl = null, projects = [], filter = 'all', templates = [], autoName = '';
// Import from Overleaf: whether Writer offers it and the saved tokens (never a token itself); what the pasted line last
// filled in; whether the person typed the name.
let overleaf = { available: false, credentials: [], code: null, note: '' }, autoBranch = '', nameTouched = false, tokenPicked = false;
const POLL_MS = 2000;
// Selected rows (by ID), the row being renamed, and the sort chosen on this browser.
const selected = new Set();
let renaming = null, sort = 'updated';
try { const kept = localStorage.getItem('paperlib-writing-sort'); if (SORT_KEYS.includes(kept)) sort = kept; } catch {}

// Appearance: the theme and text size chosen in the library's Settings.
function applyFontSize() {
  let size = 14;
  try { size = Number(localStorage.getItem('paperlib-font-size')) || size; } catch {}
  document.documentElement.style.setProperty('--font-size-offset', `${Math.min(Math.max(size, 12), 20) - 14}px`);
}
applyTheme();
applyFontSize();
watchTheme();

async function api(path, options = {}) {
  const response = await fetch(path, { credentials: 'same-origin', ...options, headers: { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers } });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(payload.error?.message || 'Writing is unavailable. Try again shortly.'), { status: response.status, code: payload.error?.code, details: payload.error?.details });
  return payload.data;
}
function element(tag, attributes = {}, text = '') { const node = document.createElement(tag); for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value); if (text) node.textContent = text; return node; }

function firstTime(error) {
  if (error.code !== 'WRITER_ACCOUNT_MISSING' || !newUrl) return false;
  status.textContent = 'Open Writer once to set up your account, then come back here.';
  const link = $('#writing-first'); link.href = newUrl; link.hidden = false;
  return true;
}
function reported(result) {
  const reference = result.reference;
  if (!reference?.key) return '';
  return reference.added ? `Added ${reference.key} to ${reference.path}.` : `${reference.key} is already in ${reference.path}.`;
}
// Several .bib files and the document names none (or several): let the author choose, then retry.
function choose(error, retry) {
  const files = error.details?.files;
  if (error.status !== 409 || !Array.isArray(files) || !files.length) return false;
  const box = $('#writing-choose'), list = $('#writing-choose-files');
  $('#writing-choose-title').textContent = 'This project has several bibliography files. Add the paper to:';
  list.replaceChildren(...files.map((file) => { const button = element('button', { type: 'button', class: 'button ghost' }, file.path); button.addEventListener('click', () => { box.hidden = true; void retry(file.id); }); return button; }));
  box.hidden = false; status.textContent = '';
  list.querySelector('button')?.focus();
  return true;
}
async function run(work) {
  if (busy) return; busy = true;
  for (const button of document.querySelectorAll('#writing-ready button')) button.disabled = true;
  try { await work(); }
  catch (error) { if (!firstTime(error)) status.textContent = error.message; }
  finally { busy = false; for (const button of document.querySelectorAll('#writing-ready button')) button.disabled = button.dataset.locked === 'true'; }
}
function go(url, note) { if (note) status.textContent = note + ' Opening Writer…'; location.assign(url); }

// Overleaf-style project table: the left views (all, yours, shared with you, archived, trash), the search box and the
// sort choose the rows; each row has a checkbox, its name (a link), the owner, when and by whom it was last updated, and
// a More actions menu.
function render() {
  closeMenu(false);
  const list = $('#writing-projects'), query = $('#writing-search').value.trim().toLowerCase();
  const counted = counts(projects);
  for (const [key, count] of Object.entries(counted)) document.querySelector(`[data-count="${key}"]`).textContent = String(count);
  for (const button of document.querySelectorAll('.writing-filter')) button.setAttribute('aria-pressed', String(button.dataset.filter === filter));
  const shown = sortProjects(projects.filter((project) => inView(project, filter)).filter((project) => !query || project.name.toLowerCase().includes(query)), sort);
  // Only rows on screen stay selected.
  for (const id of [...selected]) if (!shown.some((project) => project.id === id)) selected.delete(id);
  $('#writing-table').classList.toggle('writing-table-context', Boolean(paperId || mapId));
  list.replaceChildren(...shown.map(projectRow));
  $('#writing-empty').hidden = projects.length > 0;
  const nomatch = $('#writing-nomatch');
  nomatch.hidden = !projects.length || shown.length > 0;
  nomatch.textContent = query ? 'No projects match.' : filter === 'archived' ? 'No archived projects.' : filter === 'trash' ? 'Trash is empty.' : 'No projects here.';
  renderBulk();
}
function projectRow(project) {
  const item = element('li', { 'data-id': project.id }), info = element('div', { class: 'writing-project' });
  const pick = element('label', { class: 'writing-select' }), box = element('input', { type: 'checkbox', 'aria-label': 'Select ' + project.name });
  box.checked = selected.has(project.id);
  box.addEventListener('change', () => { if (box.checked) selected.add(project.id); else selected.delete(project.id); renderBulk(); });
  pick.append(box);
  const title = element('div', { class: 'writing-title' });
  if (renaming === project.id) title.append(renameInput(project));
  else title.append(element('a', { class: 'writing-name', href: project.url }, project.name));
  if (project.git?.display) title.append(element('span', { class: 'writing-tag', title: 'Connected to ' + project.git.display }, 'Git'));
  const owner = ownerLabel(project), updated = updatedLine(project);
  info.append(title, element('span', { class: 'writing-meta' }, [owner && (owner === 'You' ? 'Yours' : 'Owner: ' + owner), updated].filter(Boolean).join(' · ')));
  const actions = element('div', { class: 'writing-actions' });
  if (paperId) {
    // Archived and trashed projects are not offered for the paper.
    if (!project.archived && !project.trashed) {
      const canEdit = canAddPaper(project);
      const button = element('button', { type: 'button', class: canEdit ? 'button primary' : 'button ghost', 'aria-label': canEdit ? `Add and open ${project.name}` : `${project.name}: view only` }, canEdit ? 'Add and open' : 'View only');
      button.disabled = !canEdit; button.dataset.locked = String(!canEdit);
      const add = (documentId) => run(async () => {
        status.textContent = 'Adding the paper…';
        try {
          const result = await api(`/api/writing/projects/${project.id}/papers`, { method: 'POST', body: JSON.stringify({ paperId, ...(documentId ? { documentId } : {}) }) });
          go(result.url, reported(result));
        } catch (error) { if (!choose(error, add)) throw error; }
      });
      button.addEventListener('click', () => void add());
      actions.append(button);
    }
  } else if (mapId) {
    actions.append(element('a', { class: 'button ghost', href: project.url, 'aria-label': `Open ${project.name} in Writer` }, 'Open with this map'));
  }
  const more = element('button', { type: 'button', class: 'writing-more', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': 'More actions for ' + project.name }, '⋯');
  more.addEventListener('click', () => { if (menu?.owner === more) closeMenu(true); else openMenu(more, project, 'first'); });
  more.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); openMenu(more, project, event.key === 'ArrowDown' ? 'first' : 'last'); }
  });
  actions.append(more);
  item.append(pick, info, element('span', { class: 'writing-cell' }, owner), element('span', { class: 'writing-cell' }, updated), actions);
  return item;
}

// The row menu: a menu button with role=menu items; arrow keys, Home and End move, Escape (or Tab) closes and returns
// to the button. Download is a plain link to Writer's own zip download.
let menu = null;
function openMenu(button, project, focus) {
  closeMenu(false);
  const node = element('div', { class: 'writing-menu', role: 'menu', id: 'writing-menu', 'aria-label': 'Actions for ' + project.name });
  for (const action of rowActions(project)) {
    const danger = action === 'delete' || action === 'leave';
    const entry = action === 'download'
      ? element('a', { role: 'menuitem', tabindex: '-1', href: project.downloadUrl }, LABELS.download)
      : element('button', { type: 'button', role: 'menuitem', tabindex: '-1' }, LABELS[action] + (action === 'delete' || action === 'leave' ? '…' : ''));
    if (danger) entry.classList.add('writing-menu-danger');
    entry.addEventListener('click', () => {
      // The link follows itself; the menu closes after.
      if (action === 'download') { status.textContent = 'Downloading “' + project.name + '”…'; setTimeout(() => closeMenu(true)); return; }
      closeMenu(action !== 'rename');
      void perform(action, [project], button);
    });
    node.append(entry);
  }
  node.addEventListener('keydown', (event) => {
    const items = [...node.querySelectorAll('[role=menuitem]')], at = items.indexOf(document.activeElement);
    const move = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[event.key];
    if (move !== undefined) { event.preventDefault(); items[(move + items.length) % items.length].focus(); }
    else if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); closeMenu(true); }
  });
  document.body.append(node);
  button.setAttribute('aria-expanded', 'true'); button.setAttribute('aria-controls', node.id);
  menu = { node, owner: button };
  placeMenu();
  const items = node.querySelectorAll('[role=menuitem]');
  (focus === 'last' ? items[items.length - 1] : items[0])?.focus({ preventScroll: true });
}
// Fixed under (or above) its button and inside the window, so the table's rounded edge never clips it; it follows the
// button when the page scrolls or the window changes size.
function placeMenu() {
  if (!menu) return;
  const { node, owner } = menu, box = owner.getBoundingClientRect(), width = node.offsetWidth, height = node.offsetHeight;
  node.style.left = Math.max(8, Math.min(box.right - width, innerWidth - width - 8)) + 'px';
  node.style.top = (box.bottom + 4 + height > innerHeight - 8 && box.top - 4 - height > 8 ? box.top - 4 - height : box.bottom + 4) + 'px';
}
function closeMenu(refocus) {
  if (!menu) return;
  const { node, owner } = menu; menu = null;
  node.remove(); owner.setAttribute('aria-expanded', 'false'); owner.removeAttribute('aria-controls');
  if (refocus && owner.isConnected) owner.focus();
}
document.addEventListener('pointerdown', (event) => { if (menu && !menu.node.contains(event.target) && !menu.owner.contains(event.target)) closeMenu(false); });
window.addEventListener('resize', placeMenu);
window.addEventListener('scroll', placeMenu, true);

// Rename in place: the name becomes a field; Enter saves, Escape (or leaving the field) cancels.
function renameInput(project) {
  const input = element('input', { class: 'writing-rename', maxlength: '150', autocomplete: 'off', 'aria-label': 'New name for ' + project.name });
  input.value = project.name;
  let done = false;
  const finish = (focus = true) => { done = true; renaming = null; render(); if (focus) focusRow(project.id); };
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(); }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const name = input.value.trim();
    if (!name) { status.textContent = 'Name the project.'; return; }
    if (name === project.name) { finish(); return; }
    done = true; input.disabled = true;
    // A refusal leaves the old name and says why (run reports it).
    void run(async () => {
      status.textContent = 'Renaming…';
      await applied(project, 'rename', await manage(project, 'rename', name));
      status.textContent = doneMessage('rename');
    }).then(() => { renaming = null; render(); startOptions(); focusRow(project.id); });
  });
  input.addEventListener('blur', () => { if (!done && renaming === project.id) finish(false); });
  return input;
}
function startRename(project) {
  renaming = project.id; render();
  const input = rowFor(project.id)?.querySelector('.writing-rename');
  input?.focus(); input?.select();
}
const rowFor = (id) => [...document.querySelectorAll('#writing-projects li')].find((item) => item.dataset.id === id);
// After an action: back to the row's menu button, or (when the row left this view) the next row's, else the heading.
function focusRow(id, index = 0) {
  const target = rowFor(id) || document.querySelectorAll('#writing-projects li')[index] || document.querySelectorAll('#writing-projects li')[index - 1];
  const more = target?.querySelector('.writing-more');
  if (more) more.focus(); else { const heading = $('#writing-title'); heading.tabIndex = -1; heading.focus(); }
}

const manage = (project, action, name) => api(`/api/writing/projects/${project.id}/manage`, { method: 'POST', body: JSON.stringify({ action, ...(name !== undefined ? { name } : {}) }) });
// Writer's answer replaces the row (keeping the list's link, which may carry the map); deleted and left projects go.
// A row Writer could not describe means the list is read again.
async function applied(project, action, result) {
  if (action === 'delete' || action === 'leave') { projects = projects.filter((item) => item.id !== project.id); selected.delete(project.id); return; }
  if (action === 'copy' || !result.project) { await reload(); return; }
  projects = projects.map((item) => item.id === project.id ? { ...result.project, url: item.url } : item);
}
async function reload() {
  const data = await api('/api/writing/projects' + (mapId ? '?map=' + encodeURIComponent(mapId) : ''));
  if (data.available) projects = data.projects;
}
// Delete forever and Leave ask once, naming the project (or how many).
function confirmed(action, list) {
  const dialog = $('#writing-confirm'), text = confirmText(action, list);
  $('#writing-confirm-title').textContent = text.title; $('#writing-confirm-body').textContent = text.body; $('#writing-confirm-go').textContent = text.button;
  dialog.returnValue = '';
  return new Promise((resolve) => { dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true }); dialog.showModal(); });
}

async function perform(action, list, from) {
  if (action === 'rename') { startRename(list[0]); return; }
  if (action === 'download') { download(list); return; }
  const index = Math.max(0, [...document.querySelectorAll('#writing-projects li')].findIndex((item) => item.dataset.id === list[0].id));
  if (action === 'delete' || action === 'leave') {
    const yes = await confirmed(action, list);
    if (!yes) { if (from?.isConnected) from.focus(); return; }
  }
  const bulk = Boolean(from?.closest('#writing-bulk'));
  await run(async () => {
    if (!bulk) {
      status.textContent = action === 'copy' ? 'Copying…' : 'Working…';
      const result = await manage(list[0], action);
      await applied(list[0], action, result);
      status.textContent = doneMessage(action, action === 'copy' ? projects.find((item) => item.id === result.copy?.id)?.name : '');
      return;
    }
    status.textContent = 'Working on ' + list.length + ' projects…';
    const results = [];
    for (const project of list) {
      try { await applied(project, action, await manage(project, action)); results.push({ name: project.name, ok: true }); selected.delete(project.id); }
      catch (error) { if (error.code === 'WRITER_ACCOUNT_MISSING') throw error; results.push({ name: project.name, ok: false }); }
    }
    status.textContent = bulkSummary(results);
  });
  // Done or refused, the rows show what Writer now says; focus goes back where the person was.
  render(); startOptions();
  if (bulk) focusBulk(); else focusRow(list[0].id, index);
}
// One zip per project, each from Writer's own download link (the browser may ask to allow several downloads).
function download(list) {
  status.textContent = list.length === 1 ? 'Downloading “' + list[0].name + '”…' : 'Downloading ' + list.length + ' projects. Your browser may ask to allow several downloads.';
  list.forEach((project, n) => setTimeout(() => { const link = element('a', { href: project.downloadUrl }); link.hidden = true; document.body.append(link); link.click(); link.remove(); }, n * 400));
}
function focusBulk() { const bar = $('#writing-bulk'), heading = $('#writing-title'); heading.tabIndex = -1; (bar.hidden ? heading : $('#writing-bulk-clear')).focus(); }

// The bar over the table while rows are selected: how many, the actions every one of them offers, and Clear.
function renderBulk() {
  const bar = $('#writing-bulk'), chosen = projects.filter((project) => selected.has(project.id));
  bar.hidden = !chosen.length;
  if (!chosen.length) { $('#writing-bulk-actions').replaceChildren(); return; }
  $('#writing-bulk-count').textContent = chosen.length + ' selected';
  $('#writing-bulk-actions').replaceChildren(...bulkActions(chosen).map((action) => {
    const button = element('button', { type: 'button', class: 'button ' + (action === 'delete' || action === 'leave' ? 'danger' : 'ghost') }, LABELS[action] + (action === 'delete' || action === 'leave' ? '…' : ''));
    button.addEventListener('click', () => void perform(action, projects.filter((project) => selected.has(project.id)), button));
    return button;
  }));
}
// "Start from": Blank, a template (venue kits and the Admin's uploads), or a copy of one of the projects you own.
function startOptions() {
  const select = $('#writing-start'), keep = select.value;
  const group = (label, items) => { const node = element('optgroup', { label }); node.append(...items); return node; };
  const kits = templates.map((template) => new Option(template.name + (template.kind === 'kit' && (template.venue || template.version) ? ' · ' + [template.venue, template.version].filter(Boolean).join(' ') : ''), 'template:' + template.id));
  const own = copySources(projects).map((project) => new Option(project.name, 'copy:' + project.id));
  select.replaceChildren(new Option('Blank project', ''), ...(overleaf.available ? [new Option('Import from Overleaf', 'import')] : []), ...(kits.length ? [group('Templates', kits)] : []), ...(own.length ? [group('Copy of one of my projects', own)] : []));
  select.value = [...select.options].some((option) => option.value === keep) ? keep : '';
  describeStart();
}
const importing = () => $('#writing-start').value === 'import';
// With a map: its storyline as section headings and linked points in the main document, its papers in references.bib.
// Never for an import (the Overleaf project has its own text).
const withOutline = () => Boolean(mapId) && !importing() && $('#writing-outline').checked;
function describeOutline() {
  const help = $('#writing-new-help');
  if (importing()) help.textContent = mapId ? "An imported project keeps its own text; the map's sections are not added."
    : paperId ? 'Imports the Overleaf project with its files in their folders, adds this paper to its bibliography, and opens it in Writer.'
      : 'Imports the Overleaf project with its files in their folders, linked for Pull and Push, and opens it in Writer.';
  else if (mapId) help.textContent = withOutline()
    ? 'Creates the project with Introduction, Related work, Approach, Experiments and Conclusion, a linked note for each point of the map, and the map’s papers in references.bib. A template keeps its own text; the points go under its matching headings.'
    : 'Creates the project and opens it in Writer with this map in the Argument panel.';
  else help.textContent = paperId ? 'Creates the project with this paper in references.bib, then opens it in Writer.' : 'Creates the project and opens it in Writer.';
}
// Import or a new project: the import fields, Options, the outline choice, the button and the help line.
function describeMode() {
  const on = importing();
  $('#writing-import').hidden = !on; $('#writing-options').hidden = !on;
  if (mapId) $('#writing-outline-row').hidden = on;
  $('#writing-create').textContent = on ? 'Import' : paperId ? 'Create with this paper' : mapId ? 'Create for this map' : 'Create';
  describeOutline();
  if (!on) return;
  renderTokens();
  readRemote();
  if (overleaf.code === 'WRITER_ACCOUNT_MISSING') firstTime({ code: overleaf.code });
}
// The saved tokens by label, then Add a token (which shows the Label and Token fields). The first saved token is
// chosen until the person picks one.
function renderTokens(choose) {
  const select = $('#writing-token'), keep = choose ?? (tokenPicked ? select.value : null);
  select.replaceChildren(...overleaf.credentials.map((credential) => new Option(credential.label, credential.id)), new Option('Add a token', 'add'));
  select.value = [...select.options].some((option) => option.value === keep) ? keep : select.options[0].value;
  $('#writing-token-add').hidden = select.value !== 'add';
}
// What was pasted: an Overleaf address or Overleaf's git clone line fills in the name and the branch while the person
// has not typed them; anything else is said under the field. The server and Writer read it again.
function readRemote() {
  const field = $('#writing-remote'), text = field.value, read = readCloneLine(text), problem = $('#writing-remote-problem');
  problem.hidden = !text.trim() || Boolean(read);
  field.setAttribute('aria-invalid', String(!problem.hidden));
  if (!read) return null;
  const name = $('#writing-name'), branch = $('#writing-branch');
  if (read.name && (!nameTouched || !name.value.trim() || name.value === autoName)) { name.value = read.name; autoName = read.name; nameTouched = false; }
  // A branch is filled in once per line; emptied afterwards, it stays empty (the project's default branch).
  if (read.branch && read.branch !== autoBranch && (!branch.value.trim() || branch.value === autoBranch)) { branch.value = read.branch; autoBranch = read.branch; $('#writing-options').open = true; }
  return read;
}
// Save a pasted token in Writer's Git access. The field is cleared once it is saved, and the token is never shown.
function saveToken() {
  return run(async () => {
    const field = $('#writing-token-secret'), token = field.value.trim();
    if (!token) { status.textContent = 'Paste the token from Overleaf.'; field.focus(); return; }
    status.textContent = 'Saving the token…';
    const label = $('#writing-token-label').value.trim();
    const { credential } = await api('/api/writing/overleaf/tokens', { method: 'POST', body: JSON.stringify({ ...(label ? { label } : {}), token }) });
    field.value = ''; $('#writing-token-label').value = '';
    overleaf.credentials = [...overleaf.credentials.filter((item) => item.id !== credential.id), credential];
    renderTokens(credential.id);
    status.textContent = 'Token saved.';
    $('#writing-token').focus();
  });
}
// Ask every two seconds until the import has finished. Writer not answering for a moment is waited out.
async function follow(job) {
  const until = Date.now() + 15 * 60e3;
  for (let misses = 0; ;) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    let result;
    try { result = await api('/api/writing/overleaf/import/' + encodeURIComponent(job)); misses = 0; }
    catch (error) {
      // Over the library's limit on checks: its sentence, and the import is waited for as before (it carries on).
      if (error.status === 429) { status.textContent = error.message; if (Date.now() > until) throw new Error('Writer is still importing. The project will be in your list when it is done.'); continue; }
      if ((error.status !== undefined && error.status !== 503) || ++misses >= 5) throw error; continue;
    }
    if (result.state !== 'running') return result;
    status.textContent = 'Importing...';
    if (Date.now() > until) throw new Error('Writer is still importing. The project will be in your list when it is done.');
  }
}
async function importProject() {
  const read = readRemote();
  if (!read) { status.textContent = 'Paste the address or the git clone line from Overleaf.'; $('#writing-remote').focus(); return; }
  const credentialId = $('#writing-token').value;
  if (!credentialId || credentialId === 'add') { status.textContent = 'Save a token first.'; $(overleaf.credentials.length ? '#writing-token' : '#writing-token-secret').focus(); return; }
  const name = $('#writing-name').value.trim();
  if (!name) { status.textContent = 'Name the project.'; $('#writing-name').focus(); return; }
  const branch = $('#writing-branch').value.trim();
  $('#writing-skipped').hidden = true; $('#writing-first').hidden = true; $('#writing-choose').hidden = true;
  status.textContent = 'Importing...';
  // The same request ID on a repeated click is the same import; a new attempt after one finished is a new one. The
  // address alone is sent: the Branch field (filled from the line, or emptied for the default branch) says the branch.
  const { job } = await api('/api/writing/overleaf/import', { method: 'POST', body: JSON.stringify({ remote: read.remote, ...(branch ? { branch } : {}), credentialId, name, requestId, ...(paperId ? { paper: paperId } : {}), ...(mapId ? { map: mapId } : {}) }) });
  let result;
  try { result = await follow(job); } finally { requestId = newRequestId(); }
  if (result.state === 'failed') { status.textContent = result.error; return; }
  const done = 'Imported “' + name + '”.';
  const paperNote = result.paperError ? 'The paper was not added: ' + result.paperError.message : '';
  const lines = skippedLines(result.skipped, result.skippedMore);
  const left = (result.skipped?.length || 0) + (result.skippedMore || 0);
  const listed = left ? left + (left === 1 ? ' file was' : ' files were') + ' not brought into Writer; they are listed below.' : '';
  if (!lines.length && !result.paperError) { go(result.url, [done, reported(result)].filter(Boolean).join(' ')); return; }
  // Something to read first: the files Writer left out, or the paper that was not added; the author opens the project.
  if (lines.length) { $('#writing-skipped-list').replaceChildren(...lines.map((line) => element('li', {}, line))); $('#writing-skipped').hidden = false; }
  const link = $('#writing-first'); link.textContent = 'Open the project'; link.href = result.url; link.hidden = false;
  const files = result.paperError?.files;
  if (files?.length) {
    // Several bibliography files: the author picks one, as when adding a paper to any project.
    const add = (documentId) => run(async () => {
      status.textContent = 'Adding the paper…';
      try { const added = await api(`/api/writing/projects/${result.projectId}/papers`, { method: 'POST', body: JSON.stringify({ paperId, documentId }) }); go(added.url, reported(added)); }
      catch (error) { if (!choose(error, add)) throw error; }
    });
    choose({ status: 409, details: { files } }, add);
    status.textContent = [done, listed].filter(Boolean).join(' ');
    return;
  }
  status.textContent = [done, reported(result), paperNote, listed].filter(Boolean).join(' ');
  link.focus();
}
function chosenStart() {
  const [kind, id] = $('#writing-start').value.split(':');
  return kind === 'template' ? { template: id } : kind === 'copy' ? { copyOf: id } : {};
}
function describeStart() {
  const choice = chosenStart(), help = $('#writing-start-help'), license = $('#writing-license'), name = $('#writing-name');
  const template = templates.find((item) => item.id === choice.template), copied = projects.find((item) => item.id === choice.copyOf);
  license.hidden = !template?.license?.url;
  if (template?.license?.url) { license.href = template.license.url; license.textContent = 'License: ' + (template.license.name || 'see source'); }
  help.textContent = template ? (template.description || 'Starts with the template’s files, folders and main document.') : copied ? 'Copies the current files, compiler, main document and spelling language. History, comments, chat and sharing are not copied.' : '';
  help.hidden = !help.textContent;
  // Suggest a name, but never replace one the author typed.
  const suggested = template ? template.name : copied ? 'Copy of ' + copied.name : importing() ? readCloneLine($('#writing-remote').value)?.name || '' : '';
  if (!name.value.trim() || name.value === autoName) { name.value = suggested.slice(0, 150); autoName = name.value; }
}

function showNew(open, focus = true) {
  $('#writing-new').hidden = !open;
  $('#writing-new-toggle').setAttribute('aria-expanded', String(open));
  if (open && focus) $('#writing-name').focus();
}

async function start() {
  // The paper or map named in the address: its title, and a check that this account may use it.
  const query = new URLSearchParams(paperId ? { paper: paperId } : mapId ? { map: mapId } : {});
  let context;
  try { context = await api('/api/writing?' + query); }
  catch (error) { if (error.status === 401) $('#writing-sign-in').hidden = false; throw error; }
  if (!context.enabled) { status.textContent = 'Writing is not connected yet. Ask your administrator to connect Writer.'; return; }
  const source = context.context?.[0];
  if (source) {
    $('#writing-context-title').textContent = (source.type === 'map' ? 'Write from the research map “' : 'Add “') + source.title + (source.type === 'map' ? '”' : '” to a project');
    $('#writing-context-help').textContent = source.type === 'map'
      ? 'Open a project with this map in its Argument panel, then link sections of your draft to the map.'
      : 'The paper goes into the project’s bibliography (nothing else changes), ready to cite with \\cite. Collaborators see it at once; History shows who added it.';
    $('#writing-context').hidden = false;
    $('#writing-name').value = source.title.slice(0, 150);
  }
  const data = await api('/api/writing/projects' + (mapId ? '?map=' + encodeURIComponent(mapId) : ''));
  newUrl = data.newUrl || null;
  if (!data.available) { status.textContent = data.message || 'Writer is unavailable right now. Try again shortly.'; return; }
  projects = data.projects;
  $('#writing-sort').value = sort;
  render();
  [templates, overleaf] = await Promise.all([
    api('/api/writing/templates').then((result) => result.templates || [], () => []),
    // An older Writer, or Git switched off in Writer: no Import choice. Over the library's limit: Import stays, with the
    // limit's sentence (the saved tokens are listed again on the next visit).
    api('/api/writing/overleaf').then((result) => ({ available: result.available === true, credentials: Array.isArray(result.credentials) ? result.credentials : [], code: result.code || null, note: '' }),
      (error) => error.status === 429 ? { available: true, credentials: [], code: null, note: error.message } : { available: false, credentials: [], code: null, note: '' }),
  ]);
  startOptions();
  // From a paper or a map, creating a project for it is likely: start with the form open.
  if (paperId || mapId || !projects.some((project) => inView(project, 'all'))) showNew(true, false);
  if (newUrl) { const all = $('#writing-all'); all.href = newUrl; all.hidden = false; }
  if (mapId) $('#writing-outline-row').hidden = false;
  describeMode();
  $('#writing-ready').hidden = false; status.textContent = overleaf.note;
}

$('#writing-outline').addEventListener('change', () => { requestId = newRequestId(); describeOutline(); });
$('#writing-new-toggle').addEventListener('click', () => showNew($('#writing-new').hidden));
$('#writing-search').addEventListener('input', render);
// A different start is a different project: a new request ID, so a retry never opens the earlier choice.
$('#writing-start').addEventListener('change', () => { requestId = newRequestId(); describeStart(); describeMode(); });
$('#writing-name').addEventListener('input', () => { nameTouched = true; });
$('#writing-remote').addEventListener('input', () => { readRemote(); });
$('#writing-token').addEventListener('change', () => { tokenPicked = true; renderTokens(); if (!$('#writing-token-add').hidden) $('#writing-token-label').focus(); });
$('#writing-token-save').addEventListener('click', () => void saveToken());
// Enter in the Label or Token field saves the token; it never starts the import.
for (const field of ['#writing-token-label', '#writing-token-secret']) $(field).addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); void saveToken(); } });
for (const button of document.querySelectorAll('.writing-filter')) button.addEventListener('click', () => { filter = button.dataset.filter; selected.clear(); render(); });
$('#writing-sort').addEventListener('change', () => {
  sort = SORT_KEYS.includes($('#writing-sort').value) ? $('#writing-sort').value : 'updated';
  try { localStorage.setItem('paperlib-writing-sort', sort); } catch {}
  render();
});
$('#writing-bulk-clear').addEventListener('click', () => { selected.clear(); render(); $('#writing-title').tabIndex = -1; $('#writing-title').focus(); });
$('#writing-new').addEventListener('submit', (event) => {
  event.preventDefault();
  if (importing()) { void run(importProject); return; }
  void run(async () => {
    const name = $('#writing-name').value.trim();
    if (!name) { status.textContent = 'Name the project.'; $('#writing-name').focus(); return; }
    status.textContent = 'Creating the project…';
    // The same request ID on a repeated click opens the same new project instead of making two.
    const result = await api('/api/writing/projects', { method: 'POST', body: JSON.stringify({ name, requestId, ...chosenStart(), ...(paperId ? { paperId } : {}), ...(mapId ? { mapId } : {}), ...(withOutline() ? { outline: true } : {}) }) });
    const note = 'Created “' + name + '”.' + [reported(result), outlineReport(result.outline)].filter(Boolean).map((part) => ' ' + part).join('');
    // Something was left out: let the author read it, and open the project themselves. The request ID stays, so
    // pressing Create again returns this same project.
    if (outlineNeedsAttention(result.outline)) { status.textContent = note; const link = $('#writing-first'); link.textContent = 'Open the project'; link.href = result.url; link.hidden = false; link.focus(); return; }
    requestId = newRequestId();
    go(result.url, note);
  });
});
start().catch((error) => { status.textContent = error.message; });
window.addEventListener('pageshow', (event) => { if (event.persisted) location.reload(); });
window.addEventListener('storage', (event) => {
  if (event.key === 'paperlib-session-account') location.reload();
  if (event.key === 'paperlib-font-size') applyFontSize();
});

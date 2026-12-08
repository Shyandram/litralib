import { applyTheme, watchTheme } from './theme.js?v=2026-11-readray-1';
import { enterWorkspace, installDialogMotion, withMotion } from './workspace-motion.js?v=4-shadow';
installDialogMotion();
import { recoverySnapshot, recoverEvidence } from './research-draft.js?v=1';
import { rankPaperConnections } from './paper-graph-model.js?v=0.26.0-insights-1';
import { researchExamples, exampleResearchDraft } from './research-examples.js?v=1';
import { DEFAULT_IDLE_MINUTES, normalizeIdleMinutes } from './session-policy.js?v=1';
import { renderPaperRelation, paperRelationLabel } from './paper-relations-view.js?v=2026-11-workflows-1';
import { createResearchCandidatesView } from './research-candidates-view.js?v=2';
import { createResearchAnalysisView } from './research-analysis-view.js?v=4';
import { storylineLayout, isHandPlaced } from './research-map-layout.js?v=3';
import { createResearchGraphView } from './research-graph-view.js?v=10';
import { researchMapModel } from './research-map-model.js?v=5';
import { researchStoryline } from './research-storyline.js?v=1';
import { renderStoryline, takeStorylineEdit } from './research-storyline-view.js?v=5';
import { researchPrompts, addPoint, editPoint, movePoint, changePrompt, deletePoint, deleteQuestion, evidenceChoices, fileEvidence, unfileEvidence, needsConfirm, MESSAGES as STORY_MESSAGES } from './research-storyline-edit.js?v=5';
import {
  investigationMarkdown,
  researchPositions,
  researchEvidenceLabel,
  researchFieldLabels,
} from './research-model.js?v=5';

const $ = (id) => document.getElementById(id);
const node = (tag, text, cls = '') => {
  const element = document.createElement(tag);
  element.textContent = text;
  element.className = cls;
  return element;
};
const button = (text, action, primary = false) => {
  const element = node(
    'button',
    text,
    'button ' + (primary ? 'primary' : 'ghost'),
  );
  element.type = 'button';
  element.onclick = action;
  return element;
};
// Destructive actions use the shared danger variant so they stand apart from neutral actions.
const dangerButton = (text, action) => {
  const element = button(text, action);
  element.classList.replace('ghost', 'danger');
  return element;
};
const field = (label, input) => {
  const element = node('label', label);
  element.append(input);
  return element;
};
const blank = (paperIds) => ({
  question: 'Untitled research map',
  canvas: { version: 1, includeLegacy: false, nodes: [], edges: [] },
  subquestions: [],
  paperIds,
  findings: [],
  answer: '',
  nextSteps: '',
});
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const params = new URLSearchParams(location.search);
let draft = blank(
  [
    ...new Set(
      (params.get('papers') || '').split(',').filter((id) => uuid.test(id)),
    ),
  ].slice(0, 12),
);
let papers = [],
  retrieval = null,
  graph = null,
  selected = 'empty',
  dirty = false,
  busy = false,
  account = null,
  alive = true,
  drawVersion = 0;
let analysisView, candidatesView;
let recoveredDraft = null;
const recoveryKey = () => `litralib-map-draft:${account}:${draft.id || 'new'}`;
function rememberDraft() {
  if (!account || !dirty) return;
  try {
    sessionStorage.setItem(recoveryKey(), JSON.stringify({ version: 1, savedAt: Date.now(), draft: recoverySnapshot(draft) }));
    $('map-save-state').title = 'Unsaved work is recoverable in this tab. Save to keep it on the server.';
  } catch {
    $('map-save-state').title = 'Browser recovery is unavailable. Save or export before leaving.';
  }
}
function forgetDraft() {
  if (account) try { sessionStorage.removeItem(recoveryKey()); } catch {}
  recoveredDraft = null;
  $('map-recovery').hidden = true;
  $('map-save-state').removeAttribute('title');
}
function offerRecovery() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(recoveryKey()) || 'null');
    if (saved?.version !== 1 || !saved.draft || Date.now() - saved.savedAt > 7 * 86400000) return;
    if ((saved.draft.id || '') !== (draft.id || '') || !Array.isArray(saved.draft.paperIds) || !Array.isArray(saved.draft.findings)) return;
    recoveredDraft = recoverySnapshot(saved.draft);
    const conflict = Boolean(draft.id && draft.revision !== recoveredDraft.revision);
    $('map-recovery-message').textContent = conflict
      ? 'This map changed since your unsaved draft. Download the draft to keep your work; the saved map stays open.'
      : 'You have an unsaved draft from this tab. Restore it to continue, or keep the saved version.';
    $('map-recovery-restore').hidden = conflict;
    $('map-recovery').hidden = false;
  } catch { /* A malformed or unavailable browser draft must not block the saved map. */ }
}
let paperRelations = null, relationsRequest = 0;
function clearPaperRelations() {
  paperRelations = null;
  relationsRequest++;
  graph?.setSimilarity([]);
}
let idleTimer,
  connectMode = false,
  previousLayout = null,
  previousPositions = new Map();
let selectedOnly = draft.paperIds.length > 0;
const expanded = new Set(),
  lifetime = new AbortController();
applyTheme();
watchTheme();

// The inspector is a panel at the right edge (on phones it replaces the board): it slides in and back out.
function setPane(pane) { return withMotion($('map-inspector'), 'right', () => applyPane(pane)); }
function applyPane(pane) {
  const details = pane === 'details';
  const changed = $('map-stage').classList.contains('show-details') !== details;
  $('map-stage').classList.toggle('show-details', details);
  $('map-view-map').setAttribute('aria-pressed', String(!details));
  $('map-view-details').setAttribute('aria-pressed', String(details));
  if (!details && graph) {
    const current = graph;
    requestAnimationFrame(() => {
      if (alive && graph === current && !$('map-stage').classList.contains('show-details')) {
        current.resize();
        current.select(selected, true, false);
      }
    });
  }
  if (details) {
    $('map-stage').classList.remove('editor-closed');
    $('map-inspector').hidden = false;
  }
  if (changed && !details) enterWorkspace($('map-stage'));
}
$('map-view-map').onclick = () => { if (alive && !busy) setPane('map'); };

// Map or Storyline in the board. The choice is not saved and never marks the map changed.
let boardMode = 'map', storylineDrawn = '';
// Writer sections linked to the open map, for the Storyline rows ("Written in"); only used while they belong to the open map.
let writerSections = { id: '', sections: [] };
function writtenIn() {
  const places = {};
  if (!draft.id || writerSections.id !== draft.id) return places;
  for (const item of writerSections.sections) (places[item.targetId] ||= []).push({ label: item.projectName + (item.heading ? ' › ' + item.heading : ''), url: item.url });
  return places;
}
function setBoard(mode) {
  boardMode = mode === 'storyline' ? 'storyline' : 'map';
  const story = boardMode === 'storyline';
  $('map-stage').classList.toggle('show-storyline', story);
  $('map-mode-map').setAttribute('aria-pressed', String(!story));
  $('map-mode-storyline').setAttribute('aria-pressed', String(story));
  $('map-view-map').textContent = story ? 'Storyline' : 'Map';
  $('map-storyline').hidden = !story;
  enterWorkspace(story ? $('map-storyline') : $('map-stage'));
  storylineDrawn = '';
  if (story) paintStoryline();
  else if (graph) {
    const current = graph;
    requestAnimationFrame(() => {
      if (alive && graph === current && boardMode === 'map') {
        current.resize();
        current.select(selected, true, false);
      }
    });
  }
}
// Like the map, the outline lists only papers the library still has; a row for a missing one would select nothing.
function currentStoryline() {
  const known = new Set(papers.map((p) => p.id));
  return researchStoryline({ ...draft, paperIds: (draft.paperIds || []).filter((id) => known.has(id)) }, papers);
}
function paintStoryline() {
  if (boardMode !== 'storyline') return;
  const storyline = currentStoryline(), prompts = researchPrompts(draft, storyline), written = writtenIn(), drawn = JSON.stringify([prompts, selected, written]);
  // Leaving a field repaints the map; the outline is redrawn only when it differs, so a click under way still lands.
  if (drawn === storylineDrawn) return;
  storylineDrawn = drawn;
  const ready = () => alive && !busy;
  renderStoryline($('map-storyline'), prompts, {
    selectedId: selected,
    written,
    // Choosing a row selects it in the list and beside it; on a phone the list stays. Details opens the editor.
    onChoose: (id) => {
      if (!ready()) return;
      paintMap(id);
      select(id, { pane: false });
    },
    onSelect: (id) => {
      if (!ready()) return;
      paintMap(id);
      select(id);
      // On a phone the board is hidden now; keep focus with the details, as choosing a node on the map does.
      if (innerWidth <= 700) $('map-node-type').focus({ preventScroll: true });
    },
    onShowOnMap: (id) => {
      if (!ready()) return;
      setBoard('map');
      if (innerWidth <= 700) setPane('map');
      if (id !== selected) paintMap(id);
    },
    onAdd: (key, text, under) => {
      if (!ready()) return false;
      // As createNode does: keep where the map shows every point before adding one (on a copy, kept only if added).
      return applyStoryEdit(addPoint(laidOut(), key, text, { under, occupied: graph?.positions() || [] }));
    },
    onEdit: (id, text) => ready() && applyStoryEdit(editPoint(draft, id, text)),
    onMove: (id, direction) => {
      if (!ready()) return;
      applyStoryEdit(movePoint(laidOut(), id, direction, { occupied: graph?.positions() || [] }));
    },
    onMoveTo: (id, key) => { if (ready()) applyStoryEdit(changePrompt(draft, id, key)); },
    onDelete: (id) => {
      if (!ready()) return;
      const item = storyItem(id);
      // Writer off: nothing can link here. Writer's sections for this map known: whether this point is written there.
      const linked = $('map-writing').hidden ? false : writerSections.id === draft.id ? Boolean(writtenIn()[id]?.length) : null;
      if (needsConfirm(draft, id, { writer: linked, papers }) && !confirm(deleteQuestion(draft, id, item))) return;
      applyStoryEdit(deletePoint(draft, id));
    },
    // Evidence under a challenge or claim: searched on the page, no request. An excerpt is kept first, as Unresolved.
    onSearchEvidence: (pointId, query) => evidenceChoices(draft, papers, pointId, query),
    onFile: (pointId, choice) => {
      if (!ready()) return false;
      if (choice.kind !== 'excerpt') return applyStoryEdit(fileEvidence(draft, choice.key, pointId));
      // Not kept when it could not be filed here.
      if ((draft.canvas?.edges.length || 0) >= 180) { status(STORY_MESSAGES.edgeLimitFile); return false; }
      const kept = capture(choice.evidence, '', { select: false });
      if (!kept) return false;
      const filed = applyStoryEdit(fileEvidence(draft, kept, pointId));
      if (filed) status('Passage kept as Unresolved and filed under this point. Your interpretation stays separate from its source.');
      return filed;
    },
    onUnfile: (pointId, endpoint) => { if (ready()) applyStoryEdit(unfileEvidence(draft, endpoint, pointId)); },
  });
}
// A copy of the draft that keeps where the map shows every point, for a Storyline edit to start from.
function laidOut() {
  const copy = structuredClone(draft);
  rememberLayout(copy);
  return copy;
}
// An in-place edit still open in the Storyline is applied before the map is saved or left, so it is never lost.
function settleStoryEdit() {
  const open = takeStorylineEdit($('map-storyline'));
  if (open && alive) applyStoryEdit(editPoint(draft, open.id, open.value));
}
function revealStoryRow(id) {
  if (boardMode !== 'storyline') return;
  const row = [...$('map-storyline').querySelectorAll('.storyline-row')].find((item) => item.dataset.id === id);
  row?.scrollIntoView({ block: 'center' });
}
function storyItem(id) {
  const story = currentStoryline();
  return [...story.sections.flatMap((s) => s.groups.flatMap((g) => g.items)), ...story.notes].find((item) => item.id === id);
}
// Applies a Storyline edit (research-storyline-edit.js) through the usual unsaved-draft path. True when the edit was
// taken or there was nothing to change; false when it was refused with a reason, which is shown.
function applyStoryEdit(result) {
  if (result.changed) {
    draft = result.draft;
    markDirty();
    paintMap(selected);
    refreshEditor();
  }
  if (result.message) status(result.message);
  return result.changed || !result.message;
}
$('map-mode-map').onclick = () => { if (alive) setBoard('map'); };
$('map-mode-storyline').onclick = () => { if (alive) setBoard('storyline'); };
$('map-view-details').onclick = () => { if (alive && !busy) setPane('details'); };

function saveState() {
  const state = $('map-save-state');
  state.textContent = !alive ? 'Unavailable' : busy ? 'Working…' : dirty ? 'Unsaved changes' : draft.id ? 'Saved privately' : 'New map';
  state.dataset.state = dirty ? 'unsaved' : draft.id ? 'saved' : 'new';
  $('map-save').disabled = busy || !alive;
}
function status(text) {
  $('map-status').textContent = text;
  saveState();
}
function stopAccess(message) {
  settleStoryEdit();
  rememberDraft();
  alive = false;
  recoveredDraft = null;
  $('map-recovery').hidden = true;
  document.querySelector('.map-journey').hidden = true;
  $('map-help-dialog').close();
  analysisView?.reset();
  candidatesView?.reset();
  dirty = false;
  previousLayout = null;
  document.title = 'Research map · LitraLib';
  clearTimeout(idleTimer);
  clearPaperRelations();
  lifetime.abort();
  graph?.destroy();
  graph = null;
  draft = blank([]);
  papers = [];
  retrieval = null;
  $('map-visual').replaceChildren();
  $('map-storyline').replaceChildren();
  writerSections = { id: '', sections: [] };
  setBoard('map');
  $('map-command').close();
  $('map-context').close();
  $('map-context-actions').replaceChildren();
  $('map-selection-delete').hidden = true;
  $('map-command-results').replaceChildren();
  commandSearch.value = '';
  document
    .querySelectorAll('.map-palette button')
    .forEach((b) => (b.disabled = true));
  $('map-editor').replaceChildren();
  $('map-saved').replaceChildren(new Option('Research maps', ''));
  $('map-counts').textContent = '';
  $('map-stage').hidden = true;
  $('map-view-switcher').hidden = true;
  $('map-access').hidden = false;
  $('map-access-message').textContent = message;
  status('Research is unavailable.');
  for (const id of [
    'map-analysis',
    'map-view-map',
    'map-view-details',
    'map-layout',
    'map-connect',
    'map-save',
    'map-refresh',
    'map-export',
    'map-delete',
    'map-saved',
  ])
    $(id).disabled = true;
  dirty = false;
}
async function raw(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    credentials: 'same-origin',
    cache: 'no-store',
    signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(20000)]),
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401)
      stopAccess(
        'Sign in to LitraLib in the library tab, then reopen this research map.',
      );
    throw Object.assign(
      new Error(result.error?.message || 'The request failed.'),
      { status: response.status },
    );
  }
  return result.data;
}
async function checkSession() {
  const session = await raw('/api/session');
  if (account && session.identity.accountId !== account) {
    stopAccess(
      'The signed-in account changed. Reopen Research from the library to use that account.',
    );
    throw new Error('The account changed.');
  }
  return session;
}
async function api(path, options) {
  await checkSession();
  return raw(path, options);
}
function setBusy(value) {
  busy = value;
  if (value) $('map-context').close();
  $('map-selection-delete').disabled = value;
  candidatesView?.setBusy(value);
  $('map-stage').setAttribute('aria-busy', String(value));
  for (const id of [
    'map-analysis',
    'map-view-map',
    'map-view-details',
    'map-layout',
    'map-connect',
    'map-save',
    'map-refresh',
    'map-export',
    'map-saved',
  ])
    $(id).disabled = value;
  $('map-delete').disabled = value || !draft.id;
  $('map-editor').disabled = value;
  document.querySelectorAll('.map-journey button, #map-recovery button').forEach(control => { control.disabled = value; });
  document
    .querySelectorAll('.map-palette button')
    .forEach((b) => (b.disabled = value));
  $('map-layout-undo').disabled = value || !previousLayout;
  saveState();
}
async function run(operation) {
  if (busy || !alive) return;
  setBusy(true);
  try {
    await operation();
  } catch (error) {
    syncPicker();
    if (alive)
      status(
        error.name === 'TimeoutError'
          ? 'The request timed out. Your draft is still here. Retry when the connection is available.'
          : error.message,
      );
  } finally {
    if (alive) setBusy(false);
  }
}
function markDirty() {
  dirty = true;
  rememberDraft();
  analysisView?.changed();
  status('Changes stay in this draft until you save.');
  document.title = (draft.question || 'Research map') + ' · LitraLib';
  counts();
  paintStoryline();
}
function leave() {
  settleStoryEdit();
  if ((dirty || recoveredDraft) && !confirm('Discard unsaved research map changes?')) return false;
  forgetDraft();
  return true;
}
function counts() {
  const target = retrieval?.target;
  if (target && !draft.canvas?.nodes.some(n => n.id === target)
    && !draft.subquestions.some(q => q.id === target)) retrieval = null;
  const context = draft.canvas?.nodes.find(n => n.id === target)?.label
    || draft.subquestions.find(q => q.id === target)?.text || draft.question;
  candidatesView?.update(retrieval, context);
  const changed = draft.findings.filter(
    (item) => item.evidence.state !== 'current',
  ).length;
  const count = draft.findings.length;
  $('map-counts').textContent = `${count} saved ${count === 1 ? 'passage' : 'passages'}${
    changed ? ` · ${changed} changed ${changed === 1 ? 'source' : 'sources'}` : ''
  }`;
}
function canonical() {
  const url = new URL('/research.html', location.origin);
  if (draft.id) url.searchParams.set('id', draft.id);
  else if (draft.paperIds.length)
    url.searchParams.set('papers', draft.paperIds.join(','));
  history.replaceState(null, '', url);
}
async function savedList() {
  const list = await api('/api/research/workspaces');
  $('map-saved').replaceChildren(
    new Option('＋ New research map', NEW_MAP),
    ...list.map((item) => new Option(item.question, item.id)),
  );
  syncPicker();
}
// The picker names the map on screen: a saved one by its question, an unsaved one as "Unsaved map" (so "New research
// map" is never the selected choice and can always be chosen to start again).
const NEW_MAP = '__new';
function syncPicker() {
  const picker = $('map-saved');
  const unsaved = picker.querySelector('option[value=""]');
  if (!draft.id && !unsaved) picker.prepend(new Option('Unsaved map', ''));
  else if (draft.id && unsaved) unsaved.remove();
  picker.value = draft.id || '';
}
async function loadPapers() {
  clearPaperRelations();
  const data = await api(
    '/api/research/evidence?ids=' +
      encodeURIComponent(draft.paperIds.join(',')),
  );
  papers = data.papers;
}
function finding(id) {
  return draft.findings.find((item) => item.id === id);
}
function currentNode() {
  return researchMapModel(draft, { papers, expanded }).nodes.find(
    (item) => item.id === selected,
  );
}
function paintMap(id = selected) {
  const focus = id !== selected || !graph;
  selected = id;
  const sourceFinding = finding(id.startsWith('source:') ? id.slice(7) : id);
  if (sourceFinding) expanded.add(sourceFinding.subquestionId || 'question');
  const version = ++drawVersion;
  const viewport = graph?.viewport();
  graph?.destroy();
  $('map-visual').querySelector('.map-welcome')?.remove();
  const model = researchMapModel(draft, { papers, expanded });
  $('map-stage').classList.toggle('is-empty', model.nodes.every(item => item.type === 'empty'));
  if (!model.nodes.some((item) => item.id === selected))
    selected = model.nodes[0]?.id;
  graph = createResearchGraphView($('map-visual'), model, {
    direction: 'horizontal',
    editable: true,
    hideEmptyNode: true,
    viewport,
    connectMode,
    onCreate: (type, position) =>
      type === 'paper'
        ? addPaper(position)
        : type
        ? createNode(type, { position })
        : openNodeMenu(position),
    onMove: (id, position) => {
      if (
        alive &&
        !busy &&
        !['empty', 'papers'].includes(id) &&
        !id.startsWith('more:')
      ) {
        const canvas = ensureCanvas();
        (canvas.layout ||= {})[id] = { ...position };
        markDirty();
      }
    },
    onConnect: (source, target) => connectNodes(source, target),
    onEdge: (edge) => editEdge(edge),
    onContext: openGraphContext,
    focusZoom: 1,
    onSelect: (item) => {
      select(item.id);
      if (innerWidth <= 700) $('map-node-type').focus({ preventScroll: true });
    },
    label: 'Question, evidence and answer map',
  });
  const currentGraph = graph;
  if (model.nodes.every(item => item.type === 'empty')) {
    const welcome = node('section', '', 'map-welcome');
    welcome.setAttribute('aria-label', 'Start a research map');
    welcome.append(node('p', 'Your next investigation', 'map-welcome-kicker'),
      node('h1', 'What do you want to understand?'),
      node('p', 'Ask a question. Find evidence in your papers. Build an answer you can trace back to its sources.'));
    const choices = node('div', '', 'map-welcome-actions');
    choices.append(button('Ask a question', () => createNode('question'), true), button('Try an example', () => $('map-help-dialog').showModal()), button('Add a library paper', () => addPaper()));
    welcome.append(choices, node('p', 'Your map is private. Nothing is saved until you choose Save.', 'map-welcome-hint'));
    $('map-visual').append(welcome);
  }
  void graph.ready.then(() => {
    if (alive && version === drawVersion)
      currentGraph.select(selected, focus || innerWidth <= 700, false);
    if (alive && version === drawVersion) updateSimilarityLinks();
  });
  counts();
  syncPicker();
  $('map-delete').disabled = busy || !draft.id;
  paintStoryline();
}
function select(id, { pane = true } = {}) {
  if (
    !researchMapModel(draft, { papers, expanded }).nodes.some(
      (n) => n.id === id,
    )
  )
    id = selected;
  if (selected !== id) relationsRequest++;
  selected = id;
  paintStoryline();
  if (paperRelations && id !== 'paper:' + paperRelations.focusId) clearPaperRelations();
  const item = currentNode();
  if (!item) return;
  if (item.type === 'more') {
    expanded.add(item.parent);
    paintMap(item.parent);
    select(item.parent, { pane });
    return;
  }
  if (pane) setPane('details');
  refreshEditor();
}
// The editor half of select(): draws the inspector for the selected node from the current draft, without switching
// panes, so it is bound to the draft a Storyline edit just made.
function refreshEditor() {
  const item = currentNode();
  if (!item || item.type === 'more') return;
  const id = selected;
  $('map-stage').classList.remove('is-composing');
  showDeleteAction(nodeDeletion(id));
  $('map-inspector').scrollTop = 0;
  $('map-editor').replaceChildren();
  $('map-editor').disabled = busy;
  const labels = {
    question: 'Research question',
    subquestion: 'Subquestion',
    evidence: 'Saved evidence',
    source: 'Source and provenance',
    answer: 'Working answer',
    next: 'Next check',
    paper: 'Library paper',
    collection: 'Sources',
  };
  $('map-node-type').textContent = labels[item.type] || nodeTypes[item.type] || 'Research node';
  if (item.custom) customEditor(draft.canvas.nodes.find((n) => n.id === id));
  else if (item.type === 'empty') {
    const steps = node('ol', '', 'map-start-steps');
    for (const text of [
      'Add a question, observation or idea.',
      'Choose Find related evidence on that node.',
      'Keep as evidence the passages that matter, then mark Supports or Challenges.',
      'Cite in answer, then Save.',
    ])
      steps.append(node('li', text));
    $('map-editor').append(
      node('h1', 'Start anywhere'),
      node(
        'p',
        'Drag a node from the palette, right-click the canvas, or press Tab. Start with an experiment, a question or an idea.',
      ),
    );
    actions(
      button('Ask a question', () => createNode('question'), true),
      button('Record an observation', () => createNode('experiment')),
      button('Explore an idea', () => createNode('idea')),
    );
    $('map-editor').append(
      node('h2', 'How a map grows', 'map-start-heading'),
      steps,
      node(
        'p',
        'Want help planning? Add your question or idea, then choose Design with Pi on it. Pi proposes steps you accept one at a time.',
        'muted',
      ),
      node('p', 'Any order works. No template is required.', 'muted'),
    );
  } else if (item.type === 'question') questionEditor();
  else if (item.type === 'subquestion') subquestionEditor(id);
  else if (item.type === 'evidence') evidenceEditor(finding(id));
  else if (item.type === 'source') sourceEditor(finding(id.slice(7)));
  else if (item.type === 'answer') answerEditor();
  else if (item.type === 'next') nextEditor();
  else if (item.type === 'paper')
    paperEditor(papers.find((value) => 'paper:' + value.id === id));
  else {
    $('map-editor').append(
      node('h2', item.label),
      node(
        'p',
        'Select a paper to inspect its available original highlights, abstract or saved insights.',
      ),
    );
  }
}
function input(text, value, maxLength, change, rows = 3) {
  const element = document.createElement('textarea');
  element.value = value;
  element.maxLength = maxLength;
  element.rows = rows;
  element.setAttribute('aria-label', text);
  element.oninput = () => {
    change(element.value);
    markDirty();
  };
  element.onchange = () => paintMap();
  return field(text, element);
}
function actions(...items) {
  const row = node('div', '', 'map-actions');
  row.append(...items);
  $('map-editor').append(row);
  return row;
}
const nodeTypes = {
  motivation: 'Motivation / why it matters',
  challenge: 'Challenge / what is hard',
  question: 'Question',
  claim: 'Claim / argument',
  statement: 'Statement',
  experiment: 'Experiment / observation',
  idea: 'Idea / hypothesis',
  note: 'Note',
  answer: 'Working answer',
  next: 'Next check',
};
// target: the draft to write into; a Storyline edit passes a copy, so a refused edit leaves the draft untouched.
function rememberLayout(target = draft) {
  if (!target.canvas) return;
  const ids = new Set([
    ...target.canvas.nodes.map((n) => n.id),
    ...target.findings.flatMap((n) => [n.id, 'source:' + n.id]),
    ...target.paperIds.map((id) => 'paper:' + id),
    ...target.subquestions.map((q) => q.id),
    ...(target.answer ? ['answer'] : []),
    ...(target.nextSteps ? ['next'] : []),
    ...(target.canvas.includeLegacy
      ? ['question', 'answer', 'next', ...target.subquestions.map((q) => q.id)]
      : []),
  ]);
  const layout = (target.canvas.layout ||= {});
  for (const entry of graph?.positions() || [])
    if (ids.has(entry.id)) layout[entry.id] = { ...entry.position };
}
function ensureCanvas() {
  return (draft.canvas ||= {
    version: 1,
    includeLegacy: true,
    nodes: [],
    edges: [],
  });
}
function pruneEdges(ids) {
  if (draft.canvas) {
    draft.canvas.edges = draft.canvas.edges.filter(
      (e) => !ids.includes(e.source) && !ids.includes(e.target),
    );
    for (const id of ids) delete draft.canvas.layout?.[id];
  }
}
function nodeDeletion(id) {
  if (draft.canvas?.nodes.some(n => n.id === id)) return { label: 'Delete node', run: () => deleteMapNode(id) };
  if (draft.findings.some(n => n.id === id)) return { label: 'Delete evidence', run: () => deleteMapNode(id) };
  if (draft.subquestions.some(n => n.id === id)) return { label: 'Delete branch', run: () => deleteMapNode(id) };
  if (id?.startsWith('paper:') && draft.paperIds.includes(id.slice(6))) return { label: 'Remove paper from map', run: () => deleteMapNode(id) };
  return null;
}
function showDeleteAction(action) {
  const control = $('map-selection-delete');
  control.hidden = !action;
  control.disabled = busy || !alive;
  control.textContent = action?.label === 'Remove paper from map' ? 'Remove' : 'Delete';
  control.setAttribute('aria-label', action?.label || 'Delete selected item');
  control.title = action ? action.label + ' · Library papers are kept' : '';
  control.onclick = () => { if (alive && !busy) action?.run(); };
}
function deleteMapNode(id) {
  if (!alive || busy) return;
  const custom = draft.canvas?.nodes.find(n => n.id === id);
  const note = finding(id);
  const branch = draft.subquestions.find(n => n.id === id);
  const paperId = id?.startsWith('paper:') ? id.slice(6) : null;
  if (custom) {
    if (!confirm('Remove this node and its connections? Saved evidence is kept.')) return;
    draft.canvas.nodes = draft.canvas.nodes.filter(n => n.id !== id);
    pruneEdges([id]);
  } else if (note) {
    if ([draft.answer, ...(draft.canvas?.nodes || []).map(n => n.details)].some(text => text.includes(`[evidence ${id}]`))) {
      status('Remove this passage’s citation from the answer before deleting its evidence.');
      return;
    }
    if (!confirm('Remove this saved evidence? The library paper is kept.')) return;
    draft.findings = draft.findings.filter(n => n.id !== id);
    pruneEdges([id, 'source:' + id]);
  } else if (branch) {
    if (!confirm('Remove this branch? Its saved evidence will move to the main question.')) return;
    draft.subquestions = draft.subquestions.filter(n => n.id !== id);
    draft.findings.forEach(n => { if (n.subquestionId === id) n.subquestionId = ''; });
    pruneEdges([id]);
  } else if (paperId && draft.paperIds.includes(paperId)) {
    if (draft.findings.some(n => n.evidence.paperId === paperId)) {
      status('Remove this paper’s saved evidence before removing it from the map. The library paper is kept.');
      return;
    }
    if (!confirm('Remove this paper from this map? The library paper is kept.')) return;
    draft.paperIds = draft.paperIds.filter(value => value !== paperId);
    papers = papers.filter(paper => paper.id !== paperId);
    pruneEdges([id, ...(!papers.length ? ['papers'] : [])]);
    clearPaperRelations();
  } else return;
  if (retrieval?.target === id) { retrieval = null; candidatesView?.reset(); }
  markDirty();
  paintMap();
  select(selected);
}
function deleteConnection(id) {
  if (!alive || busy || !draft.canvas?.edges.some(edge => edge.id === id)) return;
  if (!confirm('Delete this connection? Both nodes and their evidence are kept.')) return;
  draft.canvas.edges = draft.canvas.edges.filter(edge => edge.id !== id);
  markDirty();
  paintMap();
  select(selected);
}
function addEdge(source, target, relation) {
  const canvas = ensureCanvas();
  if (canvas.edges.length >= 180) {
    status('Use at most 180 connections.');
    return;
  }
  if (
    source === target ||
    canvas.edges.some(
      (e) =>
        e.source === source && e.target === target && e.relation === relation,
    )
  )
    return;
  canvas.edges.push({ id: crypto.randomUUID(), source, target, relation });
}
function showEditor(title) {
  $('map-stage').classList.add('is-composing');
  showDeleteAction(null);
  setPane('details');
  $('map-inspector').scrollTop = 0;
  $('map-node-type').textContent = title;
  $('map-editor').replaceChildren();
}
function addPaper(position) {
  if (!alive || busy) return;
  showEditor('Add a library paper');
  const query = document.createElement('input');
  query.type = 'search';
  query.maxLength = 300;
  query.setAttribute('aria-label', 'Find a library paper');
  const results = node('div', '');
  $('map-editor').append(field('Find a library paper', query));
  const find = () =>
    run(async () => {
      const data = await api(
        '/api/research/papers?search=' + encodeURIComponent(query.value.trim()),
      );
      results.replaceChildren();
      for (const paper of data.papers.slice(0, 20))
        results.append(
          button(paper.title, () =>
            run(async () => {
              const key = 'paper:' + paper.id;
              if (
                !draft.paperIds.includes(paper.id) ||
                !papers.some((p) => p.id === paper.id)
              ) {
                if (
                  !draft.paperIds.includes(paper.id) &&
                  draft.paperIds.length >= 12
                ) {
                  status('Use up to 12 library papers.');
                  return;
                }
                const ids = [...new Set([...draft.paperIds, paper.id])];
                const contexts = await api(
                  '/api/research/evidence?ids=' +
                    encodeURIComponent(ids.join(',')),
                );
                rememberLayout();
                draft.paperIds = ids;
                papers = contexts.papers;
                (ensureCanvas().layout ||= {})[key] =
                  position || insertionPosition();
                markDirty();
              }
              paintMap(key);
              select(key);
            }),
          ),
        );
      if (!data.papers.length)
        results.append(
          node(
            'p',
            'No matching library papers. Add the paper in Library first.',
          ),
        );
      status(
        'Choose a library paper. Its source identity comes from the library.',
      );
    });
  actions(button('Search library', find, true));
  $('map-editor').append(results);
  query.onkeydown = (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void find();
    }
  };
  query.focus();
}
function insertionPosition() {
  const positions = graph?.positions() || [];
  const parent = positions.find((n) => n.id === selected)?.position || {
    x: -270,
    y: 0,
  };
  const point = { x: parent.x + 270, y: parent.y };
  let tries = 0;
  while (
    positions.some(
      (n) =>
        Math.abs(n.position.x - point.x) < 220 &&
        Math.abs(n.position.y - point.y) < 105,
    ) &&
    tries++ < 300
  )
    point.y += 115;
  return point;
}
function createNode(type = 'question', preset = {}) {
  if (!alive || busy) return;
  showEditor('Create a node');
  const chooser = document.createElement('select');
  chooser.setAttribute('aria-label', 'Node type');
  for (const [value, label] of Object.entries(nodeTypes))
    chooser.add(new Option(label, value));
  chooser.value = type;
  const label = document.createElement('textarea');
  label.rows = 3;
  label.maxLength = 800;
  label.value = preset.label || '';
  label.setAttribute('aria-label', 'Node label');
  label.placeholder = 'What do you want to understand or record?';
  const details = document.createElement('textarea');
  details.rows = 3;
  details.maxLength = 8000;
  details.value = preset.details || '';
  details.setAttribute('aria-label', 'Node details');
  details.placeholder = 'Add context, an observation, or a next step (optional).';
  $('map-editor').append(
    field('Node type', chooser),
    field('Node label', label),
    field('Details / recorded observation', details),
  );
  if (preset.source)
    $('map-editor').append(
      node(
        'p',
        'Suggested prompt. Edit it before adding; accepting also creates the displayed connection: ' +
          preset.relation +
          '.',
      ),
    );
  actions(
    button(
      'Add node',
      () => {
        if (!label.value.trim()) {
          label.focus();
          return;
        }
        const canvas = ensureCanvas();
        if (canvas.nodes.length >= 60) {
          status('Use at most 60 custom nodes.');
          return;
        }
        const item = {
          id: crypto.randomUUID(),
          type: chooser.value,
          label: label.value.trim(),
          details: details.value,
          interpretation: '',
          origin: 'user',
          position: preset.position || insertionPosition(),
        };
        rememberLayout();
        canvas.nodes.push(item);
        if (preset.source)
          addEdge(preset.source, item.id, preset.relation || 'relates to');
        if (draft.question === 'Untitled research map')
          draft.question = item.label.slice(0, 800);
        markDirty();
        paintMap(item.id);
        select(item.id);
      },
      true,
    ),
    button('Cancel', () => select(selected)),
  );
  label.focus();
}
function connectNodes(source = selected, target = '') {
  if (!alive || busy) return;
  const model = researchMapModel(draft, { papers, expanded });
  const valid = model.nodes.filter(
    (n) => !['empty', 'more', 'collection'].includes(n.type),
  );
  if (valid.length < 2) {
    status('Create two nodes before connecting them.');
    return;
  }
  // From Connect with nothing connectable selected: start from the first node; both ends can be changed.
  if (!valid.some((n) => n.id === source)) source = valid[0].id;
  showEditor('Connect nodes');
  const from = document.createElement('select'),
    to = document.createElement('select'),
    relation = document.createElement('input');
  from.setAttribute('aria-label', 'Connection source');
  to.setAttribute('aria-label', 'Connection target');
  relation.setAttribute('aria-label', 'Connection label');
  relation.maxLength = 80;
  relation.value = 'relates to';
  for (const n of valid) {
    from.add(new Option(n.label.slice(0, 80), n.id));
    to.add(new Option(n.label.slice(0, 80), n.id));
  }
  from.value = source;
  to.value = target || valid.find((n) => n.id !== source).id;
  $('map-editor').append(
    field('From', from),
    field('To', to),
    field('Relationship', relation),
    node(
      'p',
      'Examples: motivates, tests, challenges, informed by. Direction and meaning are yours.',
    ),
  );
  actions(
    button(
      'Add connection',
      () => {
        if (from.value === to.value || !relation.value.trim()) {
          status('Choose two different nodes and name their relationship.');
          return;
        }
        addEdge(from.value, to.value, relation.value.trim());
        markDirty();
        paintMap(source);
        select(source);
      },
      true,
    ),
    button('Cancel', () => select(selected)),
  );
}
function editEdge(edge) {
  if (edge.kind === 'similarity' && paperRelations && alive && !busy) {
    showEditor('Paper similarity');
    const data = paperRelations.data;
    renderPaperRelation($('map-editor'), edge.match, { papers: data.nodes, openPaper: id => openSource({ paperId: id }).click() });
    actions(button('Back to paper', () => select('paper:' + paperRelations.focusId)));
    return;
  }
  if (edge.kind !== 'relation' || busy || !alive) return;
  const item = draft.canvas?.edges.find((e) => e.id === edge.id);
  if (!item) return;
  showEditor('Relationship');
  showDeleteAction({ label: 'Delete connection', run: () => deleteConnection(item.id) });
  $('map-editor').append(
    input('Connection label', item.relation, 80, (value) => {
      if (value.trim()) item.relation = value;
    }),
  );
  actions(
    dangerButton('Remove connection', () => deleteConnection(item.id)),
  );
}
// Pi design guidance starts from a reasoning node; it opens the Pi panel and makes no request by itself.
const designAnchors = ['question', 'claim', 'idea', 'experiment', 'statement'];
function designWithPi(anchorId) {
  if (!busy && alive) void analysisView.open({ mode: 'design', anchorId });
}
function customEditor(item) {
  const primary = actions(
    button('Find related evidence', () => run(() => search(item.id)), true),
    button('Connect to…', () => connectNodes(item.id)),
    ...(designAnchors.includes(item.type)
      ? [
          button('Design with Pi', () => designWithPi(item.id)),
          button('Investigate with Pi', () => {
            if (!busy && alive) void analysisView.open({ mode: 'run', anchorId: item.id });
          }),
        ]
      : []),
  );
  primary.classList.add('map-primary-actions');
  primary.remove();
  $('map-editor').append(
    ...(item.origin === 'agent'
      ? [node('p', `Suggested by ${item.agentName || 'one of your AI tools'} · accepted by you · review against sources.`, 'map-source-label')]
      : []),
    ...(item.origin === 'pi'
      ? [
          node(
            'p',
            'Pi suggestion accepted by you · review against sources.',
            'map-source-label',
          ),
        ]
      : []),
    node('h2', nodeTypes[item.type]),
    input('Node label', item.label, 800, (value) => (item.label = value)),
    input(
      item.type === 'experiment'
        ? item.experimentStatus === 'planned'
          ? 'Experiment plan'
          : 'Setup and recorded observation'
        : 'Node details',
      item.details,
      8000,
      (value) => (item.details = value),
      5,
    ),
  );
  if (item.type === 'experiment') {
    const stage = document.createElement('select');
    stage.setAttribute('aria-label', 'Experiment stage');
    stage.add(
      new Option('Planned experiment · no observations yet', 'planned'),
    );
    stage.add(new Option('Recorded observation', 'recorded'));
    stage.value = item.experimentStatus || 'recorded';
    stage.onchange = () => {
      item.experimentStatus = stage.value;
      markDirty();
      paintMap();
      select(item.id);
    };
    $('map-editor').append(field('Experiment stage', stage));
  }
  if (item.type === 'experiment')
    $('map-editor').append(
      node(
        'p',
        item.experimentStatus === 'planned'
          ? 'A proposed experiment plan. No observations are recorded by this suggestion.'
          : 'Your experimental record. This is separate from paper excerpts and is not independently verified.',
      ),
      input(
        'Your interpretation',
        item.interpretation,
        2000,
        (value) => (item.interpretation = value),
      ),
    );
  $('map-editor').append(node('h3', 'Explore this node', 'map-section-heading'), primary);
  scopeControl();
  for (const match of item.details.matchAll(/\[evidence ([a-f0-9-]+)\]/gi)) {
    const note = finding(match[1]);
    if (note)
      $('map-editor').append(
        button(
          'Inspect citation: ' +
            (note.evidence.source?.title || 'Saved passage'),
          () => {
            paintMap(note.id);
            select(note.id);
          },
        ),
      );
  }
  actions(
    button('Suggest next nodes', () => {
      const suggestions =
        item.type === 'experiment'
          ? [
              ['question', 'What could explain: ' + item.label, 'motivates'],
              [
                'experiment',
                'Check whether this observation repeats under different conditions',
                'follow up with',
              ],
            ]
          : [
              [
                'experiment',
                'Design an experiment to test: ' + item.label,
                'tested by',
              ],
              ['question', 'Under which conditions could this fail?', 'raises'],
            ];
      const section = node('section', '', 'map-suggestions');
      section.append(
        node(
          'p',
          'Suggested prompts · review before adding. These are templates, not inferred findings.',
        ),
      );
      for (const [type, label, relation] of suggestions)
        section.append(
          button(nodeTypes[type] + ': ' + label, () =>
            createNode(type, { label, source: item.id, relation }),
          ),
        );
      $('map-editor').querySelector('.map-suggestions')?.remove();
      $('map-editor').append(section);
    }),
  );
  const related = (draft.canvas?.edges || []).filter(
    (e) => e.source === item.id || e.target === item.id,
  );
  if (related.length) {
    $('map-editor').append(node('h3', 'Connections'));
    for (const edge of related) {
      const other = draft.canvas.nodes.find(
        (n) => n.id === (edge.source === item.id ? edge.target : edge.source),
      );
      $('map-editor').append(
        button(
          (edge.source === item.id ? '→ ' : '← ') +
            edge.relation +
            ' · ' +
            (other?.label || 'Saved evidence'),
          () => editEdge({ ...edge, kind: 'relation' }),
        ),
      );
    }
  }
  actions(
    dangerButton('Remove node', () => deleteMapNode(item.id)),
  );
}
$('map-layout').onclick = () =>
  run(async () => {
    const model = researchMapModel(draft, { papers, expanded });
    if (model.nodes.every((n) => n.type === 'empty')) {
      status('Create a node before arranging the map.');
      return;
    }
    const currentGraph = graph;
    await currentGraph.ready;
    if (!alive || graph !== currentGraph) return;
    // Tidy up discards hand placement, so it asks first when there is any.
    if (
      (draft.canvas?.nodes || []).some((n) => isHandPlaced(draft.canvas, n.id)) &&
      !confirm('Tidy up lays out every point again, including points you placed by hand. Undo layout puts them back.')
    )
      return;
    previousLayout = Object.fromEntries(
      currentGraph.positions().map((n) => [n.id, { ...n.position }]),
    );
    previousPositions = new Map((draft.canvas?.nodes || []).map((n) => [n.id, n.position ? { ...n.position } : null]));
    currentGraph.arrange(storylineLayout(model, currentStoryline()));
    ensureCanvas();
    rememberLayout();
    // Tidied points take their new place as their own, so they do not read as placed by hand.
    for (const n of draft.canvas.nodes)
      if (draft.canvas.layout?.[n.id]) n.position = { ...draft.canvas.layout[n.id] };
    markDirty();
    status(
      'Layout optimized. Save to keep this arrangement; drag any node to adjust it.',
    );
  });
$('map-layout-undo').onclick = () =>
  run(async () => {
    if (!previousLayout) return;
    const currentGraph = graph;
    await currentGraph.ready;
    if (!alive || graph !== currentGraph) return;
    currentGraph.arrange(previousLayout);
    previousLayout = null;
    rememberLayout();
    // Points also take back their own positions, so a point that was not placed by hand does not read as placed by
    // hand after Undo.
    for (const n of draft.canvas?.nodes || []) {
      if (!previousPositions.has(n.id)) continue;
      const position = previousPositions.get(n.id);
      if (position) n.position = { ...position };
      else delete n.position;
    }
    markDirty();
    status('Previous arrangement restored. Save to keep it.');
  });
const mapMenu = document.querySelector('.map-menu');
document.addEventListener('pointerdown', event => {
  if (mapMenu.open && !mapMenu.contains(event.target)) mapMenu.open = false;
});
mapMenu.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    event.preventDefault();
    mapMenu.open = false;
    mapMenu.querySelector('summary').focus();
  }
});
const commonTypes = new Set(['question', 'paper', 'note', 'answer']);
for (const control of document.querySelectorAll('[data-node-type]')) control.hidden = !commonTypes.has(control.dataset.nodeType);
const moreTypes = button('More types', () => {
  if (!alive || busy) return;
  const expanded = moreTypes.getAttribute('aria-expanded') !== 'true';
  for (const control of document.querySelectorAll('[data-node-type]')) if (!commonTypes.has(control.dataset.nodeType)) control.hidden = !expanded;
  moreTypes.textContent = expanded ? 'Fewer types' : 'More types';
  moreTypes.setAttribute('aria-expanded', String(expanded));
  if (!expanded) document.querySelector('.map-palette').scrollLeft = 0;
});
moreTypes.id = 'map-more-types';
moreTypes.setAttribute('aria-expanded', 'false');
document.querySelector('.map-palette').append(moreTypes);
$('map-help').onclick = () => { if (alive && !busy) $('map-help-dialog').showModal(); };
for (const example of researchExamples) {
  const choice = button(example.title, () => {
    if (!alive || busy || !leave()) return;
    $('map-help-dialog').close();
    reset();
    draft = exampleResearchDraft(example.id);
    const focus = draft.canvas.nodes.find(item => item.type === 'question').id;
    setBoard('storyline'); markDirty(); paintMap(focus); select(focus); setPane('map');
    status('Example opened as an unsaved map. Replace the prompts and add real source evidence.');
  });
  choice.append(node('small', example.description));
  $('map-example-list').append(choice);
}
function focusStep(type) {
  if (!alive || busy) return;
  const existing = draft.canvas?.nodes.find(item => item.type === type);
  if (existing) { paintMap(existing.id); select(existing.id); }
  else if (!draft.canvas || draft.canvas.includeLegacy) { paintMap(type); select(type); }
  else createNode(type);
}
$('map-step-question').onclick = () => focusStep('question');
$('map-step-answer').onclick = () => focusStep('answer');
$('map-step-evidence').onclick = () => {
  if (!alive || busy) return;
  const question = draft.canvas?.nodes.find(item => item.type === 'question');
  if (draft.question === 'Untitled research map' && !question) {
    createNode('question'); status('Write a question first so the evidence search has a clear focus.'); return;
  }
  void run(() => search(question?.id));
};
$('map-recovery-discard').onclick = () => {
  if (confirm('Discard this unsaved recovery draft? The saved map will stay unchanged.')) forgetDraft();
};
$('map-recovery-download').onclick = () => {
  if (!recoveredDraft) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(recoveredDraft, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = 'research-map-unsaved-draft.json'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
$('map-recovery-restore').onclick = () => run(async () => {
  if (!recoveredDraft || (draft.id && draft.revision !== recoveredDraft.revision)) return;
  const candidate = structuredClone(recoveredDraft);
  const contexts = await api('/api/research/evidence?ids=' + encodeURIComponent(candidate.paperIds.join(',')));
  draft = recoverEvidence(candidate, contexts.papers); papers = contexts.papers; recoveredDraft = null; $('map-recovery').hidden = true;
  setBoard('storyline'); markDirty(); canonical(); paintMap(); select(selected); setPane('map');
  status('Unsaved draft restored. Review it and Save when ready.');
});
// Connect: on a mouse it toggles drag-to-connect; a finger cannot drag between nodes, so touch opens the chooser.
$('map-connect').onclick = () => {
  if (!alive || busy) return;
  if (matchMedia('(pointer: coarse)').matches) { connectNodes(); return; }
  connectMode = !connectMode;
  $('map-connect').setAttribute('aria-pressed', String(connectMode));
  paintMap();
  status(
    connectMode
      ? 'Drag from one node to another to connect. You can also choose Connect to… in the node editor.'
      : 'Drag nodes to arrange them.',
  );
};
for (const element of document.querySelectorAll('[data-node-type]')) {
  element.draggable = true;
  element.ondragstart = (event) => {
    if (!alive || busy) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.setData(
      'application/x-research-node',
      element.dataset.nodeType,
    );
    event.dataTransfer.effectAllowed = 'copy';
  };
  element.onclick = () =>
    element.dataset.nodeType === 'paper'
      ? addPaper()
      : createNode(element.dataset.nodeType);
}
$('map-rename').onclick = () => {
  if (busy || !alive) return;
  showEditor('Map title');
  $('map-editor').append(
    input(
      'Map title',
      draft.question,
      800,
      (value) => (draft.question = value),
    ),
  );
  document.querySelector('.map-menu').open = false;
};
const command = $('map-command'),
  commandSearch = $('map-command-search');
const contextMenu = $('map-context');
function openGraphContext({ kind, id, data, clientPosition }) {
  if (!alive || busy || document.querySelector('dialog[open]')) return;
  const item = kind === 'node' ? researchMapModel(draft, { papers, expanded }).nodes.find(n => n.id === id) : null;
  const actions = $('map-context-actions');
  actions.replaceChildren();
  $('map-context-title').textContent = kind === 'edge' ? 'Connection actions' : 'Node actions';
  $('map-context-label').textContent = (item?.label || data?.relation || 'Research connection').slice(0, 180);
  function option(label, operation) {
    actions.append(button(label, () => {
      contextMenu.close();
      if (alive && !busy) operation();
    }));
  }
  if (item) {
    option('Edit / inspect node', () => graph?.select(id));
    if (!['empty', 'papers', 'more', 'source'].includes(item.type)) option('Connect to…', () => connectNodes(id));
    const deletion = nodeDeletion(id);
    if (deletion) option(deletion.label, deletion.run);
    if (item.type === 'source') option('Inspect evidence statement', () => graph?.select(id.slice(7)));
    option('Add a new node…', () => openNodeMenu());
  } else if (kind === 'edge' && data?.kind === 'relation') {
    option('Edit connection', () => editEdge(data));
    option('Delete connection', () => deleteConnection(id));
  } else if (kind === 'edge') {
    option('Inspect source node', () => graph?.select(data.source));
    option('Inspect target node', () => graph?.select(data.target));
    actions.append(node('p', 'Source and citation links are kept with their evidence. Remove the evidence or its citation to remove the link.'));
  }
  if (!actions.children.length) return;
  contextMenu.showModal();
  const bounds = contextMenu.getBoundingClientRect();
  const position = clientPosition || { x: innerWidth / 2, y: innerHeight / 2 };
  contextMenu.style.left = `${Math.max(12, Math.min(position.x, innerWidth - bounds.width - 12))}px`;
  contextMenu.style.top = `${Math.max(12, Math.min(position.y, innerHeight - bounds.height - 12))}px`;
}
$('map-context-close').onclick = () => contextMenu.close();
contextMenu.addEventListener('close', () => $('map-context-actions').replaceChildren());
contextMenu.addEventListener('click', event => {
  const bounds = contextMenu.getBoundingClientRect();
  if (event.target === contextMenu && (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)) contextMenu.close();
});
let commandPosition;
function openNodeMenu(position) {
  if (!alive || busy) return;
  commandPosition = position;
  commandSearch.value = '';
  commandResults();
  command.showModal();
  commandSearch.focus();
}
function commandResults() {
  const results = $('map-command-results');
  results.replaceChildren();
  for (const [type, label] of Object.entries({
    ...nodeTypes,
    paper: 'Library paper',
  }))
    if (
      (type + ' ' + label)
        .toLowerCase()
        .includes(commandSearch.value.toLowerCase())
    )
      results.append(
        button(label, () => {
          command.close();
          if (type === 'paper') addPaper(commandPosition);
          else createNode(type, { position: commandPosition });
        }),
      );
  if (!results.children.length) results.append(node('p', 'No matching node types. Try question, paper, or note.', 'muted'));
}
commandSearch.oninput = commandResults;
$('map-command-close').onclick = () => command.close();
command.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    command.close();
  }
});
document.addEventListener('keydown', (event) => {
  if (document.querySelector('dialog[open]')) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && alive) {
    event.preventDefault();
    void run(save);
    return;
  }
  // The Storyline handles its own keys (Enter adds, Alt+arrows move); map shortcuts stay out of it.
  if (event.target.closest?.('#map-storyline')) return;
  const editing = event.target.closest(
    'input, textarea, select, [contenteditable]',
  );
  if (!editing && alive && !busy && event.shiftKey && event.key === 'F10') {
    event.preventDefault();
    openGraphContext({ kind: 'node', id: selected });
    return;
  }
  if (
    event.key === 'Tab' &&
    !event.shiftKey &&
    !editing &&
    !command.open &&
    alive &&
    !busy &&
    event.target.matches('.research-graph-canvas')
  ) {
    event.preventDefault();
    openNodeMenu();
  }
  if (
    (event.ctrlKey || event.metaKey) &&
    event.key === 'Enter' &&
    alive &&
    !busy &&
    !command.open
  ) {
    event.preventDefault();
    openNodeMenu();
  }
});
function questionEditor() {
  $('map-editor').append(
    node(
      'h1',
      draft.question ? 'Follow the question' : 'Start with one question',
    ),
    input(
      'Research question',
      draft.question,
      800,
      (value) => (draft.question = value),
    ),
    node(
      'p',
      'Select nodes to add a branch, keep evidence or develop your answer.',
    ),
  );
  actions(
    button('Find evidence', () => run(() => search('')), true),
    button('Design with Pi', () => designWithPi('question')),
    button('Add subquestion', () => addSubquestion()),
  );
  scopeControl();
}
function scopeControl() {
  if (!draft.paperIds.length) return;
  const toggle = document.createElement('input');
  toggle.type = 'checkbox';
  toggle.checked = selectedOnly;
  toggle.onchange = () => (selectedOnly = toggle.checked);
  const label = field(
    `Search only this map’s ${draft.paperIds.length} papers`,
    toggle,
  );
  label.className = 'map-scope';
  $('map-editor').append(label);
}
function addSubquestion() {
  if (draft.subquestions.length >= 12) {
    status('Use up to 12 subquestions.');
    return;
  }
  showEditor('New subquestion');
  const text = document.createElement('textarea');
  text.maxLength = 500;
  text.rows = 3;
  text.setAttribute('aria-label', 'New subquestion');
  $('map-editor').append(field('What should this branch investigate?', text));
  actions(
    button(
      'Add branch',
      () => {
        if (!text.value.trim()) {
          text.focus();
          return;
        }
        const item = { id: crypto.randomUUID(), text: text.value.trim() };
        draft.subquestions.push(item);
        markDirty();
        paintMap(item.id);
        select(item.id);
      },
      true,
    ),
    button('Cancel', () => select('question')),
  );
  text.focus();
}
function subquestionEditor(id) {
  const question = draft.subquestions.find((item) => item.id === id);
  $('map-editor').append(
    input(
      'Subquestion',
      question.text,
      500,
      (value) => (question.text = value),
    ),
    node(
      'p',
      'Keep passages that bear on this branch. Their assessments are yours.',
    ),
  );
  scopeControl();
  actions(
    button('Find evidence for this branch', () => run(() => search(id)), true),
    dangerButton('Remove branch', () => deleteMapNode(id)),
  );
}
function sourceDescription(e) {
  $('map-editor').append(
    node(
      'p',
      `${researchEvidenceLabel(e.kind)} · ${researchFieldLabels[e.field]} · ${
        e.state || 'current'
      }`,
      'map-source-label',
    ),
  );
  if (e.source?.page)
    $('map-editor').append(
      node(
        'p',
        `Recorded PDF page ${e.source.page}. Verify the document version in the reader.`,
        'map-source-label',
      ),
    );
  if (e.state && e.state !== 'current')
    $('map-editor').append(
      node(
        'p',
        'This saved source changed or is unavailable. Its captured quote remains a snapshot; verify the source before using it.',
        'map-warning',
      ),
    );
}
function openSource(e) {
  const url = new URL('/', location.origin);
  url.hash = 'paper=' + e.paperId;
  const link = node('a', 'Open source paper ↗', 'button ghost');
  link.href = url.href;
  link.target = '_blank';
  link.rel = 'noopener';
  return link;
}
function cite(note) {
  const token = `[evidence ${note.id}]`;
  if (draft.canvas && !draft.canvas.includeLegacy) {
    const answer = draft.canvas.nodes.find((n) => n.type === 'answer');
    if (answer) {
      if (!answer.details.includes(token)) answer.details += ' ' + token;
      markDirty();
      paintMap(answer.id);
      select(answer.id);
    } else createNode('answer', { label: 'Working answer', details: token });
    return;
  }
  if (!draft.answer.includes(token)) {
    draft.answer += (draft.answer ? ' ' : '') + token;
    markDirty();
  }
  paintMap('answer');
  select('answer');
}
function evidenceEditor(note) {
  const e = note.evidence;
  $('map-editor').append(node('h2', 'Evidence statement'));
  $('map-editor').append(
    node(
      'blockquote',
      e.quote || 'Excerpt unavailable under the current access policy.',
    ),
  );
  $('map-editor').append(node('p', 'Source: ' + (e.source?.title || 'Source unavailable'), 'map-source-label'));
  if (note.proposedBy)
    $('map-editor').append(node('p', `Proposed by ${note.proposedBy} · kept by you · the quote is from the source; check the agent note.`, 'map-source-label'));
  sourceDescription(e);
  const position = document.createElement('select');
  position.setAttribute('aria-label', 'Evidence assessment');
  for (const [value, label] of Object.entries(researchPositions))
    position.add(new Option(label, value));
  position.value = note.position;
  position.onchange = () => {
    note.position = position.value;
    markDirty();
    paintMap();
  };
  const branch = document.createElement('select');
  branch.setAttribute('aria-label', 'Evidence branch');
  for (const item of [{ id: '', text: 'Main question' }, ...draft.subquestions])
    branch.add(new Option(item.text, item.id));
  branch.value = note.subquestionId;
  branch.onchange = () => {
    note.subquestionId = branch.value;
    markDirty();
    paintMap();
  };
  $('map-editor').append(
    field('Your assessment', position),
    input(
      'Your interpretation',
      note.note,
      2000,
      (value) => (note.note = value),
    ),
    ...(draft.canvas && !draft.canvas.includeLegacy
      ? []
      : [field('Keep under', branch)]),
  );
  actions(
    button('Cite in answer', () => cite(note), true),
    button('Connect to…', () => connectNodes(note.id)),
    openSource(e),
    dangerButton('Remove saved evidence', () => deleteMapNode(note.id)),
  );
}
function sourceEditor(note) {
  if (!note) return;
  const e = note.evidence;
  $('map-editor').append(node('h2', e.source?.title || 'Source unavailable'));
  sourceDescription(e);
  $('map-editor').append(
    node('p', [e.source?.authors, e.source?.year].filter(Boolean).join(' · ')),
  );
  actions(
    openSource(e),
    button('Inspect saved passage', () => {
      paintMap(note.id);
      select(note.id);
    }),
  );
}
function answerEditor() {
  $('map-editor').append(
    input(
      'Working answer',
      draft.answer,
      8000,
      (value) => (draft.answer = value),
      7,
    ),
    node(
      'p',
      'Write your interpretation and its limits. Select a saved passage and choose Cite in answer to keep a source reference.',
    ),
  );
  for (const id of new Set(
    [...draft.answer.matchAll(/\[evidence ([a-f0-9-]+)\]/gi)].map(
      (match) => match[1],
    ),
  )) {
    const note = finding(id);
    if (note)
      $('map-editor').append(
        button(
          `Inspect citation: ${note.evidence.source?.title || 'Saved passage'}`,
          () => {
            paintMap(id);
            select(id);
          },
        ),
      );
    else
      $('map-editor').append(
        node(
          'p',
          'A cited evidence note is no longer available in this map.',
          'map-warning',
        ),
      );
  }
  actions(
    button('Plan next check', () => {
      paintMap('next');
      select('next');
    }),
  );
}
function nextEditor() {
  $('map-editor').append(
    input(
      'Next check',
      draft.nextSteps,
      4000,
      (value) => (draft.nextSteps = value),
      6,
    ),
    node(
      'p',
      'Which observation, paper or counterexample could change your answer?',
    ),
  );
}
async function search(target) {
  const question = target
    ? draft.canvas?.nodes.find((item) => item.id === target)?.label ||
      draft.subquestions.find((item) => item.id === target)?.text
    : draft.question;
  if (!draft.question.trim() || !question?.trim()) {
    select('question');
    status('Write the research question before searching.');
    return;
  }
  status('Finding evidence in your library…');
  const result = await api('/api/research/retrieve', {
    method: 'POST',
    body: { question, seedPaperIds: selectedOnly ? [...draft.paperIds] : [] },
  });
  retrieval = { ...result, target };
  counts();
  candidatesView.open();
  status(`${result.evidence.length} candidates in the Candidates panel. Keep a passage to add it to the map.`);
}
function hasCaptured(e, target = '') {
  return draft.findings.some(note =>
    ['paperId', 'field', 'index', 'version'].every(key => note.evidence[key] === e[key])
    && (draft.canvas?.nodes.some(n => n.id === target)
      ? draft.canvas.edges.some(edge => edge.source === target && edge.target === note.id && edge.relation === 'informed by')
      : note.subquestionId === target));
}
// select: false keeps the current selection and pane (the Storyline files a kept excerpt without leaving the list).
// Returns the new passage's ID.
function capture(e, target = '', { select: reveal = true } = {}) {
  if (!draft.question.trim()) {
    status('Write a research question before keeping evidence.');
    select('question');
    return;
  }
  if (hasCaptured(e, target)) {
    status('This passage is already saved in this branch.');
    return;
  }
  if (
    draft.findings.length >= 80 ||
    (!draft.paperIds.includes(e.paperId) && draft.paperIds.length >= 12)
  ) {
    status('A map can hold 80 passages from 12 papers.');
    return;
  }
  if (!draft.paperIds.includes(e.paperId)) draft.paperIds.push(e.paperId);
  const note = {
    id: crypto.randomUUID(),
    subquestionId: draft.subquestions.some((q) => q.id === target)
      ? target
      : '',
    position: 'unresolved',
    note: '',
    evidence: { ...structuredClone(e), state: e.state || 'current' },
  };
  rememberLayout();
  draft.findings.push(note);
  if (draft.canvas?.nodes.some((n) => n.id === target))
    addEdge(target, note.id, 'informed by');
  expanded.add(target || 'question');
  markDirty();
  if (reveal) {
    paintMap(note.id);
    select(note.id);
  } else paintMap(selected);
  status(
    'Passage kept as Unresolved. Your interpretation stays separate from its source.',
  );
  return note.id;
}
function updateSimilarityLinks() {
  if (!paperRelations?.visible) return graph?.setSimilarity([]);
  const inMap = new Set(papers.map(paper => paper.id));
  graph?.setSimilarity(paperRelations.matches
    .filter(({ node }) => inMap.has(node.id)).slice(0, 8)
    .map(({ edge }) => ({ id: 'similarity:' + edge.id,
      source: 'paper:' + edge.source, target: 'paper:' + edge.target,
      kind: 'similarity', relation: paperRelationLabel(edge), match: edge })));
}
function paperConnections(paper) {
  const section = node('section', '', 'map-paper-relations');
  section.setAttribute('aria-label', 'Related papers');
  const show = button('Show related papers', async () => {
    const request = ++relationsRequest;
    show.disabled = true;
    show.textContent = 'Comparing saved insights…';
    try {
      const data = await api('/api/graph?focus=' + encodeURIComponent(paper.id));
      if (!alive || request !== relationsRequest || selected !== 'paper:' + paper.id || !section.isConnected) return;
      paperRelations = { focusId: paper.id, data, matches: rankPaperConnections(data, paper.id), visible: false };
      draw();
    } catch (error) {
      if (alive && request === relationsRequest && section.isConnected) {
        show.disabled = false;
        show.textContent = 'Retry related papers';
        message.textContent = error.message;
      }
    }
  });
  const message = node('p', 'Compare saved insights and shared topics across the library.', 'map-relation-hint');
  message.setAttribute('role', 'status');
  section.append(show, message);
  let count = 5;
  function draw() {
    const state = paperRelations;
    section.replaceChildren(node('h3', 'Related papers'));
    const matches = state.matches;
    const inMap = matches.filter(({ node }) => papers.some(paper => paper.id === node.id));
    section.append(node('p', `${matches.length} related papers · ${inMap.length} in this map. Insights first; topics supplement.`, 'map-relation-hint'));
    if (state.data.meta.truncated) section.append(node('p', `Compared ${state.data.nodes.length} of ${state.data.meta.totalPapers} library papers, prioritizing this paper’s matches.`, 'map-relation-hint'));
    if (inMap.length) {
      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.checked = state.visible;
      toggle.onchange = () => { state.visible = toggle.checked; updateSimilarityLinks(); };
      const toggleLabel = field('Show similarity links on map (up to 8)', toggle);
      toggleLabel.className = 'map-scope';
      section.append(toggleLabel, button('View links on map', () => {
        state.visible = true;
        toggle.checked = true;
        updateSimilarityLinks();
        setPane('map');
        graph?.select('paper:' + paper.id, true, false);
      }));
      section.append(node('p', 'Dashed links show similarity, not agreement or citations. Tap a line or use its list in Map to compare sources.', 'map-relation-hint'));
    }
    if (!matches.length) section.append(node('p', 'No matching insights or shared topics. Generate current insights for more papers, then refresh.'));
    for (const { node: other, edge } of matches.slice(0, count)) {
      const card = node('details');
      card.dataset.paperId = other.id;
      const summary = node('summary', other.title);
      summary.append(node('span', `${papers.some(paper => paper.id === other.id) ? 'In this map · ' : ''}${paperRelationLabel(edge)}`, 'map-relation-hint'));
      card.append(summary);
      renderPaperRelation(card, edge, { papers: state.data.nodes, openPaper: id => openSource({ paperId: id }).click() });
      if (papers.some(paper => paper.id === other.id)) card.append(button('Inspect in map', () => { paintMap('paper:' + other.id); select('paper:' + other.id); }));
      else card.append(openSource({ paperId: other.id }));
      section.append(card);
    }
    if (matches.length > count) section.append(button('Show more related papers', () => { count += 5; draw(); }));
    section.append(button('Refresh related papers', () => { clearPaperRelations(); const next = paperConnections(paper); section.replaceWith(next); next.querySelector('button').click(); }));
    updateSimilarityLinks();
  }
  if (paperRelations?.focusId === paper.id) draw();
  return section;
}
function paperEditor(paper) {
  if (!paper) return;
  $('map-editor').append(node('h2', paper.title), paperConnections(paper));
  const choices = document.createElement('select');
  choices.setAttribute('aria-label', 'Paper evidence section');
  for (const [key, label] of Object.entries(researchFieldLabels))
    if (paper.fields[key]?.length) choices.add(new Option(label, key));
  const passages = node('div', '');
  const draw = () => {
    passages.replaceChildren();
    const key = choices.value;
    for (const [index, quote] of (paper.fields[key] || []).entries()) {
      const e = {
        paperId: paper.id,
        field: key,
        index,
        quote,
        version: paper.versions[key],
        kind:
          key === 'abstract'
            ? 'abstract'
            : key === 'highlights'
            ? 'highlight'
            : 'insight',
        source:
          paper.fieldSources?.[key]?.[index] ||
          (key === 'abstract' ? paper.source : paper.insightSource),
        state:
          !['abstract', 'highlights'].includes(key) &&
          paper.status === 'outdated'
            ? 'outdated'
            : 'current',
      };
      passages.append(
        node('p', researchEvidenceLabel(e.kind), 'map-source-label'),
        node('blockquote', quote),
        button('Keep as evidence', () => capture(e), true),
      );
    }
  };
  choices.onchange = draw;
  $('map-editor').append(field('Available evidence', choices), passages);
  draw();
  if (!choices.options.length)
    $('map-editor').append(
      node(
        'p',
        'No readable evidence is available here. Open the paper and add original highlights.',
      ),
    );
  actions(openSource({ paperId: paper.id }));
}
async function save() {
  settleStoryEdit();
  if (!draft.question.trim()) {
    select('question');
    status('Write a research question before saving.');
    return false;
  }
  if (
    draft.canvas &&
    !draft.canvas.includeLegacy &&
    !draft.canvas.nodes.length &&
    !draft.findings.length &&
    !draft.paperIds.length
  ) {
    status('Create a node before saving.');
    return false;
  }
  rememberLayout();
  const data = await api(
    '/api/research/workspaces' + (draft.id ? '/' + draft.id : ''),
    { method: draft.id ? 'PATCH' : 'POST', body: draft },
  );
  if (draft.canvas && !data.canvas) {
    draft.id = data.id;
    draft.revision = data.revision;
    canonical();
    throw new Error(
      'The running server needs to restart to save research canvases. Your canvas remains in this unsaved draft.',
    );
  }
  forgetDraft();
  draft = data;
  dirty = false;
  canonical();
  paintMap();
  select(selected);
  await savedList();
  document.title = (draft.question || 'Research map') + ' · LitraLib';
  status('Research map saved privately.');
  void analysisView?.committed().then(refreshInbox);
  if ($('map-watch').disabled) void loadWatch();
  return true;
}
// Proposal inbox: suggestions from Pi or the person's own AI tools that wait for review on this map.
let inboxSets = [];
function closeInbox() {
  $('map-inbox-list').hidden = true;
  $('map-inbox').setAttribute('aria-expanded', 'false');
}
function renderInbox() {
  // The count shows items that can still be accepted; out-of-date sets stay listed so they can be dismissed.
  const waiting = inboxSets.reduce((total, set) => total + (set.state === 'current' ? set.counts.pending : 0), 0);
  $('map-inbox').hidden = !inboxSets.length;
  $('map-inbox').textContent = `Inbox (${waiting})`;
  if (!inboxSets.length) closeInbox();
  $('map-inbox-list').replaceChildren(
    ...inboxSets.map((set) => {
      const from = set.source.kind === 'agent' ? 'Proposal from ' + set.source.name : { 'pi-design': 'Pi design guide', 'pi-run': 'Pi research run', watch: 'New paper match' }[set.source.kind] || 'Pi review';
      return button(`${from} · ${set.counts.pending} pending${set.state === 'stale' ? ' · out of date' : ''} · ${new Date(set.createdAt).toLocaleDateString()}`, () => {
        closeInbox();
        void analysisView.open({ proposalSetId: set.id });
      });
    }),
  );
}
// Map watch: when on, newly added library papers that match this map arrive in its inbox (no Pi requests).
async function loadWatch() {
  const id = draft?.id;
  $('map-watch').disabled = !id;
  $('map-watch').checked = false;
  if (!id) return;
  try {
    const { watching } = await api(`/api/research/workspaces/${id}/watch`);
    if (draft?.id === id) $('map-watch').checked = watching;
  } catch {}
}
async function refreshInbox() {
  const id = draft?.id;
  let sets = [];
  if (id) try { sets = (await api('/api/research/proposals?workspaceId=' + encodeURIComponent(id))).sets.filter((set) => set.counts.pending); } catch {}
  if (draft?.id !== id) return;
  inboxSets = sets;
  renderInbox();
}
async function load(id) {
  clearPaperRelations();
  const data = await api('/api/research/workspaces/' + id);
  const contexts = await api(
    '/api/research/evidence?ids=' + encodeURIComponent(data.paperIds.join(',')),
  );
  analysisView?.reset();
  selectedOnly = false;
  previousLayout = null;
  draft = data;
  papers = contexts.papers;
  dirty = false;
  retrieval = null;
  expanded.clear();
  canonical();
  setBoard('storyline');
  paintMap('question');
  select('question');
  setPane('map');
  status('Saved research map opened.');
  offerRecovery();
  void refreshInbox();
  void loadWatch();
  void loadWriterSections(id);
}
// Writer sections linked to this map (owner only; the server asks Writer over loopback). Hidden when unavailable.
async function loadWriterSections(id) {
  const box = $('map-writer-used'), list = $('map-writer-used-list');
  box.hidden = true;
  writerSections = { id: '', sections: [] };
  paintStoryline();
  let data;
  try { data = await api(`/api/research/workspaces/${id}/writer-sections`); } catch { return; }
  if (draft?.id !== id) return;
  writerSections = { id, sections: data.available ? data.sections : [] };
  paintStoryline();
  if (!data.available || !data.sections.length) return;
  const nodes = new Map(researchMapModel(draft, { papers, expanded }).nodes.map((n) => [n.id, n]));
  list.replaceChildren(...data.sections.map((item) => {
    const li = document.createElement('li'), link = document.createElement('a');
    link.href = item.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
    link.textContent = item.projectName + (item.heading ? ' › ' + item.heading : '') + ' ↗';
    li.append(link);
    const node = nodes.get(item.targetId);
    if (node) {
      const show = document.createElement('button');
      show.type = 'button'; show.className = 'button ghost';
      show.textContent = 'Show ' + (String(node.label || node.title || 'node').slice(0, 60));
      show.addEventListener('click', () => select(item.targetId));
      li.append(' ', show);
    }
    return li;
  }));
  box.hidden = false;
}
candidatesView = createResearchCandidatesView({
  trigger: $('map-candidates'),
  isSaved: item => Boolean(item && hasCaptured(item.evidence, retrieval?.target)),
  onKeep: (evidence, target) => {
    if (!alive || busy) return false;
    // capture() returns the new passage's ID; the panel closes on exactly true.
    return Boolean(capture(evidence, target)) || $('map-status').textContent;
  },
  sourceLink: openSource,
});
$('map-watch').onchange = () => run(async () => {
  const on = $('map-watch').checked;
  try {
    await api(`/api/research/workspaces/${draft.id}/watch`, { method: on ? 'PUT' : 'DELETE' });
    status(on ? 'Watching for new papers that match this map. Matches arrive in its inbox; no Pi requests are used.' : 'Stopped watching for new papers.');
  } catch (error) {
    $('map-watch').checked = !on;
    status(error.message);
  }
});
$('map-inbox').onclick = () => {
  const list = $('map-inbox-list');
  list.hidden = !list.hidden;
  $('map-inbox').setAttribute('aria-expanded', String(!list.hidden));
};
$('map-candidates').onclick = () => run(async () => {
  await checkSession();
  candidatesView.open();
});
analysisView = createResearchAnalysisView({
  api,
  getDraft: () => draft,
  getNodeLabels: () =>
    new Map(
      researchMapModel(draft, { papers, expanded }).nodes.map(
        (n) => [n.id, n.label],
      ),
    ),
  prepare: async () => {
    if (busy || !alive)
      throw new Error('Wait for the current map operation to finish.');
    let saved = false;
    await run(async () => {
      settleStoryEdit();
      saved = dirty || !draft.id ? await save() : true;
    });
    if (!saved)
      throw new Error(
        $('map-status').textContent || 'Save the map before analysis.',
      );
    return true;
  },
  applyDraft: (value, id) => {
    if (busy || !alive) throw new Error('The map is currently unavailable.');
    draft = value;
    previousLayout = null;
    markDirty();
    paintMap(id || selected);
    select(selected);
  },
  inspect: (id) => {
    if (!alive) return;
    paintMap(id);
    select(selected);
  },
  onProposalsChanged: () => void refreshInbox(),
});
// "Draft from my papers" is a mode inside Pi review: one Pi request when asked; lines are accepted one at a time.
$('map-analysis').onclick = () => {
  if (!busy && alive) void analysisView.open();
};
$('map-save').onclick = () => run(save);
$('map-saved').onchange = () =>
  run(async () => {
    const id = $('map-saved').value;
    if (!id) return;
    if (!leave()) {
      syncPicker();
      return;
    }
    if (id === NEW_MAP) reset();
    else await load(id);
  });
function reset() {
  forgetDraft();
  clearPaperRelations();
  analysisView?.reset();
  inboxSets = [];
  renderInbox();
  previousLayout = null;
  selectedOnly = false;
  draft = blank([]);
  void loadWatch();
  papers = [];
  retrieval = null;
  expanded.clear();
  dirty = false;
  canonical();
  setBoard('storyline');
  paintMap('question');
  select('question');
  setPane('map');
  status('Start with a question in the Storyline, or switch to Map and use Add to map.');
}
$('map-refresh').onclick = () =>
  run(async () => {
    if (!leave()) return;
    if (draft.id) await load(draft.id);
    else {
      await loadPapers();
      paintMap();
      select(selected);
    }
    document.querySelector('.map-menu').open = false;
  });
$('map-export').onclick = () =>
  run(async () => {
    settleStoryEdit();
    if ((dirty || !draft.id) && !(await save())) return;
    const current = await api('/api/research/workspaces/' + draft.id);
    const url = URL.createObjectURL(
      new Blob([investigationMarkdown(current)], { type: 'text/markdown' }),
    );
    const link = node('a', '');
    link.href = url;
    link.download = 'research-map.md';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status('Brief exported with source labels and assessments.');
    document.querySelector('.map-menu').open = false;
  });
$('map-delete').onclick = () =>
  run(async () => {
    if (
      !draft.id ||
      !confirm(
        'Delete this private map and its evidence notes? Library papers are kept.',
      )
    )
      return;
    await api('/api/research/workspaces/' + draft.id, {
      method: 'DELETE',
      body: { revision: draft.revision },
    });
    reset();
    await savedList();
    document.querySelector('.map-menu').open = false;
  });
$('map-inspector-close').onclick = () => withMotion($('map-inspector'), 'right', () => {
  $('map-stage').classList.remove('is-composing');
  $('map-inspector').hidden = true;
  $('map-stage').classList.add('editor-closed');
  applyPane('map');
});
$('map-retry').onclick = () => location.reload();
let lastActivity = 0,
  lastHeartbeat = 0;
function idleMinutes() {
  try { return normalizeIdleMinutes(localStorage.getItem('paperlib-auto-logout-minutes')); }
  catch { return DEFAULT_IDLE_MINUTES; }
}
function scheduleIdle() {
  clearTimeout(idleTimer);
  if (!alive || !account) return;
  let timestamp = lastActivity || Date.now();
  try {
    timestamp =
      Number(localStorage.getItem('paperlib-last-session-activity')) ||
      timestamp;
  } catch {}
  const remaining = idleMinutes() * 60000 - (Date.now() - timestamp);
  if (remaining <= 0) {
    void checkSession()
      .then(async () => {
        await raw('/api/session', { method: 'DELETE' });
        try {
          localStorage.setItem('paperlib-session-account', '');
        } catch {}
      })
      .catch(() => {})
      .finally(() =>
        stopAccess(
          'Locked after inactivity. Sign in through the library to reopen your saved map.',
        ),
      );
    return;
  }
  idleTimer = setTimeout(scheduleIdle, remaining);
}
function activity() {
  if (!account || !alive) return;
  const now = Date.now();
  if (now - lastActivity < 1000) return;
  lastActivity = now;
  try {
    localStorage.setItem('paperlib-last-session-activity', String(now));
  } catch {}
  scheduleIdle();
  if (now - lastHeartbeat >= 60000) {
    lastHeartbeat = now;
    void api('/api/session/activity', {
      method: 'PUT',
      body: { idleMinutes: idleMinutes() },
    }).catch((error) => {
      if (alive) status(error.message);
    });
  }
}
for (const event of ['pointerdown', 'keydown', 'wheel'])
  document.addEventListener(event, activity, { passive: true });
window.addEventListener('storage', (event) => {
  if (
    event.key === 'paperlib-session-account' &&
    account &&
    event.newValue !== account
  )
    stopAccess(
      'Your library session changed. Reopen Research after signing in.',
    );
  else if (
    ['paperlib-last-session-activity', 'paperlib-auto-logout-minutes'].includes(
      event.key,
    )
  )
    scheduleIdle();
});
window.addEventListener('beforeunload', (event) => {
  settleStoryEdit();
  if (dirty) {
    event.preventDefault();
    event.returnValue = '';
  }
});
window.addEventListener('focus', () => {
  if (account && alive)
    void checkSession().catch((error) => {
      if (alive) status(error.message);
    });
});
window.addEventListener('pageshow', (event) => {
  if (event.persisted) location.reload();
});
$('map-writing').addEventListener('click', async () => {
  const target = window.open('', '_blank');
  if (target) target.opener = null;
  try {
    settleStoryEdit();
    if ((dirty || !draft.id) && !(await save())) { target?.close(); return; }
    const link = '/writing.html?map=' + encodeURIComponent(draft.id);
    if (target) target.location.href = link;
    else status('Allow a new tab to open Writer. Your map is saved.');
  } catch (error) { target?.close(); status(error.message); }
});
window.addEventListener('pagehide', () => {
  settleStoryEdit();
  rememberDraft();
  analysisView?.destroy();
  clearTimeout(idleTimer);
  alive = false;
  lifetime.abort();
  graph?.destroy();
  candidatesView?.destroy();
});
try {
  const session = await raw('/api/session');
  account = session.identity.accountId;
  if (
    !['admin', 'editor', 'editor-pro', 'user', 'user-pro'].includes(
      session.identity.role,
    )
  )
    stopAccess(
      'Research maps require an account with research access. You can still browse permitted papers in the library.',
    );
  else {
    $('map-stage').hidden = false;
    document.querySelector('.map-journey').hidden = false;
    $('map-view-switcher').hidden = false;
    const writing = await api('/api/writing').catch(() => ({ enabled: false }));
    $('map-writing').hidden = !writing.enabled;
    await savedList();
    const id = params.get('id');
    let linked = '';
    if (id && uuid.test(id)) {
      await load(id);
      // Writer section links name a node ("&node="); select() ignores an unknown ID, so nothing is revealed.
      const node = params.get('node');
      if (node && /^(?:question|answer|next|[a-f0-9-]{36})$/i.test(node) && draft.id === id) {
        select(node.toLowerCase());
        if (selected === node.toLowerCase()) linked = selected;
      }
      const proposal = params.get('proposal');
      if (proposal && uuid.test(proposal) && draft.id === id) void analysisView.open({ proposalSetId: proposal });
    }
    else {
      await loadPapers();
      setBoard('storyline');
      paintMap();
      select('question');
      status(
        'Start with a question in the Storyline, or switch to Map and use Add to map.',
      );
    }
    setPane('map');
    // The linked point is chosen in the Storyline; bring its row into view (repaints keep the list's scroll).
    if (linked) revealStoryRow(linked);
    setBusy(false);
    offerRecovery();
    scheduleIdle();
  }
} catch (error) {
  if (alive) stopAccess(error.message);
}

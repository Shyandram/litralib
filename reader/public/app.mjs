import { account, integrated } from './runtime.mjs';
// The library's shared motion (dialogs shrink away when they close); the reader works without it.
import('/workspace-motion.js?v=4-shadow').then((motion) => motion.installDialogMotion()).catch(() => {});
import * as pdfjs from './vendor/pdf.min.mjs';
import {
  EventBus,
  PDFViewer,
  PDFLinkService,
  PDFFindController,
  LinkTarget,
} from './vendor/pdf_viewer.mjs';
import {
  savePaper,
  getPaper,
  listPapers,
  removePaper,
  saveFile,
  getFile,
} from './store.mjs';
import { markKind } from './annotation-model.mjs';
import { AnnotationSync } from './sync.mjs';
import { ResearchPanel } from './research.mjs';
import { installReferenceNavigation } from './pdf-references.mjs';
import { ReferencePanel } from './references.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;
const $ = (id) => document.getElementById(id);
const container = $('viewer-container');
let current,
  task,
  documentPdf,
  viewer,
  bus,
  linkService,
  ready = false,
  generation = 0;
let selectedPassage, editingId, draft, saveTimer, noticeTimer, findTimer;
let writes = Promise.resolve(),
  canPersist = true,
  viewerAbort,
  referenceNavigation;
function notify(message) {
  $('notice').textContent = message;
  $('notice').hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => ($('notice').hidden = true), 6000);
}
function text(tag, value, className) {
  const node = document.createElement(tag);
  node.textContent = value;
  if (className) node.className = className;
  return node;
}
function button(label, action, className) {
  const node = text('button', label, className);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}
function storageError() {
  $('save-state').textContent = 'Not saved — export your notes';
  notify(
    'Browser storage is unavailable or full. Keep this tab open and export your notes.',
  );
}
function persist() {
  if (!current || !canPersist) return writes;
  const snapshot = structuredClone(current);
  writes = writes
    .catch(() => {})
    .then(() =>
      savePaper(
        current?.id === snapshot.id ? structuredClone(current) : snapshot,
      ),
    )
    .then(() => {
      if (current?.id === snapshot.id)
        $('save-state').textContent = 'Saved in this browser';
    })
    .catch(storageError);
  return writes;
}
async function loadSyncRecord(id) {
  await writes;
  return current?.id === id ? structuredClone(current) : getPaper(id);
}
function updateSyncRecord(id, change) {
  const work = writes
    .catch(() => {})
    .then(async () => {
      const record =
        current?.id === id ? structuredClone(current) : await getPaper(id);
      if (!record) return null;
      const updated = change(record);
      if (current?.id === id) {
        current = updated;
        renderNotes();
        paintHighlights();
      }
      await savePaper(updated);
      return updated;
    });
  writes = work.catch(storageError);
  return work;
}
function syncStatus({ id, state, message }) {
  if (id && current && id !== current.id) return;
  if (state === 'off') $('reading-question').hidden = true;
  $('sync-status').textContent = message;
  $('sync-indicator').textContent = state === 'off' ? 'Local notes' : message;
  $('sync-settings').textContent = state === 'conflict' ? 'Sync conflict' : integrated ? 'Account sync' : 'Annotation sync';
  $('sync-conflict').hidden = !(current && sync.conflicts.has(current.id));
  $('sync-download').disabled = !sync.enabled;
  $('sync-disconnect').disabled = !sync.enabled;
  $('sync-enable').textContent = sync.enabled ? 'Sync now' : 'Enable sync';
}
const sync = new AnnotationSync({
  load: loadSyncRecord,
  update: updateSyncRecord,
  onStatus: syncStatus,
});
let citationJump, citationTarget;
function revealCitationTarget() {
  if (!citationTarget || current?.id !== citationTarget.documentId) return;
  const mark = [...$('viewer').querySelectorAll('.paper-mark')].find(
    (mark) => mark.dataset.annotation === citationTarget.annotationId,
  );
  if (!mark) return;
  citationTarget = null;
  mark.classList.add('citation-flash');
  mark.scrollIntoView({ block: 'center', inline: 'nearest' });
}
function applyCitationJump() {
  if (!citationJump || !ready || current?.id !== citationJump.documentId)
    return;
  const target = citationJump;
  citationJump = null;
  go(target.page);
  if (target.state && target.state !== 'current')
    notify(
      'This source changed after capture. The research workspace retains the original quote.',
    );
  citationTarget = target;
  requestAnimationFrame(revealCitationTarget);
}
const research = new ResearchPanel({
  key: () => sync.token,
  onContext: (record) => {
    $('reading-question').hidden = !record || !sync.enabled;
    $('reading-question-title').textContent = record?.question || '';
  },
  currentDocument: () =>
    current ? { id: current.id, name: current.name } : null,
  ensureSynced: async (id) => {
    await persist();
    await sync.syncNow(id);
    const paper = await loadSyncRecord(id);
    if (!sync.enabled || paper?.sync?.dirty || sync.conflicts.has(id))
      throw new Error(
        'Sync this annotation successfully before capturing research evidence.',
      );
  },
  openSync: () => $('sync-settings').click(),
  openSource: async (source) => {
    if (current?.id === source.documentId && ready) {
      citationJump = source;
      applyCitationJump();
      return;
    }
    if (!(await getFile(source.documentId)))
      throw new Error(
        'This PDF is not stored on this device. Open the identical original PDF, then choose Open PDF source again.',
      );
    citationJump = source;
    await openStored(source.documentId);
  },
});
const references = new ReferencePanel({
  pdf: () => documentPdf,
  documentId: () => current?.id,
  page: () => viewer?.currentPageNumber || 1,
  navigate: (reference) => referenceNavigation?.follow(reference.destination),
});
$('references-open').onclick = () => references.open();
$('reading-question-open').onclick = () => research.open();
$('research-open').onclick = () => research.open();
function annotationChanged() {
  const id = current.id;
  sync.markDirty(current);
  void persist().then(() => sync.queue(id));
}
function position() {
  if (!ready || !current) return;
  current.page = viewer.currentPageNumber;
  current.scale = String(viewer.currentScaleValue);
  const page = viewer
    .getPageView(current.page - 1)
    ?.div.getBoundingClientRect();
  current.offset = page?.height
    ? Math.max(
        0,
        Math.min(
          1,
          (container.getBoundingClientRect().top - page.top) / page.height,
        ),
      )
    : 0;
  current.updatedAt = Date.now();
}
function remember() {
  position();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persist, 350);
}
function setPanel(name, open) {
  document.body.classList.remove('focused');
  $('focus').setAttribute('aria-pressed', 'false');
  $(name === 'notes' ? 'notes-panel' : 'outline-panel').hidden = !open;
  $(name === 'notes' ? 'notes-toggle' : 'contents').setAttribute(
    'aria-expanded',
    String(open),
  );
  if (open && innerWidth < 900) {
    const other = name === 'notes' ? 'contents' : 'notes-toggle';
    $(name === 'notes' ? 'outline-panel' : 'notes-panel').hidden = true;
    $(other).setAttribute('aria-expanded', 'false');
  }
  requestAnimationFrame(() => {
    if (ready && ['page-width', 'page-fit'].includes(current.scale)) {
      const pageNumber = viewer.currentPageNumber;
      viewer.currentScaleValue = current.scale;
      viewer.scrollPageIntoView({ pageNumber });
    }
  });
}
async function recentPapers() {
  try {
    const papers = await listPapers();
    $('recent').replaceChildren();
    $('recent-count').textContent = `${papers.length} paper${
      papers.length === 1 ? '' : 's'
    }`;
    for (const paper of papers) {
      const row = text('div', '', 'recent-item');
      const open = button(
        '',
        () => run(() => openStored(paper.id)),
        'recent-open',
      );
      open.append(
        text('strong', paper.name),
        text(
          'small',
          `Page ${paper.page || 1} of ${paper.total || '—'} · ${
            paper.annotations.length
          } notes & highlights`,
        ),
      );
      const remove = button(
        '×',
        () =>
          run(async () => {
            if (
              confirm(`Remove “${paper.name}” and its notes from this browser?`)
            ) {
              await removePaper(paper.id);
              await recentPapers();
            }
          }),
        'recent-remove',
      );
      remove.setAttribute('aria-label', `Remove ${paper.name}`);
      row.append(open, remove);
      $('recent').append(row);
    }
  } catch {
    notify(
      'Browser storage is unavailable. You can still open a PDF, but it may not be saved.',
    );
  }
}
async function openStored(id) {
  const [paper, bytes] = await Promise.all([getPaper(id), getFile(id)]);
  if (!paper || !bytes)
    throw new Error(
      'This PDF is no longer stored. Please open the original file again.',
    );
  await openDocument(paper, bytes);
}
async function importFile(file) {
  if (!file) return;
  if (file.size > 64 * 1024 * 1024)
    throw new Error('Please choose a PDF smaller than 64 MB.');
  const bytes = await file.arrayBuffer();
  if (!new TextDecoder().decode(bytes.slice(0, 1024)).includes('%PDF-'))
    throw new Error('This file is not a PDF. Please choose a valid PDF.');
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  const id = [...new Uint8Array(hash)]
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('');
  let paper;
  try {
    paper = await getPaper(id);
  } catch {
    /* Allow reading without persistent storage. */
  }
  paper ||= {
    id,
    name: file.name,
    page: 1,
    scale: 'page-width',
    offset: 0,
    annotations: [],
    updatedAt: Date.now(),
  };
  await openDocument(paper, bytes, true);
}
async function closeDocument() {
  if (ready)
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
  position();
  citationTarget = null;
  ready = false;
  clearTimeout(saveTimer);
  await persist();
  generation++;
  viewerAbort?.abort();
  viewerAbort = null;
  ready = false;
  $('selection-tools').hidden = true;
  selectedPassage = null;
  clearTimeout(findTimer);
  if ($('note-dialog').open) $('note-dialog').close();
  if (task) await task.destroy();
  task = documentPdf = viewer = bus = linkService = referenceNavigation = null;
  current = null;
  $('viewer').replaceChildren();
  $('workspace').hidden = true;
  $('welcome').hidden = false;
  $('file-heading').hidden = true;
  document.body.classList.remove('reading', 'focused');
  $('focus').setAttribute('aria-pressed', 'false');
  await recentPapers();
}
async function openDocument(paper, bytes, saveImportedFile = false) {
  if (current) await closeDocument();
  const token = ++generation;
  $('notice').hidden = true;
  clearTimeout(noticeTimer);
  current = structuredClone(paper);
  canPersist = true;
  ready = false;
  renderNotes();
  $('outline').replaceChildren();
  $('filename').textContent = paper.name;
  $('file-heading').hidden = false;
  $('welcome').hidden = true;
  $('workspace').hidden = false;
  $('loading').textContent = 'Opening your paper…';
  $('loading').hidden = false;
  document.body.classList.add('reading');
  $('outline-panel').hidden = $('notes-panel').hidden = true;
  $('contents').setAttribute('aria-expanded', 'false');
  $('notes-toggle').setAttribute('aria-expanded', 'false');
  $('find').hidden = true;
  $('find-toggle').setAttribute('aria-expanded', 'false');
  $('query').value = '';
  $('matches').textContent = '';
  $('save-state').textContent = 'Saving in this browser…';
  bus = new EventBus();
  linkService = new PDFLinkService({
    eventBus: bus,
    externalLinkTarget: LinkTarget.BLANK,
    externalLinkRel: 'noopener noreferrer',
    ignoreDestinationZoom: true,
  });
  const findController = new PDFFindController({ eventBus: bus, linkService });
  viewerAbort = new AbortController();
  viewer = new PDFViewer({
    abortSignal: viewerAbort.signal,
    container,
    viewer: $('viewer'),
    eventBus: bus,
    linkService,
    findController,
    annotationMode: pdfjs.AnnotationMode.ENABLE,
    annotationEditorMode: pdfjs.AnnotationEditorType.DISABLE,
    enableAutoLinking: true,
    enableDetailCanvas: false,
    maxCanvasPixels: innerWidth < 768 ? 2_000_000 : 8_000_000,
  });
  linkService.setViewer(viewer);
  bus.on('pagechanging', () => {
    if (!ready) return;
    syncPage();
    remember();
  });
  bus.on('pagerendered', () => paintHighlights());
  bus.on('updatefindmatchescount', ({ matchesCount }) => {
    $('matches').textContent = matchesCount.total
      ? `${matchesCount.current} / ${matchesCount.total}`
      : 'No matches';
  });
  bus.on('updatefindcontrolstate', ({ state, matchesCount }) => {
    if (state === 1) $('matches').textContent = 'No matches';
    else if (matchesCount?.total)
      $(
        'matches',
      ).textContent = `${matchesCount.current} / ${matchesCount.total}`;
  });
  bus.on('pagesinit', () => {
    if (token !== generation) return;
    viewer.currentScaleValue = current.scale;
    viewer.currentPageNumber = Math.max(
      1,
      Math.min(documentPdf.numPages, current.page),
    );
    $('zoom').value = current.scale;
    current.total = documentPdf.numPages;
    ready = false;
    const pageNumber = current.page,
      offset = current.offset;
    const restore = ({ pageNumber: rendered }) => {
      if (rendered !== pageNumber || token !== generation) return;
      bus.off('pagerendered', restore);
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (token !== generation) return;
          const page = viewer
            .getPageView(pageNumber - 1)
            ?.div.getBoundingClientRect();
          if (page)
            container.scrollTop +=
              page.top -
              container.getBoundingClientRect().top +
              offset * page.height;
          viewer.currentPageNumber = pageNumber;
          viewer.update();
          ready = true;
          syncPage();
          $('loading').hidden = true;
          void persist().then(() => {
            if (sync.enabled)
              void sync.syncNow(paper.id).then(applyCitationJump);
            else applyCitationJump();
          });
        }),
      );
    };
    bus.on('pagerendered', restore);
  });
  try {
    task = pdfjs.getDocument({
      data: new Uint8Array(bytes.slice(0)),
      cMapUrl: new URL('./vendor/cmaps/', import.meta.url).href,
      cMapPacked: true,
      standardFontDataUrl: new URL('./vendor/standard_fonts/', import.meta.url).href,
      isEvalSupported: false,
    });
    const loaded = await task.promise;
    if (token !== generation) return;
    if (saveImportedFile) {
      try {
        await saveFile(paper.id, bytes);
      } catch {
        canPersist = false;
        storageError();
      }
    }
    if (token !== generation) return;
    documentPdf = loaded;
    viewer.setDocument(loaded);
    linkService.setDocument(loaded);
    referenceNavigation = installReferenceNavigation({
      document: loaded,
      viewer,
      linkService,
      container,
      area: $('document-area'),
      signal: viewerAbort.signal,
      beforeNavigate: () => {},
      onLookup: (reference) => references.open(reference),
    });
    await renderOutline(loaded, token);
    renderNotes();
  } catch (error) {
    if (token !== generation) return;
    $('loading').textContent =
      error.name === 'PasswordException'
        ? 'This PDF is password-protected. Open an unlocked copy to read it here.'
        : 'This PDF could not be opened. Choose another file or return to your papers.';
    notify('Could not open this PDF. Your saved papers have not been changed.');
  }
}
function syncPage() {
  if (!ready) return;
  $('page').value = viewer.currentPageNumber;
  $('page').max = documentPdf.numPages;
  $('pages').textContent = `/ ${documentPdf.numPages}`;
  $('previous').disabled = viewer.currentPageNumber <= 1;
  $('next').disabled = viewer.currentPageNumber >= documentPdf.numPages;
  $(
    'reading-status',
  ).textContent = `Page ${viewer.currentPageNumber} of ${documentPdf.numPages}`;
}
function go(page) {
  if (!ready) return;
  viewer.scrollPageIntoView({
    pageNumber: Math.max(1, Math.min(documentPdf.numPages, Number(page) || 1)),
  });
  syncPage();
  remember();
}
async function renderOutline(pdf, token) {
  const outline = await pdf.getOutline();
  if (token !== generation) return;
  $('outline').replaceChildren();
  function add(items, depth = 0) {
    for (const item of items) {
      const entry = button(
        item.title || 'Untitled section',
        () =>
          run(async () => {
            if (item.dest) await linkService.goToDestination(item.dest);
            if (innerWidth < 900) setPanel('contents', false);
          }),
        'outline-item',
      );
      entry.style.paddingLeft = `${18 + Math.min(depth, 6) * 12}px`;
      $('outline').append(entry);
      add(item.items || [], depth + 1);
    }
  }
  if (outline?.length) add(outline);
  else
    $('outline').append(
      text(
        'p',
        'This PDF has no embedded table of contents. Use page navigation or Find to explore it.',
        'empty-panel',
      ),
    );
}
function showFind(open) {
  $('find').hidden = !open;
  $('find-toggle').setAttribute('aria-expanded', String(open));
  if (open) $('query').focus();
  else {
    bus?.dispatch('findbarclose');
    container.focus();
  }
}
function search(backwards = false) {
  if (!ready) return;
  bus.dispatch('find', {
    source: $('find'),
    type: 'again',
    query: $('query').value,
    caseSensitive: false,
    entireWord: false,
    highlightAll: true,
    findPrevious: backwards,
    matchDiacritics: false,
  });
}
function captureSelection() {
  selectedPassage = null;
  $('selection-tools').hidden = true;
  if (!ready) return;
  const selection = getSelection();
  const quote = selection?.toString().trim();
  if (!quote || quote.length > 6000 || selection.rangeCount !== 1) {
    $('selection-tools').hidden = true;
    return;
  }
  const range = selection.getRangeAt(0);
  const element = (node) =>
    node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
  const page = element(range.startContainer)?.closest('.page');
  if (
    !page ||
    page !== element(range.endContainer)?.closest('.page') ||
    !page.closest('#viewer')
  )
    return;
  const bounds = page.getBoundingClientRect();
  const rects = [...range.getClientRects()]
    .filter((rect) => rect.width > 0 && rect.height > 0)
    .slice(0, 100)
    .map((rect) => {
      const x = Math.max(
        0,
        Math.min(1, (rect.left - bounds.left) / bounds.width),
      );
      const y = Math.max(
        0,
        Math.min(1, (rect.top - bounds.top) / bounds.height),
      );
      return {
        x,
        y,
        width: Math.max(0, Math.min(1 - x, rect.width / bounds.width)),
        height: Math.max(0, Math.min(1 - y, rect.height / bounds.height)),
      };
    })
    .filter((rect) => rect.width > 0 && rect.height > 0);
  if (!rects.length) return;
  selectedPassage = { page: Number(page.dataset.pageNumber), quote, rects };
  const last = range.getBoundingClientRect();
  $('selection-tools').style.left = `${Math.max(
    8,
    Math.min(innerWidth - 350, last.left),
  )}px`;
  $('selection-tools').style.top = `${Math.max(
    8,
    Math.min(innerHeight - 50, last.bottom + 6),
  )}px`;
  $('selection-tools').hidden = false;
  const tools = $('selection-tools').getBoundingClientRect();
  $('selection-tools').style.left = `${Math.max(
    8,
    Math.min(innerWidth - tools.width - 8, last.left),
  )}px`;
  $('selection-tools').style.top = `${Math.max(
    8,
    Math.min(
      innerHeight - tools.height - 8,
      last.bottom + tools.height + 14 > innerHeight
        ? last.top - tools.height - 6
        : last.bottom + 6,
    ),
  )}px`;
}
function editNote(note = null, passage = null) {
  if (!current || !ready) return;
  editingId = note?.id;
  draft = note
    ? structuredClone(note)
    : {
        page: passage?.page || viewer.currentPageNumber,
        quote: passage?.quote || '',
        rects: passage?.rects || [],
        color: $('mark-color').value,
        kind: passage ? $('mark-style').value : 'note',
      };
  $('note-title').textContent = note
    ? 'Edit note'
    : draft.quote
    ? 'Comment on passage'
    : `Note on page ${draft.page}`;
  $('note-quote').textContent = draft.quote;
  $('note-quote').hidden = !draft.quote;
  $('note-text').value = note?.comment || '';
  $('note-color').value = draft.color;
  $('note-style').value = markKind(draft);
  $('note-style').hidden = $('note-style-label').hidden = !draft.rects.length;
  $('note-style').querySelector('[value=note]').disabled = Boolean(
    draft.rects.length,
  );
  $('selection-tools').hidden = true;
  $('note-dialog').showModal();
  $('note-text').focus();
}
function commitAnnotation(annotation) {
  if (!current) return;
  annotation.kind = markKind(annotation);
  annotation.updatedAt = Date.now();
  if (editingId)
    current.annotations = current.annotations.map((item) =>
      item.id === editingId ? annotation : item,
    );
  else current.annotations.push(annotation);
  editingId = null;
  current.updatedAt = Date.now();
  annotationChanged();
  renderNotes();
  paintHighlights();
  return annotation;
}
function renderNotes() {
  if (!current) return;
  $('note-count').textContent = current.annotations.length;
  $('export').disabled = !current.annotations.length;
  $('note-list').replaceChildren();
  if (!current.annotations.length)
    $('note-list').append(
      text(
        'p',
        'Your ideas belong here. Select text to highlight a passage, or add your first page note.',
        'empty-panel',
      ),
    );
  for (const note of [...current.annotations].sort(
    (a, b) => a.page - b.page || a.createdAt - b.createdAt,
  )) {
    const card = text('article', '', 'note-card');
    card.append(button(`PAGE ${note.page}`, () => go(note.page), 'note-page'));
    card.dataset.color = note.color;
    card.append(
      text(
        'small',
        `${
          markKind(note) === 'strikeout' ? 'Strike through' : markKind(note)
        } · ${note.color}`,
        'note-style-badge',
      ),
    );
    if (note.quote) card.append(text('blockquote', note.quote));
    if (note.comment) card.append(text('p', note.comment));
    const actions = text('div', '', 'note-actions');
    actions.append(
      button('Edit', () => editNote(note)),
      button('Delete', () => {
        if (confirm('Delete this annotation?')) {
          current.annotations = current.annotations.filter(
            (item) => item.id !== note.id,
          );
          annotationChanged();
          renderNotes();
          paintHighlights();
        }
      }),
    );
    if (
      note.quote &&
      ['highlight', 'underline', 'strikeout'].includes(markKind(note))
    )
      actions.append(button('Use as evidence', () => research.open(note)));
    card.append(actions);
    $('note-list').append(card);
  }
}
function paintHighlights() {
  if (!current) return;
  const byPage = new Map();
  for (const note of current.annotations) {
    const notes = byPage.get(note.page) || [];
    notes.push(note);
    byPage.set(note.page, notes);
  }
  for (const page of $('viewer').querySelectorAll('.page:has(canvas)')) {
    page.querySelector('.paper-marks')?.remove();
    const layer = text('div', '', 'paper-marks');
    layer.setAttribute('aria-hidden', 'true');
    for (const note of byPage.get(Number(page.dataset.pageNumber)) || []) {
      for (const rect of note.rects) {
        const mark = text('span', '', 'paper-mark');
        mark.dataset.color = note.color;
        mark.dataset.kind = markKind(note);
        mark.dataset.annotation = note.id;
        Object.assign(mark.style, {
          left: `${rect.x * 100}%`,
          top: `${rect.y * 100}%`,
          width: `${rect.width * 100}%`,
          height: `${rect.height * 100}%`,
        });
        layer.append(mark);
      }
    }
    page.append(layer);
  }
  requestAnimationFrame(revealCitationTarget);
}
function exportNotes() {
  if (!current) return;
  const lines = [
    `# ${current.name}`,
    '',
    ...current.annotations.flatMap((note) => [
      `## Page ${note.page} · ${markKind(note)} · ${note.color}`,
      '',
      ...(note.quote ? [`> ${note.quote.replaceAll('\n', '\n> ')}`, ''] : []),
      note.comment || '',
      '',
    ]),
  ];
  const url = URL.createObjectURL(
    new Blob([lines.join('\n')], { type: 'text/markdown' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = current.name.replace(/\.pdf$/i, '') + '-notes.md';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function run(operation) {
  return Promise.resolve()
    .then(operation)
    .catch((error) =>
      notify(error.message || 'This action could not be completed.'),
    );
}
for (const id of ['open', 'choose'])
  $(id).onclick = () => {
    $('file').value = '';
    $('file').click();
  };
$('dropzone').onclick = () => $('choose').click();
$('dropzone').onkeydown = (event) => {
  if (['Enter', ' '].includes(event.key)) {
    event.preventDefault();
    $('choose').click();
  }
};
$('file').onchange = () => run(() => importFile($('file').files[0]));
for (const eventName of ['dragenter', 'dragover'])
  document.addEventListener(eventName, (event) => {
    if ([...event.dataTransfer.types].includes('Files')) {
      event.preventDefault();
      $('dropzone').classList.add('dragging');
    }
  });
document.addEventListener('dragleave', (event) => {
  if (!event.relatedTarget) $('dropzone').classList.remove('dragging');
});
document.addEventListener('drop', (event) => {
  event.preventDefault();
  $('dropzone').classList.remove('dragging');
  if (event.dataTransfer.files.length)
    run(() => importFile(event.dataTransfer.files[0]));
});
$('previous').onclick = () => go(viewer?.currentPageNumber - 1);
$('next').onclick = () => go(viewer?.currentPageNumber + 1);
$('page').onchange = () => go($('page').value);
$('page').onkeydown = (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    go($('page').value);
    container.focus();
  }
};
$('zoom').onchange = () => {
  if (!ready || $('zoom').value === current.scale) return;
  const token = generation,
    pageNumber = viewer.currentPageNumber;
  current.page = pageNumber;
  current.offset = 0;
  current.scale = $('zoom').value;
  ready = false;
  const finishZoom = ({ pageNumber: rendered }) => {
    if (rendered !== pageNumber || token !== generation) return;
    bus.off('pagerendered', finishZoom);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (token !== generation) return;
        viewer.scrollPageIntoView({ pageNumber });
        viewer.update();
        ready = true;
        syncPage();
        remember();
      }),
    );
  };
  bus.on('pagerendered', finishZoom);
  viewer.currentScaleValue = current.scale;
  viewer.scrollPageIntoView({ pageNumber });
  viewer.update();
};

$('contents').onclick = () => setPanel('contents', $('outline-panel').hidden);
$('outline-close').onclick = () => setPanel('contents', false);
$('notes-toggle').onclick = () => setPanel('notes', $('notes-panel').hidden);
$('notes-close').onclick = () => setPanel('notes', false);
$('focus').onclick = () => {
  const focus = document.body.classList.toggle('focused');
  $('focus').setAttribute('aria-pressed', String(focus));
  if (ready) {
    const pageNumber = viewer.currentPageNumber;
    requestAnimationFrame(() => {
      viewer.currentScaleValue = current.scale;
      viewer.scrollPageIntoView({ pageNumber });
    });
  }
};
$('close').onclick = () => run(closeDocument);
document.querySelector('.brand').onclick = (event) => {
  event.preventDefault();
  if (current) run(closeDocument);
};
$('find-toggle').onclick = () => showFind($('find').hidden);
$('find-close').onclick = () => showFind(false);
$('find').onsubmit = (event) => {
  event.preventDefault();
  search();
};
$('find-previous').onclick = () => search(true);
$('query').oninput = () => {
  clearTimeout(findTimer);
  findTimer = setTimeout(() => search(), 180);
};
container.addEventListener(
  'scroll',
  () => {
    if (ready) remember();
    $('selection-tools').hidden = true;
  },
  { passive: true },
);
container.addEventListener('pointerup', () => setTimeout(captureSelection, 0));
container.addEventListener('keyup', (event) => {
  if (event.shiftKey) captureSelection();
});
$('selection-tools').onpointerdown = (event) => {
  if (!event.target.closest('select')) event.preventDefault();
};
$('mark-style').onchange = () => {
  $('highlight').textContent = {
    highlight: 'Highlight',
    underline: 'Underline',
    strikeout: 'Strike through',
  }[$('mark-style').value];
};
function markSelection() {
  if (!selectedPassage) return;
  editingId = null;
  const annotation = commitAnnotation({
    ...selectedPassage,
    id: crypto.randomUUID(),
    color: $('mark-color').value,
    kind: $('mark-style').value,
    comment: '',
    createdAt: Date.now(),
  });
  $('selection-tools').hidden = true;
  getSelection().removeAllRanges();
  selectedPassage = null;
  return annotation;
}
$('highlight').onclick = markSelection;
$('selection-research').onclick = () =>
  run(async () => {
    const annotation = markSelection();
    if (annotation) {
      await persist();
      await research.open(annotation);
    }
  });
$('selection-reference').onclick = () => {
  if (!selectedPassage) return;
  const text = selectedPassage.quote.slice(0, 2000);
  $('selection-tools').hidden = true;
  references.open({ text });
};
$('comment').onclick = () => editNote(null, selectedPassage);
$('add-note').onclick = () => editNote();
$('note-cancel').onclick = () => $('note-dialog').close();
$('note-form').onsubmit = (event) => {
  event.preventDefault();
  if (!draft) return;
  if (!$('note-text').value.trim() && !draft.quote) {
    $('note-text').focus();
    return;
  }
  commitAnnotation({
    ...draft,
    id: editingId || crypto.randomUUID(),
    comment: $('note-text').value.trim(),
    color: $('note-color').value,
    kind: draft.rects.length ? $('note-style').value : 'note',
    createdAt: draft.createdAt || Date.now(),
  });
  $('note-dialog').close();
};
$('export').onclick = exportNotes;
$('sync-settings').onclick = () => {
  $('sync-conflict').hidden = !(current && sync.conflicts.has(current.id));
  $('sync-download').disabled = $('sync-disconnect').disabled = !sync.enabled;
  $('sync-enable').textContent = sync.enabled ? 'Sync now' : 'Enable sync';
  $('sync-dialog').showModal();
};
$('sync-close').onclick = () => $('sync-dialog').close();
$('sync-form').onsubmit = (event) => {
  event.preventDefault();
  void run(async () => {
    $('sync-enable').disabled = true;
    try {
      await sync.connect($('sync-key').value.trim());
      $('sync-key').value = '';
      syncStatus({
        state: 'connected',
        message:
          integrated ? 'Annotations sync to your account. Open the same PDF on another device to continue.' : 'Sync enabled. Open the same PDF in another browser with this key to retrieve annotations.',
      });
      if (current) {
        await persist();
        await sync.syncNow(current.id);
      }
    } finally {
      $('sync-enable').disabled = false;
    }
  });
};
$('sync-disconnect').onclick = () => sync.disconnect();
$('sync-download').onclick = () => {
  if (!sync.enabled) return;
  const url = URL.createObjectURL(
    new Blob([sync.token + '\n'], { type: 'text/plain' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = 'paper-reader-sync-key.txt';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
$('sync-use-server').onclick = () =>
  run(() => sync.resolve(current?.id, 'server'));
$('sync-use-local').onclick = () =>
  run(() => sync.resolve(current?.id, 'local'));
window.addEventListener('online', () => {
  if (current) void sync.syncNow(current.id);
});
window.addEventListener('focus', () => {
  if (current) void sync.syncNow(current.id);
});
setInterval(() => {
  if (current && !document.hidden) void sync.syncNow(current.id);
}, 30000);
document.addEventListener('keydown', (event) => {
  if (
    !current ||
    $('note-dialog').open ||
    $('sync-dialog').open ||
    $('research-dialog').open ||
    $('references-dialog').open
  )
    return;
  const typing = event.target.matches(
    'input,textarea,select,[contenteditable=true]',
  );
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
    event.preventDefault();
    showFind(true);
  } else if (event.key === 'Escape') {
    if (referenceNavigation?.open) {
      referenceNavigation.dismiss();
      return;
    }
    if (!$('selection-tools').hidden) $('selection-tools').hidden = true;
    else if (!$('find').hidden) showFind(false);
    else if (!$('notes-panel').hidden) setPanel('notes', false);
    else if (!$('outline-panel').hidden) setPanel('contents', false);
    else if (document.body.classList.contains('focused')) $('focus').click();
  } else if (
    !typing &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    ready
  ) {
    if (event.key.toLowerCase() === 'g') {
      event.preventDefault();
      $('page').focus();
      $('page').select();
    }
    if (event.key.toLowerCase() === 'f') {
      event.preventDefault();
      $('focus').click();
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      go(viewer.currentPageNumber - 1);
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      go(viewer.currentPageNumber + 1);
    }
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    position();
    void persist();
  }
});
window.addEventListener('pagehide', () => {
  position();
  void persist();
});

function icon(target, paths) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key, value] of Object.entries({
    viewBox: '0 0 24 24',
    width: '16',
    height: '16',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.6',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  }))
    svg.setAttribute(key, value);
  for (const data of paths) {
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', data);
    svg.append(path);
  }
  if (target.firstChild?.nodeType === Node.TEXT_NODE)
    target.firstChild.textContent = '';
  target.prepend(svg);
}
icon($('contents'), ['M5 6h14M5 12h14M5 18h14']);
icon($('find-toggle'), ['M21 21l-5-5', 'M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0']);
icon($('focus'), ['M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5']);
icon($('notes-toggle'), ['M15 4l5 5M4 20l5-1L21 7a2 2 0 0 0-5-5L4 14v6']);
icon(document.querySelector('#open span'), ['M5 19L19 5M7 5h12v12']);
icon(document.querySelector('.drop-icon'), [
  'M12 3v12M7 10l5 5 5-5M4 17v4h16v-4',
]);

if (integrated) {
  document.title = 'LitraLib · PDF reader';
  const brand = document.querySelector('.brand');
  brand.href = '/'; brand.setAttribute('aria-label', 'Back to LitraLib library');
  brand.replaceChildren(text('span', '← Library'));
  document.querySelector('.privacy').textContent = 'PDFs stay on this device. Annotations and captured research sync privately to your LitraLib account.';
  for (const id of ['sync-key', 'sync-download', 'sync-disconnect']) $(id).hidden = true;
  document.querySelector('label[for=sync-key]').hidden = true;
  document.querySelector('#sync-dialog h2').textContent = 'Account annotation sync';
  for (const paragraph of document.querySelectorAll('#sync-form > p:not([id]):not(.eyebrow)')) paragraph.textContent = 'Signed in as ' + (account.displayName || account.username) + '. Only annotations and explicitly captured research are synced; PDF bytes stay on this device.';
}
await sync.ready;
if (sync.enabled)
  syncStatus({
    state: 'connected',
    message: 'Sync enabled. Open a paper to check for annotation updates.',
  });
await recentPapers();

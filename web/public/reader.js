import { withMotion } from './workspace-motion.js?v=4-shadow';
import { attachmentUrl, readerProgressKey, normalizedReadingPosition, readerSources } from './reader-state.js?v=0.24.0-reader-agent-1';
import { onlinePdfSources } from './online-sources.js?v=0.24.0-reader-agent-1';
import { installReferenceNavigation } from './reader-references.js?v=0.24.0-reader-links-1';
import { installReaderAnnotations } from './reader-annotations.js?v=2026-12-projects-1';
import { installDiscussionMarks } from './reader-discussion.js?v=4-motion';
import { communityIcon } from './community-icons.js?v=0.26.0-discussion-2';

const vendor = '/vendor/pdfjs-6.4.299/';
let libraries;
let active;
const element = (tag, className, text) => {
  const result = document.createElement(tag);
  if (className) result.className = className;
  if (text !== undefined) result.textContent = text;
  return result;
};
function control(text, label, action) {
  const result = element('button', 'button ghost', text);
  result.type = 'button'; result.title = label; result.setAttribute('aria-label', label);
  result.addEventListener('click', action);
  return result;
}
function toolIcon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor'); svg.setAttribute('stroke-width', '1.8'); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', { contents:'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01', find:'M21 21l-5-5M18 10a8 8 0 1 1-16 0a8 8 0 0 1 16 0', focus:'M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5', unfocus:'M3 8h5V3M21 8h-5V3M8 21v-5H3M16 21v-5h5' }[name]);
  svg.append(path); return svg;
}
async function loadLibraries() {
  if (!libraries) libraries = (async () => {
    const css = element('link'); css.rel = 'stylesheet'; css.href = vendor + 'pdf_viewer.css?v=litralib-scoped-1'; css.dataset.readerPdfjs = '';
    const loaded = new Promise((resolve, reject) => { css.onload = resolve; css.onerror = () => reject(new Error('Reader styles could not load.')); });
    document.head.append(css);
    const pdf = await import(vendor + 'pdf.min.mjs');
    globalThis.pdfjsLib = pdf;
    pdf.GlobalWorkerOptions.workerSrc = vendor + 'pdf.worker.min.mjs';
    const components = await import(vendor + 'pdf_viewer.mjs');
    await loaded;
    return { pdf, components };
  })().catch(error => { libraries = null; document.querySelector('link[data-reader-pdfjs]')?.remove(); throw error; });
  return libraries;
}
function remember(context) {
  if (!context.ready || context.restoreOffset !== undefined) return;
  const page = context.viewer.currentPageNumber;
  const rect = context.viewer.getPageView(page - 1)?.div.getBoundingClientRect();
  const offset = rect?.height ? (context.container.getBoundingClientRect().top - rect.top) / rect.height : 0;
  const position = normalizedReadingPosition({ page, scale: context.zoom.value, offset }, context.document.numPages);
  try { localStorage.setItem(context.key, JSON.stringify(position)); } catch { /* Reading works without storage. */ }
}
export function closeReader() {
  const previous = active;
  if (!previous) return;
  active = null;
  // The middle view's exit is copied while the pages are still in it.
  previous.onBeforeClose?.();
  remember(previous);
  clearTimeout(previous.saveTimer); clearTimeout(previous.findTimer);
  cancelAnimationFrame(previous.restoreFrame);
  previous.abort.abort();
  if (document.fullscreenElement === previous.dialog) void document.exitFullscreen().catch(() => {});
  if (previous.dialog instanceof HTMLDialogElement) previous.dialog.close();
  previous.dialog.remove();
  if (previous.task) void previous.task.destroy().catch(() => {});
  if (previous.focused) previous.onFocus?.(false);
  previous.onClose?.();
  previous.opener?.focus({ preventScroll: true });
}
export function isReaderOpen() { return Boolean(active); }
// The open document's quoted-discussion layer: { source, fingerprint, refresh() }, or null.
export function readerDiscussion() { return active?.discussion ?? null; }
// The open document's private annotations: { draftNote({ page, comment }), dismiss() }, or null (no PDF yet, or a role
// without annotations).
export function readerNotes() { return active?.annotations ?? null; }
// Moves the open reader to a page without reopening the PDF; false when no document is shown yet.
export function goToPage(page) {
  const viewer = active?.viewer;
  if (!viewer?.pdfDocument || !Number.isInteger(page) || page < 1 || page > viewer.pagesCount) return false;
  viewer.currentPageNumber = page;
  return true;
}

// `initialPage` (from a PDF text search hit) opens that page instead of the saved reading place, for this open only.
export async function openReader({ paper, kind = 'pdf', sourceId, identity, onActivity, mount, onOpen, onBeforeClose, onClose, onShowDetails, onShowInsights, onShowComments, onFocus, onAskSelection, onDiscussSelection, notesHost, onNotesPanel, onKeepEvidence, focused = false, toggle = false, initialPage, initialAnnotation }) {
  const onlineSource = kind === 'online' ? onlinePdfSources(paper).find(item => item.id === sourceId) : null;
  const url = attachmentUrl(paper.id, kind, onlineSource?.id);
  if (!identity?.accountId || (['slides','online','generated-slides'].includes(kind) && identity.role === 'visitor')) throw new Error('This source is not available to your account.');
  const key = readerProgressKey(identity.accountId, paper, kind, onlineSource);
  if (toggle && !initialPage && active?.key === key) { closeReader(); return; }
  closeReader();
  const context = { key, abort: new AbortController(), opener: document.activeElement, ready: false, onBeforeClose, onClose, onFocus, focused: false };
  active = context;
  const activity = () => {
    if (Date.now() - (context.activityAt || 0) < 1000) return;
    context.activityAt = Date.now(); onActivity?.();
  };
  const reopen = next => { void openReader({ paper, kind, sourceId, identity, onActivity, mount, onOpen, onBeforeClose, onClose, onShowDetails, onShowInsights, onShowComments, onFocus, onAskSelection, onDiscussSelection, notesHost, onNotesPanel, onKeepEvidence, focused: context.focused, ...next }).catch(error => { if (active === context) showError(error); }); };
  const dialog = context.dialog = element(mount ? 'div' : 'dialog', `reader-dialog${mount ? ' reader-embedded' : ''}`);
  if (mount) { dialog.setAttribute('role', 'region'); dialog.tabIndex = -1; }
  dialog.setAttribute('aria-labelledby', 'reader-title');
  const shell = element('div', 'reader-shell');
  const header = element('header', 'reader-header');
  const heading = element('div', 'reader-heading');
  const sourceLabel = onlineSource ? `Online PDF · ${onlineSource.label}` : kind === 'generated-slides' ? 'Generated slides' : kind === 'slides' ? 'Uploaded slides' : 'Paper PDF';
  heading.append(element('p', '', sourceLabel));
  const title = element('h2', '', paper.title); title.id = 'reader-title'; title.title = paper.title; heading.append(title);
  const source = element('a', 'button ghost', 'Open original ↗');
  source.href = onlineSource?.url || url; source.target = '_blank'; source.rel = 'noopener noreferrer'; source.title = 'Open original PDF in a new tab';
  const more = element('details', 'reader-more');
  const moreToggle = element('summary', 'button ghost', 'More'); moreToggle.setAttribute('aria-label', 'More reader tools');
  const moreBody = element('div', 'reader-more-body'); more.append(moreToggle, moreBody);
  const documents = element('select', 'reader-source'); documents.setAttribute('aria-label', 'Reading source');
  for (const item of readerSources(paper, identity.role)) { const option = element('option', '', item.label); option.value = item.id; documents.append(option); }
  documents.value = kind === 'online' ? 'online:' + sourceId : kind;
  documents.disabled = documents.options.length < 2;
  documents.addEventListener('change', () => { const selected = readerSources(paper, identity.role).find(item => item.id === documents.value); if (selected) reopen({ kind: selected.kind, sourceId: selected.sourceId }); });
  const documentField = element('label', 'reader-source-field', 'Document'); documentField.append(documents); moreBody.append(documentField);
  const fullscreen = control('Full screen', 'Toggle full screen', async () => {
    more.open = false;
    try { if (document.fullscreenElement) await document.exitFullscreen(); else await dialog.requestFullscreen(); }
    catch { /* Focus reading remains available without the fullscreen API. */ }
  });
  fullscreen.classList.add('reader-fullscreen'); fullscreen.hidden = !document.fullscreenEnabled;
  const startOver = control('Start from page 1', 'Start reading from the first page', () => { if (context.ready) { context.restoreOffset = undefined; context.viewer.scrollPageIntoView({ pageNumber: 1 }); more.open = false; container.focus(); } });
  const shortcuts = element('details', 'reader-shortcuts'); shortcuts.append(element('summary', '', 'Keyboard shortcuts'), element('p', '', 'Ctrl/⌘ F: find text. ← / →: previous / next page. G: page number. F: focus reading. Esc: dismiss tools, then close reader.'));
  moreBody.append(source, fullscreen, startOver, shortcuts, element('p', 'reader-storage-note', 'Your reading place is saved on this browser.'));
  if (onShowInsights) moreBody.prepend(control('Paper insights · Pi', 'Open paper insights and agent tools', () => { more.open = false; setFocus(false); onShowInsights(); }));
  header.append(heading);
  if (onShowComments && kind !== 'generated-slides') {
    const comments=control('', 'Open community discussion', () => { more.open=false;setFocus(false);onShowComments(kind==='slides'?'slides':'paper'); });
    comments.classList.add('reader-community');comments.append(communityIcon('discussion'));header.append(comments);
  }
  if (onShowDetails) {
    const details = control('Details', 'Show paper details', () => { setFocus(false); onShowDetails(); });
    details.setAttribute('aria-controls', 'detail-panel');
    header.append(details);
  }
  header.append(more, control('×', 'Close reader and return to library', closeReader));
  const toolbar = element('div', 'reader-toolbar'); toolbar.setAttribute('aria-label', 'PDF reading tools');
  const body = element('div', 'reader-body');
  const outline = element('aside', 'reader-outline'); outline.id = 'reader-outline'; outline.hidden = true; outline.setAttribute('aria-label', 'Document outline');
  const outlineHead = element('div', 'reader-outline-head'); outlineHead.append(element('h3', '', 'Contents'), control('×', 'Close document outline', () => setOutline(false))); outline.append(outlineHead);
  const outlineBody = element('div'); outline.append(outlineBody);
  const outlineButton = control('', 'Toggle document outline', () => setOutline(outline.hidden)); outlineButton.classList.add('reader-icon'); outlineButton.append(toolIcon('contents'));
  outlineButton.setAttribute('aria-expanded', 'false'); outlineButton.setAttribute('aria-controls', outline.id);
  function setOutline(open) { withMotion(outline, 'left', () => { outline.hidden = !open; }, { fade: true }); outlineButton.setAttribute('aria-expanded', String(open)); body.classList.toggle('with-outline', open); if (!open) outlineButton.focus({ preventScroll: true }); }
  const pagination = element('div', 'reader-pagination');
  const previous = control('‹', 'Previous page', () => { if (context.ready) { context.restoreOffset = undefined; context.viewer.currentPageNumber--; } });
  const next = control('›', 'Next page', () => { if (context.ready) { context.restoreOffset = undefined; context.viewer.currentPageNumber++; } });
  const page = element('input', 'reader-page-input'); page.type = 'number'; page.min = '1'; page.value = '1'; page.setAttribute('aria-label', 'Page number');
  const total = element('span', 'reader-total', '/ …'); pagination.append(previous, page, total, next);
  const zoom = context.zoom = element('select', 'reader-zoom'); zoom.setAttribute('aria-label', 'Zoom');
  for (const [value, label] of [['page-width','Fit width'],['page-fit','Fit page'],['1','100%'],['1.5','150%'],['2','200%']]) { const option = element('option', '', label); option.value = value; zoom.append(option); }
  const focus = control('', 'Toggle focus reading', () => setFocus(!context.focused)); focus.classList.add('reader-focus', 'reader-icon'); focus.append(toolIcon('focus')); focus.hidden = !onFocus; focus.setAttribute('aria-pressed', 'false');
  function setFocus(enabled) { context.focused = Boolean(enabled && onFocus); focus.setAttribute('aria-pressed', String(context.focused)); focus.replaceChildren(toolIcon(context.focused ? 'unfocus' : 'focus')); focus.title = context.focused ? 'Exit focus reading' : 'Focus reading'; onFocus?.(context.focused); }
  const find = element('form', 'reader-find'); find.id = 'reader-find'; find.hidden = true; find.setAttribute('role', 'search');
  const query = element('input'); query.type = 'search'; query.placeholder = 'Find in this document'; query.setAttribute('aria-label', 'Find in document'); query.maxLength = 300;
  const matches = element('span', 'reader-find-status'); matches.setAttribute('role', 'status');
  const findButton = control('', 'Find text in document', () => setFind(find.hidden)); findButton.classList.add('reader-icon'); findButton.append(toolIcon('find')); findButton.setAttribute('aria-expanded', 'false'); findButton.setAttribute('aria-controls', find.id);
  function setFind(open) { find.hidden = !open; findButton.setAttribute('aria-expanded', String(open)); if (open) { query.focus(); query.select(); if (query.value) search(false); } else { context.bus?.dispatch('findbarclose'); findButton.focus({ preventScroll: true }); } }
  const search = backwards => {
    if (!context.ready) return;
    context.bus.dispatch('find', { source: find, type: 'again', query: query.value, caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: backwards, matchDiacritics: false });
  };
  find.addEventListener('submit', event => { event.preventDefault(); search(false); });
  query.addEventListener('input', () => { clearTimeout(context.findTimer); context.findTimer = setTimeout(() => { if (active === context) search(false); }, 180); });
  find.append(query, matches, control('‹', 'Previous search result', () => search(true)), control('›', 'Next search result', () => search(false)), control('×', 'Close document search', () => setFind(false)));
  toolbar.append(outlineButton, findButton, pagination, zoom, focus);
  const area = element('div', 'reader-canvas-area');
  const container = context.container = element('div', 'reader-viewer-container'); container.tabIndex = 0; container.setAttribute('aria-label', 'PDF document pages');
  const viewerElement = element('div', 'pdfViewer'); container.append(viewerElement);
  const announcement = element('span', 'sr-only'); announcement.setAttribute('role', 'status');
  const message = element('div', 'reader-message'); message.setAttribute('role', 'status');
  const loadingTitle = element('h3', '', 'Opening document'), loadingStatus = element('p', '', 'Checking access…');
  message.append(loadingTitle, loadingStatus); area.append(container, message); body.append(outline, area); shell.append(header, toolbar, find, body, announcement); dialog.append(shell);
  if (mount) { mount.append(dialog); onOpen?.(); dialog.focus({ preventScroll: true }); } else { document.body.append(dialog); dialog.showModal(); }
  if (focused) setFocus(true);
  function showError(error) {
    if (active !== context) return;
    message.hidden = false; message.classList.add('reader-error');
    const actions = element('div', 'reader-recovery-actions');
    if (![401,403].includes(error.status)) actions.append(control('Retry', 'Retry opening this document', () => reopen({})));
    actions.append(source.cloneNode(true));
    message.replaceChildren(element('h3', '', 'Could not open this document'), element('p', '', error.message || 'The PDF could not be loaded.'), actions);
  }
  dialog.addEventListener('cancel', event => { event.preventDefault(); closeReader(); });
  dialog.addEventListener('keydown', event => {
    activity();
    const typing = event.target.matches?.('input, textarea, select, [contenteditable="true"]');
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') { event.preventDefault(); setFind(true); }
    else if (event.key === 'Escape') {
      event.preventDefault();
      if (context.references?.open) context.references.dismiss();
      else if (context.annotations?.dismiss()) { /* Dismiss annotation tools before leaving the PDF. */ }
      else if (more.open) { more.open = false; moreToggle.focus(); }
      else if (!find.hidden) setFind(false);
      else if (!outline.hidden) setOutline(false);
      else closeReader();
    } else if (!typing && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (event.key === 'f' && onFocus) { event.preventDefault(); setFocus(!context.focused); }
      if (event.key === 'g') { event.preventDefault(); page.focus(); page.select(); }
      if (context.ready && ['ArrowLeft','ArrowRight'].includes(event.key)) { event.preventDefault(); context.restoreOffset = undefined; context.viewer.currentPageNumber = Math.max(1, Math.min(context.document.numPages, context.viewer.currentPageNumber + (event.key === 'ArrowLeft' ? -1 : 1))); }
    }
    event.stopPropagation();
  });
  for (const name of ['wheel','touchmove','pointerdown']) dialog.addEventListener(name, activity, { passive: true });
  dialog.addEventListener('pointerdown', event => { if (!more.contains(event.target)) more.open = false; });
  container.addEventListener('scroll', () => { clearTimeout(context.saveTimer); context.saveTimer = setTimeout(() => remember(context), 250); }, { passive: true, signal: context.abort.signal });
  context.abort.signal.addEventListener('abort', () => { clearTimeout(context.findTimer); clearTimeout(context.saveTimer); });
  for (const input of [page, zoom]) input.disabled = true;
  previous.disabled = next.disabled = outlineButton.disabled = startOver.disabled = true;
  try {
    const authorized = await fetch(`/api/papers/${paper.id}`, { cache: 'no-store', signal: context.abort.signal });
    if (!authorized.ok) throw Object.assign(new Error(authorized.status === 401 ? 'Your session expired. Sign in again to read this document.' : 'This paper is no longer available.'), { status: authorized.status });
    loadingStatus.textContent = 'Preparing the reader…';
    const { pdf, components } = await loadLibraries();
    if (active !== context) return;
    const bus = context.bus = new components.EventBus();
    const linkService = new components.PDFLinkService({ eventBus: bus, externalLinkTarget: components.LinkTarget.BLANK, externalLinkRel: 'noopener noreferrer nofollow', ignoreDestinationZoom: true });
    const findController = new components.PDFFindController({ eventBus: bus, linkService });
    const viewer = context.viewer = new components.PDFViewer({ container, viewer: viewerElement, eventBus: bus, linkService, findController, annotationMode: pdf.AnnotationMode.ENABLE, annotationEditorMode: pdf.AnnotationEditorType.DISABLE, enableAutoLinking: true, enableDetailCanvas: false, maxCanvasPixels: window.innerWidth < 768 ? 2_000_000 : 8_000_000, imageResourcesPath: vendor + 'images/', abortSignal: context.abort.signal });
    linkService.setViewer(viewer);
    const syncPage = () => {
      if (!context.ready) return;
      page.value = String(viewer.currentPageNumber); previous.disabled = viewer.currentPageNumber <= 1; next.disabled = viewer.currentPageNumber >= context.document.numPages; remember(context);
    };
    bus.on('pagesinit', () => {
      if (active !== context) return;
      let stored = {};
      try { stored = JSON.parse(localStorage.getItem(key) || '{}') ?? {}; } catch {}
      const jump = Number.isInteger(initialPage) && initialPage >= 1 ? { page: initialPage, offset: 0 } : {};
      const restored = normalizedReadingPosition({ ...stored, ...jump, scale: stored.scale ?? (kind.includes('slides') ? 'page-fit' : 'page-width') }, context.document.numPages);
      context.restoreOffset = restored.offset; context.restorePage = restored.page;
      zoom.value = restored.scale; viewer.currentScaleValue = restored.scale; viewer.currentPageNumber = restored.page;
      context.ready = true; page.disabled = zoom.disabled = startOver.disabled = false; total.textContent = `/ ${context.document.numPages}`; page.max = String(context.document.numPages); syncPage();
      announcement.textContent = jump.page ? `Opened on page ${restored.page} of ${context.document.numPages}.` : restored.page > 1 ? `Resumed on page ${restored.page} of ${context.document.numPages}.` : `Document ready. ${context.document.numPages} pages.`;
      message.hidden = true;
    });
    bus.on('pagerendered', event => {
      if (active !== context || context.restoreOffset === undefined || event.pageNumber !== context.restorePage) return;
      // PDF.js can finish its initial page/scale positioning after the render event.
      // Restore after that layout has painted, keeping intermediate scrolls out of storage.
      cancelAnimationFrame(context.restoreFrame);
      context.restoreFrame = requestAnimationFrame(() => {
        context.restoreFrame = requestAnimationFrame(() => {
          if (active !== context || context.restoreOffset === undefined) return;
          const rect = viewer.getPageView(context.restorePage - 1)?.div.getBoundingClientRect();
          if (rect?.height) container.scrollTop += rect.top - container.getBoundingClientRect().top + context.restoreOffset * rect.height;
          context.restoreOffset = undefined; remember(context);
        });
      });
    });
    bus.on('pagechanging', syncPage);
    bus.on('updatefindmatchescount', event => { matches.textContent = event.matchesCount.total ? `${event.matchesCount.current}/${event.matchesCount.total}` : query.value ? 'No matches' : ''; });
    bus.on('updatefindcontrolstate', event => { if (event.state === components.FindState.NOT_FOUND) matches.textContent = 'No matches'; });
    page.addEventListener('change', () => {
      if (!context.ready) return;
      const target = normalizedReadingPosition({ page: page.value }, context.document.numPages).page;
      // Blur can repeat a handled input change. Reassigning the current PDF.js
      // page would scroll it to the top and overwrite the user's reading offset.
      if (target !== viewer.currentPageNumber) {
        context.restoreOffset = undefined;
        viewer.currentPageNumber = target;
      }
      syncPage();
    });
    page.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); page.dispatchEvent(new Event('change')); container.focus(); } });
    zoom.addEventListener('change', () => { if (context.ready) { context.restoreOffset = undefined; const pageNumber = viewer.currentPageNumber; viewer.currentScaleValue = zoom.value; viewer.scrollPageIntoView({ pageNumber }); remember(context); } });
    const resize = new ResizeObserver(() => { if (context.ready && zoom.value.startsWith('page-')) viewer.currentScaleValue = zoom.value; });
    resize.observe(container); context.abort.signal.addEventListener('abort', () => resize.disconnect());
    let onlineBytes;
    if (onlineSource) {
      loadingStatus.textContent = `Downloading from ${onlineSource.label}…`;
      const response = await fetch(url, { cache: 'no-store', credentials: 'same-origin', signal: context.abort.signal });
      if (!response.ok) { const failure = await response.json().catch(() => null); throw Object.assign(new Error(failure?.error?.message || 'The public PDF could not be opened. Try another source or open the original.'), { status: response.status }); }
      if (response.body) {
        const stream = response.body.getReader(), chunks = []; let received = 0; const size = Number(response.headers.get('content-length'));
        while (true) { const { done, value } = await stream.read(); if (done) break; chunks.push(value); received += value.length; if (active !== context) { await stream.cancel(); return; } loadingStatus.textContent = `Downloading from ${onlineSource.label}… ${size > 0 ? Math.min(100,Math.round(received / size * 100)) + '%' : (received / 1024 / 1024).toFixed(1) + ' MB'}`; }
        onlineBytes = new Uint8Array(received); let offset = 0; for (const chunk of chunks) { onlineBytes.set(chunk, offset); offset += chunk.length; }
      } else onlineBytes = new Uint8Array(await response.arrayBuffer());
      if (active !== context) return;
    }
    loadingStatus.textContent = 'Preparing pages…';
    context.task = pdf.getDocument({ ...(onlineBytes ? { data: onlineBytes, docBaseUrl: onlineSource.url } : { url, withCredentials: true }), cMapUrl: vendor + 'cmaps/', cMapPacked: true, standardFontDataUrl: vendor + 'standard_fonts/', isEvalSupported: false, useWasm: false, enableXfa: false, stopAtErrors: false });
    context.task.onProgress = ({ loaded, total }) => { if (active === context && total > 0) loadingStatus.textContent = `Loading pages… ${Math.min(100,Math.round(loaded / total * 100))}%`; };
    context.task.onPassword = () => { if (active === context) showError(Object.assign(new Error('This PDF is password-protected. Open the original to use your browser’s PDF viewer.'), { status: 403 })); };
    const pdfDocument = await context.task.promise;
    if (active !== context) return;
    context.document = pdfDocument; linkService.setDocument(pdfDocument);
    const annotationAttachment = kind === 'generated-slides' ? paper.generatedSlides : kind === 'slides' ? paper.slides : paper.pdf;
    const documentVersion = onlineSource?.url || [annotationAttachment?.storedName, annotationAttachment?.uploadedAt || annotationAttachment?.createdAt, annotationAttachment?.size];
    context.annotations = await installReaderAnnotations({ focusAnnotation: initialAnnotation, pdfDocument, viewer, bus, container, area, dialog, toolbar, paperId: paper.id, paperTitle: paper.title, source: kind === 'online' ? `online:${sourceId}` : kind, documentVersion, identity, onAskSelection, onDiscussSelection, notesHost, onNotesPanel, onKeepEvidence, signal: context.abort.signal, beforeNavigate: () => { context.restoreOffset = undefined; }, onActivity: activity });
    if (active !== context) return;
    // Quoted discussion passages on this document, for every role that can open it.
    context.discussion = onShowComments && kind !== 'slides' && kind !== 'generated-slides' ? await installDiscussionMarks({ pdfDocument, viewer, bus, container, paperId: paper.id, source: kind === 'online' ? `online:${sourceId}` : kind, documentVersion, signal: context.abort.signal, onOpen: (commentId) => onShowComments('paper', commentId) }) : null;
    if (active !== context) return;
    // Install controls before PDF.js measures the viewport/restores scroll: a
    // later toolbar wrap on mobile must not shift the resumed reading position.
    viewer.setDocument(pdfDocument);
    context.references = installReferenceNavigation({ document: pdfDocument, viewer, linkService, container, area, signal: context.abort.signal, beforeNavigate: () => { context.restoreOffset = undefined; } });
    const items = await pdfDocument.getOutline();
    if (active !== context) return;
    const buildOutline = entries => {
      const list = element('ul');
      for (const item of entries) {
        const li = element('li');
        const jump = control(item.title || 'Untitled section', item.title || 'Go to section', () => {
          if (item.dest) void context.references.follow(item.dest).catch(() => {});
          if (getComputedStyle(outline).position === 'absolute') setOutline(false);
        });
        jump.disabled = !item.dest; li.append(jump); if (item.items?.length) li.append(buildOutline(item.items)); list.append(li);
      }
      return list;
    };
    if (items?.length) outlineBody.append(buildOutline(items));
    else outlineBody.append(element('p', 'muted', 'No embedded contents. Jump to a page or use Find to locate a section.'));
    outlineButton.disabled = false;
  } catch (error) { if (active === context && !context.abort.signal.aborted) showError(error); }
}

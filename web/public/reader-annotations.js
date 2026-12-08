import { withMotion } from './workspace-motion.js?v=4-shadow';
import { slideMenu } from './slide-menu.js?v=3-motion';
const colors = ['yellow', 'green', 'blue', 'pink'];
const el = (tag, className = '', text) => { const node = document.createElement(tag); node.className = className; if (text !== undefined) node.textContent = text; return node; };
const short = (text, limit = 60) => (text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text);
const button = (text, label, action) => { const node = el('button', 'button ghost', text); node.type = 'button'; node.title = label; node.setAttribute('aria-label', label); node.addEventListener('click', action); return node; };

// One document version, as annotations and quoted discussion passages record it. The first PDF identifier may
// survive an incremental edit, so the modification identifier and the attachment revision or source URL count too.
export async function readerDocumentFingerprint(pdfDocument, source, documentVersion) {
  if (!globalThis.crypto?.subtle) return '';
  const pdfIds = pdfDocument.fingerprints?.filter(Boolean);
  if (!pdfIds?.length || pdfIds.some(value => !/^[a-f0-9]{16,128}$/i.test(value))) return '';
  const bytes = new TextEncoder().encode(JSON.stringify([source, documentVersion, pdfIds]));
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join('');
}

export function selectionAnchor(selection, container) {
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0), element = node => node.nodeType === 1 ? node : node.parentElement;
  const page = element(range.startContainer)?.closest('.page');
  if (!page || !container.contains(page) || page !== element(range.endContainer)?.closest('.page') || !element(range.startContainer)?.closest('.textLayer')) return null;
  const quote = selection.toString().replace(/\s+/g, ' ').trim();
  if (!quote || quote.length > 6000) return null;
  const bounds = (page.querySelector('.canvasWrapper') || page).getBoundingClientRect();
  if (!bounds.width || !bounds.height) return null;
  // Native selection ascent/descent is rounded in screen pixels. Use PDF.js's
  // fractional text-line geometry vertically so a small mobile selection does
  // not acquire several pixels of drift when enlarged to 200%.
  const textBoxes = [...page.querySelectorAll('.textLayer span')].filter(span => !span.querySelector('span') && range.intersectsNode(span)).map(span => span.getBoundingClientRect());
  const rects = [];
  for (const rect of range.getClientRects()) {
    const matching = textBoxes.filter(box => Math.min(rect.right, box.right) > Math.max(rect.left, box.left) && Math.min(rect.bottom, box.bottom) - Math.max(rect.top, box.top) > Math.min(rect.height, box.height) * .5);
    const lineTop = matching.length ? Math.min(...matching.map(box => box.top - box.height * .05)) : rect.top;
    const lineBottom = matching.length ? Math.max(...matching.map(box => box.bottom + box.height * .05)) : rect.bottom;
    const x = Math.max(rect.left, bounds.left), y = Math.max(lineTop, bounds.top);
    const right = Math.min(rect.right, bounds.right), bottom = Math.min(lineBottom, bounds.bottom);
    if (right - x < 1 || bottom - y < 1) continue;
    const next = { x: (x - bounds.left) / bounds.width, y: (y - bounds.top) / bounds.height, width: (right - x) / bounds.width, height: (bottom - y) / bounds.height };
    const prior = rects.at(-1);
    if (prior && Math.abs(prior.y - next.y) < .003 && Math.abs(prior.height - next.height) < .004 && next.x >= prior.x && next.x <= prior.x + prior.width + .01) prior.width = Math.max(prior.width, next.x + next.width - prior.x);
    else rects.push(next);
  }
  if (!rects.length || rects.length > 100) return null;
  return { kind: 'highlight', page: Number(page.dataset.pageNumber), quote, rects };
}

export async function installReaderAnnotations({ focusAnnotation, pdfDocument, viewer, bus, container, area, dialog, toolbar, paperId, paperTitle, source, documentVersion, identity, onAskSelection, onDiscussSelection, notesHost, onNotesPanel, onKeepEvidence, signal, beforeNavigate, onActivity }) {
  // Docked (paper view): the panel lives in the side panel's Notes tab instead of over the PDF, so it is always
  // shown there; onNotesPanel(true) asks the page to show that tab, onNotesPanel(false) to make room for the PDF.
  const docked = Boolean(notesHost);
  if (!['admin', 'editor', 'editor-pro', 'user', 'user-pro'].includes(identity?.role)) return null;
  const fingerprint = await readerDocumentFingerprint(pdfDocument, source, documentVersion);
  if (!fingerprint || signal.aborted) return null;
  const query = new URLSearchParams({ document: source, fingerprint });
  if (globalThis.crypto?.subtle && (source === 'pdf' || source.startsWith('online:'))) {
    const bytes = new TextEncoder().encode(JSON.stringify(documentVersion));
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    query.set('sourceRevision', [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join(''));
  }
  const endpoint = `/api/papers/${paperId}/annotations`;
  let items = [], kept = new Map(), quoted = new Map(), selection = null, editing = null, draft = null, loaded = false, busy = false, selectionTimer, toastTimer;
  const panel = el('aside', `reader-notes-panel${docked ? ' reader-notes-docked' : ''}`); panel.hidden = !docked; panel.setAttribute('aria-label', 'My highlights and comments');
  const head = el('div', 'reader-notes-head'); head.append(el('h3', '', 'My annotations'));
  const toggle = button('', 'My highlights and comments', () => setOpen(panel.hidden)); toggle.classList.add('reader-icon', 'reader-notes-toggle'); toggle.setAttribute('aria-expanded', 'false'); toggle.disabled = true;
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); icon.setAttribute('viewBox', '0 0 24 24'); icon.setAttribute('fill', 'none'); icon.setAttribute('stroke', 'currentColor'); icon.setAttribute('stroke-width', '1.8'); icon.setAttribute('stroke-linecap', 'round'); icon.setAttribute('stroke-linejoin', 'round'); icon.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(icon.namespaceURI, 'path'); path.setAttribute('d', 'M12 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-7M16 3a2.1 2.1 0 0 1 3 3l-9 9-4 1 1-4 9-9Z'); icon.append(path); toggle.append(icon);
  if (!docked) head.append(button('×', 'Close annotations', () => setOpen(false)));
  const help = el('p', 'reader-notes-help', 'Private to your account · Saved on the server. Select text on one page to highlight or comment. Page notes also work on scans.');
  const actions = el('div', 'reader-notes-actions');
  const pageNote = button('+ Page note', 'Add a note to the current page', () => edit(null, { kind: 'note', page: viewer.currentPageNumber, quote: '', rects: [] }));
  pageNote.disabled = true;
  const exportNotes = button('Export', 'Export annotations as Markdown', () => {
    const text = [`# ${paperTitle || 'My PDF annotations'}`, '', `Document: ${source}`, '', ...items.flatMap(item => [`## Page ${item.page} · ${item.kind}`, '', ...(item.quote ? [item.quote, ''] : []), item.comment || '(Highlight without comment)', ''])].join('\n');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
    const link = el('a'); link.href = url; link.download = 'paper-annotations.md'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  const refresh = button('↻', 'Refresh my annotations', () => { void load(); }); actions.append(pageNote, exportNotes, refresh);
  const status = el('p', 'reader-notes-status', 'Loading annotations…'); status.setAttribute('role', 'status');
  const list = el('div', 'reader-notes-list');
  const form = el('form', 'reader-note-editor'); form.hidden = true;
  const formTitle = el('h4'), quote = el('blockquote'), label = el('label', '', 'Comment');
  const comment = el('textarea', 'reader-note-comment'); comment.maxLength = 4000; comment.rows = 5; label.append(comment);
  const counter = el('small', 'reader-note-counter', '0 / 4000');
  const colorLabel = el('label', '', 'Highlight color'), color = el('select'); color.setAttribute('aria-label', 'Annotation color');
  for (const value of colors) { const option = el('option', '', value[0].toUpperCase() + value.slice(1)); option.value = value; color.append(option); } colorLabel.append(color);
  const formActions = el('div', 'reader-notes-actions'), save = button('Save', 'Save annotation', () => {}); save.type = 'submit';
  const cancel = button('Cancel', 'Cancel annotation editing', () => { form.hidden = true; draft = editing = null; }); formActions.append(save, cancel);
  form.append(formTitle, quote, label, counter, colorLabel, formActions);
  comment.addEventListener('input', () => { counter.textContent = `${comment.value.length} / 4000`; });
  panel.append(head, help, actions, status, form, list);
  if (docked) notesHost.replaceChildren(panel); else { area.append(panel); toolbar.append(toggle); }
  const selectionTools = el('div', 'reader-selection-tools'); selectionTools.hidden = true; selectionTools.setAttribute('aria-label', 'Selected text actions');
  const selectionColor = el('select'); selectionColor.setAttribute('aria-label', 'Highlight color');
  for (const value of colors) { const option = el('option', '', value[0].toUpperCase() + value.slice(1)); option.value = value; selectionColor.append(option); }
  const highlight = button('Highlight', 'Highlight selected text', () => { if (selection) void create({ ...selection, color: selectionColor.value, comment: '' }); });
  // Highlight stays one click; everything else for the selection sits in one small menu (Comment, Keep, Discuss, Ask:
  // at most four, and with only Comment it is an ordinary button).
  const takeSelection = () => { const taken = selection; selection = null; selectionTools.hidden = true; window.getSelection()?.removeAllRanges(); return taken; };
  // Research maps take text highlights from the original paper (its PDF or online copy) as evidence.
  const keepable = Boolean(onKeepEvidence) && ['pdf', 'online:official', 'online:arxiv'].includes(source);
  const fromPaper = ['pdf', 'online:official', 'online:arxiv'].includes(source);
  const more = slideMenu({ title: 'More for the selected text', items: [
    { label: 'Comment', name: 'Comment on selected text', run: () => { if (selection) edit(null, { ...selection, color: selectionColor.value }); } },
    // Keep: highlight the passage and choose a map for it in one step.
    { label: 'Keep', name: 'Highlight and keep as evidence in a research map', hidden: !keepable, run: async () => {
      if (!selection) return;
      const created = await create({ ...selection, color: selectionColor.value, comment: '' });
      if (created) onKeepEvidence(created);
    } },
    // The paper view's Discussion: quote the selected passage (with its place on the page) in a new comment.
    { label: 'Discuss', name: 'Comment for the lab on the selected text', hidden: !(onDiscussSelection && fromPaper), run: () => {
      if (!selection) return;
      if (selection.quote.length > 1500) { notify('Select a shorter passage (at most 1,500 characters) to discuss.', true); return; }
      const { page, quote, rects } = takeSelection();
      onDiscussSelection({ source, fingerprint, page, quote, rects });
    } },
    // The paper view's Ask tab: send the selected passage (its page and text) to the composer.
    { label: 'Ask', name: 'Ask Pi about the selected text', hidden: !onAskSelection, run: () => {
      if (!selection) return;
      const { page, quote } = takeSelection();
      onAskSelection({ page, text: quote });
    } },
  ] });
  selectionTools.append(selectionColor, highlight, more.root);
  area.append(selectionTools);
  const toast = el('p', 'reader-annotation-toast'); toast.hidden = true; toast.setAttribute('role', 'status'); area.append(toast);
  function notify(text, error = false) { if (signal.aborted) return; status.textContent = text; toast.textContent = text; toast.hidden = false; toast.classList.toggle('error', error); clearTimeout(toastTimer); toastTimer = setTimeout(() => { toast.hidden = true; }, error ? 10000 : 3500); }
  const isOpen = () => !docked && !panel.hidden;
  function setOpen(open) {
    if (docked) { if (open) selectionTools.hidden = true; onNotesPanel?.(open); return; }
    withMotion(panel, 'right', () => { panel.hidden = !open; }); toggle.setAttribute('aria-expanded', String(open)); if (open) { selectionTools.hidden = true; panel.querySelector('button')?.focus(); } else toggle.focus(); }
  async function api(path = '', options = {}) {
    onActivity?.();
    const response = await fetch(`${endpoint}${path}?${query}`, { cache: 'no-store', credentials: 'same-origin', signal, ...options, headers: { 'Content-Type': 'application/json' }, ...(options.body ? { body: JSON.stringify(options.body) } : {}) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error?.message || 'Could not save annotations.');
    return result.data;
  }
  let focusedId = null;
  function paint(pageNumber) {
    const page = viewer.getPageView(pageNumber - 1)?.div;
    if (!page) return;
    page.querySelector('.reader-highlight-layer')?.remove();
    const layer = el('div', 'reader-highlight-layer'); layer.setAttribute('aria-hidden', 'true');
    for (const item of items.filter(item => item.page === pageNumber && item.kind === 'highlight')) for (const rect of item.rects) {
      const mark = el('span', `reader-highlight reader-highlight-${item.color}${item.id === focusedId ? ' reader-highlight-focus' : ''}`); mark.dataset.annotationId = item.id;
      Object.assign(mark.style, { left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.width * 100}%`, height: `${rect.height * 100}%` }); layer.append(mark);
    }
    page.append(layer);
  }
  function paintAll() { for (const page of container.querySelectorAll('.page')) paint(Number(page.dataset.pageNumber)); }
  function draw() {
    list.replaceChildren();
    const sorted = [...items].sort((a, b) => a.page - b.page || (a.rects[0]?.y || 0) - (b.rects[0]?.y || 0) || a.createdAt.localeCompare(b.createdAt));
    for (const item of sorted) {
      const card = el('section', `reader-note-card reader-note-${item.color}`); card.dataset.annotationId = item.id;
      const top = el('div', 'reader-note-card-head'); top.append(button(`Page ${item.page}`, `Go to annotation on page ${item.page}`, () => jump(item)), el('small', '', item.kind === 'note' ? 'Page note' : 'Highlight'));
      card.append(top);
      if (item.quote) card.append(el('blockquote', '', item.quote));
      if (item.comment) card.append(el('p', 'reader-note-text', item.comment));
      const controls = el('div', 'reader-notes-actions');
      const remove = button('Delete', 'Delete annotation', async () => {
        if (busy || !window.confirm('Delete this annotation? The original PDF will not change.')) return;
        await change(async () => { await api(`/${item.id}`, { method: 'DELETE' }); items = items.filter(record => record.id !== item.id); if (editing?.id === item.id) { form.hidden = true; editing = draft = null; } notify('Annotation deleted.'); });
      });
      controls.append(button('Edit', 'Edit annotation', () => edit(item)), remove);
      // Research maps take text highlights from the original paper (its PDF or online copy) as evidence.
      if (keepable && item.kind === 'highlight' && item.quote) controls.append(button(kept.has(item.id) ? 'Keep in another map' : 'Keep', 'Keep this passage as evidence in a research map', () => onKeepEvidence(item)));
      // Where this passage already works: its maps and the points it is filed under.
      for (const place of kept.get(item.id) || []) {
        const line = el('p', 'reader-note-kept'), point = place.points[0];
        const go = el('a', '', `“${short(place.question || 'Untitled map')}”${point ? ` · ${short(point.label)}` : ''}`);
        go.href = `/research.html?id=${encodeURIComponent(place.mapId)}${point ? `&node=${encodeURIComponent(point.id)}` : ''}`;
        line.append('On map ', go); card.append(line);
      }
      // And the Writer projects that quote it (this account's own quotes).
      for (const project of quoted.get(item.id) || []) {
        const line = el('p', 'reader-note-kept'), go = el('a', '', short(project.name));
        go.href = project.url; go.target = '_blank'; go.rel = 'noopener';
        line.append('Quoted in ', go); card.append(line);
      }
      card.append(controls); list.append(card);
    }
    if (!items.length) list.append(el('p', 'reader-notes-help', 'No annotations on this PDF version yet.'));
    exportNotes.disabled = !items.length;
    toggle.setAttribute('aria-label', `My highlights and comments${items.length ? ` (${items.length})` : ''}`);
    paintAll();
  }
  function jump(item) {
    beforeNavigate?.(); viewer.scrollPageIntoView({ pageNumber: Math.min(item.page, pdfDocument.numPages) });
    requestAnimationFrame(() => { if (signal.aborted) return; const page = viewer.getPageView(item.page - 1)?.div; const bounds = page?.getBoundingClientRect(); if (bounds) container.scrollTop += bounds.top - container.getBoundingClientRect().top + (item.rects[0]?.y || 0) * bounds.height - 50; });
    setOpen(false);
  }
  // A Writer quote link names one annotation: show it once if it is this account's own on this document; otherwise
  // stay silent so a link never reveals whether someone else's annotation exists.
  function focus() {
    const item = focusAnnotation && items.find(entry => entry.id === focusAnnotation); focusAnnotation = null;
    if (!item) return;
    focusedId = item.id; jump(item); paintAll();
    setTimeout(() => { if (signal.aborted || focusedId !== item.id) return; focusedId = null; paintAll(); }, 3000);
  }
  function edit(item, anchor) {
    editing = item; draft = item || anchor;
    formTitle.textContent = `${item ? 'Edit' : 'Add'} ${draft.kind === 'note' ? 'page note' : 'highlight comment'} · Page ${draft.page}`;
    quote.textContent = draft.quote; quote.hidden = !draft.quote;
    comment.value = draft.comment || ''; counter.textContent = `${comment.value.length} / 4000`;
    color.value = draft.color || selectionColor.value; colorLabel.hidden = draft.kind === 'note'; form.hidden = false; setOpen(true); comment.focus();
  }
  async function change(work) {
    if (busy || signal.aborted) return;
    busy = true; save.disabled = highlight.disabled = true; for (const control of more.root.querySelectorAll('button, a')) control.toggleAttribute('disabled', true);
    try { await work(); if (!signal.aborted) draw(); }
    catch (error) { if (!signal.aborted) notify(error.message, true); }
    finally { busy = false; save.disabled = highlight.disabled = !loaded; for (const control of more.root.querySelectorAll('button, a')) control.toggleAttribute('disabled', !loaded); }
  }
  async function create(input) {
    let created = null;
    await change(async () => { created = await api('', { method: 'POST', body: input }); items.push(created); selection = null; selectionTools.hidden = true; window.getSelection()?.removeAllRanges(); form.hidden = true; draft = editing = null; notify('Annotation saved · Private to your account.'); });
    return created;
  }
  form.addEventListener('submit', async event => {
    event.preventDefault(); if (!draft || busy) return;
    if (editing) await change(async () => { const updated = await api(`/${editing.id}`, { method: 'PATCH', body: { comment: comment.value, color: color.value, updatedAt: editing.updatedAt } }); items = items.map(item => item.id === updated.id ? updated : item); form.hidden = true; draft = editing = null; notify('Annotation updated.'); });
    else await create({ ...draft, color: color.value, comment: comment.value });
  });
  // Where this account uses its highlights on this paper: the maps that keep them and the Writer projects that quote
  // them (each silent when unavailable to this account).
  const getData = async (url) => { const response = await fetch(url, { cache: 'no-store', credentials: 'same-origin', signal }); const result = await response.json(); return response.ok ? result.data : null; };
  async function loadKept() {
    if (!keepable) return;
    const [maps, writing] = await Promise.all([getData(`/api/research/kept?paperId=${encodeURIComponent(paperId)}`).catch(() => null), getData(`/api/writing/uses?paperId=${encodeURIComponent(paperId)}`).catch(() => null)]);
    if (signal.aborted) return;
    if (maps) { kept = new Map(); for (const place of maps) kept.set(place.annotationId, [...(kept.get(place.annotationId) || []), place]); }
    if (writing?.projects) { quoted = new Map(); for (const project of writing.projects) for (const id of project.quotes || []) quoted.set(id, [...(quoted.get(id) || []), project]); }
    if (loaded) draw();
  }
  if (docked) notesHost.addEventListener('litralib-kept', () => { void loadKept(); }, { signal });
  async function load() {
    if (busy) return;
    void loadKept();
    refresh.disabled = true;
    try { const result = await api(); if (signal.aborted) return; items = result.annotations; loaded = true; toggle.disabled = pageNote.disabled = false; status.textContent = `${items.length} saved · This document version`; draw(); focus(); }
    catch (error) { if (!signal.aborted) { toggle.disabled = false; notify(error.message, true); } }
    finally { refresh.disabled = false; }
  }
  function capture() {
    if (!loaded || busy || signal.aborted || panel.contains(document.activeElement) || selectionTools.contains(document.activeElement)) return;
    selection = selectionAnchor(window.getSelection(), container);
    selectionTools.hidden = !selection || isOpen();
  }
  document.addEventListener('selectionchange', () => { clearTimeout(selectionTimer); selectionTimer = setTimeout(capture, 80); }, { signal });
  container.addEventListener('pointerup', () => { clearTimeout(selectionTimer); selectionTimer = setTimeout(capture, 100); }, { signal });
  container.addEventListener('click', event => {
    if (window.getSelection()?.toString().trim() || event.target.closest('a,button,input')) return;
    const page = event.target.closest('.page'), bounds = page?.querySelector('.canvasWrapper')?.getBoundingClientRect();
    if (!bounds) return;
    const x = (event.clientX - bounds.left) / bounds.width, y = (event.clientY - bounds.top) / bounds.height;
    const item = items.find(item => item.page === Number(page.dataset.pageNumber) && item.rects.some(rect => x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height));
    if (item) edit(item);
  }, { signal });
  const rendered = event => { if (!signal.aborted) paint(event.pageNumber); }; bus.on('pagerendered', rendered); bus.on('textlayerrendered', rendered);
  signal.addEventListener('abort', () => { clearTimeout(selectionTimer); clearTimeout(toastTimer); bus.off('pagerendered', rendered); bus.off('textlayerrendered', rendered); selection = draft = editing = null; items = []; if (docked) panel.remove(); });
  void load();
  // A page note started elsewhere (an Ask answer to keep): opens the editor with the text for the reader to save.
  const draftNote = ({ page, comment: text }) => {
    if (!loaded || signal.aborted) return false;
    edit(null, { kind: 'note', page: Math.min(Math.max(1, Number(page) || viewer.currentPageNumber || 1), pdfDocument.numPages), quote: '', rects: [], comment: String(text || '').slice(0, 4000) });
    return true;
  };
  return { draftNote, dismiss() { if (!selectionTools.hidden) { selectionTools.hidden = true; selection = null; window.getSelection()?.removeAllRanges(); return true; } if (isOpen()) { setOpen(false); return true; } return false; } };
}

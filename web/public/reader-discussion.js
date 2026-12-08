// Quoted discussion passages, highlighted in the open PDF for everyone who can open it (visitors included for
// the uploaded PDF). Only passages quoted on this document version are drawn; clicking one opens its comment.
// The layer is separate from the private annotation layer, which redraws its own.
import { readerDocumentFingerprint } from './reader-annotations.js?v=2026-12-projects-1';

const DISCUSSION_SOURCES = ['pdf', 'online:official', 'online:arxiv'];

export async function installDiscussionMarks({ pdfDocument, viewer, bus, container, paperId, source, documentVersion, signal, onOpen }) {
  if (!DISCUSSION_SOURCES.includes(source)) return null;
  const fingerprint = await readerDocumentFingerprint(pdfDocument, source, documentVersion);
  if (!fingerprint || signal.aborted) return null;
  let anchors = [];
  function paint(pageNumber) {
    const page = viewer.getPageView(pageNumber - 1)?.div;
    if (!page) return;
    page.querySelector('.reader-discussion-layer')?.remove();
    const mine = anchors.filter((item) => item.page === pageNumber);
    if (!mine.length) return;
    const layer = document.createElement('div');
    layer.className = 'reader-discussion-layer';
    layer.setAttribute('aria-hidden', 'true');
    for (const item of mine) for (const rect of item.rects) {
      const mark = document.createElement('span');
      mark.className = 'reader-discussion-mark';
      mark.dataset.commentId = item.id;
      Object.assign(mark.style, { left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.width * 100}%`, height: `${rect.height * 100}%` });
      layer.append(mark);
    }
    page.append(layer);
  }
  const paintAll = () => { for (const page of container.querySelectorAll('.page')) paint(Number(page.dataset.pageNumber)); };
  async function refresh() {
    try {
      const query = new URLSearchParams({ document: source, fingerprint });
      const response = await fetch(`/api/papers/${paperId}/comments/anchors?${query}`, { credentials: 'same-origin', signal });
      if (!response.ok) return;
      anchors = (await response.json()).data?.anchors ?? [];
      if (!signal.aborted) paintAll();
    } catch { /* The highlights are an aid; the discussion itself still lists every passage. */ }
  }
  const rendered = (event) => { if (!signal.aborted) paint(event.pageNumber); };
  bus.on('pagerendered', rendered);
  bus.on('textlayerrendered', rendered);
  // A click on a quoted passage (not while selecting text) opens its comment.
  container.addEventListener('click', (event) => {
    if (!onOpen || window.getSelection()?.toString().trim() || event.target.closest('a,button,input')) return;
    const page = event.target.closest('.page'), bounds = page?.querySelector('.canvasWrapper')?.getBoundingClientRect();
    if (!bounds) return;
    const x = (event.clientX - bounds.left) / bounds.width, y = (event.clientY - bounds.top) / bounds.height;
    const hit = anchors.find((item) => item.page === Number(page.dataset.pageNumber) && item.rects.some((rect) => x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height));
    if (hit) onOpen(hit.id);
  }, { signal });
  signal.addEventListener('abort', () => { bus.off('pagerendered', rendered); bus.off('textlayerrendered', rendered); anchors = []; });
  void refresh();
  return { source, fingerprint, refresh };
}

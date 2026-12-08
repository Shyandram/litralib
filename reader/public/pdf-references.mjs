// Reference previews use the PDF's own destinations and text, never inferred bibliographic matches.
export async function resolvePdfDestination(document, destination) {
  const explicit =
    typeof destination === 'string'
      ? await document.getDestination(destination)
      : await destination;
  if (
    !Array.isArray(explicit) ||
    !['XYZ', 'Fit', 'FitB', 'FitH', 'FitBH', 'FitV', 'FitBV', 'FitR'].includes(
      explicit[1]?.name,
    )
  )
    throw new Error('This PDF link has no usable destination.');
  const ref = explicit[0];
  const pageNumber = Number.isInteger(ref)
    ? ref + 1
    : (await document.getPageIndex(ref)) + 1;
  if (
    !Number.isInteger(pageNumber) ||
    pageNumber < 1 ||
    pageNumber > document.numPages
  )
    throw new Error('This PDF link points to a missing page.');
  const page = await document.getPage(pageNumber);
  const [, type, left, top] = explicit;
  const x =
    ['XYZ', 'FitR', 'FitV', 'FitBV'].includes(type.name) &&
    Number.isFinite(left)
      ? left
      : page.view[0];
  const y =
    type.name === 'FitR' && Number.isFinite(explicit[5])
      ? explicit[5]
      : type.name === 'XYZ' && Number.isFinite(top)
      ? top
      : ['FitH', 'FitBH'].includes(type.name) && Number.isFinite(left)
      ? left
      : page.view[3];
  return { explicit, page, pageNumber, x, y };
}

export function referenceExcerpt(items, { x, y, width }) {
  const text = items.filter(
    (item) => item.str?.trim() && Array.isArray(item.transform),
  );
  // Reference destinations usually sit just above the first baseline. Limit the excerpt
  // to the linked column when a second column starts alongside it.
  const nearby = text.filter(
    (item) => item.transform[5] <= y + 12 && item.transform[5] >= y - 180,
  );
  const hasRightColumn = nearby.some(
    (item) =>
      item.transform[4] >= width * 0.46 && item.transform[4] < width * 0.65,
  );
  const column = nearby.filter(
    (item) =>
      item.transform[4] >= x - 16 &&
      (x >= width * 0.4 || !hasRightColumn || item.transform[4] < width * 0.46),
  );
  column.sort((a, b) =>
    Math.abs(a.transform[5] - b.transform[5]) > 3
      ? b.transform[5] - a.transform[5]
      : a.transform[4] - b.transform[4],
  );
  const lines = [];
  for (const item of column) {
    const last = lines.at(-1);
    if (last && Math.abs(last.y - item.transform[5]) <= 3)
      last.text += ' ' + item.str;
    else lines.push({ y: item.transform[5], text: item.str });
  }
  const result = [];
  for (const line of lines) {
    if (result.length && /^\s*(?:\[\d+\]|\d+\.)\s/.test(line.text)) break;
    result.push(line.text);
    if (result.join(' ').length >= 1300) break;
  }
  return result.join(' ').replace(/\s+/g, ' ').trim();
}

export function installReferenceNavigation({
  document: pdfDocument,
  viewer,
  linkService,
  container,
  area,
  signal,
  beforeNavigate,
  onLookup,
}) {
  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };
  const button = (label, action) => {
    const node = make('button', 'button ghost', label);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  };
  const preview = make('section', 'reader-reference-preview');
  preview.hidden = true;
  preview.setAttribute('role', 'dialog');
  preview.setAttribute('aria-label', 'PDF reference preview');
  const head = make('div', 'reader-reference-head'),
    title = make('h3'),
    close = button('×', () => dismiss());
  close.title = 'Close reference preview';
  close.setAttribute('aria-label', close.title);
  head.append(title, close);
  const copy = make('p', 'reader-reference-copy');
  copy.setAttribute('role', 'status');
  const actions = make('div', 'reader-reference-actions');
  const go = button('Go to reference', () => {
    const target = pending;
    dismiss(false);
    if (target) void follow(target).catch(showFailure);
  });
  actions.append(go);
  const online = onLookup
    ? button('Find online', () => {
        const reference = { text: copy.textContent, page: previewPage };
        dismiss(false);
        onLookup(reference);
      })
    : null;
  if (online) {
    online.disabled = true;
    actions.append(online);
  }
  preview.append(head, copy, actions);
  const back = button('← Back to reading', () => {
    const position = history.pop();
    if (!position) return;
    beforeNavigate();
    viewer.currentScaleValue = position.scale;
    viewer.currentPageNumber = position.page;
    const rect = viewer
        .getPageView(position.page - 1)
        .div.getBoundingClientRect(),
      bounds = container.getBoundingClientRect();
    container.scrollTop += rect.top - bounds.top + position.top * rect.height;
    container.scrollLeft +=
      rect.left - bounds.left + position.left * rect.width;
    marker?.remove();
    back.hidden = !history.length;
    container.focus({ preventScroll: true });
  });
  back.classList.add('reader-reference-back');
  back.hidden = true;
  area.append(preview, back);
  let generation = 0,
    pending,
    opener,
    marker,
    previewPage;
  const history = [];
  function dismiss(restoreFocus = true) {
    generation++;
    pending = null;
    preview.hidden = true;
    if (restoreFocus) opener?.focus({ preventScroll: true });
  }
  function showFailure(error) {
    if (signal.aborted) return;
    preview.hidden = false;
    title.textContent = 'PDF link unavailable';
    copy.textContent = error.message || 'This PDF link could not be opened.';
    go.disabled = true;
    if (online) online.disabled = true;
    close.focus({ preventScroll: true });
  }
  function snapshot() {
    const page = viewer.currentPageNumber,
      view = viewer.getPageView(page - 1),
      rect = view.div.getBoundingClientRect(),
      bounds = container.getBoundingClientRect();
    return {
      page,
      top: (bounds.top - rect.top) / rect.height,
      left: (bounds.left - rect.left) / rect.width,
      scale: viewer.currentScaleValue,
    };
  }
  function highlight(target) {
    marker?.remove();
    const view = viewer.getPageView(target.pageNumber - 1);
    const [x, y] = view.viewport.convertToViewportPoint(target.x, target.y);
    marker = make('div', 'reader-reference-marker');
    marker.setAttribute('aria-hidden', 'true');
    marker.style.cssText = `left:${Math.max(0, x - 5)}px;top:${Math.max(
      0,
      y - 5,
    )}px;width:${Math.max(
      40,
      Math.min(view.width - x - 10, view.width * 0.47),
    )}px;height:${Math.max(22, view.viewport.scale * 20)}px`;
    view.div.append(marker);
  }
  async function follow(destination) {
    const target = await resolvePdfDestination(pdfDocument, destination);
    if (signal.aborted) return;
    history.push(snapshot());
    if (history.length > 20) history.shift();
    beforeNavigate();
    await linkService.goToDestination(target.explicit);
    if (signal.aborted) return;
    highlight(target);
    back.hidden = false;
    back.title = `Return to page ${history.at(-1).page}`;
    back.focus({ preventScroll: true });
  }
  function appendExcerpt(text) {
    copy.replaceChildren();
    // Safe ordinary links in the selectable excerpt. PDF strings are never inserted as HTML.
    const pattern = /https?:\/\/[^\s<>]+/g;
    let offset = 0;
    for (const match of text.matchAll(pattern)) {
      const url = match[0].replace(/[.,;)\]]+$/, '');
      copy.append(document.createTextNode(text.slice(offset, match.index)));
      const link = make('a', '', url);
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer nofollow';
      copy.append(link);
      offset = match.index + url.length;
    }
    copy.append(document.createTextNode(text.slice(offset)));
  }
  container.addEventListener(
    'click',
    (event) => {
      const link = event.target.closest?.(
        '.linkAnnotation[data-internal-link] a',
      );
      if (
        !link ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const id = link.dataset.elementId,
        pageNumber = Number(link.closest('.page')?.dataset.pageNumber);
      if (!id || !pageNumber) return;
      // Prevent PDF.js's jump until the reader explicitly chooses it in the preview.
      event.preventDefault();
      event.stopPropagation();
      opener = link;
      const request = ++generation;
      pending = null;
      preview.hidden = false;
      title.textContent = 'Reference preview';
      copy.textContent = 'Loading linked passage…';
      go.disabled = true;
      if (online) online.disabled = true;
      close.focus({ preventScroll: true });
      void (async () => {
        const page = await pdfDocument.getPage(pageNumber),
          annotations = await page.getAnnotations();
        if (signal.aborted || request !== generation) return;
        const annotation = annotations.find((item) => item.id === id);
        if (!annotation?.dest) {
          dismiss(false);
          link.onclick?.(event);
          return;
        }
        pending = annotation.dest;
        const target = await resolvePdfDestination(pdfDocument, pending),
          content = await target.page.getTextContent();
        if (signal.aborted || request !== generation) return;
        const excerpt = referenceExcerpt(content.items, {
          x: target.x,
          y: target.y,
          width: target.page.view[2] - target.page.view[0],
        });
        previewPage = target.pageNumber;
        title.textContent = `${
          /cite|bib|ref/i.test(String(annotation.dest))
            ? 'Reference'
            : 'Linked passage'
        } · page ${target.pageNumber}`;
        appendExcerpt(
          excerpt ||
            'There is no readable text at this destination. Open the linked passage in the PDF.',
        );
        go.disabled = false;
        if (online) online.disabled = !excerpt;
      })().catch((error) => {
        if (request === generation) showFailure(error);
      });
    },
    { capture: true, signal },
  );
  area.addEventListener(
    'pointerdown',
    (event) => {
      if (!preview.hidden && !preview.contains(event.target)) dismiss(false);
    },
    { signal },
  );
  signal.addEventListener(
    'abort',
    () => {
      generation++;
      preview.remove();
      back.remove();
      marker?.remove();
    },
    { once: true },
  );
  return {
    follow,
    dismiss,
    get open() {
      return !preview.hidden;
    },
  };
}

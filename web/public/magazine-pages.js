// Shows one article either as pages (CSS columns, one or two to a page, moved sideways) or as one scrolling column.
// The reading place is a block, never a page number, so it survives other text sizes, windows and devices.
export function overallProgress(sections, sectionId, page, pages) {
  const total = sections.reduce((sum, section) => sum + section.words, 0), at = sections.findIndex((section) => section.id === sectionId);
  if (!total || at < 0) return 0;
  const before = sections.slice(0, at).reduce((sum, section) => sum + section.words, 0);
  return Math.round(((before + (sections[at].words * page) / pages) / total) * 100);
}

const TWO_COLUMNS = 1000, MAX_COLUMN = 660, MAX_SPREAD = 1180;

export class Pager {
  // onMove(byReader): the page, or the block at its top, may have changed. byReader is false for a new layout.
  constructor({ viewport, onMove = () => {} }) {
    Object.assign(this, { viewport, onMove, mode: "pages", article: null, page: 1, pages: 1, blockId: "" });
    this.spacer = document.createElement("i");
    this.spacer.className = "mag-spacer";
    this.spacer.setAttribute("aria-hidden", "true");
    viewport.addEventListener("scroll", () => this.#scrolled(), { passive: true });
    // A picture that cannot be shown becomes a line of text; lay the article out again.
    viewport.addEventListener("error", () => requestAnimationFrame(() => this.article && this.relayout()), true);
    new ResizeObserver(() => {
      const frame = viewport.parentElement, size = `${frame.clientWidth}x${frame.clientHeight}`;
      if (this.article && size !== this.size) this.relayout();
    }).observe(viewport.parentElement);
  }

  show(element, { blockId = "", end = false } = {}) {
    this.article = element;
    this.viewport.replaceChildren(element, this.spacer);
    this.blockId = "";
    this.#layout();
    const target = blockId && this.#blocks().find((node) => node.dataset.block === blockId);
    if (target) this.#toBlock(target);
    else if (end) this.#go(this.pages);
    else this.#go(1);
    if (target) this.blockId = blockId;
    this.onMove(false);
    return Boolean(target);
  }

  setMode(mode) { this.mode = mode === "scroll" ? "scroll" : "pages"; if (this.article) this.relayout(); }

  relayout() {
    const kept = this.blockId;
    this.#layout();
    const target = this.#blocks().find((node) => node.dataset.block === kept);
    if (target) { this.#toBlock(target); this.blockId = kept; } else this.#go(1);
    this.onMove(false);
  }

  next() { return this.#turn(1); }
  previous() { return this.#turn(-1); }
  #turn(by) {
    if (this.mode === "scroll" || this.page + by < 1 || this.page + by > this.pages) return false;
    this.#go(this.page + by);
    this.onMove(true);
    return true;
  }

  #blocks() { return [...this.article.querySelectorAll("[data-block]")]; }
  #layout() {
    const { viewport, article } = this, frame = viewport.parentElement;
    this.size = `${frame.clientWidth}x${frame.clientHeight}`;
    viewport.dataset.mode = this.mode;
    const columns = this.mode === "pages" && frame.clientWidth >= TWO_COLUMNS ? 2 : 1, gap = columns === 2 ? 64 : 32, side = frame.clientWidth < 600 ? 20 : 40;
    // Whole pixels everywhere: a fraction of a pixel per page would add up over a long article.
    const width = Math.floor(Math.min(frame.clientWidth - side * 2, columns === 2 ? MAX_SPREAD : MAX_COLUMN) / 2) * 2, column = (width - gap * (columns - 1)) / columns;
    this.step = width + gap;
    if (this.mode === "scroll") {
      viewport.style.removeProperty("width"); article.style.setProperty("--mag-width", `${width}px`);
      viewport.style.setProperty("--page-height", `${viewport.clientHeight}px`);
      this.#countScroll();
      return;
    }
    viewport.style.setProperty("width", `${width}px`);
    viewport.style.setProperty("--page-height", `${viewport.clientHeight}px`);
    article.style.setProperty("--mag-column", `${column}px`); article.style.setProperty("--mag-gap", `${gap}px`);
    this.pages = Math.max(1, Math.ceil(Math.round((article.scrollWidth + gap) / (column + gap)) / columns));
    // The last page may hold one column of two; the spacer lets it scroll as far as the others.
    this.spacer.style.setProperty("left", `${this.pages * this.step - gap - 1}px`);
  }
  #go(page) {
    this.page = Math.min(Math.max(page, 1), this.pages);
    if (this.mode === "scroll") this.viewport.scrollTop = page <= 1 ? 0 : this.viewport.scrollHeight;
    else { this.viewport.scrollLeft = (this.page - 1) * this.step; this.viewport.scrollTop = 0; }
    this.#anchor();
  }
  #pageOf(node) {
    const rect = node.getClientRects()[0] ?? node.getBoundingClientRect();
    return Math.floor((rect.left - this.viewport.getBoundingClientRect().left + this.viewport.scrollLeft + 1) / this.step) + 1;
  }
  #toBlock(node) {
    if (this.mode === "scroll") { this.viewport.scrollTop += node.getBoundingClientRect().top - this.viewport.getBoundingClientRect().top - 24; this.#countScroll(); } else this.#go(this.#pageOf(node));
  }
  // The first block that begins on this page; on a page inside one long block, that block.
  #anchor() {
    const frame = this.viewport.getBoundingClientRect();
    let covering = "";
    for (const node of this.#blocks()) {
      const rects = node.getClientRects(), first = rects[0], last = rects[rects.length - 1];
      if (!first) continue;
      const [start, finish] = this.mode === "scroll" ? [first.top - frame.top, last.bottom - frame.top] : [first.left - frame.left, last.right - frame.left];
      const size = this.mode === "scroll" ? frame.height : frame.width;
      if (start >= -1 && start < size) { this.blockId = node.dataset.block; return; }
      if (start < 0 && finish > 1) covering = node.dataset.block;
      if (start >= size) break;
    }
    this.blockId = covering;
  }
  #countScroll() {
    const { scrollHeight, clientHeight, scrollTop } = this.viewport;
    this.pages = Math.max(1, Math.ceil(scrollHeight / clientHeight - 0.05));
    this.page = scrollTop + clientHeight >= scrollHeight - 2 ? this.pages : Math.min(this.pages, Math.floor(scrollTop / clientHeight) + 1);
  }
  // Scrolling mode: the reader moved. Pages: the browser moved the page itself, for focus or Find; settle on a whole page.
  #scrolled() {
    if (!this.article) return;
    if (this.mode === "scroll") {
      cancelAnimationFrame(this.frame);
      this.frame = requestAnimationFrame(() => { const was = `${this.page} ${this.blockId}`; this.#countScroll(); this.#anchor(); if (was !== `${this.page} ${this.blockId}`) this.onMove(true); });
      return;
    }
    if (Math.abs(this.viewport.scrollLeft - (this.page - 1) * this.step) < 1 && !this.viewport.scrollTop) return;
    const focused = document.activeElement;
    this.#go(this.article.contains(focused) ? this.#pageOf(focused) : Math.round(this.viewport.scrollLeft / this.step) + 1);
    this.onMove(true);
  }
}

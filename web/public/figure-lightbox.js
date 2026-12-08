// The figure lightbox of "About this paper": one of the paper's figures large, with its caption. Zoom from 1x to 6x
// with the buttons, the wheel, a trackpad or touch pinch; drag to pan; double-click resets. ← and → move between the
// figures, Esc closes (the dialog's own cancel, so the about view behind stays open). "Open p.N" opens the reader on
// the figure's page; "Ask about this figure" (when `onAsk` is given and the figure is from the gallery) hands the
// figure to `onAsk`. A modal <dialog>, so it grows in and shrinks away like every dialog (workspace-motion.js).
import { paperViewHref } from "./paper-view.js?v=2026-11-readray-1";

const MIN = 1, MAX = 6, STEP = 1.5;
const el = (tag, cls = "", text = "") => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
};
const iconButton = (cls, text, label) => {
  const node = el("button", `button ghost ${cls}`, text);
  node.type = "button";
  node.setAttribute("aria-label", label);
  node.title = label;
  return node;
};
// The caption without its own leading "Figure 3:", which is shown as the label.
export const figureCaptionText = (caption) => String(caption ?? "").replace(/^(?:Figure|Fig\.)\s*\S+\s*[:.\-]\s*/i, "");

// `figures`: [{ n?, page, label, caption, image }]. Returns { close() }.
export function openFigureLightbox({ figures, index = 0, paperId, onAsk }) {
  const opener = document.activeElement;
  const dialog = el("dialog", "figure-lightbox");
  dialog.setAttribute("aria-labelledby", "figure-lightbox-title");

  const head = el("div", "lightbox-head");
  const title = el("h2", "lightbox-title");
  title.id = "figure-lightbox-title";
  const count = el("span", "lightbox-count");
  const prev = iconButton("lightbox-prev", "‹", "Previous figure (←)");
  const next = iconButton("lightbox-next", "›", "Next figure (→)");
  const close = iconButton("lightbox-close", "×", "Close (Esc)");
  const nav = el("div", "lightbox-nav");
  nav.append(prev, count, next);
  nav.hidden = figures.length < 2;
  head.append(title, nav, close);

  const stage = el("div", "lightbox-stage");
  const image = el("img", "lightbox-image");
  image.draggable = false;
  image.decoding = "async";
  stage.append(image);
  const caption = el("p", "lightbox-caption");

  const tools = el("div", "lightbox-tools");
  const zoomOut = iconButton("lightbox-zoom-out", "−", "Zoom out");
  const zoomIn = iconButton("lightbox-zoom-in", "+", "Zoom in");
  const reset = iconButton("lightbox-reset", "1×", "Reset zoom");
  const openPage = el("a", "button ghost lightbox-open-page");
  const ask = el("button", "button lightbox-ask", "Ask about this figure");
  ask.type = "button";
  const spacer = el("span", "lightbox-spacer");
  tools.append(zoomOut, zoomIn, reset, spacer, openPage);
  if (onAsk) tools.append(ask);
  dialog.append(head, stage, caption, tools);

  let current = 0, scale = 1, x = 0, y = 0;
  const pointers = new Map();
  let gesture = null;

  // Keeps the figure covering the stage: it never pans past its own edges.
  const clamp = () => {
    const limitX = Math.max(0, (image.offsetWidth * scale - stage.clientWidth) / 2);
    const limitY = Math.max(0, (image.offsetHeight * scale - stage.clientHeight) / 2);
    x = Math.min(limitX, Math.max(-limitX, x));
    y = Math.min(limitY, Math.max(-limitY, y));
  };
  const apply = ({ ease = false } = {}) => {
    clamp();
    image.classList.toggle("lightbox-easing", ease);
    image.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    stage.dataset.scale = String(Math.round(scale * 100) / 100);
    stage.classList.toggle("lightbox-zoomed", scale > MIN);
    zoomOut.disabled = scale <= MIN;
    zoomIn.disabled = scale >= MAX;
    reset.disabled = scale <= MIN && !x && !y;
  };
  // Zooms to `target`, keeping the point under (clientX, clientY) (the stage's centre by default) where it is.
  const zoomTo = (target, clientX, clientY, options) => {
    const next = Math.min(MAX, Math.max(MIN, target));
    const rect = stage.getBoundingClientRect();
    const px = (clientX ?? rect.left + rect.width / 2) - (rect.left + rect.width / 2);
    const py = (clientY ?? rect.top + rect.height / 2) - (rect.top + rect.height / 2);
    x = px - (px - x) * (next / scale);
    y = py - (py - y) * (next / scale);
    scale = next < MIN + 0.01 ? MIN : next;
    if (scale === MIN) { x = 0; y = 0; }
    apply(options);
  };
  const resetZoom = () => { scale = MIN; x = 0; y = 0; apply({ ease: true }); };

  const show = (to) => {
    current = Math.min(figures.length - 1, Math.max(0, to));
    const figure = figures[current];
    const text = figureCaptionText(figure.caption);
    image.src = figure.image;
    image.alt = `${figure.label} from the paper: ${text.slice(0, 160)}`;
    title.textContent = figure.label;
    count.textContent = `${current + 1} / ${figures.length}`;
    prev.disabled = current === 0;
    next.disabled = current === figures.length - 1;
    caption.replaceChildren(el("strong", "", figure.label), ` · page ${figure.page}. `, text);
    openPage.href = paperViewHref(paperId, figure.page);
    openPage.textContent = `Open p.${figure.page}`;
    ask.hidden = !(onAsk && Number.isInteger(figure.n));
    scale = MIN; x = 0; y = 0;
    apply();
  };

  zoomIn.addEventListener("click", () => zoomTo(scale * STEP, undefined, undefined, { ease: true }));
  zoomOut.addEventListener("click", () => zoomTo(scale / STEP, undefined, undefined, { ease: true }));
  reset.addEventListener("click", resetZoom);
  prev.addEventListener("click", () => show(current - 1));
  next.addEventListener("click", () => show(current + 1));
  close.addEventListener("click", () => dialog.close());
  ask.addEventListener("click", () => onAsk?.(figures[current]));
  stage.addEventListener("dblclick", resetZoom);
  // The wheel zooms at the pointer; a trackpad pinch arrives as a wheel with ctrlKey and finer steps.
  stage.addEventListener("wheel", (event) => {
    event.preventDefault();
    const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
    zoomTo(scale * Math.exp(-delta * (event.ctrlKey ? 0.01 : 0.002)), event.clientX, event.clientY);
  }, { passive: false });
  // One pointer drags the figure; two pinch it.
  stage.addEventListener("pointerdown", (event) => {
    if (event.button) return;
    stage.setPointerCapture?.(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    gesture = null;
  });
  stage.addEventListener("pointermove", (event) => {
    if (!pointers.has(event.pointerId)) return;
    const last = pointers.get(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 1) {
      x += event.clientX - last.x;
      y += event.clientY - last.y;
      apply();
      return;
    }
    const [a, b] = [...pointers.values()];
    const distance = Math.hypot(a.x - b.x, a.y - b.y);
    if (gesture && gesture.distance > 0) zoomTo(gesture.scale * distance / gesture.distance, (a.x + b.x) / 2, (a.y + b.y) / 2);
    else gesture = { distance, scale };
  });
  const lift = (event) => { pointers.delete(event.pointerId); gesture = null; };
  stage.addEventListener("pointerup", lift);
  stage.addEventListener("pointercancel", lift);
  dialog.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") { event.preventDefault(); show(current + (event.key === "ArrowRight" ? 1 : -1)); }
    else if (event.key === "+" || event.key === "=") { event.preventDefault(); zoomTo(scale * STEP, undefined, undefined, { ease: true }); }
    else if (event.key === "-") { event.preventDefault(); zoomTo(scale / STEP, undefined, undefined, { ease: true }); }
    else if (event.key === "0") { event.preventDefault(); resetZoom(); }
  });
  // Esc is the dialog's own cancel. Once closed (shrinking away as a copy), the dialog goes and focus returns.
  dialog.addEventListener("close", () => {
    dialog.remove();
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  });
  image.addEventListener("load", () => apply());

  document.body.append(dialog);
  show(index);
  dialog.showModal();
  close.focus();
  return { close: () => { if (dialog.open) dialog.close(); } };
}

// Library cards: each paper as a short reading card (title, authors, a plain summary, first-page thumbnail).
// The table view stays available for curation; this module only renders, and app.js supplies the actions.
import { plainMath } from "./math-policy.js?v=0.31.0-math-3";
const el = (tag, cls = "", text = "") => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
};
export const READING_STATUS_LABELS = { "": "Not started", want: "Want to read", reading: "Reading", done: "Done" };
export const LIBRARY_VIEWS = ["cards", "table"];

export function libraryViewKey(accountId) {
  return `litralib-library-view:${accountId || "anonymous"}`;
}

export function readLibraryView(storage, accountId) {
  try {
    const value = storage.getItem(libraryViewKey(accountId)) ?? storage.getItem("litralib-library-view");
    return LIBRARY_VIEWS.includes(value) ? value : "cards";
  } catch { return "cards"; }
}

// The card shows the insight summary only when the server sent one (it does so only for accounts allowed
// to read insights); otherwise the start of the abstract.
export function cardSummary(paper) {
  // Cards show text only, so insight math (\(…\)) is shown in a readable plain form.
  const insight = plainMath(String(paper.insightTldr ?? "")).trim();
  if (insight) return { text: insight, source: "insight" };
  const abstract = String(paper.abstract ?? "").replace(/\s+/g, " ").trim();
  return abstract ? { text: abstract, source: "abstract" } : { text: "", source: "" };
}

export function authorChips(authors, limit = 3) {
  const names = String(authors ?? "").split(/\s*(?:,|;|\band\b)\s*/i).map((name) => name.trim()).filter(Boolean);
  return { shown: names.slice(0, limit), more: Math.max(0, names.length - limit) };
}

const initials = (name) => name.split(/\s+/).filter(Boolean).map((part) => part[0]).slice(0, 2).join("").toLocaleUpperCase();

function thumbnail(paper, { canUseOnline, collectionLabel }) {
  const frame = el("div", "paper-card-thumb");
  frame.setAttribute("aria-hidden", "true");
  const placeholder = () => frame.replaceChildren(el("span", "paper-card-thumb-label", collectionLabel || "No preview"));
  if (!paper.pdf && !canUseOnline) { placeholder(); return frame; }
  const image = el("img");
  image.loading = "lazy";
  image.decoding = "async";
  image.alt = "";
  image.src = `/api/papers/${paper.id}/thumbnail`;
  image.addEventListener("error", placeholder, { once: true });
  frame.append(image);
  return frame;
}

export function paperCard(paper, context) {
  const card = el("article", `paper-card${paper.id === context.selectedId ? " selected" : ""}${context.isSelected(paper.id) ? " multi-selected" : ""}`);
  card.dataset.paperId = paper.id;
  card.tabIndex = 0;
  card.setAttribute("aria-label", paper.title);
  card.addEventListener("click", (event) => {
    if (event.target.closest("button, a, select, input, summary, details")) return;
    if (event.ctrlKey || event.metaKey) context.toggleSelection(paper.id);
    else context.openDetails(paper.id);
  });
  card.addEventListener("keydown", (event) => { if (event.key === "Enter" && event.target === card) context.openDetails(paper.id); });

  const body = el("div", "paper-card-body");
  const title = el("h3", "paper-card-title");
  // The title is a real link to the paper in the library (new tabs work); a plain click opens its details here.
  const titleLink = el("a", "paper-card-title-button", paper.title);
  titleLink.href = `/#paper=${paper.id}`;
  titleLink.addEventListener("click", (event) => {
    if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    context.openDetails(paper.id);
  });
  title.append(titleLink);
  const dots = context.tagDots?.(paper);
  if (dots) title.append(dots);
  if (context.draggable) card.draggable = true;

  const meta = el("div", "paper-card-meta");
  const badge = [context.collectionLabel(paper), paper.year].filter(Boolean).join(" · ");
  if (badge) meta.append(el("span", "paper-card-badge", badge));
  const { shown, more } = authorChips(context.authorNames(paper.authors));
  for (const name of shown) {
    const chip = el("span", "paper-card-author");
    chip.append(el("span", "paper-card-avatar", initials(name)), document.createTextNode(name));
    meta.append(chip);
  }
  if (more) meta.append(el("span", "paper-card-author more", `+${more}`));
  if (!shown.length) meta.append(el("span", "paper-card-author", "Unknown author"));

  const summary = cardSummary(paper);
  const summaryNode = el("p", "paper-card-summary");
  if (summary.text) {
    if (summary.source === "insight") summaryNode.append(el("span", "paper-card-summary-label", "AI summary"));
    summaryNode.append(document.createTextNode(summary.text));
  } else summaryNode.append(el("span", "paper-card-summary-empty", "No abstract yet."));
  body.append(title, meta, summaryNode);
  const textHit = context.textHit(paper);
  if (textHit) body.append(textHit);

  const actions = el("div", "paper-card-actions");
  const source = context.readSource(paper);
  if (source) {
    const read = el("button", "button primary paper-card-read", source.label);
    read.type = "button";
    read.setAttribute("aria-label", `${source.label}: ${paper.title}`);
    read.addEventListener("click", () => context.read(paper, source));
    actions.append(read);
  }
  if (context.canContribute) {
    const status = el("select", "paper-card-status");
    status.setAttribute("aria-label", `Reading status for ${paper.title}`);
    for (const [value, label] of Object.entries(READING_STATUS_LABELS)) status.append(new Option(label, value, false, (paper.readingStatus ?? "") === value));
    status.dataset.status = paper.readingStatus || "none";
    status.addEventListener("change", () => context.setReadingStatus(paper, status.value, status));
    const star = el("button", `paper-card-icon star-button${paper.flagged ? " on" : ""}`, paper.flagged ? "★" : "☆");
    star.type = "button";
    star.setAttribute("aria-label", paper.flagged ? "Remove star" : "Add star");
    star.setAttribute("aria-pressed", String(Boolean(paper.flagged)));
    star.addEventListener("click", () => context.toggleStar(paper));
    actions.append(status, star);
  }
  if (paper.discussionCount) {
    const discussion = el("button", "paper-card-discussion", `${paper.discussionCount} comment${paper.discussionCount === 1 ? "" : "s"}`);
    discussion.type = "button";
    discussion.addEventListener("click", () => context.openDetails(paper.id));
    actions.append(discussion);
  }
  body.append(actions);
  card.append(body, thumbnail(paper, { canUseOnline: context.canUseOnline(paper), collectionLabel: context.collectionLabel(paper) }));
  return card;
}

// The first screenful is built before the browser paints; the rest of the page follows a frame later,
// so a 100-card page shows its first card about as soon as the table shows its first row.
const FIRST_PAINT_CARDS = 12;
let renderSeq = 0;

export function renderPaperCards(host, papers, textOnly, context) {
  const seq = ++renderSeq;
  const items = [...papers.map((paper) => () => paperCard(paper, context))];
  if (textOnly.length) {
    items.push(() => el("p", "paper-cards-divider", `Also found in PDF text (${context.textOnlyTotal})`), ...textOnly.map((paper) => () => paperCard(paper, context)));
  }
  host.replaceChildren(...items.slice(0, FIRST_PAINT_CARDS).map((make) => make()));
  if (items.length <= FIRST_PAINT_CARDS) return;
  requestAnimationFrame(() => {
    if (seq !== renderSeq || !host.isConnected) return;
    host.append(...items.slice(FIRST_PAINT_CARDS).map((make) => make()));
  });
}

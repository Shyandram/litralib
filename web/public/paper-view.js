import { withMotion } from "./workspace-motion.js?v=4-shadow";
// The paper view at /paper/<id>?view=paper: the PDF in the existing reader beside a panel of tabs
// (Ask · Notes · Discussion). On narrower screens the reader takes the width and the panel opens as a
// bottom sheet from floating buttons. Tabs are added by the caller, so each appears only for accounts
// allowed to use it.
import { onlinePdfSources } from "./online-sources.js?v=0.24.0-reader-agent-1";

const el = (tag, cls = "", text = "") => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
};

// The source the paper view reads: the stored PDF, otherwise the first public online PDF (members only).
// A link may ask for one source ("pdf" or "online:<id>", as Writer quote links do); it is used only when this paper
// offers it to this account, otherwise the default applies.
export function paperViewSource(paper, role, requested = "") {
  const online = role === "visitor" ? [] : onlinePdfSources(paper);
  if (requested === "pdf" && paper.pdf) return { kind: "pdf" };
  const asked = requested.startsWith("online:") ? online.find((item) => `online:${item.id}` === requested) : null;
  if (asked) return { kind: "online", sourceId: asked.id };
  if (paper.pdf) return { kind: "pdf" };
  return online[0] ? { kind: "online", sourceId: online[0].id } : null;
}

// page: a page to open at; source / annotation: a source to read and one of the viewer's own highlights to show.
export function paperViewHref(paperId, page = 0, { source = "", annotation = "", askFigure = 0 } = {}) {
  const query = new URLSearchParams({ view: "paper" });
  if (Number.isInteger(page) && page > 0) query.set("page", String(page));
  if (/^(pdf|online:[a-z0-9-]{1,40})$/i.test(source)) query.set("source", source.toLowerCase());
  if (ANNOTATION.test(annotation)) query.set("annotation", annotation.toLowerCase());
  // "Ask about this figure": figure n of the paper's figures gallery, quoted in Ask.
  if (Number.isInteger(askFigure) && askFigure > 0 && askFigure < 100) query.set("askFigure", String(askFigure));
  return `/paper/${paperId}?${query}`;
}

const ANNOTATION = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export function requestedSource(search = location.search) {
  const value = new URLSearchParams(search).get("source") || "";
  return /^(pdf|online:[a-z0-9-]{1,40})$/i.test(value) ? value.toLowerCase() : "";
}
export function requestedAnnotation(search = location.search) {
  const value = new URLSearchParams(search).get("annotation") || "";
  return ANNOTATION.test(value) ? value.toLowerCase() : "";
}

export function requestedAskFigure(search = location.search) {
  const value = new URLSearchParams(search).get("askFigure");
  return /^[1-9]\d?$/.test(value ?? "") ? Number(value) : 0;
}

export function requestedPage(search = location.search) {
  const value = new URLSearchParams(search).get("page");
  return /^[1-9]\d{0,4}$/.test(value ?? "") ? Number(value) : 0;
}

// Builds the layout and returns { host, addTab, select }. `addTab(id, label, render)` adds a tab whose
// panel is filled by render(panel) the first time it is shown.
export function paperViewLayout({ paper, main, side, abstractHref }) {
  document.body.classList.add("paper-reading-mode");
  const head = el("div", "paper-reading-head");
  const title = el("h1", "paper-reading-title", paper.title);
  title.title = paper.title;
  const toggle = el("div", "paper-view-toggle");
  toggle.setAttribute("role", "group");
  toggle.setAttribute("aria-label", "Paper view");
  const abstract = el("a", "paper-view-option", "Abstract");
  abstract.href = abstractHref;
  const current = el("span", "paper-view-option", "Paper");
  current.setAttribute("aria-current", "page");
  toggle.append(abstract, current);
  head.append(title, toggle);
  const host = el("section", "reader-host paper-reader-host");
  host.id = "paper-reader-host";
  host.setAttribute("aria-label", "Paper PDF");
  main.replaceChildren(head, host);

  const panel = el("div", "paper-panel");
  panel.id = "paper-panel";
  const panelHead = el("div", "paper-panel-head");
  const tabs = el("div", "paper-panel-tabs");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "Paper tools");
  const close = el("button", "button ghost paper-panel-close", "×");
  close.type = "button";
  close.setAttribute("aria-label", "Close panel");
  panelHead.append(tabs, close);
  const bodies = el("div", "paper-panel-bodies");
  panel.append(panelHead, bodies);
  const dock = el("div", "paper-panel-dock");
  dock.setAttribute("role", "group");
  dock.setAttribute("aria-label", "Paper tools");
  side.replaceChildren(panel);
  // Outside the sheet: a transformed ancestor would carry a fixed dock off screen with it.
  document.body.append(dock);
  side.setAttribute("aria-label", "Paper tools");

  const entries = new Map();
  let opener = null;
  const sheet = () => matchMedia("(max-width: 1050px)").matches;
  // On smaller screens the tools are a sheet: it rises from the bottom edge and goes back down.
  const setOpen = (open) => {
    withMotion(side, "bottom", () => { panel.classList.toggle("open", open); document.body.classList.toggle("paper-panel-open", open); });
    if (!open && opener?.isConnected) opener.focus({ preventScroll: true });
  };
  const select = (id, { focus = false, from = null, open = true } = {}) => {
    const entry = entries.get(id);
    if (!entry) return;
    for (const [key, item] of entries) {
      const active = key === id;
      item.tab.setAttribute("aria-selected", String(active));
      item.tab.tabIndex = active ? 0 : -1;
      item.body.hidden = !active;
      item.dockButton.setAttribute("aria-pressed", String(active && panel.classList.contains("open")));
    }
    if (!entry.rendered) { entry.rendered = true; entry.render(entry.body); }
    if (sheet() && open) { opener = from ?? document.activeElement; setOpen(true); }
    for (const [key, item] of entries) item.dockButton.setAttribute("aria-pressed", String(key === id && panel.classList.contains("open")));
    // Opening the sheet moves focus into it (Escape and the close button return it to the opener).
    if (focus || (sheet() && open && panel.classList.contains("open"))) entry.tab.focus();
    entry.onShow?.();
  };
  close.addEventListener("click", () => { setOpen(false); for (const item of entries.values()) item.dockButton.setAttribute("aria-pressed", "false"); });
  panel.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && sheet() && panel.classList.contains("open")) { event.stopPropagation(); close.click(); }
  });
  tabs.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const ids = [...entries.keys()];
    const index = ids.findIndex((id) => entries.get(id).tab === document.activeElement);
    if (index < 0) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? ids.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + ids.length) % ids.length;
    select(ids[next], { focus: true });
  });
  const addTab = (id, label, render, { onShow } = {}) => {
    const tab = el("button", "paper-panel-tab", label);
    tab.type = "button";
    tab.id = `paper-tab-${id}`;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", `paper-tabpanel-${id}`);
    tab.addEventListener("click", () => select(id));
    const body = el("div", "paper-panel-body");
    body.id = `paper-tabpanel-${id}`;
    body.setAttribute("role", "tabpanel");
    body.setAttribute("aria-labelledby", tab.id);
    body.hidden = true;
    const dockButton = el("button", "paper-dock-button", label);
    dockButton.type = "button";
    dockButton.setAttribute("aria-controls", panel.id);
    dockButton.addEventListener("click", (event) => {
      const active = entries.get(id).tab.getAttribute("aria-selected") === "true" && panel.classList.contains("open");
      if (active) close.click(); else select(id, { from: event.currentTarget });
    });
    tabs.append(tab);
    bodies.append(body);
    dock.append(dockButton);
    entries.set(id, { tab, body, dockButton, render, onShow, rendered: false });
    if (entries.size === 1) select(id, { open: false });
    return body;
  };
  // Desktop shows the first tab without opening a sheet; the sheet state only matters below 1050 px.
  setOpen(false);
  return { host, panel, addTab, select, isSheet: sheet, closePanel: () => close.click() };
}

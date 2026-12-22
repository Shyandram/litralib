// The magazine reader: one issue, one article at a time, in pages or scrolling. The top bar has Contents and Aa only.
// The place is kept in this browser first and then in the account, so it follows the reader to other devices.
import { THEMES, THEME_KEY, applyTheme, storedTheme, watchTheme } from "./theme.js?v=2026-11-readray-1";
import { installDialogMotion } from "./workspace-motion.js?v=4-shadow";
import { COVER, button, el, external, link, monthName, renderCitation, renderSection, sectionWords, topicName } from "./magazine-render.js?v=1";
import { Pager, overallProgress } from "./magazine-pages.js?v=1";

const SIZES = [15, 17, 19, 21, 24], SAVE_AFTER = 800;
const main = document.querySelector("#magazine"), toastNode = document.querySelector("#mag-toast");
applyTheme();
watchTheme();
installDialogMotion();

let toastTimer = 0;
export function toast(message, error = false) {
  clearTimeout(toastTimer);
  toastNode.textContent = message;
  toastNode.className = `toast show${error ? " error" : ""}`;
  toastTimer = setTimeout(() => { toastNode.className = "toast"; }, 3200);
}
export async function api(path, { body, ...options } = {}) {
  const response = await fetch(path, { ...options, credentials: "same-origin", ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const payload = (response.headers.get("content-type") ?? "").includes("json") ? await response.json() : {};
  if (response.status === 401) { location.assign(`/#next=${encodeURIComponent(location.pathname)}`); throw new Error("Sign in to continue."); }
  if (!response.ok) throw Object.assign(new Error(payload?.error?.message ?? `Request failed (${response.status})`), { status: response.status });
  return payload.data ?? payload;
}
function message(title, text, ...more) {
  const box = el("div", "mag-message");
  box.append(el("h1", "", title), el("p", "", text), ...more, link("/", "Library"));
  main.replaceChildren(box);
  main.setAttribute("aria-busy", "false");
}

function dialog(label, cls) {
  const node = el("dialog", `mag-panel ${cls}`);
  node.setAttribute("aria-label", label);
  node.addEventListener("click", (event) => { if (event.target === node) node.close(); });
  return node;
}

class Reader {
  constructor({ issue, library, home, accountId, preview }) {
    Object.assign(this, { issue, library, home, preview, settings: home.progress.settings });
    this.key = `litralib-magazine-place:${accountId}:${issue.id}`;
    this.sections = [{ id: COVER, title: "Cover", words: 0 }, ...issue.sections.map((section) => ({ id: section.id, title: section.title, section, words: sectionWords(issue, section) }))];
    this.articles = new Map();
    this.#build();
    this.pager = new Pager({ viewport: this.viewport, onMove: (byReader) => this.#moved(byReader) });
    this.#applySettings();
  }

  #build() {
    this.modeSwitch = button("", "mag-mode-switch", () => this.#change({ mode: this.settings.mode === "pages" ? "scroll" : "pages" }));
    const top = el("header", "mag-bar-top"), icon = (text, label, run) => { const node = button(text, "mag-icon", run); node.setAttribute("aria-label", label); return node; };
    top.append(icon("☰", "Contents", () => this.#contents()), el("span", "mag-issue", this.issue.revision ? this.issue.id : `${this.issue.id} · Draft`), icon("Aa", "Text and layout", () => this.aa.showModal()));
    this.frame = el("div", "mag-frame"); this.viewport = el("div", "mag-viewport"); this.viewport.tabIndex = -1;
    this.frame.append(this.viewport);
    const foot = el("footer", "mag-bar-foot"), middle = el("div", "mag-foot-middle"), bar = el("div", "mag-progress");
    this.back = icon("‹", "Previous page", () => this.turn(-1)); this.forward = icon("›", "Next page", () => this.turn(1));
    this.fill = el("i"); this.status = el("span", "mag-status"); bar.append(this.fill); middle.append(bar, this.status); foot.append(this.back, middle, this.forward);
    this.aa = this.#aaPanel(); this.contentsPanel = dialog("Contents", "mag-contents"); this.citePanel = dialog("Reference", "mag-cite-panel");
    this.citePanel.removeAttribute("aria-label"); this.citePanel.setAttribute("aria-labelledby", "mag-card-title");
    main.replaceChildren(this.modeSwitch, top, this.frame, foot, this.contentsPanel, this.aa, this.citePanel);
    main.setAttribute("aria-busy", "false");
    document.addEventListener("keydown", (event) => this.#key(event));
    this.#swipes();
    addEventListener("popstate", () => { const place = this.#fromHash(); if (place) this.open(place.sectionId, { blockId: place.blockId }); });
    addEventListener("pagehide", () => { this.#send(true); this.#sendSettings(true); });
  }

  #aaPanel() {
    const panel = dialog("Text and layout", "mag-aa");
    const field = (text, control) => { const label = el("label"); label.append(el("span", "", text), control); return label; };
    this.size = el("input"); Object.assign(this.size, { type: "range", min: "0", max: "4", step: "1" });
    this.size.addEventListener("input", () => this.#change({ fontStep: Number(this.size.value) }));
    const theme = el("select");
    theme.append(...THEMES.map(({ value, label }) => { const option = el("option", "", label); option.value = value; return option; }));
    theme.value = storedTheme();
    theme.addEventListener("change", () => { try { localStorage.setItem(THEME_KEY, theme.value); } catch { /* this visit only */ } applyTheme(theme.value); });
    const modes = el("fieldset");
    modes.append(el("legend", "", "Layout"));
    this.modes = ["pages", "scroll"].map((mode) => {
      const input = el("input"), label = el("label");
      Object.assign(input, { type: "radio", name: "mag-mode", value: mode });
      input.addEventListener("change", () => this.#change({ mode }));
      label.append(input, mode === "pages" ? "Pages" : "Scroll"); modes.append(label);
      return input;
    });
    panel.append(field("Text size", this.size), field("Theme", theme), modes);
    return panel;
  }
  #applySettings() {
    const { fontStep, mode } = this.settings;
    this.size.value = String(fontStep); this.size.setAttribute("aria-valuetext", `${SIZES[fontStep]} pixels`);
    for (const input of this.modes) input.checked = input.value === mode;
    this.modeSwitch.textContent = mode === "pages" ? "Switch to scrolling" : "Switch to pages";
    this.viewport.style.setProperty("--mag-size", `${SIZES[fontStep]}px`);
    this.viewport.tabIndex = mode === "scroll" ? 0 : -1;
    for (const [node, name] of [[this.back, "Previous"], [this.forward, "Next"]]) node.setAttribute("aria-label", `${name} ${mode === "pages" ? "page" : "article"}`);
    this.pager.setMode(mode);
  }
  #change(next) {
    this.settings = { ...this.settings, ...next };
    this.#applySettings();
    this.settingsUnsent = true;
    clearTimeout(this.settingsTimer);
    this.settingsTimer = setTimeout(() => this.#sendSettings(), 400);
  }
  #sendSettings(leaving = false) {
    if (!this.settingsUnsent) return;
    this.settingsUnsent = false;
    api("/api/magazine/progress", { method: "PUT", keepalive: leaving, body: { settings: this.settings } }).catch(() => toast("Your reading settings were not saved. They apply until you leave.", true));
  }

  #article(id) {
    if (!this.articles.has(id)) this.articles.set(id, renderSection(this.issue, id, { onCite: (ref, place) => this.#cite(ref, place) }));
    return this.articles.get(id);
  }
  open(sectionId, { blockId = "", end = false, history: entry = "replace" } = {}) {
    const known = this.sections.some((section) => section.id === sectionId);
    this.sectionId = known ? sectionId : COVER;
    this.entry = entry;
    this.pager.show(this.#article(this.sectionId), { blockId: known ? blockId : "", end });
    this.entry = "replace";
    const at = this.sections.findIndex((section) => section.id === this.sectionId), idle = globalThis.requestIdleCallback ?? ((run) => setTimeout(run, 200));
    idle(() => { for (const near of [at + 1, at - 1]) if (this.sections[near]) this.#article(this.sections[near].id); });
  }
  turn(by) {
    if (by > 0 ? this.pager.next() : this.pager.previous()) { this.#slide(by); return; }
    const next = this.sections[this.sections.findIndex((section) => section.id === this.sectionId) + by];
    if (!next) return;
    this.open(next.id, { end: by < 0 && this.settings.mode === "pages" });
    this.#slide(by);
    this.#keep();
  }
  #slide(by) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    this.viewport.animate([{ transform: `translateX(${by * 18}px)`, opacity: .4 }, { transform: "none", opacity: 1 }], { duration: 160, easing: "cubic-bezier(.2,.8,.2,1)" });
  }

  #moved(byReader) {
    const { page, pages, blockId } = this.pager, percent = overallProgress(this.sections, this.sectionId, page, pages);
    this.status.textContent = `${page} / ${pages} · Issue ${percent}%`;
    this.fill.style.setProperty("--done", percent / 100);
    const at = this.sections.findIndex((section) => section.id === this.sectionId), paged = this.settings.mode === "pages";
    this.back.setAttribute("aria-disabled", String(!at && (!paged || page === 1)));
    this.forward.setAttribute("aria-disabled", String(at === this.sections.length - 1 && (!paged || page === pages)));
    document.title = `${this.sections[at]?.title ?? "Magazine"} · Magazine ${this.issue.id}`;
    const hash = `#${this.sectionId === COVER ? COVER : [this.sectionId, blockId].filter(Boolean).join("/")}`;
    if (hash !== this.shown) { this.shown = hash; try { localStorage.setItem(`${this.key}:address`, JSON.stringify({ hash, at: new Date().toISOString() })); } catch { /* the address alone still works */ } }
    if (hash !== location.hash) history[this.entry === "push" ? "pushState" : "replaceState"](null, "", `${location.pathname}${location.search}${hash}`);
    if (byReader) this.#keep();
  }

  // "#article/paragraph"; a paragraph alone also works while the issue still has it.
  #fromHash() {
    let hash = "";
    try { hash = decodeURIComponent(location.hash.slice(1)); } catch { /* a broken address names no place */ }
    const [first, second = ""] = hash.split("/");
    if (!first) return null;
    const owner = !second && this.issue.sections.find((section) => section.blocks.some((block) => block.id === first));
    return owner ? { sectionId: owner.id, blockId: first } : { sectionId: first, blockId: second };
  }
  start() {
    let local = null;
    try { local = JSON.parse(localStorage.getItem(this.key)); } catch { /* no place kept here */ }
    const server = this.home.progress.positions[this.issue.id], unsent = local && (!server || local.at > server.at);
    // An address this reader wrote itself is only where this tab was; if another device has read on since, go there.
    let own = null;
    try { own = JSON.parse(localStorage.getItem(`${this.key}:address`)); } catch { /* treat it as a link */ }
    const old = !unsent && server && own?.hash === location.hash && server.at > own.at;
    const place = (old ? null : this.#fromHash()) ?? (unsent ? local : server);
    this.open(place?.sectionId ?? COVER, { blockId: place?.blockId });
    if (unsent) { this.unsent = local; this.#send(); }
  }
  #keep() {
    if (this.preview) return;
    this.unsent = { sectionId: this.sectionId, blockId: this.sectionId === COVER ? COVER : this.pager.blockId || this.sectionId, at: new Date().toISOString() };
    try { localStorage.setItem(this.key, JSON.stringify(this.unsent)); } catch { /* the account still has it */ }
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.#send(), SAVE_AFTER);
  }
  #send(leaving = false) {
    const place = this.unsent;
    if (!place) return;
    // A failure is not reported: the place is kept in this browser and sent with the next move or visit.
    api("/api/magazine/progress", { method: "PUT", keepalive: leaving, body: { issue: this.issue.id, ...place } }).then(() => { if (this.unsent === place) this.unsent = null; }, () => {});
  }

  #key(event) {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || this.settings.mode !== "pages" || document.querySelector("dialog[open]")) return;
    const by = event.key === " " ? (event.shiftKey ? -1 : 1) : event.shiftKey ? 0 : { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 }[event.key] ?? 0;
    // Arrows do nothing on a button or link, so they still turn the page; Space presses it.
    const busy = event.key === " " ? "button, a, input, select, textarea" : "input, select, textarea";
    if (!by || event.target.closest?.(busy) || this.#inTable(event.target) || this.#selecting()) return;
    event.preventDefault();
    this.turn(by);
  }
  // A table keeps keys and swipes only while it has something to scroll.
  #inTable(target) { const box = target.closest?.(".mag-table-box"); return Boolean(box) && (box.scrollWidth > box.clientWidth || box.scrollHeight > box.clientHeight); }
  #selecting() { return getSelection()?.isCollapsed === false; }
  #swipes() {
    let start = null;
    this.viewport.addEventListener("touchstart", (event) => { const [touch] = event.touches; start = event.touches.length === 1 && !this.#inTable(event.target) ? { x: touch.clientX, y: touch.clientY } : null; }, { passive: true });
    this.viewport.addEventListener("touchend", (event) => {
      if (!start || this.settings.mode !== "pages" || this.#selecting() || (globalThis.visualViewport?.scale ?? 1) > 1.05) return;
      const x = event.changedTouches[0].clientX - start.x, y = event.changedTouches[0].clientY - start.y;
      start = null;
      if (Math.abs(x) > 48 && Math.abs(x) > Math.abs(y) * 2) this.turn(x < 0 ? 1 : -1);
    }, { passive: true });
  }

  #contents() {
    const nav = el("nav"), list = (items) => { const node = el("ol"); node.append(...items.map((item) => { const row = el("li"); row.append(item); return row; })); return node; };
    nav.setAttribute("aria-label", "Contents");
    const own = this.sections.map(({ id, title, section }) => {
      const node = link(`#${id}`, "");
      node.append(title); if (section?.topicId) { node.append(" ", el("small", "", topicName(section.topicId))); node.setAttribute("aria-label", title); }
      if (id === this.sectionId) node.setAttribute("aria-current", "page");
      node.addEventListener("click", (event) => { event.preventDefault(); this.contentsPanel.close(); this.open(id, { history: "push" }); this.#keep(); this.viewport.focus({ preventScroll: true }); });
      return node;
    });
    const others = [...this.home.issues.filter((item) => item.id !== this.issue.id || !this.issue.revision).map((item) => link(`/magazine/${item.id}`, `${monthName(item.id)}: ${item.title}`)), ...this.home.drafts.filter((item) => item.id !== this.issue.id || this.issue.revision).map((item) => link(`/magazine/${item.id}?draft=1`, `${monthName(item.id)}: ${item.title} (draft)`))];
    nav.append(list(own), el("h3", "", "More"), list([link(`/magazine/${this.issue.id}/index${location.search}`, "Complete Index"), link("/", "Library")]), ...(others.length ? [el("h3", "", "Issues"), list(others)] : []));
    // The same switch as on the Weekly page.
    const publications = el("nav", "publication-switch"), here = link("/magazine", "Magazine");
    publications.setAttribute("aria-label", "Publications"); here.setAttribute("aria-current", "page");
    publications.append(link("/weekly", "Weekly"), here);
    this.contentsPanel.replaceChildren(publications, nav);
    this.contentsPanel.showModal();
  }

  #cite(refId, place) {
    const ref = this.issue.refs[refId], actions = el("div", "mag-card-actions");
    const inLibrary = () => link(`/#paper=${this.library[refId]}`, "In the library");
    const add = button("Add to library", "button ghost", async () => {
      add.disabled = true; add.textContent = "Adding…";
      try {
        const date = ref.dates[ref.status] || Object.values(ref.dates).find(Boolean) || "";
        const made = await api("/api/papers", { method: "POST", body: { title: ref.title, authors: ref.authors.join(" and "), arxiv: ref.arxiv, url: ref.url, doi: ref.doi, journal: ref.venue, year: date.slice(0, 4), type: ref.sourceType } });
        this.library[refId] = made.id;
        const node = inLibrary(); add.replaceWith(node); node.focus();
        toast("Added to the library");
      } catch (error) { add.disabled = false; add.textContent = "Add to library"; toast(error.status === 409 ? "This paper is already in the library." : error.message, true); }
    });
    actions.append(external(ref.url, "Open paper"), this.library[refId] ? inLibrary() : add);
    this.citePanel.replaceChildren(renderCitation(this.issue, refId, place, actions));
    this.citePanel.showModal();
  }
}

async function start() {
  const [, id = "", index] = /^\/magazine(?:\/(\d{4}-\d{2})(\/index)?)?\/?$/.exec(location.pathname) ?? [];
  let home;
  try { home = await api("/api/magazine"); } catch (error) { message("Magazine", error.status === 403 ? "The magazine is for lab members. Sign in with a member account." : error.message); return; }
  if (!id) {
    if (home.issues.length) { location.replace(`/magazine/${home.issues[0].id}${location.hash}`); return; }
    const drafts = el("ul");
    drafts.append(...home.drafts.map((item) => { const row = el("li"); row.append(link(`/magazine/${item.id}?draft=1`, `${monthName(item.id)}: ${item.title} (draft)`)); return row; }));
    message("Magazine", "No issue has been published yet.", ...(home.drafts.length ? [drafts] : []));
    return;
  }
  const query = new URLSearchParams(location.search), which = query.get("draft") === "1" ? "?draft=1" : query.has("revision") ? `?revision=${encodeURIComponent(query.get("revision"))}` : "";
  try {
    if (index) { const { showIndex } = await import("./magazine-index.js?v=1"); await showIndex({ main, id, which, home, api }); return; }
    const [{ issue, library }, session] = await Promise.all([api(`/api/magazine/${id}${which}`), api("/api/session")]);
    new Reader({ issue, library, home, accountId: session.identity.accountId, preview: Boolean(which) }).start();
  } catch (error) { message("Magazine", error.message); }
}
void start();

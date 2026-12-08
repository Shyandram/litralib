// Weekly papers: last week's new arXiv papers in the lab's topics, read as a short digest. One topic at a time:
// Terra's note on what moved (each claim cites its papers), the papers to read first, then every paper grouped
// by sub-task with filters, and the papers Terra set aside. Editor Pro and Admin set the search range here.
// Everything shown comes from arXiv or Terra, so it is written as text, never as markup.
import { applyTheme, watchTheme } from "./theme.js?v=2026-11-readray-1";
import { plainMath } from "./math-policy.js?v=0.31.0-math-3";
import { addToMap } from "./add-to-map.js?v=2";
import { installDialogMotion } from "./workspace-motion.js?v=4-shadow";
installDialogMotion();

const main = document.querySelector("#weekly-main");
const dialog = document.querySelector("#weekly-settings");
const toastNode = document.querySelector("#weekly-toast");
const el = (tag, cls = "", text = "") => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
};
const button = (text, cls, run) => { const node = el("button", cls, text); node.type = "button"; node.addEventListener("click", run); return node; };
const external = (href, text, cls = "") => { const node = el("a", cls, text); node.href = href; node.target = "_blank"; node.rel = "noopener noreferrer"; return node; };
const link = (href, text, cls = "") => { const node = el("a", cls, text); node.href = href; return node; };

applyTheme();
watchTheme();

let toastTimer = 0;
function toast(message, error = false) {
  clearTimeout(toastTimer);
  toastNode.textContent = message;
  toastNode.className = `toast show${error ? " error" : ""}`;
  toastTimer = setTimeout(() => { toastNode.className = "toast"; }, 3200);
}
async function api(path, options = {}) {
  const headers = new Headers(options.headers ?? {});
  let body = options.body;
  if (body && typeof body === "object") { headers.set("Content-Type", "application/json"); body = JSON.stringify(body); }
  const response = await fetch(path, { ...options, body, headers, credentials: "same-origin" });
  const payload = (response.headers.get("content-type") ?? "").includes("json") ? await response.json() : {};
  if (response.status === 401) { location.assign(`/#next=${encodeURIComponent("/weekly")}`); throw new Error("Sign in to continue."); }
  if (!response.ok) { const error = new Error(payload?.error?.message ?? `Request failed (${response.status})`); error.status = response.status; throw error; }
  return payload.data ?? payload;
}

const remember = (key, value) => { try { if (value === undefined) return localStorage.getItem(key); localStorage.setItem(key, value); } catch { return null; } return value; };
const day = (iso, options = { day: "numeric", month: "short" }) => new Date(iso).toLocaleDateString(undefined, { timeZone: "Asia/Taipei", ...options });
// "2–8 Nov 2026": the Taipei Monday to Sunday the issue covers.
function weekLabel(issue) {
  const start = new Date(issue.startsAt), last = new Date(Date.parse(issue.endsAt) - 1);
  const year = last.toLocaleDateString(undefined, { timeZone: "Asia/Taipei", year: "numeric" });
  return `${day(start)} – ${day(last)} ${year}`;
}
const authorsShort = (authors) => (authors.length > 3 ? `${authors.slice(0, 3).join(", ")} et al.` : authors.join(", "));
const SCORE_WORDS = { 5: "Excellent", 4: "Strong", 3: "Solid", 2: "Minor", 1: "Marginal" };

let data = null, topicId = remember("litralib-weekly-topic") || "", polling = 0;
// Members with research maps can put a paper from the week straight into one (after it is in the library).
let canMap = null;
const MAP_ROLES = ["admin", "editor", "editor-pro", "user", "user-pro"];

async function load(week = "") {
  canMap ??= await api("/api/session").then((session) => MAP_ROLES.includes(session?.identity?.role)).catch(() => false);
  main.setAttribute("aria-busy", "true");
  try {
    data = await api(`/api/weekly${week ? `?week=${encodeURIComponent(week)}` : ""}`);
  } catch (error) {
    main.replaceChildren(el("h1", "weekly-title", "Weekly papers"), el("p", "weekly-empty", error.status === 403 ? "Weekly papers are for lab members. Sign in with a member account." : error.message));
    main.setAttribute("aria-busy", "false");
    return;
  }
  render();
  main.setAttribute("aria-busy", "false");
  if (data.state.running) watchRun();
}

function render() {
  const { issue } = data;
  const head = el("header", "weekly-head");
  const titles = el("div", "weekly-titles");
  titles.append(el("p", "weekly-eyebrow", "Weekly papers"), el("h1", "weekly-title", issue ? `New papers: ${weekLabel(issue)}` : "Weekly papers"));
  if (issue) {
    const kept = issue.papers.filter((paper) => paper.topic !== "none").length;
    titles.append(el("p", "weekly-meta", `${kept} new ${kept === 1 ? "paper" : "papers"} on arXiv in ${issue.topics.length} ${issue.topics.length === 1 ? "topic" : "topics"} · sorted by ${issue.model || "Terra"} · prepared ${day(issue.generatedAt, { weekday: "short", day: "numeric", month: "short" })}`));
  }
  const tools = el("div", "weekly-tools");
  if (data.weeks.length > 1) {
    const label = el("label", "weekly-week");
    const select = el("select");
    for (const week of data.weeks) select.add(new Option(week === data.weeks[0] ? `${week} (latest)` : week, week, false, week === issue?.week));
    select.addEventListener("change", () => load(select.value));
    label.append(el("span", "", "Week"), select);
    tools.append(label);
  }
  if (data.collectionWeeks?.length) tools.append(button("All collected papers", "button ghost", () => openCollection(data.collectionWeeks[0])));
  if (data.canManage) tools.append(button("Search range", "button ghost", openSettings));
  head.append(titles, tools);
  const status = runStatus();
  const coverage = researchCoverage(issue?.researchUpdates?.sources);
  if (issue && !issue.complete) status.prepend(el("p", "weekly-incomplete", "Prepared before arXiv announced the whole week, so the last days may be missing. It is prepared again on Tuesday at noon (Taipei time)."));
  if (issue && !issue.complete) status.hidden = false;
  if (data.followup) {
    const { week, status: state } = data.followup;
    status.hidden = false;
    status.append(el("span", "", `Previous week follow-up · ${week}: ${state}`));
    if (data.collectionWeeks?.includes(week)) status.append(button("View collected papers", "button ghost", () => openCollection(week)));
    if (data.canManage && ["failed", "interrupted"].includes(state) && !data.state.running) {
      status.append(button("Retry follow-up", "button ghost", (event) => runNow(event, true, week)));
    }
  }
  if (!issue) {
    const empty = el("section", "weekly-empty-state");
    empty.append(el("h2", "", "No weekly digest yet"), el("p", "", `Terra sorts last week's new papers on ${data.topics.map((topic) => topic.name).join(", ")}. ${data.canManage ? "Start the first week with Prepare above; after that it runs every Tuesday at noon (Taipei time)." : "The first week appears once an Editor Pro or Admin prepares it; after that it comes every Tuesday at noon (Taipei time)."}`));
    main.replaceChildren(head, status, empty);
    return;
  }
  const sections = issue.topics;
  if (!sections.some((topic) => topic.id === topicId)) topicId = sections[0]?.id ?? "";
  const tabs = el("div", "weekly-tabs");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "Topic");
  const panel = el("section", "weekly-topic");
  panel.id = "weekly-topic-panel";
  panel.setAttribute("role", "tabpanel");
  for (const topic of sections) {
    const tab = button("", "weekly-tab", () => { topicId = topic.id; remember("litralib-weekly-topic", topic.id); render(); main.querySelector(`[data-topic="${CSS.escape(topic.id)}"]`)?.focus(); });
    tab.dataset.topic = topic.id;
    tab.id = `weekly-tab-${topic.id}`;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", panel.id);
    tab.setAttribute("aria-selected", String(topic.id === topicId));
    tab.tabIndex = topic.id === topicId ? 0 : -1;
    tab.append(el("span", "", topic.name), el("b", "", String(topic.count)));
    tabs.append(tab);
  }
  tabs.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const index = sections.findIndex((topic) => topic.id === topicId);
    const next = event.key === "Home" ? 0 : event.key === "End" ? sections.length - 1 : (index + (event.key === "ArrowLeft" ? -1 : 1) + sections.length) % sections.length;
    tabs.children[next].click();
  });
  panel.setAttribute("aria-labelledby", `weekly-tab-${topicId}`);
  panel.append(...topicView(issue, sections.find((topic) => topic.id === topicId)));
  main.replaceChildren(head, status, ...coverage, tabs, panel);
}

function researchCoverage(sources = []) {
  const unavailable = sources.filter(({ status }) => status === "unavailable");
  const cached = sources.filter(({ status }) => status === "cached");
  const notes = [];
  if (unavailable.length) notes.push(el("p", "weekly-incomplete", `Research feeds unavailable for this issue: ${unavailable.map(({ name }) => name).join(", ")}.`));
  if (cached.length) notes.push(el("p", "weekly-incomplete", `Using previously collected updates from: ${cached.map(({ name }) => name).join(", ")}.`));
  return notes;
}

function openCollection(initialWeek) {
  const dialog = el("dialog", "weekly-settings weekly-collection");
  dialog.setAttribute("aria-labelledby", "weekly-collection-title");
  const layout = el("div", "weekly-settings-form");
  const head = el("header", "weekly-settings-head");
  const title = el("h2", "", "All collected papers");
  title.id = "weekly-collection-title";
  head.append(title, button("Close", "button ghost", () => dialog.close()));
  const retry = button("Retry collection", "button ghost", async event => {
    if (await runNow(event, true, select.value)) dialog.close();
  });
  retry.hidden = true;
  head.append(retry);

  const filters = el("form", "weekly-filters");
  const weekLabel = el("label", "weekly-week", "Week");
  const select = el("select");
  for (const week of data.collectionWeeks) select.add(new Option(week, week, false, initialWeek === week));
  weekLabel.append(select);
  const search = el("input", "weekly-search");
  search.type = "search";
  search.placeholder = "Search collected papers";
  search.setAttribute("aria-label", "Search collected papers");
  const submit = el("button", "button ghost", "Search");
  submit.type = "submit";
  filters.append(weekLabel, search, submit);

  const notice = el("p", "weekly-meta");
  notice.setAttribute("role", "status");
  const list = el("ul", "weekly-list");
  const pages = el("div", "weekly-tools");
  layout.append(head, filters, notice, list, pages);
  dialog.append(layout);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();

  const pageSize = 30;
  let request = 0;
  async function show(offset = 0) {
    const current = ++request;
    notice.textContent = "Loading collected papers…";
    retry.hidden = true;
    list.replaceChildren();
    pages.replaceChildren();
    try {
      const params = new URLSearchParams({ week: select.value, q: search.value, offset, limit: pageSize });
      const { collection } = await api(`/api/weekly/collection?${params}`);
      if (request !== current || !dialog.open) return;
      const { count, total, papers, searches } = collection;
      retry.hidden = !data.canManage || !collection.canRetry || Boolean(data.state.running);
      const incomplete = searches.filter(item => item.status !== "complete");
      notice.textContent = `${total} of ${count} collected papers${incomplete.length ? ` · Partial results for ${incomplete.map(item => item.topicName).join(", ")}` : ""}`;
      for (const paper of papers) {
        const row = el("li", "weekly-row");
        row.dataset.arxiv = paper.arxiv;
        const heading = el("h3", "weekly-paper-title");
        heading.append(external(paper.url, plainMath(paper.title)));
        const matches = [...new Set(paper.matches.map(item => item.topicId))].map(id => searches.find(item => item.topicId === id)?.topicName || id).join(", ");
        row.append(heading, el("p", "weekly-byline", [authorsShort(paper.authors), day(paper.published), paper.journal, matches].filter(Boolean).join(" · ")));
        const actions = el("div", "weekly-actions");
        actions.append(external(paper.pdfUrl, "PDF", "weekly-link"));
        if (paper.libraryId) actions.append(link(`/#paper=${paper.libraryId}`, "In the library →", "weekly-in-library"));
        else actions.append(button("Add to library", "button ghost weekly-add", event => addToLibrary(paper, event.currentTarget)));
        row.append(actions);
        if (paper.abstract) {
          const abstract = el("details", "weekly-abstract");
          abstract.append(el("summary", "", "Abstract"), el("p", "", plainMath(paper.abstract)));
          row.append(abstract);
        }
        list.append(row);
      }
      if (offset) pages.append(button("Previous", "button ghost", () => show(Math.max(0, offset - pageSize))));
      if (offset + papers.length < total) pages.append(button("Next", "button ghost", () => show(offset + pageSize)));
    } catch (error) {
      if (request === current && dialog.open) notice.textContent = error.message;
    }
  }
  filters.addEventListener("submit", event => { event.preventDefault(); void show(); });
  select.addEventListener("change", () => { void show(); });
  void show();
}

// One topic: the note, the picks, every paper by sub-task, and what Terra set aside.
function topicView(issue, topic) {
  const papers = issue.papers.filter((paper) => paper.topic === topic.id)
    .sort((a, b) => b.score - a.score || b.published.localeCompare(a.published));
  const byId = new Map(papers.map((paper) => [paper.arxiv, paper]));
  const number = new Map(papers.map((paper, index) => [paper.arxiv, index + 1]));
  const out = [];
  if (!papers.length) {
    out.push(el("p", "weekly-empty", `No new ${topic.name.toLowerCase()} papers last week.`));
  }
  if (topic.summary.length) {
    const note = el("section", "weekly-note");
    note.append(el("h2", "weekly-section-title", "What moved this week"));
    const text = el("p", "weekly-note-text");
    for (const segment of topic.summary) {
      if (segment.text) text.append(segment.text);
      else if (byId.has(segment.ref)) {
        const cite = button(String(number.get(segment.ref)), "weekly-cite", () => reveal(segment.ref));
        cite.title = plainMath(byId.get(segment.ref).title);
        cite.setAttribute("aria-label", `Paper ${number.get(segment.ref)}: ${plainMath(byId.get(segment.ref).title)}`);
        text.append(cite);
      }
    }
    note.append(text, el("p", "weekly-note-source", `Written by ${issue.model || "Terra"} from the abstracts; check the papers before relying on it.`));
    out.push(note);
  }
  const picks = topic.picks.map((id) => byId.get(id)).filter(Boolean);
  if (picks.length) {
    const section = el("section", "weekly-picks");
    section.append(el("h2", "weekly-section-title", "Read first"));
    const grid = el("div", "weekly-pick-grid");
    for (const paper of picks) grid.append(paperCard(paper, number.get(paper.arxiv), true));
    section.append(grid);
    out.push(section);
  }
  if (issue.researchUpdates) out.push(researchUpdates(issue, topic, byId));
  // The rest of the topic's papers; the picks above are not repeated.
  const rest = papers.filter((paper) => !topic.picks.includes(paper.arxiv));
  if (rest.length) out.push(allPapers(topic, rest, number, picks.length > 0));
  const aside = issue.papers.filter((paper) => paper.topic === "none" && paper.matched.includes(topic.id));
  if (aside.length) {
    const details = el("details", "weekly-aside");
    details.append(el("summary", "", `Set aside by ${issue.model || "Terra"} (${aside.length})`), el("p", "weekly-help", "These matched a search phrase, but Terra judged them not really about this topic."));
    const list = el("ul", "weekly-aside-list");
    for (const paper of aside) { const item = el("li"); item.append(external(`https://arxiv.org/abs/${paper.arxiv}`, plainMath(paper.title))); list.append(item); }
    details.append(list);
    out.push(details);
  }
  return out;
}

function researchUpdates(issue, topic, papers) {
  const section = el("section", "weekly-updates");
  const heading = el("h2", "weekly-section-title", "Research updates");
  heading.id = "weekly-updates-heading";
  section.setAttribute("aria-labelledby", heading.id);
  section.append(heading);
  const items = issue.researchUpdates.items.filter((item) => item.topic === topic.id);
  if (!items.length) {
    section.append(el("p", "weekly-empty", "No matching updates in the configured feeds this week."));
    return section;
  }
  const list = el("ul", "weekly-update-list");
  for (const item of items) {
    const card = el("li", "weekly-row weekly-update");
    card.dataset.update = item.url;
    const title = el("h3", "weekly-paper-title");
    title.append(external(item.url, item.title));
    card.append(title, el("p", "weekly-byline", `${item.sources.join(" · ")} · ${day(item.published)}`));
    if (item.summary || item.excerpt) {
      const summary = el("p", "weekly-new");
      summary.append(el("strong", "weekly-update-label", item.summary ? `${issue.model || "Terra"} summary` : "Source excerpt"), item.summary || item.excerpt);
      card.append(summary);
    }
    const links = el("div", "weekly-actions");
    if (item.arxiv) {
      if (papers.has(item.arxiv)) links.append(button("Related paper", "weekly-link weekly-update-jump", () => reveal(item.arxiv)));
      else links.append(external(`https://arxiv.org/abs/${item.arxiv}`, "Related paper (arXiv)", "weekly-link"));
    }
    for (const { url, name } of item.relatedLinks ?? []) links.append(external(url, name, "weekly-link"));
    for (const [index, url] of item.discussions.entries()) {
      links.append(external(url, item.discussions.length > 1 ? `Discussion ${index + 1}` : "Discussion", "weekly-link"));
    }
    if (links.childElementCount) card.append(links);
    list.append(card);
  }
  section.append(list);
  return section;
}

function revealUpdate(item) {
  if (topicId !== item.topic) {
    topicId = item.topic;
    remember("litralib-weekly-topic", topicId);
    render();
  }
  const title = main.querySelector(`[data-update="${CSS.escape(item.url)}"] .weekly-paper-title a`);
  title?.focus({ preventScroll: true });
  title?.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

function allPapers(topic, papers, number, afterPicks) {
  const section = el("section", "weekly-all");
  const count = `${papers.length} ${papers.length === 1 ? "paper" : "papers"}`;
  section.append(el("h2", "weekly-section-title", afterPicks ? (papers.length === 1 ? "One more paper" : `${papers.length} more papers`) : `All ${count}`));
  const filters = el("div", "weekly-filters");
  const chips = el("div", "weekly-chips");
  chips.setAttribute("role", "group");
  chips.setAttribute("aria-label", "Sub-task");
  const counts = new Map();
  for (const paper of papers) counts.set(paper.subtask, (counts.get(paper.subtask) || 0) + 1);
  const subtasks = [...counts.keys()].sort((a, b) => (a === "Other") - (b === "Other") || counts.get(b) - counts.get(a));
  let chosen = "", words = "";
  const chip = (label, value, count) => {
    const node = button("", "weekly-chip", () => { chosen = value; draw(); });
    node.dataset.value = value;
    node.append(el("span", "", label), el("b", "", String(count)));
    return node;
  };
  chips.append(chip("All", "", papers.length), ...subtasks.map((name) => chip(name, name, counts.get(name))));
  const search = el("input", "weekly-search");
  search.type = "search";
  search.placeholder = "Filter by words";
  search.setAttribute("aria-label", "Filter papers by words");
  search.addEventListener("input", () => { words = search.value.trim().toLowerCase(); draw(); });
  filters.append(chips, search);
  const list = el("ol", "weekly-list");
  list.setAttribute("aria-label", `${topic.name} papers`);
  const shown = el("p", "weekly-shown");
  shown.setAttribute("role", "status");
  function draw() {
    for (const node of chips.children) node.setAttribute("aria-pressed", String(node.dataset.value === chosen));
    const visible = papers.filter((paper) => (!chosen || paper.subtask === chosen) && (!words || `${paper.title} ${paper.abstract} ${paper.authors.join(" ")}`.toLowerCase().includes(words)));
    list.replaceChildren(...visible.map((paper) => paperCard(paper, number.get(paper.arxiv), false)));
    shown.textContent = visible.length === papers.length ? "" : `Showing ${visible.length} of ${papers.length}`;
  }
  draw();
  section.append(filters, shown, list);
  return section;
}

function paperCard(paper, n, pick) {
  const card = el(pick ? "article" : "li", pick ? "weekly-card" : "weekly-row");
  card.dataset.arxiv = paper.arxiv;
  const top = el("div", "weekly-card-top");
  top.append(el("span", "weekly-number", String(n)), el("span", "weekly-subtask", paper.sorted ? paper.subtask : "Not sorted"));
  if (paper.sorted && paper.score) {
    const score = el("span", `weekly-score weekly-score-${paper.score}`, SCORE_WORDS[paper.score]);
    score.title = `Terra rates it ${paper.score} of 5 for this topic`;
    top.append(score);
  }
  const title = el(pick ? "h3" : "h3", "weekly-paper-title");
  title.append(external(`https://arxiv.org/abs/${paper.arxiv}`, plainMath(paper.title)));
  card.append(top, title, el("p", "weekly-byline", `${authorsShort(paper.authors)} · ${day(paper.published)} · arXiv ${paper.arxiv}`));
  if (paper.whatsNew) card.append(el("p", "weekly-new", paper.whatsNew));
  if (pick && paper.why) card.append(el("p", "weekly-why", paper.why));
  if (paper.near?.length) {
    const near = el("p", "weekly-near");
    near.append(el("span", "", "Close to "));
    paper.near.slice(0, 2).forEach((item, index) => { if (index) near.append(", "); near.append(link(`/#paper=${item.id}`, plainMath(item.title))); });
    if (paper.near.length > 2) near.append(` and ${paper.near.length - 2} more`);
    near.append(" in the library");
    card.append(near);
  }
  const actions = el("div", "weekly-actions");
  if (paper.libraryId) actions.append(link(`/#paper=${paper.libraryId}`, "In the library →", "weekly-in-library"), ...mapButton(paper));
  else actions.append(button("Add to library", "button ghost weekly-add", (event) => addToLibrary(paper, event.currentTarget)));
  actions.append(external(`https://arxiv.org/pdf/${paper.arxiv}`, "PDF", "weekly-link"));
  const updates = data.issue?.researchUpdates?.items.filter((item) => item.arxiv === paper.arxiv) ?? [];
  if (updates.length) actions.append(button(`${updates.length} research ${updates.length === 1 ? "update" : "updates"}`, "weekly-link weekly-update-jump", () => revealUpdate(updates[0])));
  const abstract = el("details", "weekly-abstract");
  abstract.append(el("summary", "", "Abstract"), el("p", "", plainMath(paper.abstract)));
  card.append(actions, abstract);
  return card;
}

// "Add to map" for a paper already in the library: the shared chooser (which map, under which point) opens under the
// card's actions. [] for accounts without research maps.
function mapButton(paper) {
  if (!canMap || !paper.libraryId) return [];
  let panel = null, chooser = null;
  const close = () => { chooser?.destroy(); chooser = null; panel?.remove(); panel = null; add.setAttribute("aria-expanded", "false"); add.focus(); };
  const add = button("Add to map", "button ghost weekly-map", () => {
    if (panel) { close(); return; }
    panel = el("section", "map-chooser-panel weekly-add-map");
    panel.setAttribute("aria-label", "Add to map");
    const body = el("div", "paper-notes-chooser");
    panel.append(body);
    add.closest(".weekly-actions").after(panel);
    add.setAttribute("aria-expanded", "true");
    chooser = addToMap(body, { api, paperId: paper.libraryId, toast: (message) => toast(message), help: "The paper joins the map's papers. Under a point, it is filed as evidence for it.", onClose: close });
  });
  add.setAttribute("aria-expanded", "false");
  return [add];
}

async function addToLibrary(paper, control) {
  control.disabled = true;
  control.textContent = "Adding…";
  try {
    const year = new Date(paper.published).getUTCFullYear();
    const created = await api("/api/papers", { method: "POST", body: { title: paper.title, authors: paper.authors.join(" and "), abstract: paper.abstract, arxiv: paper.arxiv, url: paper.url || `https://arxiv.org/abs/${paper.arxiv}`, doi: paper.doi, journal: paper.journal, year: String(year), type: "preprint" } });
    paper.libraryId = created.id;
    for (const node of document.querySelectorAll(`[data-arxiv="${CSS.escape(paper.arxiv)}"] .weekly-add`)) node.replaceWith(link(`/#paper=${created.id}`, "In the library →", "weekly-in-library"), ...mapButton(paper));
    toast("Added to the library");
  } catch (error) {
    control.disabled = false;
    control.textContent = "Add to library";
    toast(error.status === 409 ? "This paper is already in the library." : error.message, true);
  }
}

// A citation in the note: show the paper in the full list (clearing filters) and mark it for a moment.
function reveal(arxiv) {
  let target = main.querySelector(`[data-arxiv="${CSS.escape(arxiv)}"]`);
  if (!target) {
    main.querySelector('.weekly-chip[data-value=""]')?.click();
    const search = main.querySelector(".weekly-search");
    if (search?.value) { search.value = ""; search.dispatchEvent(new Event("input")); }
    target = main.querySelector(`[data-arxiv="${CSS.escape(arxiv)}"]`);
  }
  if (!target) return;
  target.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  target.classList.add("weekly-focus");
  target.querySelector(".weekly-paper-title a")?.focus({ preventScroll: true });
  setTimeout(() => target.classList.remove("weekly-focus"), 2400);
}

// Managers see the run state and can prepare last week now.
function runStatus() {
  const box = el("div", "weekly-status");
  box.setAttribute("role", "status");
  const { state } = data;
  if (state.running) {
    const progress = state.progress;
    box.append(el("span", "weekly-spinner"), `Preparing ${state.week}: ${progress.step}${progress.total ? ` (${progress.done} of ${progress.total})` : ""}…`);
    return box;
  }
  if (!data.canManage) { box.hidden = true; return box; }
  const last = state.lastRun;
  if (last && last.status !== "completed") box.append(el("span", "weekly-error", `The last run (${last.week}) ${last.status === "interrupted" ? "was interrupted" : "failed"}: ${last.error || "no details"}`), " ");
  if (last?.tokens) box.append(el("span", "weekly-help", `Last run: ${last.tokens.totalTokens.toLocaleString()} tokens · ${last.tokens.input.toLocaleString()} input · ${last.tokens.output.toLocaleString()} output`));
  const again = data.weeks.includes(state.next);
  const run = button(again ? `Prepare ${state.next} again` : `Prepare ${state.next} now`, "button ghost weekly-run", (event) => runNow(event, again));
  box.append(run);
  box.append(el("span", "weekly-help", "Uses the server’s Terra to sort papers and summarize research updates."));
  return box;
}
async function runNow(event, again, week = "") {
  const control = event.currentTarget;
  if (again && !confirm(`Prepare ${week || data.state.next} again? Papers already in it stay; new ones are added and the notes are written again.`)) return;
  control.disabled = true;
  try {
    data.state = await api("/api/weekly/run", { method: "POST", body: week ? { week } : {} });
    render();
    watchRun();
    return true;
  } catch (error) { control.disabled = false; toast(error.message, true); return false; }
}
function watchRun() {
  clearInterval(polling);
  polling = setInterval(async () => {
    try {
      const state = await api("/api/weekly/state");
      if (state.running) { data.state = state; const old = main.querySelector(".weekly-status"); old?.replaceWith(runStatus()); return; }
      clearInterval(polling);
      await load();
      toast(state.lastRun?.status === "completed" ? "The weekly papers are ready" : "The weekly run did not finish", state.lastRun?.status !== "completed");
    } catch { /* keep polling */ }
  }, 4000);
}

// Search range: topics, their arXiv categories, phrases to include and exclude, and sub-tasks.
async function openSettings() {
  let settings;
  try { settings = await api("/api/weekly/settings"); } catch (error) { toast(error.message, true); return; }
  let topics = structuredClone(settings.topics);
  const sources = structuredClone(settings.sources ?? []);
  const lines = (items) => items.join("\n");
  const split = (value) => value.split(/[\n,]/).map((item) => item.trim()).filter(Boolean);
  function draw(message = "") {
    const form = el("form", "weekly-settings-form");
    form.method = "dialog";
    const head = el("div", "weekly-settings-head");
    const title = el("h2", "", "Weekly search range");
    title.id = "weekly-settings-title";
    head.append(title, button("Close", "button ghost", () => dialog.close()));
    form.append(head, el("p", "weekly-help", `arXiv is searched for each topic's phrases in titles and abstracts, within its categories. Changes apply from the next run.${settings.updatedAt ? ` Last changed by ${settings.updatedBy || "an editor"} on ${day(settings.updatedAt, { day: "numeric", month: "short", year: "numeric" })}.` : ""}`));
    topics.forEach((topic, index) => {
      const set = el("fieldset", "weekly-topic-fields");
      set.append(el("legend", "", topic.name || `Topic ${index + 1}`));
      const field = (label, value, key, multiline, hint) => {
        const wrap = el("label", "weekly-field");
        const input = el(multiline ? "textarea" : "input");
        if (multiline) input.rows = Math.min(6, Math.max(2, (value.match(/\n/g)?.length ?? 0) + 1));
        input.value = value;
        input.name = `${key}-${index}`;
        input.addEventListener("input", () => { topics[index][key] = key === "name" ? input.value : split(input.value); if (key === "name") set.querySelector("legend").textContent = input.value || `Topic ${index + 1}`; });
        wrap.append(el("span", "", label), input);
        if (hint) wrap.append(el("small", "", hint));
        return wrap;
      };
      set.append(
        field("Name", topic.name, "name", false),
        field("arXiv categories", topic.categories.join(", "), "categories", false, "Comma separated, for example cs.CV, eess.IV"),
        field("Search phrases", lines(topic.include), "include", true, `One per line, up to ${settings.limits.include}`),
        field("Leave out papers with", lines(topic.exclude), "exclude", true, "Optional, one per line"),
        field("Sub-tasks", lines(topic.subtasks), "subtasks", true, `Terra files each paper under one of these, or Other (up to ${settings.limits.subtasks})`),
      );
      if (topics.length > 1) set.append(button("Remove topic", "button ghost weekly-remove", () => { topics.splice(index, 1); draw(); }));
      form.append(set);
    });
    const feeds = el("section", "weekly-feed-fields");
    const feedsTitle = el("h3", "", "Research update sources");
    feedsTitle.id = "weekly-feeds-title";
    feeds.setAttribute("aria-labelledby", feedsTitle.id);
    feeds.append(feedsTitle, el("p", "weekly-help", "Subscribe to public HTTPS feeds from labs, blogs or communities, or add a GitHub repository to follow its releases. The same topic phrases apply."));
    sources.forEach((source, index) => {
      const set = el("fieldset", "weekly-source-fields");
      const legend = el("legend", "", source.name || `Source ${index + 1}`);
      const field = (label, key, input) => {
        const wrap = el("label", "weekly-field");
        input.name = `source-${key}-${index}`;
        input.value = source[key];
        input.addEventListener("input", () => {
          source[key] = input.value;
          if (key === "name") legend.textContent = input.value || `Source ${index + 1}`;
        });
        wrap.append(el("span", "", label), input);
        return wrap;
      };
      const kind = el("select");
      kind.add(new Option("RSS / Atom", "feed"));
      kind.add(new Option("GitHub releases", "github"));
      const name = el("input");
      name.maxLength = 60;
      name.required = true;
      const url = el("input");
      url.type = "url";
      url.maxLength = 2048;
      url.required = true;
      set.append(legend, field("Source name", "name", name), field("Type", "type", kind), field("Feed or repository URL", "url", url),
        button("Remove source", "button ghost weekly-remove", () => { sources.splice(index, 1); draw(); }));
      feeds.append(set);
    });
    if (sources.length < settings.limits.sources) {
      feeds.append(button("Add source", "button ghost", () => {
        sources.push({ type: "feed", name: "", url: "" });
        draw();
        dialog.querySelector(`[name="source-name-${sources.length - 1}"]`)?.focus();
      }));
    }
    form.append(feeds);
    const actions = el("div", "weekly-settings-actions");
    const save = el("button", "button primary", "Save");
    save.type = "submit";
    if (topics.length < settings.limits.topics) actions.append(button("Add topic", "button ghost", () => { topics.push({ name: "", categories: ["cs.CV"], include: [], exclude: [], subtasks: [] }); draw(); dialog.querySelector(`[name="name-${topics.length - 1}"]`)?.focus(); }));
    actions.append(button("Restore default topics", "button ghost", () => { topics = structuredClone(settings.defaults); draw(); }), save);
    const status = el("p", "weekly-settings-status", message);
    status.setAttribute("role", "status");
    form.append(actions, status);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      save.disabled = true;
      status.textContent = "Saving…";
      try {
        settings = await api("/api/weekly/settings", { method: "PUT", body: { topics, sources } });
        topics = structuredClone(settings.topics);
        dialog.close();
        toast("Search range saved. It applies from the next run.");
        await load(data.issue?.week === data.weeks[0] ? "" : data.issue?.week ?? "");
      } catch (error) { save.disabled = false; status.textContent = error.message; }
    });
    dialog.replaceChildren(form);
  }
  draw();
  dialog.showModal();
}

load();

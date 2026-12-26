import { fieldSurvey, surveyModes } from "./field-survey.js?v=3";
import { applyTheme, watchTheme } from "./theme.js";
import { createProjectNotesViews } from "./project-notes-view.js?v=2";
import { paperReferencesPanel } from "./paper-references.js?v=2";
import { createProjectAgentView } from "./project-agent-view.js?v=6";
import { splitPreview } from "./split-preview.js?v=1";
import { authorReviewPanel } from "./project-author-review.js?v=1";

const byId = id => document.getElementById(id);
const workspace = byId("project-workspace"), viewPicker = byId("project-view");
const areaHome = byId("project-areas");
const viewContent = byId("project-view-content"), message = byId("project-message"), tree = byId("project-tree");
const includeSubtopics = byId("include-subtopics"), topicDialog = byId("topic-editor"), manualDialog = byId("manual-paper-editor");
const paperPreview = byId("project-preview"), preview = splitPreview(byId("project-preview-divider"));
const STATUS = { candidate: "Candidate", "needs-full-text": "Needs full text", included: "Included", excluded: "Excluded" };
const SOURCES = { project: "This project", library: "Library", weekly: "Weekly papers", online: "Online indexes", arxiv: "arXiv titles" };
const PUBLICATION_TYPES = [["", "Any publication type"], ["article", "Journal article"], ["inproceedings", "Conference paper"],
  ["preprint", "Preprint"], ["book", "Book"], ["incollection", "Book chapter"], ["phdthesis", "Doctoral thesis"],
  ["mastersthesis", "Master’s thesis"], ["misc", "Other or unknown"]];
const COMPARISON = { methods: "Methods", datasets: "Datasets", results: "Results", limitations: "Limitations" };
const LABEL_TYPES = { method: "Method", task: "Task", dataset: "Dataset", role: "Role", custom: "Custom" };
const views = new Map(), expanded = new Set();
const PAGE_SIZE = 20;
const surveyStart = byId("survey-start");
const initialMode = new URLSearchParams(location.search).get("survey");
let surveyEntry = Object.hasOwn(surveyModes, initialMode);
const publicViews = new Set(["survey", "overview", "papers", "authors"]);
const narrowWorkspace = matchMedia("(max-width: 720px)");
let project, topic, currentRequest = 0, editor, agent, weeklyTopics = [], previewTrigger, previewScroll = 0;
const canEdit = () => project?.canEdit === true;

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function button(label, action, className = "button ghost") {
  const element = node("button", label, className);
  element.type = "button";
  element.addEventListener("click", action);
  return element;
}

function link(label, url, className = "button ghost") {
  let target;
  try { target = new URL(url, location.href); } catch { return node("span", label); }
  if (!["http:", "https:"].includes(target.protocol)) return node("span", label);
  const element = node("a", label, className);
  element.href = target;
  if (element.origin !== location.origin) { element.target = "_blank"; element.rel = "noopener noreferrer"; }
  return element;
}

function input(label, control) {
  const wrapper = node("label", label);
  control.setAttribute("aria-label", label.trim());
  wrapper.append(control);
  return wrapper;
}

function options(select, choices) {
  select.replaceChildren(...choices.map(([value, label]) => new Option(label, value)));
}

async function api(endpoint, { method = "GET", body } = {}) {
  const response = await fetch(endpoint, { method, ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  if (response.status === 401) window.location.assign(`/#next=${encodeURIComponent(location.pathname + location.search)}`);
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error?.message || "Something went wrong.");
  return payload.data;
}

const projectBase = () => `/api/projects/${project.id}`;
const topicBase = () => `${projectBase()}/topics/${topic.id}`;
const currentState = () => views.get(topic.id);
const notesViews = createProjectNotesViews({ api, node, button, input, link, options });
const openAgent = createProjectAgentView({ api, node, input, link, closeAfterApply: async result => {
  await refreshProjects(result.project.id, result.topicId ?? topic?.id);
  if (result.accepted.milestones !== undefined) {
    setView(currentState().view === "survey" ? "survey" : "overview");
    showMessage(`${result.accepted.milestones} survey milestones saved.`);
  } else showMessage(`${result.accepted.branches} subtopics, ${result.accepted.candidates} candidates and ${result.accepted.labels} labels applied.`);
} });

function showMessage(value = "") { message.textContent = value; }

async function perform(operation) {
  showMessage();
  try { await operation(); } catch (error) { showMessage(error.message); }
}

function showTree(open) {
  tree.hidden = !open;
  byId("toggle-topic-tree").setAttribute("aria-expanded", String(open));
}

function pathFor(selected) {
  const byTopic = new Map(project.topics.map(item => [item.id, item]));
  const path = [];
  for (let item = selected; item; item = byTopic.get(item.parentId)) path.unshift(item);
  return path;
}

function renderTree() {
  const children = new Map();
  for (const item of project.topics) {
    if (!children.has(item.parentId)) children.set(item.parentId, []);
    children.get(item.parentId).push(item);
  }
  function branch(parentId) {
    const list = node("ul");
    for (const item of children.get(parentId) ?? []) {
      const row = node("li"), controls = node("div", "", "project-tree-row");
      const hasChildren = children.has(item.id);
      const open = expanded.has(item.id);
      if (hasChildren) {
        const toggle = button(open ? "▾" : "▸", () => {
          if (expanded.has(item.id)) expanded.delete(item.id);
          else expanded.add(item.id);
          renderTree();
          tree.querySelector(`[data-expand="${item.id}"]`)?.focus();
        }, "topic-text");
        toggle.dataset.expand = item.id;
        toggle.setAttribute("aria-label", `${open ? "Collapse" : "Expand"} ${item.title}`);
        toggle.setAttribute("aria-expanded", String(open));
        controls.append(toggle);
      }
      const select = button(item.title, () => selectTopic(item.id), "topic-text");
      if (item.id === topic.id) select.setAttribute("aria-current", "true");
      controls.append(select);
      row.append(controls);
      if (open && hasChildren) row.append(branch(item.id));
      list.append(row);
    }
    return list;
  }
  tree.replaceChildren(...(canEdit() ? [button("New subtopic", () => editTopic("new-subtopic"), "topic-text")] : []), branch(null));
}

function selectTopic(topicId, { view, focus = true, load = true } = {}) {
  topic = project.topics.find(item => item.id === topicId) ?? project.topics.find(item => item.id === project.rootId);
  const hasChildren = project.topics.some(item => item.parentId === topic.id);
  if (!views.has(topic.id)) views.set(topic.id, { view: hasChildren || (topic.id === project.rootId && !topic.question) ? "overview" : "papers", descendants: hasChildren,
    completeness: "", status: "", sort: "relevance", group: "branches", kind: "", fromYear: "", toYear: "", q: "", offset: 0, authorOffset: 0, authorQuery: "", pending: new Map(), agentSelected: new Set(), enrichSelected: new Set() });
  if (view) currentState().view = view;
  if (surveyEntry && !workspace.hidden) {
    currentState().surveyMode = initialMode;
    currentState().view = "survey";
    surveyEntry = false;
  }
  if (!canEdit() && !publicViews.has(currentState().view)) currentState().view = "papers";
  viewPicker.value = currentState().view;
  includeSubtopics.checked = currentState().descendants;
  const title = byId("project-title"), question = byId("project-question");
  title.textContent = topic.title;
  title.tabIndex = -1;
  question.textContent = topic.question;
  question.hidden = !topic.question;
  byId("topic-visibility").textContent = topic.visibility === "public" ? "Public topic" : "Private topic";
  byId("edit-topic").hidden = !canEdit();
  const path = pathFor(topic), breadcrumb = byId("project-path");
  breadcrumb.replaceChildren(...path.flatMap((item, index) => {
    if (item.id === topic.id) {
      const current = node("span", item.title);
      current.setAttribute("aria-current", "page");
      return index ? [node("span", "/"), current] : [current];
    }
    expanded.add(item.id);
    const entry = button(item.title, () => selectTopic(item.id), "");
    return index ? [node("span", "/"), entry] : [entry];
  }));
  syncTopicUrl();
  renderTree();
  if (narrowWorkspace.matches) showTree(false);
  if (focus) title.focus();
  if (load) void loadView();
}

async function selectProject(id, topicId) {
  if (!id) {
    currentRequest++;
    closePaperPreview();
    workspace.hidden = true;
    areaHome.hidden = false;
    byId("research-home").hidden = true;
    surveyStart.hidden = !surveyEntry;
    byId("survey-home").hidden = surveyEntry;
    byId("survey-home").parentElement.hidden = surveyEntry;
    history.replaceState(null, "", surveyEntry ? "/projects?survey=intro" : "/projects");
    return;
  }
  const opened = await api(`/api/projects/${id}${topicId ? `?${new URLSearchParams({ topic: topicId })}` : ""}`);
  if (workspace.hidden || project?.id !== opened.id) showTree(!narrowWorkspace.matches);
  project = opened;
  for (const option of viewPicker.options) option.hidden = option.disabled = !canEdit() && !publicViews.has(option.value);
  byId("survey-home").parentElement.hidden = false;
  byId("survey-home").hidden = false;
  byId("research-home").hidden = false;
  areaHome.hidden = true;
  workspace.hidden = false;
  selectTopic(topicId ?? project.rootId, { focus: false });
}

async function refreshProjects(id, topicId) {
  renderTopicCatalog(await api("/api/projects/topics"));
  await selectProject(id, topicId);
}

function renderTopicCatalog(groups) {
  const existing = byId("survey-existing");
  existing.replaceChildren();
  if (surveyEntry) {
    for (const visibility of ["private", "public"]) {
      for (const item of groups[visibility]) {
        const entry = link(item.title, `/projects/${item.projectId}?topic=${item.id}&survey=intro`, "topic-text");
        entry.append(node("small", visibility));
        existing.append(entry);
      }
    }
    if (!existing.childElementCount) existing.append(node("p", "Your saved topics will appear here."));
  }
  const sections = [];
  for (const visibility of ["public", "private"]) {
    const section = node("section");
    section.append(node("h2", visibility === "public" ? "Public topics" : "Private topics"));
    const children = new Map();
    for (const item of groups[visibility]) {
      if (!children.has(item.parentId)) children.set(item.parentId, []);
      children.get(item.parentId).push(item);
    }
    function branch(parent) {
      const list = node("ul", "", "research-topic-tree");
      for (const item of children.get(parent) ?? []) {
        const row = node("li"), params = new URLSearchParams({ topic: item.id });
        if (item.hasSurvey) params.set("survey", "intro");
        const title = link(item.title, `/projects/${item.projectId}?${params}`, "topic-text");
        row.append(title);
        if (children.has(item.id)) {
          const nested = branch(item.id);
          nested.hidden = true;
          const toggle = button("▸", () => {
            nested.hidden = !nested.hidden;
            toggle.textContent = nested.hidden ? "▸" : "▾";
            toggle.setAttribute("aria-expanded", String(!nested.hidden));
          }, "topic-text");
          toggle.setAttribute("aria-label", `Subtopics of ${item.title}`);
          toggle.setAttribute("aria-expanded", "false");
          row.prepend(toggle);
          row.append(nested);
        }
        list.append(row);
      }
      return list;
    }
    section.append(children.size ? branch(null) : node("p", `No ${visibility} topics yet.`, "discovery-muted"));
    sections.push(section);
  }
  byId("research-topic-catalog").replaceChildren(...sections);
}

function renderAreas() {
  const groups = new Map();
  for (const [index, area] of weeklyTopics.entries()) {
    let group = groups.get(area.group);
    if (!group) {
      const section = node("section", "", "project-area-group");
      const menu = node("div", "", "topic-strip");
      section.append(node("h3", area.group), menu);
      group = { section, menu, close: null };
      groups.set(area.group, group);
    }
    const body = node("div", "", "project-area-body");
    body.id = `area-panel-${index}`;
    body.hidden = true;
    const status = node("p", "", "discovery-muted"), results = node("div");
    const subtopics = node("div", "", "topic-strip"), questions = node("div", "", "topic-strip");
    const endpoint = `/api/projects/areas/${encodeURIComponent(area.id)}`;
    let generation = 0, selected = "", focus = null;
    const trigger = button(area.name, () => {
      const opening = body.hidden;
      group.close?.();
      if (!opening) return;
      trigger.setAttribute("aria-expanded", "true");
      body.hidden = false;
      group.close = () => {
        trigger.setAttribute("aria-expanded", "false");
        body.hidden = true;
        generation++;
        group.close = null;
      };
      void readPapers();
    }, "topic-text");
    trigger.setAttribute("aria-controls", body.id);
    trigger.setAttribute("aria-expanded", "false");
    group.menu.append(trigger);
    group.section.append(body);

    function choice(strip, label, action, active = false) {
      const control = button(label, () => {
        for (const other of strip.children) other.setAttribute("aria-pressed", String(other === control));
        action();
        void readPapers();
      }, "topic-text");
      control.setAttribute("aria-pressed", String(active));
      strip.append(control);
    }
    function selectBranch(branch) {
      selected = branch?.title ?? "";
      focus = null;
      questions.replaceChildren();
      if (branch?.questions.length) {
        choice(questions, "All questions", () => { focus = null; }, true);
        for (const question of branch.questions) {
          choice(questions, question.title, () => { focus = question; });
        }
      }
    }
    choice(subtopics, "All subtopics", () => selectBranch(null), true);
    for (const branch of area.branches) choice(subtopics, branch.title, () => selectBranch(branch));
    const create = button("Open private topic", async () => {
      create.disabled = true;
      await perform(async () => {
        const created = await api(endpoint, { method: "POST" });
        const children = created.topics.find(item => item.parentId === created.rootId && item.title === selected);
        const specific = focus && created.topics.find(item => item.parentId === children?.id && item.title === focus.title);
        await refreshProjects(created.id, specific?.id ?? children?.id ?? created.rootId);
      });
      create.disabled = false;
    }, "topic-text");
    status.setAttribute("role", "status");
    const survey = button("Survey this area", () => {
      const url = new URL("/projects", location.origin);
      url.searchParams.set("survey", "intro");
      url.searchParams.set("field", focus?.title || selected || area.name);
      location.assign(url);
    }, "topic-text");
    const actions = node("div", "", "topic-strip area-actions");
    actions.append(survey, create);
    body.append(subtopics, questions, actions, status, results);

    function paperList(label, source) {
      const block = node("section"), list = node("ol", "", "project-list project-area-papers");
      block.append(node("h2", label));
      if (!source.total) {
        block.append(node("p", "No matching papers in this selection.", "discovery-muted"));
        return block;
      }
      const coverage = source.weeks?.length ? source.weeks.at(0) === source.weeks.at(-1) ? source.weeks[0]
        : `${source.weeks.at(-1)} to ${source.weeks[0]}` : "";
      block.append(node("p", [`${source.papers.length} of ${source.total} papers`, coverage].filter(Boolean).join(" · "), "discovery-muted"));
      for (const paper of source.papers) {
        const row = node("li"), title = node("a", paper.title);
        title.href = paper.id ? `/paper/${paper.id}` : paper.url;
        if (!paper.id) { title.target = "_blank"; title.rel = "noopener noreferrer"; }
        row.append(title, node("p", [paper.year || paper.week, paper.subtopic].filter(Boolean).join(" · "), "discovery-muted"));
        list.append(row);
      }
      block.append(list);
      return block;
    }

    async function readPapers() {
      const active = ++generation;
      results.replaceChildren();
      status.textContent = "Loading papers…";
      try {
        const params = new URLSearchParams({ subtopic: selected });
        if (focus) params.set("question", focus.id);
        const data = await api(`${endpoint}?${params}`);
        if (active !== generation) return;
        status.textContent = "";
        const path = [area.group, area.name, selected, focus?.title].filter(Boolean).join(" / ");
        results.replaceChildren(node("p", path, "discovery-muted"), ...(focus ? [node("p", focus.question)] : []),
          paperList("Library papers", data.library), paperList("Recent Weekly Papers", data.weekly));
      } catch (error) {
        if (active === generation) status.textContent = error.message;
      }
    }
  }
  byId("project-areas-list").replaceChildren(...Array.from(groups.values(), group => group.section));
}

function editTopic(mode) {
  const form = topicDialog.querySelector("form");
  form.reset();
  form.querySelector(".form-error").textContent = "";
  editor = mode;
  byId("topic-editor-title").textContent = ({ "new-project": "New root topic", "new-subtopic": "New subtopic", edit: "Edit research topic" })[mode];
  if (mode === "edit") {
    for (const key of ["title", "question", "query"]) form.elements[key].value = topic[key] ?? "";
    form.elements.visibility.value = topic.visibility ?? "private";
    for (const [key, value] of Object.entries(topic.scope)) form.elements[key].value = value ?? "";
  }
  const mapped = mode === "edit" ? topic.weeklyTopicIds ?? [] : [];
  const entries = [...weeklyTopics, ...mapped.filter(id => !weeklyTopics.some(item => item.id === id)).map(id => ({ id, name: id }))];
  byId("topic-weekly-options").replaceChildren(...entries.map(item => {
    const option = node("input");
    option.type = "checkbox";
    option.name = "weeklyTopics";
    option.value = item.id;
    option.checked = mapped.includes(item.id);
    return input(item.name, option);
  }));
  const movable = mode === "edit" && topic.id !== project.rootId;
  byId("topic-parent").hidden = !movable;
  if (movable) {
    options(form.elements.parentId, project.topics.filter(item => !pathFor(item).some(parent => parent.id === topic.id))
      .map(item => [item.id, pathFor(item).map(parent => parent.title).join(" / ")]));
    form.elements.parentId.value = topic.parentId;
  }
  topicDialog.showModal();
}

topicDialog.querySelector("form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget, fields = Object.fromEntries(new FormData(form));
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  form.querySelector(".form-error").textContent = "";
  try {
    const scope = Object.fromEntries(["fromYear", "toYear", "population", "methods", "exclusions"].filter(key => fields[key]).map(key => [key, fields[key]]));
    const body = { title: fields.title, question: fields.question, query: fields.query, visibility: fields.visibility, scope, weeklyTopicIds: new FormData(form).getAll("weeklyTopics") };
    if (editor === "new-project") {
      const created = await api("/api/projects", { method: "POST", body });
      await refreshProjects(created.id, created.rootId);
    } else if (editor === "new-subtopic") {
      const created = await api(`${projectBase()}/topics`, { method: "POST", body: { ...body, parentId: topic.id } });
      await selectProject(project.id, created.id);
    } else {
      if (!byId("topic-parent").hidden && fields.parentId !== topic.parentId) body.parentId = fields.parentId;
      await api(topicBase(), { method: "PATCH", body });
      await refreshProjects(project.id, topic.id);
    }
    topicDialog.close();
  } catch (error) { form.querySelector(".form-error").textContent = error.message; }
  finally { submit.disabled = false; }
});

manualDialog.querySelector("form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    await api(`${topicBase()}/papers`, { method: "POST", body: { candidates: [Object.fromEntries(new FormData(form))] } });
    manualDialog.close();
    await loadView();
  } catch (error) { form.querySelector(".form-error").textContent = error.message; }
  finally { submit.disabled = false; }
});

function paperLinks(paper) {
  const links = node("div", "", "discovery-actions");
  links.append(...paper.links.map(item => link(item.label, item.url)));
  const libraryId = paper.libraryId || paper.matchedLibraryId || (paper.source === "library" ? paper.id : "");
  if (libraryId) links.append(link("Library record", `/paper/${libraryId}`));
  if (libraryId && paper.fulltextHit) links.append(link(`Open PDF page ${paper.fulltextHit.page}`, `/paper/${libraryId}?view=paper&page=${paper.fulltextHit.page}`));
  return links;
}

function renderPaperLabels(container, paper) {
  const items = new Map();
  for (const { topicId, labels } of paper.assignments ?? []) {
    const source = project.topics.find(item => item.id === topicId)?.title;
    for (const { kind, name } of labels) {
      const key = JSON.stringify([kind, name.toLocaleLowerCase()]);
      if (!items.has(key)) items.set(key, { kind, name, sources: new Set() });
      if (source) items.get(key).sources.add(source);
    }
  }
  const chips = [...items.values()].map(({ kind, name, sources }) => {
    const chip = node("li", "", "chip");
    chip.append(node("span", LABEL_TYPES[kind], "project-label-type"), " ", node("span", name));
    chip.title = [...sources].join(", ");
    return chip;
  });
  container.replaceChildren(...chips);
  container.hidden = !chips.length;
}

function paperLabels(paper) {
  const list = node("ul", "", "project-paper-labels");
  list.setAttribute("aria-label", "Applied classification labels");
  list.setAttribute("role", "list");
  renderPaperLabels(list, paper);
  return list;
}

function closePaperPreview(restoreFocus = false) {
  paperPreview.hidden = true;
  preview.show(false);
  paperPreview.replaceChildren();
  previewTrigger?.setAttribute("aria-expanded", "false");
  if (restoreFocus && previewTrigger?.isConnected) {
    window.scrollTo(0, previewScroll);
    previewTrigger.focus({ preventScroll: true });
  }
  previewTrigger = null;
}

function showPaperPreview(paper, trigger) {
  closePaperPreview();
  previewTrigger = trigger;
  previewScroll = window.scrollY;
  trigger.setAttribute("aria-expanded", "true");
  paperPreview.hidden = false;
  preview.show(true);
  const heading = node("h2", paper.title);
  heading.tabIndex = -1;
  paperPreview.append(button("Back to results", () => closePaperPreview(true)),
    button("Change preview width", preview.toggleWidth, "button ghost preview-expand"), heading,
    node("p", [paper.authors, paper.year, paper.journal || paper.booktitle].filter(Boolean).join(" · "), "discovery-muted"));
  if (paper.abstract) {
    const abstract = node("details");
    abstract.open = true;
    abstract.append(node("summary", "Abstract"), node("p", paper.abstract));
    paperPreview.append(abstract);
  }
  if (paper.fulltextHit) paperPreview.append(node("p", paper.fulltextHit.snippet.text, "discovery-muted"));
  if (paper.assignments?.length) paperPreview.append(paperLabels(paper));
  if (paper.links.length || paper.libraryId || paper.source === "library") paperPreview.append(paperLinks(paper));
  if (paper.enrichment) {
    const sources = node("details");
    sources.append(node("summary", "Bibliography verification"),
      node("p", [paper.enrichment.source, new Date(paper.enrichment.retrievedAt).toLocaleDateString()].join(" · "), "discovery-muted"));
    for (const conflict of paper.enrichment.conflicts ?? []) sources.append(node("p", `${conflict.field} · Saved: ${conflict.existing} · Source: ${conflict.reported}`));
    if (paper.enrichment.publishedDoi) sources.append(link("Reported separate publication", `https://doi.org/${paper.enrichment.publishedDoi.split("/").map(encodeURIComponent).join("/")}`));
    paperPreview.append(sources);
  }
  const endpoint = paper.source === "project" ? `${topicBase()}/references/${paper.id}`
    : paper.source === "library" ? `/api/discover/papers/${paper.id}/references`
      : paper.openAlexId ? `/api/discover/works/${paper.openAlexId}/references` : "";
  if (endpoint) {
    const base = topicBase();
    const addCitation = canEdit() && paper.source === "project" ? async (control, body) => {
      control.disabled = true;
      try {
        await api(`${base}/citations/${paper.id}`, { method: "POST", body });
        control.textContent = "Added to topic";
      } catch (error) { control.disabled = false; showMessage(error.message, true); }
    } : null;
    const linkVersions = canEdit() && paper.source === "project" ? async control => {
      control.disabled = true;
      try {
        const result = await api(`${base}/publication-versions/${paper.id}`, { method: "POST" });
        control.textContent = `${result.linked} Project editions linked`;
      } catch (error) { control.disabled = false; showMessage(error.message, true); }
    } : null;
    paperPreview.append(paperReferencesPanel({ api, endpoint, node, button, link, addCitation, linkVersions }));
  }
  if (canEdit() && paper.source === "project" && paper.available) {
    paperPreview.append(authorReviewPanel({ api, endpoint: `${topicBase()}/author-review/${paper.id}`, node, input, options }));
    if (!paper.libraryId && !paper.doi && !paper.arxiv) paperPreview.append(identifyPublication(paper));
  }
  heading.focus();
}

function identifyPublication(paper) {
  const base = `${topicBase()}/identify/${paper.id}`, disclosure = node("details"), field = node("input");
  const form = node("form"), status = node("div");
  const lookup = node("button", "Find exact publication", "button ghost");
  field.required = true;
  field.maxLength = 250;
  status.setAttribute("aria-live", "polite");
  form.append(input("DOI or arXiv identifier", field), lookup);
  disclosure.append(node("summary", "Verify publication identifier"), form, status);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const id = field.value.trim();
    lookup.disabled = true;
    status.textContent = "Checking identifier…";
    try {
      const record = await api(`${base}?${new URLSearchParams({ identifier: id })}`);
      status.replaceChildren(node("p", record.title), node("p", [record.authors, record.year, record.source].filter(Boolean).join(" · ")),
        button("Confirm this publication", event => {
          const control = event.currentTarget;
          control.disabled = true;
          void perform(async () => {
            try {
              await api(base, { method: "PUT", body: { identifier: id, confirmedTitle: record.title } });
              showMessage("Publication identifier confirmed.");
              closePaperPreview(true);
              await loadView();
            } finally { control.disabled = false; }
          });
        }));
    } catch (error) { status.textContent = error.message; }
    finally { lookup.disabled = false; }
  });
  return disclosure;
}

function paperRow(paper, actions) {
  const row = node("li"), heading = node("h2");
  const title = button(paper.title, event => showPaperPreview(paper, event.currentTarget), "discovery-title");
  title.setAttribute("aria-controls", "project-preview");
  title.setAttribute("aria-expanded", "false");
  heading.append(title);
  row.append(heading, node("p", [paper.authors, paper.year, paper.journal || paper.booktitle].filter(Boolean).join(" · "), "discovery-muted"));
  const ratings = (paper.venueRatings ?? []).flatMap(item => item.ranks.length && item.status === "verified"
    ? [`${({ ccf: "CCF", nycu: "NYCU CS", scie: "SCIE", jcr: "JCR" })[item.catalog]} ${item.ranks.map(rank => ({ top: "Top", important: "Important", indexed: "indexed", "not-indexed": "not indexed" })[rank] ?? rank).join("/")}`] : []);
  const bibliography = [Number.isSafeInteger(paper.citationCount) ? `${paper.citationCount} citations · OpenAlex` : "", ...ratings,
    paper.hasPdf ? "PDF available" : paper.completeness === "basic" ? "Basic bibliography" : ""].filter(Boolean);
  if (bibliography.length) row.append(node("p", bibliography.join(" · "), "discovery-muted"));
  if (paper.assignments?.length) row.append(paperLabels(paper));
  if (paper.fulltextHit) row.append(node("p", `Page ${paper.fulltextHit.page} · ${paper.fulltextHit.snippet.text}`, "discovery-muted"));
  if (actions) row.append(actions);
  return row;
}

function assignmentEditor(paper, assignment) {
  const assigningTopic = project.topics.find(item => item.id === assignment.topicId);
  const details = node("details"), form = node("form", "", "settings-form");
  const title = `${assigningTopic?.title || "Topic"} · ${STATUS[assignment.status]}`;
  const summary = node("summary", title);
  const status = node("select"), reason = node("textarea");
  reason.rows = 2;
  reason.maxLength = 3000;
  reason.value = assignment.reason;
  options(status, Object.entries(STATUS));
  status.value = assignment.status;
  const milestone = node("input");
  milestone.type = "checkbox";
  milestone.checked = assignment.milestone;
  const labels = node("textarea");
  labels.rows = 2;
  labels.placeholder = "method: diffusion";
  labels.value = assignment.labels.map(label => `${label.kind}: ${label.name}`).join("\n");
  const report = node("p", "", "form-error");
  const save = node("button", "Save screening", "button primary");
  const comparison = node("details"), comparisonFields = {};
  comparison.append(node("summary", "Comparison fields"));
  for (const [key, label] of Object.entries(COMPARISON)) {
    const field = node("textarea");
    field.rows = 2;
    field.maxLength = 3000;
    field.value = assignment.comparison?.[key] ?? "";
    comparisonFields[key] = field;
    comparison.append(input(label, field));
  }
  const track = node("select");
  options(track, [["", "Unverified"], ["main", "Main track"], ["workshop", "Workshop"], ["short", "Short paper"], ["findings", "Findings"], ["demo", "Demonstration"]]);
  track.value = assignment.track ?? "";
  form.append(input("Screening status", status), input("Reason", reason), input("Classification labels", labels), input("Milestone", milestone), comparison);
  if (paper.type === "inproceedings") form.append(input("Publication track", track));
  form.append(save, report);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    report.textContent = "";
    save.disabled = true;
    try {
      const classified = labels.value.split("\n").map(line => line.trim()).filter(Boolean).map(line => {
        const divider = line.indexOf(":");
        return divider < 0 ? { kind: "custom", name: line } : { kind: line.slice(0, divider).trim().toLowerCase(), name: line.slice(divider + 1).trim() };
      });
      const updated = await api(`${projectBase()}/topics/${assignment.topicId}/papers/${paper.id}`, {
        method: "PATCH", body: { status: status.value, reason: reason.value, milestone: milestone.checked, labels: classified, track: track.value,
          comparison: Object.fromEntries(Object.entries(comparisonFields).map(([key, field]) => [key, field.value])) },
      });
      Object.assign(assignment, updated);
      const row = details.closest("li");
      const rowLabels = row?.querySelector(":scope > .project-paper-labels");
      if (rowLabels) renderPaperLabels(rowLabels, paper);
      if (previewTrigger && row?.contains(previewTrigger)) {
        const previewLabels = paperPreview.querySelector(".project-paper-labels");
        if (previewLabels) renderPaperLabels(previewLabels, paper);
      }
      summary.textContent = `${assigningTopic?.title || "Topic"} · ${STATUS[updated.status]}`;
      report.textContent = "Screening saved.";
    } catch (error) { report.textContent = error.message; }
    finally { save.disabled = false; }
  });
  details.append(summary, form);
  return details;
}

function pages(result, previous, next) {
  const controls = node("div", "", "project-controls");
  if (result.total <= result.limit && !result.offset) return controls;
  const back = button("Previous", previous), forward = button("Next", next);
  back.disabled = result.offset === 0;
  forward.disabled = result.offset + result.limit >= result.total;
  controls.append(back, forward);
  return controls;
}

function switchToLiterature({ completeness = "", target = topic.id, date, label } = {}) {
  const { fromYear, toYear, authorKey, kind, q } = currentState();
  const branch = target !== topic.id;
  selectTopic(target, { view: "papers", load: false });
  if (branch) includeSubtopics.checked = currentState().descendants = true;
  Object.assign(currentState(), { completeness, q, collection: "", offset: 0, drilldown: { date, label, labelKind: kind, fromYear, toYear, authorKey } });
  void loadView();
}

function renderOverview(data) {
  const state = currentState();
  const controls = node("div", "", "project-controls");
  const grouping = node("select"), kind = node("select");
  options(grouping, [["branches", "Subtopics"], ["labels", "Classification labels"]]);
  options(kind, [["", "All types"], ...["method", "task", "dataset", "role", "custom"].map(value => [value, value])]);
  grouping.value = state.group;
  kind.value = state.kind;
  const kinds = input("Label type ", kind);
  kinds.hidden = state.group !== "labels";
  grouping.addEventListener("change", () => { state.group = grouping.value; void loadView(); });
  kind.addEventListener("change", () => { state.kind = kind.value; void loadView(); });
  controls.append(input("Group by ", grouping), kinds);
  if (state.authorKey) controls.append(button(`${state.authorLabel} ×`, () => {
    state.authorKey = "";
    state.authorLabel = "";
    void loadView();
  }));
  const years = node("details", "", "project-range"), range = node("form", "", "project-controls");
  for (const [key, label] of [["fromYear", "From year"], ["toYear", "To year"]]) {
    const year = node("input");
    year.name = key;
    year.type = "number";
    year.min = "1000";
    year.max = "3000";
    year.value = state[key];
    range.append(input(label, year));
  }
  range.append(node("button", "Apply years", "button ghost"));
  range.addEventListener("submit", event => {
    event.preventDefault();
    Object.assign(state, Object.fromEntries(new FormData(range)));
    void loadView();
  });
  years.append(node("summary", state.fromYear || state.toYear ? `Years ${state.fromYear || "Any"}–${state.toYear || "Any"}` : "Filter years"), range);
  const counts = node("div", "", "project-summary-counts");
  counts.append(node("strong", `${data.total} papers`),
    node("span", `${data.abstracts} abstracts · ${data.paperPages} paper pages · ${data.pdfs} PDFs`, "discovery-muted"));
  const gaps = node("div", "", "project-controls");
  for (const [key, label, present] of [["missing-abstract", "Missing abstract", data.abstracts], ["missing-paper", "Missing paper page", data.paperPages], ["missing-pdf", "Missing PDF", data.pdfs]]) {
    gaps.append(button(`${label} (${data.total - present})`, () => switchToLiterature({ completeness: key })));
  }
  const timeline = node("ol", "", "project-list");
  for (const year of data.years) {
    const row = node("li");
    row.append(button(`${year.year || "Date unknown"} · ${year.total}`, () => switchToLiterature({ date: year.year })));
    for (const paper of data.milestones.filter(item => item.year === year.year)) {
      const marker = node("p");
      marker.append(paper.libraryId || paper.url ? link(paper.title, paper.libraryId ? `/paper/${paper.libraryId}` : paper.url) : node("span", paper.title));
      row.append(marker);
    }
    timeline.append(row);
  }
  for (const group of data.groups) {
    const row = node("li"), detail = node("details");
    detail.append(node("summary", `${group.title} · ${group.total}`));
    detail.append(node("p", `${group.abstracts} abstracts · ${group.paperPages} paper pages · ${group.pdfs} PDFs`, "discovery-muted"));
    for (const year of group.years) detail.append(button(`${year.year || "Date unknown"} · ${year.total}`,
      () => switchToLiterature({ target: group.topicId ?? topic.id, label: group.topicId ? undefined : group.title, date: year.year })));
    if (group.topicId) detail.append(button("Open subtopic", () => selectTopic(group.topicId)));
    else detail.append(button("View papers in this group", () => switchToLiterature({ label: group.title })));
    row.append(detail);
    timeline.append(row);
  }
  const development = node("section");
  development.append(node("h2", "Development timeline"));
  if (canEdit() && agent?.enabled) development.append(button("Draft timeline from surveys", () => openAgent({
    mode: "timeline", endpoint: `${topicBase()}/agent`, topic,
  })));
  const points = (data.development ?? []).filter(point => (!state.fromYear || point.year >= Number(state.fromYear))
    && (!state.toYear || point.year <= Number(state.toYear)));
  if (!points.length) development.append(node("p", "No survey milestones saved for this view.", "discovery-muted"));
  else {
    const list = node("ol", "", "project-list");
    for (const point of points) {
      const row = node("li");
      row.append(node("h3", `${point.year} · ${point.title}`), node("p", point.description));
      const sources = node("details");
      sources.append(node("summary", `Survey sources (${point.citations.length})`));
      for (const source of point.citations) {
        const title = source.url ? link(source.title, source.url) : node("span", source.title);
        const context = [source.surveyYear, source.page ? `PDF page ${source.page}` : "Abstract",
          source.sourceChanged ? "Original PDF version unavailable" : ""].filter(Boolean).join(" · ");
        sources.append(title, node("p", context, "discovery-muted"), node("blockquote", source.quote));
      }
      row.append(sources);
      list.append(row);
    }
    development.append(list);
  }
  const publicationYears = node("details");
  publicationYears.open = state.showPublicationYears === true;
  publicationYears.addEventListener("toggle", () => { state.showPublicationYears = publicationYears.open; });
  publicationYears.append(node("summary", "Publication years and classification"), timeline);
  viewContent.replaceChildren(development, controls, years, counts, gaps, publicationYears);
  if (!data.total) viewContent.append(button("Search for literature", () => setView("search"), "button primary"));
}

function renderLiterature(data) {
  const state = currentState(), controls = node("div", "", "project-controls");
  const collection = node("select");
  options(collection, [["", "All papers"], ["outside", "Outside Library"], ["library", "In Library"]]);
  const status = node("select"), completeness = node("select"), sort = node("select"), type = node("select"), query = node("input");
  query.type = "search";
  query.value = state.q;
  query.placeholder = "Search this literature";
  options(status, [["", "All statuses"], ...Object.entries(STATUS)]);
  options(completeness, [["", "Any completeness"], ["basic", "Basic bibliography"], ["arxiv", "arXiv available"], ["paper", "Paper page available"], ["pdf", "PDF available"], ["missing-abstract", "Missing abstract"], ["missing-paper", "Missing paper page"], ["missing-pdf", "Missing PDF"]]);
  options(sort, [["relevance", "Relevance"], ["year-desc", "Newest"], ["year-asc", "Oldest"], ["citations", "OpenAlex citations"]]);
  options(type, PUBLICATION_TYPES);
  const rankings = node("details");
  rankings.append(node("summary", "Venue ratings"));
  for (const [catalog, label, values] of [["ccf", "CCF", [["A", "A"], ["B", "B"], ["C", "C"]]],
    ["nycu", "NYCU CS", [["top", "Top"], ["important", "Important"]]],
    ["scie", "SCIE", [["indexed", "Indexed"], ["not-indexed", "Not indexed"]]],
    ["jcr", "JCR", ["Q1", "Q2", "Q3", "Q4"].map(value => [value, value])]]) {
    const filter = node("select");
    options(filter, [["", "Any"], ...values]);
    filter.value = state.ranks?.[catalog] || "";
    filter.addEventListener("change", () => {
      (state.ranks ??= {})[catalog] = filter.value;
      state.offset = 0;
      void loadView();
    });
    rankings.append(input(`${label} `, filter));
  }
  rankings.open = Object.values(state.ranks ?? {}).some(Boolean);
  for (const [key, control] of Object.entries({ collection, status, completeness, sort, type, q: query })) {
    control.value = state[key] ?? "";
    control.addEventListener("change", () => { state[key] = control.value; state.offset = 0; void loadView(); });
  }
  if (state.drilldown && (state.drilldown.date !== undefined || [state.drilldown.label, state.drilldown.fromYear,
    state.drilldown.toYear, state.drilldown.authorKey].some(Boolean))) {
    controls.append(button("Clear evolution filters", () => { state.drilldown = null; state.offset = 0; void loadView(); }));
  }
  controls.append(input("Search ", query), input("Library ", collection), input("Status ", status), input("Completeness ", completeness), input("Sort ", sort), input("Publication type ", type), rankings);
  if (canEdit()) controls.append(button("Add a paper", () => { const form = manualDialog.querySelector("form"); form.reset(); form.querySelector(".form-error").textContent = ""; manualDialog.showModal(); }));
  const list = node("ol", "", "project-list");
  const propose = button("Suggest labels", () => openAgent({
    mode: "labels", endpoint: `${topicBase()}/agent`, topic, paperIds: [...state.agentSelected],
  }));
  const syncAgent = () => {
    propose.hidden = !state.agentSelected.size;
    propose.textContent = `Suggest labels for ${state.agentSelected.size} papers`;
  };
  const enrich = button("Check bibliography", event => {
    const control = event.currentTarget;
    control.disabled = true;
    void perform(async () => {
      try {
        const result = await api(`${topicBase()}/enrich`, { method: "POST", body: { paperIds: [...state.enrichSelected], descendants: state.descendants } });
        const notes = new Map();
        for (const item of result) notes.set(item.status, (notes.get(item.status) ?? 0) + 1);
        const labels = { enriched: "enriched", "needs-identifier": "need an identifier", unmatched: "unmatched", "related-edition": "have a related edition",
          unavailable: "unavailable", changed: "changed while checking", "no-missing-fields": "already complete" };
        const conflicts = result.filter(item => item.conflicts?.length).length;
        showMessage([...notes].map(([status, count]) => `${count} ${labels[status] || status}`).concat(conflicts ? [`${conflicts} with conflicting metadata`] : []).join(" · "));
        state.enrichSelected.clear();
        await loadView();
      } finally { control.disabled = false; }
    });
  });
  function syncEnrichment() {
    enrich.hidden = !state.enrichSelected.size;
    enrich.disabled = state.enrichSelected.size > 20;
    enrich.textContent = state.enrichSelected.size > 20 ? "Select up to 20 for verification" : `Check bibliography for ${state.enrichSelected.size}`;
  }
  const choices = new Map(), collectionBar = node("div", "", "project-controls collect-papers");
  const selectPage = node("input");
  selectPage.type = "checkbox";
  const pageLabel = input("Select uncollected papers on this page", selectPage);
  pageLabel.className = "project-check";
  const base = topicBase(), descendants = state.descendants;
  const collect = button("", () => void perform(async () => {
    const selected = [...choices].filter(([, check]) => check.checked);
    if (!selected.length || !window.confirm(`Add ${selected.length} bibliographic records to the shared Library? Titles, authors, publication details, identifiers and available abstracts will be visible to members. Existing records will be skipped. PDFs and project notes stay separate.`)) return;
    collect.disabled = true;
    try {
      const result = await api(`${base}/collect`, { method: "POST", body: { paperIds: selected.map(([id]) => id), descendants } });
      if (base !== topicBase() || currentState().view !== "papers") return;
      showMessage(`${result.added.length} added to Library · ${result.skipped} already present`);
      if (state.collection === "outside") state.offset = 0;
      await loadView();
    } finally { collect.disabled = false; }
  }), "button primary");
  function syncCollection() {
    const count = [...choices.values()].filter(check => check.checked).length;
    selectPage.checked = count === choices.size;
    selectPage.indeterminate = count > 0 && count < choices.size;
    collect.hidden = !count;
    collect.textContent = `Add ${count} to Library`;
  }
  selectPage.addEventListener("change", () => {
    for (const check of choices.values()) check.checked = selectPage.checked;
    syncCollection();
  });
  for (const paper of data.results) {
    const assignments = node("div");
    const libraryId = paper.libraryId || paper.matchedLibraryId;
    if (libraryId) assignments.append(link("In Library", `/paper/${libraryId}`, "topic-text"));
    else if (paper.available) {
      const check = node("input");
      check.type = "checkbox";
      const label = input("Outside Library", check);
      label.className = "project-check";
      check.setAttribute("aria-label", `Select for Library: ${paper.title}`);
      choices.set(paper.id, check);
      check.addEventListener("change", syncCollection);
      assignments.append(label);
    }
    if (!canEdit()) {
      const statuses = paper.assignments.map(assignment => `${project.topics.find(item => item.id === assignment.topicId)?.title} · ${STATUS[assignment.status]}`);
      assignments.append(node("p", statuses.join("  /  "), "discovery-muted"));
      list.append(paperRow(paper, assignments));
      continue;
    }
    assignments.append(...paper.assignments.map(assignment => assignmentEditor(paper, assignment)));
    if (paper.available && (!paper.abstract || !paper.url || !paper.hasPdf)) {
      const check = node("input");
      check.type = "checkbox";
      check.checked = state.enrichSelected.has(paper.id);
      check.addEventListener("change", () => {
        if (check.checked) state.enrichSelected.add(paper.id);
        else state.enrichSelected.delete(paper.id);
        syncEnrichment();
      });
      const control = input("Select for bibliography check", check);
      control.className = "project-check";
      assignments.prepend(control);
    }
    if (agent?.enabled && paper.assignments.some(item => item.topicId === topic.id)) {
      const select = node("input");
      select.type = "checkbox";
      select.checked = state.agentSelected.has(paper.id);
      select.addEventListener("change", () => {
        if (select.checked) state.agentSelected.add(paper.id);
        else state.agentSelected.delete(paper.id);
        syncAgent();
      });
      const control = input("Select for labeling", select);
      control.className = "project-check";
      assignments.prepend(control);
    }
    list.append(paperRow(paper, assignments));
  }
  syncAgent();
  syncEnrichment();
  if (canEdit()) controls.append(enrich);
  if (canEdit() && agent?.enabled) controls.append(propose);
  if (choices.size) {
    collectionBar.append(pageLabel, collect);
    syncCollection();
  } else collectionBar.hidden = true;
  viewContent.replaceChildren(controls, node("p", `${data.total} papers`), collectionBar, list, pages(data,
    () => { state.offset -= data.limit; void loadView(); }, () => { state.offset += data.limit; void loadView(); }));
  if (!data.total && canEdit()) viewContent.append(button("Search for literature", () => setView("search"), "button primary"));
}

function candidate(paper, run) {
  if (paper.source === "library") return { libraryId: paper.id };
  if (paper.source === "project") return { projectPaperId: paper.id };
  if (paper.source === "weekly") return { week: paper.week, arxiv: paper.arxiv };
  return { runId: run.id, resultKey: paper.resultKey };
}

function renderSearch(result = null) {
  const state = currentState(), form = node("form", "", "project-results-form");
  const query = node("input"), fields = node("fieldset"), sources = node("div", "", "project-controls");
  const previous = result?.run ?? state.searchInput;
  query.type = "search";
  query.placeholder = "Keywords, DOI, or arXiv ID";
  query.className = "project-search-input";
  query.value = previous?.q ?? topic.query ?? "";
  const checks = Object.entries(SOURCES).map(([source, label]) => {
    const control = node("input");
    control.type = "checkbox";
    control.checked = (previous?.sources ?? ["project", "library"]).includes(source);
    control.value = source;
    const wrapper = input(label, control);
    wrapper.className = "project-check";
    sources.append(wrapper);
    return control;
  });
  const range = node("details", "", "project-range"), from = node("input"), to = node("input");
  const exact = node("input"), fulltext = node("input"), author = node("input"), venue = node("input"), type = node("select");
  from.type = to.type = "number";
  from.min = to.min = "1000";
  from.max = to.max = "3000";
  from.value = previous?.scope?.fromYear ?? "";
  to.value = previous?.scope?.toYear ?? "";
  exact.type = fulltext.type = "checkbox";
  exact.checked = previous?.exact === true;
  fulltext.checked = previous?.fulltext === true;
  author.value = previous?.author ?? "";
  venue.value = previous?.venue ?? "";
  options(type, PUBLICATION_TYPES);
  type.value = previous?.type ?? "";
  range.append(node("summary", "Search options"), input("Exact phrase ", exact), input("Include indexed Library PDFs ", fulltext),
    input("From year ", from), input("To year ", to), input("Author ", author), input("Venue ", venue), input("Publication type ", type));
  fields.append(node("legend", "Sources"), sources);
  const submit = node("button", "Search", "button primary");
  const notice = node("p", "Online search sends the search terms to external indexes. Adding results to the topic leaves the shared Library unchanged.", "discovery-muted");
  const external = checks.filter(check => ["online", "arxiv"].includes(check.value));
  const updateNotice = () => { notice.hidden = !external.some(check => check.checked); };
  for (const check of external) check.addEventListener("change", updateNotice);
  updateNotice();
  form.append(input("Search literature", query), fields, notice, range, submit);
  form.addEventListener("submit", event => {
    event.preventDefault();
    const scope = {};
    if (from.value) scope.fromYear = from.value;
    if (to.value) scope.toYear = to.value;
    state.searchInput = { q: query.value, sources: checks.filter(control => control.checked).map(control => control.value), scope, exact: exact.checked,
      fulltext: fulltext.checked, author: author.value, authorExact: Boolean(previous?.authorExact && previous.author === author.value),
      venue: venue.value, type: type.value, descendants: state.descendants };
    state.pending.clear();
    submit.disabled = true;
    void perform(async () => {
      const active = topic.id;
      try {
        const data = await api(`${topicBase()}/search`, { method: "POST", body: state.searchInput });
        state.searchResult = data;
        if (topic.id === active && currentState().view === "search") renderSearch(data);
      } finally { submit.disabled = false; }
    });
  });
  viewContent.replaceChildren(form);
  if (!result) return;
  const run = result.run, { scope } = run;
  const total = node("p", `${result.total} results`, "discovery-muted");
  const coverage = node("details");
  coverage.append(node("summary", "Search coverage"), node("p", `Year range: ${scope.fromYear ?? "Any"}–${scope.toYear ?? "Any"}`));
  if (run.origin === "explore") coverage.append(node("p", "Saved from Explore. Select Search to refresh online results."));
  for (const item of result.coverage) coverage.append(node("p", [item.provider || SOURCES[item.source], item.status,
    item.matched === undefined ? "" : `${item.matched} matches`, item.limit && item.matched === item.limit ? `Showing up to ${item.limit}` : ""].filter(Boolean).join(" · ")));
  const selected = state.pending;
  const add = button("", () => void perform(async () => {
    add.disabled = true;
    try {
      await api(`${topicBase()}/papers`, { method: "POST", body: { candidates: [...selected.values()] } });
      showMessage(`${selected.size} selected papers added to ${topic.title}.`);
      selected.clear();
      renderSearch(result);
    } finally { add.disabled = !selected.size; }
  }), "button primary");
  const sync = () => { add.hidden = !selected.size; add.textContent = `Add ${selected.size} selected`; };
  const list = node("ol", "", "project-list");
  const selectPage = node("input");
  selectPage.type = "checkbox";
  const pageSelection = input("Select all on this page", selectPage);
  pageSelection.className = "project-check";
  pageSelection.hidden = !result.results.length;
  const pageItems = [];
  function syncSelection() {
    const checked = pageItems.filter(({ select }) => select.checked).length;
    selectPage.checked = checked > 0 && checked === pageItems.length;
    selectPage.indeterminate = checked > 0 && checked < pageItems.length;
    add.disabled = selected.size > 100;
    sync();
    if (add.disabled) add.textContent = "Select up to 100 papers at a time";
  }
  for (const paper of result.results) {
    const item = candidate(paper, run), key = JSON.stringify(item), select = node("input");
    select.type = "checkbox";
    select.checked = selected.has(key);
    select.addEventListener("change", () => {
      if (select.checked) selected.set(key, item);
      else selected.delete(key);
      syncSelection();
    });
    pageItems.push({ item, key, select });
    list.append(paperRow(paper, input("Select paper", select)));
  }
  selectPage.addEventListener("change", () => {
    for (const { item, key, select } of pageItems) {
      select.checked = selectPage.checked;
      if (select.checked) selected.set(key, item);
      else selected.delete(key);
    }
    syncSelection();
  });
  syncSelection();
  const controls = pages(result, () => void openRun(run.id, result.offset - result.limit), () => void openRun(run.id, result.offset + result.limit));
  if (result.coverage.some(item => ["unavailable", "disabled", "title required"].includes(item.status))) coverage.open = true;
  viewContent.append(total, coverage, pageSelection, add, list, controls);
  if (run.moreOnline) viewContent.append(button("Load next OpenAlex page", event => {
    const control = event.currentTarget, active = topic.id;
    control.disabled = true;
    void perform(async () => {
      try {
        const data = await api(`${topicBase()}/search?${new URLSearchParams({ run: run.id, next: 1, offset: result.offset })}`, { method: "POST" });
        state.searchResult = data;
        if (topic.id === active && currentState().view === "search") renderSearch(data);
      } finally { control.disabled = false; }
    });
  }));
}

async function openRun(id, offset = 0) {
  await perform(async () => {
    const state = currentState(), active = topic.id;
    const result = await api(`${topicBase()}/search?${new URLSearchParams({ run: id, limit: PAGE_SIZE, offset })}`);
    if (topic.id !== active) return;
    if (state.searchResult?.run.id !== id) state.pending.clear();
    state.searchResult = result;
    setView("search");
  });
}

function renderHistory(runs) {
  const list = node("ol", "", "project-list");
  for (const run of runs) {
    const row = node("li");
    row.append(button(run.q || "Browse sources", () => void openRun(run.id)), node("p", `${new Date(run.searchedAt).toLocaleString()} · ${run.sources.map(id => SOURCES[id]).join(", ")}`, "discovery-muted"));
    list.append(row);
  }
  viewContent.replaceChildren(runs.length ? list : node("p", "No searches saved for this topic."));
}

function renderAuthors(result) {
  const state = currentState(), query = node("input"), results = node("ol", "", "project-list");
  query.type = "search";
  query.value = state.authorQuery;
  query.addEventListener("change", () => { state.authorQuery = query.value; state.authorOffset = 0; void loadView(); });
  for (const author of result.results) {
    const row = node("li"), papers = node("ul");
    row.append(node("h2", author.name));
    if (author.openAlexId) row.append(link("OpenAlex author profile", `/?discover=1&authorId=${author.openAlexId}`));
    if (author.orcid) row.append(link("ORCID", `https://orcid.org/${author.orcid}`));
    if (author.dblpId) row.append(link("DBLP", `https://dblp.org/pid/${author.dblpId.split("/").map(encodeURIComponent).join("/")}.html`));
    if (!author.verified) row.append(node("p", "Identity unverified", "discovery-muted"));
    row.append(button("Show in evolution", () => {
      state.authorKey = author.key;
      state.authorLabel = author.name;
      setView("overview");
    }));
    const years = author.papers.map(item => item.year).filter(Boolean).sort();
    const period = years[0] === years.at(-1) ? years[0] : `${years[0]}–${years.at(-1)}`;
    row.append(node("p", [`${author.paperCount} works`, period, ...author.topics.map(item => item.title)].filter(Boolean).join(" · "), "discovery-muted"));
    if (author.institutions?.length) row.append(node("p", author.institutions.join(", "), "discovery-muted"));
    if (author.coauthors.length) {
      const collaborators = node("details");
      collaborators.append(node("summary", "Coauthors in this scope"), node("p", author.coauthors.join(", ")));
      row.append(collaborators);
    }
    for (const paper of author.papers) {
      const item = node("li"), title = [paper.title, paper.year].filter(Boolean).join(" · ");
      const url = paper.libraryId ? `/paper/${paper.libraryId}` : paper.url;
      item.append(url ? link(title, url) : node("span", title));
      papers.append(item);
    }
    row.append(papers);
    results.append(row);
  }
  viewContent.replaceChildren(input("Filter authors ", query), results, pages(result,
    () => { state.authorOffset -= result.limit; void loadView(); }, () => { state.authorOffset += result.limit; void loadView(); }));
  if (!result.total) viewContent.append(node("p", "No matching authors in this scope.", "discovery-muted"));
}

function renderComparison(result) {
  const state = currentState(), container = node("div", "", "project-comparison");
  if (!result.total) {
    viewContent.replaceChildren(node("p", "Include papers in Literature to compare them here."), button("Open literature", () => setView("papers")));
    return;
  }
  const table = node("table"), header = table.createTHead().insertRow(), body = table.createTBody();
  for (const label of ["Paper", ...Object.values(COMPARISON)]) {
    const heading = node("th", label);
    heading.scope = "col";
    header.append(heading);
  }
  for (const paper of result.results) {
    const row = body.insertRow(), name = node("th", paper.title);
    name.scope = "row";
    row.append(name);
    for (const key of Object.keys(COMPARISON)) {
      const cell = row.insertCell();
      const values = new Set(paper.assignments.filter(item => item.status === "included").map(item => item.comparison?.[key]).filter(Boolean));
      cell.textContent = [...values].join("\n") || "—";
    }
  }
  container.append(table);
  viewContent.replaceChildren(container, pages(result, () => { state.offset -= result.limit; void loadView(); },
    () => { state.offset += result.limit; void loadView(); }));
}

function syncTopicUrl() {
  const viewing = currentState().view === "survey";
  byId("open-survey").hidden = viewing;
  byId("agent-subtopics").hidden = viewing || !canEdit() || !agent.enabled;
  byId("survey-home").textContent = "All surveys";
  const params = new URLSearchParams({ topic: topic.id });
  if (viewing) params.set("survey", currentState().surveyMode || "intro");
  history.replaceState(null, "", `/projects/${project.id}?${params}`);
}

function startTimeline() {
  openAgent({ mode: "timeline", endpoint: `${topicBase()}/agent`, topic });
}

byId("open-survey").addEventListener("click", () => setView("survey"));
const surveyForm = surveyStart.querySelector("form");
surveyForm.elements.field.value = (new URLSearchParams(location.search).get("field") || "").slice(0, 200);
surveyForm.addEventListener("submit", async event => {
  event.preventDefault();
  const fields = new FormData(surveyForm), title = fields.get("field").trim();
  if (!title) return showMessage("Enter a research field.");
  const scope = Object.fromEntries(["fromYear", "toYear"].filter(key => fields.get(key)).map(key => [key, fields.get(key)]));
  const submit = surveyForm.querySelector("button");
  submit.disabled = true;
  await perform(async () => {
    const created = await api("/api/projects", { method: "POST", body: { title, query: title, scope, visibility: "private" } });
    await refreshProjects(created.id, created.rootId);
    if (agent.enabled) startTimeline();
  });
  submit.disabled = false;
});

function setView(view) {
  viewPicker.value = view;
  currentState().view = view;
  syncTopicUrl();
  void loadView();
}

async function loadView() {
  const sequence = ++currentRequest, state = currentState(), base = topicBase();
  closePaperPreview();
  if (state.view === "search") { viewContent.removeAttribute("aria-busy"); renderSearch(state.searchResult); return; }
  viewContent.setAttribute("aria-busy", "true");
  const parameters = new URLSearchParams({ descendants: state.descendants ? "1" : "0", q: state.q });
  try {
    if (state.view === "survey") {
      viewContent.replaceChildren(node("p", "Loading survey…", "discovery-muted"));
      const mode = state.surveyMode || "intro";
      const scope = Object.assign({}, ...pathFor(topic).map(item => item.scope));
      const filter = new URLSearchParams({ descendants: parameters.get("descendants") });
      const [data, included, evidence, outside] = await Promise.all([
        api(`${base}/overview?${filter}`),
        canEdit() && mode !== "intro" ? api(`${base}/papers?${filter}&status=included&offset=${state.surveyOffset || 0}`) : null,
        canEdit() && mode !== "intro" ? api(`${base}/evidence?${filter}`) : [],
        mode === "intro" ? api(`${base}/papers?${filter}&collection=outside&sort=year-desc&limit=5`) : null,
      ]);
      if (sequence !== currentRequest) return;
      viewContent.replaceChildren(fieldSurvey({
        node, button, link, mode, scope, data, included, evidence, outside, editable: canEdit(), enabled: agent.enabled,
        changePage(offset) { state.surveyOffset = offset; void loadView(); },
        changeMode(next) { state.surveyMode = next; setView("survey"); },
        setView: view => {
          if (view === "search" && !state.searchInput && !state.searchResult) {
            state.searchInput = { q: topic.query || topic.title, sources: ["library", "online", "arxiv"], scope };
          }
          if (view === "papers" || view === "outside") {
            Object.assign(state, { q: "", collection: view === "outside" ? "outside" : "", offset: 0,
              completeness: "", type: "", status: "", ranks: {}, drilldown: null, sort: view === "outside" ? "year-desc" : "relevance" });
            view = "papers";
          }
          if (view === "comparison") Object.assign(state, { q: "", offset: 0 });
          setView(view);
        },
        startTimeline, openBranch(id) { selectTopic(id, { view: "survey" }); },
        openYear(date) {
          Object.assign(state, { status: "", q: "", ranks: {}, type: "", fromYear: "", toYear: "", authorKey: "" });
          switchToLiterature({ date });
        },
        suggest: () => openAgent({ mode: "branches", endpoint: `${topicBase()}/agent`, topic }),
      }));
    } else if (state.view === "overview") {
      parameters.set("group", state.group);
      parameters.set("kind", state.kind);
      for (const key of ["fromYear", "toYear"]) if (state[key]) parameters.set(key, state[key]);
      if (state.authorKey) parameters.set("authorKey", state.authorKey);
      const data = await api(`${base}/overview?${parameters}`);
      if (sequence === currentRequest) renderOverview(data);
    } else if (state.view === "papers") {
      for (const key of ["collection", "completeness", "status", "sort", "type", "offset"]) if (state[key]) parameters.set(key, state[key]);
      for (const [catalog, rank] of Object.entries(state.ranks ?? {})) if (rank) parameters.append("rank", `${catalog}:${rank}`);
      for (const [key, value] of Object.entries(state.drilldown ?? {})) if (value || key === "date" && value === "") parameters.set(key, value);
      const data = await api(`${base}/papers?${parameters}`);
      if (sequence === currentRequest) renderLiterature(data);
    } else if (state.view === "evidence") {
      const evidence = await api(`${base}/evidence?${parameters}`);
      if (sequence === currentRequest) viewContent.replaceChildren(notesViews.evidence({ evidence, projectBase: projectBase(), topicBase: base, descendants: state.descendants }));
    } else if (state.view === "outline") {
      const [blocks, evidence, legacy] = await Promise.all([api(`${base}/outline`), api(`${base}/evidence?descendants=1`), api(`${base}/legacy-map`)]);
      if (sequence === currentRequest) viewContent.replaceChildren(notesViews.outline({ blocks, evidence, legacy, topicBase: base, descendants: state.descendants }));
    } else if (state.view === "comparison") {
      parameters.set("status", "included");
      parameters.set("offset", state.offset);
      const result = await api(`${base}/papers?${parameters}`);
      if (sequence === currentRequest) renderComparison(result);
    } else if (state.view === "authors") {
      parameters.set("q", state.authorQuery);
      parameters.set("offset", state.authorOffset);
      const data = await api(`${base}/authors?${parameters}`);
      if (sequence === currentRequest) renderAuthors(data);
    } else {
      const data = await api(`${base}/search`);
      if (sequence === currentRequest) renderHistory(data);
    }
  } catch (error) {
    if (sequence === currentRequest) viewContent.replaceChildren(node("p", error.message, "form-error"));
  } finally {
    if (sequence === currentRequest) viewContent.removeAttribute("aria-busy");
  }
}

applyTheme();
watchTheme();
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !paperPreview.hidden && !document.querySelector("dialog[open]")) {
    event.preventDefault();
    closePaperPreview(true);
  }
});
for (const close of document.querySelectorAll("[data-close]")) close.addEventListener("click", () => close.closest("dialog").close());
byId("new-project").addEventListener("click", () => editTopic("new-project"));
byId("agent-new-project").addEventListener("click", () => openAgent({ mode: "new-project", endpoint: "/api/projects/agent" }));
byId("agent-subtopics").addEventListener("click", () => openAgent({ mode: "branches", endpoint: `${topicBase()}/agent`, topic }));
byId("edit-topic").addEventListener("click", () => editTopic("edit"));
byId("toggle-topic-tree").addEventListener("click", () => showTree(tree.hidden));
viewPicker.addEventListener("change", () => setView(viewPicker.value));
includeSubtopics.addEventListener("change", () => {
  Object.assign(currentState(), { descendants: includeSubtopics.checked, offset: 0, surveyOffset: 0 });
  void loadView();
});
void perform(async () => {
  [agent, weeklyTopics] = await Promise.all([api("/api/projects/agent").catch(() => ({ enabled: false })), api("/api/projects/weekly-topics")]);
  byId("agent-new-project").hidden = !agent.enabled;
  renderAreas();
  await refreshProjects(location.pathname.split("/")[2], new URLSearchParams(location.search).get("topic"));
});

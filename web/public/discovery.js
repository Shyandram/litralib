import { parseAuthorNames } from "./author-search.js?v=0.22.0";
import { formatCitation } from "./citations.js";
import { projectPicker } from "./project-picker.js?v=2";
import { paperReferencesPanel } from "./paper-references.js?v=2";
import { splitPreview } from "./split-preview.js?v=1";

const PAGE_SIZE = 20;
const SOURCES = { library: "Library", arxiv: "arXiv", openAlex: "OpenAlex", crossref: "Crossref", semanticScholar: "Semantic Scholar", dblp: "DBLP" };
const byId = id => document.getElementById(id);

function element(tag, text, className) {
  const result = document.createElement(tag);
  if (text) result.textContent = text;
  if (className) result.className = className;
  return result;
}

function button(text, action, className = "button ghost") {
  const result = element("button", text, className);
  result.type = "button";
  result.addEventListener("click", action);
  return result;
}

function link(text, href, { external = false, download = false } = {}) {
  const result = element("a", text, "button ghost");
  result.href = href;
  if (external) { result.target = "_blank"; result.rel = "noopener noreferrer"; }
  if (download) result.download = "";
  return result;
}

function sourceLine(paper) {
  return [paper.journal || paper.booktitle, paper.year, SOURCES[paper.source]].filter(Boolean).join(" · ");
}

export function createDiscoveryView({ api, openLibrary, notify }) {
  const root = byId("discovery");
  const query = byId("discovery-query"), source = byId("discovery-source"), list = byId("discovery-results");
  const detail = byId("discovery-paper"), status = byId("discovery-status"), clearAuthor = byId("discovery-clear-author");
  const exact = byId("discovery-exact"), saveSearch = byId("discovery-save-search");
  const preview = splitPreview(byId("discovery-divider"));
  const params = new URLSearchParams(location.search);
  let currentQuery = params.get("q") || "";
  query.value = currentQuery;
  exact.checked = params.get("exact") === "1";
  source.value = ["all", "library", "online"].includes(params.get("source")) ? params.get("source") : "all";
  let author = params.get("author") || "";
  let paperId = location.pathname.match(/^\/paper\/([a-f0-9-]{36})\/?$/i)?.[1] || params.get("paper") || "";
  let authorId = /^A\d{1,18}$/.test(params.get("authorId") ?? "") ? params.get("authorId") : "";
  let displayed = null, trigger = null, scrollY = 0, offset = 0, request = null, detailRequest = 0;
  let researchAccess = false, lastSearch = null;
  const addDialog = byId("add-discovery-paper"), addForm = addDialog.querySelector("form");
  let addingPaper = null, savingSearch = null;
  const loadDestination = projectPicker(addForm, {
    api, save: async (projectId, topicId) => {
      const base = `/api/projects/${projectId}/topics/${topicId}`;
      if (savingSearch) {
        await api(`${base}/search-copy`, { method: "POST", body: { ...savingSearch, childTitle: addForm.elements.namedItem("childTitle").value } });
        addDialog.close();
        notify("Search saved to the research topic");
        return;
      }
      const record = addingPaper;
      const candidate = record.id ? { libraryId: record.id } : { ...record, captureProvider: record.source };
      await api(`${base}/papers`, { method: "POST", body: { candidates: [candidate] } });
      addDialog.close();
      notify("Paper added to the research topic");
    },
  });

  async function startAdding(record, searchOptions = null) {
    if (!researchAccess) return;
    addingPaper = record;
    savingSearch = searchOptions;
    byId("add-discovery-title").textContent = savingSearch ? "Save search to a research topic" : "Add to a research topic";
    byId("add-discovery-child").hidden = !savingSearch;
    addForm.elements.namedItem("childTitle").value = "";
    addForm.querySelector('[type="submit"]').textContent = savingSearch ? "Save search" : "Add paper";
    if (!addDialog.open) addDialog.showModal();
    await loadDestination();
  }
  saveSearch.addEventListener("click", () => { if (lastSearch) void startAdding(null, lastSearch); });
  byId("add-discovery-cancel").addEventListener("click", () => addDialog.close());

  function updateAddress() {
    const address = new URL("/", location.origin);
    address.searchParams.set("discover", "1");
    if (currentQuery) address.searchParams.set("q", currentQuery);
    if (source.value !== "all") address.searchParams.set("source", source.value);
    if (exact.checked) address.searchParams.set("exact", "1");
    if (author) address.searchParams.set("author", author);
    if (paperId) address.searchParams.set("paper", paperId);
    if (authorId) address.searchParams.set("authorId", authorId);
    history.replaceState(null, "", address);
  }

  function closeDetails({ restoreFocus = false } = {}) {
    detailRequest++;
    displayed = null;
    paperId = "";
    authorId = "";
    detail.hidden = true;
    preview.show(false);
    detail.replaceChildren();
    updateAddress();
    for (const heading of list.querySelectorAll("[aria-expanded]")) heading.setAttribute("aria-expanded", "false");
    if (restoreFocus) {
      window.scrollTo(0, scrollY);
      (trigger?.isConnected ? trigger : query).focus({ preventScroll: true });
    }
    trigger = null;
  }

  async function search() {
    request?.abort();
    request = new AbortController();
    const signal = request.signal;
    const parameters = new URLSearchParams({ q: currentQuery, source: source.value, limit: PAGE_SIZE, offset });
    if (author) parameters.set("author", author);
    if (exact.checked) parameters.set("exact", "1");
    clearAuthor.hidden = !author;
    clearAuthor.textContent = author ? `Author name: ${author} ×` : "";
    status.textContent = "Searching…";
    list.setAttribute("aria-busy", "true");
    try {
      const data = await api(`/api/discover?${parameters}`, { signal });
      if (signal.aborted) return;
      lastSearch = parameters.get("q") ? { q: parameters.get("q"), source: parameters.get("source"),
        author: parameters.get("author") || "", exact: parameters.has("exact"), coverage: data.coverage, searchedAt: new Date().toISOString() } : null;
      saveSearch.hidden = !lastSearch || !researchAccess;
      list.replaceChildren(...data.results.map(paper => {
        const item = element("li", "", "discovery-result");
        const heading = element("h2");
        const open = button(paper.title, event => void showPaper(paper, event.currentTarget), "discovery-title");
        open.setAttribute("aria-expanded", String(Boolean(paper.id && paper.id === paperId)));
        open.setAttribute("aria-controls", "discovery-paper");
        heading.append(open);
        const names = parseAuthorNames(paper.authors).map(author => author.name);
        item.append(heading);
        if (names.length) item.append(element("p", names.slice(0, 5).join(", ") + (names.length > 5 ? ", et al." : ""), "discovery-muted"));
        item.append(element("p", sourceLine(paper), "discovery-muted"));
        if (Number.isSafeInteger(paper.citationCount)) item.append(element("p", `${paper.citationCount} citations · OpenAlex`, "discovery-muted"));
        return item;
      }));
      byId("discovery-pages").hidden = data.total <= PAGE_SIZE && offset === 0;
      byId("discovery-prev").disabled = offset === 0;
      byId("discovery-next").disabled = offset + PAGE_SIZE >= data.total;
      const available = data.coverage.filter(item => item.status === "preview");
      const unavailable = data.coverage.filter(item => item.status === "unavailable").map(item => SOURCES[item.provider]);
      const messages = [data.total ? `${data.total} ${data.total === 1 ? "result" : "results"}`
        : currentQuery || author || source.value === "library" ? "No matching papers." : "Enter a search term to look up papers in online indexes."];
      if (available.length) messages.push("Online results show a preview for each index.");
      if (unavailable.length) messages.push(`Unavailable: ${unavailable.join(", ")}.`);
      status.textContent = messages.join(" ");
    } catch (error) {
      if (signal.aborted) return;
      list.replaceChildren();
      saveSearch.hidden = true;
      byId("discovery-pages").hidden = true;
      status.textContent = error.message;
    } finally {
      if (!signal.aborted) list.removeAttribute("aria-busy");
    }
  }

  function newSearch() {
    offset = 0;
    saveSearch.hidden = true;
    closeDetails();
    void search();
  }

  async function showPaper(paper, target = null, { quiet = false } = {}) {
    const sequence = ++detailRequest;
    const id = paper.id ?? "";
    if (target) {
      trigger = target;
      scrollY = window.scrollY;
    }
    try {
      const record = id ? await api(`/api/discover/papers/${encodeURIComponent(id)}`) : paper;
      if (sequence !== detailRequest || root.hidden) return;
      if (quiet && displayed && JSON.stringify(displayed) === JSON.stringify(record)) return;
      displayed = record;
      paperId = id;
      authorId = "";
      updateAddress();
      detail.hidden = false;
      preview.show(true);
      for (const other of list.querySelectorAll("[aria-expanded]")) other.setAttribute("aria-expanded", String(other === target));
      const close = button("Back to results", () => closeDetails({ restoreFocus: true }));
      const resize = button("Change preview width", preview.toggleWidth, "button ghost preview-expand");
      const heading = element("h2", record.title);
      heading.tabIndex = -1;
      detail.replaceChildren(close, resize, heading, element("p", sourceLine(record), "discovery-muted"));
      const authors = parseAuthorNames(record.authors);
      if (authors.length) {
        const names = element("div", "", "discovery-actions");
        names.append(...authors.map(entry => button(entry.name, () => { author = entry.name; source.value = "library"; newSearch(); })));
        detail.append(names);
      }
      if (record.abstract) {
        const abstract = element("details");
        abstract.open = true;
        abstract.append(element("summary", "Abstract"), element("p", record.abstract));
        detail.append(abstract);
      }
      const actions = element("div", "", "discovery-actions");
      for (const item of record.links) actions.append(link(item.label, item.url, { external: true }));
      actions.append(button("Copy citation", async () => {
        try {
          if (id) await api(`/api/discover/papers/${encodeURIComponent(id)}`);
          await navigator.clipboard.writeText(formatCitation(record, "apa"));
          notify("Citation copied");
        } catch (error) { notify(error.message || "Could not copy the citation.", true); }
      }));
      if (id) {
        actions.append(link("BibTeX", `/api/discover/export/bibtex?ids=${encodeURIComponent(id)}`, { download: true }));
        actions.append(link("Open in Library", `/paper/${id}`));
      }
      if (researchAccess) actions.append(button("Add to research", () => void startAdding(record)));
      detail.append(actions);
      const endpoint = id ? `/api/discover/papers/${id}/references` : record.openAlexId ? `/api/discover/works/${record.openAlexId}/references` : "";
      if (endpoint) detail.append(paperReferencesPanel({
        api, endpoint, node: element, button, link,
        openPaper: item => void showPaper(item.libraryId ? { id: item.libraryId } : item),
        openAuthor: id => void showAuthor(id),
      }));
      if (!quiet) heading.focus();
    } catch (error) {
      if (sequence !== detailRequest || root.hidden) return;
      closeDetails();
      notify(error.message, true);
    }
  }

  async function showAuthor(id, cursor = "") {
    const sequence = ++detailRequest;
    try {
      const data = await api(`/api/discover/authors/${id}?${new URLSearchParams({ cursor })}`);
      if (sequence !== detailRequest || root.hidden) return;
      displayed = null;
      paperId = "";
      authorId = id;
      updateAddress();
      detail.hidden = false;
      preview.show(true);
      const person = data.author, title = element("h2", person.name);
      title.tabIndex = -1;
      detail.replaceChildren(button("Back to results", () => closeDetails({ restoreFocus: true })), title);
      if (person.orcid) detail.append(link("ORCID", `https://orcid.org/${person.orcid}`, { external: true }));
      const stats = [
        person.publicationCount === null ? "" : `${person.publicationCount} works in OpenAlex`,
        `${data.library.matched} verified library matches`,
      ];
      detail.append(element("p", stats.filter(Boolean).join(" · "), "discovery-muted"));
      if (person.variants.length) detail.append(element("p", person.variants.join(", "), "discovery-muted"));
      const works = element("ol", "", "discovery-results");
      for (const paper of data.works.results) {
        const item = element("li", "", "discovery-result");
        item.append(button(paper.title, () => void showPaper(paper), "discovery-title"), element("p", sourceLine(paper), "discovery-muted"));
        works.append(item);
      }
      detail.append(works);
      if (data.works.cursor) detail.append(button("Next works", () => void showAuthor(id, data.works.cursor)));
      title.focus();
    } catch (error) { if (sequence === detailRequest) notify(error.message, true); }
  }

  byId("discovery-search").addEventListener("submit", event => {
    event.preventDefault();
    currentQuery = query.value.trim();
    newSearch();
  });
  source.addEventListener("change", newSearch);
  exact.addEventListener("change", newSearch);
  clearAuthor.addEventListener("click", () => { author = ""; newSearch(); });
  byId("discovery-prev").addEventListener("click", () => { offset = Math.max(0, offset - PAGE_SIZE); void search(); });
  byId("discovery-next").addEventListener("click", () => { offset += PAGE_SIZE; void search(); });
  byId("discovery-library").addEventListener("click", openLibrary);
  root.addEventListener("keydown", event => {
    if (event.key === "Escape" && !detail.hidden) {
      event.preventDefault();
      closeDetails({ restoreFocus: true });
    }
  });
  window.addEventListener("focus", () => {
    if (root.hidden) return;
    if (paperId) void showPaper({ id: paperId }, null, { quiet: true });
    void search();
  });

  return {
    show(canResearch) {
      researchAccess = canResearch;
      root.hidden = false;
      byId("discovery-projects").hidden = !researchAccess;
      updateAddress();
      detail.hidden = true;
      preview.show(false);
      void search();
      if (authorId) void showAuthor(authorId);
      else if (paperId || displayed) void showPaper(paperId ? { id: paperId } : displayed);
    },
    hide() {
      request?.abort();
      detailRequest++;
      root.hidden = true;
      if (addDialog.open) addDialog.close();
      list.replaceChildren();
      detail.replaceChildren();
      if (displayed?.id) displayed = null;
    },
  };
}

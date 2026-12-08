// "About this paper", shown in the middle of the library beside the paper's details (which keep the abstract,
// the actions, metadata, notes and the discussion). A Key points | Deep research switch (remembered per browser):
// Key points are the key points beside the key figure, in four lengths (Short · Default · Long · Easy); Deep research
// is the rest of the AI overview, key equations, how to read it, the figures and External research. "In our
// library", related papers, Cite and the facts the library already has follow both. The figures are the PDF's own
// content, so whoever may read the PDF sees them (after the rest when there is no switch); each one, and the key
// figure, opens the lightbox. Only the generate buttons (1 AI request each) call a model; Short is derived locally.
// All text is set with textContent.
import { rankPaperConnections } from "./paper-graph-model.js?v=0.26.0-insights-1";
import { abbreviatedCollection } from "./paper-collection.js?v=0.22.0";
import { displayAuthorNames } from "./author-search.js?v=0.22.0";
import { authorChips } from "./paper-cards.js?v=7-about";
import { overviewLead, overviewSections, overviewText } from "./paper-overview.js?v=1";
import { paperViewHref } from "./paper-view.js?v=2026-11-readray-1";
import { renderMathIn } from "./math-render.js?v=0.31.0-math-3";
import { datasetMentions } from "./paper-facts.js?v=1";
import { tagDot } from "./tag-sidebar.js?v=4";
import { canAskPi } from "./pi-permissions.js?v=0.22.0";
import { figureCaptionText, openFigureLightbox } from "./figure-lightbox.js?v=2026-11-readray-1";
import { GENERAL_KNOWLEDGE_LABEL, NOTE_LENGTHS, PAPER_RELATED_WORK_LABEL, noteGenerateLabel, noteKey, researchKey, shortNoteItems } from "./paper-variants-view.js?v=2026-11-readray-1";

const CONTRIBUTOR_ROLES = ["admin", "editor-pro", "editor", "user-pro", "user"];
const el = (tag, cls = "", text = "") => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
};
const link = (href, text, cls = "") => { const node = el("a", cls, text); node.href = href; return node; };
const button = (text, cls, run) => { const node = el("button", cls, text); node.type = "button"; node.addEventListener("click", run); return node; };
const dateLabel = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
};
const hasInsight = (insight) => Boolean(insight.summary) && ["current", "outdated"].includes(insight.status);
const cleanText = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const MODE_KEY = "litralib-about-mode";
const storedMode = () => { try { return localStorage.getItem(MODE_KEY) === "deep" ? "deep" : "keypoints"; } catch { return "keypoints"; } };
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Builds the view. `openPaper(id)` shows another library paper (its details and its about view); `onClose` returns
// to the list. Returns { element, heading }.
export function paperAbout({ paper, insight, researchMaps, figure, figures: figuresInfo, facts, identity, api, toast, onClose, openPaper }) {
  const contributor = CONTRIBUTOR_ROLES.includes(identity.role);
  // A link to another paper: a real address (new tabs work), opened in place otherwise.
  const paperLink = (target, text, cls = "") => {
    const anchor = link(`/#paper=${target.id}`, text, cls);
    anchor.addEventListener("click", (event) => {
      if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      openPaper(target.id);
    });
    return anchor;
  };
  // "p.N" after text the library matched to one page of the PDF; opens the paper view at that page.
  const withMarker = (node, page) => {
    if (!Number.isInteger(page) || page < 1) return node;
    const marker = link(paperViewHref(paper.id, page), `p.${page}`, "paper-page-marker");
    marker.setAttribute("aria-label", `Page ${page}, open in the reader`);
    marker.title = "Matched to this page of the PDF by the words it shares";
    node.append(" ", marker);
    return node;
  };

  const root = el("article", "paper-about");
  root.setAttribute("aria-labelledby", "paper-about-title");

  // Title, authors and a close button (× here, "← Library" on phones).
  const head = el("header", "paper-about-head");
  const heading = el("h2", "paper-about-title", paper.title);
  heading.id = "paper-about-title";
  heading.tabIndex = -1;
  const close = button("", "button ghost paper-about-close", onClose);
  close.setAttribute("aria-label", "Close");
  close.title = "Back to the list (Esc)";
  close.append(el("span", "paper-about-close-x", "×"), el("span", "paper-about-close-back", "← Library"));
  const byline = el("div", "paper-byline");
  const collection = abbreviatedCollection(paper);
  const badge = [collection.kind === "library" ? "" : collection.short, paper.year].filter(Boolean).join(" · ");
  if (badge) byline.append(el("span", "paper-badge", badge));
  const { shown, more } = authorChips(displayAuthorNames(paper.authors), 8);
  for (const name of shown) byline.append(el("span", "paper-author-chip", name));
  if (more) byline.append(el("span", "paper-author-chip more", `+${more} more`));
  if (!shown.length) byline.append(el("span", "paper-author-chip", "Unknown author"));
  head.append(close, heading, byline);
  root.append(head);

  // Paper variants (other lengths and languages, external research), shared per paper like the insight. Fetched
  // after the first render; never for someone who may not read insights (the server would refuse with 403).
  const variantsAllowed = insight.status !== "restricted" && identity.role !== "visitor";
  const shared = { loaded: false, failed: false, variants: {}, canGenerate: false, language: "en" };
  let length = "default", busy = false;

  // Key points | Deep research.
  let mode = variantsAllowed ? storedMode() : "keypoints";
  const modeSwitch = variantsAllowed ? modeControl() : null;
  if (modeSwitch) root.append(modeSwitch);
  // Key points beside the key figure (stacked when narrow).
  const keyPane = el("div", "about-pane");
  keyPane.dataset.pane = "keypoints";
  const lead = el("div", "paper-about-lead");
  const noteBody = el("div", "note-body");
  const lengthSwitch = lengthControl();
  const points = keyPoints();
  if (points) lead.append(points);
  drawLength();
  const keyFigure = el("figure", "paper-key-figure");
  keyFigure.hidden = true;
  lead.append(keyFigure);
  keyPane.append(lead);
  const deepPane = el("div", "about-pane");
  deepPane.dataset.pane = "deep";
  for (const section of [overview(), equationsSection(), readingGuideSection()]) if (section) deepPane.append(section);
  const researchBody = el("div", "external-research-body");
  const research = variantsAllowed ? externalResearch() : null;
  // The figures gallery: in Deep research before External research; without the switch, after the about content.
  const gallery = figuresSection();
  if (research) deepPane.append(gallery, research);
  root.append(keyPane, deepPane);
  if (!research) root.append(gallery);
  showMode();
  const library = inLibrary();
  const related = relatedSection();
  root.append(library, related);
  const bottom = el("div", "paper-about-bottom");
  bottom.append(citeSection());
  root.append(bottom);
  void factsGroup().then((group) => { if (group) bottom.append(group); });

  if (identity.role !== "visitor") renderMathIn(root, api);
  // Asked for once whatever the mode, so the key figure can open on its place among them.
  let galleryFigures = [];
  if (figuresInfo?.available) void loadFigures().then(fillFigures);
  if (figure?.available) fillKeyFigure(keyFigure);
  api(`/api/graph?focus=${encodeURIComponent(paper.id)}`).then((graph) => {
    const ranked = rankPaperConnections(graph, paper.id).slice(0, 15);
    fillConnections(ranked);
    fillRelated(ranked);
  }).catch(() => { fillConnections(null); fillRelated(null); });
  if (variantsAllowed) void loadVariants();
  return { element: root, heading };

  function modeControl() {
    const group = el("div", "about-mode");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "View");
    for (const [id, text] of [["keypoints", "Key points"], ["deep", "Deep research"]]) {
      const choice = button(text, "about-mode-button", () => {
        mode = id;
        try { localStorage.setItem(MODE_KEY, id); } catch { /* remembered for this view only */ }
        showMode();
      });
      choice.dataset.mode = id;
      group.append(choice);
    }
    return group;
  }

  function showMode() {
    if (!modeSwitch) return;
    keyPane.hidden = mode !== "keypoints";
    deepPane.hidden = mode !== "deep";
    for (const choice of modeSwitch.children) choice.setAttribute("aria-pressed", String(choice.dataset.mode === mode));
  }

  function lengthControl() {
    const group = el("div", "note-length");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "Length");
    for (const { id, label } of NOTE_LENGTHS) {
      const choice = button(label, "note-length-button", () => { length = id; drawLength(); });
      choice.dataset.length = id;
      group.append(choice);
    }
    return group;
  }

  async function loadVariants() {
    try { Object.assign(shared, await api(`/api/papers/${paper.id}/variants`), { loaded: true, failed: false }); }
    catch { Object.assign(shared, { loaded: true, failed: true, variants: {}, canGenerate: false }); }
    drawLength();
    drawResearch();
  }

  // The chosen length, in the reader's language where a version exists. Default in English is the insight; in
  // another language it is that language's Default once written. Short is cut from whichever Default is shown.
  function drawLength() {
    if (!points) return;
    lengthSwitch.hidden = !variantsAllowed || shared.failed;
    for (const choice of lengthSwitch.children) choice.setAttribute("aria-pressed", String(choice.dataset.length === length));
    noteBody.replaceChildren();
    const { language, variants } = shared;
    if (length === "default" || length === "short") {
      const translated = language !== "en" ? variants[noteKey("default", language)] : null;
      if (translated) {
        if (length === "short") drawShort(translated.content, translated.pages);
        else drawNote(translated, "default");
      } else {
        if (!hasInsight(insight)) noteBody.append(el("p", "paper-overview-empty", "No overview yet. Members who can generate insights can create one from the paper's details."));
        else if (length === "short") drawShort(insight.summary, insight.pages);
        else drawSummary();
        if (length === "default" && language !== "en" && shared.canGenerate) noteBody.append(noteButton(noteGenerateLabel("default", language), "default"));
      }
    } else if (!shared.loaded) noteBody.append(el("p", "variant-missing", "Loading…"));
    else if (variants[noteKey(length, language)]) drawNote(variants[noteKey(length, language)], length);
    else noteBody.append(shared.canGenerate ? noteButton(noteGenerateLabel(length), length) : el("p", "variant-missing", "Not written yet"));
    if (identity.role !== "visitor") renderMathIn(noteBody, api);
  }

  function drawSummary() {
    if (insight.status === "outdated") noteBody.append(el("p", "paper-overview-outdated", "Written for an earlier version of this paper's details. Regenerate it from the paper's details."));
    const summary = overviewLead(insight.summary);
    if (summary) noteBody.append(el("p", "paper-keypoints-lead", summary));
    const results = overviewSections(insight.summary).find((part) => part.field === "results");
    if (results) {
      noteBody.append(el("h4", "paper-keypoints-heading", "Main results"));
      const list = el("ul", "paper-keypoints-results");
      results.paragraphs.slice(0, 4).forEach((text, index) => list.append(withMarker(el("li", "", text), insight.pages?.results?.[index])));
      noteBody.append(list);
    }
  }

  function drawShort(content, pages) {
    const { tldr, points: items } = shortNoteItems(content, pages);
    if (tldr.text) noteBody.append(withMarker(el("p", "paper-keypoints-lead", tldr.text), tldr.page));
    if (!items.length) return;
    const list = el("ul", "paper-keypoints-results");
    for (const item of items) list.append(withMarker(el("li", "", item.text), item.page));
    noteBody.append(list);
  }

  function drawNote(entry, style) {
    if (entry.status === "outdated") noteBody.append(outdatedRow(() => noteButton("Regenerate · 1 AI request", style)));
    const { content, pages } = entry;
    noteBody.append(withMarker(el("p", "paper-keypoints-lead", content.tldr), pages?.tldr));
    content.sections.forEach((section, index) => {
      noteBody.append(el("h4", "paper-keypoints-heading", section.heading));
      const list = el("ul", "paper-keypoints-results");
      section.points.forEach((text, point) => list.append(withMarker(el("li", "", text), pages?.sections?.[index]?.[point])));
      noteBody.append(list);
    });
  }

  // "Outdated · Regenerate · 1 AI request": written for an earlier version of the paper's details (Regenerate only for generators).
  function outdatedRow(regenerate) {
    const row = el("p", "variant-outdated", "Outdated");
    if (shared.canGenerate) row.append(" · ", regenerate());
    return row;
  }

  // The generate buttons send the reader's own language: a 繁體中文 reader writes the 繁體中文 version.
  function noteButton(text, style) {
    const node = button(text, "button ghost note-generate", () => runVariant({ action: "note", style, language: shared.language }, node));
    return node;
  }
  function researchButton(text) {
    const node = button(text, "button ghost research-generate", () => runVariant({ action: "research", language: shared.language }, node));
    return node;
  }

  // One AI request: queue the job, poll it like the details' Generate, then show what was written.
  async function runVariant(body, trigger) {
    if (busy) return;
    busy = true;
    trigger.disabled = true;
    trigger.textContent = "Queued…";
    try {
      let job = await api(`/api/papers/${paper.id}/pi`, { method: "POST", body });
      while (["queued", "running"].includes(job.status)) {
        trigger.textContent = job.status === "queued" ? "Queued…" : "Writing…";
        await pause(1500);
        if (!root.isConnected) return;
        job = await api(`/api/pi/jobs/${job.id}`);
      }
      if (job.status === "failed") throw new Error(job.error || "Pi task failed.");
      if (job.status === "cancelled") toast("Task cancelled.");
    } catch (error) { toast(error.message, true); }
    finally { busy = false; }
    if (root.isConnected) await loadVariants();
  }

  // External research: lineage and open gaps from the paper's own text (with page markers), background terms and
  // caveats from general knowledge, labelled so. Distinct from "In our library", which is library similarity.
  function externalResearch() {
    const section = el("section", "external-research");
    section.setAttribute("aria-labelledby", "research-label");
    const label = el("h3", "section-label", "External research");
    label.id = "research-label";
    section.append(label, researchBody);
    researchBody.append(el("p", "variant-missing", "Loading…"));
    return section;
  }

  function drawResearch() {
    if (!research) return;
    research.hidden = shared.failed;
    researchBody.replaceChildren();
    const entry = shared.variants[researchKey(shared.language)];
    if (!entry) {
      researchBody.append(shared.canGenerate ? researchButton("Write external research · 1 AI request") : el("p", "variant-missing", "Not written yet"));
      return;
    }
    if (entry.status === "outdated") researchBody.append(outdatedRow(() => researchButton("Regenerate · 1 AI request")));
    const { content, pages } = entry;
    const subheading = (text) => researchBody.append(el("h4", "paper-overview-heading", text));
    const source = (text) => researchBody.append(el("p", "variant-source", text));
    if (content.priorWork.length) {
      subheading("Lineage of prior work");
      source(PAPER_RELATED_WORK_LABEL);
      researchBody.append(table("lineage-table", "Lineage of prior work", ["Prior work", "What it did", "How this paper differs", "Page"],
        content.priorWork.map((item, index) => [item.work, item.whatItDid, item.difference, pages?.priorWork?.[index]])));
    }
    if (content.gaps.length) {
      subheading("Open gaps");
      researchBody.append(table("gaps-table", "Open gaps", ["Gap", "Why it matters", "Page"],
        content.gaps.map((item, index) => [item.gap, item.whyItMatters, pages?.gaps?.[index]])));
    }
    if (content.background.length) {
      subheading("Background terms");
      source(GENERAL_KNOWLEDGE_LABEL);
      const terms = el("div", "background-terms");
      for (const item of content.background) {
        const term = el("details");
        term.append(el("summary", "", item.term), el("p", "", item.explanation));
        terms.append(term);
      }
      researchBody.append(terms);
    }
    if (content.caveats.length) {
      subheading("Caveats");
      source(GENERAL_KNOWLEDGE_LABEL);
      const list = el("ul", "caveats");
      for (const text of content.caveats) list.append(el("li", "", text));
      researchBody.append(list);
    }
    if (identity.role !== "visitor") renderMathIn(researchBody, api);
  }

  // A table in its own horizontal scroller, so a narrow screen scrolls the table and never the page. The last
  // cell of each row is its page marker.
  function table(cls, name, headers, rows) {
    const frame = el("div", "variant-table-scroll");
    frame.tabIndex = 0;
    frame.setAttribute("role", "region");
    frame.setAttribute("aria-label", name);
    const node = el("table", cls);
    const head = el("tr");
    for (const text of headers) head.append(el("th", "", text));
    const thead = el("thead"), tbody = el("tbody");
    thead.append(head);
    for (const cells of rows) {
      const row = el("tr");
      for (const text of cells.slice(0, -1)) row.append(el("td", "", text));
      row.append(withMarker(el("td", "variant-page"), cells.at(-1)));
      tbody.append(row);
    }
    node.append(thead, tbody);
    frame.append(node);
    return frame;
  }

  function keyPoints() {
    if (insight.status === "restricted") return null;
    const section = el("section", "paper-keypoints");
    section.setAttribute("aria-labelledby", "keypoints-label");
    const top = el("div", "paper-overview-head");
    const label = el("h3", "section-label", "Key points");
    label.id = "keypoints-label";
    top.append(label);
    if (hasInsight(insight)) {
      const generated = dateLabel(insight.createdAt);
      top.append(el("span", "paper-overview-source", `AI overview${generated ? ` · ${generated}` : ""}`));
      top.append(button("Copy", "button ghost paper-overview-copy", async () => {
        try { await navigator.clipboard.writeText(overviewText(paper.title, insight.summary)); toast("Overview copied"); } catch { toast("Copy failed.", true); }
      }));
    }
    section.append(top, lengthSwitch, noteBody);
    return section;
  }

  function overview() {
    if (insight.status === "restricted") return null;
    const section = el("section", "paper-overview");
    section.setAttribute("aria-labelledby", "overview-label");
    const top = el("div", "paper-overview-head");
    const label = el("h3", "section-label", "Overview");
    label.id = "overview-label";
    top.append(label);
    if (insight.status === "missing") {
      section.append(top, el("p", "paper-overview-empty", "No overview yet. Members who can generate insights can create one from the paper's details."));
      return section;
    }
    label.textContent = "In detail";
    section.append(top);
    const withPage = (node, field, index) => withMarker(node, insight.pages?.[field]?.[index]);
    // The first four main results are in the key points; only the rest are listed here.
    const parts = overviewSections(insight.summary).map((part) => part.field === "results" ? { ...part, offset: 4, paragraphs: part.paragraphs.slice(4) } : part).filter((part) => part.paragraphs.length);
    if (!parts.length) return null;
    for (const part of parts) {
      section.append(el("h4", "paper-overview-heading", part.heading));
      if (part.field === "method" && part.paragraphs.length > 1) {
        const steps = el("ol", "paper-overview-steps");
        part.paragraphs.forEach((text, index) => steps.append(withPage(el("li", "", text), part.field, index)));
        section.append(steps);
      } else part.paragraphs.forEach((text, index) => section.append(withPage(el("p", "", text), part.field, index + (part.offset ?? 0))));
    }
    return section;
  }

  // Key equations: the formula, what it says, its symbols and a step-by-step walkthrough.
  function equationsSection() {
    const equations = hasInsight(insight) && Array.isArray(insight.summary.equations) ? insight.summary.equations.filter((item) => cleanText(item?.latex)) : [];
    if (!equations.length) return null;
    const section = el("section", "paper-equations");
    section.setAttribute("aria-labelledby", "equations-label");
    const label = el("h3", "section-label", "Key equations");
    label.id = "equations-label";
    section.append(label);
    equations.slice(0, 6).forEach((item, index) => {
      const card = el("article", "paper-equation");
      card.append(el("h4", "paper-equation-title", cleanText(item.title) || `Equation ${index + 1}`), el("p", "paper-equation-formula", `\\[${item.latex}\\]`));
      const where = withMarker(el("p", "paper-equation-source", cleanText(item.reference)), insight.pages?.equations?.[index]);
      if (where.childNodes.length) card.append(where);
      if (cleanText(item.explanation)) card.append(el("p", "", cleanText(item.explanation)));
      const symbols = (Array.isArray(item.symbols) ? item.symbols : []).filter((symbol) => cleanText(symbol?.symbol));
      if (symbols.length) {
        const list = el("ul", "paper-equation-symbols");
        for (const symbol of symbols.slice(0, 12)) list.append(el("li", "", `\\(${symbol.symbol}\\): ${cleanText(symbol.meaning)}`));
        card.append(list);
      }
      const steps = (Array.isArray(item.steps) ? item.steps : []).map(cleanText).filter(Boolean);
      if (steps.length) {
        const walk = el("details", "paper-equation-walk");
        const list = el("ol");
        for (const step of steps.slice(0, 10)) list.append(el("li", "", step));
        walk.append(el("summary", "", "Walk through it"), list);
        card.append(walk);
      }
      section.append(card);
    });
    return section;
  }

  function readingGuideSection() {
    const steps = hasInsight(insight) && Array.isArray(insight.summary.readingGuide) ? insight.summary.readingGuide.map(cleanText).filter(Boolean) : [];
    if (!steps.length) return null;
    const section = el("section", "paper-reading-guide");
    section.setAttribute("aria-labelledby", "guide-label");
    const label = el("h3", "section-label", "How to read it");
    label.id = "guide-label";
    const list = el("ol", "paper-overview-steps");
    steps.slice(0, 8).forEach((text, index) => list.append(withMarker(el("li", "", text), insight.pages?.readingGuide?.[index])));
    section.append(label, list);
    return section;
  }

  // Ask about this figure: the reader on the figure's page, with the figure quoted in Ask (accounts that may ask).
  function askAbout() {
    if (!canAskPi(identity.role) || insight.status === "restricted") return undefined;
    return (item) => location.assign(paperViewHref(paper.id, item.page, { askFigure: item.n }));
  }

  function figuresSection() {
    const section = el("section", "paper-figures");
    section.setAttribute("aria-labelledby", "figures-label");
    section.hidden = true;
    const label = el("h3", "section-label", "Figures");
    label.id = "figures-label";
    section.append(label);
    return section;
  }

  // The PDF's figures, made in the background on first view: ask a few times, then quietly go without them.
  async function loadFigures() {
    for (let attempt = 0; attempt < 8; attempt++) {
      let result;
      try { result = await api(`/api/papers/${paper.id}/figures`); } catch { return []; }
      if (result.status === "ready") return result.figures;
      if (result.status !== "pending" || !root.isConnected) return [];
      await pause(4000);
      if (!root.isConnected) return [];
    }
    return [];
  }

  function fillFigures(items) {
    if (!items.length || !root.isConnected) return;
    galleryFigures = items;
    const strip = el("ul", "paper-figure-strip");
    items.forEach((item, index) => {
      const open = el("button", "paper-figure-thumb");
      open.type = "button";
      open.setAttribute("aria-label", `${item.label}, page ${item.page}: open larger`);
      const image = el("img");
      image.src = item.image;
      image.alt = "";
      image.decoding = "async";
      image.loading = "lazy";
      open.append(image, el("span", "paper-figure-thumb-label", `${item.label} · p.${item.page}`));
      open.addEventListener("click", () => openFigureLightbox({ figures: items, index, paperId: paper.id, onAsk: askAbout() }));
      const entry = el("li");
      entry.append(open);
      strip.append(entry);
    });
    gallery.append(strip);
    gallery.hidden = false;
  }

  // Made in the background on first view: ask a few times, then quietly go without it.
  async function fillKeyFigure(slot, attempt = 0) {
    let result;
    try { result = await api(`/api/papers/${paper.id}/key-figure`); } catch { return; }
    if (result.status === "pending" && attempt < 4) { setTimeout(() => { if (slot.isConnected) fillKeyFigure(slot, attempt + 1); }, 4000); return; }
    if (result.status !== "ready") return;
    const { label, page, caption } = result.figure;
    const text = figureCaptionText(caption);
    const image = el("img");
    image.src = result.image;
    image.alt = `${label} from the paper: ${text.slice(0, 160)}`;
    image.decoding = "async";
    const figcaption = el("figcaption");
    figcaption.append(el("strong", "", label), ` · page ${page}. `, text);
    // Not lazy: a lazy image inside the hidden figure would never load.
    image.addEventListener("load", () => { slot.hidden = false; }, { once: true });
    // Opens the lightbox on the same figure in the gallery (same page and label), otherwise on this figure alone.
    const open = el("button", "paper-key-figure-open");
    open.type = "button";
    open.setAttribute("aria-label", `${label}, page ${page}: open larger`);
    open.append(image);
    open.addEventListener("click", () => {
      const index = galleryFigures.findIndex((item) => item.page === page && item.label === label);
      if (index >= 0) openFigureLightbox({ figures: galleryFigures, index, paperId: paper.id, onAsk: askAbout() });
      else openFigureLightbox({ figures: [{ page, label, caption, image: result.image }], paperId: paper.id });
    });
    slot.replaceChildren(open, figcaption);
  }

  function inLibrary() {
    const box = el("section", "paper-in-library");
    box.setAttribute("aria-labelledby", "in-library-label");
    const label = el("h3", "section-label", "In our library");
    label.id = "in-library-label";
    const list = el("ul");
    const who = paper.owner?.id && paper.owner.id === identity.accountId ? "you" : paper.owner?.name || "a member";
    list.append(el("li", "", `Added by ${who}${paper.createdAt ? ` on ${dateLabel(paper.createdAt)}` : ""}.`));
    if (researchMaps?.length) {
      const maps = el("li", "", `In research map${researchMaps.length === 1 ? "" : "s"} `);
      researchMaps.slice(0, 4).forEach((map, index) => { if (index) maps.append(", "); maps.append(link(`/research.html?id=${encodeURIComponent(map.id)}`, map.question)); });
      maps.append(".");
      list.append(maps);
    } else if (contributor) {
      const maps = el("li", "", "Not in a research map yet · ");
      maps.append(link(`/research.html?papers=${paper.id}`, "start one"));
      list.append(maps);
    }
    // The account's Writer projects that cite this paper (shown once Writer answers; contributors only).
    if (contributor) {
      const cited = el("li");
      cited.hidden = true;
      list.append(cited);
      api(`/api/writing/uses?paperId=${encodeURIComponent(paper.id)}`).then((result) => {
        const projects = (result?.projects || []).filter((project) => project.keys?.length);
        if (!projects.length) return;
        cited.append("Cited in your Writer project" + (projects.length === 1 ? " " : "s "));
        projects.slice(0, 5).forEach((project, index) => {
          if (index) cited.append(", ");
          const go = link(project.url, project.name);
          go.target = "_blank";
          go.rel = "noopener";
          cited.append(go, ` (\\cite{${project.keys[0]}})`);
        });
        if (projects.length > 5) cited.append(` and ${projects.length - 5} more`);
        cited.append(".");
        cited.hidden = false;
      }).catch(() => {});
    }
    const connected = el("li", "", "Looking for connected papers…");
    connected.dataset.slot = "connections";
    list.append(connected);
    box.append(label, list);
    return box;
  }

  function fillConnections(items) {
    const slot = library.querySelector('[data-slot="connections"]');
    if (!items) { slot.textContent = "Connections are unavailable right now."; return; }
    if (!items.length) { slot.textContent = "No connected papers in the library yet."; return; }
    slot.replaceChildren(document.createTextNode(`Connected to ${items.length} paper${items.length === 1 ? "" : "s"} here, most strongly `));
    items.slice(0, 2).forEach((item, index) => { if (index) slot.append(" and "); slot.append(paperLink(item.node, item.node.title)); });
    slot.append(".");
  }

  function relatedSection() {
    const section = el("section", "paper-related");
    section.setAttribute("aria-labelledby", "related-label");
    const label = el("h3", "section-label", "Related in the library");
    label.id = "related-label";
    section.append(label, el("p", "paper-related-status", "Finding related papers…"));
    return section;
  }

  function fillRelated(items) {
    const status = related.querySelector(".paper-related-status");
    if (!items) { status.textContent = "Related papers are unavailable right now."; return; }
    if (!items.length) { status.textContent = "No related papers in the library yet."; return; }
    status.remove();
    const list = el("ol", "paper-related-list");
    items.forEach(({ node, edge }, index) => {
      const item = el("li");
      if (index >= 5) item.hidden = true;
      item.append(paperLink(node, node.title, "paper-related-title"));
      const reason = edge.reasons?.[0];
      const why = reason?.label ? (reason.kind === "insight" ? `Similar ${String(reason.label).toLocaleLowerCase()}` : `Both about ${reason.label}`) : "";
      item.append(el("span", "paper-related-meta", [node.year, why].filter(Boolean).join(" · ")));
      list.append(item);
    });
    related.append(list);
    if (items.length > 5) {
      const more = button(`Show ${Math.min(items.length, 15) - 5} more`, "button ghost paper-related-more", () => { for (const item of list.children) item.hidden = false; more.remove(); });
      related.append(more);
    }
  }

  function citeSection() {
    const section = el("section", "paper-side-group paper-cite");
    section.setAttribute("aria-labelledby", "cite-label");
    const label = el("h3", "section-label", "Cite");
    label.id = "cite-label";
    const bib = el("pre", "paper-bibtex", "Loading BibTeX…");
    bib.tabIndex = 0;
    bib.setAttribute("aria-label", "BibTeX");
    const copy = button("Copy BibTeX", "button ghost", async () => {
      try { await navigator.clipboard.writeText(bib.textContent); toast("BibTeX copied"); } catch { toast("Copy failed.", true); }
    });
    section.append(label, bib, copy);
    fetch(`/api/export/bibtex?ids=${paper.id}`, { credentials: "same-origin" }).then((response) => response.ok ? response.text() : Promise.reject()).then((text) => { bib.textContent = text.trim(); }).catch(() => { bib.textContent = "BibTeX is unavailable."; });
    return section;
  }

  // At a glance: venue, length, code, data and your tags, from what the library already knows.
  async function factsGroup() {
    const group = el("section", "paper-side-group paper-facts");
    group.setAttribute("aria-labelledby", "facts-label");
    const label = el("h3", "section-label", "At a glance");
    label.id = "facts-label";
    const list = el("dl", "paper-facts-list");
    const row = (term, ...values) => {
      const items = values.flat().filter((value) => value !== "" && value !== null && value !== undefined);
      if (!items.length) return;
      const value = el("dd");
      items.forEach((item, index) => { if (index) value.append(", "); value.append(item); });
      list.append(el("dt", "", term), value);
    };
    const venue = cleanText(paper.journal || paper.booktitle) || (collection.kind === "library" ? "" : collection.short);
    row("Venue", venue);
    if (Number.isInteger(facts?.pages) && facts.pages > 0) row("Length", `${facts.pages} page${facts.pages === 1 ? "" : "s"}`);
    const code = (paper.githubUrls ?? []).slice(0, 2).map((url) => {
      const anchor = link(url, url.replace(/^https?:\/\/(www\.)?github\.com\//, "").replace(/\/$/, ""));
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      return anchor;
    });
    row("Code", code.length ? code : ["None found"]);
    if (hasInsight(insight)) {
      const summary = insight.summary;
      const data = datasetMentions([summary.results, summary.method, summary.contributions, summary.tldr, paper.abstract].map((value) => Array.isArray(value) ? value : [value]));
      row("Data & benchmarks", data.length ? data : ["None named in the overview"]);
      const keywords = (Array.isArray(summary.keywords) ? summary.keywords : []).map(cleanText).filter(Boolean).slice(0, 8);
      if (keywords.length) row("Keywords", keywords.map((word) => el("span", "paper-fact-chip", word)));
    }
    // Your private and shared tags, each with the colour you gave it (Finder-style).
    const look = await tagLook();
    const tags = [
      ...(paper.privateTags ?? []).map((tag) => ({ name: cleanText(tag), key: `private:${tag}` })),
      ...(paper.sharedTags ?? []).map((tag) => { const name = cleanText(typeof tag === "string" ? tag : tag?.name); return { name, key: look.sharedKeys[name] ?? "" }; }),
    ].filter((tag, index, all) => tag.name && all.findIndex((other) => other.name === tag.name && other.key === tag.key) === index);
    if (tags.length) row("Your tags", tags.slice(0, 8).map((tag) => { const chip = el("span", "paper-fact-chip"); const color = look.colors[tag.key]; if (color) chip.append(tagDot(color), " "); chip.append(tag.name); return chip; }));
    if (!list.children.length) return null;
    group.append(label, list);
    return group;
  }

  // The viewer's tag colours and this paper's shared-tag ids (names → keys), for the dots on "Your tags".
  async function tagLook() {
    if (!contributor) return { colors: {}, sharedKeys: {} };
    try {
      const [preferences, shared] = await Promise.all([api("/api/tag-preferences"), api("/api/shared-tags")]);
      const sharedKeys = {};
      for (const tag of shared) if ((tag.paperIds ?? []).includes(paper.id)) sharedKeys[tag.name] = `shared:${tag.id}`;
      return { colors: preferences.colors ?? {}, sharedKeys };
    } catch { return { colors: {}, sharedKeys: {} }; }
  }
}

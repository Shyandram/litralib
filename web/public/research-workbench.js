import {createEvidenceReview} from "./evidence-review.js?v=1";
import { investigationCoverage, investigationMindMap, investigationMarkdown, researchFieldLabels, researchPositions, researchEvidenceLabel } from "./research-model.js?v=5";
import { createResearchGraphView } from "./research-graph-view.js?v=10";
import { createResearchExplorer } from "./research-explorer.js?v=6";

const el = (tag, cls = "", text) => { const element = document.createElement(tag); element.className = cls; if (text !== undefined) element.textContent = text; return element; };
const button = (text, action, cls = "button ghost") => { const element = el("button", cls, text); element.type = "button"; element.addEventListener("click", action); return element; };
const field = (label, input) => { const element = el("label", "research-field", label); element.append(input); return element; };
const uuid = () => crypto.randomUUID();
const blank = paperIds => ({ question: "", subquestions: [], paperIds, findings: [], answer: "", nextSteps: "" });

export function createResearchWorkbench({ host, api, openPaper, initialPaperIds = [] }) {
  let active = true, dirty = false, busy = false, draft = blank(initialPaperIds.slice(0, 12)), contexts = [], currentTab = initialPaperIds.length ? "compare" : "start", facet = "method", targetQuestion = "", searchTimer, searchVersion = 0, contextVersion = 0;
  let started = Boolean(initialPaperIds.length), evidenceFilter = "all";
  const controller = new AbortController();
  let graphView, explorer, exploration = {};
  const beforeUnload = event => { if (dirty) { event.preventDefault(); event.returnValue = ""; } };
  window.addEventListener("beforeunload", beforeUnload);
  const call = (url, options = {}) => api(url, { ...options, signal: controller.signal });
  const root = el("section", "research-workbench"); root.setAttribute("aria-label", "Private research question workbench");
  const status = el("p", "research-status", "Loading your investigations…"); status.setAttribute("role", "status");
  const toolbar = el("div", "research-toolbar"), saved = el("select"); saved.setAttribute("aria-label", "Open a saved investigation");
  const saveButton = button("Save", save, "button primary research-save"); saveButton.setAttribute("aria-label", "Save investigation");
  const newButton = button("New question", () => { if (!leave()) return; cancelAnswer(); exploration = {}; draft = blank([]); contexts = []; dirty = false; started = false; currentTab = "start"; targetQuestion = ""; files.open = false; paintDraft(); });
  const exportButton = button("Export brief", exportBrief);
  const removeButton = button("Delete", remove, "button ghost research-delete"); removeButton.hidden = true;
  const files = el("details", "research-files"), fileActions = el("div", "research-file-actions");
  files.append(el("summary", "", "My questions"), fileActions); fileActions.append(saved, newButton, exportButton, removeButton); toolbar.append(files, saveButton);
  const question = el("textarea"); question.id = "research-question"; question.rows = 2; question.maxLength = 800; question.placeholder = "What are you trying to understand, test or decide?";
  question.addEventListener("input", () => { draft.question = question.value; updateDefinition(); markDirty(); });
  const intro = el("p", "muted research-start-help", "Find relevant papers, save useful passages, then write your answer.");
  const subquestions = el("div", "research-subquestions");
  const subInput = el("input"); subInput.maxLength = 500; subInput.setAttribute("aria-label", "New subquestion"); subInput.placeholder = "Break the question into something you can check";
  const addSub = () => { const text = subInput.value.trim(); if (!text) return; if (draft.subquestions.length >= 12) return message("Use up to 12 subquestions."); draft.subquestions.push({ id: uuid(), text }); subInput.value = ""; markDirty(); drawSubquestions(); drawPanel(); };
  subInput.addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); addSub(); } });
  const subControls = el("div", "research-subquestion-controls"); subControls.append(subInput, button("Add subquestion", addSub));
  subControls.append(button("Use question prompts", () => {
    const prompts = ["What outcome, setting and success criterion define the problem?", "Which mechanisms or assumptions could explain it?", "Which evidence supports or challenges each explanation?", "Under which conditions does the explanation fail?", "What observation or experiment would distinguish the alternatives?"];
    for (const text of prompts) if (draft.subquestions.length < 12 && !draft.subquestions.some(q => q.text === text)) draft.subquestions.push({ id: uuid(), text });
    markDirty(); drawSubquestions(); drawPanel();
  }));
  const decomposition = el("details", "research-decomposition");
  decomposition.append(el("summary", "", "Add subquestions (optional)"), subquestions, subControls);
  const tabs = el("nav", "research-tabs"); tabs.setAttribute("aria-label", "Investigation views");
  for (const [index, value, label] of [[1, "explore", "Find papers"], [2, "evidence", "Saved evidence"], [3, "answer", "My answer"]]) { const tab = button(label, () => navigate(value)); const number = el("span", "research-step-number", index); number.setAttribute("aria-hidden", "true"); tab.prepend(number); tab.dataset.researchTab = value; tabs.append(tab); }
  const stepHint = el("p", "research-step-hint");
  const review = el("div", "research-review-host");
  const panel = el("div", "research-panel");
  const answer = el("textarea"); answer.id = "research-answer"; answer.rows = 4; answer.maxLength = 8000; answer.placeholder = "Your current answer, its conditions, and what remains uncertain";
  const nextSteps = el("textarea"); nextSteps.id = "research-next-steps"; nextSteps.rows = 3; nextSteps.maxLength = 4000; nextSteps.placeholder = "Which paper, experiment, assumption or counterexample should you check next?";
  answer.addEventListener("input", () => { draft.answer = answer.value; markDirty(); }); nextSteps.addEventListener("input", () => { draft.nextSteps = nextSteps.value; markDirty(); });
  const conclusion = el("details", "research-conclusion"); conclusion.open = true;
  const answerSources=el("div", "research-answer-sources");answerSources.setAttribute("aria-label","Cited evidence");
  conclusion.append(el("summary", "", "Working answer & next steps"), field("Working answer — your interpretation", answer), field("Next steps", nextSteps), answerSources);
  const definition = el("details", "research-definition"); definition.open = true;
  const definitionSummary = el("summary", "", "Define the research question");
  const startButton = button("Find relevant papers", () => { if (!draft.question.trim()) return question.focus(); if (exploration.result?.question !== draft.question.trim()) exploration.result = null; exploration.query = draft.question; exploration.autoRetrieve = true; navigate("explore"); }, "button primary research-start");
  const manual = button("Choose papers myself", () => navigate("compare"), "button ghost research-manual");
  question.placeholder = "For example: When does this method work, and where does it fail?";
  definition.append(definitionSummary, intro, field("What do you want to understand?", question), startButton, manual, decomposition);
  definition.addEventListener("toggle", () => { if (!started && !definition.open) definition.open = true; updateDefinition(); });
  root.append(toolbar, status, definition, tabs, stepHint, review, panel, conclusion); host.replaceChildren(root);

  function message(text) { if (active) status.textContent = text; }
  function markDirty() { dirty = true; message("Unsaved changes"); updateSteps(); saveButton.disabled = busy || !draft.question.trim(); }
  function setBusy(value) { busy = value; toolbar.querySelectorAll("button, select").forEach(control => { control.disabled = value; }); removeButton.disabled = value; saveButton.disabled = value || !draft.question.trim(); }
  function updateDefinition() { const label = !started ? "Start with a question" : definition.open ? "Edit your question" : draft.question.trim() || "Your research question"; definitionSummary.textContent = label.length > 160 ? `${label.slice(0, 157)}…` : label; definitionSummary.title = draft.question; }
  function navigate(value) { if(value === "evidence") evidenceFilter="all"; started = true; currentTab = value; files.open = false; if (draft.question.trim()) definition.open = false; conclusion.open = value === "answer"; drawPanel(); }
  function updateSteps() {
    drawReview(); drawAnswerSources();
    tabs.hidden = panel.hidden = !started; stepHint.hidden = !started || (currentTab === "explore" && Boolean(exploration.result)); conclusion.hidden = !started || currentTab !== "answer";
    const selected = currentTab === "compare" ? "explore" : currentTab === "map" ? "evidence" : currentTab;
    tabs.querySelectorAll("button").forEach(tab => { tab.setAttribute("aria-pressed", String(tab.dataset.researchTab === selected)); if (tab.dataset.researchTab === "evidence") { tab.lastChild.textContent = draft.findings.length ? `Saved evidence (${draft.findings.length})` : "Saved evidence"; } });
    stepHint.textContent = { explore: "Choose a paper to read its evidence.", compare: "Compare the same part of each paper.", evidence: "Review the passages you saved and what they mean.", map: "Follow each question to its saved passages.", answer: "Write what the evidence suggests and what remains uncertain." }[currentTab] || "";
  }
  function filterEvidence(value) {
    if(currentTab!=="evidence") navigate("evidence");
    evidenceFilter=value;
    const select=panel.querySelector(".research-evidence-filter");if(select)select.value=value;
    applyEvidenceFilter();
  }
  function drawReview() {
    review.hidden=!started || !["evidence","answer"].includes(currentTab);
    if(review.hidden)return;
    review.replaceChildren(createEvidenceReview({findings:draft.findings.map(note=>({paperId:note.evidence.paperId,state:note.evidence.state,kind:note.evidence.kind,position:note.position})),hasAnswer:Boolean(draft.answer.trim()),onFilter:filterEvidence,onAction:action=>{
      if(["changed","unresolved"].includes(action))filterEvidence(action);
      else if(action==="original"){facet="highlights";navigate("compare");}
      else if(["write","next"].includes(action)){navigate("answer");(action==="next"?nextSteps:answer).focus();}
      else {navigate("explore");message(action==="challenge"?"Look for conditions, limitations or counterexamples. Similarity does not imply agreement.":"Find papers and save a passage relevant to the question.");}
    }}));
  }
  function applyEvidenceFilter() {
    let visible=0;
    for(const card of panel.querySelectorAll(".research-finding")){
      const note=draft.findings.find(item=>`research-finding-${item.id}`===card.id);
      card.hidden=evidenceFilter!=="all" && (evidenceFilter==="changed"?note.evidence.state==="current":note.evidence.state!=="current" || note.position!==evidenceFilter);
      if(!card.hidden)visible++;
    }
    const empty=panel.querySelector(".research-filter-empty");if(empty)empty.hidden=!draft.findings.length || visible>0;
  }
  function drawAnswerSources() {
    answerSources.replaceChildren();
    for(const id of new Set([...draft.answer.matchAll(/\[evidence ([a-f0-9-]+)\]/gi)].map(match=>match[1]))){
      const note=draft.findings.find(item=>item.id===id);
      if(!note){answerSources.append(el("p","muted","A cited evidence note is no longer in this investigation."));continue;}
      answerSources.append(button(`Inspect citation: ${note.evidence.source?.title || "Saved passage"} · ${note.evidence.state}`,()=>{navigate("evidence");panel.querySelector(`#research-finding-${id}`)?.scrollIntoView({block:"center"});}));
    }
  }
  function cancelAnswer() { if (["queued", "running"].includes(exploration.job?.status)) api(`/api/research/answers/${exploration.job.id}`, { method: "DELETE" }).catch(() => {}); }
  function leave() { if (dirty) return window.confirm("Discard unsaved investigation changes?"); return !["queued", "running"].includes(exploration.job?.status) || window.confirm("Cancel the running AI answer and leave? Accepted requests count toward Pi allowance."); }
  async function refreshSaved() {
    const list = await call("/api/research/workspaces"); if (!active) return;
    saved.replaceChildren(); const placeholder = el("option", "", "Open a saved investigation…"); placeholder.value = ""; saved.append(placeholder);
    for (const item of list) { const option = el("option", "", item.question); option.value = item.id; saved.append(option); }
    saved.value = draft.id ?? "";
  }
  async function loadSaved(id) {
    if (!id || !leave()) { saved.value = draft.id ?? ""; return; }
    setBusy(true);
    try { const value = await call(`/api/research/workspaces/${id}`); if (!active) return; cancelAnswer(); exploration = {}; draft = value; dirty = false; started = true; currentTab = draft.findings.length ? "evidence" : "explore"; files.open = false; await loadEvidence(); paintDraft(); message("Saved investigation opened."); }
    catch (error) { message(error.message); } finally { if (active) setBusy(false); }
  }
  saved.addEventListener("change", () => loadSaved(saved.value));
  async function save() {
    if (busy || !draft.question.trim()) { question.focus(); return false; }
    setBusy(true);
    const snapshot = JSON.stringify(draft);
    try {
      const value = await call(`/api/research/workspaces${draft.id ? `/${draft.id}` : ""}`, { method: draft.id ? "PATCH" : "POST", body: draft });
      if (!active) return false;
      if (JSON.stringify(draft) === snapshot) { draft = value; dirty = false; }
      else { draft.id = value.id; draft.revision = value.revision; }
      await refreshSaved(); removeButton.hidden = false;
      message(dirty ? "Earlier changes saved. Save again for your latest edits." : "Investigation saved privately.");
      if (!dirty) { started = true; definition.open = false; if (currentTab === "start") { currentTab = "explore"; drawPanel(); } else if (currentTab !== "explore") drawPanel(); else updateSteps(); }
      return !dirty;
    } catch (error) { message(error.message); return false; } finally { if (active) setBusy(false); }
  }
  async function remove() {
    if (!draft.id || !window.confirm("Delete this private investigation and its evidence notes? Papers remain in the library.")) return;
    setBusy(true);
    try { await call(`/api/research/workspaces/${draft.id}`, { method: "DELETE", body: { revision: draft.revision } }); if (!active) return; cancelAnswer(); exploration = {}; draft = blank([]); contexts = []; dirty = false; started = false; currentTab = "start"; files.open = false; paintDraft(); await refreshSaved(); message("Investigation deleted. Library papers are unchanged."); }
    catch (error) { message(error.message); } finally { if (active) setBusy(false); }
  }
  async function exportBrief() {
    if (dirty || !draft.id) { if (!await save()) return; }
    try {
      const value = await call(`/api/research/workspaces/${draft.id}`); if (!active) return;
      const url = URL.createObjectURL(new Blob([investigationMarkdown(value)], { type: "text/markdown;charset=utf-8" }));
      const link = el("a"); link.href = url; link.download = "research-investigation.md"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      message("Brief exported with source labels, excerpt versions and your assessments.");
    } catch (error) { message(error.message); }
  }
  async function goToPaper(id) { if (dirty && !await save()) return; if (active) openPaper(id); }
  function paintDraft() {
    if (!draft.subquestions.some(item => item.id === targetQuestion)) targetQuestion = "";
    question.value = draft.question; answer.value = draft.answer; nextSteps.value = draft.nextSteps; saved.value = draft.id ?? ""; removeButton.hidden = !draft.id;
    definition.open = !started || !draft.question.trim(); updateDefinition();
    drawSubquestions(); drawPanel(); setBusy(busy);
  }
  function drawSubquestions() {
    subquestions.replaceChildren();
    for (const item of draft.subquestions) {
      const row = el("div", "research-subquestion"), input = el("input"); input.value = item.text; input.maxLength = 500; input.setAttribute("aria-label", "Subquestion");
      input.addEventListener("input", () => { item.text = input.value; markDirty(); });
      input.addEventListener("change", drawPanel);
      row.append(input, button("Remove", () => { draft.subquestions = draft.subquestions.filter(q => q.id !== item.id); if (draft.canvas) { draft.canvas.edges = draft.canvas.edges.filter(e => e.source !== item.id && e.target !== item.id); delete draft.canvas.layout?.[item.id]; } draft.findings.forEach(note => { if (note.subquestionId === item.id) note.subquestionId = ""; }); if (targetQuestion === item.id) targetQuestion = ""; markDirty(); drawSubquestions(); drawPanel(); }));
      subquestions.append(row);
    }
  }
  let searchInput;
  async function searchPapers() {
    if (currentTab !== "compare") return;
    const version = ++searchVersion, search = searchInput?.value.trim() ?? "";
    try {
      const data = await call(`/api/research/papers?search=${encodeURIComponent(search)}`);
      if (!active || version !== searchVersion || currentTab !== "compare") return;
      const results = panel.querySelector(".research-candidates"); if (!results) return; results.replaceChildren();
      const shown = data.papers.slice(0, 12);
      for (const paper of shown) {
        const label = el("label", "research-candidate"), checkbox = el("input"); checkbox.type = "checkbox"; checkbox.checked = draft.paperIds.includes(paper.id);
        const copy = el("span"); copy.append(el("strong", "", paper.title), el("small", "", [paper.year, paper.authors].filter(Boolean).join(" · ")));
        checkbox.addEventListener("change", async () => {
          if (checkbox.checked && draft.paperIds.length >= 12) { checkbox.checked = false; return message("Compare up to 12 papers at a time."); }
          if (!checkbox.checked && draft.findings.some(note => note.evidence.paperId === paper.id)) { checkbox.checked = true; return message("Remove this paper's evidence notes before removing the paper."); }
          draft.paperIds = checkbox.checked ? [...draft.paperIds, paper.id] : draft.paperIds.filter(id => id !== paper.id); markDirty();
          try { await loadEvidence(); if (active) drawComparison(); } catch (error) { if (active) message(error.message); }
        });
        label.append(checkbox, copy); results.append(label);
      }
      results.prepend(el("p", "muted", `${shown.length} of ${data.total} matching papers. Search by keywords, title, author or tags to narrow the library.`));
    } catch (error) { if (active && version === searchVersion) message(error.message); }
  }
  async function loadEvidence() {
    const version = ++contextVersion, ids = draft.paperIds.join(",");
    const data = await call(`/api/research/evidence?ids=${encodeURIComponent(ids)}`);
    if (!active || version !== contextVersion || ids !== draft.paperIds.join(",")) return;
    contexts = data.papers;
    if (draft.id && !dirty) {
      const workspaceId = draft.id, saved = await call(`/api/research/workspaces/${workspaceId}`);
      if (!active || version !== contextVersion) return;
      if (draft.id === workspaceId && !dirty) draft.findings = saved.findings;
    }
    for (const note of draft.findings) {
      if (!data.insightsAllowed && note.evidence.kind === "insight") note.evidence = { ...note.evidence, quote: "", source: null, state: "restricted" };
      else {
        const paper = contexts.find(item => item.id === note.evidence.paperId);
        note.evidence.state = !paper ? "missing-paper" : paper.versions[note.evidence.field] !== note.evidence.version || (note.evidence.kind === "insight" && paper.status === "outdated") ? "outdated" : "current";
      }
    }
  }
  function drawPanel() {
    if (!active) return;
    root.classList.toggle("research-graph-mode", ["map", "explore"].includes(currentTab));
    graphView?.destroy(); graphView = null; explorer?.destroy(); explorer = null;
    updateSteps();
    searchVersion++; panel.replaceChildren();
    if (currentTab === "explore") drawExplorer(); else if (currentTab === "compare") drawComparePanel(); else if (currentTab === "evidence") drawEvidenceBoard(); else if (currentTab === "map") drawMap();
  }
  function captureRetrieved(item, quiet = false) {
    if (!draft.question.trim()) { definition.open = true; question.focus(); message("Define the research question before capturing evidence."); return false; }
    const e = item.evidence;
    if (draft.findings.some(note => note.subquestionId === targetQuestion && ["paperId", "field", "index", "version"].every(key => note.evidence[key] === e[key]))) { if (!quiet) message("This evidence is already captured for the question."); return true; }
    if (draft.findings.length >= 80 || (!draft.paperIds.includes(e.paperId) && draft.paperIds.length >= 12)) { message("Keep up to 12 comparison papers and 80 evidence notes."); return false; }
    if (!draft.paperIds.includes(e.paperId)) draft.paperIds.push(e.paperId);
    draft.findings.push({ id: uuid(), subquestionId: targetQuestion, position: "unresolved", note: "", evidence: structuredClone(e) }); markDirty();
    if (!quiet) message("Passage added to Saved evidence."); return true;
  }
  function drawExplorer() {
    if (draft.paperIds.length) panel.append(button(`Compare selected papers (${draft.paperIds.length})`, () => navigate("compare"), "button ghost research-compare-link"));
    explorer = createResearchExplorer({ host: panel, api: call, question: draft.question, paperIds: () => [...draft.paperIds], state: exploration, openPaper: goToPaper, onReview: () => navigate("evidence"), onResults: updateSteps,
      onCapture: item => captureRetrieved(item), onAddPaper: async id => {
        if (draft.paperIds.includes(id)) { message("This paper is already in the comparison."); return true; }
        if (draft.paperIds.length >= 12) return message("Compare up to 12 papers.");
        draft.paperIds.push(id); markDirty(); try { await loadEvidence(); message("Paper added. Open Compare selected papers to inspect it alongside your other papers."); return true; } catch (error) { message(error.message); return false; }
      }, onUseAnswer: async job => {
        const used = new Set(job.answer.claims.flatMap(claim => claim.evidenceIds)), sources = job.retrieval.evidence.filter(item => used.has(item.id));
        if (new Set([...draft.paperIds, ...sources.map(item => item.evidence.paperId)]).size > 12 || draft.findings.length + sources.length > 80) return message("Make room for the answer's sources: use up to 12 papers and 80 evidence notes.");
        if (!draft.question.trim()) return message("Define the research question before using an answer.");
        const fresh = await call(`/api/research/answers/${job.id}`).catch(error => { message(error.message); return null; });
        if (!active || !fresh || fresh.status !== "completed") return message("The answer's evidence changed or is unavailable. Retrieve again.");
        if (!draft.question.trim()) return message("Define the research question before using the answer.");
        if (new Set([...draft.paperIds, ...sources.map(item => item.evidence.paperId)]).size > 12 || draft.findings.length + sources.length > 80) return message("Make room for the answer's sources before using it.");
        sources.forEach(item => captureRetrieved(item, true));
        // Stable finding IDs keep exported references meaningful after E1/E2 change on a later retrieval.
        draft.answer = `Explored question: ${job.question}\n\n` + job.answer.claims.map(claim => claim.text + " " + claim.evidenceIds.map(id => { const item = sources.find(item => item.id === id); const note = draft.findings.find(note => ["paperId", "field", "index", "version"].every(key => note.evidence[key] === item.evidence[key])); return `[evidence ${note.id}]`; }).join(" ")).join("\n\n");
        draft.nextSteps = job.answer.uncertainties.join("\n"); answer.value = draft.answer; nextSteps.value = draft.nextSteps; markDirty(); navigate("answer");
        message("AI draft added. Review it, then Save.");
      } });
  }
  function drawComparePanel() {
    const searchBox = el("details", "research-paper-search"); searchBox.open = !draft.paperIds.length;
    searchBox.append(el("summary", "", `Choose library papers (${draft.paperIds.length}/12)`));
    searchInput = el("input"); searchInput.type = "search"; searchInput.setAttribute("aria-label", "Search papers for comparison"); searchInput.placeholder = "Keywords, title, author or public-tag abbreviation";
    searchInput.addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(searchPapers, 180); });
    searchBox.append(searchInput, el("div", "research-candidates")); panel.append(searchBox);
    const controls = el("div", "research-comparison-controls"), select = el("select"); select.setAttribute("aria-label", "Comparison dimension");
    for (const [value, label] of Object.entries(researchFieldLabels)) { const option = el("option", "", label); option.value = value; select.append(option); }
    select.value = facet; select.addEventListener("change", () => { facet = select.value; drawComparison(); });
    const target = el("select"); target.setAttribute("aria-label", "Evidence target question");
    for (const q of [{ id: "", text: "Overall question" }, ...draft.subquestions]) { const option = el("option", "", q.text); option.value = q.id; target.append(option); }
    target.value = targetQuestion; target.addEventListener("change", () => { targetQuestion = target.value; });
    controls.append(field("Compare", select), field("Capture evidence for", target), button("Refresh evidence", async () => { try { await loadEvidence(); drawComparison(); message("Evidence refreshed. Captured excerpts keep their original versions."); } catch (error) { message(error.message); } }));
    panel.append(controls, el("div", "research-comparison")); drawComparison(); searchPapers();
  }
  function drawComparison() {
    const comparison = panel.querySelector(".research-comparison"); if (!comparison) return;
    comparison.replaceChildren();
    if (!draft.paperIds.length) comparison.append(el("p", "muted", "Choose papers to compare the same question across their problems, methods, results and limitations."));
    for (const paperId of draft.paperIds) {
      const paper = contexts.find(item => item.id === paperId), card = el("article", "research-paper"); card.dataset.paperId = paperId;
      if (!paper) { card.append(el("h3", "", "Paper unavailable")); comparison.append(card); continue; }
      const sourceKind = facet === "abstract" ? "abstract" : facet === "highlights" ? "highlight" : "insight";
      card.append(el("h3", "", paper.title), el("p", "muted", [paper.year, paper.authors].filter(Boolean).join(" · ")), el("p", "research-source-status", `${sourceKind === "insight" ? `Insights: ${paper.status}. ` : ""}${researchEvidenceLabel(sourceKind)}.`));
      if (facet === "highlights") card.append(el("p", "muted", `Showing up to 12 of your ${paper.highlightCount} original-paper highlights. Presentation slides and other accounts' notes are excluded. Verify the recorded PDF version before relying on a passage.`));
      const lines = paper.fields[facet] ?? [];
      if (!lines.length) card.append(el("p", "muted", facet === "highlights" ? "No original-paper highlights available. Highlight a passage in the reader, then refresh this comparison." : facet === "abstract" ? "No abstract is saved for this paper. Read the original or choose another available evidence dimension." : "No available excerpt for this dimension. Try Abstract or your original-paper highlights; saved insights may be missing or restricted."));
      lines.forEach((quote, index) => {
        const excerpt = el("div", "research-excerpt"); excerpt.append(el("blockquote", "", quote), button("Capture evidence", () => {
          if (!draft.question.trim()) { question.focus(); return message("Write a research question before capturing evidence."); }
          if (draft.findings.length >= 80) return message("This investigation can hold up to 80 evidence notes.");
          if (draft.findings.some(note => note.subquestionId === targetQuestion && note.evidence.paperId === paper.id && note.evidence.field === facet && note.evidence.index === index && note.evidence.version === paper.versions[facet])) return message("This excerpt is already captured for that question.");
          draft.findings.push({ id: uuid(), subquestionId: targetQuestion, position: "unresolved", note: "", evidence: { paperId: paper.id, field: facet, index, kind: facet === "abstract" ? "abstract" : facet === "highlights" ? "highlight" : "insight", quote, version: paper.versions[facet], source: paper.fieldSources?.[facet]?.[index] ?? (facet === "abstract" ? paper.source : paper.insightSource), state: !["abstract", "highlights"].includes(facet) && paper.status === "outdated" ? "outdated" : "current" } });
          markDirty(); message("Evidence captured as Unresolved. Open Evidence & gaps to assess it.");
        })); card.append(excerpt);
      });
      card.append(button("Open paper", () => goToPaper(paper.id)), button("Remove from comparison", () => {
        if (draft.findings.some(note => note.evidence.paperId === paper.id)) return message("Remove this paper's evidence notes before removing the paper.");
        draft.paperIds = draft.paperIds.filter(id => id !== paper.id); markDirty(); drawPanel();
      })); comparison.append(card);
    }
  }
  function sourceInfo(container, evidence) {
    container.append(el("p", "research-source-status", `${researchEvidenceLabel(evidence.kind)} · ${researchFieldLabels[evidence.field]} · ${evidence.state}`));
    if (evidence.source) {
      container.append(el("p", "muted", `${evidence.source.title} · ${evidence.source.year}${evidence.source.createdAt ? ` · saved ${evidence.source.createdAt.slice(0, 10)}` : ""}`));
      if (evidence.source.page) container.append(el("p", "muted", `Recorded page ${evidence.source.page} · PDF ${evidence.source.documentFingerprint}. Verify the document version in the reader.`));
      if (evidence.source.url) { const link = el("a", "research-source-link", "Original source ↗"); link.href = evidence.source.url; link.target = "_blank"; link.rel = "noopener noreferrer"; container.append(link); }
    }
    container.append(button("Open source paper", () => goToPaper(evidence.paperId)));
  }
  function drawEvidenceBoard() {
    if (draft.findings.length) panel.append(button("View question map", () => navigate("map"), "button ghost research-map-link"));
    const filter=el("select","research-evidence-filter");filter.setAttribute("aria-label","Filter saved evidence");
    for(const [value,label]of Object.entries({all:"All saved evidence",unresolved:"Unassessed · current",supports:"Supports · current",challenges:"Challenges · current",context:"Context · current",changed:"Changed or unavailable sources"})){const option=el("option","",label);option.value=value;filter.append(option);}
    filter.value=evidenceFilter;filter.addEventListener("change",()=>{evidenceFilter=filter.value;applyEvidenceFilter();});
    panel.append(field("Review a part of the evidence",filter));
    const empty=el("p","muted research-filter-empty","No saved passages match this view. This describes your investigation, not the whole literature.");empty.hidden=true;panel.append(empty);
    const coverage = el("div", "research-coverage");
    const drawCoverage = () => { coverage.replaceChildren(); for (const item of investigationCoverage(draft)) coverage.append(el("p", "", `${item.text}: ${item.total} notes · ${item.usable} current · ${item.supports} supports / ${item.challenges} challenges (your assessments of current sources)${!item.total ? " · No evidence captured yet" : ""}`)); };
    drawCoverage();
    panel.append(el("p", "muted", "Review how your evidence bears on each subquestion. Empty branches show where this investigation needs more evidence."), coverage);
    if (!draft.findings.length) panel.append(el("p", "muted", "No passages saved yet. Find papers, open one, and choose Save passage."), button("Find papers", () => navigate("explore"), "button primary"));
    for (const note of draft.findings) {
      const card = el("article", "research-finding"); card.id = `research-finding-${note.id}`;
      const sub = draft.subquestions.find(q => q.id === note.subquestionId); card.append(el("h3", "", sub?.text || "Overall question"));
      const assignment = el("select"); assignment.setAttribute("aria-label", "Evidence question assignment");
      for (const item of [{ id: "", text: "Overall question" }, ...draft.subquestions]) { const option = el("option", "", item.text); option.value = item.id; assignment.append(option); }
      assignment.value = note.subquestionId; assignment.addEventListener("change", () => { note.subquestionId = assignment.value; markDirty(); drawEvidenceBoardAfterChange(); });
      const position = el("select"); position.setAttribute("aria-label", "Your assessment of this evidence");
      for (const [value, label] of Object.entries(researchPositions)) { const option = el("option", "", label); option.value = value; position.append(option); }
      position.value = note.position; position.addEventListener("change", () => { note.position = position.value; markDirty(); drawCoverage(); applyEvidenceFilter(); });
      const interpretation = el("textarea"); interpretation.rows = 2; interpretation.maxLength = 2000; interpretation.value = note.note;
      interpretation.setAttribute("aria-label", "Your interpretation of this excerpt"); interpretation.placeholder = "Why does this evidence matter to the question? Under which conditions?";
      interpretation.addEventListener("input", () => { note.note = interpretation.value; markDirty(); });
      card.append(field("Question", assignment), field("Your assessment", position), el("blockquote", "", note.evidence.quote || "Excerpt unavailable under the current access policy."), interpretation);
      sourceInfo(card, note.evidence);
      card.append(button("Cite in my answer",()=>{const citation=`[evidence ${note.id}]`;if(!draft.answer.includes(citation))draft.answer+=`${draft.answer?" ":""}${citation}`;answer.value=draft.answer;markDirty();navigate("answer");answer.focus();}));
      card.append(button("Remove evidence note", () => { if (draft.canvas?.nodes.some(n => n.details.includes(`[evidence ${note.id}]`))) return message("Remove this evidence citation from the canvas answer before deleting its note."); draft.findings = draft.findings.filter(item => item.id !== note.id); if (draft.canvas) { const ids = [note.id, "source:" + note.id]; draft.canvas.edges = draft.canvas.edges.filter(e => !ids.includes(e.source) && !ids.includes(e.target)); for (const key of ids) delete draft.canvas.layout?.[key]; } markDirty(); drawPanel(); })); panel.append(card);
    }
    applyEvidenceFilter();
  }
  function drawMap() {
    panel.append(el("p", "muted", "Trace your reasoning: question → subquestion → evidence assessment → source."));
    const model = investigationMindMap(draft), map = el("div", "research-question-map");
    const nodes = [], edges = [], byId = new Map();
    function collect(node, parent) { byId.set(node.id, node); nodes.push({ ...node, children: undefined, label: node.position ? `${researchPositions[node.position]}: ${node.label}` : node.label }); if (parent) edges.push({ id: `${parent}:${node.id}`, source: parent, target: node.id }); node.children?.forEach(child => collect(child, node.id)); } collect(model);
    const visual = el("div"), details = el("aside", "research-map-selection");
    graphView = createResearchGraphView(visual, { nodes, edges }, { detailsHost: details, onSelect: node => {
      const original = byId.get(node.id); details.replaceChildren(el("h3", "", node.label));
      if (original.type === "source") details.append(button("Open source paper", () => goToPaper(original.paperId)));
      if (original.type === "evidence") details.append(button("Inspect evidence", () => { currentTab = "evidence"; drawPanel(); panel.querySelector(`#research-finding-${original.id}`)?.scrollIntoView({ block: "nearest" }); }));
      if (["question", "subquestion"].includes(original.type)) details.append(button("Find papers for this question", () => { exploration.query = original.label; exploration.autoRetrieve = true; targetQuestion = draft.subquestions.some(item => item.id === original.id) ? original.id : ""; navigate("explore"); }));
    } });
    map.append(visual, details);
    function branch(node) {
      const item = el("li", `research-map-node research-map-${node.type}`);
      if (node.type === "source") {
        item.append(button(node.label, () => goToPaper(node.paperId)), el("small", "", `${researchFieldLabels[node.field]}${node.page ? ` · Recorded page ${node.page}` : ""} · ${researchEvidenceLabel(node.kind)} · ${node.state}`));
      } else {
        const details = el("details"); details.open = true;
        const fullLabel = `${node.position ? `${researchPositions[node.position]} (your assessment): ` : ""}${node.label}`;
        const summary = el("summary", "", fullLabel.length > 220 ? `${fullLabel.slice(0, 217)}…` : fullLabel); summary.title = fullLabel;
        details.append(summary);
        if (node.type === "evidence") details.append(button("Inspect evidence", () => { currentTab = "evidence"; drawPanel(); panel.querySelector(`#research-finding-${node.id}`)?.scrollIntoView({ block: "nearest" }); }));
        if (node.children?.length) { const list = el("ul"); node.children.forEach(child => list.append(branch(child))); details.append(list); }
        else details.append(el("p", "muted", "No evidence captured yet."));
        item.append(details);
      }
      return item;
    }
    const outline = el("details", "research-map-outline"); outline.append(el("summary", "", "Read the question map as an outline"));
    const tree = el("ul"); tree.append(branch(model)); outline.append(tree); map.append(outline); panel.append(map);
  }
  function drawEvidenceBoardAfterChange() { panel.replaceChildren(); drawEvidenceBoard(); }
  async function initialize() {
    try { await Promise.all([refreshSaved(), loadEvidence()]); if (!active) return; if (currentTab === "compare") drawComparison(); updateSteps(); setBusy(busy); message(dirty ? "Unsaved changes" : "Private investigation · Save to keep your work."); }
    catch (error) { message(error.message); }
  }
  paintDraft(); initialize();
  return { canLeave: leave, destroy() { cancelAnswer(); active = false; graphView?.destroy(); explorer?.destroy(); controller.abort(); clearTimeout(searchTimer); window.removeEventListener("beforeunload", beforeUnload); contexts = []; exploration = {}; draft = blank([]); root.remove(); } };
}

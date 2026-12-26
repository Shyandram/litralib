const byId = id => document.getElementById(id);
const finished = status => !["queued", "running"].includes(status);

export function createProjectAgentView({ api, node, input, link, closeAfterApply }) {
  const dialog = byId("project-agent-dialog"), form = byId("project-agent-input");
  const report = byId("project-agent-status"), results = byId("project-agent-result");
  const inbox = byId("project-agent-inbox"), cancel = byId("project-agent-cancel");
  let state = null, jobId = "", poll = 0, generation = 0;

  function renderDraft(job) {
    results.replaceChildren();
    cancel.hidden = job.status !== "completed";
    cancel.textContent = "Dismiss proposal";
    if (job.status !== "completed") { report.textContent = job.error || `Proposal ${job.status}.`; return; }
    report.textContent = "";
    if (job.mode === "timeline") {
      renderTimelineDraft(job);
      return;
    }
    const acceptance = node("form", "", "settings-form");
    const topics = new Map(job.draft.branches.map(row => [row.id, row]));
    const papers = new Map(job.sources.map(row => [row.code, row]));
    const sections = [["branches", "Subtopics"], ["candidates", "Candidate papers"], ["labels", "Classification labels"]];
    const approved = { branches: [], candidates: [], labels: [] };
    const branchEdits = {};
    const createRoot = node("input");
    createRoot.type = "checkbox";
    if (job.mode === "new-project") {
      const control = input(`Create ${job.title}`, createRoot);
      control.className = "project-check";
      acceptance.append(control);
    }
    for (const [field, label] of sections) {
      if (!job.draft[field].length) continue;
      const section = node("fieldset");
      section.append(node("legend", label));
      for (const item of job.draft[field]) {
        const control = node("input");
        control.type = "checkbox";
        const paper = papers.get(item.paper);
        const title = item.title || (item.kind ? `${item.name} · ${paper?.title}` : paper?.title);
        const row = input(title, control);
        row.className = "project-check";
        control.addEventListener("change", () => {
          if (control.checked) approved[field].push(item.id);
          else approved[field] = approved[field].filter(id => id !== item.id);
        });
        section.append(row);
        const parent = topics.get(item.parent || item.branch);
        const source = ({ project: "Project", library: "Library", openAlex: "OpenAlex", citation: "OpenAlex citation" })[paper?.source.source];
        const direction = paper?.source.direction === "references" ? "References" : paper?.source.direction === "citations" ? "Cited by" : "";
        const detail = [parent ? `Topic: ${parent.title}` : "", source, direction, paper?.level, item.reason || item.question, item.query].filter(Boolean).join(" · ");
        if (detail) section.append(node("p", detail, "discovery-muted"));
        if (field === "branches") {
          const titleInput = node("input");
          titleInput.value = item.title;
          titleInput.maxLength = 200;
          titleInput.addEventListener("input", () => { branchEdits[item.id] = titleInput.value; });
          section.append(input("Topic title", titleInput));
        }
      }
      acceptance.append(section);
    }
    const apply = node("button", "Apply selected proposals", "button primary");
    acceptance.append(apply);
    acceptance.addEventListener("submit", async event => {
      event.preventDefault();
      apply.disabled = true;
      try {
        const applied = await api(`/api/projects/agent/${job.id}/apply`, { method: "POST", body: { ...approved, createRoot: createRoot.checked, branchEdits } });
        dialog.close();
        await closeAfterApply(applied);
      } catch (error) { report.textContent = error.message; }
      finally { apply.disabled = false; }
    });
    results.append(acceptance);
  }

  function renderTimelineDraft(job) {
    const acceptance = node("form", "", "settings-form"), choices = node("fieldset");
    choices.append(node("legend", "Survey milestones"));
    for (const point of job.draft.milestones) {
      const select = node("input");
      select.type = "checkbox";
      select.name = "milestones";
      select.value = point.id;
      const row = input(`${point.year} · ${point.title}`, select);
      row.className = "project-check";
      const evidence = node("details");
      evidence.open = true;
      evidence.append(node("summary", "Survey evidence"));
      for (const citation of point.citations) {
        const survey = link(citation.title, citation.url);
        if (survey instanceof HTMLAnchorElement) { survey.target = "_blank"; survey.rel = "noopener noreferrer"; }
        const source = node("p", [citation.surveyYear, citation.page ? `PDF page ${citation.page}` : "Abstract"].filter(Boolean).join(" · "), "discovery-muted");
        evidence.append(survey, source, node("blockquote", citation.quote));
      }
      const track = node("input");
      track.name = "track-" + point.id;
      track.maxLength = 60;
      track.placeholder = "e.g. Image editing";
      track.value = point.track || "";
      const impact = node("input");
      impact.name = "impact-" + point.id;
      impact.maxLength = 100;
      impact.value = point.impact || "";
      impact.placeholder = "Leave blank for supporting events";
      choices.append(row, node("p", point.description), input("Research direction (optional)", track),
        input("Why this is a key milestone (optional)", impact), evidence);
    }
    const apply = node("button", "Save selected milestones", "button primary");
    acceptance.append(choices, apply);
    acceptance.addEventListener("submit", async event => {
      event.preventDefault();
      apply.disabled = true;
      try {
        const fields = new FormData(acceptance);
        const milestones = fields.getAll("milestones");
        const impacts = Object.fromEntries(milestones.map(id => [id, fields.get("impact-" + id)]));
        const tracks = Object.fromEntries(milestones.map(id => [id, fields.get("track-" + id)]));
        const applied = await api(`/api/projects/agent/${job.id}/apply`, { method: "POST", body: { milestones, tracks, impacts } });
        dialog.close();
        await closeAfterApply(applied);
      } catch (error) { report.textContent = error.message; }
      finally { apply.disabled = false; }
    });
    results.append(acceptance);
  }

  async function watch(id, sequence) {
    if (sequence !== generation) return;
    try {
      const job = await api(`/api/projects/agent/${id}`);
      if (sequence !== generation) return;
      if (finished(job.status)) {
        renderDraft(job);
        return;
      }
      report.textContent = job.status === "queued" ? "Proposal queued…" : "Building your proposal…";
      cancel.hidden = false;
      cancel.textContent = "Cancel proposal";
      poll = setTimeout(() => void watch(id, sequence), 750);
    } catch (error) {
      report.textContent = error.message;
    }
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const sequence = ++generation;
    const submit = form.querySelector('[type="submit"]');
    const values = Object.fromEntries(new FormData(form));
    submit.disabled = true;
    report.textContent = "Preparing the proposal…";
    try {
      const job = await api(state.endpoint, { method: "POST", body: {
        title: values.title, question: values.question, query: values.query, useLibrary: values.useLibrary === "on",
        useOnline: values.useOnline === "on", seed: values.seed,
        scope: Object.fromEntries(["fromYear", "toYear"].filter(key => values[key]).map(key => [key, values[key]])),
        mode: state.mode, paperIds: state.paperIds,
      } });
      if (sequence !== generation) return;
      jobId = job.id;
      form.hidden = true;
      void watch(jobId, sequence);
    } catch (error) { if (sequence === generation) report.textContent = error.message; }
    finally { submit.disabled = false; }
  });
  dialog.addEventListener("close", () => {
    generation++;
    clearTimeout(poll);
    jobId = "";
  });
  byId("project-agent-close").addEventListener("click", () => dialog.close());
  cancel.addEventListener("click", async () => {
    if (!jobId) return;
    const sequence = ++generation;
    clearTimeout(poll);
    cancel.disabled = true;
    try {
      const job = await api(`/api/projects/agent/${jobId}`, { method: "DELETE" });
      if (sequence === generation) renderDraft(job);
    } catch (error) { if (sequence === generation) report.textContent = error.message; }
    finally { cancel.disabled = false; }
  });

  async function showInbox(sequence) {
    try {
      const drafts = await api("/api/projects/agent?drafts=1");
      if (sequence !== generation || !drafts.length) return;
      const disclosure = node("details");
      disclosure.append(node("summary", `Proposal inbox (${drafts.length})`));
      const list = node("ul", "", "project-list");
      for (const draft of drafts) {
        const row = node("li"), open = node("button", draft.title, "button ghost");
        open.type = "button";
        open.addEventListener("click", () => {
          clearTimeout(poll);
          jobId = draft.id;
          form.hidden = true;
          results.replaceChildren();
          void watch(jobId, ++generation);
        });
        row.append(open, node("span", ` ${draft.mode} · ${draft.status}`));
        list.append(row);
      }
      disclosure.append(list);
      inbox.replaceChildren(disclosure);
      inbox.hidden = false;
    } catch { /* Draft generation stays available if the inbox cannot load. */ }
  }

  return function open(config) {
    state = config;
    form.reset();
    form.hidden = false;
    results.replaceChildren();
    inbox.hidden = true;
    cancel.hidden = true;
    report.textContent = "";
    byId("project-agent-title").textContent = ({ "new-project": "Draft a research topic", branches: "Suggest subtopics", labels: "Suggest classification labels",
      timeline: "Draft timeline from surveys" })[state.mode];
    for (const key of ["title", "question", "query"]) form.elements[key].value = state.topic?.[key] ?? "";
    for (const field of ["useLibrary", "useOnline", "seed"]) form.elements[field].closest("label").hidden = state.mode === "labels";
    if (state.mode === "timeline") {
      form.elements.seed.closest("label").hidden = true;
      form.elements.useLibrary.checked = true;
      form.elements.useOnline.checked = true;
    }
    for (const key of ["fromYear", "toYear"]) form.elements[key].value = state.topic?.scope?.[key] ?? "";
    const scope = byId("project-agent-scope");
    const description = state.mode === "labels" ? `${state.paperIds.length} selected papers. Titles, years and available abstracts will be sent to Pi.`
      : state.mode === "timeline" ? "Pi receives dated excerpts from survey abstracts and indexed Library PDFs. Review the evidence before saving milestones."
      : "Pi receives this question and titles, years and abstracts from up to 30 source records.";
    scope.textContent = description;
    dialog.showModal();
    const sequence = generation;
    void api("/api/projects/agent").then(({ allowance }) => {
      if (sequence !== generation || !allowance) return;
      const estimate = allowance.error || (allowance.mode === "tokens"
        ? `Estimated ${allowance.estimate.toLocaleString()} token cost units. ${allowance.remaining.toLocaleString()} units left this week.`
        : `${allowance.remaining.toLocaleString()} requests left this week. This uses one request.`);
      scope.textContent = `${description} ${estimate}`;
    }).catch(() => {});
    void showInbox(generation);
  };
}

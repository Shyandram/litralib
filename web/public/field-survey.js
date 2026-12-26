import { surveyChronology } from "./survey-chronology.js?v=1";
export const surveyModes = { intro: "Timeline", gaps: "Find a question", review: "Write a review" };

export function fieldSurvey({ node, button, link, mode, scope, data, included, evidence, outside, timelineState, editable, enabled,
  changeMode, changePage, setView, startTimeline, openBranch, openYear, suggest }) {
  const root = node("section", "", "field-survey");
  const muted = text => node("p", text, "discovery-muted");
  const jump = (label, view) => button(label, () => setView(view));
  const tabs = node("nav", "", "survey-tabs");
  tabs.setAttribute("aria-label", "Field Survey");
  for (const [key, label] of Object.entries(surveyModes)) {
    const control = button(label, () => changeMode(key), "topic-text");
    control.setAttribute("aria-pressed", String(mode === key));
    tabs.append(control);
  }
  const toolbar = node("div", "", "survey-tools"), actions = node("div", "", "topic-strip");
  if (editable && enabled) actions.append(button("Draft timeline from surveys", startTimeline, "topic-text"));
  if (editable) actions.append(button("Find papers", () => setView("search"), "topic-text"));
  actions.append(button(`Literature (${data.total})`, () => setView("papers"), "topic-text"));
  if (outside?.total) actions.append(button(`${outside.total} outside Library`, () => setView("outside"), "topic-text"));
  toolbar.append(tabs, actions);
  root.append(toolbar);
  const coverage = muted(`${scope.fromYear || scope.toYear ? `${scope.fromYear || "Any year"} – ${scope.toYear || "any year"}` : "All years"} · ${data.total} saved works · ${data.abstracts} abstracts · ${data.pdfs} PDFs`);
  if (mode !== "intro") root.append(coverage);
  function section(title, note) {
    const panel = node("section", "", "survey-panel");
    panel.append(node("h2", title));
    if (note) panel.append(muted(note));
    root.append(panel);
    return panel;
  }
  function trend() {
    const chart = section("Publication years", "Counts cover saved works in scope, including unscreened records. Select a year to inspect its papers.");
    const max = Math.max(1, ...data.years.map(item => item.total));
    for (const { year, total } of [...data.years].reverse()) {
      const bar = button("", () => openYear(year), "survey-bar");
      const meter = node("progress");
      meter.max = max;
      meter.value = total;
      meter.setAttribute("aria-hidden", "true");
      bar.append(node("span", year || "Unknown"), meter, node("strong", String(total)));
      chart.append(bar);
    }
    if (!data.total) chart.append(muted("Add papers to see the distribution. Timeline citations are counted separately."));
  }
  if (mode === "intro") {
    const events = data.development ?? [];
    if (events.length) root.append(surveyChronology({ points: events, state: timelineState, node, button, link }));
    else section("Development timeline", editable && enabled
      ? "Draft from reviews, check each quote and save selected milestones."
      : "No milestones saved for this topic. Browse its papers and research directions below.");
    root.append(coverage);
    if (!editable) root.append(muted("Read-only topic. You can add its papers to the shared Library without changing the topic."));
    else if (!enabled) root.append(muted("Pi is unavailable. Use Find papers to add sources and mark key papers in Literature."));
    if (outside.total) {
      const candidates = section(`Outside Library · ${outside.total}`,
        "Preview of the newest records in this topic without a Library match. Review them before adding to the shared collection.");
      const list = node("ul", "", "survey-candidates");
      for (const paper of outside.results) {
        const row = node("li"), label = [paper.year, paper.title].filter(Boolean).join(" · ");
        row.append(paper.url ? link(label, paper.url, "topic-text") : node("span", label));
        list.append(row);
      }
      candidates.append(list, jump("Review papers for Library", "outside"));
    }
    const branches = section("Research directions", "Open a branch to explore its own timeline and reading list.");
    const directions = node("div", "", "topic-strip");
    for (const group of data.groups) directions.append(button(`${group.title} · ${group.total}`, () => openBranch(group.topicId), "topic-text"));
    branches.append(directions);
    if (!data.groups.length) branches.append(muted("No branches in this view. Include subtopics or add one in the topic tree."));
    if (editable && enabled) branches.append(button("Draft research directions", suggest));
    const path = section("Reading path", "Start with the cited reviews, then follow papers marked as milestones from oldest to newest.");
    const readings = new Map();
    for (const point of events) for (const citation of point.citations) {
      const key = citation.url?.split("#")[0] || citation.title;
      if (!readings.has(key)) readings.set(key, citation);
    }
    const list = node("ol");
    for (const paper of [...readings.values(), ...[...data.milestones].reverse()]) {
      const row = node("li"), url = paper.libraryId ? `/paper/${paper.libraryId}` : paper.url;
      const label = [paper.surveyYear || paper.year, paper.title].filter(Boolean).join(" · ");
      row.append(url ? link(label, url, "topic-text") : node("span", label));
      list.append(row);
    }
    path.append(list);
    if (!list.children.length) path.append(muted("Save a timeline or mark a paper as a Milestone in Literature."));
    return root;
  }
  if (mode === "gaps") {
    trend();
    if (data.groups.length) {
      const branches = section("Activity by direction", "Each branch counts its own saved works. A paper can appear in more than one branch.");
      for (const group of data.groups) {
        const row = node("details");
        row.append(node("summary", `${group.title} · ${group.total}`));
        row.append(node("p", group.years.map(item => `${item.year || "Unknown year"} (${item.total})`).join(" · ")));
        row.append(button("Explore branch", () => openBranch(group.topicId)));
        branches.append(row);
      }
    }
  }
  if (!editable) {
    root.append(muted("Comparison notes, evidence and outlines are private to the topic owner."));
    return root;
  }
  const gaps = mode === "gaps";
  const panel = section(gaps ? "Limitations to investigate" : "Methods and benchmarks",
    gaps ? "These are screening notes. Check later work before treating a limitation as an open question."
      : "Compare datasets and evaluation settings before comparing results. Edit these notes in Literature.");
  const { offset, limit, total, results } = included;
  panel.append(muted(results.length ? `Notes for papers ${offset + 1}–${offset + results.length} of ${total} included papers.` : "No included papers on this page."));
  let noted = 0;
  for (const paper of included.results) {
    const row = node("article");
    row.append(node("h3", paper.title));
    for (const [key, label] of Object.entries(gaps ? { limitations: "Limitations" }
      : { methods: "Methods", datasets: "Datasets", results: "Results", limitations: "Limitations" })) {
      const values = new Set(paper.assignments.filter(item => item.status === "included").map(item => item.comparison?.[key]).filter(Boolean));
      for (const value of values) row.append(node("strong", label), node("p", value));
    }
    if (row.children.length > 1) { panel.append(row); noted++; }
  }
  if (!noted) panel.append(muted("No matching notes on this page. Include papers and record comparison notes in Literature."));
  if (offset > 0) panel.append(button("Previous papers", () => changePage(Math.max(0, offset - limit))));
  if (offset + limit < total) panel.append(button("Next papers", () => changePage(offset + limit)));
  panel.append(jump("Open comparison", "comparison"));
  const passages = evidence.filter(item => !gaps || ["unresolved", "challenges"].includes(item.position));
  const quotes = section(gaps ? "Unresolved or conflicting evidence" : "Evidence for the review",
    "Saved PDF highlights for this topic selection. Check the original passage before citing it.");
  for (const item of passages) {
    quotes.append(node("h3", `${item.title} · p. ${item.page} · ${item.position}`), node("blockquote", item.quote));
    if (item.note) quotes.append(node("p", item.note));
    quotes.append(item.link ? link("Open original passage", item.link) : muted("Original PDF needs verification."));
  }
  if (!passages.length) quotes.append(muted("Highlight a passage in a PDF and choose Keep as evidence."));
  quotes.append(jump("Review evidence", "evidence"), jump(gaps ? "Record a next step" : "Build outline and export", "outline"));
  return root;
}

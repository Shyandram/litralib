import { researchStoryline } from "./research-storyline.js?v=1";
export const researchFieldLabels = { abstract: "Abstract", problem: "Problem & assumptions", method: "Method", contributions: "Contributions", results: "Results & evidence", limitations: "Limitations", takeaways: "Takeaways", highlights: "My original-paper highlights" };
export const researchEvidenceLabel = kind => kind === "insight" ? "Saved AI insight (secondary evidence)" : kind === "highlight" ? "Your PDF highlight (recorded document version)" : "Library abstract";
export const researchPositions = { supports: "Supports", challenges: "Challenges", context: "Context", unresolved: "Unresolved" };

export function investigationCoverage(workspace) {
  return workspace.subquestions.map(question => {
    const notes = workspace.findings.filter(note => note.subquestionId === question.id);
    return { ...question, total: notes.length, usable: notes.filter(note => note.evidence.state === "current").length,
      supports: notes.filter(note => note.evidence.state === "current" && note.position === "supports").length, challenges: notes.filter(note => note.evidence.state === "current" && note.position === "challenges").length };
  });
}

export function investigationMindMap(workspace) {
  const root = { id: "question", type: "question", label: workspace.question || "Your research question", children: [] };
  const groups = [{ id: "", text: "Overall question" }, ...workspace.subquestions];
  for (const group of groups) {
    const notes = workspace.findings.filter(note => note.subquestionId === group.id);
    if (!group.id && !notes.length) continue;
    root.children.push({ id: group.id || "overall", type: "subquestion", label: group.text, children: notes.map(note => ({
      id: note.id, type: "evidence", position: note.position, label: note.evidence.quote?.trim() || "Source excerpt unavailable", children: [{
        id: `source:${note.id}`, type: "source", paperId: note.evidence.paperId, label: note.evidence.source?.title || "Source paper", field: note.evidence.field,
        kind: note.evidence.kind, state: note.evidence.state,
        page: note.evidence.source?.page ?? 0,
      }],
    })) });
  }
  return root;
}

const md = value => String(value ?? "").replace(/[\\`*_[\]<>#]/g, "\\$&");
// One saved passage with its full provenance. `level` is the heading depth it is listed at.
function passageLines(note, level = "###") {
  const lines = [];
  const e = note.evidence, source = e.source;
  lines.push(`${level} ${researchPositions[note.position] || "Context"} — your assessment`, "");
  lines.push(`Evidence note ID: ${md(note.id)}.`, "");
  if (note.proposedBy) lines.push(`Proposed by ${md(note.proposedBy)}; kept by the researcher.`, "");
  if (note.note) lines.push(md(note.note), "");
  lines.push(`Source status: ${md(e.state)}. ${researchEvidenceLabel(e.kind)}; verify against the original paper.`, "");
  lines.push(`Library paper ID: ${md(e.paperId)}. Evidence version: ${md(e.version)}.`, "");
  if (e.quote) lines.push(...e.quote.split("\n").map(line => `> ${md(line)}`), "");
  if (source) {
    lines.push(`Paper: ${md(source.title)} (${md(source.year)}). ${md(source.authors)}`, `Section: ${researchFieldLabels[e.field] || md(e.field)}. Excerpt ${e.index + 1}.`);
    if (source.doi) lines.push(`DOI: ${md(source.doi)}`);
    if (source.url) lines.push(`Original source: <${source.url.replace(/[<>\s]/g, encodeURIComponent)}>`);
    if (source.createdAt) lines.push(`${e.kind === "insight" ? "Insight saved" : "Excerpt recorded"}: ${md(source.createdAt)}${source.model ? ` · ${md(source.model)}` : ""}`);
    if (source.page) lines.push(`Recorded PDF page: ${source.page}. Document fingerprint: ${md(source.documentFingerprint)}. Check that the reader opens the same PDF version.`);
    lines.push("");
  }
  return lines;
}
const typeNames = { motivation: "Motivation", challenge: "Challenge", question: "Question", subquestion: "Sub-question", claim: "Claim", idea: "Idea", statement: "Statement", experiment: "Experiment", answer: "Answer", next: "Next check", note: "Note" };
// A map with a canvas, in storyline order: the same facts as before, arranged as a paper.
function storylineMarkdown(workspace, lines) {
  const story = researchStoryline(workspace), notes = new Map(workspace.findings.map(note => [note.id, note])), subs = new Map(workspace.subquestions.map(q => [q.id, q.text])), listed = new Set();
  lines.push("User-created records and interpretations; not independently verified paper excerpts.", "");
  const point = item => {
    if (item.id === "answer" || item.id === "next") return;
    lines.push(`### ${typeNames[item.type] || md(item.type)}: ${md(item.label)}`);
    if (item.id === "question") return lines.push("");
    if (item.type === "subquestion") {
      lines.push("");
      if (!workspace.findings.some(note => note.subquestionId === item.id)) lines.push("No evidence captured yet. This is a coverage gap in this investigation, not proof of a gap in the literature.", "");
      return;
    }
    lines.push(`Node ID: ${md(item.id)}`, "", md(item.text), "");
    if (item.origin === "pi") lines.push("Authorship: Pi suggestion accepted by the researcher.", "");
    if (item.origin === "agent") lines.push(`Authorship: suggestion from ${md(item.agentName || "an agent")}, accepted by the researcher.`, "");
    if (item.type === "experiment") lines.push(item.experimentStatus === "planned" ? "Stage: proposed experiment plan; no observations recorded." : "Stage: user-recorded observation, not independently verified.", "");
    if (item.interpretation) lines.push("Interpretation: " + md(item.interpretation), "");
  };
  for (const section of story.sections) {
    lines.push(`## ${section.title}`, "");
    if (section.missing) lines.push(section.missing, "");
    for (const group of section.groups) {
      if (section.id === "related") {
        lines.push(group.pointType ? `### Informs the ${group.pointType}: ${md(group.title)}` : "### Background", "");
        for (const item of group.items) {
          if (item.type === "paper") lines.push(`Selected library paper. Library paper ID: ${md(item.paperId)}.`, "");
          else if (listed.has(item.id)) lines.push(`See evidence note ${md(item.id)} above.`, "");
          else {
            const note = notes.get(item.id);
            listed.add(item.id);
            lines.push(...passageLines(note, "####"));
            if (subs.has(note.subquestionId)) lines.push(`Sub-question: ${md(subs.get(note.subquestionId))}`, "");
          }
        }
        continue;
      }
      if (group.id === "answer") lines.push("### Working answer", "", md(workspace.answer) || "Not written yet.", "");
      if (group.id === "next") lines.push("### Next steps", "", md(workspace.nextSteps) || "Not written yet.", "");
      if (group.missing && group.id !== "answer") lines.push(group.missing, "");
      group.items.forEach(point);
    }
  }
  if (story.notes.length) { lines.push("## Not in the storyline", ""); story.notes.forEach(point); }
  if (workspace.canvas.edges.length) {
    lines.push("## Explicit relationships", "");
    const names = new Map(workspace.canvas.nodes.map(n => [n.id, n.label]));
    for (const edge of workspace.canvas.edges) lines.push(`${md(names.get(edge.source) || edge.source)} → ${md(edge.relation)} → ${md(names.get(edge.target) || edge.target)}`, "");
  }
  return lines.join("\n");
}
export function investigationMarkdown(workspace) {
  const lines = [`# ${md(workspace.question)}`, "", "Private research investigation. Stances and conclusions are the researcher's assessments, not automatically verified claims.", ""];
  if (workspace.canvas) return storylineMarkdown(workspace, lines);
  for (const group of [{ id: "", text: "Overall question" }, ...workspace.subquestions]) {
    const notes = workspace.findings.filter(note => note.subquestionId === group.id);
    if (!group.id && !notes.length) continue;
    lines.push(`## ${md(group.text)}`, "");
    if (!notes.length) lines.push("No evidence captured yet. This is a coverage gap in this investigation, not proof of a gap in the literature.", "");
    for (const note of notes) {
      lines.push(...passageLines(note));
    }
  }
  lines.push("## Working answer", "", md(workspace.answer) || "Not written yet.", "", "## Next steps", "", md(workspace.nextSteps) || "Not written yet.", "");
  return lines.join("\n");
}

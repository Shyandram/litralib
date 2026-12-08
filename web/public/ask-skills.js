// The "/" skills of the paper view's Ask tab, shared by the browser (menu, chip) and the server (prompt). The
// client sends only a skill id; the server looks the instruction up here and never accepts instruction text.
// needsPapers: only with library papers brought in with @. local: handled in the browser, never sent to Pi.
const PAGES = "Page column: [p.N] taken from the source-excerpt page labels where the source has them; leave it empty otherwise, never guess.";

export const ASK_SKILLS = Object.freeze([
  { id: "critique", label: "Critique the limitations", instruction: "Critique the paper's limitations: its assumptions, weak points in method or evaluation, and threats to validity. Keep the limitations the paper states apart from your own critique, and tie each point to the supplied evidence." },
  { id: "lineage", label: "Map the lineage of prior work, as a table", instruction: `Map the prior work this paper builds on, only as the paper itself names it; never add works from your own knowledge. Answer with a markdown table with the columns Prior work | What it did | How this paper differs | Page. ${PAGES}` },
  { id: "gaps", label: "Lay out the key gaps in a table", instruction: `Lay out the key open gaps the paper states or leaves. Answer with a markdown table with the columns Gap | Why it matters | Evidence | Page. Mark a gap that is your inference rather than the paper's words as "(inferred)". ${PAGES}` },
  { id: "simple", label: "Explain it simply", instruction: "Explain the paper simply for a newcomer: plain words, short sentences, every technical term defined when first used, and at most one analogy. Simplify the wording, never the facts." },
  { id: "terms", label: "Explain the hard terms", instruction: "Explain the hard technical terms, acronyms and symbols of this paper, each in one or two plain sentences. Use the paper's own definitions where it gives them, and mark any explanation that is general knowledge rather than from the paper." },
  { id: "reproduce", label: "What I'd need to reproduce it", instruction: "List what someone would need to reproduce the paper's main results: data, code, models, hyperparameters, compute and the evaluation setup. Say which details the paper gives and which are missing." },
  { id: "compare", label: "Compare with the papers I brought in", needsPapers: true, instruction: "Compare this paper with the other library papers brought in: problem, method, data, results and limitations. Cite each paper by title and keep each paper's evidence apart; say where a paper's supplied evidence does not cover a point." },
  { id: "remember", label: "Remember a preference", local: true, instruction: "" },
].map((skill) => Object.freeze(skill)));

export function askSkill(id) {
  return (typeof id === "string" && ASK_SKILLS.find((skill) => skill.id === id)) || null;
}

// The question Pi answers: what the reader typed, or the skill's label when they typed nothing.
export function skillQuestion(skill, text) {
  const asked = String(text ?? "").trim();
  return asked || skill.label;
}

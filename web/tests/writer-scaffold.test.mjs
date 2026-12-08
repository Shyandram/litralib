import fs from "node:fs/promises";
import test from "node:test";
import assert from "node:assert/strict";
import { writerScaffold } from "../src/writer-scaffold.mjs";
import { mapTargets } from "../src/writer-library.mjs";

const id = (n) => `22222222-2222-4222-8222-${String(n).padStart(12, "0")}`;
const node = (n, type, label, y = n * 100, details = "") => ({ id: id(n), type, label, details, position: { x: 0, y } });
const finding = (n, paperId, quote = "Quoted words " + n, note = "") => ({ id: id(n), subquestionId: "", position: "supports", note, evidence: { paperId, field: "abstract", index: 0, quote, source: { title: "Paper title " + n } } });
const base = { id: id(900), revision: 4, question: "Do trees cool cities?", subquestions: [], findings: [], paperIds: [], answer: "", nextSteps: "" };

test("the scaffold follows the storyline: five sections, linkable points in order, each with its current version", () => {
  const map = { ...base, paperIds: [id(50), id(51)], answer: "Mostly yes.", nextSteps: "Check winters.",
    findings: [finding(10, id(50)), finding(11, id(50), "Loose quote", "My reading")],
    canvas: { version: 1, includeLegacy: false, nodes: [node(1, "claim", "Trees help"), node(2, "motivation", "Cities heat up"), node(3, "challenge", "Hard to measure", 300, "Sparse sensors."), node(4, "idea", "Use satellites"), node(5, "experiment", "Wet vs dry"), node(6, "note", "scratch")],
      edges: [{ id: id(70), source: id(10), target: id(3), relation: "shows" }, { id: id(71), source: id(10), target: id(1), relation: "supports" }] } };
  const { scaffold, dropped } = writerScaffold(map, [{ id: id(50), title: "Drought and cooling" }]);
  assert.equal(dropped, 0);
  assert.deepEqual([scaffold.mapId, scaffold.revision, scaffold.bibliography], [map.id, 4, true]);
  assert.deepEqual(scaffold.sections.map((section) => section.id), ["introduction", "related", "approach", "experiments", "conclusion"]);
  const points = Object.fromEntries(scaffold.sections.map((section) => [section.id, section.points.map((point) => point.targetId)]));
  assert.deepEqual(points, { introduction: [id(2), id(3), id(1)], related: [id(10), id(11)], approach: [id(4)], experiments: [id(5)], conclusion: ["answer", "next"] },
    "no free-canvas question, no papers, no notes; a passage under two points is listed once");
  const targets = new Map(mapTargets(map).map((target) => [target.id, target]));
  for (const point of scaffold.sections.flatMap((section) => section.points)) {
    const target = targets.get(point.targetId);
    assert.deepEqual([point.type, point.label, point.text, point.version], [target.type, target.label, target.text, target.version]);
  }
  const passage = scaffold.sections[1].points[0];
  assert.equal(passage.note, "Paper title 10", "a passage is named by its paper");
  assert.ok(!JSON.stringify(scaffold.sections.flatMap((section) => section.points.map((point) => point.note))).includes("Quoted"), "no quote in a note");
  assert.equal(scaffold.sections[0].points[1].note, "Hard to measure");
});

test("a classic map links its question and sub-questions; no papers means no bibliography; over 200 points are counted", () => {
  const classic = writerScaffold({ ...base, subquestions: [{ id: id(20), text: "In drought?" }] }, []);
  assert.deepEqual(classic.scaffold.sections[0].points.map((point) => [point.targetId, point.type]), [["question", "question"], [id(20), "subquestion"]]);
  assert.equal(classic.scaffold.bibliography, false);
  assert.equal(writerScaffold({ ...base, paperIds: [id(50)] }, []).scaffold.bibliography, false, "a paper the library no longer has is not a reason for a bibliography");
  const big = writerScaffold({ ...base, canvas: { version: 1, includeLegacy: false, nodes: Array.from({ length: 60 }, (_, n) => node(n + 100, "claim", "C" + n)), edges: [] }, findings: Array.from({ length: 160 }, (_, n) => finding(n + 300, id(50))) }, [{ id: id(50), title: "P" }]);
  assert.equal(big.scaffold.sections.flatMap((section) => section.points).length, 200); assert.equal(big.dropped, 20);
});

test("the Writing page offers the map's sections only as a choice the author can untick, and says what was left out", async () => {
  const { readFile } = await import("node:fs/promises");
  const html = await readFile(new URL("../public/writing.html", import.meta.url), "utf8"), js = await readFile(new URL("../public/writing.js", import.meta.url), "utf8");
  assert.match(html, /<label id="writing-outline-row"[^>]* hidden>\s*<input id="writing-outline" type="checkbox" checked>/, "hidden until a map is named; ticked by default");
  assert.match(html, /writing\.js\?v=2026-11-readray-1/);
  assert.match(js, /outline: true/);
  assert.doesNotMatch(js, /innerHTML/);
  const { outlineReport } = await import("../public/writing-outline.js");
  assert.equal(outlineReport(undefined), "");
  assert.equal(outlineReport({ linked: 4, dropped: 0, papers: 2, papersFailed: 0, bibliography: "references.bib" }), "Started with 4 points from the map and 2 papers in references.bib.");
  assert.equal(outlineReport({ linked: 1, dropped: 3, papers: 1, papersFailed: 2, bibliography: "references.bib" }), "Started with 1 point from the map and 1 paper in references.bib. 3 points did not fit and were left out. 2 papers could not be added; add them from the library.");
  assert.equal(outlineReport({ failed: true, linked: 0, dropped: 0, papers: 0, papersFailed: 0 }), "The map's sections could not be added completely. The project was created; check its main file and the Argument panel.");
  const { outlineNeedsAttention } = await import("../public/writing-outline.js");
  const pageCode = await fs.readFile(new URL("../public/writing.js", import.meta.url), "utf8");
  assert.ok(pageCode.indexOf("link.focus(); return; }") < pageCode.indexOf("requestId = newRequestId();\n    go(result.url"), "while the note is shown, a second Create returns the same project");
  const kit = { linked: 4, dropped: 0, papers: 2, papersFailed: 0, bibliography: "references.bib", unloaded: true };
  assert.equal(outlineReport(kit), "Started with 4 points from the map and 2 papers in references.bib. The main file does not load references.bib yet; add \\bibliography{references} where the reference list goes.");
  assert.equal(outlineNeedsAttention(kit), true);
  assert.equal(outlineNeedsAttention({ ...kit, unloaded: false }), false);
  assert.equal(outlineReport({ linked: 4, dropped: 0, papers: 2, papersFailed: 0, bibliography: "refs-2.bib", unloaded: false }), "Started with 4 points from the map and 2 papers in refs-2.bib.");
  assert.equal(outlineReport({ linked: 4, dropped: 0, papers: 2, papersFailed: 0, bibliography: "", unloaded: true }), "Started with 4 points from the map and 2 papers in the project's bibliography. The main file does not load that bibliography file yet; add a \\bibliography line where the reference list goes.");
});

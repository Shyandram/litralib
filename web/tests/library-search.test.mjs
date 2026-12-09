import test from "node:test";
import assert from "node:assert/strict";

import { compileLibraryQuery, paperSearchScore, searchLibrary } from "../public/library-search.js";
import { paperMatchesSearch } from "../public/command-palette.js";

const nerf = { id: "nerf", title: "Neural Radiance Fields for View Synthesis", authors: "Ben Mildenhall, Pratul Srinivasan", year: "2020", folders: ["vision"], note: "volumetric rendering classic", doi: "10.1145/3503250", type: "article", sharedTags: ["teamx"], privateTags: ["mine"] };
const resnet = { id: "resnet", title: "Deep Residual Learning for Image Recognition", authors: "Kaiming He, Xiangyu Zhang", year: "2016", folders: [], booktitle: "CVPR", note: "" };
const transformer = { id: "tr", title: "Attention Is All You Need", titleAbbr: "Transformer", authors: "Ashish Vaswani", year: "2017", arxiv: "1706.03762" };
const gan = { id: "gan", title: "Generative Adversarial Networks", authors: "Ian Goodfellow", year: "2014" };

// Expectations frozen from command-palette.js before the matcher moved.
const frozen = [
  [nerf, "nerf", false],
  [gan, "gan", true],
  [transformer, "transfomer", true],
  [resnet, "author:He", true],
  [resnet, "author:He year:2016", true],
  [resnet, "year:2015", false],
  [nerf, "doi:10.1145/3503250", true],
  [nerf, "tag:teamx", true],
  [nerf, "tag:mine", true],
  [resnet, 'title:"deep residual"', true],
  [nerf, "volumetric", true],
  [resnet, "quantum chromodynamics", false],
  [transformer, "arxiv:1706.03762", true],
  [resnet, "resid learn", true],
  [nerf, "collection:cvpr", false],
  [resnet, "collection:cvpr", true],
];

test("matches what command-palette matched before", () => {
  for (const [paper, query, expected] of frozen) {
    assert.equal(paperMatchesSearch(paper, query), expected, query);
    assert.equal(searchLibrary([paper], query).length === 1, expected, `shared: ${query}`);
  }
});

test("compileLibraryQuery returns null for blank", () => {
  assert.equal(compileLibraryQuery(""), null);
  assert.equal(compileLibraryQuery("   "), null);
  assert.ok(compileLibraryQuery("residual"));
});

test("rank orders by score then updatedAt", () => {
  const exact = { id: "a", title: "Residual", updatedAt: "2020-01-01T00:00:00.000Z" };
  const noteOnly = { id: "b", title: "Something else", note: "residual connections", updatedAt: "2026-01-01T00:00:00.000Z" };
  assert.deepEqual(searchLibrary([noteOnly, exact], "residual", { rank: true }).map((paper) => paper.id), ["a", "b"]);
  assert.deepEqual(searchLibrary([noteOnly, exact], "residual").map((paper) => paper.id), ["b", "a"]);
  const older = { id: "old", title: "Residual nets", updatedAt: "2020-01-01T00:00:00.000Z" };
  const newer = { id: "new", title: "Residual nets", updatedAt: "2025-01-01T00:00:00.000Z" };
  assert.deepEqual(searchLibrary([older, newer], "residual", { rank: true }).map((paper) => paper.id), ["new", "old"]);
});

test("field cache refreshes when a paper changes in place", () => {
  const paper = { id: "x", title: "Residual networks", updatedAt: "2020-01-01T00:00:00.000Z" };
  const compiled = compileLibraryQuery("residual");
  assert.ok(Number.isFinite(paperSearchScore(paper, compiled)));
  Object.assign(paper, { title: "Other", updatedAt: "2021-01-01T00:00:00.000Z" });
  assert.equal(paperSearchScore(paper, compiled), Number.POSITIVE_INFINITY);
  assert.ok(Number.isFinite(paperSearchScore(paper, compileLibraryQuery("other"))));
});

// Shared CI runners are about half as fast as a desktop, so they get twice the budget.
const SEARCH_BUDGET_MS = process.env.CI ? 600 : 300;

test(`20,000 papers searched within ${SEARCH_BUDGET_MS} ms`, () => {
  const words = ["residual", "learning", "graph", "neural", "vision", "transformer", "diffusion", "segmentation", "retrieval", "language", "robust", "sparse"];
  const papers = Array.from({ length: 20000 }, (_, index) => ({
    id: `p${index}`,
    title: `${words[index % 12]} ${words[(index * 7) % 12]} models for ${words[(index * 5) % 12]} ${index}`,
    authors: `Author ${index % 300}, Other ${index % 97}`,
    year: String(1990 + (index % 35)),
    journal: `Journal of ${words[(index * 3) % 12]}`,
    abstract: Array.from({ length: 15 }, (_, part) => `We study ${words[(index + part) % 12]} and ${words[(index * 13 + part) % 12]} with ${index} examples here.`).join(" "),
    note: index % 10 ? "" : "important",
    doi: `10.1000/${index}`,
    folders: [words[index % 5]],
    updatedAt: new Date(1600000000000 + index * 1000).toISOString(),
  }));
  searchLibrary(papers, "resid learn");
  const started = performance.now();
  const found = searchLibrary(papers, "resid learn");
  const elapsed = performance.now() - started;
  assert.ok(found.length > 0);
  assert.ok(elapsed < SEARCH_BUDGET_MS, `took ${elapsed.toFixed(0)} ms`);
});

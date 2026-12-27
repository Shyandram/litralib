import assert from "node:assert/strict";
import { test } from "node:test";
import { importTopics } from "../src/import-topics.mjs";
import { normalizeTagVocabulary } from "../src/tag-vocabulary.mjs";

const vocabulary = normalizeTagVocabulary();
const classify = (title, extra = {}) => importTopics({ title, ...extra }, vocabulary);

test("apply specific topics in context and keep manual aliases", () => {
  const title = "Lantern: Retinex Transformers for Low‑Light Image Enhancement";
  const folders = classify(title, { folders: ["LLIE", "Reading group"] });
  assert.deepEqual(folders, ["LLIE", "Reading group", "LLIE · Retinex Decomposition and Reflectance", "LLIE · Transformers and Diffusion"]);
  assert.deepEqual(classify(title, { folders }), folders);
  assert.deepEqual(classify("Moss: One-step Diffusion for Real-World Super Resolution"),
    ["Real-World Image Super-Resolution", "Real-ISR · Efficient Sampling", "Real-ISR · Diffusion Priors"]);
  assert.deepEqual(classify("Compositional Text-to-Image Generation for Paper Towns"),
    ["Compositional Text-to-Image", "Text-to-Image", "Image Generation"]);
});

test("use task statements, exclude comparisons and private fields, distinguish retrieval from synthesis", () => {
  assert.deepEqual(classify("Linen", { abstract: "We tackle video enhancement." }), ["Video Enhancement"]);
  assert.deepEqual(classify("Linen", { abstract: "We compare against image restoration.", note: "Object detection", privateTagsByOwner: { reader: ["Image Generation"] } }), []);
  assert.deepEqual(classify("Text-to-Image Retrieval in Toy Cities"), ["Text-to-Image Retrieval"]);
  assert.deepEqual(classify("Retrieval-assisted All-in-One Image Restoration for Maps"), ["All-in-One Image Restoration", "Image Restoration"]);
  assert.deepEqual(classify("A New Salt Diffusion Equation"), []);
});

test("custom dictionary phrases and storage bounds", () => {
  const vocab = normalizeTagVocabulary([{ name: "Cartography", definition: "Making maps", aliases: ["Map making"] }]);
  assert.deepEqual(importTopics({ title: "Map-making for Glass Islands" }, vocab), ["Cartography"]);
  const folders = Array.from({ length: 100 }, (_, i) => "Shelf " + i);
  assert.deepEqual(classify("Image Editing for Maps", { folders }), folders);
});

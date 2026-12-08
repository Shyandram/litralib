import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createPaperlibServer } from "../src/server.mjs";
import { LibraryStore } from "../src/store.mjs";
import { CodexPaperAssistant } from "../src/codex-paper.mjs";
import { paperFingerprint, parsePiSummary } from "../src/pi-paper.mjs";
import { normalizeTagVocabulary, tagDictionaryFingerprint } from "../src/tag-vocabulary.mjs";
import { reviewPublicTags, applyTagReview, undoTagReview } from "../src/tag-curator.mjs";
import { createSystemBackup, restoreSystemBackup } from "../src/system-backup.mjs";
import { paperMatchesSearch, rankCommandPalettePapers } from "../public/command-palette.js";

const summary = { tldr: "Uses diffusion to restore images.", method: ["Diffusion sampling"], limitations: ["Only tested on images"], keywords: ["diffusion sampling"], categoryTags: ["Super-resolution"] };
const saved = paper => ({ ...summary, fingerprint: paperFingerprint(paper), tagDictionaryFingerprint: tagDictionaryFingerprint(normalizeTagVocabulary()), publicTagSuggestions: [{ name: "Diffusion Models", reason: "The primary restoration method uses diffusion sampling." }] });

test("dictionary validates names, definitions and ambiguous aliases; legacy summaries remain readable", () => {
  assert.equal(normalizeTagVocabulary().find(t => t.name === "Datasets").aliases.includes("database"), true);
  assert.throws(() => normalizeTagVocabulary([{ name: "A", definition: "One", aliases: ["same"] }, { name: "B", definition: "Two", aliases: ["SAME"] }]), /more than one/);
  assert.throws(() => normalizeTagVocabulary([{ name: "A", definition: "" }]), /definition/);
  assert.throws(() => normalizeTagVocabulary([{ name: "A", definition: "One" }, { name: "a", definition: "Two" }]), /Duplicate/);
  assert.deepEqual(parsePiSummary(JSON.stringify(summary)).publicTagSuggestions, []);
  const parsed = parsePiSummary(JSON.stringify({ ...summary, publicTagSuggestions: [null, { name: "Diffusion Models", reason: "Method" }, { name: "diffusion models", reason: "Duplicate" }, { name: "Missing reason" }] }));
  assert.deepEqual(parsed.publicTagSuggestions, [{ name: "Diffusion Models", reason: "Method" }]);
});

test("full tag names retain separate abbreviations through search, sorting and reload", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tag-abbreviation-search-"));
  try {
    const config = { databaseFile: path.join(dir, "library.json"), pdfDir: dir };
    const store = new LibraryStore(config); await store.initialize();
    const paper = await store.create({ title: "A specific research method", folders: ["Zebra Research", "Alpha Research"] });
    await store.setFolderAbbreviation("Zebra Research", "QZ9");
    assert.deepEqual(store.data.folders, ["Alpha Research", "Zebra Research"]);
    assert.deepEqual(store.list({ search: "QZ9" }).map((p) => p.id), [paper.id]);
    const searchable = { ...paper, tagAbbreviations: ["QZ9"] };
    assert.equal(paperMatchesSearch(searchable, "tag:QZ9"), true);
    assert.deepEqual(rankCommandPalettePapers([searchable], "QZ9").map(p => p.id), [paper.id]);
    const reloaded = new LibraryStore(config); await reloaded.initialize();
    assert.deepEqual(reloaded.list({ search: "QZ9" }).map((p) => p.id), [paper.id]);
    await reloaded.setFolderAbbreviation("Zebra Research", "QZ8");
    assert.deepEqual(reloaded.list({ search: "QZ9" }).map((p) => p.id), []);
    assert.deepEqual(reloaded.list({ search: "QZ8" }).map((p) => p.id), [paper.id]);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("review consolidates aliases, limits assignments, excludes stale/private evidence and guards undo", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tag-curator-unit-"));
  try {
    const config = { databaseFile: path.join(dir, "library.json"), pdfDir: path.join(dir, "pdfs") };
    const store = new LibraryStore(config); await store.initialize();
    const first = await store.create({ title: "A diffusion model for super resolution", folders: ["SR", "Super-Resolution"], note: "PrivateNoteSecret", privateTagsByOwner: { admin: ["SecretPrivateTag"] }, starredBy: ["admin"] });
    const second = await store.create({ title: "Untitled topic", abstract: "We compare against object detection baselines.", folders: [] });
    const stale = await store.create({ title: "Unrelated paper", folders: [] });
    const assistant = { data: { sessions: { [first.id]: { pi: { summary: saved(first), chats: { admin: [{ content: "PrivateChatSecret" }] } } }, [stale.id]: { pi: { summary: { ...saved(stale), fingerprint: "outdated" } } } } } };
    const review = reviewPublicTags(store, assistant);
    assert.equal(review.passes.length, 3);
    assert.equal(review.changes.some(c => c.kind === "rename" && c.from === "SR" && c.to === "Super-Resolution"), true);
    const suggested = review.changes.find(c => c.paperId === first.id && c.to === "Diffusion Models");
    assert.equal(suggested.confidence, "high");
    assert.equal(review.changes.some(c => c.paperId === first.id && c.to === "Image Restoration"), false);
    assert.equal(review.changes.some(c => c.paperId === stale.id), false);
    assert.equal(review.uncertain.some(p => p.paperId === stale.id), true);
    assert.equal(review.changes.find(c => c.paperId === second.id && c.to === "Object Detection").confidence, "low");
    assert.doesNotMatch(JSON.stringify(review), /PrivateNoteSecret|SecretPrivateTag|PrivateChatSecret/);
    const before = store.snapshot();
    const selected = review.changes.filter(c => c.confidence === "high").map(c => c.id);
    assert.throws(() => applyTagReview(store, assistant, { token: review.token, changeIds: ["fake"] }), /current review/);
    assert.deepEqual(store.snapshot(), before);
    applyTagReview(store, assistant, { token: review.token, changeIds: selected });
    await store.persist();
    assert.deepEqual(store.get(first.id).folders, ["Super-Resolution", "Diffusion Models"]);
    assert.equal(store.list({ search: "Super Resolution" }).map((p) => p.id).includes(first.id), true);
    assert.equal(store.get(first.id).note, before.papers[0].note);
    assert.deepEqual(store.get(first.id).privateTagsByOwner, before.papers[0].privateTagsByOwner);
    assert.throws(() => applyTagReview(store, assistant, { token: review.token, changeIds: selected }), /changed/);
    const reloaded = new LibraryStore(config); await reloaded.initialize();
    assert.equal(reviewPublicTags(reloaded, assistant).undoAvailable, true);
    await reloaded.setPrivateTags(first.id, "admin", ["New private organization"]);
    undoTagReview(reloaded); await reloaded.persist();
    assert.deepEqual(reloaded.get(first.id).folders, before.papers[0].folders);
    assert.deepEqual(reloaded.get(first.id).privateTagsByOwner.admin, ["New private organization"]);
    const next = reviewPublicTags(reloaded, assistant);
    applyTagReview(reloaded, assistant, { token: next.token, changeIds: next.changes.filter(c => c.confidence === "high").map(c => c.id) });
    await reloaded.update(first.id, { folders: ["Human edit"] });
    assert.throws(() => undoTagReview(reloaded), /changed/);
    await reloaded.update(first.id, { folders: ["SR"] });
    reloaded.data.tagVocabulary.find(t => t.name === "Diffusion Models").definition = "Changed scope requires review.";
    assert.equal(reviewPublicTags(reloaded, assistant).changes.find(c => c.paperId === first.id && c.to === "Diffusion Models").confidence, "medium");
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("tag API permissions, dictionary-guided insights, scoped reviews, stale previews and full backups", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tag-curator-api-"));
  let prompt = "", calls = 0;
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, "pdfs"), password: "tag-curator-admin-secret", piOptions: {
    sourceReader: async () => ({ text: "A diffusion method for restoring high-resolution images.", source: { kind: "pdf", characters: 56 } }),
    runner: async input => { prompt = input.prompt; calls++; return { answer: JSON.stringify({ ...summary, publicTagSuggestions: [{ name: "Diffusion Models", reason: "The paper introduces a diffusion method." }, { name: "Invented category", reason: "Must be discarded" }] }) }; },
  } });
  await new Promise(resolve => app.server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const req = (url, cookie = "", method = "GET", body) => fetch(origin + url, { method, headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const login = async (username, password) => { const response = await req("/api/session", "", "POST", { username, password }); assert.equal(response.status, 200); return response.headers.get("set-cookie").split(";")[0]; };
  try {
    let admin = await login("admin", "tag-curator-admin-secret");
    const paper = await app.store.create({ title: "Restoration paper", arxiv: "2601.12345", folders: ["SR"], note: "PrivateNoteSecret" });
    await app.store.create({ title: "Other paper", folders: ["database"] });
    assert.equal((await req("/api/tags/review")).status, 401);
    for (const role of ["editor", "editor-pro", "user", "user-pro", "visitor"]) {
      await app.settingsStore.createAccount({ username: role, role, password: "account-password-long" });
      const cookie = await login(role, "account-password-long"), manager = role.startsWith("editor");
      assert.equal((await req("/api/tags/review", cookie)).status, manager ? 200 : 403);
      assert.equal((await req("/api/tags/dictionary", cookie)).status, manager ? 200 : 403);
      if (!manager) {
        assert.equal((await req("/api/tags/dictionary", cookie, "PUT", { entries: [] })).status, 403);
        assert.equal((await req("/api/tags/review", cookie, "POST", {})).status, 403);
        assert.equal((await req("/api/tags/review/undo", cookie, "POST", {})).status, 403);
      }
    }
    assert.equal((await req(`/api/papers/${paper.id}/pi`, admin, "POST", { action: "summarize" })).status, 202);
    await app.piService.queue;
    assert.equal(calls, 1); assert.match(prompt, /DICTIONARY JSON/); assert.match(prompt, /recheck/); assert.doesNotMatch(prompt, /PrivateNoteSecret/);
    assert.deepEqual(app.paperAssistant.data.sessions[paper.id].pi.summary.publicTagSuggestions.map(t => t.name), ["Diffusion Models"]);
    assert.deepEqual(app.store.get(paper.id).folders, ["SR"]);
    const scoped = (await (await req(`/api/tags/review?paperId=${paper.id}`, admin)).json()).data;
    assert.equal(scoped.stats.papers, 1); assert.equal(scoped.changes.every(c => c.kind === "assign" && c.paperId === paper.id), true);
    const selected = scoped.changes.filter(c => c.confidence === "high").map(c => c.id);
    assert.equal((await req("/api/tags/review", admin, "POST", { token: scoped.token, paperId: paper.id, changeIds: selected })).status, 200);
    assert.equal(calls, 1); assert.equal(app.piService.usage.overview("admin").used, 1);
    const backup = await createSystemBackup(app);
    assert.equal(backup.payload.library.tagVocabulary.length > 0, true);
    assert.equal(Boolean(backup.payload.library.tagCurationUndo), true);
    await restoreSystemBackup(backup, app);
    admin = await login("admin", "tag-curator-admin-secret");
    assert.equal(reviewPublicTags(app.store, app.paperAssistant).undoAvailable, true);
    assert.equal((await req("/api/tags/review/undo", admin, "POST", {})).status, 200);
    assert.deepEqual(app.store.get(paper.id).folders, ["SR"]);
    const preview = (await (await req("/api/tags/review", admin)).json()).data;
    app.paperAssistant.data.sessions[paper.id].pi.summary.keywords.push("new evidence");
    assert.equal((await req("/api/tags/review", admin, "POST", { token: preview.token, changeIds: preview.changes.map(c => c.id) })).status, 409);
    const dictionary = (await (await req("/api/tags/dictionary", admin)).json()).data;
    assert.equal((await req("/api/tags/dictionary", admin, "PUT", { entries: [{ name: "Bad", definition: "" }] })).status, 400);
    dictionary.find(t => t.name === "Diffusion Models").definition = "Diffusion-based methods, reviewed by the library curator.";
    assert.equal((await req("/api/tags/dictionary", admin, "PUT", { entries: dictionary })).status, 200);
    const restored = new CodexPaperAssistant(app.config); await restored.initialize();
    assert.equal(restored.data.sessions[paper.id].pi.summary.publicTagSuggestions[0].name, "Diffusion Models");
  } finally { app.piService.invalidate(); await new Promise(resolve => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
});

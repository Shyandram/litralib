import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createPaperlibServer } from "../src/server.mjs";
import { paperFingerprint } from "../src/pi-paper.mjs";
import { SettingsStore } from "../src/settings-store.mjs";
import { createSystemBackup, prepareSystemRestore } from "../src/system-backup.mjs";
import { investigationMindMap, investigationCoverage, investigationMarkdown } from "../public/research-model.js";
import { validateAnnotation } from "../src/reader-annotations.mjs";

test("question maps and briefs organize assessments around questions with explicit source status", () => {
  const workspace = { question: "How do trees reduce heat under drought?", subquestions: [{ id: "q1", text: "Which conditions matter?" }, { id: "q2", text: "What should we measure next?" }], answer: "A provisional answer", nextSteps: "Read the original study", findings: [
    { id: "n1", subquestionId: "q1", position: "challenges", note: "Drought may limit transfer", evidence: { paperId: "p1", field: "limitations", index: 0, kind: "insight", quote: "A secondary summary, not a paper quotation.", state: "outdated", source: { title: "Ecology study", year: "2025", authors: "A Researcher", url: "https://example.org/study", createdAt: "2026-10-18" } } },
  ] };
  const map = investigationMindMap(workspace);
  assert.equal(map.children[0].children[0].position, "challenges");
  assert.equal(map.children[0].children[0].label, workspace.findings[0].evidence.quote);
  assert.equal(map.children[0].children[0].children[0].paperId, "p1");
  assert.equal(map.children[1].children.length, 0);
  assert.deepEqual(investigationCoverage(workspace).map(item => [item.total, item.usable]), [[1, 0], [0, 0]]);
  assert.equal(investigationCoverage(workspace)[0].challenges, 0, "An outdated source must not count as a current challenge");
  const brief = investigationMarkdown(workspace);
  assert.match(brief, /secondary evidence/); assert.match(brief, /outdated/); assert.match(brief, /your assessment/);
  assert.match(brief, /not proof of a gap in the literature/); assert.match(brief, /https:\/\/example.org\/study/);
  const hidden = structuredClone(workspace); hidden.findings[0].evidence = { ...hidden.findings[0].evidence, quote: "", state: "restricted", source: null };
  assert.doesNotMatch(investigationMarkdown(hidden), /A secondary summary/);
});

test("private investigations validate source excerpts, isolate owners, preserve backups and revoke insight evidence", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "research-workspaces-"));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, "pdfs"), password: "research-admin-password" });
  await new Promise(resolve => app.server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const request = (url, cookie = "", method = "GET", body) => fetch(origin + url, { method, headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const login = async (username, password) => { const response = await request("/api/session", "", "POST", { username, password }); assert.equal(response.status, 200); return response.headers.get("set-cookie").split(";")[0]; };
  try {
    const admin = await login("admin", "research-admin-password");
    const alice = await app.settingsStore.createAccount({ username: "research-alice", role: "user", password: "research-alice-password" });
    await app.settingsStore.createAccount({ username: "research-bob", role: "editor", password: "research-bob-password" });
    await app.settingsStore.createAccount({ username: "research-visitor", role: "visitor", password: "research-visitor-password" });
    const cookie = await login("research-alice", "research-alice-password"), bob = await login("research-bob", "research-bob-password"), visitor = await login("research-visitor", "research-visitor-password");
    const paper = await app.store.create({ title: "Urban trees under drought", authors: "A Researcher", year: "2025", abstract: "Trees reduced local temperature in the studied city.", url: "https://example.org/ecology", folders: ["Ecology"], note: "PRIVATE_PAPER_NOTE" });
    await app.store.setPrivateTags(paper.id, alice.id, ["PRIVATE_TAG"]);
    app.paperAssistant.data.sessions[paper.id] = { pi: { summary: { tldr: "A study of urban cooling.", method: ["PRIVATE_INSIGHT_EVIDENCE"], limitations: ["One city and one season."], fingerprint: paperFingerprint(paper), createdAt: "2026-10-18T00:00:00.000Z", source: { kind: "pdf" } }, chats: { admin: [{ content: "PRIVATE_CHAT_SECRET" }] } } };
    await app.paperAssistant.persist();
    assert.equal((await request("/api/research/workspaces")).status, 401);
    assert.equal((await request("/api/research/workspaces", visitor)).status, 403);
    const listing = await (await request("/api/research/papers?search=Ecology", cookie)).json();
    assert.equal(listing.data.papers[0].id, paper.id); assert.doesNotMatch(JSON.stringify(listing), /PRIVATE_PAPER_NOTE|PRIVATE_TAG|PRIVATE_CHAT/);
    const route = `/api/research/evidence?ids=${paper.id}`;
    let context = (await (await request(route, cookie)).json()).data.papers[0];
    assert.deepEqual(Object.keys(context.fields), ["abstract", "highlights"]); assert.equal(context.status, "restricted");
    assert.doesNotMatch(JSON.stringify(context), /PRIVATE_INSIGHT_EVIDENCE|PRIVATE_CHAT|PRIVATE_TAG|PRIVATE_PAPER_NOTE/);
    const q = crypto.randomUUID(), findingId = crypto.randomUUID();
    const input = { question: "When does urban vegetation reduce heat?", subquestions: [{ id: q, text: "What are the conditions?" }], paperIds: [paper.id], answer: "A provisional answer", nextSteps: "Check drought conditions", findings: [
      { id: findingId, subquestionId: q, position: "context", note: "My observation", evidence: { paperId: paper.id, field: "abstract", index: 0, version: context.versions.abstract, quote: "FORGED_QUOTE", source: { url: "javascript:alert(1)" } } },
    ] };
    const observationId = crypto.randomUUID(), questionId = crypto.randomUUID();
    input.canvas = { version: 1, includeLegacy: true, nodes: [{ id: observationId, type: "experiment", label: "Pilot observation", details: "Measured cooling loss", interpretation: "Possible drought effect", position: { x: 123, y: 456 } }, { id: questionId, type: "question", label: "What explains it?", details: "", interpretation: "" }], edges: [{ id: crypto.randomUUID(), source: observationId, target: questionId, relation: "motivates" }] };
    const create = await request("/api/research/workspaces", cookie, "POST", { ...input, ownerId: "admin" }); assert.equal(create.status, 201);
    let workspace = (await create.json()).data;
    assert.equal(workspace.findings[0].evidence.quote, paper.abstract); assert.equal(workspace.findings[0].evidence.source.url, paper.url);
    const url = `/api/research/workspaces/${workspace.id}`;
    const { canvas: preservedCanvas, ...legacyInput } = workspace;
    const legacyUpdate = await request(url, cookie, "PATCH", legacyInput);
    assert.equal(legacyUpdate.status, 200); workspace = (await legacyUpdate.json()).data;
    assert.deepEqual(workspace.canvas, preservedCanvas, "Clients omitting canvas retain custom research records");
    assert.equal((await request(url, cookie, "PATCH", { ...workspace, canvas: { ...workspace.canvas, edges: [{ id: crypto.randomUUID(), source: observationId, target: crypto.randomUUID(), relation: "forged link" }] } })).status, 400);
    assert.equal((await request(url, bob)).status, 404); assert.equal((await request(url, admin)).status, 404);
    assert.deepEqual((await (await request("/api/research/workspaces", bob)).json()).data, []);
    assert.equal((await request(url, bob, "PATCH", workspace)).status, 404);
    assert.equal((await request(url, bob, "DELETE", { revision: workspace.revision })).status, 404);
    app.settingsStore.data.piInsightsShared = true;
    context = (await (await request(route, cookie)).json()).data.papers[0];
    const insight = { id: crypto.randomUUID(), subquestionId: q, position: "challenges", note: "An interpretation", evidence: { paperId: paper.id, field: "method", index: 0, version: context.versions.method } };
    const update = await request(url, cookie, "PATCH", { ...workspace, findings: [...workspace.findings, insight] }); assert.equal(update.status, 200);
    workspace = (await update.json()).data; assert.equal(workspace.findings[1].evidence.quote, "PRIVATE_INSIGHT_EVIDENCE");
    assert.equal((await request(url, cookie, "PATCH", { ...workspace, revision: workspace.revision - 1 })).status, 409);
    const simultaneous = await Promise.all([request(url, cookie, "PATCH", workspace), request(url, cookie, "PATCH", workspace)]);
    assert.deepEqual(simultaneous.map(response => response.status).sort(), [200, 409]);
    workspace = (await (await request(url, cookie)).json()).data;
    const backup = await createSystemBackup(app), prepared = prepareSystemRestore(backup, app);
    assert.equal(prepared.settings.researchWorkspaces[0].findings[1].evidence.quote, "PRIVATE_INSIGHT_EVIDENCE");
    assert.equal(prepared.settings.researchWorkspaces[0].canvas.nodes[0].details, "Measured cooling loss");
    assert.equal(prepared.settings.researchWorkspaces[0].canvas.edges[0].relation, "motivates");
    assert.deepEqual(prepared.settings.researchWorkspaces[0].canvas.nodes[0].position, { x: 123, y: 456 });
    const reloaded = new SettingsStore(app.config.settingsFile); await reloaded.initialize();
    assert.equal(reloaded.data.researchWorkspaces[0].question, input.question);
    assert.equal(reloaded.data.researchWorkspaces[0].canvas.nodes[0].interpretation, "Possible drought effect");
    app.paperAssistant.data.sessions[paper.id].pi.summary.method = ["Changed insight text"];
    let current = (await (await request(url, cookie)).json()).data;
    assert.equal(current.findings[1].evidence.state, "outdated"); assert.equal(current.findings[1].evidence.quote, "PRIVATE_INSIGHT_EVIDENCE");
    app.settingsStore.data.piInsightsShared = false;
    current = (await (await request(url, cookie)).json()).data;
    assert.equal(current.findings[1].evidence.state, "restricted"); assert.equal(current.findings[1].evidence.quote, "");
    assert.doesNotMatch(JSON.stringify(current), /PRIVATE_INSIGHT_EVIDENCE|Changed insight text|PRIVATE_CHAT_SECRET/);
    assert.equal((await request(url, cookie, "PATCH", current)).status, 200); // Redacted sources survive unrelated edits without disclosure.
    const forge = await request("/api/research/workspaces", cookie, "POST", { ...input, findings: [{ ...insight, id: crypto.randomUUID() }] }); assert.equal(forge.status, 409);
    assert.equal(app.piService.usage.overview(alice.id).used, 0);
    const normalSettings = await (await request("/api/settings", admin)).json(); assert.doesNotMatch(JSON.stringify(normalSettings), /When does urban vegetation|My observation|researchWorkspaces/);
    await app.settingsStore.deleteAccount(alice.id);
    assert.equal(app.settingsStore.data.researchWorkspaces.length, 0);
  } finally { app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
});

test("investigation evidence reuses only the owner's original-paper highlights with page and document provenance", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "research-highlight-evidence-"));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + "/pdfs", password: "highlight-research-admin" });
  await new Promise(resolve => app.server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const request = (url, cookie, method = "GET", body) => fetch(origin + url, { method, headers: { Cookie: cookie ?? "", Origin: origin, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  try {
    const account = await app.settingsStore.createAccount({ username: "highlight-researcher", role: "user", password: "highlight-researcher-password" });
    const login = await request("/api/session", "", "POST", { username: "highlight-researcher", password: "highlight-researcher-password" });
    const cookie = login.headers.get("set-cookie").split(";")[0];
    const paper = await app.store.create({ title: "An original ecology study", authors: "A Scientist", year: "2025" });
    paper.pdf = { storedName: "study.pdf", name: "study.pdf", size: 100, uploadedAt: "2026-10-18" };
    const highlight = validateAnnotation({ source: "pdf", fingerprint: "a".repeat(32), kind: "highlight", page: 7, quote: "A recorded original-paper passage.", comment: "Private interpretation, not part of the source quotation.", color: "yellow", rects: [{ x: .1, y: .1, width: .5, height: .02 }] });
    paper.readerAnnotationsByOwner = { [account.id]: [highlight, { ...highlight, id: crypto.randomUUID(), source: "slides", quote: "SLIDES_NOT_ORIGINAL_EVIDENCE" }], admin: [{ ...highlight, id: crypto.randomUUID(), quote: "OTHER_OWNER_SECRET_PASSAGE" }] };
    const context = (await (await request(`/api/research/evidence?ids=${paper.id}`, cookie)).json()).data.papers[0];
    assert.equal(context.status, "restricted");
    assert.deepEqual(context.fields.highlights, [highlight.quote]);
    assert.equal(context.fieldSources.highlights[0].page, 7);
    assert.equal(context.fieldSources.highlights[0].documentFingerprint, highlight.fingerprint);
    assert.doesNotMatch(JSON.stringify(context), /SLIDES_NOT_ORIGINAL|OTHER_OWNER_SECRET|Private interpretation/);
    const response = await request("/api/research/workspaces", cookie, "POST", { question: "What conditions support this observation?", subquestions: [], paperIds: [paper.id], answer: "", nextSteps: "", findings: [{ id: crypto.randomUUID(), subquestionId: "", position: "unresolved", note: "", evidence: { paperId: paper.id, field: "highlights", index: 0, version: context.versions.highlights, quote: "Forged text" } }] });
    assert.equal(response.status, 201);
    const workspace = (await response.json()).data;
    assert.equal(workspace.findings[0].evidence.kind, "highlight");
    assert.equal(workspace.findings[0].evidence.quote, highlight.quote);
    assert.equal(workspace.findings[0].evidence.source.page, 7);
    assert.match(investigationMarkdown(workspace), /Recorded PDF page: 7/);
    highlight.quote = "An edited highlight quotation.";
    const updated = (await (await request(`/api/research/workspaces/${workspace.id}`, cookie)).json()).data;
    assert.equal(updated.findings[0].evidence.state, "outdated");
    assert.equal(updated.findings[0].evidence.quote, "A recorded original-paper passage.");
    assert.equal(app.piService.usage.overview(account.id).used, 0);
  } finally { app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
});

test("Keep as evidence: one highlight goes into one of your maps and stays current while that highlight is unchanged", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "research-keep-evidence-"));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + "/pdfs", password: "keep-evidence-admin" });
  await new Promise(resolve => app.server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const request = (url, cookie, method = "GET", body) => fetch(origin + url, { method, headers: { Cookie: cookie ?? "", Origin: origin, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const login = async (username) => {
    const account = await app.settingsStore.createAccount({ username, role: "user", password: `${username}-password` });
    const response = await request("/api/session", "", "POST", { username, password: `${username}-password` });
    return { account, cookie: response.headers.get("set-cookie").split(";")[0] };
  };
  try {
    const alice = await login("keep-alice"), bob = await login("keep-bob");
    const paper = await app.store.create({ title: "A kept study", authors: "A Scientist", year: "2025" });
    paper.pdf = { storedName: "kept.pdf", name: "kept.pdf", size: 100, uploadedAt: "2026-11-08" };
    const make = (quote, extra = {}) => validateAnnotation({ source: "pdf", fingerprint: "b".repeat(32), kind: "highlight", page: 4, quote, comment: "", color: "yellow", rects: [{ x: .1, y: .1, width: .5, height: .02 }], ...extra });
    const a = make("Passage A from the paper.", { comment: "Why A matters to me." });
    const pageNote = validateAnnotation({ source: "pdf", fingerprint: "b".repeat(32), kind: "note", page: 2, quote: "", comment: "A page note", color: "yellow", rects: [] });
    const slide = { ...make("Slide passage."), id: crypto.randomUUID(), source: "slides" };
    const older = Array.from({ length: 12 }, (_, index) => ({ ...make(`Newer passage ${index}.`), updatedAt: new Date(Date.now() + 60_000 + index).toISOString() }));
    paper.readerAnnotationsByOwner = { [alice.account.id]: [a, pageNote, slide, ...older] };
    const create = async (cookie, question) => (await (await request("/api/research/workspaces", cookie, "POST", { question, subquestions: [], paperIds: [], answer: "", nextSteps: "", findings: [] })).json()).data;
    const map = await create(alice.cookie, "What does the kept study show?");
    const keep = (cookie, mapId, annotationId) => request(`/api/research/workspaces/${mapId}/evidence`, cookie, "POST", { paperId: paper.id, annotationId });

    // A is older than the 12 newest highlights and can still be kept; the comment becomes the note.
    const kept = await keep(alice.cookie, map.id, a.id);
    assert.equal(kept.status, 201);
    const result = (await kept.json()).data;
    assert.equal(result.findings, 1);
    let saved = (await (await request(`/api/research/workspaces/${map.id}`, alice.cookie)).json()).data;
    assert.deepEqual(saved.paperIds, [paper.id]);
    const finding = saved.findings[0];
    assert.equal(finding.id, result.findingId);
    assert.equal(finding.position, "unresolved");
    assert.equal(finding.note, "Why A matters to me.");
    assert.equal(finding.evidence.quote, a.quote);
    assert.equal(finding.evidence.source.page, 4);
    assert.equal(finding.evidence.source.annotationId, a.id);
    assert.equal(finding.evidence.state, "current");

    // Another highlight and a comment edit leave it current.
    paper.readerAnnotationsByOwner[alice.account.id].push(make("Passage B."));
    Object.assign(a, { comment: "Edited comment", updatedAt: new Date(Date.now() + 120_000).toISOString() });
    saved = (await (await request(`/api/research/workspaces/${map.id}`, alice.cookie)).json()).data;
    assert.equal(saved.findings[0].evidence.state, "current");
    // A save from the research page keeps it as it is.
    const resaved = await request(`/api/research/workspaces/${map.id}`, alice.cookie, "PATCH", { ...saved, answer: "Draft answer" });
    assert.equal(resaved.status, 200);
    assert.equal((await resaved.json()).data.findings[0].evidence.state, "current");

    // Refused: the same highlight twice, page notes, slides, another account's map or highlight.
    assert.equal((await keep(alice.cookie, map.id, a.id)).status, 409);
    assert.equal((await keep(alice.cookie, map.id, pageNote.id)).status, 404);
    assert.equal((await keep(alice.cookie, map.id, slide.id)).status, 404);
    assert.equal((await keep(bob.cookie, map.id, a.id)).status, 404);
    const bobMap = await create(bob.cookie, "Bob's question");
    assert.equal((await keep(bob.cookie, bobMap.id, a.id)).status, 404, "Bob cannot keep Alice's highlight");
    assert.equal((await request(`/api/research/workspaces/${map.id}/evidence`, alice.cookie, "GET")).status, 405);

    // Limits: 80 passages per map.
    const full = await create(alice.cookie, "A full map");
    const record = app.settingsStore.data.researchWorkspaces.find(item => item.id === full.id);
    record.paperIds = [paper.id];
    record.findings = Array.from({ length: 80 }, () => ({ id: crypto.randomUUID(), subquestionId: "", position: "context", note: "", evidence: { ...finding.evidence } }));
    assert.equal((await keep(alice.cookie, full.id, older[0].id)).status, 409);

    // Deleting the highlight makes the kept passage outdated; the recorded quotation stays.
    paper.readerAnnotationsByOwner[alice.account.id] = paper.readerAnnotationsByOwner[alice.account.id].filter(item => item.id !== a.id);
    saved = (await (await request(`/api/research/workspaces/${map.id}`, alice.cookie)).json()).data;
    assert.equal(saved.findings[0].evidence.state, "outdated");
    assert.equal(saved.findings[0].evidence.quote, a.quote);
  } finally { app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
});

test("highlight findings saved with the whole-list version stay current when another highlight is added", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "research-legacy-highlight-"));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + "/pdfs", password: "legacy-highlight-admin" });
  await new Promise(resolve => app.server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const request = (url, cookie, method = "GET", body) => fetch(origin + url, { method, headers: { Cookie: cookie ?? "", Origin: origin, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  try {
    const account = await app.settingsStore.createAccount({ username: "legacy-researcher", role: "user", password: "legacy-researcher-password" });
    const cookie = (await request("/api/session", "", "POST", { username: "legacy-researcher", password: "legacy-researcher-password" })).headers.get("set-cookie").split(";")[0];
    const paper = await app.store.create({ title: "Legacy study" });
    paper.pdf = { storedName: "legacy.pdf", name: "legacy.pdf", size: 100, uploadedAt: "2026-11-08" };
    const make = quote => validateAnnotation({ source: "pdf", fingerprint: "c".repeat(32), kind: "highlight", page: 3, quote, comment: "", color: "yellow", rects: [{ x: .1, y: .1, width: .5, height: .02 }] });
    paper.readerAnnotationsByOwner = { [account.id]: [make("The first passage.")] };
    const context = (await (await request(`/api/research/evidence?ids=${paper.id}`, cookie)).json()).data.papers[0];
    const created = await request("/api/research/workspaces", cookie, "POST", { question: "Legacy question", subquestions: [], paperIds: [paper.id], answer: "", nextSteps: "", findings: [{ id: crypto.randomUUID(), subquestionId: "", position: "unresolved", note: "", evidence: { paperId: paper.id, field: "highlights", index: 0, version: context.versions.highlights, quote: context.fields.highlights[0], source: context.fieldSources.highlights[0] } }] });
    const map = (await created.json()).data;
    paper.readerAnnotationsByOwner[account.id].push(make("A later passage."));
    const after = (await (await request(`/api/research/workspaces/${map.id}`, cookie)).json()).data;
    assert.equal(after.findings[0].evidence.state, "current");
  } finally { app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
});

test("Keep as evidence works on a map saved with a canvas, as the research page saves them", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "research-keep-canvas-"));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + "/pdfs", password: "keep-canvas-admin" });
  await new Promise(resolve => app.server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const request = (url, cookie, method = "GET", body) => fetch(origin + url, { method, headers: { Cookie: cookie ?? "", Origin: origin, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  try {
    const account = await app.settingsStore.createAccount({ username: "canvas-keeper", role: "user", password: "canvas-keeper-password" });
    const cookie = (await request("/api/session", "", "POST", { username: "canvas-keeper", password: "canvas-keeper-password" })).headers.get("set-cookie").split(";")[0];
    const paper = await app.store.create({ title: "Canvas study" });
    paper.pdf = { storedName: "canvas.pdf", name: "canvas.pdf", size: 100, uploadedAt: "2026-11-08" };
    const highlight = validateAnnotation({ source: "pdf", fingerprint: "d".repeat(32), kind: "highlight", page: 5, quote: "A canvas passage.", comment: "", color: "yellow", rects: [{ x: .1, y: .1, width: .5, height: .02 }] });
    paper.readerAnnotationsByOwner = { [account.id]: [highlight] };
    const created = await request("/api/research/workspaces", cookie, "POST", { question: "Canvas question", subquestions: [], paperIds: [], answer: "", nextSteps: "", findings: [], canvas: { version: 1, includeLegacy: false, nodes: [{ id: crypto.randomUUID(), type: "question", label: "Canvas question" }, { id: crypto.randomUUID(), type: "idea", label: "An idea" }], edges: [] } });
    assert.equal(created.status, 201);
    const map = (await created.json()).data;
    assert.equal((await request(`/api/research/workspaces/${map.id}/evidence`, cookie, "POST", { paperId: paper.id, annotationId: highlight.id })).status, 201);
    const saved = (await (await request(`/api/research/workspaces/${map.id}`, cookie)).json()).data;
    assert.equal(saved.findings[0].evidence.state, "current");
    assert.equal(saved.canvas.nodes.length, map.canvas.nodes.length, "the canvas is kept");
    // A later save from the research page, with the canvas it holds, keeps the passage.
    const resaved = await request(`/api/research/workspaces/${map.id}`, cookie, "PATCH", { ...saved, answer: "Answer" });
    assert.equal(resaved.status, 200);
    assert.equal((await resaved.json()).data.findings[0].evidence.state, "current");
  } finally { app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
});

// --- Add to map: under which point (storyline-first) ---
test("Add to map: a highlight or a paper can be filed under a challenge or claim of the chosen map", async () => {
  const { researchStoryline } = await import("../public/research-storyline.js");
  const { MESSAGES } = await import("../public/research-storyline-edit.js");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "research-add-to-map-"));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + "/pdfs", password: "add-to-map-admin" });
  await new Promise(resolve => app.server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const request = (url, cookie, method = "GET", body) => fetch(origin + url, { method, headers: { Cookie: cookie ?? "", Origin: origin, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const login = async (username) => {
    const account = await app.settingsStore.createAccount({ username, role: "user", password: `${username}-password` });
    const response = await request("/api/session", "", "POST", { username, password: `${username}-password` });
    return { account, cookie: response.headers.get("set-cookie").split(";")[0] };
  };
  try {
    const alice = await login("add-alice"), bob = await login("add-bob");
    const paper = await app.store.create({ title: "A highlighted study", authors: "A Scientist", year: "2025", abstract: "Shade cools streets." });
    paper.pdf = { storedName: "kept.pdf", name: "kept.pdf", size: 100, uploadedAt: "2026-11-08" };
    const make = (quote) => validateAnnotation({ source: "pdf", fingerprint: "e".repeat(32), kind: "highlight", page: 2, quote, comment: "", color: "yellow", rects: [{ x: .1, y: .1, width: .5, height: .02 }] });
    const a = make("Passage A."), b = make("Passage B."), c = make("Passage C.");
    paper.readerAnnotationsByOwner = { [alice.account.id]: [a, b, c] };
    const other = await app.store.create({ title: "Another study" }), third = await app.store.create({ title: "A third study" });
    const Q = crypto.randomUUID(), C = crypto.randomUUID(), CL = crypto.randomUUID(), I = crypto.randomUUID(), N1 = crypto.randomUUID(), N2 = crypto.randomUUID();
    const created = await request("/api/research/workspaces", alice.cookie, "POST", { question: "Does shade cool streets?", subquestions: [], paperIds: [], answer: "", nextSteps: "", findings: [], canvas: { version: 1, includeLegacy: false, nodes: [
      { id: Q, type: "question", label: "Does shade cool streets?" }, { id: C, type: "challenge", label: "Street heat is rarely measured" }, { id: CL, type: "claim", label: "Shade cools" }, { id: I, type: "idea", label: "Pair streets" },
    ], edges: [] } });
    assert.equal(created.status, 201);
    const map = (await created.json()).data;
    const get = async (cookie = alice.cookie, mapId = map.id) => (await (await request(`/api/research/workspaces/${mapId}`, cookie)).json()).data;
    const add = (body, cookie = alice.cookie, mapId = map.id) => request(`/api/research/workspaces/${mapId}/evidence`, cookie, "POST", body);
    const under = (saved, pointId) => researchStoryline(saved).sections.find(s => s.id === "related").groups.find(g => g.id === pointId)?.items.map(i => i.id) || [];

    // A highlight filed under a challenge.
    let response = await add({ paperId: paper.id, annotationId: a.id, pointId: C });
    assert.equal(response.status, 201);
    const kept = (await response.json()).data;
    assert.equal(kept.pointId, C);
    let saved = await get();
    assert.deepEqual(saved.canvas.edges, [{ id: kept.findingId + "-" + C, source: kept.findingId, target: C, relation: "supports" }]);
    assert.deepEqual(under(saved, C), [kept.findingId]);

    // Only a challenge or claim of that map; nothing is kept when refused.
    for (const pointId of [I, crypto.randomUUID(), "question"]) {
      response = await add({ paperId: paper.id, annotationId: b.id, pointId });
      assert.equal(response.status, 400);
      assert.equal((await response.json()).error.message, "Choose a challenge or a claim in that map.");
    }
    assert.equal((await get()).findings.length, 1);

    // Keeping it again: with a point, the kept passage is filed there; without one, it is refused as today.
    response = await add({ paperId: paper.id, annotationId: a.id, pointId: CL });
    assert.equal(response.status, 201);
    assert.equal((await response.json()).data.findingId, kept.findingId);
    saved = await get();
    assert.equal(saved.findings.length, 1);
    assert.deepEqual(under(saved, CL), [kept.findingId]);
    response = await add({ paperId: paper.id, annotationId: a.id, pointId: CL });
    assert.equal(response.status, 201, "already filed there is not an error");
    assert.equal((await get()).revision, saved.revision, "and changes nothing");
    assert.equal((await add({ paperId: paper.id, annotationId: a.id })).status, 409);

    // A paper: added to the map, and with a point filed under it.
    response = await add({ paperId: other.id });
    assert.equal(response.status, 201);
    const added = (await response.json()).data;
    assert.deepEqual([added.id, added.question, added.pointId], [map.id, "Does shade cool streets?", ""]);
    assert.ok(added.paperIds.includes(other.id) && Number.isInteger(added.revision));
    response = await add({ paperId: third.id, pointId: C });
    assert.equal(response.status, 201);
    assert.equal((await response.json()).data.pointId, C);
    saved = await get();
    assert.deepEqual(saved.canvas.edges.filter(e => e.source === "paper:" + third.id), [{ id: third.id + "-" + C, source: "paper:" + third.id, target: C, relation: "supports" }]);
    assert.ok(under(saved, C).includes("paper:" + third.id));
    // A paper already in the map: refused without a point; with one, it is filed there, bringing its passages.
    response = await add({ paperId: other.id });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).error.message, "This paper is already in that map.");
    response = await add({ paperId: paper.id, pointId: CL });
    assert.equal(response.status, 201);
    saved = await get();
    assert.deepEqual(saved.canvas.edges.filter(e => e.source === "paper:" + paper.id), [{ id: paper.id + "-" + CL, source: "paper:" + paper.id, target: CL, relation: "supports" }]);
    assert.deepEqual(under(saved, CL), [kept.findingId]);
    assert.equal((await add({ paperId: paper.id, pointId: I })).status, 400);

    // Unknown paper, another account's map, a full map.
    assert.equal((await add({ paperId: crypto.randomUUID() })).status, 404);
    assert.equal((await add({ paperId: other.id }, bob.cookie)).status, 404);
    assert.equal((await add({ paperId: paper.id, annotationId: b.id, pointId: C }, bob.cookie)).status, 404);
    const record = app.settingsStore.data.researchWorkspaces.find(item => item.id === map.id);
    const extra = [];
    for (let n = record.paperIds.length; n < 12; n++) extra.push((await app.store.create({ title: "Filler " + n })).id);
    record.paperIds = [...record.paperIds, ...extra];
    const thirteenth = await app.store.create({ title: "One too many" });
    response = await add({ paperId: thirteenth.id });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).error.message, "A map can hold 12 papers.");

    // At 180 connections a highlight cannot be filed: refused, and nothing is kept.
    record.canvas.nodes.push({ id: N1, type: "note", label: "n1", details: "", interpretation: "", origin: "user" }, { id: N2, type: "note", label: "n2", details: "", interpretation: "", origin: "user" });
    record.canvas.edges = [...record.canvas.edges, ...Array.from({ length: 180 - record.canvas.edges.length }, (_, i) => ({ id: crypto.randomUUID(), source: N1, target: N2, relation: "r" + i }))];
    const findings = record.findings.length;
    response = await add({ paperId: paper.id, annotationId: b.id, pointId: C });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).error.message, MESSAGES.edgeLimitFile);
    assert.equal((await get()).findings.length, findings);
    record.canvas.edges = record.canvas.edges.filter(e => e.source !== N1);
    record.canvas.nodes = record.canvas.nodes.filter(n => n.type !== "note");
    record.paperIds = record.paperIds.filter(id => !extra.includes(id));

    // Another window saves in between: read once more and try again.
    const save = app.research.save.bind(app.research);
    let calls = 0;
    app.research.save = async (...args) => {
      if (calls++ === 0) { const live = app.settingsStore.data.researchWorkspaces.find(item => item.id === map.id); live.revision += 1; }
      return save(...args);
    };
    response = await add({ paperId: paper.id, annotationId: b.id, pointId: C });
    assert.equal(response.status, 201);
    assert.equal(calls, 2);
    calls = 0;
    response = await add({ paperId: thirteenth.id, pointId: CL });
    assert.equal(response.status, 201);
    assert.equal(calls, 2);
    app.research.save = save;
    saved = await get();
    assert.ok(saved.paperIds.includes(thirteenth.id));
    assert.ok(under(saved, CL).includes("paper:" + thirteenth.id));
    // Every save stayed strict-valid (the GET would not hold a canvas the server refused).
    assert.equal((await request(`/api/research/workspaces/${map.id}`, alice.cookie, "PATCH", saved)).status, 200);
  } finally { app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
});

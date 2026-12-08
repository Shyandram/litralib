import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { test } from "node:test";
import { CodexPaperAssistant } from "../src/codex-paper.mjs";
import { PiPaperService } from "../src/pi-paper.mjs";
import { loadConfig } from "../src/config.mjs";
import { PI_MODEL, PI_PROVIDER, PiUsageStore, piWeek, normalizePiUsage } from "../src/pi-usage.mjs";
import { canGeneratePi, canAskPi, canReadPi, piWeeklyLimit } from "../public/pi-permissions.js";

const paper = { id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", title: "Quota test paper", arxiv: "2601.12345" };
const pro = { accountId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", role: "editor-pro" };
const job = () => ({ id: crypto.randomUUID(), action: "summarize" });

test("Token averages use completed measurements from each exact model, provider, feature and account", async () => {
  const assistant = { data: { sessions: {} }, persist: async () => {} };
  const store = new PiUsageStore(assistant);
  const other = { accountId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", role: "editor-pro" };
  async function receipt({ tokens, identity = pro, action = "ask", feature = action, provider = "google", status = "completed" }) {
    const id = crypto.randomUUID();
    await store.reserve({ id, action, provider, model: "fixture-model" }, paper, identity, { feature });
    if (tokens !== undefined) await store.recordTokens(id, { totalTokens: tokens });
    await store.update(id, status);
  }
  await receipt({ tokens: 800 });
  await receipt({ tokens: 1200 });
  await receipt({ tokens: 4900, feature: "research-answer" });
  await receipt({ tokens: 2300, provider: "anthropic" });
  await receipt({ tokens: 5550, identity: other });
  await receipt({ tokens: 9999, status: "failed" });
  await receipt({});
  const ours = store.tokenAverages(pro.accountId);
  assert.deepEqual(ours.map(({ provider, feature, averageTokens, samples }) => [provider, feature, averageTokens, samples]), [
    ["google", "ask", 1000, 2], ["google", "research-answer", 4900, 1], ["anthropic", "ask", 2300, 1],
  ]);
  assert.equal(store.tokenAverages().find(item => item.provider === "google" && item.feature === "ask").averageTokens, 2517);
  assert.equal(store.overview(pro.accountId).used, 6);
  const legacy = { ...store.records()[0], id: crypto.randomUUID(), feature: undefined, paperTitle: "Research graph answer" };
  assert.equal(normalizePiUsage({ records: [legacy] }).records[0].feature, "research-answer");
});

test("User Pro has ten combined requests, private chat, and policy-controlled reading", async () => {
  const assistant = { data: { sessions: {} }, persist: async () => {} };
  const usage = new PiUsageStore(assistant, { roleFor: () => "user-pro" });
  assert.equal(canGeneratePi("user-pro"), true);
  assert.equal(canAskPi("user-pro"), true);
  assert.equal(canReadPi("user-pro", false), false);
  assert.equal(canReadPi("user-pro", true), true);
  assert.equal(piWeeklyLimit("user-pro"), 10);
  const attempts = await Promise.allSettled(Array.from({ length: 13 }, (_, i) => usage.reserve({ ...job(), action: i % 2 ? "ask" : "summarize" }, paper, { ...pro, role: "user-pro" })));
  assert.equal(attempts.filter(result => result.status === "fulfilled").length, 10);
  assert.equal(usage.overview(pro.accountId).remaining, 0);
  assert.equal(normalizePiUsage(assistant.data.piUsage).records.every(record => record.role === "user-pro"), true);
});

test("Editor quota is atomic, role-aware, durable, and cannot be reset by role changes", async () => {
  let role = "editor";
  let now = Date.parse("2026-09-28T00:00:00Z");
  const assistant = { data: { sessions: {} }, persist: async () => {} };
  const usage = new PiUsageStore(assistant, { clock: () => now, roleFor: () => role });
  const editor = { ...pro, role: "editor" };
  const attempts = await Promise.allSettled(Array.from({ length: 8 }, () => usage.reserve(job(), paper, editor)));
  assert.equal(attempts.filter(result => result.status === "fulfilled").length, 5);
  assert.equal(usage.overview(editor.accountId).limit, 5);
  assert.equal(usage.overview(editor.accountId).remaining, 0);
  const receipt = usage.history(editor.accountId)[0];
  await usage.update(receipt.id, "failed");
  assert.equal(usage.overview(editor.accountId).used, 5);
  assert.equal(normalizePiUsage(assistant.data.piUsage).records.every(record => record.role === "editor"), true);
  role = "editor-pro";
  assert.equal(usage.overview(editor.accountId).remaining, 45);
  role = "editor";
  await assert.rejects(usage.reserve(job(), paper, { ...editor, role: "admin" }), error => error.status === 429);
  now = Date.parse("2026-10-04T16:00:00Z");
  assert.equal(usage.overview(editor.accountId).remaining, 5);
});

test("Editors cannot chat even through the service; denied actions do not consume quota", async () => {
  let calls = 0;
  const assistant = { data: { sessions: {} }, persist: async () => {} };
  const service = new PiPaperService({}, assistant, { runner: async () => { calls++; }, sourceReader: async () => { calls++; } });
  await assert.rejects(service.start(paper, { ...pro, role: "editor" }, { action: "ask", message: "Explain" }), error => error.status === 403);
  assert.equal(calls, 0); assert.equal(service.usage.records().length, 0);
  assert.equal(canGeneratePi("editor"), true); assert.equal(canAskPi("editor"), false);
  assert.equal(piWeeklyLimit("editor"), 5); assert.equal(piWeeklyLimit("admin"), 50);
  assert.equal(piWeeklyLimit("editor-pro"), 50); assert.equal(piWeeklyLimit("user"), 0);
});

test("Downgrading Editor Pro to Editor drops an in-flight question and hides old conversations", async () => {
  let role = "editor-pro", release, entered;
  const running = new Promise(resolve => { entered = resolve; });
  const assistant = { data: { sessions: {} }, persist: async () => {} };
  const service = new PiPaperService({}, assistant, {
    roleFor: () => role,
    authorize: (_accountId, action) => canGeneratePi(role) && (action !== "ask" || canAskPi(role)),
    sourceReader: async () => ({ text: "Evidence", source: { kind: "arxiv-html" } }),
    runner: async () => { entered(); return new Promise(resolve => { release = resolve; }); },
  });
  const question = await service.start(paper, pro, { action: "ask", message: "Explain" });
  await running; role = "editor"; release({ answer: "Private answer", tokens: { input: 120, output: 14, cacheRead: 15, cacheWrite: 17, totalTokens: 166, cost: { total: 900 } } }); await service.queue;
  assert.equal(service.get(question.id, { ...pro, role: "editor" }), null);
  assert.deepEqual(assistant.data.sessions, {});
  assert.equal(service.usage.overview(pro.accountId).limit, 5);
  assert.equal(service.usage.overview(pro.accountId).used, 1);
  assert.equal(service.usage.history(pro.accountId)[0].status, "cancelled");
  assert.deepEqual(service.usage.history(pro.accountId)[0].tokens, { input: 120, output: 14, cacheRead: 15, cacheWrite: 17, totalTokens: 166 });
  assert.deepEqual(normalizePiUsage(assistant.data.piUsage).records[0].tokens, service.usage.history(pro.accountId)[0].tokens);
  assert.equal(Object.hasOwn(service.history(paper, pro.accountId, { role: "editor" }), "messages"), false);
});

test("Pi weeks reset at Monday midnight in Taipei, not UTC or a rolling week", () => {
  const before = piWeek(Date.parse("2026-09-27T15:59:59.999Z"));
  const after = piWeek(Date.parse("2026-09-27T16:00:00.000Z"));
  assert.equal(before.resetsAt, "2026-09-27T16:00:00.000Z");
  assert.equal(after.startsAt, before.resetsAt);
  assert.equal(after.resetsAt, "2026-10-04T16:00:00.000Z");
});

test("Pi provider and model cannot be overridden by environment or configuration defaults", () => {
  const config = loadConfig({ piModel: "another-model", piProvider: "another-provider" });
  assert.equal(config.piModel, PI_MODEL);
  assert.equal(config.piProvider, PI_PROVIDER);
});

test("Concurrent requests reserve at most 50; receipts survive restart, restore, paper deletion and week reset", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "paperlib-pi-usage-"));
  const config = { assistantFile: path.join(dir, "sessions.json"), dataDir: dir, pdfDir: dir };
  const assistant = new CodexPaperAssistant(config); await assistant.initialize();
  let now = Date.parse("2026-09-27T15:59:00Z");
  const usage = new PiUsageStore(assistant, { clock: () => now });
  try {
    const results = await Promise.allSettled(Array.from({ length: 51 }, () => usage.reserve(job(), paper, pro)));
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 50);
    assert.equal(results.find((r) => r.status === "rejected").reason.code, "PI_WEEKLY_LIMIT");
    assert.equal(usage.overview(pro.accountId).remaining, 0);
    assert.equal(usage.overview("admin").used, 0);
    for (let index = 0; index < 50; index++) await usage.reserve(job(), paper, { accountId: "admin", role: "admin" });
    await assert.rejects(usage.reserve(job(), paper, { accountId: "admin", role: "admin" }), (error) => error.status === 429);
    const first = usage.history(pro.accountId)[0];
    await usage.update(first.id, "cancelled");
    assert.equal(usage.overview(pro.accountId).used, 50);
    assert.equal(usage.history(pro.accountId, 10).length, 10);
    const page = usage.history(pro.accountId, 10, usage.history(pro.accountId, 10).at(-1).id);
    assert.equal(page.length, 10); assert.equal(page.some((r) => r.accountId === "admin"), false);
    await assistant.reset(paper.id, { all: true });
    assert.equal(usage.overview(pro.accountId).used, 50);
    const backup = assistant.snapshot();
    const reload = new CodexPaperAssistant(config); await reload.initialize();
    const restored = new PiUsageStore(reload, { clock: () => now });
    await restored.recover();
    assert.equal(restored.overview(pro.accountId).used, 50);
    assert.equal(restored.history(pro.accountId).filter((r) => r.status === "interrupted").length, 49);
    await reload.replaceSnapshot(backup);
    assert.equal(restored.overview(pro.accountId).used, 50);
    await reload.replaceSnapshot({ version: 1, sessions: {} });
    assert.equal(restored.overview(pro.accountId).used, 50);
    assert.equal(reload.prepareRestore({ version: 1, sessions: {} }).piUsage.records.length, 0);
    now = Date.parse("2026-09-27T16:00:00Z");
    assert.equal(restored.overview(pro.accountId).remaining, 50);
    await restored.reserve(job(), paper, pro);
    assert.equal(restored.overview(pro.accountId).used, 1);
    assert.equal(restored.history(pro.accountId, 200).length, 51);
    const stat = await fs.stat(config.assistantFile); assert.equal(stat.mode & 0o777, 0o600);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("Pi fails closed when quota cannot be saved, without invoking the model", async () => {
  let calls = 0;
  const assistant = { data: { sessions: {} }, persist: async () => { throw new Error("Disk unavailable"); } };
  const service = new PiPaperService({}, assistant, { runner: async () => { calls += 1; }, sourceReader: async () => ({ text: "", source: {} }) });
  await assert.rejects(service.start(paper, pro), /Disk unavailable/);
  assert.equal(calls, 0);
  assert.equal(service.usage.overview(pro.accountId).used, 0);
});

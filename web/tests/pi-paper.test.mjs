import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createPaperlibServer } from "../src/server.mjs";
import { CodexPaperAssistant } from "../src/codex-paper.mjs";
import { normalizePiState, parsePiSummary, PiPaperService } from "../src/pi-paper.mjs";

const summary = { tldr: "Core idea", keywords: ["Diffusion sampling", "Frame interpolation"], categoryTags: ["Computer vision", "Video processing"], problem: ["Problem"], method: ["Method"], results: ["Not available"], limitations: ["Abstract only"], takeaways: ["Check evidence"] };
const sourceReader = async () => ({ text: "Test paper abstract", source: { kind: "abstract", truncated: false, characters: 19, warning: "Abstract only" } });
const identity = { role: "editor-pro", accountId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa" };

test("User Pro preserves User permissions and gets ten policy-controlled summary/chat requests", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "paperlib-user-pro-"));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, "pdfs"), password: "test-admin-secret-long", pdfUploadEnabled: true, piOptions: { sourceReader, runner: async ({ action }) => ({ answer: action === "ask" ? "Answer" : JSON.stringify(summary) }) } });
  await new Promise(resolve => app.server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const req = (url, token, method = "GET", body) => fetch(base + url, { method, headers: { Cookie: token, Origin: base, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const login = async (username, password) => {
    const response = await req("/api/session", "", "POST", { username, password });
    assert.equal(response.status, 200); return response.headers.get("set-cookie").split(";")[0];
  };
  try {
    const admin = await login("admin", "test-admin-secret-long");
    const account = await app.settingsStore.createAccount({ username: "user-pro", role: "user-pro", password: "test-user-secret" });
    assert.equal(app.settingsStore.prepareRestore(app.settingsStore.snapshot()).accounts.find(a => a.id === account.id).role, "user-pro");
    const token = await login("user-pro", "test-user-secret");
    const paper = await app.store.create({ title: "Admin paper", arxiv: "2601.12345", ownerId: "admin" });
    assert.equal((await req(`/api/papers/${paper.id}/pi`, token, "POST", { action: "summarize" })).status, 403);
    assert.equal(app.piService.usage.overview(account.id).used, 0);
    for (const [url, method, body] of [
      [`/api/papers/${paper.id}`, "PATCH", { title: "Unauthorized edit" }],
      [`/api/papers/${paper.id}`, "DELETE"],
      [`/api/papers/${paper.id}/pdf`, "PUT"],
      [`/api/papers/${paper.id}/slides`, "PUT"],
      ["/api/admin/backup", "GET"],
      ["/api/admin/pi/usage", "GET"],
      ["/api/settings/pi-insights-policy", "PATCH", { enabled: true }],
    ]) assert.equal((await req(url, token, method, body)).status, 403, url);
    const created = await req("/api/papers", token, "POST", { title: "Own paper", arxiv: "2601.54321" });
    assert.equal(created.status, 201);
    const own = (await created.json()).data;
    assert.equal((await req(`/api/papers/${own.id}`, token, "PATCH", { title: "Own revised paper" })).status, 200);
    assert.equal((await req(`/api/papers/${own.id}`, token, "PATCH", { tags: ["Unauthorized public tag"] })).status, 403);
    assert.equal((await req("/api/settings/pi-insights-policy", admin, "PATCH", { enabled: true })).status, 200);
    for (let i = 0; i < 10; i++) {
      const response = await req(`/api/papers/${paper.id}/pi`, token, "POST", { action: i % 2 ? "ask" : "summarize", message: "Explain the method" });
      assert.equal(response.status, 202);
      await app.piService.queue;
    }
    const usage = (await (await req("/api/pi/usage", token)).json()).data;
    assert.equal(usage.limit, 10); assert.equal(usage.used, 10); assert.equal(usage.remaining, 0);
    assert.equal((await req(`/api/papers/${paper.id}/pi`, token, "POST", { action: "summarize" })).status, 429);
    assert.equal((await req(`/api/papers/${paper.id}/pi/insights`, token)).status, 200);
    assert.equal((await req("/api/settings/pi-insights-policy", admin, "PATCH", { enabled: false })).status, 200);
    assert.equal((await req(`/api/papers/${paper.id}/pi`, token)).status, 403);
    assert.equal((await req(`/api/papers/${paper.id}/pi/insights`, token)).status, 403);
  } finally { app.piService.invalidate(); await new Promise(resolve => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
});

test("Pi summaries validate their schema and normalize persisted private chats", () => {
  assert.equal(parsePiSummary(`\`\`\`json\n${JSON.stringify(summary)}\n\`\`\``).tldr, summary.tldr);
  assert.throws(() => parsePiSummary('{"tldr":"x"}'));
  assert.throws(() => parsePiSummary("not JSON"));
  const state = normalizePiState({ summary: { ...summary, source: { kind: "fake", warning: "Abstract only" } }, chats: { admin: [{ role: "system", content: "ignored" }, { role: "assistant", content: "Answer" }] } });
  assert.equal(state.summary.source.kind, "abstract");
  assert.equal(state.chats.admin.length, 1);
});

test("Pi suggestions normalize safely and retain legacy summaries", () => {
  const legacy = { ...summary }; delete legacy.keywords; delete legacy.categoryTags;
  const parsed = parsePiSummary(JSON.stringify(legacy));
  assert.deepEqual(parsed.keywords, []); assert.deepEqual(parsed.categoryTags, []);
  assert.equal(normalizePiState({ summary: legacy }).summary.tldr, summary.tldr);
  const suggestions = parsePiSummary(JSON.stringify({ ...summary,
    keywords: [" Diffusion ", "diffusion", null, {}, "", "x".repeat(200), ...Array.from({ length: 20 }, (_, i) => `Keyword ${i}`)],
    categoryTags: [" Computer vision ", "computer VISION", 42, "Video processing"],
  }));
  assert.equal(suggestions.keywords.length, 8);
  assert.equal(suggestions.keywords[0], "Diffusion");
  assert.equal(suggestions.keywords[1].length, 100);
  assert.deepEqual(suggestions.categoryTags, ["Computer vision", "Video processing"]);
  assert.deepEqual(parsePiSummary(JSON.stringify({ ...summary, keywords: "not an array", categoryTags: {} })).keywords, []);
});

test("Pi jobs isolate questions by account, persist summaries, detect stale metadata and cancel safely", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "paperlib-pi-test-"));
  const config = { assistantFile: path.join(dir, "sessions.json"), dataDir: dir, pdfDir: dir };
  const assistant = new CodexPaperAssistant(config); await assistant.initialize();
  const paper = { id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", title: "Paper", arxiv: "2601.12345", abstract: "Evidence", note: "PRIVATE NOTE SHOULD NOT BE SENT" };
  let captured;
  const service = new PiPaperService(config, assistant, { sourceReader, runner: async ({ prompt }) => { captured = prompt; return { answer: prompt.startsWith("Summarize") ? JSON.stringify(summary) : "Answer", provider: "test", model: "test" }; } });
  const job = await service.start(paper, identity);
  assert.equal(service.get(job.id, { ...identity, accountId: "other" }), null);
  await service.queue;
  assert.equal(service.get(job.id, identity).status, "completed");
  assert.equal(service.history(paper, identity.accountId).summary.tldr, summary.tldr);
  assert.deepEqual(service.history(paper, identity.accountId).summary.keywords, summary.keywords);
  assert.deepEqual(service.history(paper, identity.accountId).summary.categoryTags, summary.categoryTags);
  assert.match(captured, /3–8 distinct keywords/);
  assert.match(captured, /1–4 categoryTags/);
  assert.match(captured, /not claims that library tags exist or have been applied/);
  assert.equal(captured.includes(paper.note), false);
  assert.equal(service.history({ ...paper, title: "Updated" }, identity.accountId).stale, true);
  await service.start(paper, identity, { action: "ask", message: "Explain" }); await service.queue;
  assert.equal(service.history(paper, identity.accountId).messages.length, 2);
  assert.equal(service.history(paper, "admin").messages.length, 0);
  const reloaded = new CodexPaperAssistant(config); await reloaded.initialize();
  assert.equal(reloaded.snapshot().sessions[paper.id].pi.summary.tldr, summary.tldr);
  assert.deepEqual(reloaded.snapshot().sessions[paper.id].pi.summary.keywords, summary.keywords);
  assert.deepEqual(reloaded.prepareRestore(assistant.snapshot()).sessions[paper.id].pi.summary.categoryTags, summary.categoryTags);
  assert.equal(reloaded.prepareRestore(assistant.snapshot()).sessions[paper.id].pi.chats[identity.accountId].length, 2);
  const cancelled = await service.start(paper, identity); await service.cancel(cancelled.id, identity); await service.queue;
  assert.equal(service.get(cancelled.id, identity).status, "cancelled");
  await assert.rejects(service.start(paper, identity, { action: "shell" }));
  await assert.rejects(service.start(paper, identity, { action: "ask" }));
  await fs.rm(dir, { recursive: true, force: true });
});

test("Pi cancels running work, enforces per-account queue limits and drops revoked work", async () => {
  const assistant = { data: { sessions: {} }, persist: async () => {} };
  let release, entered, allowed = true;
  const running = new Promise((resolve) => { entered = resolve; });
  const service = new PiPaperService({}, assistant, { sourceReader, authorize: () => allowed, runner: async () => { entered(); return new Promise((resolve) => { release = resolve; }); } });
  const paper = { id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", title: "Paper", arxiv: "2601.12345" };
  const first = await service.start(paper, identity); await running;
  assert.equal((await service.start(paper, identity)).id, first.id);
  const second = await service.start({ ...paper, id: "cccccccc-cccc-cccc-cccc-cccccccccccc" }, identity);
  await assert.rejects(service.start({ ...paper, id: "dddddddd-dddd-dddd-dddd-dddddddddddd" }, identity), (error) => error.status === 429);
  await service.cancel(first.id, identity); allowed = false;
  release({ answer: JSON.stringify(summary) }); await service.queue;
  assert.equal(service.get(first.id, identity).status, "cancelled");
  assert.equal(service.get(second.id, identity).status, "cancelled");
  assert.deepEqual(assistant.data.sessions, {});
});

test("Editor gets five shared insights with no chat; Admin/Pro keep fifty and User/Visitor stay restricted", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "paperlib-pi-api-"));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, "pdfs"), password: "test-admin-secret-long", host: "127.0.0.1", port: 0, piOptions: { sourceReader, runner: async () => ({ answer: JSON.stringify(summary), model: "test" }) } });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const req = (url, token, method = "GET", body) => fetch(base + url, { method, headers: { ...(token ? { Cookie: token } : {}), ...(method !== "GET" ? { Origin: base } : {}), "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const login = async (username, password) => {
    const res = await req("/api/session", "", "POST", { username, password });
    assert.equal(res.status, 200); return res.headers.get("set-cookie").split(";")[0];
  };
  try {
    const admin = await login("admin", "test-admin-secret-long");
    const paper = await app.store.create({ title: "Permission paper", arxiv: "2601.12345", abstract: "Test abstract" });
    for (const role of ["editor-pro", "editor", "user", "visitor"]) {
      const account = await app.settingsStore.createAccount({ username: role, role, password: "test-user-secret", displayName: role });
      const token = await login(role, "test-user-secret");
      const session = await req("/api/session", token); const sessionData = await session.json();
      assert.equal(sessionData.data.identity.role, role);
      const generator = ["editor-pro", "editor"].includes(role);
      const expected = generator ? 200 : 403;
      assert.equal((await req(`/api/papers/${paper.id}/pi`, token)).status, expected);
      const start = await req(`/api/papers/${paper.id}/pi`, token, "POST", { action: "summarize" });
      assert.equal(start.status, generator ? 202 : 403);
      if (generator) await app.piService.queue;
      assert.equal((await req("/api/pi/jobs/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", token)).status, generator ? 404 : 403);
      assert.equal((await req("/api/pi/usage", token)).status, generator ? 200 : 403);
      assert.equal((await req("/api/admin/pi/usage", token)).status, 403);
      assert.equal((await req("/api/settings/pi-insights-policy", token, "PATCH", { enabled: true })).status, 403);
      const insightsPath = `/api/papers/${paper.id}/pi/insights`;
      assert.equal((await req(insightsPath, token)).status, generator ? 200 : 403);
      assert.equal((await req("/api/settings/pi-insights-policy", admin, "PATCH", { enabled: true })).status, 200);
      const shared = await req(insightsPath, token);
      assert.equal(shared.status, role === "visitor" ? 403 : 200);
      if (shared.status === 200) {
        const sharedData = (await shared.json()).data;
        assert.deepEqual(Object.keys(sharedData).sort(), ["stale", "summary"]);
        if (["user", "editor"].includes(role)) assert.equal(sharedData.summary.tldr, summary.tldr);
      }
      assert.equal((await req(insightsPath, token, "POST", {})).status, role === "visitor" ? 403 : 405);
      assert.equal((await req("/api/settings/pi-insights-policy", admin, "PATCH", { enabled: false })).status, 200);
      assert.equal((await req(insightsPath, token)).status, generator ? 200 : 403);
      if (role === "editor") {
        const job = (await start.json()).data;
        app.paperAssistant.data.sessions[paper.id].pi.chats[account.id] = [{ role: "user", content: "Old private question from an earlier role", createdAt: new Date().toISOString() }];
        const data = (await (await req(`/api/papers/${paper.id}/pi`, token)).json()).data;
        assert.equal(data.summary.tldr, summary.tldr);
        assert.equal(Object.hasOwn(data, "messages"), false);
        assert.equal(JSON.stringify(data).includes("Old private question"), false);
        assert.equal(data.usage.limit, 5);
        assert.equal((await req(`/api/pi/jobs/${job.id}`, token)).status, 200);
        const deniedAsk = await req(`/api/papers/${paper.id}/pi`, token, "POST", { action: "ask", message: "Explain", role: "admin" });
        assert.equal(deniedAsk.status, 403); assert.equal((await deniedAsk.json()).error.code, "PI_ACTION_FORBIDDEN");
        assert.equal(app.piService.usage.overview(account.id).used, 1);
        for (let count = 1; count < 5; count++) {
          const accepted = await req(`/api/papers/${paper.id}/pi`, token, "POST", { action: "summarize" });
          assert.equal(accepted.status, 202); await app.piService.queue;
        }
        const sixth = await req(`/api/papers/${paper.id}/pi`, token, "POST", { action: "summarize", role: "editor-pro", limit: 50 });
        assert.equal(sixth.status, 429); assert.match((await sixth.json()).error.message, /5 requests/);
        assert.equal(app.piService.usage.overview(account.id).used, 5);
        assert.equal((await req(`/api/papers/${paper.id}/pi`, token)).status, 200);
        assert.equal((await req("/api/admin/users/status", token)).status, 403);
        assert.equal((await req("/api/admin/backup", token)).status, 403);
      }
      if (role === "editor-pro") {
        const job = (await start.json()).data; await app.piService.queue;
        assert.equal((await req(`/api/pi/jobs/${job.id}`, token)).status, 200);
        assert.equal((await req(`/api/papers/${paper.id}`, token, "PATCH", { title: "Pro edited paper" })).status, 200);
        assert.equal((await req(`/api/papers/${paper.id}`, token, "DELETE")).status, 403);
        assert.equal((await req("/api/admin/users/status", token)).status, 403);
        assert.equal((await req("/api/admin/backup", token)).status, 403);
        assert.equal((await req(`/api/papers/${paper.id}/assistant`, token)).status, 403);
        assert.equal((await req("/api/settings/plugins/crossref", token, "PATCH", { enabled: false })).status, 403);
        for (const [url, method, body] of [
          ["/api/settings/accounts", "POST", {}],
          ["/api/settings/accounts/import", "POST", {}],
          ["/api/settings/accounts/bulk", "POST", {}],
          ["/api/admin/signup", "PATCH", { pendingVisitorAccess: true }],
          ["/api/admin/feedback", "GET"],
          ["/api/settings/password-hint-policy", "PATCH", { enabled: true }],
          ["/api/index/status", "GET"],
          ["/api/export/json", "GET"],
        ]) assert.equal((await req(url, token, method, body)).status, 403, url);
        const safeSettings = (await (await req("/api/settings", token)).json()).data;
        assert.equal(Object.hasOwn(safeSettings, "accounts"), false);
        const usageResponse = await req("/api/pi/usage?accountId=admin", token);
        const ownUsage = (await usageResponse.json()).data;
        assert.equal(ownUsage.used, 1);
        assert.equal(ownUsage.records.every((r) => r.accountId === account.id), true);
        for (let count = 1; count < 50; count++) await app.piService.usage.reserve({ id: `quota-${count}`, action: "ask" }, paper, { accountId: account.id, role });
        const exceeded = await req(`/api/papers/${paper.id}/pi`, token, "POST", { action: "ask", message: "Another question" });
        assert.equal(exceeded.status, 429);
        assert.equal((await exceeded.json()).error.code, "PI_WEEKLY_LIMIT");
        const blockedPaper = await app.store.create({ title: "Metadata only paper" });
        const blocked = await req(`/api/papers/${blockedPaper.id}/pi`, token, "POST", { action: "summarize" });
        assert.equal(blocked.status, 400); assert.equal((await blocked.json()).error.code, "PI_SOURCE_REQUIRED");
        assert.equal(app.piService.usage.overview(account.id).used, 50);
        await app.settingsStore.updateAccount(account.id, { role: "editor" });
        assert.equal((await req(`/api/papers/${paper.id}/pi`, token)).status, 401);
      }
    }
    const backup = await req("/api/admin/backup", admin);
    assert.equal(app.settingsStore.prepareRestore({ ...app.settingsStore.snapshot(), piInsightsShared: true }).piInsightsShared, true);
    assert.equal(app.settingsStore.prepareRestore({ ...app.settingsStore.snapshot(), piInsightsShared: undefined }).piInsightsShared, false);
    assert.equal(backup.status, 200);
    const saved = await backup.json();
    assert.equal(saved.payload.codexSessions.sessions[paper.id].pi.summary.tldr, summary.tldr);
    assert.equal(saved.payload.codexSessions.piUsage.records.length, 55);
    assert.equal((await req("/api/admin/pi/usage", admin)).status, 200);
    assert.equal((await req(`/api/papers/${paper.id}/pi`, "")).status, 401);
  } finally { app.piService.invalidate(); await new Promise((resolve) => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
});

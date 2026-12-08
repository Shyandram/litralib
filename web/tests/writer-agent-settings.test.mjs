// Writer Agent settings (Admin): default model and effort, whether Pro accounts may choose, steps per request and how
// many Writer requests run at once. Invalid values are refused, not silently replaced; the block survives a restart.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createPaperlibServer } from "../src/server.mjs";
import { normalizeWriterAgent } from "../src/settings-store.mjs";

const DEFAULTS = { model: "default", effort: "medium", choose: true, steps: 80, lane: 1, editBib: true, readPapers: true };

test("normalizeWriterAgent keeps valid values and replaces invalid ones with the defaults", () => {
  assert.deepEqual(normalizeWriterAgent({}), DEFAULTS);
  assert.deepEqual(normalizeWriterAgent(undefined), DEFAULTS);
  assert.deepEqual(normalizeWriterAgent({ model: "gpt", effort: "max", steps: 999, lane: 7, choose: "yes" }), DEFAULTS);
  assert.deepEqual(normalizeWriterAgent({ model: "sonnet", effort: "high", steps: 300, lane: 2, choose: false }), { ...DEFAULTS, model: "sonnet", effort: "high", steps: 300, lane: 2, choose: false });
});

test("Admin reads and saves the Writer Agent block; other roles are refused; it survives a restart", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "writer-agent-settings-"));
  const start = async () => {
    const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, "pdfs"), password: "test-admin-secret-long" });
    await new Promise(resolve => app.server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${app.server.address().port}`;
    const req = (url, token, method = "GET", body) => fetch(base + url, { method, headers: { Cookie: token, Origin: base, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const login = async (username, password) => {
      const response = await req("/api/session", "", "POST", { username, password });
      assert.equal(response.status, 200); return response.headers.get("set-cookie").split(";")[0];
    };
    return { app, req, login, close: () => app.close() };
  };
  let server = await start();
  try {
    const admin = await server.login("admin", "test-admin-secret-long");
    await server.app.settingsStore.createAccount({ username: "pro", role: "editor-pro", password: "test-user-secret" });
    const pro = await server.login("pro", "test-user-secret");
    assert.equal((await server.req("/api/admin/writer-agent", pro)).status, 403);
    assert.equal((await server.req("/api/admin/writer-agent", pro, "PATCH", { effort: "high" })).status, 403);
    const read = await server.req("/api/admin/writer-agent", admin);
    assert.equal(read.status, 200);
    const body = (await read.json()).data;
    assert.deepEqual(body.settings, DEFAULTS);
    assert.ok(Array.isArray(body.models) && body.models.some(model => model.id === "luna"));
    assert.equal((await server.req("/api/admin/writer-agent", admin, "PATCH", { effort: "max" })).status, 400);
    const saved = await server.req("/api/admin/writer-agent", admin, "PATCH", { model: "luna", effort: "high", choose: false, steps: 150, lane: 2 });
    assert.equal(saved.status, 200);
    assert.deepEqual((await saved.json()).data.settings, { ...DEFAULTS, model: "luna", effort: "high", choose: false, steps: 150, lane: 2 });
    await server.close();
    server = await start();
    const again = await server.login("admin", "test-admin-secret-long");
    assert.deepEqual((await (await server.req("/api/admin/writer-agent", again)).json()).data.settings, { ...DEFAULTS, model: "luna", effort: "high", choose: false, steps: 150, lane: 2 });
  } finally { await server.close().catch(() => {}); await fs.rm(dir, { recursive: true, force: true }); }
});

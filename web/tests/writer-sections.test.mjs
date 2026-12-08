import test from "node:test";
import assert from "node:assert/strict";
import { createWriterSections, writerPrivateUrl } from "../src/writer-sections.mjs";

const MAP = "11111111-2222-4333-8444-555555555555", PROJECT = "c".repeat(24), NODE = "22222222-2222-4333-8444-555555555555";

test("writer private URL is loopback HTTP only", () => {
  assert.equal(writerPrivateUrl(""), "");
  assert.equal(writerPrivateUrl("http://127.0.0.1:18401/"), "http://127.0.0.1:18401");
  for (const bad of ["https://example.com", "http://10.0.0.1:18401", "http://127.0.0.1:18401/writer/", "http://u:p@127.0.0.1:1", "nope"]) assert.throws(() => writerPrivateUrl(bad));
});

test("forwards only the account and map, builds links from Writer's base, and degrades quietly", async () => {
  const calls = [];
  const fetcher = async (url, options) => { calls.push({ url, options }); return { ok: true, json: async () => ({ sections: [
    { projectId: PROJECT, projectName: "ATM-Night", heading: "Method", targetId: NODE, url: "https://evil.example/" },
    { projectId: "../x", projectName: "bad", heading: "", targetId: NODE },
    { projectId: PROJECT, projectName: "ATM-Night", heading: "", targetId: "<script>" },
  ] }) }; };
  const sections = createWriterSections({ origin: "http://127.0.0.1:18401", secret: "ab".repeat(32), writingBase: "https://lib.test/writer/", fetcher });
  const result = await sections.forMap("99999999-2222-4333-8444-555555555555", MAP);
  assert.deepEqual(result, { available: true, sections: [{ projectId: PROJECT, projectName: "ATM-Night", heading: "Method", targetId: NODE, url: `https://lib.test/writer/project/${PROJECT}` }] });
  assert.equal(calls[0].url, "http://127.0.0.1:18401/internal/litralib/map-sections");
  assert.equal(calls[0].options.headers.Authorization, "Bearer " + "ab".repeat(32));
  assert.deepEqual(JSON.parse(calls[0].options.body), { accountId: "99999999-2222-4333-8444-555555555555", mapId: MAP });
  assert.deepEqual(await createWriterSections({ origin: "http://127.0.0.1:1", secret: "ab".repeat(32), writingBase: "https://lib.test/writer/", fetcher: async () => { throw new Error("down"); } }).forMap("admin", MAP), { available: false, sections: [] });
  assert.deepEqual(await createWriterSections({}).forMap("admin", MAP), { available: false, sections: [] });
  assert.deepEqual(await createWriterSections({ origin: "http://127.0.0.1:1", secret: "ab".repeat(32), writingBase: "https://lib.test/writer/", fetcher: async () => ({ ok: false, status: 401 }) }).forMap("admin", MAP), { available: false, sections: [] });
});

test("the research page asks Writer only for the owner's own map; others get 404 and Writer is never called", async () => {
  const { createPaperlibServer } = await import("../src/server.mjs");
  const fs = await import("node:fs/promises"), os = await import("node:os"), path = await import("node:path"), http = await import("node:http");
  const SECRET = "cd".repeat(32), seen = [];
  const writer = http.createServer((req, res) => { let body = ""; req.on("data", (c) => { body += c; }); req.on("end", () => { seen.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(body) }); res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ sections: [{ projectId: PROJECT, projectName: "ATM-Night", heading: "Method", targetId: "question" }] })); }); });
  await new Promise((resolve) => writer.listen(0, "127.0.0.1", resolve));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "writer-sections-"));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + "/pdfs", password: "writer-sections-admin", writingBase: "https://lib.test/writer/", writerSsoSecret: SECRET, writerPrivateUrl: `http://127.0.0.1:${writer.address().port}` });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const request = (url, cookie, method = "GET", body) => fetch(origin + url, { method, headers: { Cookie: cookie ?? "", Origin: origin, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const login = async (username) => {
    const account = await app.settingsStore.createAccount({ username, role: "user", password: `${username}-password` });
    const response = await request("/api/session", "", "POST", { username, password: `${username}-password` });
    return { account, cookie: response.headers.get("set-cookie").split(";")[0] };
  };
  try {
    const alice = await login("sections-alice"), bob = await login("sections-bob");
    const map = (await (await request("/api/research/workspaces", alice.cookie, "POST", { question: "Q?", subquestions: [], paperIds: [], answer: "", nextSteps: "", findings: [] })).json()).data;
    const own = await (await request(`/api/research/workspaces/${map.id}/writer-sections`, alice.cookie)).json();
    assert.deepEqual(own.data.sections.map((item) => [item.projectName, item.heading, item.url]), [["ATM-Night", "Method", `https://lib.test/writer/project/${PROJECT}`]]);
    assert.deepEqual(seen, [{ url: "/internal/litralib/map-sections", auth: "Bearer " + SECRET, body: { accountId: alice.account.id, mapId: map.id } }]);
    assert.equal((await request(`/api/research/workspaces/${map.id}/writer-sections`, bob.cookie)).status, 404);
    assert.equal((await request(`/api/research/workspaces/${map.id}/writer-sections`, "")).status, 401);
    assert.equal(seen.length, 1, "Writer is not asked for someone else's map");
    // Signing out of LitraLib tells Writer to end that account's sessions at once.
    assert.equal((await request("/api/session", alice.cookie, "DELETE")).status, 200);
    assert.deepEqual(seen.at(-1), { url: "/internal/litralib/signout", auth: "Bearer " + SECRET, body: { accountId: alice.account.id } });
  } finally {
    await new Promise((resolve) => app.server.close(resolve)); writer.close(); await app.close?.();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("sign-out reaches Writer when configured and never blocks LitraLib's own sign-out", async () => {
  const calls = [];
  const ok = createWriterSections({ origin: "http://127.0.0.1:18401", secret: "ab".repeat(32), writingBase: "https://lib.test/writer/", fetcher: async (url, options) => { calls.push({ url, body: JSON.parse(options.body) }); return { ok: true }; } });
  assert.equal(await ok.signOut("admin"), true);
  assert.deepEqual(calls, [{ url: "http://127.0.0.1:18401/internal/litralib/signout", body: { accountId: "admin" } }]);
  assert.equal(await createWriterSections({}).signOut("admin"), false);
  assert.equal(await createWriterSections({ origin: "http://127.0.0.1:1", secret: "ab".repeat(32), writingBase: "https://lib.test/writer/", fetcher: async () => { throw new Error("down"); } }).signOut("admin"), false);
});

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { createPaperlibServer } from "../src/server.mjs";
import { createWriterProjects } from "../src/writer-projects.mjs";

const SECRET = "cd".repeat(32), PROJECT = "c".repeat(24), NEW = "e".repeat(24), REQ = "22222222-2222-4333-8444-555555555555";

test("the client builds links from Writer's base, through LitraLib sign-in, and keeps only well-formed rows", async () => {
  const calls = [];
  const client = createWriterProjects({ origin: "http://127.0.0.1:18401", secret: SECRET, writingBase: "https://lib.test/writer/", fetcher: async (url, options) => { calls.push({ url, body: JSON.parse(options.body) }); return { ok: true, json: async () => ({ projects: [{ id: PROJECT, name: "ATM-Night", lastUpdated: "2026-11-09T00:00:00.000Z", access: "owner", url: "https://evil.example/" }, { id: "../x", name: "bad" }] }) }; } });
  const map = "11111111-2222-4333-8444-555555555555";
  assert.deepEqual(await client.list("admin", { map }), [{ id: PROJECT, name: "ATM-Night", lastUpdated: "2026-11-09T00:00:00.000Z", access: "owner", owner: null, lastUpdatedBy: null, archived: false, trashed: false, git: null, url: `https://lib.test/writer/project/${PROJECT}?litralib-map=${map}`, downloadUrl: `https://lib.test/writer/project/${PROJECT}/download/zip` }], "a plain Writer link: no new sign-in, so open editors keep their session");
  assert.deepEqual(calls, [{ url: "http://127.0.0.1:18401/internal/litralib/projects", body: { accountId: "admin" } }]);
  assert.equal(createWriterProjects({ origin: "x", secret: SECRET, writingBase: "https://lib.test/writer/" }).openUrl(PROJECT), `https://lib.test/writer/project/${PROJECT}`);
  await assert.rejects(createWriterProjects({}).list("admin"), { status: 503 });
  const refusing = createWriterProjects({ origin: "http://127.0.0.1:1", secret: SECRET, writingBase: "https://lib.test/writer/", fetcher: async () => ({ ok: false, status: 409, json: async () => ({ error: "Choose one.", files: [{ id: "a".repeat(24), path: "a.bib" }, { id: "bad", path: "x" }] }) }) });
  await assert.rejects(refusing.addPaper("admin", PROJECT, map), (error) => error.status === 409 && error.extra.files.length === 1);
});

test("Writing projects: list, create with a paper, add a paper to a project, and refuse what the account may not use", async () => {
  const seen = [];
  const writer = http.createServer((req, res) => {
    let body = ""; req.on("data", (c) => { body += c; });
    req.on("end", () => {
      const input = JSON.parse(body); seen.push({ url: req.url, auth: req.headers.authorization, body: input });
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/internal/litralib/projects") return res.end(JSON.stringify({ projects: [{ id: PROJECT, name: "ATM-Night", lastUpdated: "2026-11-09T00:00:00.000Z", access: "edit" }] }));
      if (req.url === "/internal/litralib/projects/create") return res.end(JSON.stringify({ projectId: NEW }));
      if (req.url === "/internal/litralib/projects/add-paper") {
        if (input.projectId === "f".repeat(24)) { res.statusCode = 409; return res.end(JSON.stringify({ error: "Choose one.", files: [{ id: "a".repeat(24), path: "a.bib" }] })); }
        return res.end(JSON.stringify({ key: "halvorsen2026adaptive", path: "references.bib", added: true, created: input.projectId === NEW, needsBibliography: true }));
      }
      res.statusCode = 404; res.end("{}");
    });
  });
  await new Promise((resolve) => writer.listen(0, "127.0.0.1", resolve));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "writer-projects-"));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + "/pdfs", password: "writer-projects-admin", writingBase: "https://lib.test/writer/", writerSsoSecret: SECRET, writerPrivateUrl: `http://127.0.0.1:${writer.address().port}` });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const request = (url, cookie, method = "GET", body, headers = { Origin: origin }) => fetch(origin + url, { method, headers: { Cookie: cookie ?? "", "Content-Type": "application/json", ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const login = async (username, role) => {
    const account = await app.settingsStore.createAccount({ username, role, password: `${username}-password` });
    const response = await request("/api/session", "", "POST", { username, password: `${username}-password` });
    return { account, cookie: response.headers.get("set-cookie").split(";")[0] };
  };
  try {
    const paper = await app.store.create({ title: "Adaptive Tone Mapping", authors: "Ines Halvorsen", year: "2026" });
    const editor = await login("projects-editor", "editor"), reader = await login("projects-user", "user");
    const list = (await (await request("/api/writing/projects", editor.cookie)).json()).data;
    assert.equal(list.available, true);
    assert.deepEqual(list.projects.map((item) => [item.name, item.access, item.url]), [["ATM-Night", "edit", `https://lib.test/writer/project/${PROJECT}`]]);
    assert.deepEqual(seen.at(-1), { url: "/internal/litralib/projects", auth: "Bearer " + SECRET, body: { accountId: editor.account.id } });

    const created = await request("/api/writing/projects", editor.cookie, "POST", { name: "", requestId: REQ, paperId: paper.id });
    assert.equal(created.status, 201);
    const made = (await created.json()).data;
    assert.equal(made.projectId, NEW); assert.equal(made.reference.created, true);
    assert.deepEqual(seen.at(-2).body, { accountId: editor.account.id, name: "Adaptive Tone Mapping", requestId: REQ }, "a new project is named after the paper");
    assert.deepEqual(seen.at(-1).body, { accountId: editor.account.id, projectId: NEW, paperId: paper.id });

    const added = (await (await request(`/api/writing/projects/${PROJECT}/papers`, editor.cookie, "POST", { paperId: paper.id })).json()).data;
    assert.equal(added.reference.key, "halvorsen2026adaptive"); assert.equal(added.url, `https://lib.test/writer/project/${PROJECT}`);
    const choose = await request(`/api/writing/projects/${"f".repeat(24)}/papers`, editor.cookie, "POST", { paperId: paper.id });
    assert.equal(choose.status, 409); assert.deepEqual((await choose.json()).error.details.files, [{ id: "a".repeat(24), path: "a.bib" }]);

    // Start from a template or as a copy of one of your projects: Writer gets exactly one of them.
    const REQ2 = "33333333-2222-4333-8444-555555555555", REQ3 = "44444444-2222-4333-8444-555555555555";
    assert.equal((await request("/api/writing/projects", editor.cookie, "POST", { name: "From kit", requestId: REQ2, template: "kit-ieee" })).status, 201);
    assert.deepEqual(seen.at(-1).body, { accountId: editor.account.id, name: "From kit", requestId: REQ2, template: "kit-ieee" });
    assert.equal((await request("/api/writing/projects", editor.cookie, "POST", { name: "Copy of ATM-Night", requestId: REQ3, copyOf: PROJECT })).status, 201);
    assert.deepEqual(seen.at(-1).body, { accountId: editor.account.id, name: "Copy of ATM-Night", requestId: REQ3, copyOf: PROJECT });
    const asked = seen.length;
    for (const body of [{ template: "kit-ieee", copyOf: PROJECT }, { template: "x y" }, { copyOf: "../x" }, { template: 5 }]) {
      const refused = await request("/api/writing/projects", editor.cookie, "POST", { name: "N", requestId: REQ2, ...body });
      assert.equal(refused.status, 400, JSON.stringify(body)); assert.equal((await refused.json()).error.code, "INVALID_WRITING_SOURCE");
    }
    assert.equal(seen.length, asked, "a bad start choice never reaches Writer");
    await assert.rejects(createWriterProjects({ origin: "http://127.0.0.1:1", secret: SECRET, writingBase: "https://lib.test/writer/", fetcher: async () => { throw Error("called"); } }).create("admin", "N", REQ, { template: "kit-a", copyOf: PROJECT }), { status: 400 });

    const before = seen.length;
    assert.equal((await request("/api/writing/projects", reader.cookie)).status, 403, "User accounts don't use Writer");
    assert.equal((await request("/api/writing/projects", "")).status, 401);
    assert.equal((await request(`/api/writing/projects/${PROJECT}/papers`, editor.cookie, "POST", { paperId: paper.id }, { Origin: "https://evil.example" })).status, 403, "other sites cannot add papers");
    assert.equal((await request(`/api/writing/projects/${PROJECT}/papers`, editor.cookie, "POST", { paperId: "11111111-2222-4333-8444-555555555555" })).status, 404);
    assert.equal((await request("/api/writing/projects?map=11111111-2222-4333-8444-555555555555", editor.cookie)).status, 404, "a map the account can't open");
    assert.equal(seen.length, before, "Writer is never asked for refused requests");
  } finally {
    await new Promise((resolve) => app.server.close(resolve)); writer.close(); await app.close?.();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('a create from a template or a copy waits longer for Writer than a plain call', async () => {
  const slow = async () => { await new Promise((resolve) => setTimeout(resolve, 80)); return new Response(JSON.stringify({ projectId: 'a'.repeat(24) }), { status: 200, headers: { 'Content-Type': 'application/json' } }); };
  const client = createWriterProjects({ origin: 'http://127.0.0.1:1', secret: 's'.repeat(64), writingBase: 'https://paperlib.example/writer/', fetcher: (url, init) => Promise.race([slow(), new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))))]), timeoutMs: 20, startTimeoutMs: 2000 });
  const acc = '99999999-2222-4333-8444-555555555555';
  assert.equal(await client.create(acc, 'P', crypto.randomUUID(), { template: 'kit-ieeetran' }), 'a'.repeat(24));
  assert.equal(await client.create(acc, 'P', crypto.randomUUID(), { copyOf: 'b'.repeat(24) }), 'a'.repeat(24));
  await assert.rejects(client.create(acc, 'P', crypto.randomUUID()), { status: 503 });
});

test("a project started with a map's sections sends the storyline scaffold, adds the map's papers, and reports what was left out", async () => {
  const seen = []; let outline = { linked: 1, dropped: 0, extra: "x" }, bib = { path: "references.bib", needsBibliography: false };
  const writer = http.createServer((req, res) => {
    let body = ""; req.on("data", (c) => { body += c; });
    req.on("end", () => {
      const input = JSON.parse(body); seen.push({ url: req.url, body: input });
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/internal/litralib/projects/create") return res.end(JSON.stringify({ projectId: NEW, ...(input.scaffold ? { outline } : {}) }));
      if (input.paperId === failing) { res.statusCode = 500; return res.end("{}"); }
      return res.end(JSON.stringify({ key: "k", added: true, created: true, ...bib }));
    });
  });
  let failing = "";
  await new Promise((resolve) => writer.listen(0, "127.0.0.1", resolve));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "writer-outline-"));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + "/pdfs", password: "writer-outline-admin", writingBase: "https://lib.test/writer/", writerSsoSecret: SECRET, writerPrivateUrl: `http://127.0.0.1:${writer.address().port}` });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const request = (url, cookie, method = "GET", body) => fetch(origin + url, { method, headers: { Cookie: cookie ?? "", "Content-Type": "application/json", Origin: origin }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const login = async (username) => {
    await app.settingsStore.createAccount({ username, role: "editor", password: `${username}-password` });
    return (await request("/api/session", "", "POST", { username, password: `${username}-password` })).headers.get("set-cookie").split(";")[0];
  };
  try {
    const [first, second, gone] = await Promise.all(["Drought and cooling", "Second paper", "Removed later"].map((title) => app.store.create({ title, abstract: title + " abstract." })));
    failing = second.id;
    const cookie = await login("outline-editor"), other = await login("outline-other"), motivation = crypto.randomUUID();
    const created = await request("/api/research/workspaces", cookie, "POST", { question: "Storyline start", paperIds: [first.id, second.id, gone.id], subquestions: [], answer: "", nextSteps: "", findings: [],
      canvas: { version: 1, includeLegacy: false, nodes: [{ id: motivation, type: "motivation", label: "Cities are heating up", details: "Body text.", position: { x: 0, y: 0 } }], edges: [] } });
    assert.equal(created.status, 201);
    const map = (await created.json()).data;
    await app.store.remove(gone.id);

    const made = await request("/api/writing/projects", cookie, "POST", { name: "", requestId: REQ, mapId: map.id, outline: true });
    assert.equal(made.status, 201);
    const data = (await made.json()).data;
    assert.deepEqual(data.outline, { linked: 1, dropped: 0, papers: 1, papersFailed: 1, bibliography: "references.bib", unloaded: false });
    assert.equal(data.url, `https://lib.test/writer/project/${NEW}?litralib-map=${map.id}`);
    const sent = seen[0].body;
    assert.deepEqual([sent.name, sent.requestId, sent.scaffold.mapId, sent.scaffold.bibliography], ["Storyline start", REQ, map.id, true]);
    assert.deepEqual(sent.scaffold.sections.map((section) => [section.id, section.points.length]), [["introduction", 1], ["related", 0], ["approach", 0], ["experiments", 0], ["conclusion", 0]]);
    assert.deepEqual([sent.scaffold.sections[0].points[0].targetId, sent.scaffold.sections[0].points[0].note], [motivation, "Cities are heating up"]);
    assert.deepEqual(seen.slice(1).map((call) => [call.url, call.body.projectId, call.body.paperId]), [first.id, second.id].map((paper) => ["/internal/litralib/projects/add-paper", NEW, paper]), "papers the library still has, each tried");
    assert.deepEqual(seen.slice(1).map((call) => call.body.ownFile), [true, true], "an unclear bibliography choice is settled without asking");

    // Without the choice, a start from a map is exactly as before.
    seen.length = 0;
    const plain = (await (await request("/api/writing/projects", cookie, "POST", { name: "P", requestId: REQ.replace("2222", "3333"), mapId: map.id })).json()).data;
    assert.equal("outline" in plain, false);
    assert.deepEqual(seen.map((call) => [call.url, Object.keys(call.body).sort()]), [["/internal/litralib/projects/create", ["accountId", "name", "requestId"]]]);

    // Writer made the project but not its outline: the page is told, and the papers are still added.
    outline = { failed: true }; failing = "";
    const partial = (await (await request("/api/writing/projects", cookie, "POST", { name: "P", requestId: REQ.replace("2222", "4444"), mapId: map.id, outline: true, template: "kit-ieee" })).json()).data;
    assert.deepEqual(partial.outline, { failed: true, linked: 0, dropped: 0, papers: 2, papersFailed: 0, bibliography: "references.bib", unloaded: false });

    // The papers went to a file the main document does not load (a kit with its own reference list): the page is told which.
    outline = { linked: 1, dropped: 0 }; bib = { path: "refs/own-2.bib", needsBibliography: true };
    const unloaded = (await (await request("/api/writing/projects", cookie, "POST", { name: "P", requestId: REQ.replace("2222", "5555"), mapId: map.id, outline: true, template: "kit-ieee" })).json()).data;
    assert.deepEqual([unloaded.outline.bibliography, unloaded.outline.unloaded], ["refs/own-2.bib", true]);
    bib = { path: "<img src=x>\n.bib", needsBibliography: false };
    const odd = (await (await request("/api/writing/projects", cookie, "POST", { name: "P", requestId: REQ.replace("2222", "6666"), mapId: map.id, outline: true })).json()).data;
    assert.equal(odd.outline.bibliography, "", "a file name that is not a plain path is not repeated");
    bib = { path: "references.bib", needsBibliography: false };

    seen.length = 0;
    assert.equal((await request("/api/writing/projects", cookie, "POST", { name: "P", requestId: REQ, outline: true })).status, 400, "an outline needs a map");
    assert.equal((await request("/api/writing/projects", cookie, "POST", { name: "P", requestId: REQ, mapId: map.id, outline: "yes" })).status, 400);
    assert.equal((await request("/api/writing/projects", other, "POST", { name: "P", requestId: REQ, mapId: map.id, outline: true })).status, 404, "only the map's owner");
    assert.equal(seen.length, 0);
  } finally {
    await new Promise((resolve) => app.server.close(resolve)); writer.close(); await app.close?.();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("a start with a scaffold waits as long as a template start and keeps only a well-formed outline report", async () => {
  const bodies = [];
  const answer = (outline) => createWriterProjects({ origin: "http://127.0.0.1:1", secret: SECRET, writingBase: "https://lib.test/writer/", timeoutMs: 20, startTimeoutMs: 2000,
    fetcher: async (url, init) => { bodies.push(JSON.parse(init.body)); await new Promise((resolve, reject) => { setTimeout(resolve, 60); init.signal.addEventListener("abort", () => reject(new Error("aborted"))); }); return new Response(JSON.stringify({ projectId: NEW, outline }), { status: 200 }); } });
  const scaffold = { mapId: "11111111-2222-4333-8444-555555555555", revision: 1, bibliography: false, sections: [] };
  assert.deepEqual(await answer({ linked: 3, dropped: 1, more: true }).start("admin", "P", REQ, {}, scaffold), { projectId: NEW, outline: { linked: 3, dropped: 1 } });
  assert.deepEqual(bodies[0], { accountId: "admin", name: "P", requestId: REQ, scaffold });
  assert.deepEqual((await answer({ failed: true }).start("admin", "P", REQ, {}, scaffold)).outline, { failed: true });
  assert.deepEqual((await answer({ linked: "9" }).start("admin", "P", REQ, {}, scaffold)).outline, { failed: true }, "an unreadable report counts as not done");
  await assert.rejects(answer(undefined).start("admin", "P", REQ, {}), { status: 503 }, "no scaffold: the short wait, as before");
});

// Managing projects from the Writing page: the richer list and the private manage action.
const fake = (answer) => { const calls = []; const client = createWriterProjects({ origin: "http://127.0.0.1:1", secret: SECRET, writingBase: "https://lib.test/writer/", timeoutMs: 20, startTimeoutMs: 2000, fetcher: async (url, init) => { calls.push({ url, body: JSON.parse(init.body), signal: init.signal }); const [status, data] = await answer(JSON.parse(init.body), init); return { ok: status < 400, status, json: async () => { if (data === undefined) throw Error("not json"); return data; } }; } }); return { client, calls }; };

test("the list keeps the new fields, each checked and bounded, and an older Writer's rows get the defaults", async () => {
  const rows = [
    { id: PROJECT, name: "Mine", lastUpdated: "2026-11-09T00:00:00.000Z", access: "owner", owner: { name: "Ana Lee" }, lastUpdatedBy: { name: "Bo" }, archived: true, trashed: false, git: { display: "github.com/a/b" }, url: "https://evil.example/", downloadUrl: "https://evil.example/zip" },
    { id: NEW, name: "Old Writer", lastUpdated: "2026-11-08T00:00:00.000Z", access: "edit" },
    { id: "a".repeat(24), name: "Odd", access: "view", owner: "Ana", lastUpdatedBy: { name: 5 }, archived: "true", trashed: 1, git: { display: "g".repeat(300) } },
    { id: "b".repeat(24), name: "Long", access: "review", owner: { name: "o".repeat(300) }, lastUpdatedBy: { name: "" }, git: "yes", trashed: true },
  ];
  const { client } = fake(async () => [200, { projects: rows }]);
  const [mine, old, odd, long] = await client.list("acc");
  assert.deepEqual(mine, { id: PROJECT, name: "Mine", lastUpdated: "2026-11-09T00:00:00.000Z", access: "owner", owner: { name: "Ana Lee" }, lastUpdatedBy: { name: "Bo" }, archived: true, trashed: false, git: { display: "github.com/a/b" }, url: `https://lib.test/writer/project/${PROJECT}`, downloadUrl: `https://lib.test/writer/project/${PROJECT}/download/zip` }, "links are built here, never taken from Writer");
  assert.deepEqual([old.owner, old.lastUpdatedBy, old.archived, old.trashed, old.git, old.downloadUrl], [null, null, false, false, null, `https://lib.test/writer/project/${NEW}/download/zip`]);
  assert.deepEqual([odd.owner, odd.lastUpdatedBy, odd.archived, odd.trashed, odd.git.display.length], [null, null, false, false, 200], "booleans are strict; names must be text");
  assert.deepEqual([long.owner.name.length, long.lastUpdatedBy, long.git, long.trashed], [200, null, null, true]);
  const many = fake(async () => [200, { projects: Array.from({ length: 501 }, (_, n) => ({ id: n.toString(16).padStart(24, "0"), name: "P" + n, access: "owner" })) }]);
  assert.equal((await many.client.list("acc")).length, 500, "up to 500 rows, archived and trashed included");
});

test("manage sends one allowed action for a well-formed project and returns the row with links built here", async () => {
  const row = { id: PROJECT, name: "Renamed", lastUpdated: "2026-11-10T00:00:00.000Z", access: "owner", owner: { name: "Ana" }, lastUpdatedBy: null, archived: false, trashed: false, git: null, url: "https://evil.example/" };
  const { client, calls } = fake(async (body) => [200, body.action === "copy" ? { project: row, copyId: NEW, url: "https://evil.example/" } : body.action === "delete" || body.action === "leave" ? { project: null } : { project: row }]);
  const renamed = await client.manage("acc", PROJECT, "rename", "  Renamed  ");
  assert.deepEqual(renamed, { project: { id: PROJECT, name: "Renamed", lastUpdated: "2026-11-10T00:00:00.000Z", access: "owner", owner: { name: "Ana" }, lastUpdatedBy: null, archived: false, trashed: false, git: null, url: `https://lib.test/writer/project/${PROJECT}`, downloadUrl: `https://lib.test/writer/project/${PROJECT}/download/zip` } });
  assert.deepEqual(calls[0].body, { accountId: "acc", projectId: PROJECT, action: "rename", name: "Renamed" });
  assert.equal(calls[0].url, "http://127.0.0.1:1/internal/litralib/projects/manage");
  assert.deepEqual((await client.manage("acc", PROJECT, "copy")).copy, { id: NEW, url: `https://lib.test/writer/project/${NEW}` });
  assert.deepEqual(calls[1].body, { accountId: "acc", projectId: PROJECT, action: "copy" }, "Writer names the copy by default");
  await client.manage("acc", PROJECT, "copy", "Second draft");
  assert.deepEqual(calls[2].body, { accountId: "acc", projectId: PROJECT, action: "copy", name: "Second draft" });
  for (const action of ["archive", "unarchive", "trash", "untrash"]) {
    assert.equal((await client.manage("acc", PROJECT, action, "ignored")).project.id, PROJECT);
    assert.deepEqual(calls.at(-1).body, { accountId: "acc", projectId: PROJECT, action }, "only rename and copy carry a name");
  }
  for (const action of ["delete", "leave"]) assert.deepEqual(await client.manage("acc", PROJECT, action), { project: null });
  const asked = calls.length;
  for (const [projectId, action, name] of [[PROJECT, "share"], [PROJECT, "__proto__"], [PROJECT, 5], ["../x", "trash"], [PROJECT.toUpperCase(), "trash"], [PROJECT, "rename"], [PROJECT, "rename", "   "], [PROJECT, "rename", 7], [PROJECT, "rename", "n".repeat(151)], [PROJECT, "copy", ""], [PROJECT, "copy", { a: 1 }]]) {
    await assert.rejects(client.manage("acc", projectId, action, name), { status: 400 }, JSON.stringify([projectId, action, name]));
  }
  assert.equal(calls.length, asked, "a refused action never reaches Writer");
});

test("manage passes Writer's refusals through, and anything unclear is 'Writer is unavailable'", async () => {
  let reply;
  const { client } = fake(async () => reply);
  for (const [status, error] of [[400, "Name the project."], [404, "This project is not available to your account."], [409, "Only the owner can rename this project."], [409, "Move the project to Trash first."]]) {
    reply = [status, { error }];
    await assert.rejects(client.manage("acc", PROJECT, "rename", "N"), (e) => e.status === status && e.message === error);
  }
  reply = [409, { error: "Open Writer once.", code: "WRITER_ACCOUNT_MISSING" }];
  await assert.rejects(client.manage("acc", PROJECT, "trash"), (e) => e.status === 409 && e.extra.code === "WRITER_ACCOUNT_MISSING");
  for (const unclear of [[500, { error: "stack trace" }], [404, undefined], [404, {}], [401, { error: "Unauthorized" }]]) {
    reply = unclear;
    await assert.rejects(client.manage("acc", PROJECT, "trash"), (e) => e.status === 503 && e.message === "Writer is unavailable. Try again shortly.", "an older Writer without the manage route: " + JSON.stringify(unclear));
  }
  for (const odd of [{ project: { id: "bad" } }, { project: null }, {}]) { reply = [200, odd]; assert.deepEqual(await client.manage("acc", PROJECT, "archive"), { project: null }, "an unreadable row comes back as null"); }
  for (const copyId of [undefined, "../x", "E".repeat(24)]) { reply = [200, { project: null, copyId }]; await assert.rejects(client.manage("acc", PROJECT, "copy"), { status: 503 }); }
  await assert.rejects(createWriterProjects({}).manage("acc", PROJECT, "trash"), { status: 503 });
});

test("a copy waits as long as a template start; other actions keep the short wait", async () => {
  const { client } = fake(async (body, init) => { await new Promise((resolve, reject) => { setTimeout(resolve, 60); init.signal.addEventListener("abort", () => reject(new Error("aborted"))); }); return [200, { project: null, copyId: NEW }]; });
  assert.equal((await client.manage("acc", PROJECT, "copy")).copy.id, NEW);
  await assert.rejects(client.manage("acc", PROJECT, "archive"), { status: 503 });
});

test("POST /api/writing/projects/<id>/manage forwards the signed-in account and refuses what it may not do", async () => {
  const seen = []; let reply = null;
  const writer = http.createServer((req, res) => {
    let body = ""; req.on("data", (c) => { body += c; });
    req.on("end", () => {
      seen.push({ url: req.url, body: JSON.parse(body) });
      res.setHeader("Content-Type", "application/json");
      if (reply) { res.statusCode = reply[0]; return res.end(JSON.stringify(reply[1])); }
      const input = JSON.parse(body);
      if (req.url === "/internal/litralib/projects/manage") return res.end(JSON.stringify(input.action === "copy" ? { project: null, copyId: NEW } : input.action === "delete" ? { project: null } : { project: { id: input.projectId, name: input.name || "ATM-Night", access: "owner", owner: { name: "Ana" }, archived: input.action === "archive", trashed: false } }));
      res.statusCode = 404; res.end("<html>Not found</html>");
    });
  });
  await new Promise((resolve) => writer.listen(0, "127.0.0.1", resolve));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "writer-manage-"));
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + "/pdfs", password: "writer-manage-admin", writingBase: "https://lib.test/writer/", writerSsoSecret: SECRET, writerPrivateUrl: `http://127.0.0.1:${writer.address().port}` });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const request = (url, cookie, body, headers = { Origin: origin }, method = "POST") => fetch(origin + url, { method, headers: { Cookie: cookie ?? "", "Content-Type": "application/json", ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const login = async (username, role) => {
    const account = await app.settingsStore.createAccount({ username, role, password: `${username}-password` });
    const response = await request("/api/session", "", { username, password: `${username}-password` });
    return { account, cookie: response.headers.get("set-cookie").split(";")[0] };
  };
  try {
    const editor = await login("manage-editor", "editor"), reader = await login("manage-user", "user");
    const url = `/api/writing/projects/${PROJECT}/manage`;
    const archived = await request(url, editor.cookie, { action: "archive" });
    assert.equal(archived.status, 200);
    const data = (await archived.json()).data;
    assert.deepEqual([data.project.archived, data.project.url, data.project.downloadUrl], [true, `https://lib.test/writer/project/${PROJECT}`, `https://lib.test/writer/project/${PROJECT}/download/zip`]);
    assert.deepEqual(seen.at(-1), { url: "/internal/litralib/projects/manage", body: { accountId: editor.account.id, projectId: PROJECT, action: "archive" } }, "the account ID is the only identity sent");
    assert.deepEqual((await (await request(url, editor.cookie, { action: "rename", name: "New name" })).json()).data.project.name, "New name");
    assert.deepEqual((await (await request(url, editor.cookie, { action: "copy" })).json()).data, { project: null, copy: { id: NEW, url: `https://lib.test/writer/project/${NEW}` } });
    assert.deepEqual((await (await request(url, editor.cookie, { action: "delete" })).json()).data, { project: null });

    reply = [409, { error: "Only the owner can rename this project." }];
    const refused = await request(url, editor.cookie, { action: "rename", name: "X" });
    assert.equal(refused.status, 409); assert.equal((await refused.json()).error.message, "Only the owner can rename this project.");
    reply = [409, { error: "Open Writer once to set up your account.", code: "WRITER_ACCOUNT_MISSING" }];
    assert.equal((await (await request(url, editor.cookie, { action: "trash" })).json()).error.code, "WRITER_ACCOUNT_MISSING");
    reply = [404, "<html>"];
    const old = await request(url, editor.cookie, { action: "trash" });
    assert.equal(old.status, 503); assert.equal((await old.json()).error.message, "Writer is unavailable. Try again shortly.");
    reply = null;

    const before = seen.length;
    assert.equal((await request(url, editor.cookie, { action: "share" })).status, 400);
    assert.equal((await request(url, editor.cookie, { action: "rename", name: "" })).status, 400);
    assert.equal((await request(`/api/writing/projects/${"Z".repeat(24)}/manage`, editor.cookie, { action: "trash" })).status, 404, "not a project route");
    assert.equal((await request(url, reader.cookie, { action: "trash" })).status, 403, "User accounts don't use Writer");
    assert.equal((await request(url, "", { action: "trash" })).status, 401);
    assert.equal((await request(url, editor.cookie, { action: "trash" }, { Origin: "https://evil.example" })).status, 403, "other sites cannot manage projects");
    assert.equal((await request(url, editor.cookie, undefined, { Origin: origin }, "GET")).status, 405);
    assert.equal(seen.length, before, "Writer is never asked for refused requests");
  } finally {
    await new Promise((resolve) => app.server.close(resolve)); writer.close(); await app.close?.();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

// Import from Overleaf: Writer's private git routes (access, add a token, start an import, its state).
const CRED = "11111111-aaaa-4bbb-8ccc-222222222222", JOB = "ab".repeat(16), OVERLEAF = "0123456789abcdef01234567";
const token = () => "olp_" + crypto.randomUUID().replaceAll("-", "");

test("gitAccess keeps only well-formed Overleaf tokens, and an older Writer or Git switched off means no Import", async () => {
  let reply;
  const { client, calls } = fake(async () => reply);
  reply = [200, { enabled: true, credentials: [
    { id: CRED, label: "Laptop", createdAt: "2026-11-10T00:00:00.000Z", kind: "overleaf", fingerprint: "x", secret: "olp_leak" },
    { id: "../x", label: "bad id" }, { id: "k2", label: "l".repeat(90), createdAt: "yesterday" }, { id: "k3", label: "  ", kind: "overleaf" }, { id: "k4", label: "GitHub", kind: "ssh" }, null, "x",
  ] }];
  assert.deepEqual(await client.gitAccess("acc"), { enabled: true, credentials: [
    { id: CRED, label: "Laptop", createdAt: "2026-11-10T00:00:00.000Z" }, { id: "k2", label: "l".repeat(60), createdAt: null }, { id: "k3", label: "Overleaf token", createdAt: null },
  ] }, "only id, label and date; an SSH key is not an Overleaf token");
  assert.deepEqual(calls[0].body, { accountId: "acc" });
  assert.equal(calls[0].url, "http://127.0.0.1:1/internal/litralib/git/access");
  reply = [200, { enabled: true, credentials: Array.from({ length: 150 }, (_, n) => ({ id: "k" + n, label: "T" + n })) }];
  assert.equal((await client.gitAccess("acc")).credentials.length, 100);
  for (const off of [[200, { enabled: false, credentials: [{ id: CRED, label: "x" }] }], [200, { enabled: "yes" }], [200, {}], [404, undefined], [404, {}], [404, { error: "Not found." }], [500, { error: "boom" }], [401, { error: "Unauthorized" }]]) {
    reply = off;
    assert.deepEqual(await client.gitAccess("acc"), { enabled: false, credentials: [] }, JSON.stringify(off));
  }
  reply = [409, { error: "Open Writer once to set up your account.", code: "WRITER_ACCOUNT_MISSING" }];
  await assert.rejects(client.gitAccess("acc"), (e) => e.status === 409 && e.extra.code === "WRITER_ACCOUNT_MISSING");
  assert.deepEqual(await createWriterProjects({}).gitAccess("acc"), { enabled: false, credentials: [] }, "Writer not connected");
});

test("addGitAccess sends a bounded token once and never returns it or puts it in an error", async () => {
  let reply;
  const { client, calls } = fake(async () => reply);
  const secret = token();
  reply = [200, { credential: { id: CRED, label: "Laptop", createdAt: "2026-11-11T00:00:00.000Z", secret } }];
  const added = await client.addGitAccess("acc", { label: "  Laptop ", secret: "  " + secret + "\n" });
  assert.deepEqual(added, { credential: { id: CRED, label: "Laptop", createdAt: "2026-11-11T00:00:00.000Z" } });
  assert.deepEqual(calls[0].body, { accountId: "acc", label: "Laptop", secret });
  assert.equal(calls[0].url, "http://127.0.0.1:1/internal/litralib/git/access/add");
  await client.addGitAccess("acc", { secret });
  assert.deepEqual(calls[1].body, { accountId: "acc", secret }, "no label: Writer names it");
  const asked = calls.length;
  for (const input of [{}, { secret: "" }, { secret: "   " }, { secret: 5 }, { secret: "a".repeat(513) }, { secret: "olp_ab cd" }, { secret: "olp_\u0000x" }, { secret, label: "l".repeat(61) }, { secret, label: 7 }]) {
    await assert.rejects(client.addGitAccess("acc", input), (e) => e.status === 400 && !String(e.message).includes(secret) && !JSON.stringify(e.extra).includes(secret), JSON.stringify(input).slice(0, 80));
  }
  assert.equal(calls.length, asked, "a refused token never reaches Writer");
  reply = [400, { error: `The token ${secret} does not look like an Overleaf git token.` }];
  await assert.rejects(client.addGitAccess("acc", { secret }), (e) => e.status === 400 && !e.message.includes(secret) && e.message.includes("does not look like"), "a sentence that repeats the token has it taken out");
  reply = [400, { error: "You have 10 saved tokens. Delete one first." }];
  await assert.rejects(client.addGitAccess("acc", { secret }), { status: 400, message: "You have 10 saved tokens. Delete one first." });
  reply = [429, { error: "Too many requests. Try again shortly." }];
  await assert.rejects(client.addGitAccess("acc", { secret }), { status: 429 });
  for (const odd of [[200, { credential: { id: "../x" } }], [200, {}], [500, { error: secret }]]) {
    reply = odd;
    await assert.rejects(client.addGitAccess("acc", { secret }), (e) => e.status === 503 && !e.message.includes(secret));
  }
});

test("startImport sends one well-formed import; importState keeps a bounded, readable state", async () => {
  let reply;
  const { client, calls } = fake(async () => reply);
  reply = [200, { job: JOB, extra: 1 }];
  const remote = `git clone https://git@git.overleaf.com/${OVERLEAF} "My paper"`;
  assert.deepEqual(await client.startImport("acc", { remote, branch: " main ", credentialId: CRED, name: "  My paper ", requestId: REQ }), { job: JOB });
  assert.deepEqual(calls[0], { url: "http://127.0.0.1:1/internal/litralib/git/import", body: { accountId: "acc", remote, branch: "main", credentialId: CRED, name: "My paper", requestId: REQ }, signal: calls[0].signal });
  await client.startImport("acc", { remote, credentialId: CRED, name: "P", requestId: REQ, branch: "" });
  assert.deepEqual(Object.keys(calls[1].body), ["accountId", "remote", "credentialId", "name", "requestId"], "no branch: the repository's default");
  const asked = calls.length;
  for (const input of [{ remote: "" }, { remote: 5 }, { remote: "x".repeat(2049) }, { remote: "a\nb" }, { credentialId: "" }, { credentialId: "../x" }, { credentialId: undefined }, { name: "" }, { name: "  " }, { name: "n".repeat(151) }, { requestId: "x" }, { branch: "a b" }, { branch: "..x" }, { branch: 5 }]) {
    await assert.rejects(client.startImport("acc", { remote, credentialId: CRED, name: "P", requestId: REQ, ...input }), { status: 400 }, JSON.stringify(input).slice(0, 60));
  }
  assert.equal(calls.length, asked);
  for (const [status, error] of [[400, "Use an Overleaf repository address: https://git.overleaf.com/<project id>."], [404, "This saved Git access is not available."], [429, "You have started 5 imports in 10 minutes. Try again later."], [429, "Writer is busy with other Git work. Try again shortly."]]) {
    reply = [status, { error }];
    await assert.rejects(client.startImport("acc", { remote, credentialId: CRED, name: "P", requestId: REQ }), (e) => e.status === status && e.message === error);
  }
  for (const odd of [[200, { job: "x" }], [200, { job: "../" + JOB }], [200, {}], [404, "<html>"], [429, {}], [502, { error: "git said no" }]]) {
    reply = odd;
    await assert.rejects(client.startImport("acc", { remote, credentialId: CRED, name: "P", requestId: REQ }), { status: 503, message: "Writer is unavailable. Try again shortly." }, JSON.stringify(odd));
  }

  reply = [200, { state: "running", projectId: NEW }];
  assert.deepEqual(await client.importState("acc", JOB), { state: "running" });
  assert.deepEqual(calls.at(-1), { url: "http://127.0.0.1:1/internal/litralib/git/import/state", body: { accountId: "acc", job: JOB }, signal: calls.at(-1).signal });
  reply = [200, { state: "failed", error: "Overleaf refused the token. Check it in Overleaf's Git settings." }];
  assert.deepEqual(await client.importState("acc", JOB), { state: "failed", error: "Overleaf refused the token. Check it in Overleaf's Git settings." });
  for (const error of [undefined, "", 5]) { reply = [200, { state: "failed", error }]; assert.deepEqual(await client.importState("acc", JOB), { state: "failed", error: "Writer could not import the project." }); }
  reply = [200, { state: "failed", error: "e".repeat(400) }];
  assert.equal((await client.importState("acc", JOB)).error.length, 300);
  reply = [200, { state: "done", projectId: NEW, skipped: [{ path: "figs/big.pdf", reason: "too large" }, { path: "lib", reason: "submodule" }, { path: "p".repeat(400), reason: "odd" }, { path: "", reason: "name" }, { reason: "link" }, null, { path: 5, reason: "name" }], url: "https://evil.example/" }];
  assert.deepEqual(await client.importState("acc", JOB), { state: "done", projectId: NEW, skipped: [{ path: "figs/big.pdf", reason: "too large" }, { path: "lib", reason: "submodule" }, { path: "p".repeat(300), reason: "other" }] });
  reply = [200, { state: "done", projectId: NEW }];
  assert.deepEqual(await client.importState("acc", JOB), { state: "done", projectId: NEW, skipped: [] });
  reply = [200, { state: "done", projectId: NEW, skipped: Array.from({ length: 250 }, (_, n) => ({ path: "f" + n, reason: "name" })), skippedMore: 40 }];
  const long = await client.importState("acc", JOB);
  assert.deepEqual([long.skipped.length, long.skippedMore], [200, 90], "at most 200 entries; the rest are counted");
  for (const more of [-1, 1.5, "9", 1e9]) { reply = [200, { state: "done", projectId: NEW, skipped: [], skippedMore: more }]; assert.equal("skippedMore" in (await client.importState("acc", JOB)), false, String(more)); }
  for (const odd of [[200, { state: "done" }], [200, { state: "done", projectId: "../x" }], [200, { state: "maybe" }], [200, {}], [500, {}], [404, "<html>"]]) {
    reply = odd;
    await assert.rejects(client.importState("acc", JOB), { status: 503 }, JSON.stringify(odd));
  }
  reply = [404, { error: "This Git job is not available." }];
  await assert.rejects(client.importState("acc", JOB), { status: 404, message: "This Git job is not available." });
  const before = calls.length;
  for (const job of ["", "../x", "a b", 5, "j".repeat(65)]) await assert.rejects(client.importState("acc", job), { status: 400 });
  assert.equal(calls.length, before);
});

test("Import from Overleaf through the library: the same checks as a new project, the paper added once, the map handed over, the token never kept", async () => {
  const seen = []; let access = { enabled: true, credentials: [{ id: CRED, label: "Laptop", createdAt: "2026-11-10T00:00:00.000Z" }] }, state = { state: "running" }, addReply = null, accessReply = null, addPaperDelay = 0, importReply = null;
  const writer = http.createServer((req, res) => {
    let body = ""; req.on("data", (c) => { body += c; });
    req.on("end", async () => {
      const input = JSON.parse(body); seen.push({ url: req.url, body: input });
      res.setHeader("Content-Type", "application/json");
      const send = (status, data) => { res.statusCode = status; res.end(JSON.stringify(data)); };
      if (req.url === "/internal/litralib/git/access") return accessReply ? send(...accessReply) : send(200, access);
      if (req.url === "/internal/litralib/git/access/add") return addReply ? send(...addReply(input)) : send(200, { credential: { id: CRED, label: input.label || "Overleaf token", createdAt: "2026-11-11T00:00:00.000Z" } });
      if (req.url === "/internal/litralib/git/import") return importReply ? send(...importReply) : send(200, { job: JOB });
      if (req.url === "/internal/litralib/git/import/state") return send(200, state);
      if (req.url === "/internal/litralib/projects/add-paper") { await new Promise((resolve) => setTimeout(resolve, addPaperDelay)); return input.paperId === failingPaper ? send(409, { error: "Choose one.", files: [{ id: "a".repeat(24), path: "a.bib" }] }) : send(200, { key: "halvorsen2026adaptive", path: "references.bib", added: true, created: false, needsBibliography: false }); }
      send(404, {});
    });
  });
  let failingPaper = "";
  await new Promise((resolve) => writer.listen(0, "127.0.0.1", resolve));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "writer-overleaf-"));
  // Many requests from one editor here: the per-account limits have their own test below.
  const roomy = { points: 1000, ms: 60_000 };
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + "/pdfs", password: "writer-overleaf-admin", writingBase: "https://lib.test/writer/", writerSsoSecret: SECRET, writerPrivateUrl: `http://127.0.0.1:${writer.address().port}`,
    overleafLimits: { read: roomy, tokens: roomy, import: roomy, poll: roomy } });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const bodies = [];
  const request = async (url, cookie, method = "GET", body, headers = { Origin: origin }) => { const response = await fetch(origin + url, { method, headers: { Cookie: cookie ?? "", "Content-Type": "application/json", ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); const text = await response.text(); bodies.push(text); return { status: response.status, json: () => JSON.parse(text) }; };
  const login = async (username, role) => {
    const account = await app.settingsStore.createAccount({ username, role, password: `${username}-password` });
    const response = await fetch(origin + "/api/session", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ username, password: `${username}-password` }) });
    return { account, cookie: response.headers.get("set-cookie").split(";")[0] };
  };
  // Everything the server writes to its logs while the token passes through.
  const logged = [], originals = {};
  for (const level of ["log", "info", "warn", "error", "debug"]) { originals[level] = console[level]; console[level] = (...args) => { logged.push(args.map((arg) => arg instanceof Error ? arg.stack + JSON.stringify(arg) : typeof arg === "string" ? arg : JSON.stringify(arg)).join(" ")); }; }
  try {
    const editor = await login("overleaf-editor", "editor"), other = await login("overleaf-other", "editor"), reader = await login("overleaf-user", "user");
    const paper = await app.store.create({ title: "Adaptive Tone Mapping", authors: "Ines Halvorsen", year: "2026" });

    // Whether Import is offered, and the saved tokens.
    assert.deepEqual((await request("/api/writing/overleaf", editor.cookie)).json().data, { available: true, credentials: [{ id: CRED, label: "Laptop", createdAt: "2026-11-10T00:00:00.000Z" }] });
    assert.deepEqual(seen.at(-1), { url: "/internal/litralib/git/access", body: { accountId: editor.account.id } });
    access = { enabled: false, credentials: [] };
    assert.deepEqual((await request("/api/writing/overleaf", editor.cookie)).json().data, { available: false, credentials: [] }, "Git switched off in Writer");
    accessReply = [404, "<html>"];
    assert.deepEqual((await request("/api/writing/overleaf", editor.cookie)).json().data, { available: false, credentials: [] }, "an older Writer without the route");
    accessReply = [409, { error: "Open Writer once to set up your account.", code: "WRITER_ACCOUNT_MISSING" }];
    assert.deepEqual((await request("/api/writing/overleaf", editor.cookie)).json().data, { available: true, credentials: [], code: "WRITER_ACCOUNT_MISSING" }, "offered, so the first step says to open Writer once");
    accessReply = null; access = { enabled: true, credentials: [] };

    // A token: sent on to Writer once, never in a response or a log.
    const secret = token();
    const saved = await request("/api/writing/overleaf/tokens", editor.cookie, "POST", { label: "Laptop", token: secret });
    assert.equal(saved.status, 201);
    assert.deepEqual(saved.json().data, { credential: { id: CRED, label: "Laptop", createdAt: "2026-11-11T00:00:00.000Z" } });
    assert.deepEqual(seen.at(-1), { url: "/internal/litralib/git/access/add", body: { accountId: editor.account.id, label: "Laptop", secret } });
    addReply = (input) => [400, { error: `The token ${input.secret} does not look like an Overleaf git token.` }];
    const echoed = await request("/api/writing/overleaf/tokens", editor.cookie, "POST", { token: secret });
    assert.equal(echoed.status, 400); assert.equal(echoed.json().error.message, "The token [hidden] does not look like an Overleaf git token.");
    addReply = (input) => [500, { error: "crash with " + input.secret, stack: input.secret }];
    const crashed = await request("/api/writing/overleaf/tokens", editor.cookie, "POST", { token: secret });
    assert.equal(crashed.status, 503); assert.equal(crashed.json().error.message, "Writer is unavailable. Try again shortly.");
    addReply = (input) => [429, { error: "Too many requests. Try again shortly." }];
    assert.equal((await request("/api/writing/overleaf/tokens", editor.cookie, "POST", { token: secret })).status, 429);
    addReply = null;
    const sentTokens = seen.length;
    for (const body of [{}, { token: "" }, { token: "a b" }, { token: "t".repeat(513) }, { token: secret, label: "l".repeat(61) }]) {
      assert.equal((await request("/api/writing/overleaf/tokens", editor.cookie, "POST", body)).status, 400, JSON.stringify(body).slice(0, 40));
    }
    const huge = await fetch(origin + "/api/writing/overleaf/tokens", { method: "POST", headers: { Cookie: editor.cookie, "Content-Type": "application/json", Origin: origin }, body: `{"token":"${secret}","pad":"${"x".repeat(9000)}"}` });
    assert.equal(huge.status, 413);
    const broken = await fetch(origin + "/api/writing/overleaf/tokens", { method: "POST", headers: { Cookie: editor.cookie, "Content-Type": "application/json", Origin: origin }, body: `{"token":"${secret}"` });
    assert.equal(broken.status, 400); bodies.push(await broken.text());
    assert.equal((await request("/api/writing/overleaf/tokens", editor.cookie, "POST", { token: secret }, { Origin: "https://evil.example" })).status, 403, "other sites cannot add tokens");
    assert.equal((await request("/api/writing/overleaf/tokens", reader.cookie, "POST", { token: secret })).status, 403, "User accounts don't use Writer");
    assert.equal((await request("/api/writing/overleaf/tokens", "", "POST", { token: secret })).status, 401);
    assert.equal(seen.length, sentTokens, "Writer is never asked for refused tokens");
    assert.ok(bodies.every((text) => !text.includes(secret)), "no response carries the token");

    // Start an import: the address is read on the server too; the map's outline is never part of it.
    const map = (await request("/api/research/workspaces", editor.cookie, "POST", { question: "Which tone?", subquestions: [], paperIds: [paper.id], answer: "", nextSteps: "", findings: [] })).json().data;
    const line = `git clone https://git@git.overleaf.com/${OVERLEAF.toUpperCase()} "My paper"`;
    const started = await request("/api/writing/overleaf/import", editor.cookie, "POST", { remote: line, credentialId: CRED, name: "My paper", requestId: REQ, map: map.id });
    assert.equal(started.status, 202);
    assert.deepEqual(started.json().data, { job: JOB });
    assert.deepEqual(seen.at(-1), { url: "/internal/litralib/git/import", body: { accountId: editor.account.id, remote: `https://git.overleaf.com/${OVERLEAF}`, credentialId: CRED, name: "My paper", requestId: REQ } }, "the normalised address; no map, no outline, no paper");
    await request("/api/writing/overleaf/import", editor.cookie, "POST", { remote: `git clone -b draft https://git.overleaf.com/${OVERLEAF}`, credentialId: CRED, name: "P", requestId: REQ });
    assert.equal(seen.at(-1).body.branch, "draft", "the line's branch when the field is empty");
    await request("/api/writing/overleaf/import", editor.cookie, "POST", { remote: `git clone -b draft https://git.overleaf.com/${OVERLEAF}`, branch: "main", credentialId: CRED, name: "P", requestId: REQ });
    assert.equal(seen.at(-1).body.branch, "main", "the Branch field wins");

    // Its state: running, then done with the map hand-off link built here.
    state = { state: "running" };
    assert.deepEqual((await request(`/api/writing/overleaf/import/${JOB}`, editor.cookie)).json().data, { state: "running" });
    assert.deepEqual(seen.at(-1), { url: "/internal/litralib/git/import/state", body: { accountId: editor.account.id, job: JOB } });
    state = { state: "done", projectId: NEW, skipped: [{ path: "figs/huge.pdf", reason: "too large" }], skippedMore: 2 };
    // The job was started three times above with the same job ID; the last start (no map) is what is remembered.
    await request("/api/writing/overleaf/import", editor.cookie, "POST", { remote: line, credentialId: CRED, name: "My paper", requestId: REQ, map: map.id });
    const done = (await request(`/api/writing/overleaf/import/${JOB}`, editor.cookie)).json().data;
    assert.deepEqual(done, { state: "done", projectId: NEW, url: `https://lib.test/writer/project/${NEW}?litralib-map=${map.id}`, skipped: [{ path: "figs/huge.pdf", reason: "too large" }], skippedMore: 2 });
    assert.equal(seen.filter((call) => call.url.includes("add-paper") || call.body.scaffold).length, 0, "no paper, no outline");
    state = { state: "failed", error: "Overleaf refused the token." };
    assert.deepEqual((await request(`/api/writing/overleaf/import/${JOB}`, editor.cookie)).json().data, { state: "failed", error: "Overleaf refused the token." });

    // With a paper: added once, however many polls (two at the same time included).
    const JOB2 = "cd".repeat(16); importReply = [200, { job: JOB2 }];
    await request("/api/writing/overleaf/import", editor.cookie, "POST", { remote: `https://www.overleaf.com/project/${OVERLEAF}`, credentialId: CRED, name: "With paper", requestId: REQ.replace("2222", "7777"), paper: paper.id });
    state = { state: "running" };
    assert.deepEqual((await request(`/api/writing/overleaf/import/${JOB2}`, editor.cookie)).json().data, { state: "running" });
    state = { state: "done", projectId: NEW, skipped: [] }; addPaperDelay = 80;
    const polls = await Promise.all([1, 2].map(() => request(`/api/writing/overleaf/import/${JOB2}`, editor.cookie)));
    const third = (await request(`/api/writing/overleaf/import/${JOB2}`, editor.cookie)).json().data;
    const expected = { state: "done", projectId: NEW, url: `https://lib.test/writer/project/${NEW}`, skipped: [], reference: { key: "halvorsen2026adaptive", path: "references.bib", added: true, created: false, needsBibliography: false } };
    for (const poll of polls) assert.deepEqual(poll.json().data, expected);
    assert.deepEqual(third, expected);
    assert.deepEqual(seen.filter((call) => call.url === "/internal/litralib/projects/add-paper").map((call) => call.body), [{ accountId: editor.account.id, projectId: NEW, paperId: paper.id }], "exactly once, as a new project with a paper");
    assert.equal((await request(`/api/writing/overleaf/import/${JOB2}`, other.cookie)).json().data.reference, undefined, "another account's poll never adds this account's paper");
    addPaperDelay = 0;

    // Adding the paper fails: the project still opens, the response says so, and later polls do not try again.
    const JOB3 = "ef".repeat(16); importReply = [200, { job: JOB3 }]; failingPaper = paper.id;
    await request("/api/writing/overleaf/import", editor.cookie, "POST", { remote: `https://www.overleaf.com/project/${OVERLEAF}`, credentialId: CRED, name: "Two bibs", requestId: REQ.replace("2222", "8888"), paper: paper.id });
    const adds = seen.filter((call) => call.url === "/internal/litralib/projects/add-paper").length;
    const notAdded = (await request(`/api/writing/overleaf/import/${JOB3}`, editor.cookie)).json().data;
    assert.deepEqual(notAdded, { state: "done", projectId: NEW, url: `https://lib.test/writer/project/${NEW}`, skipped: [], reference: null, paperError: { message: "Choose one.", files: [{ id: "a".repeat(24), path: "a.bib" }] } });
    assert.deepEqual((await request(`/api/writing/overleaf/import/${JOB3}`, editor.cookie)).json().data, notAdded);
    assert.equal(seen.filter((call) => call.url === "/internal/litralib/projects/add-paper").length, adds + 1);
    failingPaper = ""; importReply = null;

    // Writer's limits and refusals come through in its words; anything unclear is "unavailable".
    importReply = [429, { error: "You have started 5 imports in 10 minutes. Try again later." }];
    const limited = await request("/api/writing/overleaf/import", editor.cookie, "POST", { remote: line, credentialId: CRED, name: "P", requestId: REQ });
    assert.equal(limited.status, 429); assert.equal(limited.json().error.message, "You have started 5 imports in 10 minutes. Try again later.");
    importReply = [409, { error: "Open Writer once to set up your account.", code: "WRITER_ACCOUNT_MISSING" }];
    assert.equal((await request("/api/writing/overleaf/import", editor.cookie, "POST", { remote: line, credentialId: CRED, name: "P", requestId: REQ })).json().error.code, "WRITER_ACCOUNT_MISSING");
    importReply = [500, { error: "x" }];
    const down = await request("/api/writing/overleaf/import", editor.cookie, "POST", { remote: line, credentialId: CRED, name: "P", requestId: REQ });
    assert.equal(down.status, 503); assert.equal(down.json().error.message, "Writer is unavailable. Try again shortly.");
    importReply = null;

    // Refused before Writer is asked.
    const before = seen.length;
    for (const [body, status] of [
      [{ remote: "git clone https://github.com/a/b", credentialId: CRED, name: "P", requestId: REQ }, 400],
      [{ remote: `git clone https://git.overleaf.com/${OVERLEAF}; rm -rf ~`, credentialId: CRED, name: "P", requestId: REQ }, 400],
      [{ remote: line, credentialId: "../x", name: "P", requestId: REQ }, 400],
      [{ remote: line, credentialId: CRED, name: "", requestId: REQ }, 400],
      [{ remote: line, credentialId: CRED, name: "P", requestId: "x" }, 400],
      [{ remote: line, branch: "a b", credentialId: CRED, name: "P", requestId: REQ }, 400],
      [{ remote: line, credentialId: CRED, name: "P", requestId: REQ, paper: "x" }, 400],
      [{ remote: line, credentialId: CRED, name: "P", requestId: REQ, paper: "11111111-2222-4333-8444-555555555555" }, 404],
      [{ remote: line, credentialId: CRED, name: "P", requestId: REQ, map: "11111111-2222-4333-8444-555555555555" }, 404],
    ]) assert.equal((await request("/api/writing/overleaf/import", editor.cookie, "POST", body)).status, status, JSON.stringify(body));
    assert.equal((await request("/api/writing/overleaf/import", other.cookie, "POST", { remote: line, credentialId: CRED, name: "P", requestId: REQ, map: map.id })).status, 404, "only the map's owner");
    assert.equal((await request("/api/writing/overleaf/import", editor.cookie, "POST", { remote: line, credentialId: CRED, name: "P", requestId: REQ }, { Origin: "https://evil.example" })).status, 403);
    assert.equal((await request("/api/writing/overleaf/import", reader.cookie, "POST", { remote: line, credentialId: CRED, name: "P", requestId: REQ })).status, 403);
    assert.equal((await request("/api/writing/overleaf", reader.cookie)).status, 403);
    assert.equal((await request(`/api/writing/overleaf/import/${JOB}`, reader.cookie)).status, 403);
    assert.equal((await request(`/api/writing/overleaf/import/${JOB}`, "")).status, 401);
    assert.equal((await request("/api/writing/overleaf/import/a%20b", editor.cookie)).status, 404, "not a job");
    assert.equal((await request("/api/writing/overleaf", editor.cookie, "POST", {})).status, 405);
    assert.equal((await request("/api/writing/overleaf/import", editor.cookie)).status, 405);
    assert.equal(seen.length, before, "Writer is never asked for refused requests");

    assert.ok(logged.length > 0, "the access log ran");
    assert.ok(logged.every((line) => !line.includes(secret)), "the token is in no log line");
    assert.ok(bodies.every((text) => !text.includes(secret)), "nor in any response");
  } finally {
    Object.assign(console, originals);
    await new Promise((resolve) => app.server.close(resolve)); writer.close(); await app.close?.();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("Import from Overleaf has limits per account: one account's burst leaves another's untouched, and a 429 says why", async () => {
  const seen = [];
  const writer = http.createServer((req, res) => {
    let body = ""; req.on("data", (c) => { body += c; });
    req.on("end", () => {
      seen.push(req.url); res.setHeader("Content-Type", "application/json");
      const send = (data) => res.end(JSON.stringify(data));
      if (req.url === "/internal/litralib/git/access") return send({ enabled: true, credentials: [] });
      if (req.url === "/internal/litralib/git/access/add") return send({ credential: { id: CRED, label: "L", createdAt: "2026-11-11T00:00:00.000Z" } });
      if (req.url === "/internal/litralib/git/import") return send({ job: JOB });
      if (req.url === "/internal/litralib/git/import/state") return send({ state: "running" });
      res.statusCode = 404; send({});
    });
  });
  await new Promise((resolve) => writer.listen(0, "127.0.0.1", resolve));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "writer-overleaf-limits-"));
  const minute = 60_000;
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + "/pdfs", password: "writer-overleaf-admin", writingBase: "https://lib.test/writer/", writerSsoSecret: SECRET, writerPrivateUrl: `http://127.0.0.1:${writer.address().port}`,
    overleafLimits: { read: { points: 2, ms: minute }, tokens: { points: 1, ms: minute }, import: { points: 1, ms: 10 * minute }, poll: { points: 2, ms: minute } } });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const request = async (url, cookie, method = "GET", body) => { const response = await fetch(origin + url, { method, headers: { Cookie: cookie, "Content-Type": "application/json", Origin: origin }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); return { status: response.status, json: await response.json() }; };
  const login = async (username) => {
    await app.settingsStore.createAccount({ username, role: "editor", password: `${username}-password` });
    const response = await fetch(origin + "/api/session", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ username, password: `${username}-password` }) });
    return response.headers.get("set-cookie").split(";")[0];
  };
  const limited = (reply, message) => { assert.equal(reply.status, 429, JSON.stringify(reply.json)); assert.deepEqual(reply.json.error, { code: "WRITING_IMPORT_RATE_LIMIT", message }); };
  try {
    const alice = await login("limits-alice"), bob = await login("limits-bob");
    const line = `https://git.overleaf.com/${OVERLEAF}`;
    const importBody = { remote: line, credentialId: CRED, name: "P", requestId: REQ };
    for (const [first, again, sentence] of [
      [() => request("/api/writing/overleaf", alice), () => request("/api/writing/overleaf", bob), "Too many requests for Import from Overleaf. Wait a minute and try again."],
      [() => request("/api/writing/overleaf/tokens", alice, "POST", { token: "olpMadeUpLimit" }), () => request("/api/writing/overleaf/tokens", bob, "POST", { token: "olpMadeUpLimit" }), "Too many tokens added in a short time. Wait a minute and try again."],
      [() => request("/api/writing/overleaf/import", alice, "POST", importBody), () => request("/api/writing/overleaf/import", bob, "POST", importBody), "Too many imports started in a short time. Wait a few minutes and try again."],
      [() => request(`/api/writing/overleaf/import/${JOB}`, alice), () => request(`/api/writing/overleaf/import/${JOB}`, bob), "Too many checks on this import. It carries on in Writer; wait a minute and look again."],
    ]) {
      const points = sentence.includes("tokens") || sentence.includes("imports") ? 1 : 2;
      for (let at = 0; at < points; at++) assert.ok((await first()).status < 300, sentence);
      const before = seen.length;
      limited(await first(), sentence);
      assert.equal(seen.length, before, "Writer is not asked for a refused request");
      assert.ok((await again()).status < 300, "another account's own limit: " + sentence);
    }
    // A request that is refused anyway (wrong method) spends nothing.
    assert.equal((await request("/api/writing/overleaf", bob, "POST", {})).status, 405);
    assert.equal((await request("/api/writing/overleaf", bob)).status, 200);
  } finally {
    await new Promise((resolve) => app.server.close(resolve)); writer.close(); await app.close?.();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

// The end-to-end fixture cannot reach Overleaf: with a Git test root configured (never in production), the library
// also forwards a file:// address under that root, which Writer accepts only when its own test root is set too.
test("an import address is an Overleaf address or clone line; a file:// address only under a configured test root", async () => {
  const { importRemote } = await import("../src/writer-projects.mjs");
  const id = "0123456789abcdef01234567";
  assert.deepEqual(importRemote(`git clone https://git@git.overleaf.com/${id} "My paper"`), { remote: `https://git.overleaf.com/${id}`, branch: "", name: "My paper" });
  assert.equal(importRemote("https://github.com/o/n"), null);
  assert.equal(importRemote("file:///srv/root/repo.git"), null);
  assert.equal(importRemote("file:///srv/root/repo.git", { testRoot: "" }), null);
  assert.deepEqual(importRemote("file:///srv/root/repo.git", { testRoot: "/srv/root" }), { remote: "file:///srv/root/repo.git", branch: "", name: "" });
  for (const bad of ["file:///srv/rootx/repo.git", "file:///srv/root/../etc", "file:///srv/root", "file://srv/root/a", "file:///srv/root/a b", "file:///srv/root/a\nb"]) assert.equal(importRemote(bad, { testRoot: "/srv/root" }), null, bad);
  assert.equal(importRemote("file:///srv/root/repo.git", { testRoot: "relative/root" }), null);
});

test("uses: projects citing a paper or quoting the account's highlights, cleaned; an older Writer without the route lists none", async () => {
  const PAPER_ID = "11111111-2222-4333-8444-555555555555", NOTE = "AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE", calls = [];
  const client = createWriterProjects({ origin: "http://127.0.0.1:18401", secret: "s".repeat(64), writingBase: "https://lib.test/writer/", fetcher: async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body) });
    return { ok: true, json: async () => ({ projects: [{ id: "c".repeat(24), name: "ATM-Night", keys: ["gan2019", "bad key"], quotes: [NOTE, "x"] }, { id: "../x", name: "bad" }] }) };
  } });
  assert.deepEqual(await client.uses("admin", PAPER_ID), [{ id: "c".repeat(24), name: "ATM-Night", url: "https://lib.test/writer/project/" + "c".repeat(24), keys: ["gan2019"], quotes: [NOTE.toLowerCase()] }]);
  assert.deepEqual(calls, [{ url: "http://127.0.0.1:18401/internal/litralib/projects/uses", body: { accountId: "admin", paperId: PAPER_ID } }]);
  await assert.rejects(client.uses("admin", "x"), { status: 400 });
  const older = createWriterProjects({ origin: "http://127.0.0.1:1", secret: "s".repeat(64), writingBase: "https://lib.test/writer/", fetcher: async () => ({ ok: false, status: 404, json: async () => { throw Error("html"); } }) });
  assert.deepEqual(await older.uses("admin", PAPER_ID), []);
});

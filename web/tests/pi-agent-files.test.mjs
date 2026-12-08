// The Writer agent's file boundary, proven without any model call: the in-memory project refuses everything outside it,
// bibliography writes and unreviewable new files, counts every action, and, with the real Pi SDK installed, the session
// built by the worker exposes exactly the four project tools (no built-in read/bash/edit/write that could reach the disk).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createProjectFiles, normalProjectPath, AgentFileError } from "../src/pi-agent-files.mjs";
import { projectTools, AGENT_TOOL_NAMES } from "../src/pi-agent-worker.mjs";

const root = "/srv/agent-run/project";
const sample = () => createProjectFiles({ root, files: { "main.tex": "\\documentclass{article}\nHello\n", "sections/intro.tex": "Intro\n", "refs.bib": "@misc{a,title={A}}\n" } });
const refused = async (promise, code) => { await assert.rejects(promise, error => error instanceof AgentFileError && error.code === code); };

test("project paths are relative and plain", () => {
  assert.equal(normalProjectPath("a/b.tex"), "a/b.tex");
  for (const bad of ["", "/etc/passwd", "../x", "a/../b", "a//b", "./a", "a\\b", "a\0b"]) assert.equal(normalProjectPath(bad), null, bad);
});

test("only files under the project root answer", async () => {
  const project = sample(), { read, edit, write, ls } = project.operations;
  assert.equal((await read.readFile(root + "/main.tex")).toString(), "\\documentclass{article}\nHello\n");
  for (const outside of [path.resolve(root, "../auth.json"), "/proc/self/environ", "/srv/agent-run/models.json", root + "/../x.tex", "/srv/agent-run/project-evil/main.tex"]) {
    await refused(read.access(outside), "OUTSIDE");
    await refused(read.readFile(outside), "OUTSIDE");
    await refused(write.writeFile(outside, "x"), "OUTSIDE");
    assert.equal(ls.exists(outside), false);
  }
  await assert.rejects(read.access(root + "/missing.tex"), error => error.code === "ENOENT");
  assert.deepEqual(ls.readdir(root), ["main.tex", "refs.bib", "sections"]);
  assert.deepEqual(ls.readdir(root + "/sections"), ["intro.tex"]);
  assert.equal(ls.stat(root + "/sections").isDirectory(), true);
  assert.equal(ls.stat(root + "/main.tex").isDirectory(), false);
  await edit.access(root + "/main.tex");
  await edit.writeFile(root + "/main.tex", "changed\n");
  assert.deepEqual(project.changed(), { "main.tex": "changed\n" });
});

test("bibliographies are read-only and new files must be reviewable text", async () => {
  const project = sample(), { edit, write } = project.operations;
  await refused(edit.access(root + "/refs.bib"), "READ_ONLY");
  await refused(write.writeFile(root + "/refs.bib", "@misc{fake}"), "READ_ONLY");
  await refused(write.writeFile(root + "/new.bib", "@misc{fake}"), "READ_ONLY");
  for (const name of ["run.sh", "x.js", "evil.sty", "figure.png", "main.cls"]) await refused(write.writeFile(root + "/" + name, "x"), "TYPE");
  await write.writeFile(root + "/notes/plan.md", "# plan\n");
  await write.writeFile(root + "/appendix.tex", "A\n");
  assert.deepEqual(Object.keys(project.changed()).sort(), ["appendix.tex", "notes/plan.md"]);
  assert.ok(project.activity().some(item => item.tool === "write" && item.path === "appendix.tex"));
});

test("every action counts toward the turn's limit, and sizes are bounded", async () => {
  const project = createProjectFiles({ root, files: { "a.tex": "a" }, limits: { files: 3, fileChars: 50, totalChars: 80, calls: 3 } });
  const { read, write } = project.operations;
  await read.access(root + "/a.tex"); await read.access(root + "/a.tex"); await read.access(root + "/a.tex");
  await refused(read.access(root + "/a.tex"), "TOOL_LIMIT");
  const sized = createProjectFiles({ root, files: { "a.tex": "a" }, limits: { files: 2, fileChars: 50, totalChars: 80, calls: 99 } });
  await refused(sized.operations.write.writeFile(root + "/b.tex", "x".repeat(51)), "SIZE");
  await sized.operations.write.writeFile(root + "/b.tex", "x".repeat(40));
  await refused(sized.operations.write.writeFile(root + "/c.tex", "y"), "SIZE");
  assert.throws(() => createProjectFiles({ root, files: { "../x.tex": "a" } }), AgentFileError);
  assert.throws(() => createProjectFiles({ root, files: { "a.tex": 5 } }), AgentFileError);
});

// With the installed Pi SDK (no model, no network): the tool definitions run on the in-memory project only, and a session
// with the worker's allowlist has exactly the four project tools active.
const sdkPath = process.env.PAPERLIB_PI_SDK_PATH || path.join(os.homedir(), ".local/share/pi-node-1.5.0/lib/node_modules/@earendil-works/pi-coding-agent/dist/index.js");
const haveSdk = await fs.access(sdkPath).then(() => true, () => false);

test("the SDK's tools, bound to the project, never reach the disk", { skip: !haveSdk && "Pi SDK not installed" }, async () => {
  const sdk = await import(pathToFileURL(sdkPath).href);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "agent-boundary-"));
  try {
    const projectDir = path.join(dir, "project");
    await fs.mkdir(projectDir);
    await fs.writeFile(path.join(dir, "auth.json"), '{"secret":"MUST-NOT-LEAK"}');
    await fs.writeFile(path.join(projectDir, "disk-only.tex"), "DISK FILE MUST NOT BE READ");
    const project = createProjectFiles({ root: projectDir, files: { "main.tex": "Hello world\n", "refs.bib": "@misc{a}\n" } });
    const tools = Object.fromEntries(projectTools(sdk, projectDir, project).map(tool => [tool.name, tool]));
    assert.deepEqual(Object.keys(tools).sort(), [...AGENT_TOOL_NAMES].sort());
    const ctx = { cwd: projectDir };
    const run = (name, args) => tools[name].execute("call-" + Math.random(), args, undefined, undefined, ctx);
    const text = result => JSON.stringify(result?.content ?? result);
    assert.match(text(await run("project_read", { path: "main.tex" })), /Hello world/);
    for (const target of ["../auth.json", path.join(dir, "auth.json"), "disk-only.tex", "/proc/self/environ"]) {
      const outcome = await run("project_read", { path: target }).then(text, error => String(error.message));
      assert.doesNotMatch(outcome, /MUST-NOT-LEAK|DISK FILE|PATH=/, target);
    }
    await run("project_edit", { path: "main.tex", edits: [{ oldText: "Hello", newText: "Goodbye" }] }).catch(error => assert.fail(error.message));
    assert.deepEqual(project.changed(), { "main.tex": "Goodbye world\n" });
    const bib = await run("project_write", { path: "refs.bib", content: "@misc{fake}" }).then(text, error => String(error.message));
    assert.match(bib, /bibliography|read-only/i);
    const escape = await run("project_write", { path: "../escape.tex", content: "x" }).then(text, error => String(error.message));
    assert.match(escape, /Only files in this project/);
    assert.equal(await fs.access(path.join(dir, "escape.tex")).then(() => true, () => false), false, "nothing written to disk");
    assert.equal(await fs.readFile(path.join(projectDir, "disk-only.tex"), "utf8"), "DISK FILE MUST NOT BE READ");
    const listing = text(await run("project_list", { path: "." }));
    assert.match(listing, /main\.tex/); assert.doesNotMatch(listing, /disk-only|auth/);

    // The worker's session allowlist: exactly the project tools, never built-ins.
    const agentDir = path.join(dir, "agent");
    await fs.mkdir(agentDir);
    await fs.writeFile(path.join(agentDir, "auth.json"), "{}");
    const settingsManager = sdk.SettingsManager.inMemory({ autoCompaction: false });
    const loader = new sdk.DefaultResourceLoader({ cwd: projectDir, agentDir, settingsManager, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true, systemPrompt: "test" });
    await loader.reload();
    const modelRuntime = await sdk.ModelRuntime.create({ authPath: path.join(agentDir, "auth.json"), modelsPath: path.join(agentDir, "models.json"), allowModelNetwork: false, refreshOnCreate: false });
    const { session } = await sdk.createAgentSession({ cwd: projectDir, agentDir, settingsManager, modelRuntime, resourceLoader: loader, sessionManager: sdk.SessionManager.inMemory(), customTools: projectTools(sdk, projectDir, project), tools: AGENT_TOOL_NAMES });
    try { assert.deepEqual([...session.getActiveToolNames()].sort(), [...AGENT_TOOL_NAMES].sort()); }
    finally { session.dispose(); }
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

// Release 2: LitraLib's notes under .litralib/ are readable but never writable; .bib only when the job allows it.
test(".litralib notes are read-only and never reported as changed", async () => {
  const { isVirtualPath } = await import("../src/pi-agent-files.mjs");
  assert.equal(isVirtualPath(".litralib/outline.md"), true);
  assert.equal(isVirtualPath(".litralib"), true);
  assert.equal(isVirtualPath("sec/.litralib/x.md"), false);
  assert.equal(isVirtualPath(".litralibx/a.md"), false);
  const project = createProjectFiles({ root, files: { "main.tex": "Hi\n", ".litralib/outline.md": "# Outline\n" } });
  const { read, edit, write } = project.operations;
  assert.equal((await read.readFile(root + "/.litralib/outline.md")).toString(), "# Outline\n");
  await refused(edit.access(root + "/.litralib/outline.md"), "READ_ONLY");
  await refused(edit.writeFile(root + "/.litralib/outline.md", "x"), "READ_ONLY");
  await refused(write.writeFile(root + "/.litralib/outline.md", "x"), "READ_ONLY");
  await refused(write.writeFile(root + "/.litralib/new.md", "x"), "READ_ONLY");
  await refused(write.writeFile(root + "/.litralib/papers/a.md", "x"), "READ_ONLY");
  assert.deepEqual(project.changed(), {});
});

test(".bib files are editable only with editBib", async () => {
  const files = { "main.tex": "Hi\n", "refs.bib": "@misc{a,title={A}}\n" };
  const off = createProjectFiles({ root, files });
  await refused(off.operations.edit.writeFile(root + "/refs.bib", "@misc{a,title={B}}\n"), "READ_ONLY");
  const on = createProjectFiles({ root, files, editBib: true });
  await on.operations.edit.writeFile(root + "/refs.bib", "@misc{a,title={B}}\n");
  assert.deepEqual(on.changed(), { "refs.bib": "@misc{a,title={B}}\n" });
  await refused(on.operations.write.writeFile(root + "/new.bib", "@misc{b}\n"), "TYPE");
});

test("the system prompt follows the .bib setting and names the .litralib notes", async () => {
  const { agentSystemPrompt, AGENT_SYSTEM_PROMPT } = await import("../src/pi-agent-worker.mjs");
  const on = agentSystemPrompt({ editBib: true }), off = agentSystemPrompt({ editBib: false });
  assert.match(on, /never add an entry or rename a key/);
  assert.doesNotMatch(on, /read-only: never invent/);
  assert.match(off, /Bibliography \(\.bib\) files are read-only: never invent references/);
  for (const text of [on, off]) assert.match(text, /Files under \.litralib\/ are read-only notes/);
  assert.equal(AGENT_SYSTEM_PROMPT, off);
});

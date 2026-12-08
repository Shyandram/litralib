import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { assertPiSandbox, sandboxArgs, sandboxEnvironment } from "../src/pi-sandbox.mjs";
import { PiPaperService, runPiWorker } from "../src/pi-paper.mjs";
import { extractPdf } from "../src/pi-sources.mjs";
const exec = promisify(execFile);
const root = fileURLToPath(new URL("../", import.meta.url));

test("Pi fails closed before quota reservation when isolation cannot start", async () => {
  const service = new PiPaperService({ piSandboxCommand: "/nonexistent/pi-sandbox" }, { data: { sessions: {} }, persist: async () => {} });
  await assert.rejects(service.start({ id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", title: "Paper", arxiv: "2601.12345" }, { accountId: "admin", role: "admin" }), error => error.code === "PI_SANDBOX_UNAVAILABLE");
  assert.equal(service.usage.records().length, 0);
  assert.deepEqual(Object.keys(sandboxEnvironment("/tmp/work")).sort(), ["HOME", "LANG", "LC_ALL", "NO_COLOR", "PATH", "TMPDIR"]);
  await assert.rejects(sandboxArgs({ executable: "/usr/bin/node", readable: ["/"] }));
});

test("Kernel sandbox denies host reads, writes, deletes, traversal, process signaling and network in PDF mode", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "paperlib-sandbox-test-"));
  const executable = await fs.realpath(process.execPath);
  try {
    const sandbox = path.join(dir, "sandbox");
    await exec("cc", ["-O2", "-Wall", "-Wextra", "-Werror", path.join(root, "src/pi-sandbox.c"), "-o", sandbox]);
    await assertPiSandbox({ piSandboxCommand: sandbox });
    const secret = path.join(dir, "secret.txt"), workdir = path.join(dir, "work");
    await fs.writeFile(secret, "sentinel"); await fs.mkdir(workdir, { mode: 0o700 });
    await fs.symlink(secret, path.join(workdir, "escape"));
    const args = await sandboxArgs({ executable, writable: [workdir], offline: true });
    // Host files that exist on every checkout (package.json is tracked; data/settings.json is not), plus this
    // machine's Pi credentials when present: each read must be refused, not merely missing.
    const piAuth = path.join(os.homedir(), ".pi/agent/auth.json");
    const hostFiles = [secret, path.join(root, "package.json"), ...(await fs.stat(piAuth).then(() => [piAuth], () => [])), "escape", "../secret.txt"];
    const script = `const fs=require('fs'),net=require('net'),cp=require('child_process');
      for(const f of ${JSON.stringify(hostFiles)}) {
        try {fs.readFileSync(f);throw Error('host read allowed')}catch(e){if(e.code!=='EACCES')throw e}
      }
      for(const op of [()=>fs.writeFileSync(${JSON.stringify(secret)},'changed'),()=>fs.unlinkSync(${JSON.stringify(secret)}),()=>fs.truncateSync(${JSON.stringify(secret)},0),()=>process.kill(${process.pid},'SIGCONT')]) {
        try{op();throw Error('host modification allowed')}catch(e){if(!['EACCES','EPERM'].includes(e.code))throw e}
      }
      fs.writeFileSync('scratch','allowed');
      if(!['EPERM','EACCES'].includes(cp.spawnSync(process.execPath,['-e','process.exit(0)']).error?.code))throw Error('subprocess allowed');
      const sock=net.connect({host:'127.0.0.1',port:3210});sock.on('error',e=>{if(!['EACCES','EPERM'].includes(e.code))throw e;console.log('denied')});`;
    const result = await exec(sandbox, [...args, executable, "-e", script], { cwd: workdir, env: sandboxEnvironment(workdir), timeout: 10000 });
    assert.match(result.stdout, /denied/); assert.equal(await fs.readFile(secret, "utf8"), "sentinel");
    // Exercise the production worker path using an SDK test double, not a paid model.
    const sdkDir = path.join(dir, "sdk/dist"); await fs.mkdir(sdkDir, { recursive: true });
    const sdkPath = path.join(sdkDir, "index.mjs");
    await fs.writeFile(sdkPath, `import fs from 'node:fs';
      export class SettingsManager {static inMemory(){return {}}}
      export class SessionManager {static inMemory(){return {}}}
      export class DefaultResourceLoader {async reload(){}}
      export class ModelRuntime {static async create(){return {getModel:()=>({provider:'openai-codex',id:'gpt-6-luna'})}}}
      export async function createAgentSession(options){
        if(options.noTools!=='all'||options.tools.length)throw Error('tools enabled');
        try{fs.readFileSync(${JSON.stringify(secret)});throw Error('host visible')}catch(e){if(e.code!=='EACCES')throw e}
        if(process.env.PAPERLIB_PASSWORD||process.env.NODE_OPTIONS)throw Error('env leaked');
        return {session:{model:{provider:'openai-codex',id:'gpt-6-luna'},prompt:async()=>{},messages:[{role:'assistant',content:[{type:'text',text:'OK'}]}],dispose(){}}};
      }`);
    const agent = path.join(dir, "agent"), data = path.join(dir, "data");
    await fs.mkdir(agent); await fs.mkdir(data);
    await fs.writeFile(path.join(agent, "auth.json"), JSON.stringify({ "openai-codex": { type: "api_key", key: "test-only" }, unrelated: { key: "must-not-copy" } }));
    const answer = await runPiWorker({ prompt: "Test", config: { dataDir: data, piAgentDir: agent, piProvider: "openai-codex", piNodeCommand: executable, piSdkPath: sdkPath, piSandboxCommand: sandbox, piTimeoutMs: 10000 }, signal: new AbortController().signal });
    assert.equal(answer.answer, "OK"); assert.deepEqual(await fs.readdir(data), []);
    assert.equal(JSON.parse(await fs.readFile(path.join(agent, "auth.json"), "utf8")).unrelated.key, "must-not-copy");
    await assert.rejects(runPiWorker({ prompt: "Test", config: { dataDir: data, piAgentDir: agent, piProvider: "openai-codex", piNodeCommand: executable, piSdkPath: "/nonexistent/sdk", piSandboxCommand: sandbox, piTimeoutMs: 10000 }, signal: new AbortController().signal }));
    assert.deepEqual(await fs.readdir(data), []);
    const initialAuth = JSON.stringify({ "openai-codex": { type: "oauth", access: "old", refresh: "old", expires: 1, accountId: "test-account" } });
    await fs.writeFile(path.join(agent, "auth.json"), initialAuth);
    const sdkText = await fs.readFile(sdkPath, "utf8");
    await fs.writeFile(sdkPath, sdkText.replace("async create(){", "async create(options){fs.writeFileSync(options.authPath,JSON.stringify({'openai-codex':{type:'oauth',access:'new',refresh:'new',expires:9999999999999,accountId:'test-account',unexpected:'must-not-propagate'}}));"));
    const oauthConfig = { dataDir: data, piAgentDir: agent, piProvider: "openai-codex", piNodeCommand: executable, piSdkPath: sdkPath, piSandboxCommand: sandbox, piTimeoutMs: 10000 };
    await runPiWorker({ prompt: "Test", config: oauthConfig, signal: new AbortController().signal });
    assert.equal(await fs.readFile(path.join(agent, "auth.json"), "utf8"), initialAuth);
    const saved = JSON.parse(await fs.readFile(path.join(data, "pi-auth.json"), "utf8"));
    assert.equal(saved.credential.refresh, "new"); assert.equal(Object.hasOwn(saved.credential, "unexpected"), false);
    assert.equal((await fs.stat(path.join(data, "pi-auth.json"))).mode & 0o777, 0o600);
    assert.deepEqual(await fs.readdir(data), ["pi-auth.json"]);
    // Real Poppler runs with the same offline file allowlist.
    const pdf = path.join(dir, "paper.pdf");
    await fs.writeFile(pdf, "%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R>>endobj\n4 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\n5 0 obj<</Length 41>>stream\nBT /F1 12 Tf 50 250 Td (Evidence) Tj ET\nendstream\nendobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
    assert.match(await extractPdf(pdf, new AbortController().signal, { piSandboxCommand: sandbox }), /Evidence/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

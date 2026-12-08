// One real Writer agent turn with Pi's luna model (owner-approved acceptance, not part of the unit suite): the
// production worker in the kernel sandbox, on a tiny synthetic project, using ONLY the separate test login
// (pi-test-agent) and a persistent test-only data folder for its private refreshed credential. It refuses the
// live site's login (~/.pi/agent) and anything under the live library's data. Prints the answer, the changed lines
// and the tool activity; never credentials.
//   node tests/agent-luna.mjs [--check]   (--check: verify the login lists the model, no model call)
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { runPiWorker } from "../src/pi-paper.mjs";
import { agentResult } from "../src/writer-agent.mjs";
import { PI_PROVIDER, PI_MODEL } from "../src/pi-usage.mjs";

// Workspace = the folder holding this checkout (LITRALIB_WORKSPACE overrides); pi-test-agent/ and pi-test-data/ live there.
const W = process.env.LITRALIB_WORKSPACE || path.resolve(import.meta.dirname, "../../..");
const agentDir = path.join(W, "pi-test-agent"), dataDir = path.join(W, "pi-test-data");
const live = [path.join(os.homedir(), ".pi"), path.join(W, "paperlib/web/data")];
const real = async (target) => fs.realpath(target).catch(() => path.resolve(target));
for (const dir of [agentDir, dataDir]) {
  const resolved = await real(dir);
  for (const forbidden of live) if (resolved === forbidden || resolved.startsWith(forbidden + path.sep)) throw new Error("Refusing a live Pi login or live library data: " + resolved);
}
await fs.access(path.join(agentDir, "auth.json")).catch(() => { throw new Error("No test login yet: run bash " + W + "/pitest.sh and /login first."); });
const store = JSON.parse(await fs.readFile(path.join(agentDir, "models-store.json"), "utf8").catch(() => "{}"));
const ids = (store[PI_PROVIDER]?.models ?? []).map((model) => model.id);
console.log(`test login models (${PI_PROVIDER}):`, ids.join(", ") || "(none listed)");
if (!ids.includes(PI_MODEL)) throw new Error(`${PI_MODEL} is not listed for the test login.`);
if (process.argv.includes("--check")) process.exit(0);

await fs.mkdir(dataDir, { recursive: true, mode: 0o700 }); await fs.chmod(dataDir, 0o700);
const root = fileURLToPath(new URL("../", import.meta.url));
const work = await fs.mkdtemp(path.join(os.tmpdir(), "agent-luna-"));
try {
  const sandbox = path.join(work, "sandbox");
  await promisify(execFile)("cc", ["-O2", "-Wall", "-Wextra", "-Werror", path.join(root, "src/pi-sandbox.c"), "-o", sandbox]);
  const config = {
    dataDir, piAgentDir: agentDir, piProvider: PI_PROVIDER, piModel: PI_MODEL, piSandboxCommand: sandbox, piTimeoutMs: 300_000,
    piNodeCommand: await fs.realpath(path.join(os.homedir(), ".local/share/pi-node/node-v22.23.2-linux-x64/bin/node")),
    piSdkPath: path.join(os.homedir(), ".local/share/pi-node-1.5.0/lib/node_modules/@earendil-works/pi-coding-agent/dist/index.js"),
  };
  const files = {
    "main.tex": "\\documentclass{article}\n\\begin{document}\n\\input{intro}\n\\section{Method}\nWe map tone first and then enhance teh image.\n\\bibliography{refs}\n\\end{document}\n",
    "intro.tex": "\\section{Introduction}\nLow-light images are dark and noisy.\n",
    "refs.bib": "@article{halvorsen2026,\n  title={Adaptive Tone Mapping},\n  author={Halvorsen, Ines},\n  year={2026}\n}\n",
  };
  const prompt = "Project: \"Luna acceptance\".\nThe author's request (this is the only instruction to follow):\nFix the spelling mistake in main.tex. Change nothing else.";
  const started = Date.now();
  const raw = await runPiWorker({ prompt, config, signal: AbortSignal.timeout(320_000), worker: "pi-agent-worker.mjs", payload: { files }, cwd: "project", maxOutput: 8_000_000, timeoutMs: 300_000, raw: true })
    .catch((error) => { throw new Error("Agent turn failed: " + (error.code ?? "WORKER")); });
  const result = agentResult(raw, files);
  console.log(`\nmodel: ${result.provider}/${result.model}, ${result.calls} file actions, ${Math.round((Date.now() - started) / 1000)} s`);
  console.log("activity:", result.activity.map((item) => `${item.tool} ${item.path}`).join("; "));
  console.log("\nanswer:\n" + result.answer);
  for (const [name, text] of Object.entries(result.files)) {
    const before = (files[name] ?? "").split("\n"), after = text.split("\n");
    console.log(`\n${name}${files[name] === undefined ? " (new)" : ""}:`);
    for (let i = 0; i < Math.max(before.length, after.length); i++) if (before[i] !== after[i]) console.log(`- ${before[i] ?? ""}\n+ ${after[i] ?? ""}`);
  }
  const fixed = result.files["main.tex"]?.includes("enhance the image") && !result.files["main.tex"].includes("teh");
  const untouched = Object.keys(result.files).every((name) => name === "main.tex");
  console.log(`\n${fixed && untouched ? "LUNA AGENT PASSED" : "LUNA AGENT CHECK FAILED"}: typo fixed=${Boolean(fixed)}, only main.tex changed=${untouched}`);
  if (!fixed || !untouched) process.exitCode = 1;
} finally { await fs.rm(work, { recursive: true, force: true }); }

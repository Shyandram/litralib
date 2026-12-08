// Owner-approved live acceptance (NOT part of the unit suite): regenerate the TEASR talk deck with Claude Sonnet 5.5
// on a COPY of the live library, so the live library is never touched.
//   node tests/slides-teasr-acceptance.mjs --check   (everything up to choosing the model; no Pi call, copy deleted)
//   node tests/slides-teasr-acceptance.mjs           (one real Pi call; saves the PDF and manifest, prints the front slides)
// Safety: the copy lives under $CLAUDE_JOB_DIR/tmp/accept and is refused if it would sit inside the live data, the live
// papers folder, the live checkout or ~/.pi. The server runs in this process on 127.0.0.1 (free port), with no
// full-text indexing and no weekly schedule, and the copy is deleted in a finally (it holds credentials).
// Never prints credentials, tokens, cookies, passwords or environment values; only variable names.
import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createPaperlibServer } from "../src/server.mjs";
import { paperFingerprint } from "../src/pi-paper.mjs";

const PAPER_ID = "24ab297d-f036-47ab-aeaa-6934221ed822";
const SONNET_MODEL = "claude-sonnet-5-5";
// The live checkout this acceptance run must never write to (LITRALIB_LIVE_ROOT overrides).
const LIVE_ROOT = process.env.LITRALIB_LIVE_ROOT || path.resolve(import.meta.dirname, "../../../paperlib");
const LIVE_UNIT = "paperlib-web";
const TIMEOUT_MS = 15 * 60 * 1000;
const checkOnly = process.argv.includes("--check");
const say = (...parts) => console.log(...parts);

// Resolve symlinks through the nearest existing parent, so a not-yet-created folder is judged where it would really land.
const real = async (target) => {
  const resolved = path.resolve(target), missing = [];
  let at = resolved;
  for (;;) {
    try { return path.join(await fs.realpath(at), ...missing.reverse()); }
    catch { const parent = path.dirname(at); if (parent === at) return resolved; missing.push(path.basename(at)); at = parent; }
  }
};
const inside = (child, parent) => child === parent || child.startsWith(parent + path.sep);

// "A=b C='d e'" -> Map. Values are kept in memory only.
function splitEnvironment(text) {
  const out = []; let current = "", quote = "";
  for (const char of text.trim()) {
    if (quote) { if (char === quote) quote = ""; else current += char; }
    else if (char === '"' || char === "'") quote = char;
    else if (/\s/.test(char)) { if (current) out.push(current); current = ""; }
    else current += char;
  }
  if (current) out.push(current);
  return out;
}
function readLiveEnvironment(envFileText, unitText) {
  const env = new Map();
  for (const line of envFileText.split("\n")) {
    const match = line.match(/^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)=(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if (/^(["']).*\1$/.test(value)) value = value.slice(1, -1);
    env.set(match[1], value);
  }
  for (const item of splitEnvironment(unitText)) { const at = item.indexOf("="); if (at > 0) env.set(item.slice(0, at), item.slice(at + 1)); }
  return env;
}

const jobDir = process.env.CLAUDE_JOB_DIR || path.join(os.tmpdir(), "slides-teasr-acceptance");
const copyRoot = path.resolve(jobDir, "tmp/accept");
const outRoot = path.resolve(jobDir, "tmp/accept-out");

const envFileText = await fs.readFile(path.join(LIVE_ROOT, "web/.env"), "utf8").catch(() => "");
const unitText = await promisify(execFile)("systemctl", ["--user", "show", LIVE_UNIT, "-p", "Environment", "--value"]).then((result) => result.stdout).catch(() => "");
const live = readLiveEnvironment(envFileText, unitText);
const liveData = await real(live.get("PAPERLIB_DATA_DIR") || path.join(LIVE_ROOT, "web/data"));
const livePapers = await real(live.get("PAPERLIB_PAPERS_DIR") || path.join(liveData, "pdfs"));
say("live environment variables read:", [...live.keys()].sort().join(", "));

// The copy must not be, contain or sit inside anything live (checked on resolved paths, before anything is created).
const target = await real(copyRoot), targetOut = await real(outRoot);
const protectedPaths = [liveData, livePapers, await real(path.join(os.homedir(), ".pi")), await real(LIVE_ROOT)];
for (const forbidden of protectedPaths) {
  for (const candidate of [target, targetOut]) if (inside(candidate, forbidden) || inside(forbidden, candidate)) throw new Error("Refusing to use a folder that overlaps live data, papers, the live checkout or ~/.pi: " + candidate);
}

// The copy holds credentials: an interrupt or termination removes it at once (sync) and exits non-zero.
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => {
  try { fsSync.rmSync(copyRoot, { recursive: true, force: true }); } catch {}
  console.error(`interrupted (${signal}); the throwaway copy was removed`);
  process.exit(130);
});
let application, outcome = 0;
const dataCopy = path.join(copyRoot, "data"), papersCopy = path.join(copyRoot, "papers");
try {
  await fs.rm(copyRoot, { recursive: true, force: true });
  await fs.mkdir(copyRoot, { recursive: true, mode: 0o700 }); await fs.chmod(copyRoot, 0o700);
  // Data keeps pi-auth.json as it is; the nested backups are not needed. The papers folder is copied whole.
  await fs.cp(liveData, dataCopy, { recursive: true, filter: (source) => !inside(source, path.join(liveData, "backups")) });
  if (!inside(livePapers, liveData)) await fs.cp(livePapers, papersCopy, { recursive: true });
  const pdfDir = inside(livePapers, liveData) ? path.join(dataCopy, path.relative(liveData, livePapers)) : papersCopy;
  say("copied the live library to a throwaway folder (removed at the end)");

  // The live unit's environment, with the data and papers folders pointed at the copy and everything that could reach
  // a public address, the Writer or another live service switched off. PAPERLIB_PI_AGENT_DIR (if set) stays the live one.
  for (const [name, value] of live) process.env[name] = value;
  Object.assign(process.env, {
    PAPERLIB_DATA_DIR: dataCopy, PAPERLIB_PAPERS_DIR: pdfDir, PAPERLIB_HOST: "127.0.0.1", PAPERLIB_PORT: "0",
    PAPERLIB_PASSWORD: "", PAPERLIB_PASSWORD_HASH: "", PAPERLIB_SESSION_SECRET: crypto.randomBytes(32).toString("hex"), PAPERLIB_COOKIE_SECURE: "0",
    PAPERLIB_PUBLIC_ORIGIN: "", PAPERLIB_WRITING_URL: "", PAPERLIB_WRITING_ORIGIN: "", PAPERLIB_WRITER_PRIVATE_URL: "", PAPERLIB_WRITER_SOURCE_DIR: "",
    PAPERLIB_WRITER_SSO_SECRET: "", PAPERLIB_ARXIV_GATE_DIR: "",
  });
  if (!live.get("PAPERLIB_PI_SANDBOX_COMMAND")) process.env.PAPERLIB_PI_SANDBOX_COMMAND = path.join(LIVE_ROOT, "web/bin/pi-sandbox");

  // createPaperlibServer starts no background work by itself: full-text indexing and the weekly schedule are opt-in
  // (startServer() turns them on) and are left off here, so no model call can start except the one requested below.
  application = await createPaperlibServer({ fulltext: false, weekly: {}, host: "127.0.0.1", port: 0, dataDir: dataCopy, pdfDir, cookieSecure: false, publicOrigin: "", sessionSecret: crypto.randomBytes(32).toString("hex"), password: "", passwordHash: "" });
  await new Promise((resolve, reject) => { application.server.once("error", reject); application.server.listen(0, "127.0.0.1", resolve); });
  const base = "http://127.0.0.1:" + application.server.address().port;
  say("server on 127.0.0.1 (free port); background work: none (no full-text indexer, no weekly schedule)");

  const username = "accept-" + crypto.randomBytes(4).toString("hex"), password = crypto.randomBytes(18).toString("base64url");
  await application.settingsStore.createAccount({ username, role: "editor-pro", displayName: "Acceptance", password });
  let cookie = "";
  const api = async (method, route, body, { raw = false } = {}) => {
    const response = await fetch(base + route, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}), ...(method === "GET" ? {} : { origin: base }) }, body: body ? JSON.stringify(body) : undefined });
    const set = response.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    if (raw) return response;
    const json = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`${method} ${route} -> ${response.status} ${json?.error?.code ?? json?.code ?? ""} ${json?.error?.message ?? json?.message ?? ""}`.trim());
    return json.data ?? json;
  };
  await api("POST", "/api/session", { username, password });
  say("signed in as a throwaway account");

  const usage = await api("GET", "/api/pi/usage");
  const choices = usage.modelChoices ?? [];
  say("model choices:", choices.map((item) => `${item.id}${item.available ? "" : " (unavailable)"}`).join(", ") || "(none)");
  const choice = choices.find((item) => item.model === SONNET_MODEL);
  if (!choice) throw new Error(`No ${SONNET_MODEL} (Claude Sonnet 5.5) choice is offered; no Pi call was made. Check the Anthropic API key and Pi catalog.`);
  if (!choice.available) throw new Error(`Claude Sonnet 5.5 is listed but unavailable: ${choice.reason || "unknown reason"}`);
  say(`chosen model: id=${choice.id} name=${choice.name} model=${choice.model} provider=${choice.provider}`);

  // Prove, without starting a generation, that state-changing calls pass the server's same-origin check: a POST for a paper that
  // does not exist must be answered 404 (after the origin check), never 403 ORIGIN_REQUIRED.
  const probe = await api("POST", "/api/papers/00000000-0000-0000-0000-000000000000/generated-slides", { modelChoice: choice.id }, { raw: true });
  if (probe.status !== 404) throw new Error(`Origin probe expected 404 for a missing paper, got ${probe.status}.`);
  say("origin check: state-changing calls are accepted (probe for a missing paper answered 404)");

  const paper = application.store.get(PAPER_ID);
  if (!paper) throw new Error("The TEASR paper is not in the library copy.");
  say("paper:", paper.title);
  let before = await api("GET", `/api/papers/${PAPER_ID}/generated-slides`);
  say(`insights present: ${!before.requiresInsights}, insights current: ${!before.insightsStale}, can generate: ${before.canGenerate}`);
  if (!before.requiresInsights && before.insightsStale) {
    // Slides refuse outdated insights (the owner attached the talk slides after they were saved). In the COPY ONLY, mark the
    // saved insights as current for this paper's present metadata (no model call); the live library is not changed.
    application.paperAssistant.data.sessions[PAPER_ID].pi.summary.fingerprint = paperFingerprint(paper);
    before = await api("GET", `/api/papers/${PAPER_ID}/generated-slides`);
    say(`the copy's saved insights were outdated and are now marked current in the copy only: insights current: ${!before.insightsStale}`);
  }

  if (checkOnly) { say("check passed: no Pi call was made"); }
  else {
    if (before.requiresInsights || before.insightsStale) throw new Error("Saved insights for the paper are missing or outdated; slides cannot start.");
    const started = Date.now();
    let job = await api("POST", `/api/papers/${PAPER_ID}/generated-slides`, { modelChoice: choice.id });
    say("generation started");
    while (["queued", "running"].includes(job.status)) {
      if (Date.now() - started > TIMEOUT_MS) { const cancelled = await api("DELETE", `/api/slides/jobs/${job.id}`).then((result) => "status " + result.status, (error) => "failed: " + error.message); say("cancel on timeout:", cancelled); throw new Error("Timed out after 15 minutes."); }
      await new Promise((resolve) => setTimeout(resolve, 5000));
      job = await api("GET", `/api/slides/jobs/${job.id}`);
    }
    say(`job ${job.status} after ${Math.round((Date.now() - started) / 1000)} s${job.error ? ": " + job.error : ""}`);
    if (job.status !== "completed") { outcome = 1; throw new Error("Slides generation did not complete."); }

    const manifest = application.paperAssistant.data.sessions[PAPER_ID].pi.generatedSlides;
    const outDir = path.join(outRoot, "run-" + new Date().toISOString().replace(/[:.]/g, "-"));
    await fs.mkdir(outDir, { recursive: true });
    const pdf = await api("GET", `/api/papers/${PAPER_ID}/generated-slides/pdf`, undefined, { raw: true });
    if (!pdf.ok) throw new Error("Could not read the generated PDF: " + pdf.status);
    await fs.writeFile(path.join(outDir, "teasr-slides.pdf"), Buffer.from(await pdf.arrayBuffer()));
    await fs.writeFile(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
    say("saved PDF and manifest to", outDir);

    const content = manifest.plan.filter((slide) => slide.kind !== "cover");
    say(`\ncontent slides: ${content.length}`);
    content.forEach((slide, index) => say(`${index + 1}. [${slide.kind}${slide.role ? "/" + slide.role : ""}] ${slide.title}`));
    const headline = content.find((slide) => slide.role === "headline" && slide.table) ?? content.find((slide) => slide.table);
    if (headline) {
      say("\nheadline table columns:", headline.table.columns.join(" | "));
      for (const row of headline.table.rows) say(`${row.self ? "* " : "  "}${row.cells.join(" | ")}`);
    } else say("\nno headline table in the plan");
    // The pinned figure sits on the headline slide, or on the headline-figure slide when the evidence split onto two.
    const carrier = content.find((slide) => ["headline", "headline-figure"].includes(slide.role) && Number.isInteger(slide.figureIndex));
    const figure = carrier ? manifest.figures[carrier.figureIndex] : null;
    say("pinned figure:", figure ? `${figure.label} (page ${figure.page}) on the ${carrier.role} slide` : "(none)");
  }
} catch (error) {
  outcome = 1;
  console.error("FAILED:", error.message);
} finally {
  // A running job can keep close() waiting: give it 30 s, then remove the copy regardless.
  let timer;
  await Promise.race([
    Promise.resolve(application?.close()).catch((error) => console.error("server close:", error.message)),
    new Promise((resolve) => { timer = setTimeout(() => { console.error("server close timed out after 30 s; removing the copy anyway"); resolve(); }, 30_000); }),
  ]);
  clearTimeout(timer);
  try { await fs.rm(copyRoot, { recursive: true, force: true }); }
  catch (error) { outcome = 1; console.error("COULD NOT REMOVE THE COPY (holds credentials):", copyRoot, error.message); }
  say("server stopped and the throwaway copy deleted");
}
process.exit(outcome);

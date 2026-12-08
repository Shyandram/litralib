// Writer project templates (see docs/superpowers/specs/2026-11-10-writer-project-templates-design.md in the Writer
// integration): venue kits bundled in web/templates/<id>/ (template.json + the kit's own files and license) and zips
// the Admin uploads (stored under <data>/writer-templates/, described by a manifest in settings). One list for the
// Writing page and for Writer; hidden templates are the Admin's only. Writer always pulls the zip itself.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readZip, writeZip, projectPaths, guessMain, ignoredPath } from "./zip.mjs";

export const TEMPLATE_LIMIT_BYTES = 50 * 1024 * 1024;
const IMPORT_MAX_FILES = 2000, IMPORT_MAX_BYTES = 300 * 1024 * 1024; // Overleaf: maxEntitiesPerProject, maxUploadSize * 6
export const COMPILERS = ["pdflatex", "xelatex", "lualatex", "latex"];
export const TEMPLATE_ID = /^(kit-[a-z0-9-]{1,40}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/;
const UPLOAD_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const TEX = /\.(tex|rtex|rnw)$/i;

export class TemplateError extends Error {
  constructor(status, message, code = "WRITER_TEMPLATE_INVALID") { super(message); this.status = status; this.code = code; }
}
const gone = () => new TemplateError(404, "That template is no longer available.", "WRITER_TEMPLATE_GONE");
const text = (value, max) => (typeof value === "string" ? value.replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");

// The Admin rows kept in settings; anything malformed is dropped.
export function normalizeWriterTemplates(input) {
  if (!Array.isArray(input)) return [];
  const seen = new Set();
  return input.filter((row) => row && UPLOAD_ID.test(String(row.id)) && !seen.has(row.id) && seen.add(row.id)).slice(0, 200).map((row) => {
    const texFiles = (Array.isArray(row.texFiles) ? row.texFiles : []).filter((name) => typeof name === "string" && name && name.length <= 500).slice(0, 2000);
    return {
      id: row.id, name: text(row.name, 120) || "Uploaded template", description: text(row.description, 500),
      main: texFiles.includes(row.main) ? row.main : "", compiler: COMPILERS.includes(row.compiler) ? row.compiler : "pdflatex",
      size: Number.isSafeInteger(row.size) && row.size >= 0 ? row.size : 0,
      uploadedAt: typeof row.uploadedAt === "string" && !Number.isNaN(Date.parse(row.uploadedAt)) ? row.uploadedAt : new Date(0).toISOString(),
      hidden: row.hidden !== false, texFiles,
    };
  });
}

async function walk(dir, prefix = "") {
  const out = [];
  for (const entry of (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const name = prefix + entry.name;
    if (entry.isDirectory()) out.push(...await walk(path.join(dir, entry.name), name + "/"));
    else if (entry.isFile()) out.push(name);
  }
  return out;
}

export class WriterTemplates {
  constructor({ settingsStore, dataDir, kitsDir = fileURLToPath(new URL("../templates/", import.meta.url)) }) {
    this.settingsStore = settingsStore;
    this.dir = path.join(dataDir, "writer-templates");
    this.kitsDir = kitsDir;
    this.kitCache = null;
  }

  // Bundled kits, read once: a kit needs a valid template.json, its license file and its main document.
  async kits() {
    if (this.kitCache) return this.kitCache;
    const kits = [];
    for (const entry of await fs.readdir(this.kitsDir, { withFileTypes: true }).catch(() => [])) {
      if (!entry.isDirectory()) continue;
      const folder = path.join(this.kitsDir, entry.name);
      try {
        const meta = JSON.parse(await fs.readFile(path.join(folder, "template.json"), "utf8"));
        const files = (await walk(folder)).filter((name) => name !== "template.json");
        const license = meta.license ?? {};
        if (meta.id !== entry.name || !/^kit-[a-z0-9-]{1,40}$/.test(meta.id) || !files.includes(meta.main) || !files.includes(license.file) || !/^https:\/\//.test(String(license.source))) continue;
        let size = 0;
        for (const name of files) size += (await fs.stat(path.join(folder, name))).size;
        kits.push({
          id: meta.id, kind: "kit", name: text(meta.name, 120), description: text(meta.description, 500), venue: text(meta.venue, 80), version: text(meta.version, 40),
          main: meta.main, compiler: COMPILERS.includes(meta.compiler) ? meta.compiler : "pdflatex", size, hidden: false,
          license: { name: text(license.name, 120), url: String(license.source).slice(0, 500) }, folder, files,
        });
      } catch { /* not a kit */ }
    }
    this.kitCache = kits.sort((a, b) => a.name.localeCompare(b.name));
    return this.kitCache;
  }

  rows() { return this.settingsStore.data.writerTemplates ?? []; }
  publicKit({ folder, files, ...kit }) { return { ...kit }; }
  publicRow({ texFiles, uploadedAt, ...row }, admin) { return { ...row, kind: "admin", ...(admin ? { texFiles, uploadedAt } : {}) }; }

  async list({ admin = false } = {}) {
    const uploads = this.rows().filter((row) => admin || !row.hidden).sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
    return [...(await this.kits()).map((kit) => this.publicKit(kit)), ...uploads.map((row) => this.publicRow(row, admin))];
  }

  async zip(id, { admin = false } = {}) {
    if (!TEMPLATE_ID.test(String(id))) throw gone();
    const kit = (await this.kits()).find((item) => item.id === id);
    if (kit) return { bytes: writeZip(await Promise.all(kit.files.map(async (name) => ({ name, data: await fs.readFile(path.join(kit.folder, name)) })))), main: kit.main, compiler: kit.compiler };
    const row = this.rows().find((item) => item.id === id);
    if (!row || (row.hidden && !admin)) throw gone();
    const bytes = await fs.readFile(path.join(this.dir, row.id + ".zip")).catch(() => { throw gone(); });
    return { bytes, main: row.main, compiler: row.compiler };
  }

  async save(rows) { return this.settingsStore.setWriterTemplates(rows); }

  async upload(buffer, { name = "" } = {}) {
    if (!Buffer.isBuffer(buffer) || buffer.length > TEMPLATE_LIMIT_BYTES) throw new TemplateError(413, "A template zip may be at most 50 MB.", "WRITER_TEMPLATE_TOO_LARGE");
    let entries;
    try { entries = readZip(buffer); } catch { throw new TemplateError(400, "That file is not a zip archive LitraLib can read."); }
    const { strip, paths } = projectPaths(entries.map((entry) => entry.name));
    const texFiles = paths.filter((name) => TEX.test(name)).sort();
    if (!texFiles.length) throw new TemplateError(400, "The zip has no .tex file.");
    // Overleaf's own import limits, checked here so a template that is offered can always be imported.
    const kept = entries.filter((entry) => !ignoredPath(entry.name));
    if (kept.length > IMPORT_MAX_FILES) throw new TemplateError(400, "The zip has more than 2,000 files. Writer cannot import it.");
    if (kept.reduce((sum, entry) => sum + entry.size, 0) > IMPORT_MAX_BYTES) throw new TemplateError(400, "The zip unpacks to more than 300 MB. Writer cannot import it.");
    let main;
    try {
      // Every file is unpacked once (one at a time, nothing kept) so a damaged entry is refused now, not at each create.
      for (const entry of kept) entry.data();
      main = guessMain(kept.filter((entry) => entry.name.startsWith(strip) && TEX.test(entry.name))
        .map((entry) => ({ path: entry.name.slice(strip.length), size: entry.size, text: () => (entry.size <= 5 * 1024 * 1024 ? entry.data().subarray(0, 200_000).toString("utf8") : "") })));
    } catch { throw new TemplateError(400, "That file is not a zip archive LitraLib can read."); }
    const id = crypto.randomUUID();
    const row = { id, name: text(String(name).replace(/\.zip$/i, ""), 120) || "Uploaded template", description: "", main, compiler: "pdflatex", size: buffer.length, uploadedAt: new Date().toISOString(), hidden: true, texFiles };
    await fs.mkdir(this.dir, { recursive: true });
    const file = path.join(this.dir, id + ".zip"), temp = file + ".part";
    await fs.writeFile(temp, buffer, { mode: 0o600 });
    await fs.rename(temp, file);
    try { await this.save([...this.rows(), row]); } catch (error) { await fs.rm(file, { force: true }); throw error; }
    return this.publicRow(this.rows().find((item) => item.id === id), true);
  }

  async update(id, change = {}) {
    if ((await this.kits()).some((kit) => kit.id === id)) throw new TemplateError(403, "Bundled kits cannot be changed.", "WRITER_TEMPLATE_READONLY");
    const row = this.rows().find((item) => item.id === id);
    if (!row) throw gone();
    const next = { ...row };
    if (change.name !== undefined) { next.name = text(change.name, 120); if (!next.name) throw new TemplateError(400, "Name the template."); }
    if (change.description !== undefined) { if (typeof change.description !== "string" || change.description.length > 500) throw new TemplateError(400, "The description may be at most 500 characters."); next.description = text(change.description, 500); }
    if (change.main !== undefined) { if (!row.texFiles.includes(change.main)) throw new TemplateError(400, "Choose the main document from the zip's .tex files."); next.main = change.main; }
    if (change.compiler !== undefined) { if (!COMPILERS.includes(change.compiler)) throw new TemplateError(400, "Choose pdfLaTeX, XeLaTeX, LuaLaTeX or LaTeX."); next.compiler = change.compiler; }
    if (change.hidden !== undefined) { if (typeof change.hidden !== "boolean") throw new TemplateError(400, "Choose whether writers see this template."); next.hidden = change.hidden; }
    await this.save(this.rows().map((item) => (item.id === id ? next : item)));
    return this.publicRow(this.rows().find((item) => item.id === id), true);
  }

  async remove(id) {
    if ((await this.kits()).some((kit) => kit.id === id)) throw new TemplateError(403, "Bundled kits cannot be changed.", "WRITER_TEMPLATE_READONLY");
    if (!this.rows().some((item) => item.id === id)) throw gone();
    await this.save(this.rows().filter((item) => item.id !== id));
    await fs.rm(path.join(this.dir, id + ".zip"), { force: true });
  }
}

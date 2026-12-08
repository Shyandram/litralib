// The Writer agent's project, in memory. Pi's file tools (read, edit, write, ls) run on these operations instead of the
// disk: only paths under the project root answer, nothing outside it can be read or written, LitraLib's notes under
// .litralib/ are read-only, bibliography files are read-only unless the job allows fixing them (never adding: Writer
// enforces that), new files may only be text the author can review, and every call is counted so one turn's work stays
// bounded. Nothing here touches the real filesystem.
import path from "node:path";

export const AGENT_LIMITS = Object.freeze({ files: 300, fileChars: 400_000, totalChars: 1_200_000, calls: 80 });
const CREATABLE = /\.(tex|md)$/i;
const READ_ONLY = /\.bib$/i;
const SAFE_NAME = /^[^\0\\]+$/;
// LitraLib's read-only notes for the turn (outline, compile messages, cited papers): readable, never writable.
export const isVirtualPath = key => key === ".litralib" || String(key).startsWith(".litralib/");

export class AgentFileError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// Project paths as Writer sends them: relative, forward slashes, no "." or ".." parts.
export function normalProjectPath(value) {
  if (typeof value !== "string" || !value || value.length > 500 || !SAFE_NAME.test(value) || value.startsWith("/")) return null;
  const parts = value.split("/");
  if (parts.some(part => !part || part === "." || part === "..")) return null;
  return parts.join("/");
}

export function createProjectFiles({ root, files, limits = AGENT_LIMITS, editBib = false }) {
  if (!path.isAbsolute(root)) throw new Error("The agent project root must be absolute.");
  const base = path.resolve(root);
  const original = new Map(), current = new Map();
  let total = 0;
  for (const [name, text] of Object.entries(files ?? {})) {
    const key = normalProjectPath(name);
    if (!key || typeof text !== "string" || text.length > limits.fileChars) throw new AgentFileError("INPUT", "A project file is not usable by the agent.");
    total += text.length;
    original.set(key, text); current.set(key, text);
  }
  if (original.size > limits.files || total > limits.totalChars) throw new AgentFileError("INPUT", "The project is too large for the agent.");
  const activity = [];
  let calls = 0;

  const count = (tool, file) => {
    calls += 1;
    if (calls > limits.calls) throw new AgentFileError("TOOL_LIMIT", "The agent used its file actions for this turn.");
    activity.push({ tool, path: file });
  };
  // An absolute path from a tool, as a project path; anything outside the root is refused.
  const relative = (absolute) => {
    const resolved = path.resolve(String(absolute));
    if (resolved === base) return "";
    if (!resolved.startsWith(base + path.sep)) throw new AgentFileError("OUTSIDE", "Only files in this project can be used.");
    const key = normalProjectPath(resolved.slice(base.length + 1).split(path.sep).join("/"));
    if (!key) throw new AgentFileError("OUTSIDE", "Only files in this project can be used.");
    return key;
  };
  const existing = (absolute, tool) => {
    const key = relative(absolute);
    count(tool, key);
    if (!current.has(key)) throw Object.assign(new AgentFileError("MISSING", `No such file in this project: ${key || "."}`), { code: "ENOENT" });
    return key;
  };
  const writable = (absolute, tool) => {
    const key = relative(absolute);
    if (tool) count(tool, key);
    if (!key) throw new AgentFileError("OUTSIDE", "Write to a file, not the project folder.");
    if (isVirtualPath(key)) throw new AgentFileError("READ_ONLY", `${key} is a read-only note from LitraLib; edit the project's own files.`);
    if (!editBib && READ_ONLY.test(key)) throw new AgentFileError("READ_ONLY", `${key} is a bibliography file. Add citations through LitraLib instead of editing it.`);
    if (!current.has(key) && !CREATABLE.test(key)) throw new AgentFileError("TYPE", "New files must be .tex or .md.");
    return key;
  };
  const store = (key, content) => {
    const text = String(content);
    if (text.length > limits.fileChars) throw new AgentFileError("SIZE", "That file would be too large.");
    let sum = 0; for (const [name, value] of current) if (name !== key) sum += value.length;
    if (sum + text.length > limits.totalChars || (!current.has(key) && current.size >= limits.files)) throw new AgentFileError("SIZE", "The project would be too large.");
    current.set(key, text);
  };
  const children = (dir) => {
    const prefix = dir ? dir + "/" : "", names = new Set();
    for (const key of current.keys()) if (key.startsWith(prefix)) names.add(key.slice(prefix.length).split("/")[0]);
    return [...names].sort();
  };
  const isDirectory = (key) => key === "" || [...current.keys()].some(name => name.startsWith(key + "/"));

  const read = {
    access: async (absolute) => { existing(absolute, "read"); },
    readFile: async (absolute) => { const key = relative(absolute); if (!current.has(key)) throw Object.assign(new AgentFileError("MISSING", `No such file in this project: ${key}`), { code: "ENOENT" }); return Buffer.from(current.get(key), "utf8"); },
    detectImageMimeType: async () => null,
  };
  const edit = {
    access: async (absolute) => { const key = writable(absolute, "edit"); if (!current.has(key)) throw Object.assign(new AgentFileError("MISSING", `No such file in this project: ${key}`), { code: "ENOENT" }); },
    readFile: async (absolute) => Buffer.from(current.get(relative(absolute)) ?? "", "utf8"),
    writeFile: async (absolute, content) => { store(writable(absolute, null), content); },
  };
  const write = {
    mkdir: async (absolute) => { relative(absolute); },
    writeFile: async (absolute, content) => { store(writable(absolute, "write"), content); },
  };
  const ls = {
    exists: (absolute) => { try { const key = relative(absolute); return current.has(key) || isDirectory(key); } catch { return false; } },
    stat: (absolute) => { const key = relative(absolute); if (!current.has(key) && !isDirectory(key)) throw Object.assign(new AgentFileError("MISSING", "No such path in this project."), { code: "ENOENT" }); const dir = isDirectory(key) && !current.has(key); return { isDirectory: () => dir }; },
    readdir: (absolute) => { const key = relative(absolute); count("list", key); if (!isDirectory(key)) throw Object.assign(new AgentFileError("MISSING", "No such folder in this project."), { code: "ENOENT" }); return children(key); },
  };

  return {
    operations: { read, edit, write, ls },
    // Files whose text differs from what Writer sent, including new ones.
    changed() { const out = {}; for (const [key, text] of current) if (!isVirtualPath(key) && original.get(key) !== text) out[key] = text; return out; },
    activity: () => activity.slice(0, 200),
    calls: () => calls,
  };
}

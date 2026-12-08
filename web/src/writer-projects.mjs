// Writing projects in LitraLib: the account's Writer projects, "New project", "add this paper" and managing a project
// (rename, copy, archive, trash, delete, leave), answered by Writer's private loopback endpoints
// (POST /internal/litralib/projects[/create|/add-paper|/manage], shared sign-in secret), and Import from Overleaf
// (POST /internal/litralib/git/access[/add], git/import[/state]).
// Writer finds its own user from the account ID and checks project access itself; the library only forwards the
// signed-in account. Links are built here from Writer's configured base, never taken from a response.
import path from "node:path";
import { SKIP_REASONS, goodBranch, readCloneLine } from "../public/writing-import.js";

// What the Writing page may import: an Overleaf address or Overleaf's git clone line. With a Git test root configured
// (the end-to-end fixture only; it cannot reach Overleaf) a file:// address under that root is forwarded as it is;
// Writer accepts such an address only when its own test root is set, which a production profile never allows.
export function importRemote(text, { testRoot = "" } = {}) {
  const read = readCloneLine(text);
  if (read) return { remote: read.remote, branch: read.branch || "", name: read.name || "" };
  if (!testRoot || !path.isAbsolute(testRoot) || typeof text !== "string" || !text.startsWith("file:///") || /[\s\x00-\x1f\x7f]/.test(text)) return null;
  const file = text.slice("file://".length), root = path.resolve(testRoot);
  if (path.resolve(file) !== file || !file.startsWith(root + path.sep)) return null;
  return { remote: text, branch: "", name: "" };
}
const PROJECT = /^[a-f0-9]{24}$/;
const ACCESS = new Set(["owner", "edit", "review", "view"]);
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
// What the Writing page may ask Writer to do with a project; Writer checks who may do each (owner, member, trash first).
const ACTIONS = new Set(["rename", "copy", "archive", "unarchive", "trash", "untrash", "delete", "leave"]);
const NAME_MAX = 150;
// Import from Overleaf: Writer's saved-token IDs and import job IDs, the token's bound, and the skip reasons it names.
const KEY = /^[A-Za-z0-9_-]{1,64}$/;
const JOB = /^[A-Za-z0-9_-]{8,64}$/;
const SECRET_MAX = 512, LABEL_MAX = 60, REMOTE_MAX = 2048;
const UNAVAILABLE = "Writer is unavailable. Try again shortly.";
// A person shown on a row: { name } with some text, else null.
const person = (value) => value && typeof value === "object" && typeof value.name === "string" && value.name.trim() ? { name: value.name.slice(0, 200) } : null;

const TEMPLATE = /^(kit-[a-z0-9-]{1,40}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/;
// At most one start choice, each well-formed; anything else is refused before Writer is asked.
export function startChoice({ template, copyOf } = {}) {
  if (template === undefined && copyOf === undefined) return {};
  if (template !== undefined && copyOf !== undefined) throw new WriterProjectsError(400, "Choose a template or one of your projects.");
  if (template !== undefined) { if (typeof template !== "string" || !TEMPLATE.test(template)) throw new WriterProjectsError(400, "Choose a template or one of your projects."); return { template }; }
  if (typeof copyOf !== "string" || !PROJECT.test(copyOf)) throw new WriterProjectsError(400, "Choose a template or one of your projects.");
  return { copyOf };
}

// One saved Overleaf token as the page may see it: its ID, label and date, never the token (an SSH key is not one).
function credentialRow(item) {
  if (!item || typeof item !== "object" || typeof item.id !== "string" || !KEY.test(item.id)) return null;
  if (item.kind !== undefined && item.kind !== "overleaf") return null;
  const label = typeof item.label === "string" ? item.label.trim().slice(0, LABEL_MAX).trim() : "";
  const createdAt = typeof item.createdAt === "string" && item.createdAt.length <= 40 && !Number.isNaN(Date.parse(item.createdAt)) ? item.createdAt : null;
  return { id: item.id, label: label || "Overleaf token", createdAt };
}
// A file Writer did not bring in: its path (at most 300 characters) and one of Writer's reason words ('other' if new).
function skippedRow(item) {
  if (!item || typeof item !== "object" || typeof item.path !== "string" || !item.path) return null;
  return { path: item.path.slice(0, 300), reason: SKIP_REASONS.includes(item.reason) ? item.reason : "other" };
}
const plainText = (value, max) => typeof value === "string" && value.length <= max && !/[\x00-\x1f\x7f]/.test(value);

export class WriterProjectsError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}

export function createWriterProjects({ origin = "", secret = "", writingBase = "", fetcher = fetch, timeoutMs = 15000, startTimeoutMs = 120000 } = {}) {
  const enabled = Boolean(origin && secret && writingBase);
  // sentence: Writer's refusals always carry one; a refusal without it (an older Writer without the route) is "unavailable".
  // limits: a 429 (over a limit, with Writer's sentence) is passed on instead of being "unavailable".
  async function call(route, body, timeout = timeoutMs, { sentence = false, limits = false } = {}) {
    if (!enabled) throw new WriterProjectsError(503, "Writer is not connected.");
    let response;
    try {
      response = await fetcher(origin + "/internal/litralib/" + route, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(timeout),
        headers: { Authorization: "Bearer " + secret, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(body),
      });
    } catch { throw new WriterProjectsError(503, "Writer is unavailable. Try again shortly."); }
    let data = null;
    try { data = await response.json(); } catch { /* handled below */ }
    if (!response.ok) {
      const said = typeof data?.error === "string" && data.error.trim() !== "";
      const status = ([400, 404, 409].includes(response.status) || (limits && response.status === 429)) && (said || !sentence) ? response.status : 503;
      const extra = {};
      if (Array.isArray(data?.files)) extra.files = data.files.filter((file) => file && PROJECT.test(file.id) && typeof file.path === "string").slice(0, 50).map((file) => ({ id: file.id, path: file.path.slice(0, 300) }));
      if (data?.code === "WRITER_ACCOUNT_MISSING") extra.code = "WRITER_ACCOUNT_MISSING";
      throw new WriterProjectsError(status, status === 503 ? "Writer is unavailable. Try again shortly." : String(data?.error || "Writer refused this request.").slice(0, 300), extra);
    }
    return data;
  }
  // Where the browser goes: the Writer page itself, optionally with a research map to open in its Maps panel. Writer
  // sends a signed-out visitor through LitraLib sign-in (which also sets up a first-time account); a signed-in one keeps
  // their Writer session, so editors open in other tabs stay connected.
  function openUrl(projectId, { map } = {}) {
    const target = new URL("project/" + projectId, writingBase);
    if (map) target.searchParams.set("litralib-map", map);
    return target.href;
  }
  // One project row as the page uses it. Older Writers send only id, name, lastUpdated and access; the rest defaults.
  function row(item, { map } = {}) {
    return {
      id: item.id, name: String(item.name || "Untitled project").slice(0, 200),
      lastUpdated: typeof item.lastUpdated === "string" && !Number.isNaN(Date.parse(item.lastUpdated)) ? item.lastUpdated : null,
      access: ACCESS.has(item.access) ? item.access : "view",
      owner: person(item.owner), lastUpdatedBy: person(item.lastUpdatedBy),
      archived: item.archived === true, trashed: item.trashed === true,
      git: item.git && typeof item.git === "object" && typeof item.git.display === "string" && item.git.display.trim() ? { display: item.git.display.slice(0, 200) } : null,
      url: openUrl(item.id, { map }),
      // Writer's own zip download; the browser's Writer session authorises it.
      downloadUrl: new URL("project/" + item.id + "/download/zip", writingBase).href,
    };
  }
  return {
    enabled,
    openUrl,
    newUrl: () => new URL("project", writingBase).href,
    async list(accountId, { map } = {}) {
      const data = await call("projects", { accountId });
      // Archived and trashed projects included: the page shows them in their own views.
      return (Array.isArray(data?.projects) ? data.projects : []).filter((item) => item && PROJECT.test(item.id)).slice(0, 500).map((item) => row(item, { map }));
    },
    // One action on one project as the signed-in account. Delete and leave return project: null; copy also returns
    // the new project's ID and link. A row Writer sends back that cannot be read comes back as null (reload the list).
    async manage(accountId, projectId, action, name) {
      if (typeof projectId !== "string" || !PROJECT.test(projectId)) throw new WriterProjectsError(400, "Choose a project.");
      if (typeof action !== "string" || !ACTIONS.has(action)) throw new WriterProjectsError(400, "Choose what to do with the project.");
      const named = action === "rename" || (action === "copy" && name !== undefined && name !== null);
      if (named && (typeof name !== "string" || !name.trim() || name.trim().length > NAME_MAX)) throw new WriterProjectsError(400, `Name the project (at most ${NAME_MAX} characters).`);
      const data = await call("projects/manage", { accountId, projectId, action, ...(named ? { name: name.trim() } : {}) }, action === "copy" ? startTimeoutMs : timeoutMs, { sentence: true });
      const project = data?.project && PROJECT.test(String(data.project.id)) ? row(data.project) : null;
      if (action !== "copy") return { project };
      if (typeof data?.copyId !== "string" || !PROJECT.test(data.copyId)) throw new WriterProjectsError(503, "Writer is unavailable. Try again shortly.");
      return { project, copy: { id: data.copyId, url: openUrl(data.copyId) } };
    },
    // Blank, or started from a template or as a copy of one of the account's projects (Writer checks ownership).
    async create(accountId, name, requestId, { template, copyOf } = {}) {
      if (!UUID.test(String(requestId))) throw new WriterProjectsError(400, "Start again.");
      const start = startChoice({ template, copyOf });
      // Importing a template or copying a project takes Writer longer than making a blank one.
      const data = await call("projects/create", { accountId, name, requestId, ...start }, Object.keys(start).length ? startTimeoutMs : timeoutMs);
      if (!PROJECT.test(String(data?.projectId))) throw new WriterProjectsError(503, "Writer is unavailable. Try again shortly.");
      return data.projectId;
    },
    // The same start, plus the research map's storyline as a section outline (see writer-scaffold.mjs). Writer makes
    // the project first; `outline` says whether the outline went in: { linked, dropped } or { failed: true }.
    async start(accountId, name, requestId, { template, copyOf } = {}, scaffold) {
      if (!UUID.test(String(requestId))) throw new WriterProjectsError(400, "Start again.");
      const start = startChoice({ template, copyOf });
      const data = await call("projects/create", { accountId, name, requestId, ...start, ...(scaffold ? { scaffold } : {}) }, scaffold || Object.keys(start).length ? startTimeoutMs : timeoutMs);
      if (!PROJECT.test(String(data?.projectId))) throw new WriterProjectsError(503, "Writer is unavailable. Try again shortly.");
      if (!scaffold) return { projectId: data.projectId };
      const count = (value) => Number.isInteger(value) && value >= 0 && value <= 1000;
      const done = data.outline && data.outline.failed !== true && count(data.outline.linked) && count(data.outline.dropped);
      return { projectId: data.projectId, outline: done ? { linked: data.outline.linked, dropped: data.outline.dropped } : { failed: true } };
    },
    // Import from Overleaf. Whether Writer offers Git and the account's saved Overleaf tokens. Git switched off, an older
    // Writer without the route, or Writer not answering: no Import (the rest of the page works as before). An account
    // that has not opened Writer yet is passed on (409 WRITER_ACCOUNT_MISSING).
    async gitAccess(accountId) {
      let data;
      try { data = await call("git/access", { accountId }, timeoutMs, { sentence: true, limits: true }); }
      catch (error) { if (error instanceof WriterProjectsError && (error.status === 404 || error.status === 503 || error.status === 429)) return { enabled: false, credentials: [] }; throw error; }
      if (data?.enabled !== true) return { enabled: false, credentials: [] };
      return { enabled: true, credentials: (Array.isArray(data.credentials) ? data.credentials : []).map(credentialRow).filter(Boolean).slice(0, 100) };
    },
    // A new saved Overleaf token, sent on once. The token is never kept, logged, returned or repeated in an error.
    async addGitAccess(accountId, { label, secret } = {}) {
      const token = typeof secret === "string" ? secret.trim() : "";
      if (!token || token.length > SECRET_MAX || /[\s\x00-\x1f\x7f]/.test(token)) throw new WriterProjectsError(400, "Paste the token from Overleaf.");
      let name = "";
      if (label !== undefined && label !== null) {
        if (typeof label !== "string" || label.trim().length > LABEL_MAX || /[\x00-\x1f\x7f]/.test(label)) throw new WriterProjectsError(400, `Keep the label to ${LABEL_MAX} characters.`);
        name = label.trim();
      }
      let data;
      try { data = await call("git/access/add", { accountId, ...(name ? { label: name } : {}), secret: token }, timeoutMs, { sentence: true, limits: true }); }
      catch (error) {
        if (!(error instanceof WriterProjectsError)) throw new WriterProjectsError(503, UNAVAILABLE);
        throw new WriterProjectsError(error.status, String(error.message).split(token).join("[hidden]"), error.extra.code ? { code: error.extra.code } : {});
      }
      const credential = credentialRow(data?.credential);
      if (!credential) throw new WriterProjectsError(503, UNAVAILABLE);
      return { credential };
    },
    // Start an import as the signed-in account: Writer clones the Overleaf project into a new project in the background.
    async startImport(accountId, { remote, branch, credentialId, name, requestId } = {}) {
      if (!UUID.test(String(requestId))) throw new WriterProjectsError(400, "Start again.");
      const address = typeof remote === "string" ? remote.trim() : "";
      if (!address || !plainText(address, REMOTE_MAX)) throw new WriterProjectsError(400, "Paste the address or the git clone line from Overleaf.");
      if (branch !== undefined && branch !== null && typeof branch !== "string") throw new WriterProjectsError(400, "This branch name cannot be used.");
      const wanted = (branch ?? "").trim();
      if (wanted && !goodBranch(wanted)) throw new WriterProjectsError(400, "This branch name cannot be used.");
      if (typeof credentialId !== "string" || !KEY.test(credentialId)) throw new WriterProjectsError(400, "Choose an Overleaf token.");
      const title = typeof name === "string" ? name.trim() : "";
      if (!title || title.length > NAME_MAX) throw new WriterProjectsError(400, `Name the project (at most ${NAME_MAX} characters).`);
      const data = await call("git/import", { accountId, remote: address, ...(wanted ? { branch: wanted } : {}), credentialId, name: title, requestId }, timeoutMs, { sentence: true, limits: true });
      if (typeof data?.job !== "string" || !JOB.test(data.job)) throw new WriterProjectsError(503, UNAVAILABLE);
      return { job: data.job };
    },
    // Where an import is: running, failed (with Writer's sentence) or done (the new project and what was left out).
    async importState(accountId, job) {
      if (typeof job !== "string" || !JOB.test(job)) throw new WriterProjectsError(400, "This import is not available.");
      const data = await call("git/import/state", { accountId, job }, timeoutMs, { sentence: true });
      if (data?.state === "running") return { state: "running" };
      if (data?.state === "failed") return { state: "failed", error: typeof data.error === "string" && data.error.trim() ? data.error.trim().slice(0, 300) : "Writer could not import the project." };
      if (data?.state !== "done" || typeof data.projectId !== "string" || !PROJECT.test(data.projectId)) throw new WriterProjectsError(503, UNAVAILABLE);
      const rows = (Array.isArray(data.skipped) ? data.skipped : []).map(skippedRow).filter(Boolean);
      const count = (value) => Number.isSafeInteger(value) && value > 0 && value <= 1e6 ? value : 0;
      const more = count(data.skippedMore) + Math.max(0, rows.length - 200);
      return { state: "done", projectId: data.projectId, skipped: rows.slice(0, 200), ...(more ? { skippedMore: more } : {}) };
    },
    // ownFile: with several .bib files and no clear choice, Writer uses the project's own references.bib, not a question.
    // The account's projects (not in its trash) that cite a library paper or quote its own highlights on it:
    // [{ id, name, url, keys, quotes }] (quotes: annotation IDs). An older Writer without the route lists none.
    async uses(accountId, paperId) {
      if (!UUID.test(String(paperId))) throw new WriterProjectsError(400, "Choose a paper.");
      let data;
      try { data = await call("projects/uses", { accountId, paperId }); }
      catch (error) { if (error instanceof WriterProjectsError && error.status === 404) return []; throw error; }
      const key = /^[^\s,{}()=#%"'\\~]{1,256}$/;
      return (Array.isArray(data?.projects) ? data.projects : []).filter((item) => item && PROJECT.test(item.id)).slice(0, 50).map((item) => ({
        id: item.id, name: String(item.name || "Untitled project").slice(0, 200), url: openUrl(item.id),
        keys: (Array.isArray(item.keys) ? item.keys : []).filter((value) => typeof value === "string" && key.test(value)).slice(0, 20),
        quotes: (Array.isArray(item.quotes) ? item.quotes : []).filter((value) => typeof value === "string" && UUID.test(value)).map((value) => value.toLowerCase()).slice(0, 200),
      }));
    },
    async addPaper(accountId, projectId, paperId, documentId, { ownFile = false } = {}) {
      const data = await call("projects/add-paper", { accountId, projectId, paperId, ...(documentId ? { documentId } : {}), ...(ownFile ? { ownFile: true } : {}) });
      return {
        key: String(data?.key || "").slice(0, 120), path: String(data?.path || "").slice(0, 300),
        added: data?.added === true, created: data?.created === true, needsBibliography: data?.needsBibliography === true,
      };
    },
  };
}

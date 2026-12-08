import crypto from "node:crypto";
import { SETTINGS_LIMITS } from "./settings-limits.mjs";
import { paperFingerprint } from "./pi-paper.mjs";
import { directPaperUrl } from "../public/paper-links.js";
import { canAnnotateDocument } from "./reader-annotations.mjs";
import { evidenceUnder, fileEvidence, filingPoints, MESSAGES } from "../public/research-storyline-edit.js";

const text = (value, limit = 2000) => typeof value === "string" ? value.trim().slice(0, limit) : "";
const id = value => /^[a-f0-9-]{20,80}$/i.test(value ?? "") ? value : "";
const hash = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const fail = (message, status = 400) => Object.assign(new Error(message), { status, code: "RESEARCH_WORKSPACE_ERROR" });
export const RESEARCH_FIELDS = ["abstract", "problem", "method", "contributions", "results", "limitations", "takeaways", "highlights"];
const positions = ["supports", "challenges", "context", "unresolved"];
const safeUrl = value => { try { const url = new URL(value); return ["https:", "http:"].includes(url.protocol) ? url.href : ""; } catch { return ""; } };

function normalizeFinding(value) {
  const evidence = value?.evidence;
  if (!id(value?.id) || !id(evidence?.paperId) || !RESEARCH_FIELDS.includes(evidence?.field)) return null;
  return { id: value.id, subquestionId: id(value.subquestionId), position: positions.includes(value.position) ? value.position : "context", note: text(value.note), ...(text(value.proposedBy, 60) ? { proposedBy: text(value.proposedBy, 60) } : {}),
    evidence: { paperId: evidence.paperId, field: evidence.field, index: Math.max(0, Math.min(11, Number(evidence.index) || 0)), kind: evidence.field === "abstract" ? "abstract" : evidence.field === "highlights" ? "highlight" : "insight", quote: text(evidence.quote, 4000), version: text(evidence.version, 64),
      source: { title: text(evidence.source?.title, 2000), authors: text(evidence.source?.authors, 1000), year: text(evidence.source?.year, 20), doi: text(evidence.source?.doi, 300), url: safeUrl(evidence.source?.url), model: text(evidence.source?.model, 100), createdAt: text(evidence.source?.createdAt, 50), page: Math.max(0, Math.min(10000, Number(evidence.source?.page) || 0)), documentFingerprint: text(evidence.source?.documentFingerprint, 128), annotationId: id(evidence.source?.annotationId) } } };
}

const nodeTypes = ["motivation", "challenge", "question", "claim", "statement", "experiment", "idea", "note", "answer", "next"];
export function normalizeResearchCanvas(canvas, workspace, strict = false) {
  if (canvas === undefined) return undefined;
  const reject = message => { if (strict) throw fail(message); };
  if (!canvas || canvas.version !== 1 || !Array.isArray(canvas.nodes) || !Array.isArray(canvas.edges)) { reject("Choose a valid research canvas."); return undefined; }
  if (canvas.nodes.length > 60 || canvas.edges.length > 180) reject("Use at most 60 custom nodes and 180 connections.");
  const ids = new Set();
  const reserved = new Set([...(workspace.findings ?? []).map(f => f.id), ...(workspace.subquestions ?? []).map(q => q.id)]);
  const nodes = canvas.nodes.slice(0, 60).flatMap(n => {
    if (!id(n?.id) || ids.has(n.id) || reserved.has(n.id) || !nodeTypes.includes(n.type) || !text(n.label, 800)) { reject("Each canvas node needs a unique ID, type and label."); return []; }
    ids.add(n.id);
    const position = n.position && Number.isFinite(n.position.x) && Number.isFinite(n.position.y) && Math.abs(n.position.x) <= 100000 && Math.abs(n.position.y) <= 100000 ? { x: n.position.x, y: n.position.y } : undefined;
    if (n.position && !position) reject("Choose a valid node position.");
    return [{ id: n.id, type: n.type, label: text(n.label, 800), details: text(n.details, 8000), interpretation: text(n.interpretation, 2000), origin: ["pi", "agent"].includes(n.origin) ? n.origin : "user", ...(n.origin === "agent" ? { agentName: text(n.agentName, 60) } : {}), ...(n.type === "experiment" && ["planned", "recorded"].includes(n.experimentStatus) ? { experimentStatus: n.experimentStatus } : {}), ...(position ? { position } : {}) }];
  });
  const endpoints = new Set([...ids, ...(workspace.findings ?? []).flatMap(f => [f.id, "source:" + f.id]), ...(workspace.paperIds ?? []).map(p => "paper:" + p)]);
  for (const q of workspace.subquestions ?? []) endpoints.add(q.id);
  if (workspace.answer) endpoints.add("answer");
  if (workspace.nextSteps) endpoints.add("next");
  if (canvas.includeLegacy === true) for (const key of ["question", "answer", "next", ...(workspace.subquestions ?? []).map(q => q.id)]) endpoints.add(key);
  const edgeIds = new Set(), pairs = new Set();
  const edges = canvas.edges.slice(0, 180).flatMap(e => {
    const pair = JSON.stringify([e?.source, e?.target, text(e?.relation, 80)]);
    if (!id(e?.id) || endpoints.has(e.id) || edgeIds.has(e.id) || !endpoints.has(e.source) || !endpoints.has(e.target) || e.source === e.target || !text(e.relation, 80) || pairs.has(pair)) { reject("Connections need unique IDs, a label and two existing nodes."); return []; }
    edgeIds.add(e.id); pairs.add(pair);
    return [{ id: e.id, source: e.source, target: e.target, relation: text(e.relation, 80) }];
  });
  const layout = {};
  for (const [key, position] of Object.entries(canvas.layout || {}).slice(0, 300)) {
    if (!endpoints.has(key) || !position || !Number.isFinite(position.x) || !Number.isFinite(position.y) || Math.abs(position.x) > 100000 || Math.abs(position.y) > 100000) { reject("Choose valid saved node positions."); continue; }
    layout[key] = { x: position.x, y: position.y };
  }
  return { version: 1, includeLegacy: canvas.includeLegacy === true, nodes, edges, layout };
}

export function normalizeResearchWorkspaces(value) {
  const seen = new Set();
  return (Array.isArray(value) ? value : []).slice(0, 500).flatMap(item => {
    if (!id(item?.id) || seen.has(item.id) || !text(item.question, 800) || !/^(admin|[a-f0-9-]{20,80})$/i.test(item.ownerId ?? "")) return [];
    seen.add(item.id);
    const subquestions = (Array.isArray(item.subquestions) ? item.subquestions : []).filter(q => id(q?.id) && text(q.text, 500)).slice(0, 12).map(q => ({ id: q.id, text: text(q.text, 500) }));
    const subIds = new Set(subquestions.map(q => q.id));
    const findings = (Array.isArray(item.findings) ? item.findings : []).map(normalizeFinding).filter(Boolean).slice(0, 80).map(f => ({ ...f, subquestionId: subIds.has(f.subquestionId) ? f.subquestionId : "" }));
    return [{ id: item.id, ownerId: item.ownerId, question: text(item.question, 800), subquestions,
      paperIds: [...new Set((Array.isArray(item.paperIds) ? item.paperIds : []).filter(id))].slice(0, 12), findings: findings.filter((f, index) => findings.findIndex(other => other.id === f.id) === index),
      ...(item.canvas === undefined ? {} : { canvas: normalizeResearchCanvas(item.canvas, { subquestions, findings, answer: item.answer, nextSteps: item.nextSteps, paperIds: (Array.isArray(item.paperIds) ? item.paperIds : []).filter(id).slice(0, 12) }) }),
      answer: text(item.answer, 8000), nextSteps: text(item.nextSteps, 4000), revision: Math.max(1, Number.parseInt(item.revision, 10) || 1), createdAt: text(item.createdAt, 50), updatedAt: text(item.updatedAt, 50) }];
  });
}

const paperSource = paper => ({ title: paper.title, authors: paper.authors, year: String(paper.year ?? ""), doi: paper.doi ?? "", url: safeUrl(directPaperUrl(paper)), model: "", createdAt: "" });
// One highlight's own version: its passage in one document version. A comment edit or another highlight leaves
// it unchanged; deleting the highlight or a different PDF makes it unavailable.
export const highlightVersion = item => hash(["highlight", item.id, item.fingerprint, item.quote]);

export function paperResearchEvidence(paper, summary, insightsAllowed, highlights = []) {
  const source = paperSource(paper);
  const versions = { abstract: hash([paper.id, paper.title, paper.abstract]) };
  const fields = { abstract: paper.abstract ? [text(paper.abstract, 4000)] : [] };
  const stale = Boolean(summary && summary.fingerprint !== paperFingerprint(paper));
  if (insightsAllowed && summary) {
    const version = hash([paperFingerprint(paper), summary.fingerprint, summary.createdAt, ...RESEARCH_FIELDS.slice(1).map(field => summary[field] ?? [])]);
    for (const field of RESEARCH_FIELDS.slice(1).filter(field => field !== "highlights")) { fields[field] = (Array.isArray(summary[field]) ? summary[field] : []).map(line => text(line, 4000)).filter(Boolean).slice(0, 12); versions[field] = version; }
  }
  const chosen = highlights.slice(0, 12);
  fields.highlights = chosen.map(item => text(item.quote, 4000));
  versions.highlights = hash([paperFingerprint(paper), chosen.map(item => [item.id, item.fingerprint, item.updatedAt, item.quote])]);
  const fieldSources = { highlights: chosen.map(item => ({ ...source, page: item.page, documentFingerprint: item.fingerprint, annotationId: item.id, createdAt: item.createdAt })) };
  return { id: paper.id, title: paper.title, authors: paper.authors, year: paper.year, doi: paper.doi, folders: paper.folders, source,
    fieldSources, highlightCount: highlights.length,
    insightSource: insightsAllowed && summary ? { ...source, url: safeUrl(summary.source?.url) || source.url, model: summary.model ?? "", createdAt: summary.createdAt ?? "" } : null,
    status: !insightsAllowed ? "restricted" : !summary ? "missing" : stale ? "outdated" : "current", fields, versions };
}

export class ResearchWorkspaces {
  constructor(settings, { getPaper, getSummary, canReadInsights }) { this.settings = settings; this.getPaper = getPaper; this.getSummary = getSummary; this.canReadInsights = canReadInsights; this.queue = Promise.resolve(); }
  records() { return this.settings.data.researchWorkspaces ??= []; }
  // This account's highlights that can be evidence: text highlights in the original paper (PDF or online copy).
  highlights(paper, identity) {
    return (paper.readerAnnotationsByOwner?.[identity.accountId] ?? []).filter(item => item.kind === "highlight" && item.quote && ["pdf", "online:official", "online:arxiv"].includes(item.source) && canAnnotateDocument(paper, item.source, identity, false)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  context(paperId, identity) {
    const paper = this.getPaper(paperId); if (!paper) return null;
    return paperResearchEvidence(paper, this.getSummary(paperId), this.canReadInsights(identity), this.highlights(paper, identity));
  }
  // One highlight as evidence, found by its annotation ID among all of them (not only the 12 newest).
  highlight(paperId, annotationId, identity) {
    const paper = this.getPaper(paperId), item = paper && id(annotationId) ? this.highlights(paper, identity).find(entry => entry.id === annotationId) : null;
    if (!item) return null;
    return { quote: text(item.quote, 4000), comment: text(item.comment), version: highlightVersion(item), source: { ...paperSource(paper), page: item.page, documentFingerprint: item.fingerprint, annotationId: item.id, createdAt: item.createdAt } };
  }
  // A kept highlight is current while that highlight is unchanged: same passage in the same document version.
  // Findings saved before per-highlight versions carry the version of the whole highlight list; they count as
  // current when their highlight still has the recorded passage and document, or when that list is unchanged.
  evidenceCurrent(current, evidence, identity) {
    const kept = evidence.field === "highlights" && evidence.source?.annotationId ? this.highlight(evidence.paperId, evidence.source.annotationId, identity) : null;
    if (kept && (kept.version === evidence.version || (kept.quote === evidence.quote && kept.source.documentFingerprint === evidence.source.documentFingerprint))) return true;
    return current.versions[evidence.field] === evidence.version;
  }
  own(workspaceId, identity) { const found = this.records().find(item => item.id === workspaceId && item.ownerId === identity.accountId); if (!found) throw fail("Investigation not found.", 404); return found; }
  // This account's research maps that compare a paper or keep evidence from it (paper page, "In our library").
  citing(paperId, identity) {
    return this.records().filter(item => item.ownerId === identity.accountId && (item.paperIds.includes(paperId) || (item.findings ?? []).some(f => f.evidence?.paperId === paperId)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(({ id, question, updatedAt }) => ({ id, question, updatedAt }));
  }
  // Where this account's highlights on a paper are kept: for each highlight, its maps and the points it is filed
  // under (the paper view's Notes shows "On map …"). Only this account's own maps.
  kept(paperId, identity) {
    const result = [];
    for (const map of this.records().filter(item => item.ownerId === identity.accountId)) {
      const findings = (map.findings ?? []).filter(f => f.evidence?.paperId === paperId && f.evidence?.source?.annotationId);
      if (!findings.length) continue;
      const points = filingPoints(map).map(point => ({ ...point, items: new Set(evidenceUnder(map, point.id).map(item => item.id)) }));
      for (const finding of findings) result.push({ annotationId: finding.evidence.source.annotationId, mapId: map.id, question: map.question || "", points: points.filter(point => point.items.has(finding.id)).map(({ id, label }) => ({ id, label })) });
    }
    return result;
  }
  list(identity) { return this.records().filter(item => item.ownerId === identity.accountId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(({ id, question, updatedAt, revision }) => ({ id, question, updatedAt, revision })); }
  present(item, identity) {
    const result = structuredClone(item); delete result.ownerId;
    const allowed = this.canReadInsights(identity);
    result.findings = result.findings.map(finding => {
      if (finding.evidence.kind === "insight" && !allowed) return { ...finding, evidence: { paperId: finding.evidence.paperId, field: finding.evidence.field, index: finding.evidence.index, kind: "insight", state: "restricted", quote: "", version: finding.evidence.version, source: null } };
      const current = this.context(finding.evidence.paperId, identity);
      const state = !current ? "missing-paper" : !this.evidenceCurrent(current, finding.evidence, identity) || (finding.evidence.kind === "insight" && current.status === "outdated") ? "outdated" : "current";
      return { ...finding, evidence: { ...finding.evidence, state } };
    });
    return result;
  }
  get(workspaceId, identity) { return this.present(this.own(workspaceId, identity), identity); }
  change(operation) { const task = this.queue.catch(() => {}).then(operation); this.queue = task.catch(() => {}); return task; }
  save(workspaceId, input, identity) {
    return this.change(async () => {
      if (this.paused) throw fail("Investigations are paused while a backup is being restored.", 503);
      const previous = workspaceId ? this.own(workspaceId, identity) : null;
      if (previous && input.revision !== previous.revision) throw fail("This investigation changed in another window. Reopen it before saving.", 409);
      if (!previous && (this.list(identity).length >= 30 || this.records().length >= SETTINGS_LIMITS.researchWorkspaces)) throw fail("The saved investigation limit has been reached.", 409);
      if (!text(input.question, 800)) throw fail("Enter a research question.");
      if (!Array.isArray(input.paperIds) || input.paperIds.length > 12 || !Array.isArray(input.subquestions) || input.subquestions.length > 12 || !Array.isArray(input.findings) || input.findings.length > 80) throw fail("Use at most 12 papers, 12 subquestions and 80 evidence notes.");
      if (input.paperIds.some(paperId => !id(paperId) || (!this.getPaper(paperId) && !previous?.paperIds.includes(paperId)))) throw fail("One of the selected papers is unavailable.");
      if (input.subquestions.some(q => !id(q?.id) || !text(q.text, 500)) || new Set(input.subquestions.map(q => q.id)).size !== input.subquestions.length) throw fail("Each subquestion needs its own ID and text.");
      const findings = input.findings.map(value => {
        const old = previous?.findings.find(f => f.id === value?.id);
        const f = normalizeFinding(value); if (!f) throw fail("Choose a valid evidence excerpt.");
        if (f.subquestionId && !input.subquestions.some(q => q.id === f.subquestionId)) throw fail("The evidence note refers to a missing subquestion.");
        if (!input.paperIds.includes(f.evidence.paperId)) throw fail("Keep evidence papers in the comparison before saving.");
        const unchanged = old && ["paperId", "field", "index", "version"].every(key => old.evidence[key] === f.evidence[key]);
        if (unchanged) f.evidence = structuredClone(old.evidence);
        else {
          const kept = f.evidence.field === "highlights" && f.evidence.source.annotationId ? this.highlight(f.evidence.paperId, f.evidence.source.annotationId, identity) : null;
          if (kept?.version === f.evidence.version) f.evidence = { ...f.evidence, quote: kept.quote, source: kept.source };
          else {
            const current = this.context(f.evidence.paperId, identity), quote = current?.fields[f.evidence.field]?.[f.evidence.index];
            if (!quote || current.versions[f.evidence.field] !== f.evidence.version) throw fail("The source evidence changed or is unavailable. Refresh the comparison before adding it.", 409);
            f.evidence = { ...f.evidence, quote, source: current.fieldSources?.[f.evidence.field]?.[f.evidence.index] ?? (f.evidence.kind === "abstract" ? current.source : current.insightSource) };
          }
        }
        return f;
      });
      if (new Set(findings.map(f => f.id)).size !== findings.length) throw fail("Evidence notes must have unique IDs.");
      const canvas = normalizeResearchCanvas(input.canvas === undefined ? previous?.canvas : input.canvas, { ...input, findings }, true);
      const now = new Date().toISOString();
      const value = normalizeResearchWorkspaces([{ ...input, ...(canvas ? { canvas } : {}), findings, id: previous?.id ?? crypto.randomUUID(), ownerId: identity.accountId, revision: (previous?.revision ?? 0) + 1, createdAt: previous?.createdAt ?? now, updatedAt: now }])[0];
      // Inside a settings transaction, so a failed write rolls back and cannot undo a concurrent settings change.
      await this.settings.transaction(async () => {
        this.settings.data.researchWorkspaces = [...this.records().filter(item => item.id !== value.id), value];
        await this.settings.persist();
      });
      return this.present(value, identity);
    });
  }
  // Add to map (paper view, Notes; paper page): an optional point is a challenge or claim of that map, and the passage
  // or paper is filed under it as the Storyline files evidence. Refused before anything is kept.
  pointOf(map, pointId) {
    if (!pointId) return "";
    if (typeof pointId !== "string" || !filingPoints(map).some(point => point.id === pointId)) throw fail("Choose a challenge or a claim in that map.");
    return pointId;
  }
  // The map with the evidence filed under the point (unchanged when it is already there, or there is no point).
  filed(map, endpoint, pointId) {
    if (!pointId) return { map, filed: false };
    const result = fileEvidence(map, endpoint, pointId);
    if (result.message) throw fail(result.message, result.message === MESSAGES.edgeLimitFile ? 409 : 400);
    return { map: result.draft, filed: result.changed };
  }
  // Saves through save() (validation, revisions, the settings transaction). Another window saved the map in between:
  // read it again once.
  async retrying(operation) {
    for (let attempt = 0; ; attempt++) {
      try { return await operation(); }
      catch (error) {
        if (error.status === 409 && attempt === 0 && /another window/.test(error.message)) continue;
        throw error;
      }
    }
  }
  // Keep one of this account's highlights in one of its maps (paper view, Notes). The highlight's comment becomes
  // the finding's note; the passage starts as Unresolved, as when kept on the research page. With a point, a passage
  // already kept is filed there instead of refused.
  keepHighlight(workspaceId, input, identity) {
    return this.retrying(async () => {
      const previous = this.own(workspaceId, identity);
      const paperId = input?.paperId, kept = this.highlight(paperId, input?.annotationId, identity);
      if (!kept) throw fail("Only your own text highlights in the paper's PDF can be kept as evidence.", 404);
      const pointId = this.pointOf(previous, input?.pointId);
      const existing = previous.findings.find(f => f.evidence?.source?.annotationId === input.annotationId);
      if (existing && !pointId) throw fail("This passage is already kept in that map.", 409);
      let next = structuredClone(previous), findingId = existing?.id;
      if (!existing) {
        const paperIds = previous.paperIds.includes(paperId) ? previous.paperIds : [...previous.paperIds, paperId];
        if (paperIds.length > 12 || previous.findings.length >= 80) throw fail("A map can hold 80 passages from 12 papers.", 409);
        const finding = { id: crypto.randomUUID(), subquestionId: "", position: "unresolved", note: kept.comment, evidence: { paperId, field: "highlights", index: 0, kind: "highlight", quote: kept.quote, version: kept.version, source: kept.source } };
        findingId = finding.id;
        next = { ...next, paperIds, findings: [...next.findings, finding] };
      }
      const result = this.filed(next, findingId, pointId);
      // Already kept and already under that point: nothing to save.
      const saved = existing && !result.filed ? this.present(previous, identity) : await this.save(workspaceId, result.map, identity);
      return { id: saved.id, question: saved.question, revision: saved.revision, findingId, findings: saved.findings.length, pointId };
    });
  }
  // Add a library paper to one of this account's maps (paper page), optionally filed under a point.
  keepPaper(workspaceId, input, identity) {
    return this.retrying(async () => {
      const previous = this.own(workspaceId, identity);
      const paperId = id(input?.paperId);
      if (!paperId || !this.getPaper(paperId)) throw fail("Paper not found.", 404);
      const pointId = this.pointOf(previous, input?.pointId);
      const present = previous.paperIds.includes(paperId);
      if (present && !pointId) throw fail("This paper is already in that map.", 409);
      if (!present && previous.paperIds.length >= 12) throw fail("A map can hold 12 papers.", 409);
      const base = structuredClone(previous);
      if (!present) base.paperIds = [...base.paperIds, paperId];
      const result = this.filed(base, "paper:" + paperId, pointId);
      const saved = present && !result.filed ? this.present(previous, identity) : await this.save(workspaceId, result.map, identity);
      return { id: saved.id, question: saved.question, revision: saved.revision, paperIds: saved.paperIds, pointId };
    });
  }
  remove(workspaceId, revision, identity) {
    return this.change(async () => {
      if (this.paused) throw fail("Investigations are paused while a backup is being restored.", 503);
      const previous = this.own(workspaceId, identity); if (previous.revision !== revision) throw fail("The investigation changed. Reopen it before deleting.", 409);
      await this.settings.transaction(async () => {
        this.settings.data.researchWorkspaces = this.records().filter(item => item.id !== workspaceId);
        await this.settings.persist();
      });
      return { deleted: true };
    });
  }
}

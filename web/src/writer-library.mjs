// Paper metadata Writer may copy into a manuscript bibliography, for one signed-in library account.
// Only bibliographic fields, the account's own PDF highlights, own reading notes, the Pi summary where its role may
// read it, and own research maps: no tags, ratings, attachments or other accounts' data.
import { createHash } from "node:crypto";
import { highlightVersion } from "./research-workspaces.mjs";
import { researchStoryline } from "../public/research-storyline.js";

export const REFERENCE_FIELDS = ["type", "title", "authors", "year", "journal", "booktitle", "volume", "number", "pages", "publisher", "doi", "arxiv", "url"];
const PAPER_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const ANNOTATION_ID = PAPER_ID, VERSION = /^[a-f0-9]{64}$/, TARGET_ID = /^(?:question|answer|next|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i;

export function referenceProjection(paper) {
  const projection = { id: paper.id };
  for (const field of REFERENCE_FIELDS) projection[field] = String(paper[field] ?? "").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").slice(0, 2000);
  // Changes when any copied field changes; Writer compares it to the value saved with a link.
  projection.fingerprint = createHash("sha256").update(JSON.stringify(REFERENCE_FIELDS.map((field) => projection[field]))).digest("hex");
  return projection;
}

// action "search": { search, limit } -> { papers: [projection] }; action "papers": { ids } -> { papers: { id: projection | null } }.
const SUMMARY_FIELDS = ["tldr", "problem", "method", "contributions", "results", "limitations", "takeaways"];
const plain = (value, max) => String(value ?? "").replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").slice(0, max);

// Reading notes for one paper, in three kinds Writer must keep apart: original (the abstract), personal (this
// account's page notes and highlight comments) and generated (the saved Pi summary, only under the insight rule).
export function readingNotesProjection(paper, { annotations = [], insight = { status: "restricted" } } = {}) {
  const personal = annotations.filter((item) => item && typeof item.comment === "string" && item.comment.trim() && ["note", "highlight"].includes(item.kind) && ANNOTATION_ID.test(item.id) && Number.isInteger(item.page))
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0, 300)
    .map((item) => ({ id: item.id.toLowerCase(), kind: item.kind, source: plain(item.source, 80), page: item.page, comment: plain(item.comment, 4000), quote: item.kind === "highlight" ? plain(item.quote, 2000) : "", updatedAt: plain(item.updatedAt, 40) }));
  let summary = { status: ["restricted", "missing"].includes(insight?.status) ? insight.status : "restricted" };
  if (["current", "outdated"].includes(insight?.status) && insight.summary) {
    const fields = {};
    for (const field of SUMMARY_FIELDS) {
      const value = insight.summary[field], list = (Array.isArray(value) ? value : [value]).filter((item) => typeof item === "string" && item.trim()).slice(0, 20).map((item) => plain(item, 2000));
      if (list.length) fields[field] = list;
    }
    summary = { status: insight.status, createdAt: plain(insight.createdAt, 40), fields };
  }
  return { paperId: paper.id, title: plain(paper.title, 500), abstract: plain(paper.abstract, 8000), personal, summary };
}

export function writerLibraryAnswer(input, { list, get, highlights = () => [], readingNotes = () => ({}), maps = () => [], getMap = () => null }) {
  if (input?.action === "search") {
    const search = typeof input.search === "string" ? input.search.slice(0, 300) : "";
    const limit = Number.isSafeInteger(input.limit) ? Math.min(30, Math.max(1, input.limit)) : 20;
    return { papers: list(search).slice(0, limit).map(referenceProjection) };
  }
  if (input?.action === "papers") {
    const ids = input.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > 200 || ids.some((id) => typeof id !== "string" || !PAPER_ID.test(id)) || new Set(ids).size !== ids.length) return null;
    const papers = {};
    for (const id of ids) { const paper = get(id); papers[id] = paper ? referenceProjection(paper) : null; }
    return { papers };
  }
  // action "highlights": { paperId } -> this account's own PDF highlights (as research evidence uses them).
  if (input?.action === "highlights") {
    if (typeof input.paperId !== "string" || !PAPER_ID.test(input.paperId)) return null;
    const paper = get(input.paperId);
    return { highlights: paper ? highlights(paper).slice(0, 500).map(highlightProjection) : [] };
  }
  // action "highlightState": { items: [{ paperId, annotationId, version }] } -> current | gone. Only this account's
  // own highlights can be current; anything else is gone, so other accounts' annotations are never disclosed.
  if (input?.action === "highlightState") {
    const items = input.items;
    if (!Array.isArray(items) || !items.length || items.length > 200 || items.some((item) => !item || !PAPER_ID.test(item.paperId) || !ANNOTATION_ID.test(item.annotationId) || !VERSION.test(item.version))) return null;
    const own = new Map();
    const mine = (paperId) => { if (!own.has(paperId)) { const paper = get(paperId); own.set(paperId, new Map((paper ? highlights(paper) : []).map((item) => [item.id, highlightVersion(item)]))); } return own.get(paperId); };
    return { states: items.map(({ paperId, annotationId, version }) => ({ paperId, annotationId, state: mine(paperId).get(annotationId) === version ? "current" : "gone" })) };
  }
  // action "notes": { paperId } -> reading notes (abstract, own notes, permitted summary) or null for no paper.
  if (input?.action === "notes") {
    if (typeof input.paperId !== "string" || !PAPER_ID.test(input.paperId)) return null;
    const paper = get(input.paperId);
    return { notes: paper ? readingNotesProjection(paper, readingNotes(paper)) : null };
  }
  // Research maps, own only (research.get refuses other accounts' maps and restricts insight evidence by role).
  if (input?.action === "maps") return { maps: maps().slice(0, 200).map(({ id, question, revision, updatedAt }) => ({ id, question, revision, updatedAt })) };
  if (input?.action === "map") {
    if (typeof input.mapId !== "string" || !PAPER_ID.test(input.mapId)) return null;
    const map = getMap(input.mapId);
    if (!map) return { map: null };
    const papers = [...new Set(map.paperIds || [])].map((id) => get(id)).filter(Boolean).map((paper) => ({ id: paper.id, title: paper.title }));
    // The storyline Writer's Argument panel shows: its five sections and their linkable points (no 200 cap; 300 in all).
    let left = STORYLINE_POINT_LIMIT;
    // A passage kept from one of the owner's highlights also says which (Writer's Argument can quote it with \cite).
    const kept = new Map((map.findings || []).filter((finding) => finding.evidence?.kind === "highlight" && PAPER_ID.test(finding.evidence?.paperId || "") && ANNOTATION_ID.test(finding.evidence?.source?.annotationId || ""))
      .map((finding) => [finding.id, { paperId: finding.evidence.paperId, annotationId: finding.evidence.source.annotationId, page: Number.isSafeInteger(finding.evidence.source.page) && finding.evidence.source.page > 0 ? finding.evidence.source.page : null }]));
    const storyline = storylineTargets(map, papers).map((section) => ({ id: section.id, title: section.title, points: section.points.slice(0, Math.max(0, left)).map((point) => { left--; return { id: point.target.id, note: point.target.type === "evidence" ? String(point.label || "").slice(0, 800) : "", ...(kept.has(point.target.id) ? { quote: kept.get(point.target.id) } : {}) }; }) }));
    return { map: { id: map.id, question: map.question, revision: map.revision, updatedAt: map.updatedAt, targets: mapTargets(map), storyline } };
  }
  // action "mapState": { items: [{ mapId, targetId, version }] } -> current | outdated (with the target now) | gone.
  if (input?.action === "mapState") {
    const items = input.items;
    if (!Array.isArray(items) || !items.length || items.length > 200 || items.some((item) => !item || !PAPER_ID.test(item.mapId) || !TARGET_ID.test(item.targetId) || !VERSION.test(item.version))) return null;
    const cache = new Map();
    const targets = (mapId) => { if (!cache.has(mapId)) { const map = getMap(mapId); cache.set(mapId, map ? { revision: map.revision, targets: new Map(mapTargets(map).map((target) => [target.id, target])) } : null); } return cache.get(mapId); };
    return { states: items.map(({ mapId, targetId, version }) => {
      const map = targets(mapId), target = map?.targets.get(targetId);
      if (!target) return { mapId, targetId, state: "gone" };
      return { mapId, targetId, state: target.version === version ? "current" : "outdated", revision: map.revision, type: target.type, label: target.label, text: target.text, version: target.version };
    }) };
  }
  return null;
}

// Linkable parts of a map, each with its own content version: a change elsewhere in the map leaves it current.
export function mapTargets(map) {
  const clip = (value, max) => String(value ?? "").slice(0, max);
  const target = (id, type, label, text) => { const value = { id, type, label: clip(label, 800), text: clip(text, 4000) }; value.version = createHash("sha256").update(JSON.stringify([value.type, value.label, value.text])).digest("hex"); return value; };
  const list = [target("question", "question", map.question, "")];
  for (const item of map.subquestions ?? []) list.push(target(item.id, "subquestion", item.text, ""));
  for (const item of map.findings ?? []) list.push(target(item.id, "evidence", item.note || item.evidence?.quote || "Evidence", [item.note, item.evidence?.quote].filter(Boolean).join("\n")));
  for (const item of map.canvas?.nodes ?? []) list.push(target(item.id, item.type, item.label, [item.details, item.interpretation].filter(Boolean).join("\n")));
  if (map.answer) list.push(target("answer", "answer", "Working answer", map.answer));
  if (map.nextSteps) list.push(target("next", "next", "Next check", map.nextSteps));
  return list.slice(0, 300);
}

export const STORYLINE_POINT_LIMIT = 300;

// The map's storyline as five sections of its linkable points (those in mapTargets), each once per section, in
// storyline order. papers: the map's papers the library still has, [{ id, title }].
// -> [{ id, title, points: [{ target, label }] }]; label is the storyline row's label (a passage's paper title).
export function storylineTargets(map, papers = []) {
  const targets = new Map(mapTargets(map).map((target) => [target.id, target]));
  return researchStoryline(map, papers).sections.map((section) => {
    const seen = new Set(), points = [];
    for (const item of section.groups.flatMap((group) => group.items)) {
      const target = targets.get(item.id);
      if (!target || seen.has(item.id)) continue;
      seen.add(item.id);
      points.push({ target, label: item.label });
    }
    return { id: section.id, title: section.title, points };
  });
}

function highlightProjection(item) {
  return { id: item.id, source: item.source, fingerprint: item.fingerprint, page: item.page, quote: item.quote, comment: item.comment || "", color: item.color, createdAt: item.createdAt, updatedAt: item.updatedAt, version: highlightVersion(item) };
}

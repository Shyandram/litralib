import { AccountReader } from './account-reader.mjs';
import { TagPreferences } from './tag-preferences.mjs';
import { ReadingPreferences } from './reading-preferences.mjs';
import { READING_LANGUAGES } from '../public/reading-languages.js';
import { PaperVariants } from './paper-variants.mjs';
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import net from "node:net";
import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { ADMIN_PASSWORD_MIN_LENGTH, passwordMinimumForRole } from "../public/password-policy.js";
import {
  clearSessionCookie,
  createSession,
  readSessionCookie,
  sessionCookie,
  sessionPayload,
  verifyPassword,
} from "./auth.mjs";
import { bibtexToPapers, papersToBibtex } from "./bibtex.mjs";
import { CodexPaperAssistant } from "./codex-paper.mjs";
import { AiConnectionStore } from "./ai-connection.mjs";
import { PiPaperService, paperFingerprint, runPiWorker } from "./pi-paper.mjs";
import { WRITER_AGENT_FEATURES, WriterAgentService } from "./writer-agent.mjs";
import { WriterTemplates, TemplateError, TEMPLATE_LIMIT_BYTES } from "./writer-templates.mjs";
import { createRelatedSources } from "./related-sources.mjs";
import { WeeklyPapers, libraryContext, issueComplete } from "./weekly-papers.mjs";
import { DEFAULT_WEEKLY_TOPICS, WEEKLY_LIMITS } from "./weekly-topics.mjs";
import { MagazineStore } from "./magazine-store.mjs";
import { GeneratedSlidesService } from "./generated-slides.mjs";
import { normalizeGeneratedSlides, summaryFingerprint } from "./generated-slides-state.mjs";
import { KeyFigures } from "./key-figures.mjs";
import { PaperFigures } from "./paper-figures.mjs";
import { writingOpenUrl } from "./writing-workspace.mjs";
import { createWriterSso } from "./writer-sso.mjs";
import { createWriterSections } from "./writer-sections.mjs";
import { writerLibraryAnswer } from "./writer-library.mjs";
import { createWriterProjects, WriterProjectsError, startChoice, importRemote } from "./writer-projects.mjs";
import { createAccountWindow } from "./account-window.mjs";
import { writerScaffold } from "./writer-scaffold.mjs";
import { matchPages, overviewPageMarkers } from "./page-markers.mjs";
import { answerParagraphs } from "../public/paper-ask-text.js";
import { extractKeyFigure, extractPaperFigures } from "./slides-figures.mjs";
import { canGeneratePi, canAskPi, canReadPi } from "../public/pi-permissions.js";
import { loadConfig } from "./config.mjs";
import { LinkMetadataError, scrapePaperUrl } from "./link-metadata.mjs";
import { arxivIdFrom, arxivSearchPage, googleScholarSearchUrl, lookupMetadata, publisherMetadata, PLUGIN_DEFINITIONS } from "./metadata-plugins.mjs";
import { extractPdfMetadata } from "./pdf-metadata.mjs";
import { searchGithubRepositories } from "./github-search.mjs";
import { SettingsStore, writerAgentProblem } from "./settings-store.mjs";
import { ResearchWorkspaces } from "./research-workspaces.mjs";
import { ResearchCanvasAnalysis, researchAnalysisSnapshot, parseResearchAnalysis } from "./research-analysis.mjs";
import { ResearchProposals } from "./research-proposals.mjs";
import { ResearchRuns } from "./research-runs.mjs";
import { ResearchWatches, prepareMap, matchPrepared, paperTerms } from "./research-watches.mjs";
import { PiBatches } from "./pi-batches.mjs";
import { ResearchGraphRag } from "./research-graphrag.mjs";
import { FullTextIndex } from "./fulltext-index.mjs";
import { describePdf, hasAuthor, identifyPdf, isPaperTitle } from "./pdf-identify.mjs";
import { extractPdfText } from "./pi-sources.mjs";
import { PagePassages } from "./page-passages.mjs";
import { PublisherSelections } from "./publisher-selections.mjs";
import { PublisherAccess } from "./publisher-access.mjs";
import { publisherUrl } from "./publisher-reader.mjs";
import { doiPdfs, paperDoi } from "./doi-pdf.mjs";
import { FullTextIndexer } from "./fulltext-indexer.mjs";
import { AgentTokens, AGENT_SCOPES, RESERVED_SCOPES } from "./agent-tokens.mjs";
import { Invites } from "./invites.mjs";
import { PaperThumbnails, renderFirstPage } from "./paper-thumbnails.mjs";
import { createAgentApi } from "./agent-api.mjs";
import { LibraryStoreError, LibraryStore, READING_STATUSES, normalizedArxiv } from "./store.mjs";
import { normalizeTagVocabulary } from "./tag-vocabulary.mjs";
import { reviewPublicTags, applyTagReview, undoTagReview } from "./tag-curator.mjs";
import { createSystemBackup, prepareSystemRestore, restoreSystemBackup } from "./system-backup.mjs";
import { RestoreJournal } from "./restore-journal.mjs";
import { bibliographyRecord, discoverPapers, PAPER_ID } from "./discovery.mjs";
import { Projects, projectTopic, relatedTopicIds, requireProject } from "./project-store.mjs";
import { fileWeeklyCandidates, pageOptions, projectAuthors, projectOverview, projectPapers, projectSearchInput, resolveProjectCandidates, searchProject } from "./project-search.mjs";
import { areaOutline, areaQuestion, createAreaProject, libraryAreaPapers, presentArea, recentAreaPapers } from "./project-areas.mjs";
import { surveyTimeline } from "./survey-timeline.mjs";
import { changeProjectOutline, editProjectEvidence, exportProject, keepProjectHighlight, projectEvidence, projectOutline } from "./project-notes.mjs";
import { OpenAlexReferences, openAlexAuthorId, openAlexWorkId } from "./openalex-references.mjs";
import { VenueCatalog } from "./venue-catalog.mjs";
import { ProjectAgent } from "./project-agent.mjs";
import { authorReviewOptions, setAuthorReview } from "./project-authors.mjs";
import { enrichProjectRecord, findProjectPublication, projectWorkMatch, projectWorkProof, sameProjectEdition } from "./project-enrichment.mjs";
import { SessionActivity, IDLE_MINUTES, DEFAULT_IDLE_MINUTES } from "./session-activity.mjs";
import { OnlinePdfReader, OnlinePdfError, pdfByteRange } from "./online-pdf.mjs";
import { onlinePdfSources } from "../public/online-sources.js";
import { buildPaperGraph } from "../public/paper-graph-model.js";
import { httpsRequired, secureLocation } from "./https-policy.mjs";
import { sourceEnrichment, sourceIdentifiers } from "./source-enrichment.mjs";
import { MathRenderer } from "./math-renderer.mjs";
import { communityAnchors, communityThread, communityCommentsPage, writeCommunityComment, discussionInbox, DiscussionSeen } from "./community-comments.mjs";
import { annotationDocument, canAnnotateDocument, readerSourceRevision, validateAnnotation, ANNOTATION_LIMIT } from "./reader-annotations.mjs";

const MIME_TYPES = {
  ".txt": "text/plain; charset=utf-8",
  ".gz": "application/gzip",
  ".lock": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".zip": "application/zip",
};

// connect-src: desktop Paperlib's local socket (public/paperlib-desktop.js, More > Export all to Paperlib) is the one
// address outside this origin the page may reach.
const SECURITY_HEADERS = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'self'; frame-src 'self'; connect-src 'self' ws://127.0.0.1:21992; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
  "Strict-Transport-Security": "max-age=31536000",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

class HttpError extends Error {
  constructor(status, message, code = "REQUEST_ERROR", details = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function responseHeaders(extra = {}) {
  return { ...SECURITY_HEADERS, "Cache-Control": "no-store", ...extra };
}

function sendJson(response, status, data, extraHeaders = {}) {
  response.writeHead(status, responseHeaders({ "Content-Type": MIME_TYPES[".json"], ...extraHeaders }));
  response.end(JSON.stringify(data));
}

function isLoopbackRequest(request) {
  const address = String(request.socket.remoteAddress ?? "");
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

function apiSuccess(response, data, status = 200, headers = {}) {
  sendJson(response, status, { data, meta: { timestamp: new Date().toISOString() } }, headers);
}

function apiError(response, error) {
  const status = error instanceof HttpError || error instanceof LibraryStoreError ? error.status : 500;
  const code = error instanceof HttpError || error instanceof LibraryStoreError ? error.code : "INTERNAL_ERROR";
  const message = status >= 500 ? "Internal server error." : error.message;
  if (status >= 500) console.error(error);
  const details = error instanceof HttpError ? error.details : null;
  sendJson(response, status, { error: { code, message, ...(details ? { details } : {}) }, meta: { timestamp: new Date().toISOString() } });
}

async function readBody(request, maximum) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maximum) throw new HttpError(413, "Request body is too large.", "BODY_TOO_LARGE");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(request, maximum) {
  const body = await readBody(request, maximum);
  if (!body.length) return {};
  try {
    return JSON.parse(body.toString("utf8"));
  } catch {
    throw new HttpError(400, "Request body must be valid JSON.", "INVALID_JSON");
  }
}

// A mismatched Origin always fails. Cookie-authenticated mutations also require proof of a same-origin page:
// an Origin header, or Sec-Fetch-Site: same-origin from browsers that omit Origin.
function assertSameOrigin(request, { required = false } = {}) {
  const origin = request.headers.origin;
  if (!origin) {
    if (required && request.headers["sec-fetch-site"] !== "same-origin") throw new HttpError(403, "This request must come from the LitraLib page.", "ORIGIN_REQUIRED");
    return;
  }
  let originHost;
  try {
    originHost = new URL(origin).host;
  } catch {
    throw new HttpError(403, "Invalid request origin.", "INVALID_ORIGIN");
  }
  if (originHost !== request.headers.host) throw new HttpError(403, "Cross-origin requests are not allowed.", "INVALID_ORIGIN");
}

function clientAddress(request) {
  const socketAddress = request.socket.remoteAddress ?? "unknown";
  const loopback = socketAddress === "::1" || socketAddress === "127.0.0.1" || socketAddress === "::ffff:127.0.0.1";
  const forwarded = Array.isArray(request.headers["cf-connecting-ip"])
    ? request.headers["cf-connecting-ip"][0]
    : request.headers["cf-connecting-ip"];
  const candidate = String(forwarded ?? "").trim();
  return loopback && net.isIP(candidate) ? candidate : socketAddress;
}

function safeDownloadName(value, fallback) {
  const cleaned = String(value ?? "").replace(/[\r\n"\\/]/g, "_").slice(0, 180);
  return cleaned || fallback;
}

function uploadedFileName(value, fallback = "paper.pdf") {
  try {
    return safeDownloadName(decodeURIComponent(String(value ?? "")), fallback);
  } catch {
    return safeDownloadName(value, fallback);
  }
}

function paperPath(pathname) {
  const match = pathname.match(/^\/api\/papers\/([a-f0-9-]+)(?:\/(pdf|slides))?$/i);
  return match ? { id: match[1], pdf: match[2] === "pdf", slides: match[2] === "slides" } : null;
}

function paperAssistantPath(pathname) {
  const match = pathname.match(/^\/api\/papers\/([a-f0-9-]+)\/assistant$/i);
  return match?.[1] ?? "";
}

function pdfMetadata(paper, rawName, size, kind = "paper") {
  const slides = kind === "slides";
  const name = safeDownloadName(rawName, slides ? "slides.pdf" : "paper.pdf");
  return {
    name,
    storedName: `${paper.id}--${slides ? "slides--" : ""}${crypto.randomUUID()}.pdf`,
    size,
    uploadedAt: new Date().toISOString(),
  };
}

function duplicateDetails(match) {
  const paper = match.paper;
  return {
    matchedBy: match.matchedBy,
    duplicate: {
      id: paper.id,
      title: paper.title,
      titleAbbr: paper.titleAbbr,
      authors: paper.authors,
      year: paper.year,
      journal: paper.journal || paper.booktitle,
      doi: paper.doi,
      arxiv: paper.arxiv,
      hasPdf: Boolean(paper.pdf),
    },
  };
}

function requestedDuplicateAction(value) {
  const action = String(value ?? "").trim().toLocaleLowerCase();
  if (!action) return "";
  if (!["create", "replace"].includes(action)) throw new HttpError(400, "Duplicate action must be create or replace.", "INVALID_DUPLICATE_ACTION");
  return action;
}

function requireDuplicateChoice(match, action) {
  if (match && !action) {
    throw new HttpError(409, `A paper with the same ${match.matchedBy} already exists.`, "DUPLICATE_PAPER", duplicateDetails(match));
  }
  if (!match && action === "replace") {
    throw new HttpError(409, "The matching paper is no longer available. Scan for duplicates again.", "DUPLICATE_CHANGED");
  }
}

function assertRole(identity, roles) {
  if (roles.includes(identity.role) || (["editor", "editor-pro", "user-pro"].includes(identity.role) && roles.includes("user")) || (identity.role === "editor-pro" && roles.includes("editor"))) return;
  const visitor = identity.role === "visitor";
  throw new HttpError(403, visitor ? "Visitor mode is read-only." : "You do not have permission for this action.", visitor ? "VISITOR_READ_ONLY" : "FORBIDDEN");
}

function canModifyPaper(identity, paper) {
  return ["admin", "editor", "editor-pro"].includes(identity.role) || (["user", "user-pro"].includes(identity.role) && paper.ownerId === identity.accountId);
}

function assertCanModifyPaper(identity, paper) {
  if (canModifyPaper(identity, paper)) return;
  throw new HttpError(403, identity.role === "visitor" ? "Visitor mode is read-only." : "You can modify only papers that you added.", identity.role === "visitor" ? "VISITOR_READ_ONLY" : "PAPER_READ_ONLY");
}

function canDeletePaper(identity, paper) {
  return identity.role === "admin" || (["editor", "editor-pro", "user", "user-pro"].includes(identity.role) && paper.ownerId === identity.accountId);
}

function assertCanDeletePaper(identity, paper) {
  if (canDeletePaper(identity, paper)) return;
  throw new HttpError(403, identity.role === "visitor" ? "Visitor mode is read-only." : "You can delete only papers that you added.", identity.role === "visitor" ? "VISITOR_READ_ONLY" : "PAPER_DELETE_FORBIDDEN");
}

function assertAdminPublicTags(identity, input) {
  if (!["user", "user-pro"].includes(identity.role)) return;
  if (Object.hasOwn(input ?? {}, "folders") || Object.hasOwn(input ?? {}, "tags")) {
    throw new HttpError(403, "Only Admin or Editor can assign public tags. Suggest a tag from the paper panel or use a private tag.", "PUBLIC_TAG_MANAGER_ONLY");
  }
}

function withoutPublicTags(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const { folders, tags, ...paper } = input;
  return paper;
}

function activityStatus(enabled, lastSeenAt) {
  if (!enabled) return "disabled";
  const age = Date.now() - new Date(lastSeenAt || 0).getTime();
  if (age <= 5 * 60_000) return "online";
  if (age <= 24 * 60 * 60_000) return "recent";
  return "offline";
}

function replacementPaperInput(existing, input) {
  const replacement = {};
  for (const [field, value] of Object.entries(input)) {
    if (field.startsWith("_")) continue;
    if (typeof value === "string" && !value.trim()) continue;
    replacement[field] = value;
  }
  for (const field of ["tags", "folders", "githubUrls"]) {
    const incoming = Array.isArray(input[field]) ? input[field] : [];
    replacement[field] = [...new Set([...(existing[field] ?? []), ...incoming])];
  }
  replacement.flagged = Boolean(existing.flagged || input.flagged);
  replacement.rating = Math.max(Number(existing.rating) || 0, Number(input.rating) || 0);
  return replacement;
}

// Only compress static text. Explicit gzip preferences override a wildcard.
function acceptsGzip(header = "") {
  let wildcard = false;
  for (const item of header.toLowerCase().split(",")) {
    const [coding, quality] = item.trim().split(/\s*;\s*/);
    const enabled = quality === undefined || Number(quality.replace(/^q\s*=\s*/, "")) > 0;
    if (coding === "gzip") return enabled;
    if (coding === "*") wildcard = enabled;
  }
  return wildcard;
}

async function serveFile(request, response, filename, { cache = false } = {}) {
  try {
    const stat = await fsp.stat(filename);
    if (!stat.isFile()) throw new Error("not a file");
    const compressible = stat.size >= 1024 && /\.(?:css|html|m?js|json|svg|txt)$/i.test(filename);
    const gzip = compressible && acceptsGzip(request.headers["accept-encoding"]);
    const etag = `W/"${stat.size.toString(16)}-${stat.mtimeMs.toString(16)}"`;
    const headers = responseHeaders({
      "Content-Type": MIME_TYPES[path.extname(filename).toLowerCase()] ?? "application/octet-stream",
      "Cache-Control": cache ? "public, max-age=86400" : "no-cache",
      ETag: etag,
      ...(compressible && { Vary: "Accept-Encoding" }),
      ...(gzip && { "Content-Encoding": "gzip" }),
    });
    const validators = String(request.headers['if-none-match'] ?? '').split(',').map(value => value.trim());
    if (['GET', 'HEAD'].includes(request.method) && (validators.includes(etag) || validators.includes('*'))) {
      response.writeHead(304, headers);
      response.end();
      return;
    }
    if (!gzip) headers["Content-Length"] = stat.size;
    response.writeHead(200, headers);
    if (request.method === 'HEAD') { response.end(); return; }
    const file = fs.createReadStream(filename);
    if (gzip) await pipeline(file, createGzip({ level: 4 }), response);
    else await pipeline(file, response);
  } catch {
    throw new HttpError(404, "Not found.", "NOT_FOUND");
  }
}

async function servePdf(request, response, filename, downloadName) {
  const stat = await fsp.stat(filename).catch(() => null);
  if (!stat?.isFile()) throw new HttpError(404, "PDF file not found.", "PDF_NOT_FOUND");
  const headers = responseHeaders({
    "Accept-Ranges": "bytes",
    "Content-Type": "application/pdf",
    "Content-Disposition": `inline; filename="${safeDownloadName(downloadName, "paper.pdf")}"`,
  });
  const range = request.headers.range;
  if (!range) {
    response.writeHead(200, { ...headers, "Content-Length": stat.size });
    fs.createReadStream(filename).pipe(response);
    return;
  }
  let parsed;
  try { parsed = pdfByteRange(range, stat.size); }
  catch {
    response.writeHead(416, { ...headers, "Content-Range": `bytes */${stat.size}` });
    response.end();
    return;
  }
  const { start, end } = parsed;
  response.writeHead(206, {
    ...headers,
    "Content-Length": end - start + 1,
    "Content-Range": `bytes ${start}-${end}/${stat.size}`,
  });
  fs.createReadStream(filename, { start, end }).pipe(response);
}

// The paper view's own query (?view=paper with a page, source and annotation), kept across signing in. Every value
// is checked here and again by the page; anything else is dropped.
function paperViewQuery(params) {
  if (params.get("view") !== "paper") return "";
  const query = new URLSearchParams({ view: "paper" });
  const page = params.get("page") || "", source = params.get("source") || "", annotation = params.get("annotation") || "";
  if (/^[1-9]\d{0,4}$/.test(page)) query.set("page", page);
  if (/^(pdf|online:[a-z0-9-]{1,40})$/i.test(source)) query.set("source", source.toLowerCase());
  if (/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(annotation)) query.set("annotation", annotation.toLowerCase());
  if (/^[1-9]\d?$/.test(params.get("askFigure") || "")) query.set("askFigure", params.get("askFigure"));
  return `?${query}`;
}

// The library hash that opens a paper's details, keeping a reply link's comment (public/paper-interface-link.js).
function paperDetailsHash(id, params) {
  const comment = params.get("comment") || "";
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(comment)) return `/#paper=${id}`;
  return `/#paper=${id}&comment=${comment.toLowerCase()}${params.get("target") === "slides" ? "&target=slides" : ""}`;
}

export async function createPaperlibServer(overrides = {}) {
  const config = loadConfig(overrides);
  const restoreJournal = new RestoreJournal(config.dataDir, config.pdfDir);
  await restoreJournal.recover();
  const onlinePdfReader = overrides.onlinePdfReader ?? new OnlinePdfReader();
  const keyFigures = new KeyFigures({ dir: path.join(config.dataDir, "key-figures"), render: overrides.renderOverviewFigure ?? ((bytes, summary) => extractKeyFigure(bytes, summary, config)) });
  const paperFigures = new PaperFigures({ dir: path.join(config.dataDir, "paper-figures"), render: overrides.renderPaperFigures ?? ((bytes) => extractPaperFigures(bytes, config)) });
  const thumbnails = new PaperThumbnails({ dir: path.join(config.dataDir, "thumbnails"), render: overrides.renderThumbnail ?? ((bytes) => renderFirstPage(bytes, config)) });
  const mathRenderer = overrides.mathRenderer ?? new MathRenderer(config);
  if (config.password && config.password.length < ADMIN_PASSWORD_MIN_LENGTH) throw new Error(`PAPERLIB_PASSWORD must contain at least ${ADMIN_PASSWORD_MIN_LENGTH} characters.`);

  const store = new LibraryStore(config);
  const autoTag = identity => config.autoTagImports && ["admin", "editor", "editor-pro"].includes(identity.role);
  await store.initialize();
  const settingsStore = new SettingsStore(config.settingsFile);
  await settingsStore.initialize();
  const projects = new Projects(path.join(config.dataDir, "projects.json"), {
    ownerExists: accountId => accountId === "admin" || Boolean(settingsStore.accountById(accountId)),
  });
  await projects.initialize();
  const venueCatalog = new VenueCatalog(path.join(config.dataDir, "venue-catalog.json"));
  await venueCatalog.initialize();
  const references = new OpenAlexReferences({ settings: () => settingsStore.data.plugins.openAlex, fetcher: overrides.openAlexFetch, now: overrides.referenceNow });
  const accountReader = new AccountReader({ dataDir: config.dataDir, accountIds: () => ['admin', ...settingsStore.data.accounts.map(account => account.id)], fetcher: overrides.readerMetadataFetch });
  await accountReader.initialize();
  // Finder-style tags: each person's tag colours and order, in their own file (tag-preferences.json).
  const tagPreferences = new TagPreferences({ dataDir: config.dataDir });
  await tagPreferences.initialize();
  // Each person's answer language and memory for AI output, in their own file (reading-preferences.json).
  const readingPreferences = new ReadingPreferences({ dataDir: config.dataDir });
  await readingPreferences.initialize();
  // Shared paper variants (notes in other lengths and languages, external research), in paper-variants.json.
  const paperVariants = new PaperVariants({ dataDir: config.dataDir });
  await paperVariants.initialize();
  for (const paperId of Object.keys(paperVariants.snapshot().papers)) if (!store.get(paperId)) await paperVariants.dropPaper(paperId);
  let curatorColorsUndo = null;
  const aiConnection = new AiConnectionStore(config, overrides.aiConnectionOptions);
  await aiConnection.initialize();
  const aiTestRunner = overrides.aiTestRunner ?? runPiWorker;
  let aiTestInProgress = false;
  const agentTokens = new AgentTokens({ file: path.join(config.dataDir, "agent-tokens.json") });
  await agentTokens.initialize();
  const invites = new Invites({ file: path.join(config.dataDir, "invites.json") });
  await invites.initialize();
  for (const accountId of new Set(agentTokens.data.tokens.map((token) => token.accountId))) if (accountId !== "admin" && !settingsStore.accountById(accountId)) await agentTokens.removeAccount(accountId);
  for (const accountId of Object.keys(readingPreferences.snapshot().accounts)) if (accountId !== "admin" && !settingsStore.accountById(accountId)) await readingPreferences.dropAccount(accountId);
  config.resolvePiConnection = () => aiConnection.resolve();
  config.piConnectionModel = () => aiConnection.model();
  config.resolvePiModelChoice = (choice, identity, { personal = true } = {}) => {
    if (choice !== undefined && choice !== 'default' && !['admin', 'editor-pro', 'user-pro'].includes(identity.role))
      throw new HttpError(403, 'Model selection is available to Admin, Editor Pro and User Pro.', 'PI_MODEL_CHOICE_FORBIDDEN');
    return personal ? aiConnection.resolveSelectableModel(choice) : aiConnection.resolveInsightModel(choice);
  };
  const paperAssistant = overrides.paperAssistant ?? new CodexPaperAssistant(config);
  if (typeof paperAssistant.initialize === "function") await paperAssistant.initialize();
  const research = new ResearchWorkspaces(settingsStore, {
    getPaper: id => store.get(id),
    getSummary: id => paperAssistant.data?.sessions?.[id]?.pi?.summary,
    canReadInsights: identity => canReadPi(identity.role, settingsStore.data.piInsightsShared),
  });
  // The same paper sources for Ask with @ papers and the Writer Agent's cited papers (readerPageTexts is defined below;
  // it is only called once requests arrive).
  const relatedSources = createRelatedSources({ getPaper: id => store.get(id), research, pageTexts: paper => readerPageTexts(paper) });
  const piService = new PiPaperService(config, paperAssistant, {
    ...overrides.piOptions,
    onlinePdfReader,
    vocabulary: () => store.data.tagVocabulary,
    // Ask with @ library papers: each paper's abstract, its insights where this account may read them, and the
    // indexed pages that best match the question (never private notes or highlights).
    relatedSources,
    // The asking account's answer language and memory, used only by their own Ask.
    preferences: (accountId) => readingPreferences.get(accountId),
    variants: paperVariants,
    roleFor: (accountId) => accountId === "admin" ? "admin" : settingsStore.accountById(accountId)?.role ?? "archived",
    authorize: (accountId, action) => {
      if (accountId === "admin") return true;
      const account = settingsStore.accountById(accountId);
      return Boolean(account?.enabled && account.approvalStatus === "approved" && canGeneratePi(account.role) && canReadPi(account.role, settingsStore.data.piInsightsShared) && (action !== "ask" || canAskPi(account.role)));
    },
  });
  await piService.initialize();
  const researchGraph = new ResearchGraphRag({ research, papers: () => store.data.papers, summary: id => paperAssistant.data?.sessions?.[id]?.pi?.summary, pi: piService,
    // Defined with the other tag visibility rules below; called only per request.
    paperIdsForTag: (key, identity) => visibleTagPapers(key, identity),
    pagePassages: new PagePassages({ index: () => fulltext?.index ?? null, sameDocument: (paper, doc) => isReaderDocument(paper, doc) }),
    preferences: (accountId) => readingPreferences.get(accountId),
    identityFor: accountId => {
      if (accountId === "admin") return { accountId, role: "admin" };
      const account = settingsStore.accountById(accountId);
      return account?.enabled && account.approvalStatus === "approved" ? { accountId, role: account.role } : null;
    },
  });
  const projectAgent = new ProjectAgent({ projects, pi: piService, library: () => store.data.papers, identityFor: researchGraph.identityFor, references,
    pageTexts: paper => readerPageTexts(paper) });
  const proposals = new ResearchProposals({ file: path.join(config.dataDir, "research-proposals.json") });
  await proposals.initialize();
  const researchAnalysis = new ResearchCanvasAnalysis({ research, pi: piService, identityFor: researchGraph.identityFor, proposals });
  const researchRuns = new ResearchRuns({ research, researchGraph, pi: piService, proposals, identityFor: researchGraph.identityFor });
  const piBatches = new PiBatches({ piService, store, insightState: (paper) => {
    const summary = paperAssistant.data?.sessions?.[paper.id]?.pi?.summary;
    return !summary ? "missing" : summary.fingerprint === paperFingerprint(paper) ? "current" : "outdated";
  } });
  const watches = new ResearchWatches({ file: path.join(config.dataDir, "research-watches.json") });
  const discussionSeen = new DiscussionSeen({ file: path.join(config.dataDir, "discussion-seen.json") });
  // PDF full-text indexing runs only when asked for: startServer() enables it; tests opt in with fakes.
  const fulltextOptions = overrides.fulltext === true ? {} : overrides.fulltext || null;
  const fulltext = fulltextOptions ? new FullTextIndexer({
    index: new FullTextIndex({ file: path.join(config.dataDir, "fulltext.sqlite") }),
    papers: () => store.data.papers,
    pdfDir: config.pdfDir,
    config,
    ...(fulltextOptions.extract ? { extract: fulltextOptions.extract } : {}),
    ...(fulltextOptions.checkSandbox ? { checkSandbox: fulltextOptions.checkSandbox } : {}),
    ...(fulltextOptions.download ? { download: fulltextOptions.download } : {}),
    online: () => settingsStore.data.fulltextOnline !== false,
    doiEnabled: () => settingsStore.data.fulltextDoi && (settingsStore.data.plugins.openAlex.enabled || settingsStore.data.plugins.semanticScholar.enabled),
    resolveDoi: (doi, signal) => doiPdfs(doi, { signal, plugins: () => settingsStore.data.plugins, fetcher: fulltextOptions.metadataFetch }),
  }) : null;
  if (fulltext) await fulltext.start();
  const findPublisherRecord = raw => publisherMetadata(settingsStore.data.plugins.crossref, raw).catch(() => null);
  const publisherSelections = new PublisherSelections();
  const publisher = overrides.publisherAccess ?? (config.publisherSocket ? new PublisherAccess(config, { metadata: findPublisherRecord }) : null);
  function readerPaper(paper) {
    const resolvedPdfUrl = paper && fulltext?.resolvedUrl(paper);
    return resolvedPdfUrl ? { ...paper, resolvedPdfUrl } : paper;
  }
  function pdfAccess(paper) {
    const stored = Boolean(paper.pdf?.storedName);
    const doi = paperDoi(paper);
    const row = fulltext?.index.db ? fulltext.index.doc(paper.id) : null;
    if (fulltext?.pendingOnline.has(paper.id)) fulltext.pendingOnline = new Set([paper.id, ...fulltext.pendingOnline]);
    const pending = fulltext && (fulltext.current === paper.id || fulltext.pending.has(paper.id) || fulltext.pendingOnline.has(paper.id));
    const valid = stored ? row?.source === "stored" && row.key.startsWith(paper.pdf.storedName + ":")
      : fulltext?.matchesSource(paper, row);
    const sources = stored ? [] : onlinePdfSources(readerPaper(paper));
    const status = !fulltext?.active() ? fulltext?.state ?? "off"
      : !stored && !fulltext.online() ? "online-disabled"
      : pending ? "pending" : valid ? row.status
      : !stored && doi && !sources.length && !fulltext.doiEnabled() ? "lookup-disabled" : "not-indexed";
    return { paperId: paper.id, doi, stored, sources, status, pages: valid ? row.pages : 0,
      reason: valid && row.status === "failed" ? row.error : null };
  }
  await watches.initialize();
  await discussionSeen.initialize();
  // Weekly papers run on Terra through the server's Pi login. Tests pass fakes in `overrides.weekly`;
  // only startServer() turns the weekly schedule on.
  const weeklyOptions = overrides.weekly || {};
  const weekly = new WeeklyPapers({
    dir: path.join(config.dataDir, "weekly"),
    topics: () => settingsStore.data.weekly.topics,
    sources: () => settingsStore.data.weekly.sources,
    onIntake: archive => fileWeeklyCandidates(projects, archive),
    autoSchedule: weeklyOptions.schedule === true,
    search: weeklyOptions.search ?? arxivSearchPage,
    readFeed: weeklyOptions.readFeed,
    preflight: weeklyOptions.preflight ?? (async () => { await aiConnection.resolveInsightModel("terra"); }),
    runModel: weeklyOptions.runModel ?? (async ({ prompt, signal }) => {
      const chosen = await aiConnection.resolveInsightModel("terra");
      return runPiWorker({ prompt, signal, config: { ...config, piProvider: chosen.provider, piModel: chosen.model, piConnectionModel: () => chosen, resolvePiConnection: () => null } });
    }),
    model: "Terra",
    ...(weeklyOptions.now ? { now: weeklyOptions.now } : {}),
  });
  await weekly.initialize();
  const magazine = new MagazineStore({ dir: path.join(config.dataDir, "magazine"), ...(weeklyOptions.now ? { now: weeklyOptions.now } : {}) });
  await magazine.initialize();
  for (const accountId of Object.keys(magazine.snapshotProgress().accounts)) if (accountId !== "admin" && !settingsStore.accountById(accountId)) await magazine.dropAccount(accountId);
  if (weeklyOptions.schedule) weekly.start();
  // Map watches: after papers are created, matching ones leave a proposal in each watching owner's inbox.
  // Runs in the background through one queue, never calls a model, and never affects the request that added
  // the papers. Each owner and paper is isolated: one failure or full inbox does not stop other notices.
  const watchPaper = async (watch, identity, prepared, signature, snapshot, paper, words) => {
    if (watch.notified.includes(paper.id) || Date.parse(paper.createdAt) < Date.parse(watch.since)) return;
    const match = matchPrepared(paper, prepared, words);
    if (!match) return;
    const waiting = proposals.list(watch.accountId, { workspaceId: watch.workspaceId })
      .filter((set) => set.source.kind === "watch" && set.counts.pending && !proposals.isStale(proposals.get(watch.accountId, set.id))).length;
    // Five waiting notices per map is a deliberate limit: record the paper so it is not suggested later.
    if (waiting >= 5) { await watches.markNotified(watch.accountId, watch.workspaceId, paper.id); return; }
    // A full inbox is not the paper's fault: leave it unrecorded so a later run can still deliver it.
    if (!proposals.canCreate(watch.accountId)) return;
    const context = research.context(paper.id, identity);
    if (!context?.fields?.abstract?.[0]) return;
    const report = parseResearchAnalysis({
      summary: `New paper "${paper.title}" may bear on this map (shared terms: ${match.shared.slice(0, 6).join(", ")}).`,
      strengths: [], concerns: [],
      limitations: ["Matched by shared words only; check whether the paper is really relevant."],
      recommendations: [{ type: "add_evidence", reason: "Added to the library after you started watching this map.", caveat: "", nodeIds: [], evidenceIds: [], proposal: { paperId: paper.id, field: "abstract", index: 0, version: context.versions.abstract, position: "unresolved", note: "", connectTo: match.nodeId, relation: "may inform" } }],
    }, snapshot, { mode: "agent", evidenceSource: (id) => research.context(id, identity) });
    await proposals.create({ accountId: watch.accountId, workspaceId: watch.workspaceId, signature, source: { kind: "watch", name: "Map watch" }, report });
    await watches.markNotified(watch.accountId, watch.workspaceId, paper.id);
  };
  const runWatches = async (paperIds) => {
    const papers = paperIds.map((id) => store.get(id)).filter(Boolean).map((paper) => ({ paper, words: paperTerms(paper) }));
    for (const watch of watches.all()) {
      try {
        const identity = researchGraph.identityFor(watch.accountId);
        if (!identity || !["admin", "editor", "editor-pro", "user", "user-pro"].includes(identity.role)) continue;
        let workspace;
        try { workspace = research.get(watch.workspaceId, identity); }
        catch (error) { if (error.status === 404) await watches.removeWorkspace(watch.accountId, watch.workspaceId); continue; }
        const { snapshot, signature } = researchAnalysisSnapshot(workspace, research, identity);
        const prepared = prepareMap(snapshot);
        for (const [index, { paper, words }] of papers.entries()) {
          // Yield regularly so a large import never stalls other requests.
          if (index % 50 === 49) await new Promise((resolve) => setImmediate(resolve));
          try { await watchPaper(watch, identity, prepared, signature, snapshot, paper, words); }
          catch (error) { console.error("Map watch notice failed:", error.message); }
        }
      } catch (error) {
        console.error("Map watch failed:", error.message);
      }
    }
  };
  let watchQueue = Promise.resolve();
  const notifyWatches = (paperIds) => {
    if (!paperIds.length || !watches.data.watches.length) return;
    watchQueue = watchQueue.then(() => new Promise((resolve) => setImmediate(resolve))).then(() => runWatches(paperIds)).catch((error) => console.error("Map watch notice failed:", error.message));
  };
  proposals.isStale = (set) => {
    const identity = researchGraph.identityFor(set.accountId);
    try { return !identity || proposalState(set, identity) !== "current"; } catch { return true; }
  };
  // A proposal set is current while the saved map keeps the content and sources it was made for; layout moves do not count.
  const proposalState = (set, identity) => {
    let workspace;
    try { workspace = research.get(set.workspaceId, identity); } catch (error) { if (error.status === 404) return "missing"; throw error; }
    try { return researchAnalysisSnapshot(workspace, research, identity).signature === set.signature ? "current" : "stale"; } catch { return "stale"; }
  };
  const proposalSets = async (identity, workspaceId) => {
    const sets = [];
    for (const summary of proposals.list(identity.accountId, workspaceId ? { workspaceId } : {})) {
      const state = proposalState(proposals.get(identity.accountId, summary.id), identity);
      if (state === "missing") { await proposals.removeWorkspace(identity.accountId, summary.workspaceId); continue; }
      sets.push({ ...summary, state });
    }
    return sets;
  };
  const slidesService = new GeneratedSlidesService(config, paperAssistant, {
    ...overrides.slidesOptions,
    getPaper: id => readerPaper(store.get(id)), onlinePdfReader, mathRenderer,
    authorize: accountId => piService.authorize(accountId, "summarize"),
    runner: overrides.slidesOptions?.runner ?? piService.runner,
    usage: piService.usage,
    schedule: work => { const task = piService.queue.catch(() => {}).then(work); piService.queue = task.catch(() => {}); return task; },
  });
  // Writer's agent turns: same Pi rules, allowance, queue and pauses as asking Pi about a paper.
  const writerAgent = new WriterAgentService(config, {
    settings: () => settingsStore.data.writerAgent,
    resolveModel: (choice, identity, options) => config.resolvePiModelChoice(choice, identity, options),
    models: () => aiConnection.selectableModels(),
    papers: relatedSources,
    ...overrides.writerAgentOptions,
    usage: piService.usage,
    authorize: (accountId, action) => piService.authorize(accountId, action),
    isPaused: () => piService.paused,
  });
  // Writer project templates: bundled venue kits and the Admin's uploads (one list for the Writing page and Writer).
  const writerTemplates = new WriterTemplates({ settingsStore, dataDir: config.dataDir, ...(overrides.writerTemplateKits ? { kitsDir: overrides.writerTemplateKits } : {}) });
  const templateFail = (error) => { if (error instanceof TemplateError) throw new HttpError(error.status, error.message, error.code); throw error; };
  if (!settingsStore.data.passwordHash && !config.password && !config.passwordHash) {
    throw new Error(`Set PAPERLIB_PASSWORD (${ADMIN_PASSWORD_MIN_LENGTH}+ characters) or PAPERLIB_PASSWORD_HASH before starting Paperlib Web.`);
  }
  const verifyConfiguredPassword = (password) => {
    const mutableHash = settingsStore.data.passwordHash;
    return verifyPassword(password, mutableHash ? "" : config.password, mutableHash || config.passwordHash);
  };
  const adminIdentity = () => ({ accountId: "admin", username: "admin", displayName: "Admin", role: "admin" });
  const writerSso = createWriterSso({ secret: config.writerSsoSecret, writingBase: config.writingBase });
  const writerSections = createWriterSections({ origin: config.writerPrivateUrl, secret: config.writerSsoSecret, writingBase: config.writingBase });
  const writerProjects = createWriterProjects({ origin: config.writerPrivateUrl, secret: config.writerSsoSecret, writingBase: config.writingBase });
  // Import from Overleaf: what each started import is for (the paper to add, the map to hand over), by account and job,
  // and the paper's addition as a promise, so polls at the same moment add it once. Never the token. In memory only; the
  // newest 500, each for 6 hours.
  const overleafImports = new Map();
  // Import from Overleaf, per account (src/account-window.mjs): the page's reads, tokens added, imports started and an
  // import's polls (every 2 s). overrides.overleafLimits replaces any of them ({ points, ms }).
  const overleafLimits = { read: { points: 120, ms: 60_000 }, tokens: { points: 10, ms: 60_000 }, import: { points: 10, ms: 600_000 }, poll: { points: 60, ms: 60_000 } };
  for (const kind of Object.keys(overleafLimits)) if (overrides.overleafLimits?.[kind]) overleafLimits[kind] = overrides.overleafLimits[kind];
  const overleafWindows = Object.fromEntries(Object.entries(overleafLimits).map(([kind, limit]) => [kind, createAccountWindow(limit)]));
  const OVERLEAF_LIMITED = {
    read: "Too many requests for Import from Overleaf. Wait a minute and try again.",
    tokens: "Too many tokens added in a short time. Wait a minute and try again.",
    import: "Too many imports started in a short time. Wait a few minutes and try again.",
    poll: "Too many checks on this import. It carries on in Writer; wait a minute and look again.",
  };
  const overleafLimit = (kind, accountId) => { if (!overleafWindows[kind].take(accountId)) throw new HttpError(429, OVERLEAF_LIMITED[kind], "WRITING_IMPORT_RATE_LIMIT"); };
  const rememberImport = (accountId, job, { paperId, mapId }) => {
    const key = accountId + ":" + job, previous = overleafImports.get(key), now = Date.now();
    overleafImports.delete(key);
    overleafImports.set(key, { at: now, paperId, mapId, added: previous && previous.paperId === paperId ? previous.added : null });
    for (const [old, memo] of overleafImports) { if (overleafImports.size <= 500 && now - memo.at < 6 * 3600e3) break; overleafImports.delete(old); }
  };
  // Who may use Writer once LitraLib sign-in is on: enabled, approved Admin, Editor Pro and Editor accounts.
  const writerAccount = (accountId) => {
    if (accountId === "admin") return { accountId: "admin", username: "admin", displayName: "Admin", email: "", role: "admin" };
    const account = typeof accountId === "string" ? settingsStore.accountById(accountId) : null;
    if (!account || account.approvalStatus !== "approved" || !account.enabled || !writerSso.allowedRole(account.role)) return null;
    return { accountId: account.id, username: account.username, displayName: account.displayName, email: account.email || "", role: account.role };
  };
  // Bumped by every LitraLib sign-out or password change; Writer ends its session when it changes (sign out together).
  const librarySessionVersion = (accountId) => accountId === "admin" ? settingsStore.data.sessionVersion : settingsStore.accountById(accountId)?.sessionVersion ?? 0;
  const writingAllowed = (identity) => writerSso.enabled ? writerSso.allowedRole(identity?.role) : Boolean(identity) && identity.role !== "visitor";
  const capabilitiesFor = (identity) => {
    const account = identity?.accountId && identity.accountId !== "admin" ? settingsStore.accountById(identity.accountId) : null;
    return {
      pdfUpload: Boolean(config.pdfUploadEnabled && identity?.role === "admin"),
      slidesUpload: Boolean(config.pdfUploadEnabled && ["admin", "editor", "editor-pro"].includes(identity?.role)),
      pdfUploadMaxBytes: config.maxPdfBytes,
      profileEdit: Boolean(account?.approvalStatus === "approved"),
    };
  };
  const assertPdfUploadEnabled = () => { if (!config.pdfUploadEnabled) throw new HttpError(403, "PDF uploads are currently disabled.", "PDF_UPLOAD_DISABLED"); };
  const sessionActivity = new SessionActivity(overrides.sessionClock);
  const issueSession = (version, identity, request) => {
    const oldToken = request ? readSessionCookie(request) : "";
    const minutes = sessionActivity.get(oldToken)?.minutes ?? DEFAULT_IDLE_MINUTES;
    const token = createSession(config.sessionSecret, config.sessionHours, version, identity);
    try { sessionActivity.register(token, sessionPayload(token, config.sessionSecret).exp, minutes); }
    catch { throw new HttpError(503, "Too many active sessions. Try again later.", "SESSION_LIMIT"); }
    return token;
  };
  const resolveIdentity = (request) => {
    const token = readSessionCookie(request);
    const signed = sessionPayload(token, config.sessionSecret);
    if (!signed || !sessionActivity.get(token)) return null;
    if (signed.accountId === "admin" && signed.role === "admin" && signed.version === settingsStore.data.sessionVersion) {
      return adminIdentity();
    }
    const account = settingsStore.accountById(signed.accountId);
    const pendingAccess = account?.approvalStatus === "pending" && settingsStore.data.signup.pendingVisitorAccess;
    const approvedAccess = account?.approvalStatus === "approved" && account.enabled;
    if (!account || (!pendingAccess && !approvedAccess) || account.role !== signed.role || account.sessionVersion !== signed.version) return null;
    return {
      accountId: account.id,
      username: account.username,
      displayName: account.displayName,
      role: account.role,
    };
  };
  // Agent tokens bind to a fingerprint of the sign-in credential (not sessionVersion, which every sign-out bumps):
  // a password change, role change, disabled or deleted account stops them; signing out does not.
  const credentialFor = (identity) => {
    const secret = identity.accountId === "admin"
      ? settingsStore.data.passwordHash || config.passwordHash || config.password || ""
      : settingsStore.accountById(identity.accountId)?.passwordHash || "";
    return crypto.createHash("sha256").update(identity.accountId + "\0" + secret).digest("hex").slice(0, 32);
  };
  const resolveAgentIdentity = (request) => {
    const header = String(request.headers.authorization ?? "").trim();
    const match = header.match(/^Bearer\s+(\S+)$/i);
    const token = match ? agentTokens.authenticate(match[1]) : null;
    const invalid = () => new HttpError(401, "A valid agent token is required.", "AGENT_TOKEN_INVALID");
    if (!token) throw invalid();
    let identity;
    if (token.accountId === "admin") {
      if (token.role !== "admin") throw invalid();
      identity = adminIdentity();
    } else {
      const account = settingsStore.accountById(token.accountId);
      const pendingAccess = account?.approvalStatus === "pending" && settingsStore.data.signup.pendingVisitorAccess;
      const approvedAccess = account?.approvalStatus === "approved" && account.enabled;
      if (!account || (!pendingAccess && !approvedAccess) || account.role !== token.role) throw invalid();
      identity = { accountId: account.id, username: account.username, displayName: account.displayName, role: account.role };
    }
    if (token.credential !== credentialFor(identity)) throw invalid();
    if (identity.role === "visitor") throw invalid();
    return { identity, token };
  };
  const presentPaper = (paper, identity) => {
    const { privateTagsByOwner, starredBy, priorityByOwner, readingStatusByOwner, readerAnnotationsByOwner, communityComments, slides, ...publicPaper } = identity.role === "visitor" ? paper : readerPaper(paper);
    return {
      ...publicPaper,
      ...(publisher && identity.role === "admin" && (/^10\.(1109|1145|1007|1016|1038|1002|1111|1371|1186)\//.test(paperDoi(paper)) || publisherUrl(paper.url)) ? { publisherReader: true } : {}),
      ...(identity.role !== "visitor" && slides ? { slides } : {}),
      flagged: identity.role === "visitor" ? false : (starredBy ?? []).includes(identity.accountId),
      priority: identity.role === "visitor" ? 0 : Number(priorityByOwner?.[identity.accountId]) || 0,
      readingStatus: identity.role === "visitor" ? "" : readingStatusByOwner?.[identity.accountId] ?? "",
      privateTags: identity.role === "visitor" ? [] : [...(privateTagsByOwner?.[identity.accountId] ?? [])],
      sharedTags: identity.role === "visitor" ? [] : visibleSharedTagsForPaper(paper.id, identity).map((tag) => tag.name),
      owner: identity.role === "visitor" ? { id: "", name: "Contributor" } : { id: paper.ownerId, name: settingsStore.accountLabel(paper.ownerId) },
      permissions: {
        canEdit: canModifyPaper(identity, paper),
        canDelete: canDeletePaper(identity, paper),
        canEditTitleAbbr: identity.role !== "visitor",
        canUseCodex: identity.role === "admin",
      },
    };
  };
  // Paper page (Abstract view): the paper as this account may see it; the insight's reading fields only for
  // accounts allowed to read insights, labelled current or outdated; and only this account's research maps.
  const INSIGHT_PAGE_FIELDS = ["tldr", "problem", "method", "contributions", "results", "limitations", "takeaways", "readingGuide", "keywords", "equations"];
  // The PDF a thumbnail or overview figure may be made from: the stored PDF for every reader, the paper's
  // public online PDF for members only (Visitors never cause an online fetch).
  const figurePdfSource = (paper, identity) => {
    if (paper.pdf?.storedName) return { stored: true, fingerprint: `pdf:${paper.pdf.storedName}:${paper.pdf.size ?? ""}`, load: () => fsp.readFile(path.join(config.pdfDir, paper.pdf.storedName)) };
    const online = identity.role !== "visitor" ? onlinePdfSources(readerPaper(paper))[0] : null;
    return online ? { stored: false, fingerprint: `online:${online.url}`, load: () => onlinePdfReader.get(online, "thumbnails") } : null;
  };
  const readableSummary = (paper, identity) => identity.role !== "visitor" && canReadPi(identity.role, settingsStore.data.piInsightsShared)
    ? paperAssistant.data?.sessions?.[paper.id]?.pi?.summary ?? null : null;
  // Overview page markers from the full-text index, cached per paper, indexed text and insight version.
  const pageMarkerCache = new Map();
  // Whether indexed text ({ source, key }) is of the PDF the reader opens for this paper.
  const isReaderDocument = (paper, doc) => paper.pdf?.storedName
    ? doc.source === "stored" && doc.key.startsWith(`${paper.pdf.storedName}:`)
    : doc.source === "online" && (doc.key === onlinePdfSources(paper)[0]?.url || Boolean(fulltext?.resolvedUrl(paper, doc)));
  // Indexed page text of the PDF the reader opens (the stored PDF, else the first online PDF), so a
  // marker's p.N is that PDF's page; null when the index holds text from any other document.
  const readerPageTexts = (paper) => {
    // Readable while indexing continues elsewhere: an indexed paper's pages are already complete.
    if (!fulltext?.index?.db) return null;
    let texts;
    try { texts = fulltext.index.pageTexts(paper.id); } catch { return null; }
    if (!texts?.pages.length) return null;
    return isReaderDocument(paper, texts) ? texts : null;
  };
  const overviewMarkers = (paper, summary) => {
    const texts = readerPageTexts(paper);
    if (!texts) return null;
    const key = `${paper.id}\n${texts.source}\n${texts.key}\n${summaryFingerprint(summary)}`;
    if (!pageMarkerCache.has(key)) {
      if (pageMarkerCache.size >= 300) pageMarkerCache.delete(pageMarkerCache.keys().next().value);
      // Overview paragraphs, then each equation's source excerpt and each reading-guide step.
      const equations = Array.isArray(summary.equations) ? summary.equations : [];
      const guide = Array.isArray(summary.readingGuide) ? summary.readingGuide : [];
      const extra = matchPages([...equations.map((item) => String(item?.sourceQuote ?? "")), ...guide.map(String)], texts.pages);
      pageMarkerCache.set(key, { ...overviewPageMarkers(summary, texts.pages), equations: extra.slice(0, equations.length), readingGuide: extra.slice(equations.length) });
    }
    return pageMarkerCache.get(key);
  };
  // Ask answers with page markers: { pages: [page or 0 per paragraph] } on each answer, added to the
  // response only (history() also feeds Pi's prompt, which must not carry markers). One match per response.
  const withAnswerPages = (paper, history) => {
    const messages = history.messages;
    if (!messages?.length) return history;
    const texts = readerPageTexts(paper);
    const answers = messages.filter((message) => message.role === "assistant");
    if (!texts || !answers.length) return history;
    const blocks = answers.map((message) => answerParagraphs(message.content));
    const found = matchPages(blocks.flat(), texts.pages);
    let position = 0;
    const pages = new Map(answers.map((message, index) => [message, blocks[index].map(() => found[position++])]));
    return { ...history, messages: messages.map((message) => pages.has(message) ? { ...message, pages: pages.get(message) } : message) };
  };
  // The saved Pi insight as this account may read it: restricted (visitor or policy), missing, or current/outdated
  // against the paper's fingerprint. One rule for the paper page and Writer's reading notes.
  const insightsRestricted = (identity) => identity.role === "visitor" || !canReadPi(identity.role, settingsStore.data.piInsightsShared);
  const insightFor = (paper, identity, { pages = false } = {}) => {
    if (insightsRestricted(identity)) return { status: "restricted" };
    const summary = paperAssistant.data?.sessions?.[paper.id]?.pi?.summary;
    if (!summary) return { status: "missing" };
    return {
      status: summary.fingerprint === paperFingerprint(paper) ? "current" : "outdated",
      createdAt: typeof summary.createdAt === "string" ? summary.createdAt : "",
      summary: Object.fromEntries(INSIGHT_PAGE_FIELDS.filter((field) => summary[field] !== undefined).map((field) => [field, structuredClone(summary[field])])),
      ...(pages ? { pages: overviewMarkers(paper, summary) ?? {} } : {}),
    };
  };
  // Page markers for a stored variant, in the content's shape: a note's tldr and each point, a research entry's
  // priorWork and gap quotes; 0 means no marker. Same page text and cache as the overview markers; response only.
  const variantPages = (paper, key, entry) => {
    const { content } = entry;
    const blocks = entry.kind === "note"
      ? [[content.tldr], ...content.sections.map((section) => section.points)]
      : [content.priorWork.map((item) => item.sourceQuote), content.gaps.map((item) => item.sourceQuote)];
    const flat = blocks.flat(), texts = readerPageTexts(paper);
    let found = flat.map(() => 0);
    if (texts) {
      // A blank (unverified) quote has no words, so matchPages gives it 0.
      const cacheKey = `${paper.id}\n${texts.source}\n${texts.key}\nvariant:${key}\n${crypto.createHash("sha256").update(JSON.stringify(content)).digest("hex")}`;
      if (!pageMarkerCache.has(cacheKey)) {
        if (pageMarkerCache.size >= 300) pageMarkerCache.delete(pageMarkerCache.keys().next().value);
        pageMarkerCache.set(cacheKey, matchPages(flat, texts.pages));
      }
      found = pageMarkerCache.get(cacheKey);
    }
    let position = 0;
    const [first, ...rest] = blocks.map((block) => block.map(() => found[position++]));
    return entry.kind === "note" ? { tldr: first[0], sections: rest } : { priorWork: first, gaps: rest[0] };
  };
  const paperVariantsFor = (paper) => Object.fromEntries(Object.entries(paperVariants.get(paper.id)).map(([key, entry]) => [key, {
    status: entry.fingerprint === paperFingerprint(paper) ? "current" : "outdated",
    createdAt: entry.createdAt, content: entry.content, pages: variantPages(paper, key, entry),
  }]));
  const paperPageData = (paper, identity) => {
    const insight = insightFor(paper, identity, { pages: true });
    return {
      paper: { ...presentPaper(paper, identity), ...paperCardFields(paper, identity) },
      insight,
      researchMaps: identity.role === "visitor" ? [] : research.citing(paper.id, identity),
      figure: { available: Boolean(insight.summary && figurePdfSource(paper, identity)) },
      // The figures gallery is the PDF's own content: available to whoever may read the PDF.
      figures: { available: Boolean(figurePdfSource(paper, identity)) },
      // Facts from the indexed text of the PDF the reader opens; null when not indexed.
      facts: { pages: identity.role === "visitor" && !paper.pdf ? null : readerPageTexts(paper)?.pages.length ?? null },
    };
  };
  // Library card extras: the insight's one-line summary only for accounts allowed to read insights,
  // and the paper discussion's size, which every signed-in reader can already see.
  const paperCardFields = (paper, identity) => {
    const tldr = canReadPi(identity.role, settingsStore.data.piInsightsShared) ? paperAssistant.data?.sessions?.[paper.id]?.pi?.summary?.tldr : "";
    const discussionCount = (paper.communityComments ?? []).filter((item) => item.target === "paper" && !item.version).length;
    return { insightTldr: typeof tldr === "string" ? tldr.slice(0, 600) : "", discussionCount };
  };
  const canAccessSharedTag = (tag, identity) => identity.role === "admin" || tag.ownerId === identity.accountId || tag.memberIds.includes(identity.accountId);
  // The tags this person may see (and so colour): every public tag, their own private tags, the shared tags they can open.
  const visibleTagKeys = (identity) => {
    const keys = new Set(store.listFolders().map((name) => `public:${name}`));
    for (const name of store.listPrivateTags(identity.accountId)) keys.add(`private:${name}`);
    for (const paper of store.data.papers) for (const name of paper.privateTagsByOwner?.[identity.accountId] ?? []) keys.add(`private:${name}`);
    for (const tag of settingsStore.data.sharedTags) if (canAccessSharedTag(tag, identity)) keys.add(`shared:${tag.id}`);
    return keys;
  };
  // The papers of one tag key ("public:<name>", "private:<name>" or "shared:<id>") under the same rules as tag search
  // (searchTagsFor): public tags for everyone; private and shared tags never for Visitors, private tags only for their
  // owner, shared tags only for those who can open them. [] for a visible tag with no papers; null for an unknown or
  // invisible key, which callers answer as not found.
  const visibleTagPapers = (key, identity) => {
    const split = typeof key === "string" ? key.indexOf(":") : -1;
    if (split < 1) return null;
    const kind = key.slice(0, split), name = key.slice(split + 1);
    if (kind === "public") return store.listFolders().includes(name) ? store.data.papers.filter((paper) => (paper.folders ?? []).includes(name)).map((paper) => paper.id) : null;
    if (identity.role === "visitor") return null;
    if (kind === "private") return visibleTagKeys(identity).has(key) ? store.data.papers.filter((paper) => (paper.privateTagsByOwner?.[identity.accountId] ?? []).includes(name)).map((paper) => paper.id) : null;
    if (kind !== "shared") return null;
    const tag = settingsStore.sharedTagById(name);
    return tag && canAccessSharedTag(tag, identity) ? tag.paperIds.filter((id) => store.get(id)) : null;
  };
  // The tags this person can see as {key, kind, name, count}; count is the papers they can see under it, from the same
  // visibleTagPapers rules, so the list and a scoped search can never disagree.
  const visibleTagList = (identity) => {
    const byName = (a, b) => a.name.localeCompare(b.name);
    const entry = (key, kind, name) => ({ key, kind, name, count: visibleTagPapers(key, identity)?.length ?? 0 });
    const privateNames = identity.role === "visitor" ? [] : [...visibleTagKeys(identity)].filter((key) => key.startsWith("private:")).map((key) => key.slice(8));
    const shared = identity.role === "visitor" ? [] : settingsStore.data.sharedTags.filter((tag) => canAccessSharedTag(tag, identity));
    return [
      ...store.listFolders().map((name) => entry(`public:${name}`, "public", name)),
      ...privateNames.map((name) => entry(`private:${name}`, "private", name)).sort(byName),
      ...shared.map((tag) => entry(`shared:${tag.id}`, "shared", tag.name)).sort(byName),
    ];
  };
  const visibleTagPreferences = (identity) => {
    const keys = visibleTagKeys(identity), { colors, order } = tagPreferences.get(identity.accountId);
    return { colors: Object.fromEntries(Object.entries(colors).filter(([key]) => keys.has(key))), order: order.filter((key) => keys.has(key)) };
  };
  const visibleSharedTagsForPaper = (paperId, identity) => settingsStore.data.sharedTags
    .filter((tag) => canAccessSharedTag(tag, identity) && tag.paperIds.includes(paperId));
  // The viewer's tags for the shared library matcher: folder abbreviations for everyone, private and
  // shared tags only for the accounts that can see them.
  const searchTagsFor = (identity) => {
    const shared = new Map();
    if (identity.role !== "visitor") {
      for (const tag of settingsStore.data.sharedTags) {
        if (!canAccessSharedTag(tag, identity)) continue;
        for (const paperId of tag.paperIds) shared.set(paperId, [...(shared.get(paperId) ?? []), tag.name]);
      }
    }
    return (paper) => ({
      tagAbbreviations: (paper.folders ?? []).map((name) => store.data.folderAbbreviations[name]).filter(Boolean),
      privateTags: identity.role === "visitor" ? [] : (paper.privateTagsByOwner?.[identity.accountId] ?? []),
      sharedTags: shared.get(paper.id) ?? [],
    });
  };
  const canEditSharedTag = canAccessSharedTag;
  const canDeleteSharedTag = (tag, identity) => identity.role === "admin" || tag.ownerId === identity.accountId;
  const eligibleSharedTagRecipients = (identity) => [
    ...(identity.accountId === "admin" ? [] : [{ id: "admin", displayName: "Admin", role: "admin" }]),
    ...settingsStore.publicAccounts()
      .filter((account) => account.id !== identity.accountId && account.enabled && account.approvalStatus === "approved" && ["editor", "editor-pro", "user", "user-pro"].includes(account.role))
      .map((account) => ({ id: account.id, displayName: account.displayName, role: account.role })),
  ].sort((left, right) => left.displayName.localeCompare(right.displayName));
  const validateSharedMemberIds = (value, ownerId, identity) => {
    if (!Array.isArray(value)) throw new HttpError(400, "Shared tag members must be a list.", "INVALID_SHARED_TAG_MEMBERS");
    const ids = [...new Set(value.map((id) => String(id ?? "").trim()).filter(Boolean))];
    if (ids.length > 100) throw new HttpError(400, "Share with at most 100 accounts.", "SHARED_TAG_MEMBER_LIMIT");
    const eligible = new Set(eligibleSharedTagRecipients(identity).map((account) => account.id));
    eligible.add(identity.accountId);
    if (ids.some((id) => !eligible.has(id))) throw new HttpError(400, "Choose only active Admin, Editor, or User accounts.", "INVALID_SHARED_TAG_MEMBER");
    return ids.filter((id) => id !== ownerId);
  };
  const validateSharedPaperIds = (value) => {
    if (!Array.isArray(value)) throw new HttpError(400, "Shared tag papers must be a list.", "INVALID_SHARED_TAG_PAPERS");
    const ids = [...new Set(value.map((id) => String(id ?? "").trim()).filter(Boolean))];
    if (ids.length > 20_000) throw new HttpError(400, "A shared tag can contain at most 20,000 papers.", "SHARED_TAG_PAPER_LIMIT");
    if (ids.some((id) => !store.get(id))) throw new HttpError(400, "One or more selected papers no longer exist.", "INVALID_SHARED_TAG_PAPER");
    return ids;
  };
  const presentSharedTag = (tag, identity) => ({
    id: tag.id,
    name: tag.name,
    owner: { id: tag.ownerId, name: settingsStore.accountLabel(tag.ownerId) },
    members: tag.memberIds.map((id) => ({ id, name: settingsStore.accountLabel(id) })),
    paperIds: tag.paperIds.filter((id) => Boolean(store.get(id))),
    createdAt: tag.createdAt,
    updatedAt: tag.updatedAt,
    permissions: { canEdit: canEditSharedTag(tag, identity), canDelete: canDeleteSharedTag(tag, identity) },
  });

  const loginAttempts = new Map();
  const passwordHintAttempts = new Map();
  const signupAttempts = new Map();
  const annotationAttempts = new Map();
  const scrapePaper = overrides.scrapePaper ?? (async raw => {
    const canonical = publisherUrl(raw);
    if (canonical && ['link.springer.com', 'www.nature.com'].includes(new URL(canonical).hostname)) {
      const candidate = await findPublisherRecord(canonical);
      if (candidate) return candidate;
    }
    return scrapePaperUrl(raw, { publisherMetadata: findPublisherRecord });
  });
  const lookupPaperMetadata = overrides.lookupMetadata ?? lookupMetadata;
  // The page that names a PDF's paper: page 1, or page 2 as well after a nearly empty cover. "" when unreadable.
  const readPdfText = overrides.extractPdfText ?? extractPdfText;
  async function firstPageText(body) {
    const folder = await fsp.mkdtemp(path.join(os.tmpdir(), "litralib-pdf-import-"));
    try {
      const filename = path.join(folder, "paper.pdf");
      await fsp.writeFile(filename, body, { mode: 0o600 });
      const { pages } = await readPdfText(filename, { config });
      return (pages[0] ?? "").length < 200 ? pages.slice(0, 2).join("\n") : pages[0];
    } catch { return ""; }
    finally { await fsp.rm(folder, { recursive: true, force: true }); }
  }
  const onlineSearchBuckets = new Map();
  let activePublicLookups = 0;
  function assertDiscoverySession(request, identity) {
    if (!identity || resolveIdentity(request)?.accountId !== identity.accountId) {
      throw new HttpError(401, "Authentication required.", "AUTH_REQUIRED");
    }
  }
  function admitDiscoveryLookup(request) {
    const address = clientAddress(request);
    const now = Date.now();
    const bucket = onlineSearchBuckets.get(address) ?? { starts: 0, until: 0 };
    if (bucket.until <= now) Object.assign(bucket, { starts: 0, until: now + 60_000 });
    if (bucket.starts >= 24 || activePublicLookups >= 8) {
      throw new HttpError(429, "Online search is busy. Try again shortly.", "DISCOVERY_RATE_LIMIT");
    }
    bucket.starts++;
    activePublicLookups++;
    onlineSearchBuckets.delete(address);
    onlineSearchBuckets.set(address, bucket);
    if (onlineSearchBuckets.size > 2_000) onlineSearchBuckets.delete(onlineSearchBuckets.keys().next().value);
    return () => { activePublicLookups--; };
  }
  async function paperReferences(paper, params, request) {
    const release = admitDiscoveryLookup(request);
    try {
      return await references.inspect(paper, { direction: params.get("direction"), offset: params.get("offset") });
    } finally { release(); }
  }
  function presentReferences(data) {
    const report = { ...data, ...(data.work ? { work: bibliographyRecord(data.work, "openAlex") } : {}) };
    if (!data.edges) return report;
    const rows = store.data.papers;
    return { ...report, edges: data.edges.map(edge => {
      const work = bibliographyRecord(edge.work, "openAlex");
      const id = work.doi && rows.find(paper => String(paper.doi || "").toLowerCase() === work.doi.toLowerCase())?.id;
      return { ...edge, work: { ...work, title: work.title || work.openAlexId, ...(id ? { libraryId: id } : {}) } };
    }) };
  }
  const findGithubRepositories = overrides.searchGithubRepositories ?? searchGithubRepositories;

  const handleAgentApi = createAgentApi({ agentTokens, resolveAgentIdentity, deps: { HttpError, apiSuccess, readJson, store, pdfAccess, publisher, publisherSelections, research, researchGraph, settingsStore, paperAssistant, presentPaper, searchTagsFor, visibleTagList, visibleTagPapers, canReadPi, paperFingerprint, proposals, researchAnalysisSnapshot, parseResearchAnalysis } });
  let maintenance = false;
  let restoring = false;
  let restoreRecoveryRequired = false;
  const mutations = new Map();
  const drainMutations = excluded => Promise.all([...mutations].filter(([response]) => response !== excluded).map(([, done]) => done));
  const server = http.createServer(async (request, response) => {
    const startedAt = performance.now();
    let finishMutation;
    response.on("finish", () => {
      if (request.url?.startsWith("/api/")) {
        console.info(`${request.method} ${request.url.split("?")[0]} ${response.statusCode} ${Math.round(performance.now() - startedAt)}ms`);
      }
    });

    try {
      const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
      const pathname = decodeURIComponent(url.pathname);
      const method = request.method ?? "GET";
      if ((restoring || restoreRecoveryRequired) && pathname.startsWith('/api/') && !['/api/health', '/api/admin/restore-status'].includes(pathname)) {
        throw new HttpError(503, restoreRecoveryRequired ? 'Restart the server to recover the interrupted restore.' : 'Restore is in progress.', 'RESTORE_BUSY');
      }
      if (maintenance && !['GET', 'HEAD', 'OPTIONS'].includes(method)) throw new HttpError(503, 'Maintenance is in progress. Retry shortly.', 'MAINTENANCE_BUSY');
      if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
        const { promise, resolve } = Promise.withResolvers();
        mutations.set(response, promise);
        finishMutation = resolve;
      }

      if (httpsRequired(request, config.publicOrigin)) {
        if (!["GET", "HEAD"].includes(method)) throw new HttpError(403, "HTTPS is required. Open the secure website before sending data.", "HTTPS_REQUIRED");
        response.writeHead(301, responseHeaders({ Location: secureLocation(config.publicOrigin, url) }));
        response.end(); return;
      }

      if (method === "GET" && pathname === "/" && (url.searchParams.has("username") || url.searchParams.has("password"))) {
        response.writeHead(303, responseHeaders({
          Location: "/",
          "Cache-Control": "no-store",
          "Clear-Site-Data": "\"cache\"",
        }));
        response.end();
        return;
      }

      if (method === "GET" && pathname === "/api/health") {
        apiSuccess(response, { status: "ok" });
        return;
      }

      if (method === "GET" && pathname === "/api/session/password-hint-policy") {
        apiSuccess(response, { enabled: settingsStore.data.passwordHintsEnabled });
        return;
      }

      if (method === "GET" && pathname === "/api/signup") {
        apiSuccess(response, { inviteOnly: true, passwordHintsEnabled: settingsStore.data.passwordHintsEnabled });
        return;
      }

      // Sign-up is invitation only: checking or redeeming an invite shares one per-address limit.
      const limitSignup = () => {
        const address = clientAddress(request);
        const record = signupAttempts.get(address) ?? { count: 0, since: Date.now() };
        if (Date.now() - record.since > 60 * 60 * 1000) Object.assign(record, { count: 0, since: Date.now() });
        if (record.count >= 10) throw new HttpError(429, "Too many sign-up attempts. Try again later.", "SIGNUP_RATE_LIMITED");
        record.count += 1;
        signupAttempts.set(address, record);
      };

      if (method === "POST" && pathname === "/api/signup/invite") {
        assertSameOrigin(request);
        limitSignup();
        const input = await readJson(request, 4 * 1024);
        const invite = invites.check(String(input.invite ?? ""));
        if (!invite) throw new HttpError(403, "This invite link is invalid, used, or expired. Ask Admin for a new one.", "INVITE_INVALID");
        apiSuccess(response, invite);
        return;
      }

      if (method === "POST" && pathname === "/api/signup") {
        assertSameOrigin(request);
        limitSignup();
        const input = await readJson(request, 16 * 1024);
        if (!invites.check(String(input.invite ?? ""))) throw new HttpError(403, "LitraLib is invitation only. Open the invite link Admin sent you.", "INVITE_REQUIRED");
        if (!settingsStore.data.passwordHintsEnabled) input.passwordHint = "";
        if (!String(input.password ?? "")) throw new HttpError(400, "Choose a password.", "INVALID_SIGNUP");
        if (String(input.password ?? "") !== String(input.confirmPassword ?? "")) {
          throw new HttpError(400, "Password confirmation does not match.", "PASSWORD_MISMATCH");
        }
        let account;
        try {
          account = await invites.redeem(String(input.invite), async (role) => (await settingsStore.createAccounts([{
            username: input.username, displayName: input.displayName, email: input.email, password: input.password, passwordHint: input.passwordHint, role,
          }]))[0]);
        } catch (error) {
          if (error.code === "INVITE_ERROR") throw new HttpError(error.status ?? 403, error.message, "INVITE_INVALID");
          if (/at most [\d,]+ accounts/i.test(error.message)) throw new HttpError(409, "LitraLib has reached its account limit. Ask Admin to remove unused accounts, then use this invite again.", "ACCOUNT_LIMIT");
          if (/username|password|email|hint/i.test(error.message)) throw new HttpError(400, error.message.replace(/^\w/, (letter) => letter.toLocaleUpperCase()), "INVALID_SIGNUP");
          throw error;
        }
        apiSuccess(response, { created: true, username: account.username, role: account.role }, 201);
        return;
      }

      if (method === "POST" && pathname === "/api/session/password-hint") {
        assertSameOrigin(request);
        if (!settingsStore.data.passwordHintsEnabled) throw new HttpError(403, "Password hints are disabled by Admin.", "PASSWORD_HINTS_DISABLED");
        const address = clientAddress(request);
        const record = passwordHintAttempts.get(address) ?? { count: 0, since: Date.now() };
        if (Date.now() - record.since > 15 * 60 * 1000) Object.assign(record, { count: 0, since: Date.now() });
        if (record.count >= 20) throw new HttpError(429, "Too many password hint requests. Try again later.", "PASSWORD_HINT_RATE_LIMITED");
        record.count += 1;
        passwordHintAttempts.set(address, record);
        const input = await readJson(request, 8 * 1024);
        const username = String(input.username ?? "").trim().toLocaleLowerCase().slice(0, 40);
        const account = username && username !== "admin" ? settingsStore.accountByUsername(username) : null;
        const accountCanLogin = Boolean(account && ((account.approvalStatus === "approved" && account.enabled)
          || (account.approvalStatus === "pending" && settingsStore.data.signup.pendingVisitorAccess)));
        const hint = username === "admin"
          ? settingsStore.passwordHintFor("admin")
          : accountCanLogin ? settingsStore.passwordHintFor(account.id) : "";
        apiSuccess(response, { hint });
        return;
      }

      if (method === "POST" && pathname === "/api/session") {
        assertSameOrigin(request);
        const address = clientAddress(request);
        const record = loginAttempts.get(address) ?? { count: 0, since: Date.now() };
        if (Date.now() - record.since > 15 * 60 * 1000) Object.assign(record, { count: 0, since: Date.now() });
        if (record.count >= 10) throw new HttpError(429, "Too many login attempts. Try again later.", "RATE_LIMITED");
        const { username, password } = await readJson(request, 8 * 1024);
        const normalizedUsername = String(username ?? "admin").trim().toLocaleLowerCase() || "admin";
        const account = normalizedUsername === "admin" ? null : settingsStore.accountByUsername(normalizedUsername);
        const validAdmin = normalizedUsername === "admin" && verifyConfiguredPassword(String(password ?? ""));
        const passwordlessVisitor = Boolean(account?.role === "visitor" && !account.passwordHash);
        const pendingAccess = account?.approvalStatus === "pending" && settingsStore.data.signup.pendingVisitorAccess;
        const approvedAccess = account?.approvalStatus === "approved" && account.enabled;
        const validAccount = Boolean((pendingAccess || approvedAccess) && (passwordlessVisitor || verifyPassword(String(password ?? ""), "", account.passwordHash)));
        if (!validAdmin && !validAccount) {
          record.count += 1;
          loginAttempts.set(address, record);
          throw new HttpError(401, "Incorrect username or password.", "INVALID_CREDENTIALS");
        }
        loginAttempts.delete(address);
        const identity = validAdmin ? adminIdentity() : {
          accountId: account.id,
          username: account.username,
          displayName: account.displayName,
          role: account.role,
        };
        const version = validAdmin ? settingsStore.data.sessionVersion : account.sessionVersion;
        const token = issueSession(version, identity, request);
        await settingsStore.recordLogin(identity.accountId);
        apiSuccess(response, { authenticated: true, identity, capabilities: capabilitiesFor(identity) }, 200, {
          "Set-Cookie": sessionCookie(token, config.sessionHours, config.cookieSecure),
        });
        return;
      }

      // Writer's server redeems sign-in codes and rechecks accounts here over loopback, with the shared secret. Calls that
      // came through the Cloudflare Tunnel (they carry CF-Connecting-IP) are refused whatever they send.
      if (pathname === "/api/writing/sso/redeem" || pathname === "/api/writing/sso/status" || pathname === "/api/writing/sso/signout") {
        if (method !== "POST") throw new HttpError(405, "Use POST.", "METHOD_NOT_ALLOWED");
        if (request.headers["cf-connecting-ip"] !== undefined || !isLoopbackRequest(request) || !writerSso.authorized(request.headers.authorization)) throw new HttpError(401, "Not allowed.", "WRITER_SSO_DENIED");
        const input = await readJson(request, 8 * 1024);
        if (pathname.endsWith("/redeem")) {
          const accountId = writerSso.redeem(input?.code, input?.binding);
          if (accountId === undefined) throw new HttpError(400, "Invalid sign-in code.", "WRITER_SSO_INVALID");
          const account = accountId === null ? null : writerAccount(accountId);
          if (!account) throw new HttpError(410, "This sign-in link has expired or is no longer valid.", "WRITER_SSO_GONE");
          apiSuccess(response, { ...account, admin: account.role === "admin", session: librarySessionVersion(account.accountId) });
        } else if (pathname.endsWith("/signout")) {
          // Signing out of Writer signs the account out of LitraLib too (every device, like LitraLib's own sign-out).
          const id = input?.accountId;
          if (typeof id !== "string" || !id || id.length > 80) throw new HttpError(400, "Send the account ID.", "WRITER_SSO_INVALID");
          apiSuccess(response, { signedOut: await settingsStore.revokeSessions(id) });
        } else {
          const ids = input?.accountIds;
          if (!Array.isArray(ids) || ids.length > 100 || ids.some((id) => typeof id !== "string" || id.length > 80)) throw new HttpError(400, "Send up to 100 account IDs.", "WRITER_SSO_INVALID");
          const accounts = {};
          for (const id of ids) {
            const account = writerAccount(id);
            accounts[id] = account ? { allowed: true, role: account.role, admin: account.role === "admin", displayName: account.displayName, session: librarySessionVersion(id) } : { allowed: false };
          }
          apiSuccess(response, { accounts });
        }
        return;
      }

      // Writer reads reference metadata as the signed-in library account it names (same trust as sign-in status).
      if (pathname === "/api/writing/library") {
        if (method !== "POST") throw new HttpError(405, "Use POST.", "METHOD_NOT_ALLOWED");
        if (request.headers["cf-connecting-ip"] !== undefined || !isLoopbackRequest(request) || !writerSso.authorized(request.headers.authorization)) throw new HttpError(401, "Not allowed.", "WRITER_SSO_DENIED");
        const input = await readJson(request, 64 * 1024);
        const account = writerAccount(input?.accountId);
        if (!account) throw new HttpError(403, "This library account cannot use Writer.", "WRITER_LIBRARY_DENIED");
        const identity = account.accountId === "admin" ? adminIdentity() : { accountId: account.accountId, username: account.username, displayName: account.displayName, role: account.role };
        const answer = writerLibraryAnswer(input, {
          list: (search) => store.list({ search, tagsFor: searchTagsFor(identity), rank: true }),
          get: (id) => store.get(id),
          highlights: (paper) => research.highlights(paper, identity),
          // Reading notes: the account's own annotations on documents it may open, and the insight under the page rule.
          readingNotes: (paper) => ({
            annotations: (paper.readerAnnotationsByOwner?.[identity.accountId] ?? []).filter((item) => canAnnotateDocument(readerPaper(paper), item.source, identity, settingsStore.data.piInsightsShared, Boolean(normalizeGeneratedSlides(paperAssistant.data.sessions[paper.id]?.pi?.generatedSlides)))),
            insight: insightFor(paper, identity),
          }),
          maps: () => research.list(identity),
          getMap: (id) => { try { return research.get(id, identity); } catch (error) { if (error.status === 404) return null; throw error; } },
        });
        if (!answer) throw new HttpError(400, "Send action search, papers, highlights, highlightState, notes, maps, map or mapState.", "WRITER_LIBRARY_INVALID");
        apiSuccess(response, answer);
        return;
      }

      // Writer's agent turns, on behalf of the signed-in library account it names (same trust as the library channel).
      // Writer has already checked that this account may edit the project; this checks the account's Pi access.
      if (pathname === "/api/writing/agent") {
        if (method !== "POST") throw new HttpError(405, "Use POST.", "METHOD_NOT_ALLOWED");
        if (request.headers["cf-connecting-ip"] !== undefined || !isLoopbackRequest(request) || !writerSso.authorized(request.headers.authorization)) throw new HttpError(401, "Not allowed.", "WRITER_SSO_DENIED");
        const input = await readJson(request, 8 * 1024 * 1024);
        const account = writerAccount(input?.accountId);
        if (!account) throw new HttpError(403, "This library account cannot use Writer.", "WRITER_LIBRARY_DENIED");
        const identity = account.accountId === "admin" ? adminIdentity() : { accountId: account.accountId, username: account.username, displayName: account.displayName, role: account.role };
        const fail = error => { throw new HttpError(error.status ?? 500, error.status ? error.message : "The agent could not start.", error.code ?? "WRITER_AGENT_FAILED"); };
        if (input.action === "start") { apiSuccess(response, { job: await writerAgent.start(identity, input).catch(fail) }, 202); return; }
        if (input.action === "status" || input.action === "cancel") {
          const ref = { jobId: input.jobId, requestId: input.requestId };
          const job = input.action === "status" ? writerAgent.get(ref, identity, { bibRules: input.bibRules === true }) : await writerAgent.cancel(ref, identity);
          if (!job) throw new HttpError(404, "That agent turn is no longer available.", "WRITER_AGENT_NOT_FOUND");
          apiSuccess(response, { job });
          return;
        }
        // Templates for a new Writer project: the list, and one template's files (Writer always pulls the zip itself).
        if (input.action === "templates") { apiSuccess(response, { templates: await writerTemplates.list({ admin: identity.role === "admin" }) }); return; }
        if (input.action === "template-zip") {
          const template = await writerTemplates.zip(input.templateId, { admin: identity.role === "admin" }).catch(templateFail);
          response.writeHead(200, responseHeaders({ "Content-Type": "application/zip", "Content-Length": String(template.bytes.length), "Cache-Control": "no-store", "X-Template-Main": encodeURIComponent(template.main), "X-Template-Compiler": template.compiler }));
          response.end(template.bytes);
          return;
        }
        if (input.action === "usage") { apiSuccess(response, { usage: piService.usage.overview(identity.accountId, identity.role), allowed: writerAgent.allowed(identity), features: WRITER_AGENT_FEATURES, writer: await writerAgent.writerOptions(identity) }); return; }
        throw new HttpError(400, "Send action start, status, cancel or usage.", "WRITER_AGENT_INVALID");
      }

      // The agent API accepts only bearer tokens, so it is dispatched before cookie identity and the cookie Origin check.
      if (pathname.startsWith("/api/agent/")) {
        await handleAgentApi({ request, response, url, pathname, method });
        return;
      }

      const identity = resolveIdentity(request);
      if (identity) settingsStore.recordSeen(identity.accountId);
      if (pathname === "/api/session" && method === "GET") {
        if (!identity) throw new HttpError(401, "Authentication required.", "AUTH_REQUIRED");
        apiSuccess(response, { authenticated: true, identity, capabilities: capabilitiesFor(identity) });
        return;
      }
      if (!identity && (pathname === "/api/discover" || pathname.startsWith("/api/discover/"))) {
        throw new HttpError(401, "Authentication required.", "AUTH_REQUIRED");
      }
      if (method === "GET" && pathname === "/api/discover") {
        try {
          const results = await discoverPapers({
            params: url.searchParams, getLibrary: () => store.data.papers, plugins: settingsStore.data.plugins,
            lookup: lookupPaperMetadata, admitOnline: () => admitDiscoveryLookup(request),
          });
          if (restoring || restoreRecoveryRequired) throw new HttpError(503, "Restore is in progress.", "RESTORE_BUSY");
          assertDiscoverySession(request, identity);
          results.results = results.results.map(row => {
            const current = row.source === "library" ? references.cached(row) : null;
            return current ? { ...row, openAlexId: current.openAlexId, citationCount: current.citationCount, retrievedAt: current.retrievedAt } : row;
          });
          apiSuccess(response, results);
        } catch (error) {
          if (error instanceof HttpError) throw error;
          if (error.status === 400) throw new HttpError(400, error.message, "INVALID_DISCOVERY_QUERY");
          throw error;
        }
        return;
      }
      const discoveryReference = pathname.match(/^\/api\/discover\/(papers|works)\/([a-zA-Z0-9-]{1,36})\/references$/);
      if (method === "GET" && discoveryReference) {
        const [, catalog, identifier] = discoveryReference;
        const id = openAlexWorkId(identifier);
        const paper = catalog === "papers" ? store.get(identifier.toLowerCase()) : id && { openAlexId: id };
        if (!paper) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        const result = await paperReferences(paper, url.searchParams, request);
        if (restoring || restoreRecoveryRequired) throw new HttpError(503, "Restore is in progress.", "RESTORE_BUSY");
        assertDiscoverySession(request, identity);
        if (catalog === "papers" && !store.get(paper.id)) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        apiSuccess(response, { report: presentReferences(result), ratings: venueCatalog.ratings(catalog === "papers" ? paper : result.work ?? {}) });
        return;
      }
      const discoveryAuthor = pathname.match(/^\/api\/discover\/authors\/(A\d{1,18})$/i);
      if (method === "GET" && discoveryAuthor) {
        const authorId = openAlexAuthorId(discoveryAuthor[1]);
        const release = admitDiscoveryLookup(request);
        try {
          let author;
          try { author = await references.author(authorId); }
          catch { throw new HttpError(503, "OpenAlex authors are unavailable.", "SOURCE_UNAVAILABLE"); }
          if (!author) throw new HttpError(404, "Author not found.", "AUTHOR_NOT_FOUND");
          const works = await references.search("", { authorId, cursor: url.searchParams.get("cursor") ?? "" });
          if (restoring || restoreRecoveryRequired) throw new HttpError(503, "Restore is in progress.", "RESTORE_BUSY");
          assertDiscoverySession(request, identity);
          const catalog = store.data.papers.filter(paper => references.cached(paper)?.authorships.some(row => row.openAlexId === authorId));
          apiSuccess(response, { author, library: { matched: catalog.length, coverage: "previously verified" }, works: {
            ...works, results: works.results.map(work => bibliographyRecord(work, "openAlex")),
          } });
        } finally { release(); }
        return;
      }
      if (method === "GET" && pathname.startsWith("/api/discover/papers/")) {
        const id = pathname.slice("/api/discover/papers/".length).toLowerCase();
        const paper = PAPER_ID.test(id) && store.get(id);
        if (!paper) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        const record = bibliographyRecord(paper), metric = references.cached(record);
        apiSuccess(response, metric ? { ...record, openAlexId: metric.openAlexId, citationCount: metric.citationCount, retrievedAt: metric.retrievedAt } : record);
        return;
      }
      if (method === "GET" && pathname === "/api/discover/export/bibtex") {
        const ids = new Set((url.searchParams.get("ids") ?? "").slice(0, 4_000).toLowerCase().split(",").filter(id => PAPER_ID.test(id)));
        const body = papersToBibtex(store.data.papers.filter(paper => ids.has(paper.id)).map(paper => bibliographyRecord(paper)));
        response.writeHead(200, responseHeaders({
          "Content-Type": "application/x-bibtex; charset=utf-8",
          "Content-Disposition": 'attachment; filename="litralib-references.bib"',
          "Cache-Control": "private, no-store",
          "Content-Length": Buffer.byteLength(body),
        }));
        response.end(body);
        return;
      }
      if (pathname === "/api/writing/signin") {
        if (!["GET", "HEAD"].includes(method)) throw new HttpError(405, "Use GET or HEAD.", "METHOD_NOT_ALLOWED");
        const noStore = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
        if (!writerSso.enabled) throw new HttpError(404, "Writer sign-in is not configured.", "WRITER_SSO_OFF");
        const next = writerSso.next(url.searchParams.get("next"));
        if (next === null) throw new HttpError(400, "Invalid Writer address.", "WRITER_SSO_INVALID");
        if (!identity) {
          const back = "/api/writing/signin?next=" + encodeURIComponent(next);
          response.writeHead(303, responseHeaders({ Location: `/#next=${encodeURIComponent(back)}`, ...noStore })); response.end(); return;
        }
        if (!writerAccount(identity.accountId)) {
          response.writeHead(403, responseHeaders({ "Content-Type": "text/html; charset=utf-8", ...noStore }));
          response.end('<!doctype html><meta charset="utf-8"><title>Writer · LitraLib</title><p>Writer is available to Admin, Editor Pro and Editor accounts. <a href="/">Back to the library</a></p>');
          return;
        }
        const { code, binding } = writerSso.mint(identity.accountId);
        const bindingCookie = `${writerSso.cookieName}=${binding}; Path=${writerSso.cookiePath}; HttpOnly; SameSite=Lax; Max-Age=60${config.cookieSecure ? "; Secure" : ""}`;
        response.writeHead(303, responseHeaders({ Location: writerSso.signinRedirect(code, next), "Set-Cookie": bindingCookie, ...noStore }));
        response.end();
        return;
      }
      if (pathname.startsWith("/api/") && !identity) {
        throw new HttpError(401, "Authentication required.", "AUTH_REQUIRED");
      }

      if (!["GET", "HEAD", "OPTIONS"].includes(method)) assertSameOrigin(request, { required: true });

      if (pathname === "/api/admin/venue-catalog" && ["GET", "POST"].includes(method)) {
        assertRole(identity, ["admin"]);
        if (method === "GET") apiSuccess(response, venueCatalog.list());
        else {
          try {
            apiSuccess(response, await venueCatalog.ingest(await readJson(request, config.maxBackupBytes)), 201);
          } catch (error) {
            if (error.code === "VENUE_CATALOG_ERROR") throw new HttpError(error.status, error.message, error.code);
            throw error;
          }
        }
        return;
      }
      const projectAgentRoute = pathname.match(/^\/api\/projects\/agent(?:\/([a-f0-9-]{36})(?:\/(apply))?)?$/i);
      if (projectAgentRoute) {
        assertRole(identity, ["admin", "user"]);
        const [, id, apply] = projectAgentRoute;
        try {
          if (!id && method === "GET") apiSuccess(response, url.searchParams.has("drafts") ? projectAgent.list(identity) : await projectAgent.capability(identity));
          else if (!id && method === "POST") apiSuccess(response, await projectAgent.start(await readJson(request, 64 * 1024), identity), 202);
          else if (id && !apply && method === "GET") apiSuccess(response, projectAgent.get(id, identity));
          else if (id && !apply && method === "DELETE") apiSuccess(response, await projectAgent.cancel(id, identity));
          else if (id && apply && method === "POST") apiSuccess(response, await projectAgent.apply(id, identity, await readJson(request, 64 * 1024)));
          else throw new HttpError(404, "Project Agent route not found.", "NOT_FOUND");
        } catch (error) {
          if (error.code === "PROJECT_ERROR") throw new HttpError(error.status, error.message, error.code);
          if (["PI_WEEKLY_LIMIT", "PI_MODEL_BLOCKED"].includes(error.code)) throw new HttpError(error.status, error.message, error.code);
          throw error;
        }
        return;
      }
      if (pathname === "/api/projects/weekly-topics" && method === "GET") {
        assertRole(identity, ["admin", "user"]);
        apiSuccess(response, settingsStore.data.weekly.topics.map(areaOutline));
        return;
      }
      if (pathname === "/api/projects/topics" && method === "GET") {
        assertRole(identity, ["admin", "user"]);
        apiSuccess(response, projects.browseTopics(identity.accountId));
        return;
      }
      const startingArea = pathname.match(/^\/api\/projects\/areas\/([a-z0-9-]{1,40})$/);
      if (startingArea && ["GET", "POST"].includes(method)) {
        assertRole(identity, ["admin", "user"]);
        const area = settingsStore.data.weekly.topics.find(item => item.id === startingArea[1]);
        if (!area) throw new HttpError(404, "Research area not found.", "NOT_FOUND");
        try {
          const subtopic = method === "GET" ? url.searchParams.get("subtopic") || "" : "";
          const question = method === "GET" ? areaQuestion(area, subtopic, url.searchParams.get("question")) : null;
          const recent = await recentAreaPapers(weekly, area, subtopic, question);
          if (restoring || restoreRecoveryRequired) throw new HttpError(503, "Restore is in progress.", "RESTORE_BUSY");
          if (resolveIdentity(request)?.accountId !== identity.accountId) throw new HttpError(401, "Authentication required.", "AUTH_REQUIRED");
          const library = libraryAreaPapers(store.data.papers, area, subtopic, question);
          if (method === "GET") apiSuccess(response, presentArea(area, library, recent));
          else apiSuccess(response, await createAreaProject(projects, identity.accountId, area, library, recent), 201);
        } catch (error) {
          if (error.code === "PROJECT_ERROR") throw new HttpError(error.status, error.message, error.code);
          throw error;
        }
        return;
      }
      if (pathname === "/api/projects" || pathname.startsWith("/api/projects/")) {
        assertRole(identity, ["admin", "user"]);
        const owner = identity.accountId;
        const [projectId, topics, topicId, section, recordId, ...extra] = pathname.split("/").slice(3);
        try {
          if (!projectId && method === "GET") { apiSuccess(response, projects.list(owner)); return; }
          if (!projectId && method === "POST") { apiSuccess(response, await projects.create(owner, await readJson(request, config.maxJsonBytes)), 201); return; }
          const requestedTopic = topics ? topicId : url.searchParams.get("topic");
          // Collecting a shared bibliography changes the caller's library, never the source project.
          if (method === "POST" && topics === "topics" && topicId && section === "collect" && !recordId && !extra.length) {
            const input = await readJson(request, 16 * 1024);
            const ids = Array.isArray(input?.paperIds) ? [...new Set(input.paperIds)] : [];
            requireProject(ids.length > 0 && ids.length <= 20, "Select up to 20 papers.");
            const result = await store.transaction(async draft => {
              if (resolveIdentity(request)?.accountId !== owner) throw new HttpError(401, "Authentication required.", "AUTH_REQUIRED");
              const { project } = projects.readTopic(owner, projectId, topicId);
              projectTopic(project, topicId);
              const scope = relatedTopicIds(project, topicId, input.descendants === true);
              const entries = ids.map(id => project.papers.find(entry => entry.id === id &&
                entry.assignments.some(assignment => scope.has(assignment.topicId))));
              requireProject(entries.every(Boolean), "Paper not found in this topic.", 404);
              const added = [];
              for (const entry of entries) {
                if (entry.libraryId) continue;
                const { title, authors, year, doi, arxiv, type, journal, booktitle, pages, volume, number, publisher, abstract } = entry.record;
                const record = { title, authors, year, doi, arxiv, type, journal, booktitle, pages, volume, number, publisher, abstract };
                if (doi) record.url = "https://doi.org/" + doi.split("/").map(encodeURIComponent).join("/");
                else if (arxiv) record.url = "https://arxiv.org/abs/" + arxiv;
                if (draft.findDuplicate(record)) continue;
                const paper = await draft.create(record, { ownerId: owner, autoTag: autoTag(identity) });
                added.push(paper.id);
              }
              return { added, skipped: ids.length - added.length };
            });
            if (result.added.length) notifyWatches(result.added);
            for (const id of result.added) await fulltext?.refresh(id);
            apiSuccess(response, result);
            return;
          }
          const { project, canEdit } = method === "GET" ? projects.readTopic(owner, projectId, requestedTopic)
            : { project: projects.get(owner, projectId), canEdit: true };
          if (!topics && method === "GET") { apiSuccess(response, { ...projects.describe(project), canEdit }); return; }
          if (topics !== "topics" || extra.length) throw new HttpError(404, "Project route not found.", "NOT_FOUND");
          if (!canEdit && !["overview", "papers", "authors", "references"].includes(section)) throw new HttpError(404, "Project route not found.", "NOT_FOUND");
          if (!topicId && method === "POST") { apiSuccess(response, await projects.addTopic(owner, projectId, await readJson(request, config.maxJsonBytes)), 201); return; }
          projectTopic(project, topicId);
          if (!section && method === "PATCH") { apiSuccess(response, await projects.updateTopic(owner, projectId, topicId, await readJson(request, config.maxJsonBytes))); return; }
          const lookupLibrary = id => typeof id === "string" && PAPER_ID.test(id) ? store.get(id) : null;
          const projectSource = item => item?.libraryId ? lookupLibrary(item.libraryId) : item?.record;
          const assignedEntry = (draft, id) => {
            const scope = relatedTopicIds(draft, topicId, true);
            return draft.papers.find(item => item.id === id && item.assignments.some(assignment => scope.has(assignment.topicId)));
          };
          if (section === "enrich" && !recordId && method === "POST") {
            const input = await readJson(request, 32 * 1024);
            const ids = Array.isArray(input?.paperIds) ? [...new Set(input.paperIds)] : [];
            requireProject(ids.length && ids.length <= 20, "Select between 1 and 20 project papers.");
            const scope = relatedTopicIds(project, topicId, input.descendants === true);
            const source = entry => entry?.libraryId ? lookupLibrary(entry.libraryId) : entry?.record;
            const chosen = ids.map(id => project.papers.find(entry => entry.id === id && entry.assignments.some(item => scope.has(item.topicId))));
            requireProject(chosen.every(Boolean), "A selected paper is outside this topic.", 404);
            const release = admitDiscoveryLookup(request);
            try {
              const services = { lookup: lookupPaperMetadata, plugins: settingsStore.data.plugins, references };
              const changes = await Promise.all(chosen.map(async entry => {
                const paper = source(entry);
                if (!paper) return { id: entry.id, status: "unavailable" };
                const [result, report] = await Promise.all([enrichProjectRecord(paper, services), references.inspect(paper)]);
                const metrics = report.status === "matched" ? {
                  openAlexId: report.openAlexId, citationCount: report.citationCount, retrievedAt: report.retrievedAt,
                } : null;
                return { id: entry.id, ...result, metrics };
              }));
              if (resolveIdentity(request)?.accountId !== owner) throw new HttpError(401, "Authentication required.", "AUTH_REQUIRED");
              const results = await projects.update(owner, projectId, draft => {
                const currentScope = relatedTopicIds(draft, topicId, input.descendants === true);
                return changes.map(item => {
                  const entry = draft.papers.find(row => row.id === item.id && row.assignments.some(row => currentScope.has(row.topicId)));
                  if (item.edition && !sameProjectEdition(source(entry), item.edition)) return { id: item.id, status: "changed" };
                  if (entry && item.source) {
                    entry.enrichment = { edition: item.edition, source: item.source, retrievedAt: item.retrievedAt, metadata: item.metadata, conflicts: item.conflicts, links: item.links, publishedDoi: item.publishedDoi };
                  }
                  if (entry && item.metrics) entry.citationMetrics = { edition: item.edition, ...item.metrics };
                  return { id: item.id, status: item.status, conflicts: item.conflicts ?? [] };
                });
              });
              apiSuccess(response, results);
            } finally { release(); }
            return;
          }
          if (section === "identify" && recordId && ["GET", "PUT"].includes(method)) {
            const entry = assignedEntry(project, recordId);
            requireProject(entry && !entry.libraryId && !entry.record.doi && !entry.record.arxiv, "Choose an unidentified Project candidate.", 409);
            const input = method === "PUT" ? await readJson(request, 8 * 1024) : { identifier: url.searchParams.get("identifier") };
            const release = admitDiscoveryLookup(request);
            try {
              const publication = await findProjectPublication(input.identifier, { lookup: lookupPaperMetadata, plugins: settingsStore.data.plugins, references });
              if (resolveIdentity(request)?.accountId !== owner) throw new HttpError(401, "Authentication required.", "AUTH_REQUIRED");
              if (method === "GET") apiSuccess(response, publication);
              else {
                requireProject(publication.title && input.confirmedTitle === publication.title, "Review the matching publication before confirming.", 409);
                apiSuccess(response, await projects.update(owner, projectId, draft => {
                  const current = assignedEntry(draft, recordId);
                  requireProject(current && !current.libraryId && !current.record.doi && !current.record.arxiv && current.record.title === entry.record.title,
                    "The candidate changed. Review it again.", 409);
                  const duplicate = draft.papers.some(other => {
                    const paper = projectSource(other);
                    const known = paper && bibliographyRecord(paper, other.record.source);
                    return other.id !== current.id && known && (publication.doi
                      ? known.doi.toLowerCase() === publication.doi.toLowerCase()
                      : publication.arxiv && !known.doi && known.arxiv.toLowerCase() === publication.arxiv.toLowerCase());
                  });
                  requireProject(!duplicate, "This identifier is already used by another Project record. Review the two records before filing it.", 409);
                  const { links, publishedDoi, ...fields } = publication;
                  for (const [field, value] of Object.entries(fields)) if (value && !current.record[field]) current.record[field] = value;
                  if (current.record.type === "misc") current.record.type = publication.type;
                  current.observations.push({ source: publication.source, action: "identifier-confirmed", doi: publication.doi,
                    arxiv: publication.arxiv, publishedDoi, retrievedAt: new Date().toISOString() });
                  return { id: current.id };
                }));
              }
            } finally { release(); }
            return;
          }
          if (section === "author-review" && recordId && ["GET", "PUT"].includes(method)) {
            const lookup = item => item?.libraryId ? lookupLibrary(item.libraryId) : item?.record;
            const entry = project.papers.find(item => item.id === recordId);
            const row = lookup(entry);
            requireProject(row, "Project paper not found.", 404);
            const input = method === "PUT" ? await readJson(request, 16 * 1024) : null;
            const release = admitDiscoveryLookup(request);
            try {
              const candidates = await authorReviewOptions(row, { references, plugins: settingsStore.data.plugins, lookup: lookupPaperMetadata });
              if (restoring || restoreRecoveryRequired) throw new HttpError(503, "Restore is in progress.", "RESTORE_BUSY");
              if (resolveIdentity(request)?.accountId !== owner) throw new HttpError(401, "Authentication required.", "AUTH_REQUIRED");
              if (method === "GET") apiSuccess(response, { ...candidates, reviews: entry.authorReviews ?? [] });
              else apiSuccess(response, await projects.update(owner, projectId, draft => {
                const selected = draft.papers.find(item => item.id === recordId);
                const current = lookup(selected);
                requireProject(current && ["doi", "arxiv", "authors"].every(field => current[field] === row[field]), "The publication record changed. Review the current author sources.", 409);
                return setAuthorReview(selected, input, candidates);
              }));
            } finally { release(); }
            return;
          }
          if (section === "agent" && !recordId && method === "POST") {
            try {
              apiSuccess(response, await projectAgent.start(await readJson(request, 64 * 1024), identity, projectId, topicId), 202);
            } catch (error) {
              if (["PI_WEEKLY_LIMIT", "PI_MODEL_BLOCKED"].includes(error.code)) throw new HttpError(error.status, error.message, error.code);
              throw error;
            }
            return;
          }
          if (section === "references" && recordId && method === "GET") {
            const entry = project.papers.find(item => item.id === recordId);
            const row = entry?.libraryId ? lookupLibrary(entry.libraryId) : entry?.record;
            requireProject(row, "Project paper not found.", 404);
            const result = await paperReferences(row, url.searchParams, request);
            if (restoring || restoreRecoveryRequired) throw new HttpError(503, "Restore is in progress.", "RESTORE_BUSY");
            if (resolveIdentity(request)?.accountId !== owner) throw new HttpError(401, "Authentication required.", "AUTH_REQUIRED");
            if (!canEdit) {
              const latest = projects.readTopic(owner, projectId, topicId).project;
              requireProject(assignedEntry(latest, recordId), "Project paper not found.", 404);
            }
            const assignment = entry.assignments.find(item => item.topicId === topicId);
            const venue = assignment?.track ? { ...row, track: assignment.track } : row;
            apiSuccess(response, { report: presentReferences(result), ratings: venueCatalog.ratings(venue) });
            return;
          }
          if (section === "citations" && recordId && method === "POST") {
            const input = await readJson(request, 4 * 1024);
            requireProject(["references", "citations"].includes(input.direction) && /^W\d{1,18}$/.test(input.workId ?? ""), "Choose a citation result.");
            const paper = projectSource(assignedEntry(project, recordId));
            requireProject(paper, "Project paper not found in this topic.", 404);
            const report = await paperReferences(paper, new URLSearchParams({ direction: input.direction, offset: input.offset ?? 0 }), request);
            if (resolveIdentity(request)?.accountId !== owner) throw new HttpError(401, "Authentication required.", "AUTH_REQUIRED");
            const edge = report.edges?.find(item => item.work.openAlexId === input.workId);
            requireProject(edge, report.edgeStatus === "unavailable" ? "OpenAlex citation links are temporarily unavailable." : "This citation could not be verified.", report.edgeStatus === "unavailable" ? 503 : 404);
            apiSuccess(response, await projects.update(owner, projectId, draft => {
              const current = projectSource(assignedEntry(draft, recordId));
              requireProject(current && references.matchKey(current) === references.matchKey(paper), "The source publication changed. Reload its citations.", 409);
              const work = { ...edge.work, title: edge.work.title || edge.work.openAlexId };
              const library = work.doi && store.data.papers.find(item => item.doi?.toLowerCase() === work.doi.toLowerCase());
              return projects.assignPapers(draft, topicId, [{
                source: "openAlex", record: work, libraryId: library?.id,
                observations: [{ source: "citation", provider: "OpenAlex", projectPaperId: recordId, from: edge.from, to: edge.to,
                  direction: edge.direction, retrievedAt: report.retrievedAt }],
              }])[0];
            }), 201);
            return;
          }
          if (section === "publication-versions" && recordId && method === "POST") {
            const paper = projectSource(assignedEntry(project, recordId));
            requireProject(paper, "Project paper not found in this topic.", 404);
            const report = await paperReferences(paper, new URLSearchParams(), request);
            if (resolveIdentity(request)?.accountId !== owner) throw new HttpError(401, "Authentication required.", "AUTH_REQUIRED");
            const proof = projectWorkProof(report);
            requireProject(proof.id && projectWorkMatch(paper, proof), "No verified publication versions are available.", 409);
            apiSuccess(response, await projects.update(owner, projectId, draft => {
              const selected = projectSource(assignedEntry(draft, recordId));
              requireProject(selected && references.matchKey(selected) === references.matchKey(paper), "The source publication changed. Reload its versions.", 409);
              const matched = draft.papers.filter(entry => {
                const row = projectSource(entry);
                return row && projectWorkMatch(row, proof);
              });
              requireProject(matched.length >= 2, "Add another verified edition to this Project to link the records.", 409);
              for (const entry of matched) entry.verifiedWork = proof;
              return { linked: matched.length };
            }));
            return;
          }
          if (section === "evidence") {
            if (!recordId && method === "GET") {
              apiSuccess(response, projectEvidence(project, topicId, url.searchParams.get("descendants") === "1", lookupLibrary));
              return;
            }
            if (!recordId && method === "POST") {
              const input = await readJson(request, 16 * 1024);
              apiSuccess(response, await keepProjectHighlight(projects, owner, projectId, topicId, input, identity, research, lookupLibrary), 201);
              return;
            }
            if (recordId && method === "PATCH") {
              const input = await readJson(request, 16 * 1024);
              apiSuccess(response, await projects.update(owner, projectId, draft => editProjectEvidence(draft, topicId, recordId, input)));
              return;
            }
          }
          if (section === "outline" && !recordId && ["GET", "PUT"].includes(method)) {
            if (method === "GET") apiSuccess(response, projectOutline(project, topicId));
            else {
              const input = await readJson(request, config.maxJsonBytes);
              apiSuccess(response, await projects.update(owner, projectId, draft => changeProjectOutline(draft, topicId, input)));
            }
            return;
          }
          if (section === "legacy-map" && !recordId && ["GET", "PUT"].includes(method)) {
            const maps = research.list(identity);
            if (method === "GET") apiSuccess(response, { maps, linked: projectTopic(project, topicId).legacyMapId ?? "" });
            else {
              const { mapId } = await readJson(request, 4 * 1024);
              requireProject(mapId === "" || maps.some(map => map.id === mapId), "Research Map not found.", 404);
              apiSuccess(response, await projects.update(owner, projectId, draft => {
                projectTopic(draft, topicId).legacyMapId = mapId;
                return { mapId };
              }));
            }
            return;
          }
          if (section === "export" && !recordId && method === "GET") {
            const file = exportProject(project, topicId, url.searchParams, lookupLibrary);
            response.writeHead(200, responseHeaders({
              "Content-Type": `${file.mime}; charset=utf-8`,
              "Content-Disposition": `attachment; filename="litralib-project.${file.extension}"`,
              "Content-Length": Buffer.byteLength(file.body),
            }));
            response.end(file.body);
            return;
          }
          if (section === "overview" && !recordId && method === "GET") {
            const overview = projectOverview(project, topicId, url.searchParams, lookupLibrary, paper => references.cached(paper));
            apiSuccess(response, { ...overview, development: surveyTimeline(project, topicId, lookupLibrary) });
            return;
          }
          if (section === "authors" && !recordId && method === "GET") {
            apiSuccess(response, projectAuthors(project, topicId, url.searchParams, lookupLibrary, paper => references.cached(paper)));
            return;
          }
          if (section === "papers") {
            if (!recordId && method === "GET") {
              apiSuccess(response, projectPapers(project, topicId, url.searchParams, lookupLibrary, {
                metrics: paper => references.cached(paper), ratings: paper => venueCatalog.ratings(paper),
                matchLibrary: store.libraryMatcher(),
              }));
              return;
            }
            if (!recordId && method === "POST") {
              const input = await readJson(request, config.maxJsonBytes);
              const options = { lookupLibrary, intake: weekly.intake };
              const candidates = await resolveProjectCandidates(project, input.candidates, options);
              if (resolveIdentity(request)?.accountId !== owner) throw new HttpError(401, "Authentication required.", "AUTH_REQUIRED");
              apiSuccess(response, await projects.addPapers(owner, projectId, topicId, candidates));
              return;
            }
            if (recordId && method === "PATCH") {
              apiSuccess(response, await projects.updateAssignment(owner, projectId, topicId, recordId, await readJson(request, config.maxJsonBytes)));
              return;
            }
          }
          if (section === "search" && !recordId && ["GET", "POST"].includes(method)) {
            const savedRun = url.searchParams.get("run");
            const appendOnline = method === "POST" && url.searchParams.get("next") === "1";
            const publicRun = ({ externalResults, onlineCursor, ...fields }) => ({ ...fields, moreOnline: Boolean(onlineCursor) });
            if (method === "GET" && !savedRun) {
              apiSuccess(response, project.runs.filter(run => run.topicId === topicId).map(publicRun).reverse());
              return;
            }
            const newRun = method === "POST" && !appendOnline;
            const input = newRun ? await readJson(request, config.maxJsonBytes) : {};
            const run = newRun ? projectSearchInput(project, topicId, input)
              : project.runs.find(item => item.id === savedRun && item.topicId === topicId);
            requireProject(run, "Search run not found.", 404);
            if (appendOnline) requireProject(run.onlineCursor, "This run has no further OpenAlex pages.", 400);
            const pageInput = pageOptions(newRun ? new URLSearchParams({ limit: input.limit ?? "" }) : url.searchParams);
            const { externalResults, onlineCursor, ...result } = await searchProject({
              project, topicId, run, pageInput, library: store.data.papers, lookupLibrary, intake: weekly.intake,
              plugins: settingsStore.data.plugins, lookup: lookupPaperMetadata, admitOnline: () => admitDiscoveryLookup(request),
              arxivSearch: overrides.projectArxivSearch ?? arxivSearchPage,
              appendOnline, onlineSearch: (query, scope) => references.search(query, scope),
              searchFulltext: (query, eligible) => {
                const status = fulltext?.status()?.status ?? "off", limit = 50;
                const results = eligible.size && ["ready", "indexing"].includes(status) ? fulltext.index.search(query, {
                  limit, matchDocument: (id, document) => {
                    if (!eligible.has(id) || !document) return false;
                    const paper = lookupLibrary(id);
                    return paper && isReaderDocument(paper, document);
                  },
                }).results : [];
                return { status, results, limit };
              },
            });
            if (restoring || restoreRecoveryRequired) throw new HttpError(503, "Restore is in progress.", "RESTORE_BUSY");
            if (resolveIdentity(request)?.accountId !== owner) throw new HttpError(401, "Authentication required.", "AUTH_REQUIRED");
            const state = { externalResults, onlineCursor, coverage: result.coverage };
            const saved = newRun ? await projects.saveRun(owner, projectId, topicId, { ...run, ...state })
              : appendOnline ? await projects.extendRun(owner, projectId, run, state) : run;
            apiSuccess(response, { ...result, run: publicRun(saved) });
            return;
          }
          if (section === "search-copy" && !recordId && method === "POST") {
            const input = await readJson(request, 8 * 1024);
            requireProject(typeof input.q === "string" && input.q.trim() && ["all", "library", "online"].includes(input.source), "Choose an Explore query to save.");
            const sources = input.source === "all" ? ["library", "online"] : [input.source];
            const available = new Set(["arxiv", "openAlex", "crossref", "semanticScholar", "dblp"]);
            const coverage = Array.isArray(input.coverage) ? input.coverage.slice(0, 5).flatMap(item =>
              item && available.has(item.provider) && ["preview", "unavailable"].includes(item.status)
                ? [{ source: "online", provider: item.provider, status: item.status }] : []) : [];
            const when = typeof input.searchedAt === "string" && Date.parse(input.searchedAt);
            const searchedAt = when && when <= Date.now() + 60_000 ? new Date(when).toISOString() : new Date().toISOString();
            apiSuccess(response, await projects.update(owner, projectId, draft => {
              const destination = typeof input.childTitle === "string" && input.childTitle.trim()
                ? projects.insertTopic(draft, topicId, { title: input.childTitle, query: input.q }) : projectTopic(draft, topicId);
              const fields = projectSearchInput(draft, destination.id, { ...input, sources, scope: { fromYear: null, toYear: null }, descendants: false, authorExact: true });
              const { externalResults, ...run } = projects.insertRun(draft, destination.id, {
                ...fields, origin: "explore", searchedAt, coverage, externalResults: [],
              });
              return run;
            }), 201);
            return;
          }
          throw new HttpError(404, "Project route not found.", "NOT_FOUND");
        } catch (error) {
          if (error.code === "PROJECT_ERROR") throw new HttpError(error.status, error.message, error.code);
          throw error;
        }
      }

      const annotationsMatch = pathname.match(/^\/api\/papers\/([a-f0-9-]{36})\/annotations(?:\/([a-f0-9-]{36}))?$/i);
      if (annotationsMatch) {
        try {
          assertRole(identity, ["admin", "editor", "editor-pro", "user", "user-pro"]);
          const paper = store.get(annotationsMatch[1]);
          if (!paper) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
          const document = annotationDocument(url.searchParams.get("document"), url.searchParams.get("fingerprint"));
          if (!canAnnotateDocument(readerPaper(paper), document.source, identity, settingsStore.data.piInsightsShared, Boolean(normalizeGeneratedSlides(paperAssistant.data.sessions[paper.id]?.pi?.generatedSlides)))) throw new HttpError(403, "This document is not available for annotations.", "ANNOTATION_ACCESS_DENIED");
          const sameDocument = item => item.source === document.source && item.fingerprint === document.fingerprint;
          if (method === "GET" && !annotationsMatch[2]) {
            apiSuccess(response, { annotations: (paper.readerAnnotationsByOwner?.[identity.accountId] || []).filter(sameDocument), limit: ANNOTATION_LIMIT }); return;
          }
          if (!((method === "POST" && !annotationsMatch[2]) || (["PATCH", "DELETE"].includes(method) && annotationsMatch[2]))) throw new HttpError(405, "Unsupported annotation operation.", "METHOD_NOT_ALLOWED");
          const now = Date.now();
          for (const [key, entry] of annotationAttempts) if (now - entry.since > 60_000) annotationAttempts.delete(key);
          const attempts = annotationAttempts.get(identity.accountId) || { since: now, count: 0 };
          if (++attempts.count > 60) throw new HttpError(429, "Too many annotation changes. Wait a minute and retry.", "ANNOTATION_RATE_LIMIT");
          annotationAttempts.set(identity.accountId, attempts);
          const input = method === "DELETE" ? null : await readJson(request, 40_000);
          const result = await store.changeReaderAnnotations(paper.id, identity.accountId, items => {
            if (method === "POST") {
              if (items.length >= ANNOTATION_LIMIT) throw new HttpError(409, `This paper has reached the ${ANNOTATION_LIMIT}-annotation limit for your account.`, "ANNOTATION_LIMIT");
              const created = validateAnnotation({ ...input, ...document });
              const reported = url.searchParams.get("sourceRevision");
              if (reported) {
                const current = store.get(paper.id);
                const revision = readerSourceRevision(readerPaper(current), document.source);
                if (!revision || reported !== revision) throw new HttpError(409, "The PDF changed. Reopen the current document before annotating.", "ANNOTATION_SOURCE_CHANGED");
                const { abstract, ...edition } = bibliographyRecord(current);
                Object.assign(created, { sourceRevision: revision, edition });
              }
              items.push(created); return { items, result: created };
            }
            const index = items.findIndex(item => item.id === annotationsMatch[2] && sameDocument(item));
            if (index < 0) throw new HttpError(404, "Annotation not found.", "ANNOTATION_NOT_FOUND");
            if (method === "DELETE") { items.splice(index, 1); return { items, result: { deleted: true } }; }
            const updated = validateAnnotation(input, items[index]); items[index] = updated; return { items, result: updated };
          });
          apiSuccess(response, result, method === "POST" ? 201 : 200); return;
        } catch (error) {
          if (error instanceof HttpError) throw error;
          if ([400, 404, 409, 503].includes(error.status)) throw new HttpError(error.status, error.message, error.code || "ANNOTATION_ERROR");
          throw error;
        }
      }

      if (pathname.startsWith('/api/reader/')) {
        assertRole(identity, ['admin', 'user']);
        if (request.headers['x-litralib-reader-account'] !== identity.accountId) throw new HttpError(401, 'The reader account changed. Reopen the reader.', 'READER_ACCOUNT_CHANGED');
        if (pathname === '/api/reader/activity' && method === 'PUT') {
          const token = readSessionCookie(request), current = sessionActivity.get(token);
          if (!current) throw new HttpError(401, 'Session expired.', 'AUTH_REQUIRED');
          apiSuccess(response, sessionActivity.touch(token, current.minutes)); return;
        }
        await accountReader.handle(request, response, pathname, identity); return;
      }

      if (pathname === "/api/math/render") {
        assertRole(identity, ["admin", "editor-pro", "editor", "user-pro", "user"]);
        if (method !== "POST") throw new HttpError(405, "Use POST to render a math expression.", "METHOD_NOT_ALLOWED");
        const input = await readJson(request, 10_000);
        mathRenderer.rateLimit(identity.accountId);
        try { apiSuccess(response, { svg: await mathRenderer.render(input.latex, { display: input.display !== false, cacheScope: identity.accountId }) }, 200, { "Cache-Control": "no-store" }); }
        catch (error) { throw new HttpError(error.status ?? 400, error.message, error.code ?? "MATH_INVALID"); }
        return;
      }

      if (method === "PUT" && pathname === "/api/session/activity") {
        const input = await readJson(request, 1024);
        if (!IDLE_MINUTES.has(input.idleMinutes)) throw new HttpError(400, "Choose an allowed automatic-lock duration.", "INVALID_IDLE_TIMEOUT");
        const activity = sessionActivity.touch(readSessionCookie(request), input.idleMinutes);
        if (!activity) throw new HttpError(401, "Session expired. Sign in again.", "AUTH_REQUIRED");
        apiSuccess(response, activity); return;
      }

      if (method === "DELETE" && pathname === "/api/session") {
        sessionActivity.remove(readSessionCookie(request));
        await settingsStore.revokeSessions(identity.accountId);
        // Signing out of LitraLib signs out of Writer too.
        await writerSections.signOut(identity.accountId);
        apiSuccess(response, { authenticated: false }, 200, { "Set-Cookie": clearSessionCookie(config.cookieSecure) });
        return;
      }

      if (method === "POST" && pathname === "/api/admin/ai-connection/test") {
        assertRole(identity, ["admin"]);
        const input = await readJson(request, 2048);
        if (aiTestInProgress) throw new HttpError(409, "A connection test is already running.", "AI_TEST_BUSY");
        aiTestInProgress = true;
        const controller = new AbortController();
        const cancel = () => controller.abort();
        response.once("close", cancel);
        try {
          let chosen;
          try { chosen = await aiConnection.probeTarget(input); }
          catch (error) { if (error.status) throw new HttpError(error.status, error.message, error.code); throw error; }
          const { provider, model, connection } = chosen;
          let valid = false, reason = "", tokens;
          try {
            const result = await aiTestRunner({
              prompt: "Reply with only OK.",
              config: { ...config, piProvider: provider, piModel: model, piConnectionModel: () => ({ provider, model }), resolvePiConnection: () => connection },
              signal: AbortSignal.any([controller.signal, AbortSignal.timeout(35_000)]), timeoutMs: 30_000, maxOutput: 4000,
            });
            tokens = result.tokens;
            valid = result.provider === provider && result.model === model && Boolean(result.answer?.trim());
          } catch (error) {
            tokens = error?.tokens;
            if (error?.code === "TIMEOUT") reason = "The model did not respond in time. Try again.";
          }
          await piService.usage.recordConnectionTest(identity, { provider, model, valid, tokens });
          if (!valid && !reason) reason = "Check the login or API key, model access, and provider billing, then try again.";
          if (!response.destroyed) apiSuccess(response, { valid, provider, model, testedAt: new Date().toISOString(), reason }, 200, { "Cache-Control": "no-store" });
        } finally { response.off("close", cancel); aiTestInProgress = false; }
        return;
      }

      if (pathname === "/api/admin/ai-connection" && ["GET", "PATCH"].includes(method)) {
        assertRole(identity, ["admin"]);
        if (method === "GET") { apiSuccess(response, { ...await aiConnection.publicSettings(), tokenAverages: piService.usage.tokenAverages() }); return; }
        const input = await readJson(request, 16 * 1024);
        // A connection change must not switch the provider underneath an accepted task.
        if (piService.paused || slidesService.paused) throw new HttpError(409, "Wait for the current maintenance operation to finish.", "AI_CONNECTION_BUSY");
        piService.paused = true;
        slidesService.paused = true;
        try {
          await Promise.all([piService.startQueue, slidesService.startQueue, researchGraph.startQueue, researchAnalysis.startQueue]);
          if (piService.usage.records().some(record => ["queued", "running"].includes(record.status)))
            throw new HttpError(409, "Wait for queued or running AI tasks to finish before changing the connection.", "AI_CONNECTION_BUSY");
          const connection = await aiConnection.update(input).catch(error => {
            if (error.code === "AI_CONNECTION_INVALID") throw new HttpError(error.status, error.message, error.code);
            throw error;
          });
          writerAgent.invalidateModelChoices();
          apiSuccess(response, { ...connection, tokenAverages: piService.usage.tokenAverages() });
        } finally { piService.paused = false; slidesService.paused = false; }
        return;
      }

      // Writing projects in LitraLib: the account's Writer projects, a new project, "add this paper", and managing a
      // project (Writer answers over loopback; see writer-projects.mjs). Writer's own access rules decide what is listed
      // and what may change.
      const writingProjectMatch = pathname.match(/^\/api\/writing\/projects(?:\/([a-f0-9]{24})\/(papers|manage))?$/);
      const overleafMatch = pathname.match(/^\/api\/writing\/overleaf(?:\/(tokens|import)(?:\/([A-Za-z0-9_-]{8,64}))?)?$/);
      // The research map or library paper a new Writer project (made or imported) is for, checked for this account.
      const WRITING_UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
      const ownMap = (id) => { if (!WRITING_UUID.test(String(id))) throw new HttpError(400, "Invalid research map.", "INVALID_WRITING_SOURCE"); try { return research.get(id, identity); } catch (error) { if (error.status) throw new HttpError(error.status, error.message, error.code); throw error; } };
      const libraryPaper = (id) => { if (!WRITING_UUID.test(String(id))) throw new HttpError(400, "Invalid paper.", "INVALID_WRITING_SOURCE"); const paper = store.get(id); if (!paper) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND"); return paper; };
      // Where a paper is used in Writer for this account: its projects citing the paper or quoting its own highlights
      // (paper page, the paper view's Notes). Writer decides which projects the account can open.
      if (pathname === "/api/writing/uses") {
        assertRole(identity, writerSso.enabled ? ["admin", "editor", "editor-pro"] : ["admin", "editor", "editor-pro", "user", "user-pro"]);
        if (method !== "GET") throw new HttpError(405, "Use GET.", "METHOD_NOT_ALLOWED");
        const paper = libraryPaper(String(url.searchParams.get("paperId") || "").toLowerCase());
        if (!writerProjects.enabled) { apiSuccess(response, { available: false, projects: [] }); return; }
        try { apiSuccess(response, { available: true, projects: await writerProjects.uses(identity.accountId, paper.id) }); }
        catch (error) { if (!(error instanceof WriterProjectsError)) throw error; apiSuccess(response, { available: false, projects: [] }); }
        return;
      }
      if (writingProjectMatch) {
        assertRole(identity, writerSso.enabled ? ["admin", "editor", "editor-pro"] : ["admin", "editor", "editor-pro", "user", "user-pro"]);
        const writer = async (work) => { try { return await work(); } catch (error) { if (error instanceof WriterProjectsError) throw new HttpError(error.status, error.message, error.extra.code ?? "WRITER_PROJECTS", Object.keys(error.extra).length ? error.extra : null); throw error; } };
        if (!writingProjectMatch[1] && method === "GET") {
          const map = url.searchParams.get("map") ? ownMap(url.searchParams.get("map")).id : undefined;
          if (!writerProjects.enabled) { apiSuccess(response, { available: false, projects: [] }); return; }
          try { apiSuccess(response, { available: true, projects: await writerProjects.list(identity.accountId, { map }), newUrl: writerProjects.newUrl() }); }
          catch (error) { if (!(error instanceof WriterProjectsError)) throw error; apiSuccess(response, { available: false, projects: [], message: error.message }); }
          return;
        }
        if (method !== "POST") throw new HttpError(405, "Use GET or POST.", "METHOD_NOT_ALLOWED");
        const input = await readJson(request, 4 * 1024);
        if (writingProjectMatch[2] === "manage") {
          // Rename, copy, archive, trash, restore, delete or leave, as the signed-in account; Writer checks the role.
          let result;
          try { result = await writerProjects.manage(identity.accountId, writingProjectMatch[1], input?.action, input?.name ?? undefined); }
          catch (error) {
            // Writer not answering is said in plain words (a 5xx would otherwise read "Internal server error.").
            if (error instanceof WriterProjectsError && error.status === 503) { sendJson(response, 503, { error: { code: "WRITER_UNAVAILABLE", message: error.message }, meta: { timestamp: new Date().toISOString() } }); return; }
            await writer(() => { throw error; });
          }
          apiSuccess(response, result);
          return;
        }
        const paper = input?.paperId ? libraryPaper(input.paperId) : null;
        if (input?.documentId !== undefined && !/^[a-f0-9]{24}$/.test(String(input.documentId))) throw new HttpError(400, "Choose a bibliography file.", "INVALID_WRITING_SOURCE");
        if (writingProjectMatch[1]) {
          // Add this paper to an existing project's bibliography, then open it.
          if (!paper) throw new HttpError(400, "Choose a paper.", "INVALID_WRITING_SOURCE");
          const reference = await writer(() => writerProjects.addPaper(identity.accountId, writingProjectMatch[1], paper.id, input.documentId));
          apiSuccess(response, { url: writerProjects.openUrl(writingProjectMatch[1]), reference });
          return;
        }
        const map = input?.mapId ? ownMap(input.mapId) : null;
        const name = typeof input?.name === "string" && input.name.trim() ? input.name : paper?.title || map?.question || "Untitled project";
        let start;
        try { start = startChoice({ template: input?.template ?? undefined, copyOf: input?.copyOf ?? undefined }); } catch (error) { throw new HttpError(400, error.message, "INVALID_WRITING_SOURCE"); }
        if (input?.outline !== undefined && typeof input.outline !== "boolean") throw new HttpError(400, "Choose whether to start with the map's sections.", "INVALID_WRITING_SOURCE");
        if (input?.outline && !map) throw new HttpError(400, "Choose a research map.", "INVALID_WRITING_SOURCE");
        if (!input?.outline) {
          const projectId = await writer(() => writerProjects.create(identity.accountId, name, input?.requestId, start));
          let reference = null;
          if (paper) reference = await writer(() => writerProjects.addPaper(identity.accountId, projectId, paper.id));
          apiSuccess(response, { projectId, url: writerProjects.openUrl(projectId, { map: map?.id }), reference }, 201);
          return;
        }
        // With the map's sections: the storyline goes to Writer with the project, then the map's papers go into its
        // bibliography. The project exists from the first step on, so later trouble is reported, never thrown.
        const mapPapers = [...new Set(map.paperIds || [])].map((id) => store.get(id)).filter(Boolean);
        const built = writerScaffold(map, mapPapers.map((item) => ({ id: item.id, title: item.title })));
        const made = await writer(() => writerProjects.start(identity.accountId, name, input?.requestId, start, built.scaffold));
        const projectId = made.projectId;
        let reference = null, papers = 0, papersFailed = 0;
        const added = [];
        if (paper) { try { reference = await writerProjects.addPaper(identity.accountId, projectId, paper.id, undefined, { ownFile: true }); added.push(reference); } catch { papersFailed++; } }
        for (const item of mapPapers) {
          if (item.id === paper?.id) { if (reference) papers++; continue; }
          try { added.push(await writerProjects.addPaper(identity.accountId, projectId, item.id, undefined, { ownFile: true })); papers++; } catch { papersFailed++; }
        }
        // Where the papers went, when that is one plainly named file, and whether the main document loads it yet.
        const paths = [...new Set(added.map((item) => item.path))];
        const bibliography = paths.length === 1 && /^[A-Za-z0-9][A-Za-z0-9 ._\/-]{0,200}\.bib$/.test(paths[0]) ? paths[0] : "";
        const unloaded = added.some((item) => item.needsBibliography);
        const outline = made.outline.failed ? { failed: true, linked: 0, dropped: 0 } : { linked: made.outline.linked, dropped: made.outline.dropped + built.dropped };
        apiSuccess(response, { projectId, url: writerProjects.openUrl(projectId, { map: map.id }), reference, outline: { ...outline, papers, papersFailed, bibliography, unloaded } }, 201);
        return;
      }

      // Import from Overleaf on the Writing page (see writer-projects.mjs): whether it is offered and the saved tokens, add
      // a token, start an import, and its state. The same sign-in, role and same-origin checks as a new project. The token
      // goes on to Writer once and is never kept, sent back or logged (the access log has only the method and the path).
      if (overleafMatch) {
        assertRole(identity, writerSso.enabled ? ["admin", "editor", "editor-pro"] : ["admin", "editor", "editor-pro", "user", "user-pro"]);
        const [, part, job] = overleafMatch;
        const accountId = identity.accountId;
        try {
          if (!part) {
            if (method !== "GET") throw new HttpError(405, "Use GET.", "METHOD_NOT_ALLOWED");
            overleafLimit("read", accountId);
            if (!writerProjects.enabled) { apiSuccess(response, { available: false, credentials: [] }); return; }
            try { const access = await writerProjects.gitAccess(accountId); apiSuccess(response, { available: access.enabled, credentials: access.credentials }); }
            catch (error) {
              if (!(error instanceof WriterProjectsError)) throw error;
              // Offered, so the first step taken says to open Writer once (the page's usual guidance).
              apiSuccess(response, error.extra.code === "WRITER_ACCOUNT_MISSING" ? { available: true, credentials: [], code: "WRITER_ACCOUNT_MISSING" } : { available: false, credentials: [] });
            }
            return;
          }
          if (part === "tokens") {
            if (job) throw new HttpError(404, "Not found.", "NOT_FOUND");
            if (method !== "POST") throw new HttpError(405, "Use POST.", "METHOD_NOT_ALLOWED");
            overleafLimit("tokens", accountId);
            const input = await readJson(request, 8 * 1024);
            const result = await writerProjects.addGitAccess(accountId, { label: input?.label ?? undefined, secret: input?.token });
            apiSuccess(response, result, 201);
            return;
          }
          if (!job) {
            if (method !== "POST") throw new HttpError(405, "Use POST.", "METHOD_NOT_ALLOWED");
            overleafLimit("import", accountId);
            const input = await readJson(request, 8 * 1024);
            // Read here too (Writer reads it once more): an Overleaf address or Overleaf's own git clone line, nothing else.
            const read = importRemote(input?.remote, { testRoot: config.writerGitTestRoot });
            if (!read) throw new HttpError(400, "Paste the address or the git clone line from Overleaf.", "INVALID_WRITING_SOURCE");
            const paper = input?.paper ? libraryPaper(input.paper) : null;
            const map = input?.map ? ownMap(input.map) : null;
            // The Branch field when filled, else the line's -b (anything that is not text is refused by the client).
            const typed = input?.branch;
            const branch = typed === undefined || typed === null || (typeof typed === "string" && !typed.trim()) ? read.branch : typed;
            // The map's section outline is never applied: an imported project keeps its own text.
            const started = await writerProjects.startImport(accountId, { remote: read.remote, branch, credentialId: input?.credentialId, name: input?.name, requestId: input?.requestId });
            rememberImport(accountId, started.job, { paperId: paper?.id ?? null, mapId: map?.id ?? null });
            apiSuccess(response, started, 202);
            return;
          }
          if (method !== "GET") throw new HttpError(405, "Use GET.", "METHOD_NOT_ALLOWED");
          overleafLimit("poll", accountId);
          const state = await writerProjects.importState(accountId, job);
          if (state.state !== "done") { apiSuccess(response, state); return; }
          // Done: the link is built here (with the map hand-off when the import was for a map), and the paper, when the
          // import was for one, goes into the bibliography as for any new project: once per job, however often it is asked.
          const memo = overleafImports.get(accountId + ":" + job);
          const out = { state: "done", projectId: state.projectId, url: writerProjects.openUrl(state.projectId, { map: memo?.mapId ?? undefined }), skipped: state.skipped, ...(state.skippedMore ? { skippedMore: state.skippedMore } : {}) };
          if (memo?.paperId) {
            memo.added ??= (async () => {
              if (!store.get(memo.paperId)) return { reference: null, paperError: { message: "Paper not found." } };
              try { return { reference: await writerProjects.addPaper(accountId, state.projectId, memo.paperId) }; }
              catch (error) {
                if (!(error instanceof WriterProjectsError)) return { reference: null, paperError: { message: "The paper could not be added." } };
                return { reference: null, paperError: { message: error.message, ...(error.extra.files?.length ? { files: error.extra.files } : {}) } };
              }
            })();
            Object.assign(out, await memo.added);
          }
          apiSuccess(response, out);
        } catch (error) {
          if (!(error instanceof WriterProjectsError)) throw error;
          // Writer not answering is said in plain words; its refusals and limits in its own.
          if (error.status === 503) { sendJson(response, 503, { error: { code: "WRITER_UNAVAILABLE", message: error.message }, meta: { timestamp: new Date().toISOString() } }); return; }
          throw new HttpError(error.status, error.message, error.extra.code ?? "WRITER_IMPORT", error.extra.files ? { files: error.extra.files } : null);
        }
        return;
      }

      // The templates a new Writer project can start from (the Admin also sees hidden ones).
      if (method === "GET" && pathname === "/api/writing/templates") {
        assertRole(identity, writerSso.enabled ? ["admin", "editor", "editor-pro"] : ["admin", "editor", "editor-pro", "user", "user-pro"]);
        apiSuccess(response, { templates: await writerTemplates.list({ admin: identity.role === "admin" }) });
        return;
      }

      if (method === "GET" && pathname === "/api/writing") {
        assertRole(identity, writerSso.enabled ? ["admin", "editor", "editor-pro"] : ["admin", "editor", "editor-pro", "user", "user-pro"]);
        if (!config.writingBase) { apiSuccess(response, { enabled: false }); return; }
        // Relative to the base, so a mount path such as /writer/ is kept.
        const open = new URL(writingOpenUrl(config.writingBase));
        const context = [];
        for (const key of ['paper', 'map']) {
          const id = url.searchParams.get(key);
          if (!id) continue;
          if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)) throw new HttpError(400, "Invalid writing source.", "INVALID_WRITING_SOURCE");
          if (key === 'paper') {
            const paper = store.get(id);
            if (!paper) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
            context.push({ type: 'paper', title: paper.title });
          } else {
            let map;
            try { map = research.get(id, identity); }
            catch (error) { if (error.status) throw new HttpError(error.status, error.message, error.code); throw error; }
            context.push({ type: 'map', title: map.question });
          }
          open.searchParams.set(key, id);
        }
        // With LitraLib sign-in on, the link signs the member in to Writer first, then opens the same place.
        const openUrl = writerSso.enabled ? "/api/writing/signin?next=" + encodeURIComponent(open.pathname + open.search) : open.href;
        apiSuccess(response, { enabled: true, openUrl, context });
        return;
      }

      if (method === "GET" && pathname === "/api/settings") {
        const publicSettings = settingsStore.publicPluginSettings();
        apiSuccess(response, {
          plugins: Object.values(PLUGIN_DEFINITIONS).map((plugin) => ({
            ...plugin,
            ...publicSettings[plugin.id],
          })),
          writingEnabled: Boolean(config.writingBase) && writingAllowed(identity),
          passwordHintsEnabled: settingsStore.data.passwordHintsEnabled,
          piInsightsShared: settingsStore.data.piInsightsShared && identity.role !== "visitor",
          passwordHint: settingsStore.data.passwordHintsEnabled ? settingsStore.passwordHintFor(identity.accountId) : "",
          ...(identity.role === "admin" ? { accounts: settingsStore.publicAccounts(), backupRestoreLimitBytes: config.maxBackupBytes } : {}),
        });
        return;
      }

      if (method === "POST" && pathname === "/api/feedback") {
        assertRole(identity, ["admin", "editor", "editor-pro", "user"]);
        const input = await readJson(request, 4 * 1024);
        try {
          const feedback = await settingsStore.createFeedback({
            message: input.message,
            accountId: identity.accountId,
            author: identity.displayName,
            role: identity.role,
          });
          apiSuccess(response, feedback, 201);
        } catch (error) {
          throw new HttpError(400, error.message, "INVALID_FEEDBACK");
        }
        return;
      }

      if (method === "GET" && pathname === "/api/admin/feedback") {
        assertRole(identity, ["admin"]);
        apiSuccess(response, settingsStore.listFeedback());
        return;
      }

      const feedbackMatch = pathname.match(/^\/api\/admin\/feedback\/([a-f0-9-]+)$/i);
      if (feedbackMatch) {
        assertRole(identity, ["admin"]);
        if (method === "DELETE") {
          const removed = await settingsStore.deleteFeedback(feedbackMatch[1]);
          if (!removed) throw new HttpError(404, "Feedback not found.", "FEEDBACK_NOT_FOUND");
          apiSuccess(response, { deleted: true, id: removed.id });
          return;
        }
      }

      if (pathname === "/api/admin/signup") {
        assertRole(identity, ["admin"]);
        if (method === "GET") {
          apiSuccess(response, {
            pendingVisitorAccess: settingsStore.data.signup.pendingVisitorAccess,
            applications: settingsStore.listSignupApplications(),
          });
          return;
        }
        if (method === "PATCH") {
          const input = await readJson(request, 8 * 1024);
          if (typeof input.pendingVisitorAccess !== "boolean") throw new HttpError(400, "Choose whether pending applicants receive Visitor access.", "INVALID_SIGNUP_POLICY");
          apiSuccess(response, { pendingVisitorAccess: await settingsStore.setPendingVisitorAccess(input.pendingVisitorAccess) });
          return;
        }
      }

      if (pathname === "/api/admin/invites") {
        assertRole(identity, ["admin"]);
        if (method === "GET") { apiSuccess(response, { invites: invites.list() }); return; }
        if (method === "POST") {
          const input = await readJson(request, 4 * 1024);
          try { apiSuccess(response, await invites.create({ role: input.role, note: input.note }, identity.accountId), 201); }
          catch (error) { if (error.code === "INVITE_ERROR") throw new HttpError(error.status ?? 400, error.message, "INVALID_INVITE"); throw error; }
          return;
        }
      }

      const inviteMatch = pathname.match(/^\/api\/admin\/invites\/([a-f0-9-]+)$/i);
      if (inviteMatch && method === "DELETE") {
        assertRole(identity, ["admin"]);
        if (!(await invites.revoke(inviteMatch[1]))) throw new HttpError(404, "Open invite not found.", "INVITE_NOT_FOUND");
        apiSuccess(response, { revoked: true, id: inviteMatch[1] });
        return;
      }

      const signupApplicationMatch = pathname.match(/^\/api\/admin\/signup\/([a-f0-9-]+)$/i);
      if (signupApplicationMatch) {
        assertRole(identity, ["admin"]);
        const application = settingsStore.accountById(signupApplicationMatch[1]);
        if (!application || application.approvalStatus !== "pending") throw new HttpError(404, "Signup application not found.", "SIGNUP_NOT_FOUND");
        if (method === "POST") {
          const input = await readJson(request, 8 * 1024);
          try {
            apiSuccess(response, await settingsStore.approveSignupApplication(application.id, String(input.role ?? "")));
          } catch (error) {
            throw new HttpError(400, error.message, "INVALID_SIGNUP_ROLE");
          }
          return;
        }
        if (method === "DELETE") {
          await settingsStore.deleteAccount(application.id);
          await agentTokens.removeAccount(application.id);
          await readingPreferences.dropAccount(application.id);
          await magazine.dropAccount(application.id);
          apiSuccess(response, { rejected: true, username: application.username });
          return;
        }
      }


      if (method === "GET" && pathname === "/api/admin/users/status") {
        assertRole(identity, ["admin"]);
        const accounts = [
          {
            id: "admin",
            username: "admin",
            displayName: "Admin",
            role: "admin",
            enabled: true,
            ...settingsStore.data.adminActivity,
          },
          ...settingsStore.publicAccounts(),
        ].map((account) => ({
          id: account.id,
          username: account.username,
          displayName: account.displayName,
          role: account.role,
          enabled: account.enabled,
          lastLoginAt: account.lastLoginAt,
          lastSeenAt: account.lastSeenAt,
          status: activityStatus(account.enabled, account.lastSeenAt),
          paperCount: store.data.papers.filter((paper) => paper.ownerId === account.id).length,
          privateTagCount: store.listPrivateTags(account.id).length,
        }));
        apiSuccess(response, { accounts, onlineCount: accounts.filter((account) => account.status === "online").length });
        return;
      }

      if (method === "GET" && pathname === "/api/index/status") {
        assertRole(identity, ["admin"]);
        apiSuccess(response, { metadata: store.indexStatus(), fulltext: { ...(fulltext?.status() ?? { status: "off" }), online: settingsStore.data.fulltextOnline !== false, doi: settingsStore.data.fulltextDoi } });
        return;
      }
      if (method === "POST" && pathname === "/api/index/fulltext/rebuild") {
        assertRole(identity, ["admin"]);
        if (!fulltext) throw new HttpError(409, "PDF text search is not enabled on this server.", "FULLTEXT_OFF");
        fulltext.pause();
        await fulltext.resume({ rebuild: true });
        apiSuccess(response, { fulltext: fulltext.status() }, 202);
        return;
      }

      if (pathname === "/api/settings/agent-tokens" || pathname.startsWith("/api/settings/agent-tokens/") || pathname === "/api/settings/agent-activity") {
        assertRole(identity, ["admin", "editor", "editor-pro", "user", "user-pro"]);
        const tokenMatch = pathname.match(/^\/api\/settings\/agent-tokens\/([a-f0-9-]{36})$/i);
        const credential = credentialFor(identity);
        try {
          if (pathname === "/api/settings/agent-tokens" && method === "GET") { apiSuccess(response, { tokens: agentTokens.list(identity.accountId, { role: identity.role, credential }), scopes: AGENT_SCOPES, reserved: RESERVED_SCOPES }); return; }
          if (pathname === "/api/settings/agent-tokens" && method === "POST") { apiSuccess(response, await agentTokens.create(identity, await readJson(request, 4096), credential), 201); return; }
          if (tokenMatch && method === "DELETE") {
            if (!(await agentTokens.revoke(identity.accountId, tokenMatch[1]))) throw new HttpError(404, "Agent token not found.", "AGENT_TOKEN_NOT_FOUND");
            publisherSelections.revokeToken(identity.accountId, tokenMatch[1]);
            apiSuccess(response, { revoked: true }); return;
          }
          if (pathname === "/api/settings/agent-activity" && method === "GET") {
            const all = url.searchParams.get("all") === "1";
            if (all) assertRole(identity, ["admin"]);
            apiSuccess(response, { entries: agentTokens.activity(identity.accountId, { all }) }); return;
          }
        } catch (error) {
          if (error instanceof HttpError) throw error;
          if (error.status) throw new HttpError(error.status, error.message, error.code);
          throw error;
        }
        throw new HttpError(405, "Unsupported agent token operation.", "METHOD_NOT_ALLOWED");
      }

      if (method === "PATCH" && pathname === "/api/settings/profile") {
        const account = identity.accountId === "admin" ? null : settingsStore.accountById(identity.accountId);
        if (!account || account.approvalStatus !== "approved") {
          throw new HttpError(403, "Profile changes are available after account approval.", "PROFILE_READ_ONLY");
        }
        const input = await readJson(request, 8 * 1024);
        try {
          const displayName = await settingsStore.changeAccountDisplayName(account.id, input.displayName);
          const refreshedIdentity = { ...identity, displayName };
          apiSuccess(response, { identity: refreshedIdentity, capabilities: capabilitiesFor(refreshedIdentity) });
        } catch (error) {
          throw new HttpError(400, error.message, "INVALID_PROFILE");
        }
        return;
      }

      if (method === "PUT" && pathname === "/api/settings/fulltext-online") {
        assertRole(identity, ["admin"]);
        const input = await readJson(request, 8 * 1024);
        if (typeof input.enabled !== "boolean") throw new HttpError(400, "Choose whether online PDFs are indexed.", "INVALID_FULLTEXT_ONLINE");
        if (input.doi !== undefined && typeof input.doi !== "boolean") throw new HttpError(400, "Choose whether DOI lookup is enabled.", "INVALID_FULLTEXT_DOI");
        const enabled = await settingsStore.setFulltextOnline(input.enabled, input.doi);
        await fulltext?.onlineChanged();
        apiSuccess(response, { enabled, doi: settingsStore.data.fulltextDoi, fulltext: fulltext?.status() ?? { status: "off" } });
        return;
      }
      // Writer project templates (Admin): upload a zip (raw body, ?name= the file's name), edit, hide or delete one.
      const templateMatch = pathname.match(/^\/api\/admin\/writer-templates(?:\/([a-z0-9-]{1,64}))?$/);
      if (templateMatch) {
        assertRole(identity, ["admin"]);
        if (!templateMatch[1] && method === "GET") { apiSuccess(response, { templates: await writerTemplates.list({ admin: true }) }); return; }
        if (!templateMatch[1] && method === "POST") {
          const contentType = String(request.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
          if (!["application/zip", "application/x-zip-compressed", "application/octet-stream"].includes(contentType)) throw new HttpError(415, "Upload a .zip file.", "INVALID_FILE_TYPE");
          const body = await readBody(request, TEMPLATE_LIMIT_BYTES).catch((error) => { if (error.status === 413) throw new HttpError(413, "A template zip may be at most 50 MB.", "WRITER_TEMPLATE_TOO_LARGE"); throw error; });
          apiSuccess(response, { template: await writerTemplates.upload(body, { name: url.searchParams.get("name") || "" }).catch(templateFail) }, 201);
          return;
        }
        if (templateMatch[1] && method === "PATCH") { apiSuccess(response, { template: await writerTemplates.update(templateMatch[1], await readJson(request, 8 * 1024)).catch(templateFail) }); return; }
        if (templateMatch[1] && method === "DELETE") { await writerTemplates.remove(templateMatch[1]).catch(templateFail); apiSuccess(response, { removed: true }); return; }
        throw new HttpError(405, "Use GET, POST, PATCH or DELETE.", "METHOD_NOT_ALLOWED");
      }

      // Writer's Agent settings (Admin only); paper Pi keeps its own.
      if (pathname === "/api/admin/writer-agent" && ["GET", "PATCH"].includes(method)) {
        assertRole(identity, ["admin"]);
        if (method === "PATCH") {
          const input = await readJson(request, 8 * 1024), problem = writerAgentProblem(input);
          if (problem) throw new HttpError(400, problem, "INVALID_WRITER_AGENT_SETTINGS");
          apiSuccess(response, { settings: await settingsStore.setWriterAgent(input) });
          return;
        }
        apiSuccess(response, { settings: structuredClone(settingsStore.data.writerAgent), models: (await aiConnection.insightModels()).filter(model => !model.added), defaultModel: aiConnection.model(), tokenAverages: piService.usage.tokenAverages() });
        return;
      }

      if (method === "PATCH" && pathname === "/api/settings/pi-insights-policy") {
        assertRole(identity, ["admin"]);
        const input = await readJson(request, 8 * 1024);
        if (typeof input.enabled !== "boolean") throw new HttpError(400, "Choose whether saved Pi insights are shared.", "INVALID_PI_POLICY");
        apiSuccess(response, { enabled: await settingsStore.setPiInsightsShared(input.enabled) });
        return;
      }

      if (method === "PATCH" && pathname === "/api/settings/password-hint-policy") {
        assertRole(identity, ["admin"]);
        const input = await readJson(request, 8 * 1024);
        if (typeof input.enabled !== "boolean") throw new HttpError(400, "Choose whether password hints are enabled.", "INVALID_PASSWORD_HINT_POLICY");
        apiSuccess(response, { enabled: await settingsStore.setPasswordHintsEnabled(input.enabled) });
        return;
      }

      if (method === "PATCH" && pathname === "/api/settings/password-hint") {
        assertRole(identity, ["admin", "editor", "editor-pro", "user", "visitor"]);
        if (!settingsStore.data.passwordHintsEnabled) throw new HttpError(403, "Password hints are disabled by Admin.", "PASSWORD_HINTS_DISABLED");
        const input = await readJson(request, 8 * 1024);
        const hint = input.passwordHint;
        if (typeof hint !== "string") throw new HttpError(400, "Password hint must be text.", "INVALID_PASSWORD_HINT");
        if (identity.role === "admin" && hint.trim() && verifyConfiguredPassword(hint.trim())) {
          throw new HttpError(400, "Password hint must not be the password itself.", "INVALID_PASSWORD_HINT");
        }
        try {
          const saved = await settingsStore.changePasswordHint(identity.accountId, hint);
          if (saved === null) throw new HttpError(404, "Account not found.", "ACCOUNT_NOT_FOUND");
          apiSuccess(response, { passwordHint: saved });
        } catch (error) {
          if (error instanceof HttpError) throw error;
          throw new HttpError(400, error.message, "INVALID_PASSWORD_HINT");
        }
        return;
      }

      if (method === "PATCH" && pathname === "/api/settings/password") {
        assertRole(identity, ["admin", "user"]);
        const input = await readJson(request, 16 * 1024);
        const currentPassword = String(input.currentPassword ?? "");
        const newPassword = String(input.newPassword ?? "");
        const account = identity.role === "admin" ? null : settingsStore.accountById(identity.accountId);
        const currentPasswordValid = identity.role === "admin"
          ? verifyConfiguredPassword(currentPassword)
          : Boolean(account?.passwordHash && verifyPassword(currentPassword, "", account.passwordHash));
        if (!currentPasswordValid) {
          throw new HttpError(400, "Current password is incorrect.", "INVALID_CURRENT_PASSWORD");
        }
        const minimumLength = passwordMinimumForRole(identity.role);
        if (newPassword.length < minimumLength) {
          throw new HttpError(400, `New password must contain at least ${minimumLength} characters.`, "WEAK_PASSWORD");
        }
        if (newPassword !== String(input.confirmPassword ?? "")) {
          throw new HttpError(400, "New password confirmation does not match.", "PASSWORD_MISMATCH");
        }
        if (currentPassword === newPassword) {
          throw new HttpError(400, "New password must be different from the current password.", "PASSWORD_UNCHANGED");
        }
        if (settingsStore.passwordHintFor(identity.accountId) === newPassword) {
          throw new HttpError(400, "New password must not match your password hint.", "PASSWORD_MATCHES_HINT");
        }
        const version = identity.role === "admin"
          ? await settingsStore.changePassword(newPassword)
          : await settingsStore.changeAccountPassword(identity.accountId, newPassword);
        if (!version) throw new HttpError(404, "Account not found.", "ACCOUNT_NOT_FOUND");
        const refreshedIdentity = identity.role === "admin" ? adminIdentity() : identity;
        const token = issueSession(version, refreshedIdentity, request);
        apiSuccess(response, { changed: true }, 200, {
          "Set-Cookie": sessionCookie(token, config.sessionHours, config.cookieSecure),
        });
        return;
      }

      if (method === "POST" && pathname === "/api/settings/accounts") {
        assertRole(identity, ["admin"]);
        const input = await readJson(request, 16 * 1024);
        if (!settingsStore.data.passwordHintsEnabled && String(input.passwordHint ?? "").trim()) throw new HttpError(403, "Enable password hints before assigning one.", "PASSWORD_HINTS_DISABLED");
        try {
          apiSuccess(response, await settingsStore.createAccount(input), 201);
        } catch (error) {
          const duplicate = /already exists/i.test(error.message);
          throw new HttpError(duplicate ? 409 : 400, error.message, duplicate ? "ACCOUNT_EXISTS" : "INVALID_ACCOUNT");
        }
        return;
      }

      if (method === "POST" && pathname === "/api/settings/accounts/import") {
        assertRole(identity, ["admin"]);
        const input = await readJson(request, 512 * 1024);
        if (!settingsStore.data.passwordHintsEnabled && Array.isArray(input.accounts) && input.accounts.some((account) => String(account?.passwordHint ?? "").trim())) throw new HttpError(403, "Enable password hints before importing them.", "PASSWORD_HINTS_DISABLED");
        try {
          const accounts = await settingsStore.createAccounts(input.accounts);
          apiSuccess(response, { created: accounts.length, accounts }, 201);
        } catch (error) {
          const duplicate = /already exists/i.test(error.message);
          throw new HttpError(duplicate ? 409 : 400, error.message, duplicate ? "ACCOUNT_EXISTS" : "INVALID_ACCOUNT_IMPORT");
        }
        return;
      }

      if (method === "POST" && pathname === "/api/settings/accounts/bulk") {
        assertRole(identity, ["admin"]);
        const input = await readJson(request, 64 * 1024);
        try {
          const result = await settingsStore.bulkUpdateAccounts(input.ids, input.action, input.password);
          if (input.action === "delete") for (const id of new Set(input.ids)) { await readingPreferences.dropAccount(id); await magazine.dropAccount(id); }
          apiSuccess(response, result);
        } catch (error) {
          throw new HttpError(400, error.message, "INVALID_ACCOUNT_BULK_ACTION");
        }
        return;
      }

      const accountSettingsMatch = pathname.match(/^\/api\/settings\/accounts\/([a-f0-9-]+)$/i);
      if (accountSettingsMatch && method === "PATCH") {
        assertRole(identity, ["admin"]);
        try {
          const input = await readJson(request, 16 * 1024);
          if (!settingsStore.data.passwordHintsEnabled && Object.hasOwn(input, "passwordHint")) throw new HttpError(403, "Enable password hints before changing them.", "PASSWORD_HINTS_DISABLED");
          const account = await settingsStore.updateAccount(accountSettingsMatch[1], input);
          if (!account) throw new HttpError(404, "Account not found.", "ACCOUNT_NOT_FOUND");
          apiSuccess(response, account);
        } catch (error) {
          if (error instanceof HttpError) throw error;
          throw new HttpError(400, error.message, "INVALID_ACCOUNT");
        }
        return;
      }
      if (accountSettingsMatch && method === "DELETE") {
        assertRole(identity, ["admin"]);
        const account = await settingsStore.deleteAccount(accountSettingsMatch[1]);
        if (account) {
          await agentTokens.removeAccount(accountSettingsMatch[1]);
          await readingPreferences.dropAccount(accountSettingsMatch[1]);
          await magazine.dropAccount(accountSettingsMatch[1]);
          await projects.dropAccount(accountSettingsMatch[1]);
        }
        if (!account) throw new HttpError(404, "Account not found.", "ACCOUNT_NOT_FOUND");
        apiSuccess(response, { deleted: true });
        return;
      }

      if (method === "GET" && pathname === "/api/shared-tags/recipients") {
        assertRole(identity, ["admin", "user"]);
        apiSuccess(response, eligibleSharedTagRecipients(identity));
        return;
      }

      if (pathname === "/api/shared-tags") {
        assertRole(identity, ["admin", "user"]);
        if (method === "GET") {
          const tags = settingsStore.listSharedTags(identity.accountId, { includeAll: identity.role === "admin" })
            .map((tag) => presentSharedTag(tag, identity));
          apiSuccess(response, tags);
          return;
        }
        if (method === "POST") {
          const input = await readJson(request, 512 * 1024);
          const name = String(input.name ?? "").trim().slice(0, 100);
          if (!name) throw new HttpError(400, "Enter a shared tag name.", "SHARED_TAG_NAME_REQUIRED");
          if (settingsStore.data.sharedTags.filter((tag) => tag.ownerId === identity.accountId).length >= 100) throw new HttpError(400, "You can own at most 100 shared tags.", "SHARED_TAG_LIMIT");
          const memberIds = validateSharedMemberIds(input.memberIds ?? [], identity.accountId, identity);
          const paperIds = validateSharedPaperIds(input.paperIds ?? []);
          const tag = await settingsStore.createSharedTag({ name, ownerId: identity.accountId, memberIds, paperIds });
          apiSuccess(response, presentSharedTag(tag, identity), 201);
          return;
        }
      }

      const sharedTagMatch = pathname.match(/^\/api\/shared-tags\/([a-f0-9-]+)$/i);
      if (sharedTagMatch) {
        assertRole(identity, ["admin", "user"]);
        const tag = settingsStore.sharedTagById(sharedTagMatch[1]);
        if (!tag || !canAccessSharedTag(tag, identity)) throw new HttpError(404, "Shared tag not found.", "SHARED_TAG_NOT_FOUND");
        if (method === "GET") {
          apiSuccess(response, presentSharedTag(tag, identity));
          return;
        }
        if (method === "PATCH") {
          if (!canEditSharedTag(tag, identity)) throw new HttpError(403, "You cannot edit this shared tag.", "SHARED_TAG_READ_ONLY");
          const input = await readJson(request, 512 * 1024);
          const updates = {};
          if (Object.hasOwn(input, "name")) {
            updates.name = String(input.name ?? "").trim().slice(0, 100);
            if (!updates.name) throw new HttpError(400, "Enter a shared tag name.", "SHARED_TAG_NAME_REQUIRED");
          }
          if (Object.hasOwn(input, "memberIds")) updates.memberIds = validateSharedMemberIds(input.memberIds, tag.ownerId, identity);
          if (Object.hasOwn(input, "paperIds")) updates.paperIds = validateSharedPaperIds(input.paperIds);
          if (!Object.keys(updates).length) throw new HttpError(400, "Choose a shared tag field to update.", "SHARED_TAG_UPDATE_REQUIRED");
          const updated = await settingsStore.updateSharedTag(tag.id, updates);
          apiSuccess(response, presentSharedTag(updated, identity));
          return;
        }
        if (method === "DELETE") {
          if (!canDeleteSharedTag(tag, identity)) throw new HttpError(403, "Only the shared tag owner or Admin can delete it.", "SHARED_TAG_DELETE_FORBIDDEN");
          await settingsStore.deleteSharedTag(tag.id);
          await tagPreferences.dropKey(`shared:${tag.id}`);
          apiSuccess(response, { deleted: true });
          return;
        }
      }

      if (pathname === "/api/tag-suggestions") {
        assertRole(identity, ["admin", "user"]);
        if (method === "GET") {
          apiSuccess(response, settingsStore.listTagSuggestions(identity.role === "admin" ? "" : identity.accountId));
          return;
        }
        if (method === "POST") {
          assertRole(identity, ["user"]);
          const input = await readJson(request, 8 * 1024);
          const name = String(input.name ?? "").trim().slice(0, 100);
          const paperId = String(input.paperId ?? "").trim().slice(0, 80);
          if (!name) throw new HttpError(400, "Enter a public tag name.", "TAG_NAME_REQUIRED");
          const paper = store.get(paperId);
          if (!paper) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
          if (paper.folders.some((folder) => folder.toLocaleLowerCase() === name.toLocaleLowerCase())) throw new HttpError(409, "That public tag is already assigned to this paper.", "TAG_ALREADY_ASSIGNED");
          try {
            apiSuccess(response, await settingsStore.createTagSuggestion({ name, paperId: paper.id, paperTitle: paper.title, accountId: identity.accountId, requestedBy: identity.displayName }), 201);
          } catch (error) {
            throw new HttpError(409, error.message, "TAG_SUGGESTION_EXISTS");
          }
          return;
        }
      }

      const tagSuggestionMatch = pathname.match(/^\/api\/admin\/tag-suggestions\/([a-f0-9-]+)$/i);
      if (tagSuggestionMatch && method === "POST") {
        assertRole(identity, ["admin"]);
        const suggestion = settingsStore.tagSuggestionById(tagSuggestionMatch[1]);
        if (!suggestion) throw new HttpError(404, "Tag suggestion not found.", "TAG_SUGGESTION_NOT_FOUND");
        const paper = store.get(suggestion.paperId);
        if (!paper) throw new HttpError(404, "The suggested paper no longer exists.", "PAPER_NOT_FOUND");
        const existing = store.listFolders().find((folder) => folder.toLocaleLowerCase() === suggestion.name.toLocaleLowerCase());
        const name = existing || await store.createFolder(suggestion.name, paper.id);
        if (existing && !paper.folders.includes(name)) await store.update(paper.id, { folders: [...paper.folders, name] });
        await settingsStore.deleteTagSuggestion(suggestion.id);
        apiSuccess(response, { approved: true, name, paperId: paper.id, created: !existing });
        return;
      }
      if (tagSuggestionMatch && method === "DELETE") {
        assertRole(identity, ["admin"]);
        const suggestion = await settingsStore.deleteTagSuggestion(tagSuggestionMatch[1]);
        if (!suggestion) throw new HttpError(404, "Tag suggestion not found.", "TAG_SUGGESTION_NOT_FOUND");
        apiSuccess(response, { rejected: true, name: suggestion.name });
        return;
      }

      const pluginSettingsMatch = pathname.match(/^\/api\/settings\/plugins\/([a-zA-Z]+)$/);
      if (pluginSettingsMatch && method === "PATCH") {
        assertRole(identity, ["admin"]);
        const id = pluginSettingsMatch[1];
        if (!PLUGIN_DEFINITIONS[id]) throw new HttpError(404, "Metadata plugin not found.", "PLUGIN_NOT_FOUND");
        const input = await readJson(request, 16 * 1024);
        if (id === "crossref" && input.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(input.email))) {
          throw new HttpError(400, "Enter a valid contact email.", "INVALID_EMAIL");
        }
        if (input.clearApiKey === true) input.apiKey = "";
        await settingsStore.updatePlugin(id, input);
        if (settingsStore.data.fulltextDoi && ["openAlex", "semanticScholar"].includes(id)) await fulltext?.reconcile();
        const publicSettings = settingsStore.publicPluginSettings();
        apiSuccess(response, { ...PLUGIN_DEFINITIONS[id], ...publicSettings[id] });
        return;
      }

      const pluginLookupMatch = pathname.match(/^\/api\/plugins\/([a-zA-Z]+)\/lookup$/);
      if (pluginLookupMatch && method === "POST") {
        assertRole(identity, ["admin", "user"]);
        const id = pluginLookupMatch[1];
        if (!PLUGIN_DEFINITIONS[id]) throw new HttpError(404, "Metadata plugin not found.", "PLUGIN_NOT_FOUND");
        const pluginSettings = settingsStore.data.plugins[id];
        if (!pluginSettings?.enabled) throw new HttpError(400, "Metadata plugin is disabled.", "PLUGIN_DISABLED");
        const input = await readJson(request, 16 * 1024);
        if (id === "github") {
          if (!String(input.title ?? "").trim()) throw new HttpError(400, "Enter a paper title before searching GitHub.", "LOOKUP_QUERY_REQUIRED");
          try {
            apiSuccess(response, { provider: id, ...await findGithubRepositories(pluginSettings, input) });
          } catch (error) {
            throw new HttpError(502, error.message, "PLUGIN_LOOKUP_FAILED");
          }
          return;
        }
        if (!String(input.doi ?? "").trim() && !String(input.arxiv ?? "").trim() && !String(input.title ?? "").trim()) {
          throw new HttpError(400, "Enter a DOI, arXiv identifier, or title before looking up metadata.", "LOOKUP_QUERY_REQUIRED");
        }
        if (id === "googleScholar") {
          apiSuccess(response, { provider: id, candidates: [], externalUrl: googleScholarSearchUrl(input) });
          return;
        }
        try {
          const candidates = await lookupPaperMetadata(id, pluginSettings, input);
          apiSuccess(response, { provider: id, candidates });
        } catch (error) {
          throw new HttpError(502, error.message, "PLUGIN_LOOKUP_FAILED");
        }
        return;
      }

      if (pathname === "/api/tags/dictionary") {
        assertRole(identity, ["admin", "editor", "editor-pro"]);
        if (method === "GET") { apiSuccess(response, store.data.tagVocabulary); return; }
        if (method === "PUT") {
          const input = await readJson(request, 256 * 1024);
          if (!Array.isArray(input.entries)) throw new HttpError(400, "Provide the public-tag dictionary entries.", "INVALID_TAG_DICTIONARY");
          let vocabulary;
          try { vocabulary = normalizeTagVocabulary(input.entries); }
          catch (error) { throw new HttpError(400, error.message, "INVALID_TAG_DICTIONARY"); }
          await store.transaction(async draft => { draft.data.tagVocabulary = vocabulary; await draft.persist(); });
          apiSuccess(response, vocabulary); return;
        }
      }
      if (pathname === "/api/tags/review") {
        assertRole(identity, ["admin", "editor", "editor-pro"]);
        if (method === "GET") {
          const paperId = url.searchParams.get("paperId") || undefined;
          if (paperId && !store.get(paperId)) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
          apiSuccess(response, reviewPublicTags(store, paperAssistant, { paperId })); return;
        }
        if (method === "POST") {
          const input = await readJson(request, 5 * 1024 * 1024);
          let result;
          try { result = await store.transaction(async draft => { const value = applyTagReview(draft, paperAssistant, input); await draft.persist(); return value; }); }
          catch (error) { throw new HttpError(error.status ?? 400, error.message, error.code ?? "INVALID_TAG_REVIEW"); }
          // Colours follow the curator's renames and merges; its Undo brings the colours back too.
          // Only renames touch colours: keep each account's colour and place for those keys (before) so Undo puts back just them.
          const renamed = result.renamed ?? [];
          curatorColorsUndo = renamed.length ? { after: store.data.tagCurationUndo?.after, saved: tagPreferences.captureKeys(renamed.flatMap(([from, to]) => [`public:${from}`, `public:${to}`])) } : null;
          for (const [from, to] of renamed) await tagPreferences.renameKey(`public:${from}`, `public:${to}`);
          const { renamed: _renamed, ...visible } = result;
          apiSuccess(response, visible); return;
        }
      }
      if (pathname === "/api/tags/review/undo" && method === "POST") {
        assertRole(identity, ["admin", "editor", "editor-pro"]);
        let result;
        const undoing = store.data.tagCurationUndo?.after;
        try { result = await store.transaction(async draft => { const value = undoTagReview(draft); await draft.persist(); return value; }); }
        catch (error) { throw new HttpError(error.status ?? 409, error.message, error.code ?? "TAG_REVIEW_CONFLICT"); }
        if (curatorColorsUndo && undoing && curatorColorsUndo.after === undoing) await tagPreferences.restoreKeys(curatorColorsUndo.saved);
        curatorColorsUndo = null;
        apiSuccess(response, result); return;
      }

      if (pathname === "/api/folders/abbreviations") {
        if (method === "GET") {
          apiSuccess(response, store.listFolderAbbreviations());
          return;
        }
        if (method === "PATCH") {
          assertRole(identity, ["admin", "editor", "editor-pro"]);
          const input = await readJson(request, 8 * 1024);
          const name = String(input.name ?? "").trim().slice(0, 100);
          if (typeof input.abbreviation !== "string" || input.abbreviation.trim().length > 24) throw new HttpError(400, "Public tag abbreviations must contain at most 24 characters.", "TAG_ABBREVIATION_INVALID");
          const abbreviation = input.abbreviation.trim();
          const updated = await store.setFolderAbbreviation(name, abbreviation);
          if (!updated) throw new HttpError(404, "Public tag not found.", "FOLDER_NOT_FOUND");
          apiSuccess(response, updated);
          return;
        }
      }

      if (method === "GET" && pathname === "/api/folders") {
        apiSuccess(response, store.listFolders());
        return;
      }
      if (method === "POST" && pathname === "/api/folders") {
        assertRole(identity, ["admin", "editor", "editor-pro"]);
        const input = await readJson(request, 8 * 1024);
        const name = String(input.name ?? "").trim().slice(0, 100);
        const paperId = String(input.paperId ?? "").trim().slice(0, 80);
        if (!name) throw new HttpError(400, "Enter a public tag name.", "FOLDER_NAME_REQUIRED");
        if (!paperId) throw new HttpError(400, "Assign a new public tag from a paper or bulk selection.", "PUBLIC_TAG_PAPER_REQUIRED");
        if (!store.get(paperId)) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        const folder = await store.createFolder(name, paperId);
        if (!folder) throw new HttpError(409, "That public tag is already assigned to this paper.", "TAG_ALREADY_ASSIGNED");
        apiSuccess(response, { name: folder, paperId }, 201);
        return;
      }
      if (method === "PATCH" && pathname === "/api/folders") {
        assertRole(identity, ["admin", "editor", "editor-pro"]);
        const input = await readJson(request, 8 * 1024);
        const name = String(input.name ?? "").trim().slice(0, 100);
        const newName = String(input.newName ?? "").trim().slice(0, 100);
        if (!name || !newName) throw new HttpError(400, "Enter the current and new folder names.", "FOLDER_NAME_REQUIRED");
        if (name !== newName && store.listFolders().includes(newName)) throw new HttpError(409, "That folder already exists.", "FOLDER_EXISTS");
        if (!await store.renameFolder(name, newName)) throw new HttpError(404, "Folder not found.", "FOLDER_NOT_FOUND");
        await tagPreferences.renameKey(`public:${name}`, `public:${newName}`);
        apiSuccess(response, { name: newName });
        return;
      }
      if (method === "DELETE" && pathname === "/api/folders") {
        assertRole(identity, ["admin", "editor", "editor-pro"]);
        const input = await readJson(request, 8 * 1024);
        const name = String(input.name ?? "").trim().slice(0, 100);
        if (!await store.deleteFolder(name)) throw new HttpError(404, "Folder not found.", "FOLDER_NOT_FOUND");
        await tagPreferences.dropKey(`public:${name}`);
        apiSuccess(response, { deleted: true });
        return;
      }

      if (pathname === "/api/reading-preferences" && ["GET", "PUT"].includes(method)) {
        if (method === "PUT") {
          const input = await readJson(request, 4 * 1024);
          try { await readingPreferences.setLanguage(identity.accountId, input?.language); }
          catch (error) { throw new HttpError(error.status ?? 400, error.message, error.code ?? "READING_PREFERENCES_INVALID"); }
        }
        apiSuccess(response, { ...readingPreferences.get(identity.accountId), languages: READING_LANGUAGES });
        return;
      }
      const readingMemoryMatch = pathname.match(/^\/api\/reading-preferences\/memory(?:\/([^/]+))?$/);
      if (readingMemoryMatch) {
        const id = readingMemoryMatch[1] ? decodeURIComponent(readingMemoryMatch[1]) : null;
        try {
          if (!id && method === "POST") { apiSuccess(response, await readingPreferences.addMemory(identity.accountId, (await readJson(request, 4 * 1024))?.text), 201); return; }
          if (!id && method === "DELETE") { await readingPreferences.clearMemory(identity.accountId); apiSuccess(response, { cleared: true }); return; }
          if (id && method === "PATCH") { apiSuccess(response, await readingPreferences.editMemory(identity.accountId, id, (await readJson(request, 4 * 1024))?.text)); return; }
          if (id && method === "DELETE") { await readingPreferences.removeMemory(identity.accountId, id); apiSuccess(response, { deleted: true }); return; }
        } catch (error) {
          if (error instanceof HttpError || !error.status) throw error;
          throw new HttpError(error.status, error.message, error.code ?? "READING_PREFERENCES_INVALID");
        }
      }

      if (pathname === "/api/tag-preferences") {
        assertRole(identity, ["admin", "user"]);
        if (method === "GET") { apiSuccess(response, visibleTagPreferences(identity)); return; }
        if (method === "PUT") {
          const input = await readJson(request, 256 * 1024);
          // A page may still hold a key the person has since lost (shared tag left, public tag renamed): drop those
          // already stored ones; any other hidden key is refused.
          const visible = visibleTagKeys(identity), stored = tagPreferences.get(identity.accountId);
          const stale = (key) => !visible.has(key) && (Object.hasOwn(stored.colors, key) || stored.order.includes(key));
          const colors = input.colors && typeof input.colors === "object" && !Array.isArray(input.colors) ? Object.fromEntries(Object.entries(input.colors).filter(([key]) => !stale(key))) : input.colors;
          const order = Array.isArray(input.order) ? input.order.filter((key) => !stale(key)) : input.order;
          try { await tagPreferences.put(identity.accountId, { colors, order }, visible); }
          catch (error) { throw new HttpError(error.status ?? 400, error.message, error.code ?? "TAG_PREFERENCES_INVALID"); }
          apiSuccess(response, visibleTagPreferences(identity));
          return;
        }
      }

      if (pathname === "/api/private-tags") {
        assertRole(identity, ["admin", "user"]);
        if (method === "GET") {
          apiSuccess(response, store.listPrivateTags(identity.accountId));
          return;
        }
        const input = await readJson(request, 8 * 1024);
        const name = String(input.name ?? "").trim().slice(0, 100);
        if (method === "POST") {
          if (!name) throw new HttpError(400, "Enter a private tag name.", "TAG_NAME_REQUIRED");
          const tag = await store.createPrivateTag(identity.accountId, name);
          if (!tag) throw new HttpError(409, "That private tag already exists.", "TAG_EXISTS");
          apiSuccess(response, { name: tag }, 201);
          return;
        }
        if (method === "PATCH") {
          const newName = String(input.newName ?? "").trim().slice(0, 100);
          if (!name || !newName) throw new HttpError(400, "Enter the current and new private tag names.", "TAG_NAME_REQUIRED");
          if (name !== newName && store.listPrivateTags(identity.accountId).includes(newName)) throw new HttpError(409, "That private tag already exists.", "TAG_EXISTS");
          if (!await store.renamePrivateTag(identity.accountId, name, newName)) throw new HttpError(404, "Private tag not found.", "TAG_NOT_FOUND");
          await tagPreferences.renameKey(`private:${name}`, `private:${newName}`, { accountId: identity.accountId });
          apiSuccess(response, { name: newName });
          return;
        }
        if (method === "DELETE") {
          if (!await store.deletePrivateTag(identity.accountId, name)) throw new HttpError(404, "Private tag not found.", "TAG_NOT_FOUND");
          await tagPreferences.dropKey(`private:${name}`, { accountId: identity.accountId });
          apiSuccess(response, { deleted: true });
          return;
        }
      }

      const privatePaperTagsMatch = pathname.match(/^\/api\/papers\/([a-f0-9-]+)\/private-tags$/i);
      if (privatePaperTagsMatch && method === "PATCH") {
        assertRole(identity, ["admin", "user"]);
        const paper = store.get(privatePaperTagsMatch[1]);
        if (!paper) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        const input = await readJson(request, 16 * 1024);
        await store.setPrivateTags(paper.id, identity.accountId, input.tags);
        apiSuccess(response, presentPaper(paper, identity));
        return;
      }

      if (pathname.startsWith("/api/research/")) {
        assertRole(identity, ["admin", "editor", "editor-pro", "user", "user-pro"]);
        const workspaceMatch = pathname.match(/^\/api\/research\/workspaces\/([a-f0-9-]{20,80})$/i);
        try {
          if (pathname === "/api/research/analyses" && method === "GET") { apiSuccess(response, await researchAnalysis.capabilities(identity)); return; }
          if (pathname === "/api/research/analyses" && method === "POST") { apiSuccess(response, await researchAnalysis.start(await readJson(request, 4096), identity), 202); return; }
          const analysisMatch = pathname.match(/^\/api\/research\/analyses\/([a-f0-9-]{20,80})$/i);
          if (analysisMatch && method === "GET") { apiSuccess(response, researchAnalysis.get(analysisMatch[1], identity)); return; }
          if (analysisMatch && method === "DELETE") { apiSuccess(response, await researchAnalysis.cancel(analysisMatch[1], identity)); return; }
          if (pathname === "/api/research/retrieve" && method === "POST") { apiSuccess(response, researchGraph.retrieve(await readJson(request, 16 * 1024), identity)); return; }
          if (pathname === "/api/research/answers" && method === "POST") { apiSuccess(response, await researchGraph.start(await readJson(request, 16 * 1024), identity), 202); return; }
          const answerMatch = pathname.match(/^\/api\/research\/answers\/([a-f0-9-]{20,80})$/i);
          if (answerMatch && method === "GET") { apiSuccess(response, researchGraph.get(answerMatch[1], identity)); return; }
          if (answerMatch && method === "DELETE") { apiSuccess(response, await researchGraph.cancel(answerMatch[1], identity)); return; }
          if (pathname === "/api/research/papers" && method === "GET") {
            const search = String(url.searchParams.get("search") ?? "").trim().slice(0, 300);
            const matches = store.list({ search, tagsFor: searchTagsFor(identity), rank: true });
            apiSuccess(response, { total: matches.length, papers: matches.slice(0, 60).map(paper => ({ id: paper.id, title: paper.title, authors: paper.authors, year: paper.year, folders: paper.folders })) }); return;
          }
          if (pathname === "/api/research/evidence" && method === "GET") {
            const ids = [...new Set(String(url.searchParams.get("ids") ?? "").split(",").filter(Boolean))];
            if (ids.length > 12 || ids.some(id => !/^[a-f0-9-]{20,80}$/i.test(id))) throw new HttpError(400, "Choose up to 12 library papers.", "INVALID_RESEARCH_PAPERS");
            apiSuccess(response, { papers: ids.map(id => research.context(id, identity)).filter(Boolean), insightsAllowed: canReadPi(identity.role, settingsStore.data.piInsightsShared) }); return;
          }
          const watchMatch = pathname.match(/^\/api\/research\/workspaces\/([a-f0-9-]{20,80})\/watch$/i);
          if (watchMatch) {
            research.get(watchMatch[1], identity);
            if (method === "PUT") await watches.set(identity.accountId, watchMatch[1], true);
            else if (method === "DELETE") await watches.set(identity.accountId, watchMatch[1], false);
            else if (method !== "GET") throw new HttpError(405, "Unsupported watch operation.", "METHOD_NOT_ALLOWED");
            apiSuccess(response, { watching: watches.isWatching(identity.accountId, watchMatch[1]) }); return;
          }
          if (pathname === "/api/research/runs" && method === "GET") { apiSuccess(response, await researchRuns.capabilities(identity)); return; }
          if (pathname === "/api/research/runs" && method === "POST") { apiSuccess(response, await researchRuns.start(await readJson(request, 4096), identity), 202); return; }
          const runMatch = pathname.match(/^\/api\/research\/runs\/([a-f0-9-]{36})$/i);
          if (runMatch && method === "GET") { apiSuccess(response, researchRuns.get(runMatch[1], identity)); return; }
          if (runMatch && method === "DELETE") { apiSuccess(response, await researchRuns.cancel(runMatch[1], identity)); return; }
          if (pathname === "/api/research/proposals" && method === "GET") {
            apiSuccess(response, { sets: await proposalSets(identity, url.searchParams.get("workspaceId") || "") }); return;
          }
          const proposalMatch = pathname.match(/^\/api\/research\/proposals\/([a-f0-9-]{36})(?:\/items\/([a-f0-9-]{36}))?$/i);
          if (proposalMatch) {
            const set = proposals.get(identity.accountId, proposalMatch[1]);
            if (!set) throw new HttpError(404, "Proposal not found.", "PROPOSAL_NOT_FOUND");
            const state = proposalState(set, identity);
            if (state === "missing") { await proposals.removeWorkspace(identity.accountId, set.workspaceId); throw new HttpError(404, "Proposal not found.", "PROPOSAL_NOT_FOUND"); }
            const present = ({ accountId, signature, ...rest }) => ({ ...rest, state });
            if (!proposalMatch[2] && method === "GET") { apiSuccess(response, present(set)); return; }
            if (!proposalMatch[2] && method === "DELETE") { apiSuccess(response, present(await proposals.dismissSet(identity.accountId, set.id))); return; }
            if (proposalMatch[2] && method === "PATCH") {
              const { status, created, saved } = await readJson(request, 1024);
              // Acceptance is recorded once the map containing it is saved; that save itself makes the set stale.
              if (status === "accepted" && state !== "current" && saved !== true) throw new HttpError(409, "These proposals are out of date. Ask for a fresh review.", "PROPOSAL_STALE");
              apiSuccess(response, present(await proposals.setItemStatus(identity.accountId, set.id, proposalMatch[2], status, created && typeof created === "object" ? created : null))); return;
            }
            throw new HttpError(405, "Unsupported proposal operation.", "METHOD_NOT_ALLOWED");
          }
          if (pathname === "/api/research/kept") {
            if (method !== "GET") throw new HttpError(405, "Use GET.", "METHOD_NOT_ALLOWED");
            const paperId = String(url.searchParams.get("paperId") || "").toLowerCase();
            if (!/^[a-f0-9-]{36}$/.test(paperId)) throw new HttpError(400, "Choose a paper.", "INVALID_PAPER");
            apiSuccess(response, research.kept(paperId, identity)); return;
          }
          if (pathname === "/api/research/workspaces") {
            if (method === "GET") {
              const pending = new Map();
              for (const set of await proposalSets(identity)) if (set.state === "current") pending.set(set.workspaceId, (pending.get(set.workspaceId) || 0) + set.counts.pending);
              apiSuccess(response, research.list(identity).map((item) => ({ ...item, pendingProposals: pending.get(item.id) || 0, watching: watches.isWatching(identity.accountId, item.id) }))); return;
            }
            if (method === "POST") { apiSuccess(response, await research.save(null, await readJson(request, 1024 * 1024), identity), 201); return; }
          }
          // Add to map: one of your highlights (paper view, Notes) or, without an annotation, a paper (paper page) goes
          // into one of your maps, optionally under one of its challenges or claims.
          const keepMatch = pathname.match(/^\/api\/research\/workspaces\/([a-f0-9-]{20,80})\/evidence$/i);
          if (keepMatch) {
            if (method !== "POST") throw new HttpError(405, "Use POST to keep evidence.", "METHOD_NOT_ALLOWED");
            const body = await readJson(request, 1024);
            apiSuccess(response, await (body?.annotationId === undefined ? research.keepPaper(keepMatch[1], body, identity) : research.keepHighlight(keepMatch[1], body, identity)), 201); return;
          }
          // Writer sections linked to this map, for its owner only (research.get refuses anyone else).
          const sectionsMatch = pathname.match(/^\/api\/research\/workspaces\/([a-f0-9-]{36})\/writer-sections$/i);
          if (sectionsMatch) {
            if (method !== "GET") throw new HttpError(405, "Use GET to list Writer sections.", "METHOD_NOT_ALLOWED");
            const map = research.get(sectionsMatch[1], identity);
            apiSuccess(response, await writerSections.forMap(identity.accountId, map.id)); return;
          }
          if (workspaceMatch) {
            if (method === "GET") { apiSuccess(response, research.get(workspaceMatch[1], identity)); return; }
            if (method === "PATCH") { apiSuccess(response, await research.save(workspaceMatch[1], await readJson(request, 1024 * 1024), identity)); return; }
            if (method === "DELETE") {
              const removed = await research.remove(workspaceMatch[1], (await readJson(request, 1024)).revision, identity);
              await proposals.removeWorkspace(identity.accountId, workspaceMatch[1]);
              await watches.removeWorkspace(identity.accountId, workspaceMatch[1]);
              apiSuccess(response, removed); return;
            }
          }
        } catch (error) {
          if (error instanceof HttpError) throw error;
          if (error.status) throw new HttpError(error.status, error.message, error.code);
          throw error;
        }
      }

      if (method === "GET" && pathname === "/api/graph") {
        const insightsAllowed = canReadPi(identity.role, settingsStore.data.piInsightsShared);
        const papers = store.data.papers.map(paper => ({ ...presentPaper(paper, identity), graphSharedTags: identity.role === "visitor" ? [] : visibleSharedTagsForPaper(paper.id, identity).map(tag => ({ id: tag.id, name: tag.name })) }));
        const graphInsights = id => {
          if (!insightsAllowed) return { status: "restricted" };
          const summary = paperAssistant.data?.sessions?.[id]?.pi?.summary;
          if (!summary) return { status: "missing" };
          if (summary.fingerprint !== paperFingerprint(store.get(id))) return { status: "outdated" };
          return { status: "current", summary };
        };
        const graph = buildPaperGraph(papers, { focusId: url.searchParams.get("focus"), insightsFor: graphInsights, keywordsFor: id => {
          const summary = graphInsights(id).summary;
          return [...(summary?.keywords ?? []), ...(summary?.categoryTags ?? [])];
        } });
        graph.meta.insightsIncluded = insightsAllowed;
        apiSuccess(response, graph);
        return;
      }

      // Search inside PDF text: any signed-in account, the same audience that can open the PDFs.
      if (method === "GET" && pathname === "/api/papers/fulltext") {
        const q = String(url.searchParams.get("q") ?? "").trim().slice(0, 300);
        const status = fulltext?.status() ?? { status: "off" };
        const cjk = q.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu)?.length ?? 0;
        const searchable = ["ready", "indexing"].includes(status.status) && ([...q].length >= 3 || cjk >= 2);
        const results = searchable
          // Visitors cannot open online PDFs, so they do not get text from them either.
          ? fulltext.index.search(q, { limit: Number(url.searchParams.get("limit")) || 50, sources: identity.role === "visitor" ? ["stored"] : null }).results
            .filter((result) => store.get(result.paperId))
          : [];
        apiSuccess(response, { status: status.status, indexed: status.indexed ?? 0, total: status.total ?? 0, pending: status.pending ?? 0, results });
        return;
      }
      if (method === "GET" && pathname === "/api/papers") {
        const search = url.searchParams.get("search") ?? "";
        const papers = store.list({
          search,
          tag: url.searchParams.get("tag") ?? "",
          folder: url.searchParams.get("folder") ?? "",
          tagsFor: searchTagsFor(identity),
        }).map((paper) => ({ ...presentPaper(paper, identity), ...paperCardFields(paper, identity) }));
        apiSuccess(response, url.searchParams.get("flagged") === "true" ? papers.filter((paper) => paper.flagged) : papers);
        return;
      }

      if (method === "POST" && pathname === "/api/papers/scrape") {
        assertRole(identity, ["admin", "user"]);
        const input = await readJson(request, 16 * 1024);
        if (!String(input.url ?? "").trim()) throw new HttpError(400, "Enter a paper URL.", "PAPER_URL_REQUIRED");
        const arxiv = arxivIdFrom(input.url);
        if (arxiv && settingsStore.data.plugins.arxiv?.enabled) {
          try {
            const candidates = await lookupPaperMetadata("arxiv", settingsStore.data.plugins.arxiv, { arxiv });
            if (candidates[0]) {
              apiSuccess(response, { candidate: candidates[0] });
              return;
            }
          } catch (error) {
            throw new HttpError(502, error.message, "ARXIV_LOOKUP_FAILED");
          }
        }
        try {
          apiSuccess(response, { candidate: await scrapePaper(input.url) });
        } catch (error) {
          const clientCodes = new Set(["INVALID_PAPER_URL", "PRIVATE_URL_BLOCKED", "URL_NOT_RESOLVED", "UNSUPPORTED_PAGE_TYPE", "METADATA_NOT_FOUND", "PAPER_ACCESS_BLOCKED"]);
          const status = error instanceof LinkMetadataError && clientCodes.has(error.code) ? 400 : 502;
          throw new HttpError(status, error.message, error.code ?? "LINK_SCRAPE_FAILED");
        }
        return;
      }

      if (pathname === "/api/pi/batches/plan" || pathname.startsWith("/api/pi/batches")) {
        const batchMatch = pathname.match(/^\/api\/pi\/batches\/([a-f0-9-]{36})$/i);
        try {
          if (pathname === "/api/pi/batches" && method === "GET") { apiSuccess(response, { batch: piBatches.latest(identity) }); return; }
          if (pathname === "/api/pi/batches/plan" && method === "GET") { apiSuccess(response, piBatches.plan(String(url.searchParams.get("ids") ?? "").split(",").filter(Boolean), identity)); return; }
          if (pathname === "/api/pi/batches" && method === "POST") { apiSuccess(response, await piBatches.start(await readJson(request, 4096), identity), 202); return; }
          if (batchMatch && method === "GET") { apiSuccess(response, piBatches.get(batchMatch[1], identity)); return; }
          if (batchMatch && method === "DELETE") { apiSuccess(response, await piBatches.cancel(batchMatch[1], identity)); return; }
        } catch (error) {
          if (error instanceof HttpError) throw error;
          if (error.status) throw new HttpError(error.status, error.message, error.code);
          throw error;
        }
        throw new HttpError(404, "Unknown insight batch route.", "NOT_FOUND");
      }

      if (pathname === "/api/admin/pi/allowance" && ["GET", "PATCH"].includes(method)) {
        assertRole(identity, ["admin"]);
        const usage = piService.usage;
        const current = usage.allowancePolicy();
        const catalog = await aiConnection.allowanceCatalog(current.rules);
        if (method === "GET") { apiSuccess(response, { policy: current, catalog }); return; }
        const input = await readJson(request, 256 * 1024);
        if (maintenance) throw new HttpError(409, "Wait for the current maintenance operation to finish.", "MAINTENANCE_BUSY");
        if (Array.isArray(input?.rules) && input.rules.some(rule => !catalog.some(source => source.id === rule?.provider && (rule.model === "" || source.models.some(model => model.id === rule.model))))) {
          throw new HttpError(400, "Choose a source or model from the installed catalog.", "INVALID_PI_ALLOWANCE");
        }
        try { apiSuccess(response, { policy: await usage.saveAllowancePolicy(input), catalog }); }
        catch (error) { if (error.status) throw new HttpError(error.status, error.message, error.code); throw error; }
        return;
      }
      if (method === "POST" && pathname === "/api/pi/allowance/preview") {
        assertRole(identity, ["admin", "editor-pro", "editor", "user-pro"]);
        const input = await readJson(request, 4096);
        if (!Number.isSafeInteger(input?.count) || input.count < 1 || input.count > 12) throw new HttpError(400, "Choose 1 to 12 papers.", "INVALID_PI_ALLOWANCE");
        try {
          if (!piBatches.permitted(identity)) throw new HttpError(403, "Pi insights are not available for your role.", "PI_ACTION_FORBIDDEN");
          const selection = await config.resolvePiModelChoice(input.modelChoice ?? "default", identity);
          apiSuccess(response, piService.usage.preview(identity, { ...selection, count: input.count, feature: "summarize" }));
        } catch (error) { if (error.status) throw new HttpError(error.status, error.message, error.code); throw error; }
        return;
      }
      if (method === "GET" && pathname === "/api/pi/usage") {
        assertRole(identity, ["admin", "editor-pro", "editor", "user-pro"]);
        const canChooseModel = ['admin', 'editor-pro', 'user-pro'].includes(identity.role) && canReadPi(identity.role, settingsStore.data.piInsightsShared);
        apiSuccess(response, { ...piService.usage.overview(identity.accountId), canChooseModel, modelChoices: canChooseModel ? await aiConnection.selectableModels() : [], tokenAverages: piService.usage.tokenAverages(identity.accountId), records: piService.usage.history(identity.accountId, url.searchParams.get("limit"), url.searchParams.get("before")) });
        return;
      }
      if (method === "GET" && pathname === "/api/admin/pi/usage") {
        assertRole(identity, ["admin"]);
        const ids = new Set(["admin", ...settingsStore.data.accounts.filter((account) => canGeneratePi(account.role)).map((account) => account.id), ...piService.usage.records().map((record) => record.accountId)]);
        const accounts = [...ids].map((accountId) => ({ accountId, displayName: accountId === "admin" ? "Admin" : settingsStore.accountById(accountId)?.displayName || "Deleted account", ...piService.usage.overview(accountId) }));
        apiSuccess(response, { accounts, records: piService.usage.history("", url.searchParams.get("limit"), url.searchParams.get("before")) });
        return;
      }

      const generatedSlidesMatch = pathname.match(/^\/api\/papers\/([a-f0-9-]+)\/generated-slides(?:\/(pdf))?$/i);
      const slidesJobMatch = pathname.match(/^\/api\/slides\/jobs\/([a-f0-9-]+)$/i);
      if (generatedSlidesMatch || slidesJobMatch) {
        if (!canReadPi(identity.role, settingsStore.data.piInsightsShared)) throw new HttpError(403, "Generated slides follow Paper insights access permissions.", "SLIDES_ACCESS_DENIED");
        if (slidesJobMatch) {
          const job = method === "DELETE" ? await slidesService.cancel(slidesJobMatch[1], identity) : method === "GET" ? slidesService.get(slidesJobMatch[1], identity) : null;
          if (!job) throw new HttpError(404, "Slides task not found.", "SLIDES_JOB_NOT_FOUND");
          apiSuccess(response, job); return;
        }
        const paper = store.get(generatedSlidesMatch[1]);
        if (!paper) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        const manifest = normalizeGeneratedSlides(paperAssistant.data.sessions[paper.id]?.pi?.generatedSlides);
        if (method === "GET") {
          const stat = manifest && await fsp.lstat(path.join(config.pdfDir, manifest.storedName)).catch(() => null);
          const available = Boolean(stat?.isFile() && !stat.isSymbolicLink());
          if (generatedSlidesMatch[2]) {
            if (!available) throw new HttpError(404, "Generated slide PDF is missing. Regenerate the slides; metadata backups exclude PDF files.", "GENERATED_SLIDES_NOT_FOUND");
            await servePdf(request, response, path.join(config.pdfDir, manifest.storedName), manifest.name); return;
          }
          const summary = paperAssistant.data.sessions[paper.id]?.pi?.summary;
          apiSuccess(response, { slides: slidesService.metadata(paper), available, canGenerate: canGeneratePi(identity.role), requiresInsights: !summary, insightsStale: Boolean(summary && summary.fingerprint !== paperFingerprint(paper)), ...(canGeneratePi(identity.role) ? { job: [...slidesService.jobs.values()].filter(job => job.paperId === paper.id && job.accountId === identity.accountId && ["queued", "running"].includes(job.status)).map(job => slidesService.publicJob(job))[0] ?? null } : {}) }); return;
        }
        if (method === "POST" && !generatedSlidesMatch[2]) {
          if (!canGeneratePi(identity.role)) throw new HttpError(403, "Your account can read but not generate slides.", "SLIDES_GENERATE_DENIED");
          const input = await readJson(request, 1024);
          try { apiSuccess(response, await slidesService.start(paper, identity, input), 202); }
          catch (error) { throw new HttpError(error.status ?? 400, error.message, error.code ?? "SLIDES_GENERATION_REJECTED"); }
          return;
        }
        throw new HttpError(405, "Method not allowed.", "METHOD_NOT_ALLOWED");
      }

      const piInsightsMatch = pathname.match(/^\/api\/papers\/([a-f0-9-]+)\/pi\/insights$/i);
      if (piInsightsMatch) {
        assertRole(identity, ["admin", "editor-pro", "editor", "user"]);
        if (!canReadPi(identity.role, settingsStore.data.piInsightsShared)) throw new HttpError(403, "Saved Pi insights are not shared by Admin.", "PI_INSIGHTS_PRIVATE");
        if (method !== "GET") throw new HttpError(405, "Saved insights are read-only.", "METHOD_NOT_ALLOWED");
        const paper = store.get(piInsightsMatch[1]);
        if (!paper) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        const { summary, stale } = piService.history(paper, identity.accountId, { role: identity.role });
        apiSuccess(response, { summary, stale });
        return;
      }

      const piPaperMatch = pathname.match(/^\/api\/papers\/([a-f0-9-]+)\/pi$/i);
      const piJobMatch = pathname.match(/^\/api\/pi\/jobs\/([a-f0-9-]+)$/i);
      if (piPaperMatch || piJobMatch) {
        assertRole(identity, ["admin", "editor-pro", "editor", "user-pro"]);
        if (!canReadPi(identity.role, settingsStore.data.piInsightsShared)) throw new HttpError(403, "Pi access for User Pro is disabled by Admin.", "PI_ACCESS_DISABLED");
        if (piPaperMatch) {
          const paper = store.get(piPaperMatch[1]);
          if (!paper) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
          if (method === "GET") { apiSuccess(response, withAnswerPages(paper, piService.history(paper, identity.accountId, { role: identity.role }))); return; }
          if (method === "POST") {
            const input = await readJson(request, 16 * 1024);
            try { apiSuccess(response, await piService.start(paper, identity, input), 202); }
            catch (error) { throw new HttpError(error.status ?? 400, error.message, error.code ?? "PI_TASK_REJECTED"); }
            return;
          }
        } else {
          const job = method === "DELETE" ? await piService.cancel(piJobMatch[1], identity) : method === "GET" ? piService.get(piJobMatch[1], identity) : null;
          if (!job) throw new HttpError(404, "Pi task not found.", "PI_TASK_NOT_FOUND");
          apiSuccess(response, job); return;
        }
        throw new HttpError(405, "Method not allowed.", "METHOD_NOT_ALLOWED");
      }

      const assistantPaperId = paperAssistantPath(pathname);
      if (assistantPaperId) {
        assertRole(identity, ["admin"]);
        const paper = store.get(assistantPaperId);
        if (!paper) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        if (method === "GET") {
          apiSuccess(response, paperAssistant.history(paper.id));
          return;
        }
        if (method === "DELETE") {
          piService.invalidate(paper.id);
          apiSuccess(response, await paperAssistant.reset(paper.id));
          return;
        }
        if (method === "POST") {
          throw new HttpError(410, "Legacy Codex chats are read-only. Use the Pi API for new requests with the fixed model and weekly allowance.", "LEGACY_AI_READ_ONLY");
        }
      }

      if (method === "POST" && pathname === "/api/papers/duplicate-check") {
        assertRole(identity, ["admin", "user"]);
        const input = await readJson(request, 16 * 1024);
        const excludeId = String(input.excludeId ?? "").trim().slice(0, 80);
        const duplicate = store.findDuplicate(input, { excludeId });
        apiSuccess(response, duplicate ? { exists: true, ...duplicateDetails(duplicate), sourcesWillUpdate: Boolean(canModifyPaper(identity, duplicate.paper) && sourceEnrichment(duplicate.paper, input, store.data.papers)) } : { exists: false, matchedBy: "", duplicate: null });
        return;
      }

      // Drop PDFs into the library: work out which paper it is, then add it, attach it to the record that has no PDF
      // yet, or skip it. Nothing is guessed: an unrecognised PDF is stored under its own name for review.
      if (method === "POST" && pathname === "/api/papers/import-pdf") {
        assertPdfUploadEnabled();
        assertRole(identity, ["admin"]);
        if (!(request.headers["content-type"] ?? "").startsWith("application/pdf")) throw new HttpError(415, "Upload must be a PDF.", "INVALID_FILE_TYPE");
        const body = await readBody(request, config.maxPdfBytes);
        if (body.length < 5 || body.subarray(0, 5).toString("ascii") !== "%PDF-") throw new HttpError(400, "File content is not a valid PDF.", "INVALID_PDF");
        const originalName = uploadedFileName(request.headers["x-file-name"]);
        // The very same file again, also one still waiting for review under its file name.
        const sameFile = async (library) => {
          for (const paper of library.data.papers) {
            if (paper.pdf?.size !== body.length) continue;
            const stored = await fsp.readFile(path.join(config.pdfDir, paper.pdf.storedName)).catch(() => null);
            if (stored?.equals(body)) return paper;
          }
          return null;
        };
        const repeated = await sameFile(store);
        if (repeated) { apiSuccess(response, { outcome: "skipped", paper: presentPaper(repeated, identity), candidates: [] }); return; }
        const embedded = extractPdfMetadata(body);
        const description = describePdf({ text: await firstPageText(body), name: originalName, embedded });
        const owned = (library) => library.data.papers.find((paper) => (description.stamped && sourceIdentifiers(paper).arxiv === description.arxiv.toLowerCase())
          || (isPaperTitle(description, paper.title) && hasAuthor(description, paper.authors)));
        const { match, candidates } = owned(store) ? { match: null, candidates: [] } : await identifyPdf(description, {
          providers: Object.keys(settingsStore.data.plugins).filter((id) => settingsStore.data.plugins[id]?.enabled),
          lookup: (id, query) => lookupPaperMetadata(id, settingsStore.data.plugins[id], query),
        });
        const input = match ?? { title: embedded.title || originalName.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim() || "Untitled paper" };
        if (embedded.githubUrls?.length) input.githubUrls = [...new Set([...(input.githubUrls ?? []), ...embedded.githubUrls])];
        input.type ||= input.arxiv ? "preprint" : "article";
        let written = "";
        let result;
        try {
          result = await store.transaction(async (draft) => {
            const existing = await sameFile(draft) ?? owned(draft) ?? (match ? draft.findDuplicate(match)?.paper : null);
            if (existing?.pdf) return { outcome: "skipped", paper: existing };
            const id = existing?.id ?? crypto.randomUUID();
            const metadata = pdfMetadata({ id }, originalName, body.length);
            const filename = path.join(config.pdfDir, metadata.storedName);
            await fsp.writeFile(filename, body, { mode: 0o600, flag: "wx" });
            written = filename;
            if (!existing) await draft.create(input, { ownerId: identity.accountId, id, autoTag: autoTag(identity) && Boolean(match || embedded.title) });
            return { outcome: existing ? "attached" : match ? "imported" : "review", paper: await draft.setAttachment(id, "pdf", metadata) };
          });
        } catch (error) {
          if (written) await fsp.rm(written, { force: true }).catch(() => {});
          throw error;
        }
        const added = ["imported", "review"].includes(result.outcome);
        if (added) notifyWatches([result.paper.id]);
        if (result.outcome !== "skipped") fulltext?.enqueue(result.paper.id);
        apiSuccess(response, { outcome: result.outcome, paper: presentPaper(result.paper, identity), candidates: result.outcome === "review" ? candidates.slice(0, 15) : [] }, added ? 201 : 200);
        return;
      }

      if (method === "POST" && pathname === "/api/papers/upload") {
        assertPdfUploadEnabled();
        assertRole(identity, ["admin"]);
        const contentType = request.headers["content-type"] ?? "";
        if (!contentType.startsWith("application/pdf")) throw new HttpError(415, "Upload must be a PDF.", "INVALID_FILE_TYPE");
        const body = await readBody(request, config.maxPdfBytes);
        if (body.length < 5 || body.subarray(0, 5).toString("ascii") !== "%PDF-") {
          throw new HttpError(400, "File content is not a valid PDF.", "INVALID_PDF");
        }
        const originalName = uploadedFileName(request.headers["x-file-name"]);
        const scanned = extractPdfMetadata(body);
        const fallbackTitle = originalName.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
        const input = { ...scanned, title: scanned.title || fallbackTitle || "Untitled paper", type: scanned.arxiv ? "preprint" : "article" };
        const duplicateAction = requestedDuplicateAction(request.headers["x-duplicate-action"]);
        const duplicate = store.findDuplicate(input);
        requireDuplicateChoice(duplicate, duplicateAction);
        const replacing = duplicateAction === "replace";
        if (replacing) assertCanModifyPaper(identity, duplicate.paper);
        const metadata = pdfMetadata({ id: replacing ? duplicate.paper.id : crypto.randomUUID() }, originalName, body.length);
        const filename = path.join(config.pdfDir, metadata.storedName);
        let paper;
        try {
          await fsp.writeFile(filename, body, { mode: 0o600, flag: 'wx' });
          paper = await store.transaction(async draft => {
            const currentDuplicate = draft.findDuplicate(input);
            requireDuplicateChoice(currentDuplicate, duplicateAction);
            if (replacing && currentDuplicate.paper.id !== duplicate.paper.id) {
              throw new HttpError(409, "The duplicate changed during upload. Review the matching paper and try again.", "DUPLICATE_CHANGED");
            }
            if (replacing) assertCanModifyPaper(identity, currentDuplicate.paper);
            const saved = replacing
              ? await draft.update(currentDuplicate.paper.id, replacementPaperInput(currentDuplicate.paper, input))
              : await draft.create(input, { ownerId: identity.accountId, autoTag: autoTag(identity) && Boolean(scanned.title), id: metadata.storedName.split('--')[0] });
            return draft.setAttachment(saved.id, 'pdf', metadata);
          });
        } catch (error) {
          await fsp.rm(filename, { force: true }).catch(() => {});
          throw error;
        }
        if (!replacing) notifyWatches([paper.id]);
        fulltext?.enqueue(paper.id);
        apiSuccess(response, presentPaper(paper, identity), replacing ? 200 : 201, { Location: `/api/papers/${paper.id}` });
        return;
      }

      if (method === "POST" && pathname === "/api/papers") {
        assertRole(identity, ["admin", "user"]);
        const input = await readJson(request, config.maxJsonBytes);
        assertAdminPublicTags(identity, input);
        const duplicateAction = requestedDuplicateAction(input._duplicateAction);
        delete input._duplicateAction;
        const { paper, replacing, merged } = await store.transaction(async draft => {
          const duplicate = draft.findDuplicate(input);
          const enrichment = !duplicateAction && duplicate && canModifyPaper(identity, duplicate.paper)
            ? sourceEnrichment(duplicate.paper, input, draft.data.papers) : null;
          if (enrichment) {
            return { paper: await draft.update(duplicate.paper.id, enrichment), replacing: true, merged: true };
          }
          requireDuplicateChoice(duplicate, duplicateAction);
          const replacing = duplicateAction === "replace";
          if (replacing) assertCanModifyPaper(identity, duplicate.paper);
          const keepExistingStar = replacing && (duplicate.paper.starredBy ?? []).includes(identity.accountId);
          const paper = replacing
            ? await draft.update(duplicate.paper.id, replacementPaperInput(duplicate.paper, input))
            : await draft.create(input, { ownerId: identity.accountId, autoTag: autoTag(identity) });
          if (Object.hasOwn(input, "flagged")) {
            await draft.setStarred(paper.id, identity.accountId, keepExistingStar || Boolean(input.flagged));
          }
          return { paper, replacing, merged: false };
        });
        if (!replacing) notifyWatches([paper.id]);
        await fulltext?.refresh(paper.id);
        apiSuccess(response, presentPaper(paper, identity), replacing ? 200 : 201, {
          Location: `/api/papers/${paper.id}`,
          ...(merged ? { "X-Paperlib-Duplicate-Action": "merge-sources" } : {}),
        });
        return;
      }

      const starMatch = pathname.match(/^\/api\/papers\/([a-f0-9-]+)\/star$/i);
      if (starMatch && method === "PATCH") {
        assertRole(identity, ["admin", "user"]);
        const paper = store.get(starMatch[1]);
        if (!paper) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        const input = await readJson(request, 8 * 1024);
        await store.setStarred(paper.id, identity.accountId, Boolean(input.flagged));
        apiSuccess(response, presentPaper(paper, identity));
        return;
      }

      const priorityMatch = pathname.match(/^\/api\/papers\/([a-f0-9-]+)\/priority$/i);
      if (priorityMatch && method === "PATCH") {
        assertRole(identity, ["admin", "user"]);
        const paper = store.get(priorityMatch[1]);
        if (!paper) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        const input = await readJson(request, 8 * 1024);
        const level = Number(input.level);
        if (!Number.isInteger(level) || level < 0 || level > 3) throw new HttpError(400, "Priority must be none, low, medium, or high.", "PRIORITY_INVALID");
        await store.setPriority(paper.id, identity.accountId, level);
        apiSuccess(response, presentPaper(paper, identity));
        return;
      }

      const readingStatusMatch = pathname.match(/^\/api\/papers\/([a-f0-9-]+)\/reading-status$/i);
      if (readingStatusMatch && method === "PATCH") {
        assertRole(identity, ["admin", "user"]);
        const paper = store.get(readingStatusMatch[1]);
        if (!paper) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        const input = await readJson(request, 1024);
        const status = String(input.status ?? "");
        if (status && !READING_STATUSES.includes(status)) throw new HttpError(400, "Reading status must be want, reading, done, or empty.", "READING_STATUS_INVALID");
        await store.setReadingStatus(paper.id, identity.accountId, status);
        apiSuccess(response, presentPaper(store.get(paper.id), identity));
        return;
      }

      const titleAbbreviationMatch = pathname.match(/^\/api\/papers\/([a-f0-9-]+)\/title-abbreviation$/i);
      if (titleAbbreviationMatch && method === "PATCH") {
        assertRole(identity, ["admin", "user"]);
        const paper = store.get(titleAbbreviationMatch[1]);
        if (!paper) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        const input = await readJson(request, 8 * 1024);
        if (typeof input.titleAbbr !== "string") throw new HttpError(400, "Title abbreviation must be text.", "TITLE_ABBR_INVALID");
        const updated = await store.update(paper.id, { titleAbbr: input.titleAbbr });
        apiSuccess(response, presentPaper(updated, identity));
        return;
      }

      // The monthly magazine: members read the latest published revision; Editor Pro and Admin also drafts and old
      // revisions. For anyone else those answer exactly like an issue that does not exist.
      if (pathname === "/api/magazine" || pathname.startsWith("/api/magazine/")) {
        assertRole(identity, ["admin", "user"]);
        const manager = ["admin", "editor-pro"].includes(identity.role);
        const missing = () => new HttpError(404, "That issue is not available.", "MAGAZINE_NOT_FOUND");
        if (pathname === "/api/magazine/progress") {
          if (method !== "PUT") throw new HttpError(405, "Use PUT to save your place.", "METHOD_NOT_ALLOWED");
          const input = await readJson(request, 2_048);
          try { apiSuccess(response, await magazine.saveProgress(identity.accountId, input)); }
          catch (error) { throw error.status ? new HttpError(error.status, error.message, error.code) : error; }
          return;
        }
        if (method !== "GET") throw new HttpError(405, "Use GET to read the magazine.", "METHOD_NOT_ALLOWED");
        if (pathname === "/api/magazine") {
          apiSuccess(response, { issues: await magazine.issues(), drafts: manager ? await magazine.drafts() : [], progress: await magazine.progress(identity.accountId), canManage: manager });
          return;
        }
        const [, id, rest = ""] = /^\/api\/magazine\/(\d{4}-\d{2})(\/index|\/figures\/[a-f0-9]{64}\.jpg)?$/.exec(pathname) ?? [];
        if (!id) throw missing();
        if (rest.startsWith("/figures/")) {
          const sha256 = rest.slice(9, -4);
          const shown = manager || Object.values((await magazine.read(id))?.figures ?? {}).some((figure) => figure.sha256 === sha256 && !figure.withdrawn);
          const jpeg = shown ? await magazine.figure(id, sha256) : null;
          if (!jpeg) throw missing();
          response.writeHead(200, responseHeaders({ "Content-Type": "image/jpeg", "Content-Length": jpeg.length, "Cache-Control": "private, no-store" }));
          response.end(jpeg);
          return;
        }
        const which = url.searchParams.get("draft") === "1" ? { draft: true } : url.searchParams.has("revision") ? { revision: Number(url.searchParams.get("revision")) } : null;
        if (which && !manager) throw missing();
        const found = rest === "/index" ? await magazine.index(id, which ?? {}) : await magazine.read(id, which ?? {});
        if (!found) throw missing();
        if (rest === "/index") { apiSuccess(response, { index: found }); return; }
        const library = {};
        for (const [key, { doi, arxiv, title }] of Object.entries(found.refs)) {
          const copy = store.findDuplicate({ doi, arxiv, title });
          if (copy) library[key] = copy.paper.id;
        }
        apiSuccess(response, { issue: found, library });
        return;
      }
      // Weekly papers: members read the digest; Editor Pro and Admin set the topics and can run it now.
      if (pathname === "/api/weekly" || pathname.startsWith("/api/weekly/")) {
        assertRole(identity, ["admin", "user"]);
        const manager = ["admin", "editor-pro"].includes(identity.role);
        // Who ran it: a display name for managers, nothing for other members (never an account ID).
        const runState = () => {
          const state = weekly.state();
          if (!state.lastRun) return state;
          const { by, tokens, ...lastRun } = state.lastRun;
          return { ...state, lastRun: manager ? { ...lastRun, ...(tokens ? { tokens } : {}), by: by === "schedule" ? "Schedule" : settingsStore.accountLabel(by) } : lastRun };
        };
        if (pathname === "/api/weekly" && method === "GET") {
          const [weeks, collectionWeeks, followup] = await Promise.all([weekly.weeks(), weekly.collectionWeeks(), weekly.followup()]);
          const wanted = url.searchParams.get("week") || weeks[0] || "";
          let issue = null;
          try { issue = wanted ? await weekly.issue(wanted) : null; }
          catch (error) { throw new HttpError(error.status ?? 500, error.message, "WEEKLY_ERROR"); }
          if (url.searchParams.get("week") && !issue) throw new HttpError(404, "That week has no digest.", "WEEKLY_NOT_FOUND");
          const context = issue ? libraryContext(issue, store.data.papers, (input) => store.findDuplicate(input)) : [];
          apiSuccess(response, {
            weeks, collectionWeeks, followup: followup && { week: followup.week.id, status: followup.status }, state: runState(), canManage: manager,
            topics: settingsStore.data.weekly.topics.map(({ id, name }) => ({ id, name })),
            issue: issue ? { ...issue, complete: issueComplete(issue), papers: issue.papers.map((paper, index) => ({ ...paper, libraryId: context[index].libraryId, near: context[index].near })) } : null,
          });
          return;
        }
        if (pathname === "/api/weekly/collection" && method === "GET") {
          const weeks = await weekly.collectionWeeks();
          const selected = url.searchParams.get("week") || weeks[0];
          let collection = null;
          try {
            if (selected) collection = await weekly.collection(selected, {
              q: url.searchParams.get("q"), offset: url.searchParams.get("offset"), limit: url.searchParams.get("limit"),
            });
          } catch (error) { throw new HttpError(error.status ?? 500, error.message, "WEEKLY_ERROR"); }
          if (url.searchParams.has("week") && !collection) throw new HttpError(404, "That week has no collected papers.", "WEEKLY_NOT_FOUND");
          const papers = collection?.papers.map(paper => ({
            ...paper, libraryId: store.findDuplicate(paper)?.paper.id ?? "",
          }));
          const searches = collection?.searches.map(({ error, ...search }) => manager ? { ...search, ...(error ? { error } : {}) } : search);
          const retry = manager && collection ? await weekly.retryWeek(selected) : null;
          apiSuccess(response, { weeks, collection: collection ? { ...collection, papers, searches, canRetry: Boolean(retry) } : null });
          return;
        }
        if (pathname === "/api/weekly/state" && method === "GET") { apiSuccess(response, runState()); return; }
        if (pathname === "/api/weekly/settings") {
          if (!manager) throw new HttpError(403, "Only Editor Pro and Admin can change the weekly search range.", "FORBIDDEN");
          const present = (settings) => ({ topics: settings.topics, sources: settings.sources, updatedAt: settings.updatedAt, updatedBy: settings.updatedBy ? settingsStore.accountLabel(settings.updatedBy) : "", limits: WEEKLY_LIMITS, defaults: DEFAULT_WEEKLY_TOPICS });
          if (method === "GET") { apiSuccess(response, present(settingsStore.data.weekly)); return; }
          if (method === "PUT") {
            const input = await readJson(request, 64 * 1024);
            try { apiSuccess(response, present(await settingsStore.setWeeklyTopics(input.topics, identity.accountId, input.sources))); }
            catch (error) { throw error.status ? new HttpError(error.status, error.message, error.code) : error; }
            return;
          }
          throw new HttpError(405, "Use GET or PUT for the weekly search range.", "METHOD_NOT_ALLOWED");
        }
        if (pathname === "/api/weekly/run") {
          if (method !== "POST") throw new HttpError(405, "Use POST to prepare the weekly papers.", "METHOD_NOT_ALLOWED");
          if (!manager) throw new HttpError(403, "Only Editor Pro and Admin can run the weekly papers.", "FORBIDDEN");
          const input = await readJson(request, 2_048);
          const followup = input?.week ? await weekly.followup() : null;
          const retry = input?.week ? await weekly.retryWeek(input.week) : undefined;
          if (input?.week && !retry) throw new HttpError(400, "Choose a retained week that still needs to be prepared.", "WEEKLY_BAD_WEEK");
          let started;
          try { started = weekly.run({ by: identity.accountId, week: retry, backfillFor: retry && retry.id === followup?.week.id ? weekly.state().next : undefined }); }
          catch (error) { throw new HttpError(error.status ?? 500, error.message, error.code || "WEEKLY_ERROR"); }
          void started.wait;
          apiSuccess(response, runState(), 202);
          return;
        }
        throw new HttpError(404, "Not found.", "NOT_FOUND");
      }

      // "For you": replies in discussions you wrote in and mentions of you. Opening the list marks it read.
      if (pathname === "/api/discussion/inbox" || pathname === "/api/discussion/inbox/seen") {
        assertRole(identity, ["admin", "editor-pro", "editor", "user-pro", "user"]);
        if (pathname.endsWith("/seen")) {
          if (method !== "PUT") throw new HttpError(405, "Use PUT to mark replies as read.", "METHOD_NOT_ALLOWED");
          await discussionSeen.mark(identity.accountId);
          apiSuccess(response, { unread: 0 });
          return;
        }
        if (method !== "GET") throw new HttpError(405, "Use GET for replies to you.", "METHOD_NOT_ALLOWED");
        let since = discussionSeen.get(identity.accountId);
        // The first check starts the clock, so existing history does not all count as new.
        if (!since) { since = new Date().toISOString(); await discussionSeen.mark(identity.accountId, since); }
        apiSuccess(response, { ...discussionInbox(store.data.papers, identity, { since, authorLabel: id => settingsStore.accountLabel(id) }), since });
        return;
      }

      // Quoted discussion passages on one document version, for the reader to highlight (every role that can
      // open that document, visitors included for the uploaded PDF).
      const anchorsMatch = pathname.match(/^\/api\/papers\/([a-f0-9-]{36})\/comments\/anchors$/i);
      if (anchorsMatch) {
        if (method !== "GET") throw new HttpError(405, "Use GET for discussion passages.", "METHOD_NOT_ALLOWED");
        let document;
        try { document = annotationDocument(url.searchParams.get("document"), url.searchParams.get("fingerprint")); }
        catch (error) { throw new HttpError(400, error.message, "INVALID_DOCUMENT"); }
        try { apiSuccess(response, { anchors: communityAnchors(readerPaper(store.get(anchorsMatch[1])), identity, document.source, document.fingerprint) }); }
        catch (error) { throw error instanceof HttpError ? error : new HttpError(error.status ?? 500, error.message, error.code || "COMMENTS_ERROR"); }
        return;
      }
      const commentsMatch = pathname.match(/^\/api\/papers\/([a-f0-9-]+)\/(slides\/)?comments(?:\/([a-f0-9-]+))?$/i);
      if (commentsMatch) {
        try {
        const [,paperId,slidePath,commentId] = commentsMatch;
        const target = slidePath ? "slides" : "paper";
        communityThread(store.get(paperId), target, identity);
        if (method === "GET" && !commentId) {
          apiSuccess(response, communityCommentsPage(readerPaper(store.get(paperId)),target,identity,{before:url.searchParams.get("before") || "",limit:url.searchParams.get("limit") ?? 30,authorLabel:id=>settingsStore.accountLabel(id)}));
        } else if ((method === "POST" && !commentId) || (["PATCH","DELETE"].includes(method) && commentId)) {
          const input = await readJson(request, 16_000);
          const result = await writeCommunityComment(store,paperId,target,identity,method === "POST" ? "create" : method === "PATCH" ? "edit" : "delete",input,commentId,readerPaper);
          apiSuccess(response,result,method === "POST" ? 201 : 200);
        } else throw new HttpError(405,"Choose GET, POST, PATCH or DELETE for this discussion.","METHOD_NOT_ALLOWED");
        } catch (error) { throw error instanceof HttpError ? error : new HttpError(error.status ?? 500,error.message,error.code || "COMMENTS_ERROR"); }
        return;
      }

      const selected = pathname.match(/^\/api\/papers\/([a-f0-9-]+)\/publisher\/selection$/i);
      if (selected && (method === "POST" || method === "DELETE")) {
        assertRole(identity, ["admin"]);
        if (!publisher) throw new HttpError(409, "Publisher reading is off.", "PUBLISHER_OFF");
        const input = await readJson(request, method === "DELETE" ? 1024 : 8 * 1024 * 1024);
        const current = resolveIdentity(request);
        if (current?.role !== "admin" || current.accountId !== identity.accountId) throw new HttpError(403, "Access changed.", "FORBIDDEN");
        if (method === "DELETE") {
          publisherSelections.remove(identity.accountId, input?.id, selected[1]);
          apiSuccess(response, { removed: true });
          return;
        }
        const paper = store.get(selected[1]);
        if (!paper) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        const token = agentTokens.list(identity.accountId, { role: identity.role, credential: credentialFor(identity) })
          .find(item => item.id === input?.tokenId && item.state === "active" && item.scopes.includes("library:read") && item.scopes.includes("publisher:read"));
        if (!token) throw new HttpError(403, "Choose your own active publisher reading token.", "FORBIDDEN");
        try {
          apiSuccess(response, publisherSelections.share(paper, identity.accountId, token.id, input.pages), 201);
        } catch (error) {
          if (error.status) throw new HttpError(error.status, error.message, error.code);
          throw error;
        }
        return;
      }

      const publisherMatch = pathname.match(/^\/api\/papers\/([a-f0-9-]+)\/publisher$/i);
      if (publisherMatch && method === "POST") {
        assertRole(identity, ["admin"]);
        if (!publisher) throw new HttpError(409, "Publisher reading is off.", "PUBLISHER_OFF");
        const paper = store.get(publisherMatch[1]);
        if (!paper) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        const doc = await publisher.get(paper).catch(error => {
          const doi = paperDoi(paper);
          const details = error.status === 422 && doi && error.details?.url ? { ...error.details, selectionDoi: doi } : error.details;
          throw new HttpError(error.status || 500, error.message, error.code, details);
        });
        if (resolveIdentity(request)?.role !== "admin") throw new HttpError(403, "Access changed.", "FORBIDDEN");
        response.writeHead(200, responseHeaders({ "Content-Type": doc.type === "text/plain" ? "text/plain; charset=utf-8" : "application/pdf",
          "Content-Length": doc.bytes.length, "Content-Disposition": "inline", "X-Publisher-URL": doc.url }));
        response.end(doc.bytes);
        return;
      }

      const onlineMatch = pathname.match(/^\/api\/papers\/([a-f0-9-]+)\/online-pdf$/i);
      if (onlineMatch && method === "GET") {
        assertRole(identity, ["admin", "editor", "user"]);
        const paper = store.get(onlineMatch[1]);
        if (!paper) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        if ([...url.searchParams.keys()].some(key => key !== "source")) throw new HttpError(400, "Choose a saved paper source; arbitrary URLs are not accepted.", "INVALID_PDF_SOURCE");
        const sources = onlinePdfSources(readerPaper(paper));
        const source = sources.find(item => item.id === (url.searchParams.get("source") || sources[0]?.id));
        if (!source) throw new HttpError(404, "No supported public PDF source is available for this paper.", "ONLINE_PDF_SOURCE_NOT_FOUND");
        try {
          const bytes = await onlinePdfReader.get(source, identity.accountId);
          if (response.destroyed) return;
          const headers = responseHeaders({ "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="paper-${paper.id}.pdf"`, "Accept-Ranges": "bytes" });
          let range;
          try { range = pdfByteRange(request.headers.range, bytes.length); }
          catch (error) { response.writeHead(416, { ...headers, "Content-Range": `bytes */${bytes.length}` }); response.end(); return; }
          const body = range ? bytes.subarray(range.start, range.end + 1) : bytes;
          response.writeHead(range ? 206 : 200, { ...headers, "Content-Length": body.length, ...(range ? { "Content-Range": `bytes ${range.start}-${range.end}/${bytes.length}` } : {}) });
          response.end(body);
        } catch (error) {
          const failure = error instanceof OnlinePdfError ? error : new OnlinePdfError("The public PDF source could not be reached. Use the external paper link or retry later.");
          if (!response.destroyed) sendJson(response, failure.status, { error: { code: failure.code, message: failure.message }, meta: { timestamp: new Date().toISOString() } });
        }
        return;
      }

      // Shared variants follow the insight permission, checked before the paper is looked up.
      const variantsMatch = pathname.match(/^\/api\/papers\/([a-f0-9-]+)\/variants$/i);
      if (variantsMatch) {
        if (method !== "GET") throw new HttpError(405, "Method not allowed.", "METHOD_NOT_ALLOWED");
        if (insightsRestricted(identity)) throw new HttpError(403, "Paper insights are not available to this account.", "PI_INSIGHTS_RESTRICTED");
        const paper = store.get(variantsMatch[1]);
        if (!paper) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        apiSuccess(response, { variants: paperVariantsFor(paper), canGenerate: canGeneratePi(identity.role), language: readingPreferences.get(identity.accountId).language });
        return;
      }

      const pageMatch = pathname.match(/^\/api\/papers\/([a-f0-9-]+)\/page$/i);
      if (pageMatch && method === "GET") {
        const paper = store.get(pageMatch[1]);
        if (!paper) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        apiSuccess(response, paperPageData(paper, identity));
        return;
      }

      const match = paperPath(pathname);
      if (match && !match.pdf && !match.slides && method === "GET") {
        const paper = store.get(match.id);
        if (!paper) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        apiSuccess(response, presentPaper(paper, identity));
        return;
      }
      if (match && !match.pdf && !match.slides && method === "PATCH") {
        const existing = store.get(match.id);
        if (!existing) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        assertCanModifyPaper(identity, existing);
        const input = await readJson(request, config.maxJsonBytes);
        assertAdminPublicTags(identity, input);
        const paper = await store.update(match.id, input);
        if (Object.hasOwn(input, "flagged")) await store.setStarred(paper.id, identity.accountId, Boolean(input.flagged));
        await fulltext?.refresh(paper.id);
        apiSuccess(response, presentPaper(paper, identity));
        return;
      }
      if (match && !match.pdf && !match.slides && method === "DELETE") {
        const existing = store.get(match.id);
        if (!existing) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        assertCanDeletePaper(identity, existing);
        const paper = await store.remove(match.id);
        fulltext?.remove(match.id);
        await settingsStore.removePaperFromSharedTags(match.id);
        piService.invalidate(match.id);
        await paperVariants.dropPaper(match.id);
        await slidesService.removePaper(match.id);
        await paperAssistant.reset(match.id, { all: true }).catch((error) => console.error(`Cannot clear Codex paper session: ${error.message}`));
        apiSuccess(response, { deleted: true });
        return;
      }

      if (match?.pdf && method === "PUT") {
        assertPdfUploadEnabled();
        assertRole(identity, ["admin"]);
        const paper = store.get(match.id);
        if (!paper) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        assertCanModifyPaper(identity, paper);
        const contentType = request.headers["content-type"] ?? "";
        if (!contentType.startsWith("application/pdf")) throw new HttpError(415, "Upload must be a PDF.", "INVALID_FILE_TYPE");
        const body = await readBody(request, config.maxPdfBytes);
        if (body.length < 5 || body.subarray(0, 5).toString("ascii") !== "%PDF-") {
          throw new HttpError(400, "File content is not a valid PDF.", "INVALID_PDF");
        }
        const metadata = pdfMetadata(paper, uploadedFileName(request.headers["x-file-name"]), body.length);
        const filename = path.join(config.pdfDir, metadata.storedName);
        let updated;
        try {
          await fsp.writeFile(filename, body, { mode: 0o600, flag: 'wx' });
          updated = await store.setAttachment(paper.id, 'pdf', metadata, extractPdfMetadata(body));
        } catch (error) {
          await fsp.rm(filename, { force: true }).catch(() => {});
          throw error;
        }
        fulltext?.enqueue(paper.id);
        apiSuccess(response, presentPaper(updated, identity));
        return;
      }
      // The overview figure: insight readers only, checked before any PDF is loaded or rendered.
      const keyFigureMatch = pathname.match(/^\/api\/papers\/([a-f0-9-]+)\/key-figure(\/image)?$/i);
      if (keyFigureMatch && method === "GET") {
        const paper = store.get(keyFigureMatch[1]);
        if (!paper) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        if (identity.role === "visitor" || !canReadPi(identity.role, settingsStore.data.piInsightsShared)) throw new HttpError(403, "Overview figures follow insight access.", "INSIGHTS_RESTRICTED");
        const summary = readableSummary(paper, identity);
        const source = figurePdfSource(paper, identity);
        if (!summary || !source) throw new HttpError(404, "No overview figure is available.", "KEY_FIGURE_UNAVAILABLE");
        const summaryKey = summaryFingerprint(summary);
        if (keyFigureMatch[2]) {
          const digest = keyFigures.digest(paper.id, source.fingerprint, summaryKey);
          const jpeg = url.searchParams.get("v") === digest ? await keyFigures.image(digest) : null;
          if (!jpeg) throw new HttpError(404, "The overview figure is not ready.", "KEY_FIGURE_PENDING");
          response.writeHead(200, responseHeaders({ "Content-Type": "image/jpeg", "Content-Length": jpeg.length, "Cache-Control": "private, max-age=86400" }));
          response.end(jpeg);
          return;
        }
        const result = await keyFigures.get(paper.id, source, summary, summaryKey, { waitMs: source.stored ? 6000 : 0 });
        apiSuccess(response, result.status === "ready"
          ? { status: "ready", figure: result.figure, image: `/api/papers/${paper.id}/key-figure/image?v=${result.digest}` }
          : { status: result.status });
        return;
      }
      // The figures gallery: the same access as reading the PDF itself (stored PDFs for every reader, public online
      // PDFs not for Visitors), checked before any PDF is loaded or rendered.
      const figuresMatch = pathname.match(/^\/api\/papers\/([a-f0-9-]+)\/figures(?:\/([1-9]\d?)\/image)?$/i);
      if (figuresMatch && method === "GET") {
        const paper = store.get(figuresMatch[1]);
        if (!paper) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        const source = figurePdfSource(paper, identity);
        if (!source) throw new HttpError(404, "No PDF is available for figures.", "FIGURES_UNAVAILABLE");
        const digest = paperFigures.digest(paper.id, source.fingerprint);
        if (figuresMatch[2]) {
          const jpeg = url.searchParams.get("v") === digest ? await paperFigures.image(digest, Number(figuresMatch[2])) : null;
          if (!jpeg) throw new HttpError(404, "This figure is not available.", "FIGURE_PENDING");
          response.writeHead(200, responseHeaders({ "Content-Type": "image/jpeg", "Content-Length": jpeg.length, "Cache-Control": "private, max-age=86400" }));
          response.end(jpeg);
          return;
        }
        const result = await paperFigures.get(paper.id, source, { waitMs: source.stored ? 6000 : 0 });
        apiSuccess(response, {
          status: result.status,
          figures: result.status === "ready" ? result.figures.map((figure) => ({ ...figure, image: `/api/papers/${paper.id}/figures/${figure.n}/image?v=${result.digest}` })) : [],
        });
        return;
      }
      const thumbnailMatch = pathname.match(/^\/api\/papers\/([a-f0-9-]+)\/thumbnail$/i);
      if (thumbnailMatch && method === "GET") {
        const paper = store.get(thumbnailMatch[1]);
        if (!paper) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        // Same access as reading the PDF itself: stored PDFs for every reader, public online PDFs not for Visitors.
        const source = figurePdfSource(paper, identity);
        if (!source) throw new HttpError(404, "No PDF is available for a thumbnail.", "THUMBNAIL_UNAVAILABLE");
        const jpeg = await thumbnails.get(paper.id, source, { waitMs: source.stored ? 4000 : 0 });
        if (!jpeg) throw new HttpError(404, "The thumbnail is not ready yet.", "THUMBNAIL_PENDING");
        response.writeHead(200, responseHeaders({ "Content-Type": "image/jpeg", "Content-Length": jpeg.length, "Cache-Control": "private, max-age=86400" }));
        response.end(jpeg);
        return;
      }

      if (match?.pdf && method === "GET") {
        const paper = store.get(match.id);
        if (!paper?.pdf?.storedName) throw new HttpError(404, "PDF file not found.", "PDF_NOT_FOUND");
        await servePdf(request, response, path.join(config.pdfDir, paper.pdf.storedName), paper.pdf.name);
        return;
      }
      if (match?.pdf && method === "DELETE") {
        assertPdfUploadEnabled();
        assertRole(identity, ["admin"]);
        const existing = store.get(match.id);
        if (!existing) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        const paper = await store.detachPdf(match.id);
        fulltext?.remove(match.id);
        apiSuccess(response, presentPaper(paper, identity));
        return;
      }
      if (match?.slides && method === "PUT") {
        assertPdfUploadEnabled();
        assertRole(identity, ["admin", "editor", "editor-pro"]);
        const paper = store.get(match.id);
        if (!paper) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        const contentType = request.headers["content-type"] ?? "";
        if (!contentType.startsWith("application/pdf")) throw new HttpError(415, "Slides must be uploaded as a PDF.", "INVALID_FILE_TYPE");
        const body = await readBody(request, config.maxPdfBytes);
        if (body.length < 5 || body.subarray(0, 5).toString("ascii") !== "%PDF-") {
          throw new HttpError(400, "Slide file content is not a valid PDF.", "INVALID_PDF");
        }
        const metadata = pdfMetadata(paper, uploadedFileName(request.headers["x-file-name"], "slides.pdf"), body.length, "slides");
        const filename = path.join(config.pdfDir, metadata.storedName);
        let updated;
        try {
          await fsp.writeFile(filename, body, { mode: 0o600, flag: 'wx' });
          updated = await store.setAttachment(paper.id, 'slides', metadata, {});
        } catch (error) {
          await fsp.rm(filename, { force: true }).catch(() => {});
          throw error;
        }
        apiSuccess(response, presentPaper(updated, identity));
        return;
      }
      if (match?.slides && method === "GET") {
        assertRole(identity, ["admin", "user"]);
        const paper = store.get(match.id);
        if (!paper?.slides?.storedName) throw new HttpError(404, "Slide PDF not found.", "SLIDES_NOT_FOUND");
        await servePdf(request, response, path.join(config.pdfDir, paper.slides.storedName), paper.slides.name);
        return;
      }
      if (match?.slides && method === "DELETE") {
        assertPdfUploadEnabled();
        assertRole(identity, ["admin", "editor", "editor-pro"]);
        const existing = store.get(match.id);
        if (!existing) throw new HttpError(404, "Paper not found.", "PAPER_NOT_FOUND");
        const paper = await store.detachSlides(match.id);
        apiSuccess(response, presentPaper(paper, identity));
        return;
      }

      if (method === "GET" && pathname === "/api/admin/restore-status") {
        assertRole(identity, ["admin"]);
        apiSuccess(response, { restoring, recoveryRequired: restoreRecoveryRequired, recoveredOnStartup: restoreJournal.recovered });
        return;
      }
      if (method === "GET" && pathname === "/api/admin/backup") {
        assertRole(identity, ["admin"]);
        if (maintenance) throw new HttpError(409, 'Maintenance is in progress.', 'MAINTENANCE_BUSY');
        maintenance = true;
        weekly.paused = true;
        const includePdfFiles = url.searchParams.get('includePdfFiles') === 'true';
        let backup;
        try {
          await drainMutations();
          await Promise.all([watchQueue, weekly.idle()]);
          backup = await createSystemBackup({ store, settingsStore, paperAssistant, watches, proposals, accountReader, tagPreferences, readingPreferences, paperVariants, weekly, magazine, projects, venueCatalog }, { includePdfFiles });
        } catch (error) {
          if (error.code === 'BACKUP_ATTACHMENT_UNAVAILABLE') throw new HttpError(409, error.message, error.code);
          throw error;
        } finally {
          weekly.paused = false;
          maintenance = false;
        }
        const body = JSON.stringify(backup);
        const stamp = backup.createdAt.replace(/[:.]/g, "-");
        const bytes = Buffer.byteLength(body);
        const restoreBytes = bytes + Buffer.byteLength(JSON.stringify({ confirm: "RESTORE ALL DATA", backup: null })) - 4;
        const exceedsLimit = restoreBytes > config.maxBackupBytes;
        if (url.searchParams.get('inspect') === 'true') {
          apiSuccess(response, { bytes, restoreBytes, limit: config.maxBackupBytes, exceedsLimit });
          return;
        }
        if (exceedsLimit) console.warn(`Full backup restore needs ${restoreBytes} bytes, above the configured limit of ${config.maxBackupBytes}.`);
        response.writeHead(200, responseHeaders({
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="paperlib-full-backup-${stamp}.json"`,
          "Content-Length": bytes,
          "X-LitraLib-Restore-Limit-Bytes": String(config.maxBackupBytes),
          ...(exceedsLimit ? { "X-LitraLib-Backup-Exceeds-Restore-Limit": "true" } : {}),
        }));
        response.end(body);
        return;
      }
      if (method === "POST" && pathname === "/api/admin/restore") {
        assertRole(identity, ["admin"]);
        const input = await readJson(request, config.maxBackupBytes).catch((error) => {
          if (error.code === "BODY_TOO_LARGE") throw new HttpError(413, `This backup is larger than the restore limit of ${Math.floor(config.maxBackupBytes / 1048576)} MB. Set PAPERLIB_MAX_BACKUP_BYTES higher and restart LitraLib, then restore again.`, "BACKUP_TOO_LARGE");
          throw error;
        });
        if (input.confirm !== "RESTORE ALL DATA") throw new HttpError(400, "Type RESTORE ALL DATA to confirm this destructive restore.", "RESTORE_CONFIRMATION_REQUIRED");
        const dependencies = { store, settingsStore, paperAssistant, watches, proposals, accountReader, tagPreferences, readingPreferences, paperVariants, weekly, magazine, projects, venueCatalog };
        let preparedBackup;
        try {
          const restoredAdminHint = String(input.backup?.payload?.settings?.passwordHint ?? "").trim();
          if (restoredAdminHint && !input.backup?.payload?.settings?.passwordHash && verifyConfiguredPassword(restoredAdminHint)) {
            throw new Error("Settings backup contains an Admin password hint that matches the configured password.");
          }
          preparedBackup = prepareSystemRestore(input.backup, dependencies);
        } catch (error) {
          throw new HttpError(400, error.message, "INVALID_BACKUP");
        }
        if (maintenance || piService.paused || slidesService.paused) throw new HttpError(409, "Wait for the current maintenance operation to finish.", "MAINTENANCE_BUSY");
        maintenance = true;
        restoring = true;
        weekly.paused = true;
        fulltext?.pause();
        piService.paused = true;
        piService.invalidate();
        piBatches.invalidate();
        writerAgent.invalidate();
        slidesService.paused = true;
        slidesService.invalidate();
        store.annotationsPaused = true;
        store.communityPaused = true;
        research.paused = true;
        researchGraph.paused = true; researchGraph.invalidate(); researchAnalysis.paused = true; researchAnalysis.invalidate(); researchRuns.paused = true; researchRuns.invalidate();
        projectAgent.paused = true;
        projectAgent.invalidate();
        try {
          await drainMutations(response);
          await weekly.idle({ cancel: true });
          await watchQueue;
          accountReader.paused = true;
          await accountReader.queue;
          await store.mutationQueue;
          await Promise.all([piService.startQueue, piService.queue, piBatches.idle(), slidesService.startQueue, slidesService.queue, store.annotationQueue, store.communityQueue, research.queue, researchGraph.startQueue, researchGraph.queue, researchAnalysis.startQueue, researchAnalysis.queue, researchRuns.startQueue, researchRuns.queue, projectAgent.startQueue, projectAgent.queue, writerAgent.idle()]);
          await piService.usage.queue;
          await restoreJournal.begin({ attachmentNames: [...preparedBackup.attachments.keys()] });
          restoreRecoveryRequired = true;
          let summary;
          try {
            summary = await restoreSystemBackup(input.backup, dependencies, preparedBackup);
          } catch (error) {
            if (!error.recoveryRequired) {
              await restoreJournal.finish();
              restoreRecoveryRequired = false;
            }
            if (error.recoveryRequired) throw new HttpError(500, 'Restore was interrupted. Restart LitraLib to recover the previous version.', 'RESTORE_RECOVERY_REQUIRED');
            throw error;
          }
          await restoreJournal.finish();
          restoreRecoveryRequired = false;
          curatorColorsUndo = null; // the colours saved before a curator change belong to the replaced data
          await piService.usage.recover();
          const refreshedIdentity = adminIdentity();
          const token = issueSession(settingsStore.data.sessionVersion, refreshedIdentity, request);
          apiSuccess(response, { restored: true, summary, pdfFilesChanged: preparedBackup.attachments.size > 0 }, 200, {
            "Set-Cookie": sessionCookie(token, config.sessionHours, config.cookieSecure),
          });
        } finally {
          restoring = false;
          if (!restoreRecoveryRequired) {
            void fulltext?.resume({ rebuild: true });
            maintenance = false;
            weekly.paused = false;
            accountReader.paused = false;
            piService.paused = false;
            slidesService.paused = false;
            store.annotationsPaused = false;
            store.communityPaused = false;
            research.paused = false;
            researchGraph.paused = false;
            researchAnalysis.paused = false;
            researchRuns.paused = false;
            projectAgent.paused = false;
          }
        }
        return;
      }
      if (method === "GET" && pathname === "/api/export/json") {
        assertRole(identity, ["admin"]);
        const body = `${JSON.stringify(store.snapshot(), null, 2)}\n`;
        response.writeHead(200, responseHeaders({
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": "attachment; filename=paperlib-backup.json",
          "Content-Length": Buffer.byteLength(body),
        }));
        response.end(body);
        return;
      }
      if (method === "GET" && pathname === "/api/export/bibtex") {
        const idsRequested = url.searchParams.has("ids");
        const ids = new Set((url.searchParams.get("ids") ?? "").split(",").filter((id) => /^[a-f0-9-]{20,}$/i.test(id)));
        const folder = String(url.searchParams.get("folder") ?? "").trim().slice(0, 100);
        const papers = idsRequested
          ? store.list().filter((paper) => ids.has(paper.id))
          : folder
            ? store.list({ folder })
            : store.list();
        const body = papersToBibtex(papers);
        response.writeHead(200, responseHeaders({
          "Content-Type": "application/x-bibtex; charset=utf-8",
          "Content-Disposition": `attachment; filename="${safeDownloadName(idsRequested ? "paperlib-selection.bib" : folder ? `paperlib-${folder}.bib` : "paperlib-library.bib", "paperlib.bib")}"`,
          "Content-Length": Buffer.byteLength(body),
        }));
        response.end(body);
        return;
      }
      if (method === "POST" && pathname === "/api/import/json") {
        assertRole(identity, ["admin", "user"]);
        const input = await readJson(request, config.maxJsonBytes);
        const papers = Array.isArray(input) ? input : input.papers;
        const folders = Array.isArray(input) ? [] : input.folders;
        const importedPapers = ["user", "user-pro"].includes(identity.role) && Array.isArray(papers) ? papers.map(withoutPublicTags) : papers;
        const importedFolders = ["user", "user-pro"].includes(identity.role) ? [] : folders;
        const existingIds = new Set(store.data.papers.map((paper) => paper.id));
        apiSuccess(response, await store.importPapers(importedPapers, importedFolders, { ownerId: identity.accountId, autoTag: autoTag(identity), canEnrich: paper => canModifyPaper(identity, paper) }));
        notifyWatches(store.data.papers.filter((paper) => !existingIds.has(paper.id)).map((paper) => paper.id));
        void fulltext?.reconcile();
        return;
      }
      if (method === "POST" && pathname === "/api/import/bibtex") {
        assertRole(identity, ["admin", "user"]);
        const body = await readBody(request, config.maxJsonBytes);
        const parsedPapers = bibtexToPapers(body.toString("utf8"));
        const papers = ["user", "user-pro"].includes(identity.role) ? parsedPapers.map(withoutPublicTags) : parsedPapers;
        if (!papers.length) throw new HttpError(400, "No BibTeX entries were found.", "INVALID_BIBTEX");
        const existingIds = new Set(store.data.papers.map((paper) => paper.id));
        apiSuccess(response, await store.importPapers(papers, [], { ownerId: identity.accountId, autoTag: autoTag(identity), canEnrich: paper => canModifyPaper(identity, paper) }));
        notifyWatches(store.data.papers.filter((paper) => !existingIds.has(paper.id)).map((paper) => paper.id));
        void fulltext?.reconcile();
        return;
      }

      if (pathname.startsWith("/api/")) throw new HttpError(404, "API endpoint not found.", "NOT_FOUND");

      if (pathname === '/reader' || pathname.startsWith('/reader/')) {
        if (!identity) { response.writeHead(303, responseHeaders({ Location: '/', 'Cache-Control': 'no-store' })); response.end(); return; }
        assertRole(identity, ['admin', 'user']);
        if (!['GET', 'HEAD'].includes(method)) throw new HttpError(405, 'Use GET or HEAD.', 'METHOD_NOT_ALLOWED');
        if (pathname === '/reader') { response.writeHead(308, responseHeaders({ Location: '/reader/' })); response.end(); return; }
        const relative = pathname.slice('/reader/'.length) || 'index.html';
        let base = path.join(config.projectRoot, 'reader/public'), asset = relative;
        if (relative.startsWith('vendor/')) { base = path.join(config.publicDir, 'vendor/pdfjs-6.4.299'); asset = relative.slice(7); }
        else if (['shared/evidence-review.js', 'shared/evidence-review.css'].includes(relative)) { base = config.publicDir; asset = relative.slice(7); }
        const filename = path.resolve(base, asset);
        if (!filename.startsWith(base + path.sep)) throw new HttpError(404, 'Not found.', 'NOT_FOUND');
        await serveFile(request, response, filename); return;
      }

      // Paper pages. /paper/<id> is the paper's stable address; /abs/<arXiv ID> finds a library paper by its
      // arXiv ID (version suffix ignored). Both require sign-in before saying anything about the library.
      // Writer's corresponding source (AGPL-3.0 section 13), linked from every Writer page. Public; only plain files
      // directly inside the configured folder, with names that cannot leave it.
      if (pathname === "/writer-source" || pathname.startsWith("/writer-source/")) {
        if (!["GET", "HEAD"].includes(method)) throw new HttpError(405, "Use GET or HEAD.", "METHOD_NOT_ALLOWED");
        if (!config.writerSourceDir) throw new HttpError(404, "Not found.", "NOT_FOUND");
        const name = pathname.slice("/writer-source/".length);
        if (pathname === "/writer-source" || name === "") {
          const files = (await fsp.readdir(config.writerSourceDir, { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isFile() && /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(entry.name)).map((entry) => entry.name).sort();
          const escape = (text) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
          response.writeHead(200, responseHeaders({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" }));
          response.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Writer source code · LitraLib</title><h1>Writer source code</h1><p>LitraLib Writer is a modified Overleaf Community Edition, licensed under the GNU AGPL v3. These files are the exact source of the version running here; README.txt explains how to build it.</p><ul>${files.map((file) => `<li><a href="/writer-source/${escape(file)}">${escape(file)}</a></li>`).join("")}</ul><p><a href="/">LitraLib</a></p>`);
          return;
        }
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(name)) throw new HttpError(404, "Not found.", "NOT_FOUND");
        const file = path.join(config.writerSourceDir, name);
        const info = await fsp.lstat(file).catch(() => null);
        if (!info?.isFile()) throw new HttpError(404, "Not found.", "NOT_FOUND");
        await serveFile(request, response, file);
        return;
      }
      if (pathname === "/weekly" || pathname === "/weekly/") {
        if (!["GET", "HEAD"].includes(method)) throw new HttpError(405, "Use GET or HEAD.", "METHOD_NOT_ALLOWED");
        if (!identity) { response.writeHead(303, responseHeaders({ Location: `/#next=${encodeURIComponent("/weekly")}`, "Cache-Control": "no-store" })); response.end(); return; }
        await serveFile(request, response, path.join(config.publicDir, "weekly.html"));
        return;
      }
      if (/^\/magazine(?:\/\d{4}-(?:0[1-9]|1[0-2])(?:\/index)?)?\/?$/.test(pathname)) {
        if (!["GET", "HEAD"].includes(method)) throw new HttpError(405, "Use GET or HEAD.", "METHOD_NOT_ALLOWED");
        if (!identity) { response.writeHead(303, responseHeaders({ Location: `/#next=${encodeURIComponent(pathname.replace(/\/$/, ""))}`, "Cache-Control": "no-store" })); response.end(); return; }
        await serveFile(request, response, path.join(config.publicDir, "magazine.html"));
        return;
      }
      const projectPage = pathname === "/projects" || /^\/projects\/[a-f0-9-]{36}\/?$/i.test(pathname);
      if (projectPage) {
        if (!["GET", "HEAD"].includes(method)) throw new HttpError(405, "Use GET or HEAD.", "METHOD_NOT_ALLOWED");
        const next = pathname + (PAPER_ID.test(url.searchParams.get("topic") ?? "") ? `?topic=${url.searchParams.get("topic")}` : "");
        if (!identity) {
          response.writeHead(303, responseHeaders({ Location: `/#next=${encodeURIComponent(next)}` }));
          response.end();
          return;
        }
        assertRole(identity, ["admin", "user"]);
        await serveFile(request, response, path.join(config.publicDir, "projects.html"));
        return;
      }
      const paperPageMatch = pathname.match(/^\/paper\/([a-f0-9-]{36})\/?$/i);
      const absMatch = pathname.match(/^\/abs\/(.{1,200})$/);
      if (paperPageMatch || absMatch) {
        if (!["GET", "HEAD"].includes(method)) throw new HttpError(405, "Use GET or HEAD.", "METHOD_NOT_ALLOWED");
        if (!identity) {
          response.writeHead(303, responseHeaders({ "Cache-Control": "no-store", Location: `/#next=${encodeURIComponent(pathname + (paperPageMatch ? paperViewQuery(url.searchParams) : ""))}` }));
          response.end();
          return;
        }
        if (absMatch) {
          let wanted = "";
          try { wanted = normalizedArxiv(decodeURIComponent(absMatch[1])); } catch { wanted = ""; }
          const found = wanted ? store.data.papers.filter((paper) => normalizedArxiv(paper.arxiv ?? "") === wanted)
            .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))[0] : null;
          if (!found) {
            response.writeHead(404, responseHeaders({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }));
            response.end(method === "HEAD" ? undefined : `<!doctype html><meta charset="utf-8"><title>Not in the library</title><p>This arXiv paper is not in the library. <a href="/">Back to the library</a></p>`);
            return;
          }
          response.writeHead(302, responseHeaders({ Location: `/#paper=${found.id}`, "Cache-Control": "no-store" }));
          response.end();
          return;
        }
        // There is no separate paper page: only the PDF reading view is a page of its own; the address opens
        // the paper's details in the library.
        if (url.searchParams.get("view") !== "paper") {
          response.writeHead(302, responseHeaders({ Location: paperDetailsHash(paperPageMatch[1].toLowerCase(), url.searchParams), "Cache-Control": "no-store" }));
          response.end();
          return;
        }
        await serveFile(request, response, path.join(config.publicDir, "paper.html"));
        return;
      }

      if (pathname === "/brand/icon.png") {
        await serveFile(request, response, path.join(config.projectRoot, "assets", "icon.png"), { cache: true });
        return;
      }
      const relative = pathname === "/" ? "index.html" : pathname.replace(/^\//, "");
      const filename = path.resolve(config.publicDir, relative);
      if (filename !== config.publicDir && !filename.startsWith(`${config.publicDir}${path.sep}`)) {
        throw new HttpError(404, "Not found.", "NOT_FOUND");
      }
      await serveFile(request, response, filename);
    } catch (error) {
      if (!response.headersSent) apiError(response, error);
      else response.destroy(error);
    } finally {
      if (finishMutation) {
        mutations.delete(response);
        finishMutation();
      }
    }
  });

  server.keepAliveTimeout = 5_000;
  server.headersTimeout = 10_000;
  server.requestTimeout = 120_000;
  let fulltextClosing;
  const closeFulltext = () => fulltextClosing ??= fulltext?.close() ?? Promise.resolve();
  server.on("close", () => { void closeFulltext().catch(error => console.error('PDF index shutdown failed:', error.message)); void agentTokens.flush().catch(() => {}); void proposals.flush().catch(() => {}); void watches.flush().catch(() => {}); piService.invalidate(); writerAgent.invalidate(); researchGraph.invalidate(); researchAnalysis.invalidate(); researchRuns.invalidate(); slidesService.invalidate(); weekly.stop(); onlinePdfReader.close?.(); thumbnails.close(); keyFigures.close(); paperFigures.close(); mathRenderer.close(); });
  let closing;
  function close() {
    if (closing) return closing;
    maintenance = true;
    for (const service of [piService, slidesService, writerAgent, researchGraph, researchAnalysis, researchRuns, projectAgent]) { service.paused = true; service.invalidate(); }
    piBatches.invalidate();
    closing = (async () => {
      const stopped = new Promise((resolve, reject) => {
        if (!server.listening) { resolve(); return; }
        server.close(error => error ? reject(error) : resolve());
        server.closeIdleConnections();
      });
      const timeout = setTimeout(() => server.closeAllConnections(), 10_000); timeout.unref();
      try {
        await stopped;
        await closeFulltext();
        await Promise.all([piService.startQueue, slidesService.startQueue, researchGraph.startQueue, researchAnalysis.startQueue, researchRuns.startQueue, projectAgent.startQueue]);
        await Promise.all([piService.queue, piBatches.idle(), slidesService.queue, researchGraph.queue, researchAnalysis.queue, researchRuns.queue, projectAgent.queue, writerAgent.idle(), watchQueue, accountReader.queue, store.mutationQueue, research.queue]);
        await Promise.all([store.writeQueue, settingsStore.writeQueue, paperAssistant.writeQueue, piService.usage.queue, agentTokens.flush(), proposals.flush(), watches.flush(), projects.queue, venueCatalog.queue, magazine.queue]);
      } finally { clearTimeout(timeout); }
    })();
    return closing;
  }
  return { server, close, fulltext, paperFigures, weekly, magazine, projects, venueCatalog, accountReader, tagPreferences, readingPreferences, paperVariants, store, settingsStore, aiConnection, agentTokens, invites, proposals, researchRuns, watches, research, paperAssistant, piService, slidesService, writerAgent, researchGraph, researchAnalysis, mathRenderer, config };
}

export async function startServer(overrides = {}) {
  const application = await createPaperlibServer({ fulltext: true, weekly: { schedule: true }, ...overrides });
  await new Promise((resolve, reject) => {
    application.server.once("error", reject);
    application.server.listen(application.config.port, application.config.host, resolve);
  });
  const address = application.server.address();
  console.info(`LitraLib listening on http://${application.config.host}:${address.port}`);
  return application;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  startServer().then(application => {
    const stop = () => { void application.close().catch(error => { console.error(error.message); process.exitCode = 1; }); };
    process.once('SIGTERM', stop); process.once('SIGINT', stop);
  }).catch(error => { console.error(error.message); process.exitCode = 1; });
}

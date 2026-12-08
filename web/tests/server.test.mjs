import { paperFingerprint } from "../src/pi-paper.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { after, before, test } from "node:test";

import { accountImportCsvTemplate, parseAccountImport } from "../public/account-import.js";
import { displayAuthorNames, normalizeAuthorNames, parseAuthorNames } from "../public/author-search.js";
import { captureClearedUrl, readBrowserCapture } from "../public/browser-capture.js";
import { safariCaptureBookmarklet } from "../public/safari-capture.js";
import { fallbackPaper, originalTabUrl } from "../../browser-extension/capture-utils.js";

test("Safari bookmark hands the current paper to the authenticated capture flow", () => {
  const bookmark = safariCaptureBookmarklet("https://paperlib.acmlab.cc/settings");
  const location = { protocol: "https:", href: "https://arxiv.org/abs/2601.12345?x=1&y=2" };
  vm.runInNewContext(decodeURIComponent(bookmark.slice("javascript:".length)), {
    URL, location, document: { title: "Fallback", querySelector: () => ({ content: "A paper & its title" }) },
  });
  const target = new URL(location.href);
  assert.equal(target.origin, "https://paperlib.acmlab.cc");
  assert.equal(target.pathname, "/");
  assert.equal(readBrowserCapture(target.search).title, "A paper & its title");
  assert.equal(readBrowserCapture(target.search).url, "https://arxiv.org/abs/2601.12345?x=1&y=2");
  assert.throws(() => safariCaptureBookmarklet("javascript:alert(1)"));
});
import { CITATION_STYLES, formatCitation } from "../public/citations.js";
import { paperMatchesSearch, parseCommandPaletteQuery, rankCommandPalettePapers } from "../public/command-palette.js";
import { mergeMetadataCandidates } from "../public/metadata-candidates.js";
import { metadataQueryFromSearch } from "../public/metadata-query.js";
import { bulkPaperPermissions } from "../public/paper-actions.js";
import { paperMatchesTagFilters, toggleTagFilter } from "../public/tag-filters.js";
import { abbreviatedCollection } from "../public/paper-collection.js";
import { PAPERLIB_DESKTOP_SOCKET, paperlibImportDocument, paperlibImportMessage, sendToDesktopPaperlib } from "../public/paperlib-desktop.js";
import { arxivUrl, directPaperUrl, doiUrl, isArxivPaper, officialPaperUrl, paperArxivUrl, paperLandingUrl, scholarTitleUrl } from "../public/paper-links.js";
import { DEFAULT_PAPER_SORT, nextTableHeaderSort, sortPapers, validPaperSort } from "../public/paper-sort.js";
import { ACCOUNT_PASSWORD_MIN_LENGTH, ADMIN_PASSWORD_MIN_LENGTH, passwordMinimumForRole } from "../public/password-policy.js";
import { createSession, sessionPayload } from "../src/auth.mjs";
import { createPaperlibServer } from "../src/server.mjs";
import { extractPaperMetadata, isPrivateAddress, scrapePaperUrl } from "../src/link-metadata.mjs";
import { arxivIdFrom, googleScholarSearchUrl, lookupMetadata, mapDblpHit, mapOpenAlexWork, parseArxivFeed } from "../src/metadata-plugins.mjs";
import { extractPdfMetadata } from "../src/pdf-metadata.mjs";
import { canonicalGithubUrl, githubUrlsFrom } from "../src/github-links.mjs";
import { buildGithubRepositoryQuery, mapGithubRepository, searchGithubRepositories } from "../src/github-search.mjs";
import { LibraryStore } from "../src/store.mjs";

let application;
let baseUrl;
let cookie;
let dataDirectory;
let paperId;
const assistantSessions = new Map();

async function request(url, options = {}) {
  const headers = new Headers(options.headers ?? {});
  if (cookie) headers.set("Cookie", cookie);
  if (options.body && typeof options.body === "object" && !Buffer.isBuffer(options.body)) {
    headers.set("Content-Type", "application/json");
    options.body = JSON.stringify(options.body);
  }
  return fetch(`${baseUrl}${url}`, { ...options, headers });
}

async function requestAs(sessionCookie, url, options = {}) {
  const headers = new Headers(options.headers ?? {});
  if (sessionCookie) headers.set("Cookie", sessionCookie);
  if (options.body && typeof options.body === "object" && !Buffer.isBuffer(options.body)) {
    headers.set("Content-Type", "application/json");
    options.body = JSON.stringify(options.body);
  }
  return fetch(`${baseUrl}${url}`, { ...options, headers });
}

async function payload(response) {
  return response.json();
}

before(async () => {
  dataDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "paperlib-web-test-"));
  application = await createPaperlibServer({
    dataDir: dataDirectory,
    pdfDir: path.join(dataDirectory, "papers"),
    scrapePaper: async (url) => ({ title: "Scraped Test Paper", authors: "Ada Lovelace", year: "2025", url }),
    lookupMetadata: async (id, _settings, input) => id === "arxiv" ? [{ title: "arXiv Test Paper", authors: "Ada Lovelace", year: "2026", arxiv: input.arxiv, url: `https://arxiv.org/abs/${input.arxiv}` }] : [],
    searchGithubRepositories: async (_settings, input) => ({
      repositories: [{
        url: "https://github.com/acmlab/attention-code",
        fullName: "acmlab/attention-code",
        description: `Code for ${input.title}`,
        language: "Python",
        stars: 42,
        forks: 3,
        updatedAt: "2026-08-01T00:00:00Z",
        topics: ["vision"],
      }],
      incomplete: false,
      rateLimit: { remaining: 29, resetAt: "" },
    }),

    paperAssistant: {
      writeQueue: Promise.resolve(),
      snapshot: () => ({
        version: 1,
        sessions: Object.fromEntries([...assistantSessions].map(([id, messages]) => [id, { threadId: `test-${id}`, messages: structuredClone(messages), updatedAt: "" }])),
      }),
      prepareRestore: (input) => {
        if (!input || typeof input !== "object" || !input.sessions || typeof input.sessions !== "object") throw new Error("Invalid test Codex backup.");
        return structuredClone(input);
      },
      replaceSnapshot: async (input) => {
        assistantSessions.clear();
        for (const [id, entry] of Object.entries(input.sessions)) assistantSessions.set(id, structuredClone(entry.messages ?? []));
        return structuredClone(input);
      },
      history: (id) => ({ active: assistantSessions.has(id), messages: structuredClone(assistantSessions.get(id) ?? []) }),
      ask: async (paper, question, { summarize }) => {
        const messages = assistantSessions.get(paper.id) ?? [];
        messages.push(
          { role: "user", content: summarize ? "Summarize this paper" : question },
          { role: "assistant", content: summarize ? `Summary of ${paper.title}` : `Answer: ${question}` },
        );
        assistantSessions.set(paper.id, messages);
        return { active: true, messages: structuredClone(messages) };
      },
      reset: async (id) => { assistantSessions.delete(id); return { active: false, messages: [] }; },
    },
    host: "127.0.0.1",
    port: 0,
    password: "test-password-1234",
    sessionSecret: "test-session-secret-that-is-long-and-stable",
    pdfUploadEnabled: true,
  });
  await new Promise((resolve) => application.server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${application.server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => application.server.close(resolve));
  await fs.rm(dataDirectory, { recursive: true, force: true });
});

test("Editor identity survives a signed session round trip", () => {
  const secret = "test-session-secret-that-is-long-and-stable";
  const token = createSession(secret, 1, 7, { role: "editor", accountId: "editor-1" });
  const signed = sessionPayload(token, secret);
  assert.equal(signed.role, "editor");
  assert.equal(signed.accountId, "editor-1");
  assert.equal(signed.version, 7);
});

test("credential-like query strings are cleared without rendering or caching them", async () => {
  const response = await request("/?username=admin&password=must-not-stay-in-url", { redirect: "manual" });
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), "/");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("clear-site-data"), "\"cache\"");
});

test("health is public but the library requires authentication", async () => {
  const health = await request("/api/health");
  assert.equal(health.status, 200);
  assert.equal(health.headers.get("strict-transport-security"), "max-age=31536000");
  const healthData = (await payload(health)).data;
  assert.deepEqual(healthData, { status: "ok" });
  const papers = await request("/api/papers");
  assert.equal(papers.status, 401);
  const duplicatePreflight = await request("/api/papers/duplicate-check", { method: "POST", headers: { Origin: baseUrl }, body: { title: "Private paper title" } });
  assert.equal(duplicatePreflight.status, 401);
});

test("application assets revalidate and the Settings handler is delivered", async () => {
  const html = await request("/");
  const markup = await html.text();
  assert.match(markup, /app\.js\?v=[\w.-]+/);
  assert.match(markup, /design\.css\?v=[\w.-]+/);
  assert.equal((markup.match(/LitraLib v0\.23\.0 · Shyandram © 2026/g) ?? []).length, 2);
  assert.doesNotMatch(markup, /<th>Rating<\/th>/);
  assert.doesNotMatch(markup, /name="rating"/);
  assert.match(markup, /paper-sort-button[^>]*>Tags/);
  assert.match(markup, /id="online-search-button" class="button ghost contributor-only"/);
  assert.match(markup, /id="top-command-menu" class="top-command-menu"/);
  assert.match(markup, /id="command-palette-button" class="top-command-item command-palette-trigger contributor-only"/);
  assert.match(markup, /id="account-summary"/);
  assert.match(markup, /Editor Pro<\/strong> is an upgraded Editor/);
  assert.match(markup, /Only Admin manages accounts, backups, and server settings/);
  assert.match(markup, /Weekly AI allowances are configured in Pi usage/);
  assert.match(markup, /id="account-search"/);
  assert.match(markup, /id="account-role-filter"/);
  assert.match(markup, /id="account-status-filter"/);
  assert.match(markup, /id="clear-account-selection"/);
  assert.match(markup, /Select visible/);
  assert.doesNotMatch(markup, /name="username"[^>]*value="admin"/);
  assert.match(markup, /<form id="login-form" class="login-card" method="post" action="\/api\/session">/);
  assert.doesNotMatch(markup, /id="signup-button"|Request access/);
  assert.match(markup, /id="invite-only-note"[^>]*>LitraLib is invitation only/);
  assert.match(markup, /id="invites-admin"/);
  assert.match(markup, /id="signup-form"[\s\S]*?name="invite" type="hidden"/);
  assert.match(markup, /id="password-hint-button"/);
  assert.match(markup, /id="login-password-hint"/);
  assert.match(markup, /id="password-hint-form"/);
  assert.match(markup, /id="password-hints-enabled"/);
  assert.match(markup, /id="login-hint-row" class="login-hint-row" hidden/);
  assert.match(markup, /id="signup-dialog"/);
  assert.match(markup, /id="signup-dialog"[\s\S]*?name="email" type="email"/);
  assert.match(markup, /id="profile-form"/);
  assert.match(markup, /class="sidebar-tool-row"/);
  assert.match(markup, /id="import-button" class="utility-icon-button contributor-only"/);
  assert.match(markup, /id="guide-button" class="utility-icon-button"/);
  assert.match(markup, /id="settings-button" class="utility-icon-button"/);
  assert.match(markup, /id="logout-button" class="utility-icon-button"/);
  assert.match(markup, /data-tooltip="Import library"/);
  assert.match(markup, /data-tooltip="User Guide"/);
  assert.match(markup, /data-tooltip="User management"/);
  assert.match(markup, /data-tooltip="Settings"/);
  assert.match(markup, /data-tooltip="Lock library"/);
  assert.match(markup, /data-users-category="requests"/);
  assert.match(markup, /data-users-category="accounts"/);
  assert.match(markup, /data-users-category="create"/);
  assert.match(markup, /data-users-category="activity"/);
  assert.match(markup, /data-users-panel="accounts" hidden/);
  assert.match(markup, /data-users-panel="activity" hidden/);
  assert.match(markup, /data-settings-category="account"/);
  assert.match(markup, /data-settings-category="appearance"/);
  assert.match(markup, /data-settings-category="feedback"/);
  assert.match(markup, /id="feedback-message"[^>]+maxlength="1000"/);
  assert.match(markup, /data-settings-category="library"/);
  assert.match(markup, /data-settings-category="integrations"/);
  assert.match(markup, /data-settings-category="backup"/);
  assert.match(markup, /data-settings-panel="appearance" hidden/);
  assert.match(markup, /data-settings-panel="integrations" hidden/);
  assert.match(markup, /id="signup-dialog"[\s\S]*?<\/form>\s*<\/dialog>\s*<div id="app"/);
  assert.match(markup, /id="pending-visitor-access"/);
  assert.match(markup, /option value="editor">Editor/);
  assert.match(markup, /id="github-search-button"/);
  assert.equal((markup.match(/Your research workspace/g) ?? []).length, 2);
  assert.doesNotMatch(markup, /class="brand-attribution">Based on Paperlib<\/em>/);
  assert.match(markup, /originally based on Paperlib/);
  assert.match(markup, /<title>LitraLib \| Your Research Workspace<\/title>/);
  assert.match(markup, /theme-select/);
  assert.match(markup, /id="layout-select"/);
  assert.match(markup, /<option value="auto">Auto \(default\)<\/option>/);
  assert.match(markup, /<option value="horizontal">Horizontal<\/option>/);
  assert.match(markup, /<option value="vertical">Vertical<\/option>/);
  assert.match(markup, /scrape-link-button/);
  assert.match(markup, /bulk-edit-dialog/);
  assert.doesNotMatch(markup, /folder-create-form/);
  assert.match(markup, /Empty public tags are removed automatically/);
  // Finder-style tags: one Tags section; Refresh and Manage public tags live in its ⋯ (tags-more).
  assert.match(markup, /id="new-tag-button"[^>]*aria-label="New tag"/);
  assert.match(markup, /id="tags-more"/);
  assert.match(markup, /id="new-tag-dialog"/);
  // Finder-style tags: no folder add mode; the selection's "Tags…" opens the tag menu.
  assert.doesNotMatch(markup, /folder-add-(papers|selected)-button/);
  assert.match(markup, /export-bibtex-button/);
  assert.match(markup, /id="paper-sort"/);
  assert.match(markup, /id="metadata-collection-preview"/);
  assert.match(markup, /id="active-tag-filters"/);
  assert.match(markup, /data-paper-sort="title" aria-sort="none"/);
  assert.match(markup, /data-paper-sort="collection" aria-sort="none"/);
  assert.match(markup, /class="slides-column contributor-only" data-paper-sort="slides"/);
  assert.match(markup, /data-filter="slides">Slides <b id="slides-count">0<\/b>/);
  assert.match(markup, /value="modified-desc">Modified: newest/);
  assert.match(markup, /value="added-desc" selected>Added: newest/);
  assert.match(markup, /id="bulk-tags-button"/);
  assert.doesNotMatch(markup, /id="(public|shared|private)-tags-section"/);
  assert.match(markup, /id="shared-tag-dialog"/);
  assert.match(markup, /id="shared-tag-select-all"/);
  assert.match(markup, /Select all eligible people/);
  assert.match(markup, /value="shared" \/> People I choose/);
  assert.match(markup, /Every selected Admin, Editor, or User can rename this tag/);
  assert.match(markup, /id="bulk-more-host"/);
  assert.match(markup, /id="desktop-paperlib-button"/);
  assert.match(markup, /id="command-palette-button"/);
  assert.match(markup, /Ctrl Shift K/);
  assert.match(markup, /id="guide-button"/);
  assert.match(markup, /id="guide-dialog"/);
  assert.match(markup, /id="guide-shortcuts"/);
  assert.match(markup, /LitraLib user guide/);
  assert.match(markup, /id="duplicate-dialog"/);
  assert.match(markup, /id="duplicate-create"/);
  assert.match(markup, /id="duplicate-replace"/);
  assert.match(markup, /id="paper-duplicate-preflight"/);
  assert.match(markup, /id="paper-duplicate-preflight-open"/);
  assert.match(markup, /id="close-capture-tab-after-save"/);
  assert.match(markup, /Chrome extension[\s\S]*close-capture-tab-after-save/);
  assert.match(markup, /Close the current window or paper details/);
  assert.match(markup, /id="command-palette-dialog"/);
  assert.match(markup, /id="command-palette-results"/);
  assert.doesNotMatch(markup, /value="desktop">/);
  assert.match(markup, /class="paper-form-section"/);
  assert.match(markup, /class="metadata-lookup quick-metadata-lookup"/);
  assert.doesNotMatch(markup, /data-default-open open/);
  assert.match(markup, /id="back-to-top"/);
  assert.match(markup, /id="top-sentinel" class="top-sentinel" aria-hidden="true"/);
  assert.match(markup, /id="font-size-range"/);
  assert.match(markup, /id="font-size-output"/);
  assert.match(markup, /id="auto-logout-select"/);
  assert.match(markup, /litralib-chrome-extension-v1\.2\.0\.zip/);
  assert.match(markup, /<option value="7200" selected>5 days<\/option>/);
  assert.doesNotMatch(markup, /[—–]/);
  assert.match(markup, /id="tag-nav"/);
  assert.match(markup, /class="nav-section-title">Tags<\/span>/);
  assert.match(markup, /id="tags-total"/);
  assert.match(markup, /id="tags-section" class="nav-section tag-nav-section"/);
  assert.match(markup, /id="tags-toggle"[^>]*aria-expanded="true"/);
  assert.doesNotMatch(markup, /id="bulk-tag-dialog"/);
  assert.match(markup, /id="bulk-tags-button" class="button primary contributor-only"[^>]*>Tags…</);
  assert.doesNotMatch(markup, /id="suggest-public-tag-button"/);
  assert.match(markup, /Public tags <input name="folders"/);
  assert.match(markup, /name="privateTags"/);
  assert.match(markup, /id="account-create-form"/);
  assert.match(markup, /id="account-import-form"/);
  assert.match(markup, /id="account-import-file"/);
  assert.match(markup, /id="account-bulk-form"/);
  assert.match(markup, /id="account-bulk-error"[^>]*role="alert"/);
  assert.match(markup, /id="select-all-accounts"/);
  assert.match(markup, /Import CSV or JSON/);
  assert.match(markup, /optional for passwordless Visitors/);
  assert.match(markup, /id="users-button"/);
  assert.match(markup, /id="users-dialog"/);
  assert.match(markup, /id="users-status-list"/);
  assert.match(markup, /id="tag-suggestions-list"/);
  assert.match(markup, /User management/);
  assert.match(markup, /class="users-admin-section users-create-section"/);
  assert.match(markup, /Change my password/);
  assert.match(markup, /settings-section contributor-only/);
  assert.match(markup, /id="upload-papers-button" class="top-command-item admin-only"/);
  assert.match(markup, /id="upload-papers-button"[^>]*hidden/);
  assert.match(markup, /id="account-bulk-password"[^>]*minlength="9"/);
  assert.match(markup, /password-protected Visitors/);
  assert.match(markup, /option value="preprint">Preprint/);
  assert.match(markup, /name="titleAbbr"/);
  assert.match(markup, /name="githubUrls"/);
  assert.match(markup, /GitHub repositories/);
  assert.match(markup, /lookup-modal/);
  assert.match(markup, /href="\/api\/admin\/backup"/);
  assert.match(markup, /id="restore-backup-file"/);
  assert.match(markup, /Type RESTORE ALL DATA/);
  assert.match(markup, /Download data backup/);
  assert.match(markup, /href="\/api\/admin\/backup\?includePdfFiles=true" download>Download backup with PDFs/);
  const script = await request("/app.js?v=0.22.0");
  assert.equal(script.headers.get("cache-control"), "no-cache");
  const source = await script.text();
  assert.match(source, /paper-tags-cell/);
  assert.match(source, /paper\.privateTags/);
  assert.match(source, /setFilter\(tag\.kind, tag\.value\)/);
  assert.match(source, /paperMatchesTagFilters/);
  assert.match(source, /state\.tagFilters/);
  assert.match(source, /syncSharedTagSelectAll/);
  assert.match(source, /paperMatchesSearch/);
  assert.doesNotMatch(source, /from "\.\/[^"?]+";/);
  assert.match(source, /settings-button.*addEventListener/);
  assert.match(source, /searchOtherSources/);
  assert.match(source, /reviewUploadedMetadata/);
  assert.match(source, /paperForm\.addEventListener\("keydown"/);
  assert.match(source, /field instanceof HTMLInputElement/);
  assert.match(source, /paperDialog\.querySelectorAll\("\[value=cancel\]"\)/);
  assert.match(source, /paperDialog\.addEventListener\("cancel"/);
  assert.match(source, /openSelectionTagMenu/);
  assert.doesNotMatch(source, /syncBulkTagScope/);
  assert.match(source, /applyTag\(tag, papers, tagContext\(\)\)/);
  assert.match(source, /removeTag\(tag, \[paper\], tagContext\(\)\)/);
  assert.match(source, /setSelectedStarred/);
  assert.match(source, /star\.hidden = !permissions\.canStar/);
  assert.match(source, /setupTagSectionFold/);
  assert.match(source, /paperlib-tags-folded/);
  assert.match(source, /\/api\/tag-suggestions/);
  assert.match(source, /paper\.id \+ "\/star"/);
  assert.match(source, /renderTagSidebar/);
  assert.match(source, /folderAbbreviations/);
  assert.match(source, /\/api\/folders\/abbreviations/);
  assert.match(source, /Sidebar abbreviation for/);
  assert.match(source, /paper\.id \+ "\/priority"/);
  assert.match(source, /priority-button/);
  assert.match(source, /function revealPaperRow/);
  assert.match(source, /row\.dataset\.paperId = paper\.id/);
  assert.match(source, /row\.scrollIntoView\(\{ behavior, block \}\)/);
  assert.match(source, /loadPapers\(\{ revealId: paper\.id \}\)/);
  assert.match(source, /function setSettingsCategory/);
  assert.match(source, /availableSettingsCategories/);
  assert.match(source, /function setUsersCategory/);
  assert.match(source, /panel\.dataset\.usersPanel !== state\.usersCategory/);
  assert.match(source, /\/api\/settings\/accounts\/import/);
  assert.match(source, /\/api\/settings\/accounts\/bulk/);
  assert.match(source, /function filteredAccounts/);
  assert.match(source, /function renderAccountSummary/);
  assert.match(source, /visibleIds\.forEach/);
  assert.match(source, /topCommandMenu\.removeAttribute\("open"\)/);
  assert.match(source, /enabled\.addEventListener\("change", async/);
  assert.match(source, /body: \{ enabled: nextEnabled \}/);
  assert.match(source, /renameTag/);
  assert.match(source, /deleteTag/);
  assert.match(source, /refreshTags/);
  assert.match(source, /Tags updated/);
  assert.match(source, /abbreviatedCollection\(paper\)/);
  assert.match(source, /paperlib-font-size/);
  assert.match(source, /paperlib-auto-logout-minutes/);
  assert.match(source, /paperlib-layout/);
  assert.match(source, /applyLayout\(\)/);
  assert.match(source, /layoutSelect\.addEventListener\("change"/);
  assert.match(source, /paperlib-last-session-activity/);
  assert.match(source, /consumeBrowserCapture/);
  assert.match(source, /Captured from browser/);
  assert.match(source, /\/api\/papers\/duplicate-check/);
  assert.match(source, /schedulePaperDuplicatePreflight/);
  assert.match(source, /closeAfterCapture/);
  assert.match(source, /paperlib-close-capture-tab-after-save/);
  assert.match(source, /paperDialogFromCapture/);
  assert.match(source, /DEFAULT_IDLE_MINUTES as DEFAULT_AUTO_LOGOUT_MINUTES/);
  assert.match(source, /session-policy\.js\?v=1/);
  assert.match(source, /Locked after/);
  assert.match(source, /visibilitychange/);
  assert.match(source, /applyFontSize/);
  assert.match(source, /section\.hasAttribute\("data-default-open"\)/);
  assert.match(source, /Add this title manually/);
  assert.match(source, /metadata can be fetched later/);
  assert.match(source, /Lookup unavailable\. You can still save this paper\./);
  assert.match(source, /sendToDesktopPaperlib/);
  assert.match(source, /papersForDesktopTransfer/);
  assert.match(source, /openCommandPalette/);
  assert.match(source, /if \(!canContribute\(\)\) return/);
  assert.match(source, /suggest: \(name, papers\) => suggestTag\(name, papers, tagContext\(\)\)/);
  assert.match(source, /rankCommandPalettePapers/);
  assert.match(source, /event\.ctrlKey \|\| event\.metaKey/);
  assert.match(source, /event\.shiftKey/);
  assert.match(source, /Open User Guide/);
  assert.match(source, /guideDialog\.showModal/);
  assert.match(source, /createPaperWithDuplicateChoice/);
  assert.match(source, /uploadPaperFileWithDuplicateChoice/);
  assert.match(source, /DUPLICATE_PAPER/);
  assert.match(source, /event\.key === "Escape" && state\.selectedId/);
  assert.match(source, /function tagsField\(paper\)/);
  assert.match(source, /content\.append\(metadata, tagsField\(paper\)\)/);
  assert.match(source, /openPaperTagMenu\(paper, add\)/);
  assert.doesNotMatch(source, /ratingStars|ratingCell/);
  assert.doesNotMatch(source, /data\.rating|formControl\("rating"\)/);
  assert.match(source, /includeLocalMatches: true/);
  assert.match(source, /onlineSearchButton\.hidden/);
  assert.match(source, /hasLocalMatches \? "Searching online scholarly sources/);
  assert.match(source, /detailAuthors/);
  assert.match(source, /Show more/);
  assert.match(source, /Show less/);
  assert.match(source, /Add all to Paperlib/);
  assert.match(source, /IntersectionObserver/);
  assert.match(source, /querySelector\("#top-sentinel"\)/);
  assert.match(source, /paper\.sharedTags/);
  assert.match(source, /\/api\/session\/password-hint/);
  assert.match(source, /\/api\/settings\/password-hint/);
  assert.match(source, /\/api\/settings\/password-hint-policy/);
  assert.match(source, /applyPasswordHintPolicy/);
  assert.match(source, /COMMAND_PALETTE_RECENTS_KEY/);
  assert.match(source, /PageDown/);
  assert.match(source, /commandPaletteStatus/);
  assert.match(source, /nextTableHeaderSort/);
  assert.match(source, /mergeMetadataCandidates/);
  assert.match(source, /updateMetadataCollectionPreview/);
  assert.match(source, /Auto \(all sources\)/);
  assert.match(source, /Return to the Sort menu order/);
  assert.match(source, /revealPaperRow/);
  assert.match(source, /detail-title-button/);
  assert.match(source, /behavior: "smooth", block: "center"/);
  assert.doesNotMatch(source, /[—–]/);
  assert.match(source, /abbreviatedCollection/);
  assert.match(source, /privateTag \? "private-tag" : "folder"/);
  assert.match(source, /renderTagSidebar\(elements\.tagNav/);
  assert.match(source, /abbreviatedCollection/);
  assert.match(source, /hasTitleAbbreviation/);
  assert.match(source, /"paper-full-title", paper\.title/);
  assert.match(source, /node\("details", "detail-block folded-detail abstract-block"\)/);
  assert.match(source, /citationSection/);
  assert.doesNotMatch(source, /addSelectedToFolder|startFolderPaperPicker|folderAddMode/);
  assert.match(source, /piSection/);
  assert.match(source, /Copy library link/);
  assert.match(source, /consumePaperLink\(\)/);
  assert.match(source, /function showLogin\(\)[\s\S]*?elements\.backToTop\.hidden = true/);
  assert.match(source, /node\("details", "detail-block folded-detail pi-block"\)/);
  // Insights start folded and open automatically when a queued or running job is restored.
  const piSectionStart = source.indexOf("function piSection(");
  const insights = source.slice(piSectionStart, source.indexOf("\nfunction ", piSectionStart + 1));
  assert.match(insights, /if \(pending\(insightsJob\)\)\s*\{\s*section\.open = true/);
  assert.equal(insights.match(/section\.open = true/g)?.length, 1);
  assert.match(source, /node\("h4", "pi-core-heading", "Core idea"\)/);
  assert.doesNotMatch(source, /assistantSection|Legacy Codex chat/);
  assert.match(markup, /id="pi-usage-badge"/);
  assert.match(markup, /data-settings-panel="pi"/);
  assert.match(markup, /id="reset-panel-widths"/);
  assert.match(source, /role\(\) === "admin"/);
  assert.match(source, /canEditPaper/);
  assert.match(source, /canEditTitleAbbreviation/);
  assert.match(source, /title-abbreviation/);
  assert.doesNotMatch(source, /detailPrivateTagsSection/);
  assert.match(source, /loadUserStatus/);
  assert.match(source, /\/api\/admin\/users\/status/);
  assert.match(source, /appendPaperLink\("Open DOI", primaryDoiUrl\)/);
  assert.match(source, /appendPaperLink\("Open official", officialUrl\)/);
  assert.match(source, /appendPaperLink\("Open arXiv", preprintUrl\)/);
  assert.match(source, /scholar\.target = "_blank"/);
  assert.match(source, /plugin\.enabled && !plugin\.externalSearch/);
  assert.doesNotMatch(source, /window\.open\(result\.externalUrl/);
  assert.match(source, /metadataLinksRow\(list, "GitHub", paper\.githubUrls\)/);
  assert.match(source, /data\.githubUrls/);
  assert.match(source, /canUploadPdfs/);
  assert.match(source, /canUploadSlides/);
  assert.match(source, /\/api\/plugins\/github\/lookup/);
  assert.match(source, /showGithubRepositoryResults/);
  assert.match(source, /loadSignupApplications/);
  assert.match(source, /\/api\/admin\/signup/);
  assert.match(source, /\/api\/settings\/profile/);
  assert.match(source, /canManagePublicTags/);
  assert.match(source, /permissions\.canDelete/);
  assert.match(source, /Shared tag moved to your private tags/);
  assert.match(source, /commandPaletteDialog\.addEventListener\("cancel"/);
  assert.match(source, /uploadSlides/);
  assert.match(source, /removePdf/);
  assert.match(source, /Remove PDF/);
  assert.match(source, /removeSlides/);
  assert.match(source, /collection\.properties/);
  assert.match(source, /paper-slides-cell/);
  assert.match(source, /detail-view-actions/);
  assert.match(source, /detail-manage-actions/);
  assert.match(source, /Manage paper/);
  assert.match(source, /detailManageAction/);
  assert.match(source, /PDF↻/);
  assert.match(source, /SLD↻/);
  assert.match(source, /Delete paper/);
  assert.match(source, /state\.filter\.kind === "slides" && !paper\.slides/);
  assert.match(source, /Open slides for/);
  assert.match(source, /requiresPdfUpload/);
  assert.match(source, /passwordMinimumForRole/);
  assert.match(source, /inspectRestoreFile/);
  assert.match(source, /\/api\/admin\/restore/);
  assert.match(source, /Local PDF files were unchanged/);
  const commandPaletteAsset = await request("/command-palette.js?v=0.22.0");
  assert.equal(commandPaletteAsset.status, 200);
  const commandPaletteSource = await commandPaletteAsset.text();
  assert.match(commandPaletteSource, /library-search\.js\?v=0\.29\.0-search-1/);
  const librarySearchAsset = await request("/library-search.js?v=0.29.0-search-1");
  assert.equal(librarySearchAsset.status, 200);
  const librarySearchSource = await librarySearchAsset.text();
  assert.match(librarySearchSource, /author-search\.js\?v=0\.22\.0/);
  assert.match(librarySearchSource, /export function paperMatchesSearch/);
  const citationAsset = await request("/citations.js");
  assert.equal(citationAsset.status, 200);
  assert.equal(citationAsset.headers.get("cache-control"), "no-cache");
  assert.match(await citationAsset.text(), /formatCitation/);
  const extensionArchive = await request("/downloads/litralib-chrome-extension-v1.2.0.zip");
  assert.equal(extensionArchive.status, 200);
  assert.equal(extensionArchive.headers.get("content-type"), "application/zip");
  assert.equal(Buffer.from(await extensionArchive.arrayBuffer()).subarray(0, 2).toString(), "PK");
  const styles = await request("/design.css?v=0.22.0");
  const css = await styles.text();
  assert.match(css, /:root\[data-role="guest"\] \.back-to-top \{ display: none !important; \}/);
  assert.match(css, /grid-template-columns: var\(--left-panel-width, 320px\) minmax\(0, 1fr\)/);
  assert.match(css, /@media \(max-width: 1180px\)[\s\S]*?grid-template-columns: var\(--left-panel-width, 320px\) minmax\(0, 1fr\)/);
  assert.match(css, /\.tag-nav-section\.is-collapsed/);
  assert.match(css, /\.nav-section-toggle/);
  assert.match(css, /\.nav-section-count/);
  assert.match(css, /\.sidebar nav \{[^}]*overflow-y: auto/);
  assert.match(css, /\.sidebar nav \{[^}]*scrollbar-gutter: stable/);
  assert.match(css, /\.sidebar nav::\-webkit-scrollbar-thumb/);
  assert.match(css, /\.nav-section-head \{[^}]*grid-template-columns: minmax\(0, 1fr\) 78px/);
  assert.match(css, /\.nav-header-actions \{ width: 78px;/);
  assert.match(css, /\.nav-header-action\.icon-only/);
  assert.match(css, /\.detail-action-symbol/);
  assert.match(css, /\.sidebar-footer \{ flex: 0 0 auto/);
  assert.match(css, /\.sidebar-tool-row/);
  assert.match(css, /\.utility-icon-button/);
  assert.match(css, /\.settings-category-nav/);
  assert.match(css, /\.settings-category-button\.active/);
  assert.match(css, /\.paper-table tbody tr\.paper-row-updated/);
  assert.match(css, /\.build-signature/);
  assert.match(css, /\.users-category-content/);
  assert.match(css, /\.users-create-section \{ display: grid/);
  assert.match(css, /\.utility-icon-button::after/);
  assert.match(css, /content: attr\(data-tooltip\)/);
  assert.match(css, /\.utility-icon-button:hover::after/);
  assert.match(css, /\.account-bulk-toolbar select, \.account-bulk-toolbar input:not\(\[type="checkbox"\]\) \{ min-height: 40px;/);
  assert.match(css, /\.top-command-popover/);
  assert.match(css, /\.account-summary/);
  assert.match(css, /\.account-filter-bar/);
  assert.match(css, /\.library-header \{ position: sticky; z-index: 7; top: var\(--topbar-sticky-height\)/);
  assert.match(css, /\.bulk-toolbar \{ position: sticky; top: calc\(var\(--topbar-sticky-height\) \+ var\(--library-header-sticky-height\)\); z-index: 7;/);
  assert.match(css, /\.paper-table thead \{ position: sticky;/);
  assert.match(css, /\.paper-sort-button/);
  assert.match(css, /th\[aria-sort="ascending"\]/);
  assert.match(css, /\.star-button\.on \{[^}]*background: var\(--accent\); color: var\(--accent-contrast\)/);
  assert.match(css, /\.paper-slide-link/);
  assert.match(css, /\.detail-view-actions/);
  assert.match(css, /\.detail-manage-grid/);
  assert.match(css, /\.detail-title-button/);
  assert.match(css, /\.users-category-nav \{ grid-template-columns: repeat\(5, minmax\(0, 1fr\)\)/);
  assert.match(css, /:root:not\(\[data-role="admin"\]\) \.admin-only/);
  assert.match(css, /:root:not\(\[data-role="user"\]\):not\(\[data-role="user-pro"\]\) \.user-only/);
  assert.match(css, /\.selection-cell > input \{ width: 20px; height: 20px;/);
  assert.match(css, /\.account-settings-select input, \.account-select-all input \{ width: 20px; min-width: 20px; max-width: 20px;/);
  assert.match(css, /\.account-enabled-control input \{ appearance: none; width: 38px;/);
  assert.match(css, /\.account-bulk-error/);
  assert.match(css, /\.folded-detail\[open\] > summary::after/);
  assert.match(css, /\.paper-form-section/);
  assert.match(css, /\.back-to-top/);
  assert.match(css, /\.top-sentinel/);
  assert.match(css, /\.back-to-top \{[^}]*min-width: 52px; height: 52px;/);
  assert.match(css, /\.app-shell\.with-detail ~ \.back-to-top \{ right: 432px;/);
  assert.match(css, /html\[data-layout="vertical"\] \.app-shell/);
  assert.match(css, /html\[data-layout="horizontal"\] \.app-shell/);
  assert.match(css, /#paper-dialog \.modal-head \.icon-button \{ width: 44px; height: 44px;/);
  assert.match(css, /:root\[data-theme="dark"\]/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /\.sidebar nav \{ display: flex/);
  assert.match(css, /\.folder-abbreviation-field/);
  assert.match(css, /\.folder-settings-actions/);
  assert.match(css, /--font-size-offset: 0px/);
  assert.match(css, /\.font-size-control/);
  assert.match(css, /\.command-palette-dialog/);
  assert.match(css, /\.shared-select-all/);
  assert.match(css, /\.brand-attribution/);
  assert.match(css, /\.command-palette-item\[aria-selected="true"\]/);
  assert.match(css, /\.command-palette-item-kind/);
  assert.match(css, /\.command-palette-status/);
  assert.match(css, /\.detail-authors\.collapsed/);
  assert.match(css, /\.guide-layout/);
  assert.match(css, /\.shortcut-list/);
  assert.match(css, /\.duplicate-record/);
  assert.match(css, /\.paper-duplicate-preflight/);
  assert.match(css, /\.detail-tag-form/);
  assert.match(css, /\.github-input-row/);
  assert.match(css, /\.signup-application-card/);
  assert.match(css, /data-role="editor"/);
  assert.match(css, /data-role="visitor"/);
  assert.match(css, /\.account-settings-card/);
  assert.match(css, /\.user-status-card/);
  assert.match(css, /\.users-modal \{ width: min\(1540px, calc\(100vw - 32px\)\); max-width: none/);
  assert.match(css, /\.users-shell \{[^}]*overflow-y: auto/);
  assert.match(css, /--radius-md: 10px/);
});

test("author logging normalizes mixed separators, inverted names, numbering, and structured arrays", () => {
  assert.equal(normalizeAuthorNames("Chung, Hyungjin and Kim, Jeongsol"), "Hyungjin Chung and Jeongsol Kim");
  assert.equal(normalizeAuthorNames("Lim, Bee and Mu Lee, Kyoung"), "Bee Lim and Kyoung Mu Lee");
  assert.equal(normalizeAuthorNames("Ada Lovelace, Alan Turing"), "Ada Lovelace and Alan Turing");
  assert.equal(displayAuthorNames("Ada Lovelace and Alan Turing"), "Ada Lovelace; Alan Turing");
  assert.equal(normalizeAuthorNames("1. Ada Lovelace; 2. Alan Turing"), "Ada Lovelace and Alan Turing");
  assert.equal(normalizeAuthorNames("Ada Lovelace1, Alan Turing2"), "Ada Lovelace and Alan Turing");
  assert.equal(normalizeAuthorNames("Smith, John P., Doe, Jane A."), "John P. Smith and Jane A. Doe");
  assert.equal(normalizeAuthorNames([{ given: "Ada", family: "Lovelace" }, { display_name: "Alan Turing" }]), "Ada Lovelace and Alan Turing");
  assert.deepEqual(parseAuthorNames("van der Waals, Johannes Diderik and Curie, Marie").map(({ name }) => name), ["Johannes Diderik van der Waals", "Marie Curie"]);
});

test("command palette ranks titles and supports scoped author, Collection, tag, and year queries", () => {
  const papers = [
    { id: "venue", title: "Winter Vision", authors: "A. Researcher", year: "2026", journal: "Proceedings of the IEEE/CVF Winter Conference on Applications of Computer Vision", folders: ["Reading"], updatedAt: "2026-01-01" },
    { id: "title", title: "WACV in a Paper Title", authors: "B. Researcher", year: "2025", journal: "Other Venue", folders: [], updatedAt: "2026-02-01" },
    { id: "tag", title: "Sparse Enhancement", authors: "C. Researcher", journal: "Other Venue", folders: ["Low Light"], updatedAt: "2026-03-01" },
    { id: "fuzzy", title: "Vision Image Transformer", authors: "Alex Chen", journal: "NeurIPS", privateTags: ["Personal baseline"], sharedTags: ["Team Queue"], note: "Low-light restoration", updatedAt: "2026-04-01" },
    { id: "author", title: "Restoration Study", authors: 'Wang, Xintao and Sj{\\\"o}lund, Jens', journal: "CVPR", updatedAt: "2026-05-01" },
  ];
  assert.deepEqual(rankCommandPalettePapers(papers, "WACV").map(({ id }) => id), ["venue", "title"]);
  assert.deepEqual(rankCommandPalettePapers(papers, "Low Light").map(({ id }) => id), ["tag", "fuzzy"]);
  assert.deepEqual(rankCommandPalettePapers(papers, "transfomer").map(({ id }) => id), ["fuzzy"]);
  assert.deepEqual(rankCommandPalettePapers(papers, "vision alex").map(({ id }) => id), ["fuzzy"]);
  assert.deepEqual(rankCommandPalettePapers(papers, "VIT").map(({ id }) => id), ["fuzzy"]);
  assert.deepEqual(rankCommandPalettePapers(papers, "Team Queue").map(({ id }) => id), ["fuzzy"]);
  assert.deepEqual(rankCommandPalettePapers(papers, "Personal baseline").map(({ id }) => id), ["fuzzy"]);
  assert.deepEqual(rankCommandPalettePapers(papers, "Xintao Wang").map(({ id }) => id), ["author"]);
  assert.deepEqual(rankCommandPalettePapers(papers, "Jens Sjolund").map(({ id }) => id), ["author"]);
  assert.equal(paperMatchesSearch(papers.at(-1), "X. Wang"), true);
  assert.deepEqual(parseCommandPaletteQuery('author:"Xintao Wang" tag:baseline vision'), {
    text: "vision",
    filters: [{ scope: "author", query: "Xintao Wang" }, { scope: "tag", query: "baseline" }],
  });
  assert.deepEqual(rankCommandPalettePapers(papers, 'author:"Xintao Wang"').map(({ id }) => id), ["author"]);
  assert.deepEqual(rankCommandPalettePapers(papers, 'tag:"Low Light"').map(({ id }) => id), ["tag"]);
  assert.deepEqual(rankCommandPalettePapers(papers, "collection:WACV").map(({ id }) => id), ["venue"]);
  assert.deepEqual(rankCommandPalettePapers(papers, "title:WACV").map(({ id }) => id), ["title"]);
  assert.deepEqual(rankCommandPalettePapers(papers, "year:2026").map(({ id }) => id), ["venue"]);
  assert.deepEqual(rankCommandPalettePapers(papers, 'author:Alex tag:"Team Queue"').map(({ id }) => id), ["fuzzy"]);
  assert.deepEqual(rankCommandPalettePapers(papers, "author:WACV"), []);
});

test("metadata candidates merge publication venues instead of keeping an earlier preprint result", () => {
  const merged = mergeMetadataCandidates([
    { title: "A Unified Paper", authors: "Ada Lovelace", year: "2025", type: "preprint", journal: "arXiv (Cornell University)", doi: "10.48550/arXiv.2501.00001", arxiv: "2501.00001", abstract: "Short", _providerName: "OpenAlex" },
    { title: "A Unified Paper", authors: "Ada Lovelace", year: "2026", type: "inproceedings", journal: "CVPR", doi: "10.1109/CVPR.2026.1", abstract: "A substantially richer abstract.", _providerName: "DBLP" },
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].journal, "CVPR");
  assert.equal(merged[0].type, "inproceedings");
  assert.equal(merged[0].year, "2026");
  assert.equal(merged[0].doi, "10.1109/CVPR.2026.1");
  assert.equal(merged[0].arxiv, "2501.00001");
  assert.equal(merged[0].abstract, "A substantially richer abstract.");
  assert.equal(merged[0]._providerName, "OpenAlex + DBLP");
  const proceedings = mergeMetadataCandidates([{ title: "ECCV Paper", journal: "Lecture Notes in Computer Science", booktitle: "European Conference on Computer Vision", _providerName: "Crossref" }]);
  assert.equal(proceedings[0].journal, "European Conference on Computer Vision");
  const mergedProceedings = mergeMetadataCandidates([
    { title: "ECCV Paper", year: "2023", type: "preprint", journal: "arXiv (Cornell University)", _providerName: "OpenAlex" },
    { title: "ECCV Paper", year: "2024", type: "inproceedings", journal: "Lecture Notes in Computer Science", booktitle: "European Conference on Computer Vision", _providerName: "Crossref" },
  ]);
  assert.equal(mergedProceedings[0].journal, "European Conference on Computer Vision");
  assert.equal(mergedProceedings[0].type, "inproceedings");
  assert.equal(mergedProceedings[0].year, "2024");
});

test("author metadata is normalized and searchable by its aliases", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "paperlib-author-search-"));
  const databaseFile = path.join(directory, "library.json");
  const pdfDir = path.join(directory, "papers");
  const authors = 'Wang, Xintao and Sj{\\\"o}lund, Jens';
  try {
    const store = new LibraryStore({ databaseFile, pdfDir });
    await store.initialize();
    const paper = await store.create({ title: "Author alias test", authors, year: "2026" });
    assert.equal(store.get(paper.id).authors, normalizeAuthorNames(authors));
    assert.deepEqual(store.list({ search: "Xintao Wang" }).map(({ id }) => id), [paper.id]);
    assert.deepEqual(store.list({ search: "Jens Sjolund" }).map(({ id }) => id), [paper.id]);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("desktop Paperlib bridge receives extracted indexing metadata", () => {
  const paper = {
    title: 'RodNet: Visual "Pathway" & Enhancement',
    authors: "1. Ada Lovelace, 2. Alan Turing",
    year: "2026",
    journal: "WACV",
    doi: "10.5555/rodnet",
    abstract: "Indexed abstract",
  };
  assert.equal(PAPERLIB_DESKTOP_SOCKET, "ws://127.0.0.1:21992");
  const document = paperlibImportDocument(paper);
  assert.match(document, /citation_title/);
  assert.match(document, /Visual &quot;Pathway&quot; &amp; Enhancement/);
  assert.equal((document.match(/citation_author/g) ?? []).length, 2);
  assert.doesNotMatch(document, /citation_author" content="[^"]*\d/);
  const message = paperlibImportMessage(paper, 7, "http://127.0.0.1:3210");
  assert.equal(message.id, 7);
  assert.equal(message.type, "import");
  assert.equal(message.value.url, "https://doi.org/10.5555/rodnet");
  assert.equal(message.value.options.downloadPDF, false);
});

test("desktop Paperlib library transfer indexes records sequentially", async () => {
  const sent = [];
  const progress = [];
  class FakeWebSocket {
    constructor() {
      this.listeners = new Map();
      queueMicrotask(() => this.emit("open"));
    }
    addEventListener(type, handler) { this.listeners.set(type, handler); }
    emit(type, event = {}) { this.listeners.get(type)?.(event); }
    send(value) {
      const message = JSON.parse(value);
      sent.push(message.id);
      queueMicrotask(() => this.emit("message", { data: JSON.stringify({ id: message.id, value: "successful" }) }));
    }
    close() {}
  }
  const result = await sendToDesktopPaperlib(
    [{ title: "First" }, { title: "Second" }, { title: "Third" }],
    { WebSocketClass: FakeWebSocket, onProgress: ({ imported }) => progress.push(imported) },
  );
  assert.deepEqual(sent, [1, 2, 3]);
  assert.deepEqual(progress, [1, 2, 3]);
  assert.equal(result.imported, 3);
});

test("multiple public, private, and shared tag filters use intersection matching", () => {
  const papers = [
    { id: "both", folders: ["Vision"], privateTags: ["Read"], tags: [] },
    { id: "public", folders: ["Vision"], privateTags: [], tags: [] },
  ];
  let filters = toggleTagFilter([], { kind: "folder", value: "Vision" });
  filters = toggleTagFilter(filters, { kind: "private-tag", value: "Read" });
  assert.deepEqual(papers.filter((paper) => paperMatchesTagFilters(paper, filters, [])).map(({ id }) => id), ["both"]);
  filters = toggleTagFilter(filters, { kind: "private-tag", value: "Read" });
  assert.deepEqual(papers.filter((paper) => paperMatchesTagFilters(paper, filters, [])).map(({ id }) => id), ["both", "public"]);
  filters = toggleTagFilter(filters, { kind: "shared-tag", value: "team" });
  assert.deepEqual(papers.filter((paper) => paperMatchesTagFilters(paper, filters, [{ id: "team", paperIds: ["both"] }])).map(({ id }) => id), ["both"]);
});

test("Chrome extension uses Manifest V3 without broad host access", async () => {
  const manifest = JSON.parse(await fs.readFile(new URL("../../browser-extension/manifest.json", import.meta.url), "utf8"));
  const popup = await fs.readFile(new URL("../../browser-extension/popup.js", import.meta.url), "utf8");
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.version, "1.2.0");
  assert.deepEqual(manifest.permissions, ["activeTab", "scripting", "storage"]);
  assert.equal(Object.hasOwn(manifest, "host_permissions"), false);
  assert.match(popup, /server-settings\.js/);
  assert.match(popup, /citation_title/);
  assert.match(popup, /citation_author/);
  assert.match(popup, /citation_doi/);
  assert.match(popup, /arxiv\\\.org/);
});

test("Chrome PDF viewer fallback recognizes direct and wrapped arXiv URLs", () => {
  assert.deepEqual(fallbackPaper({ url: "https://arxiv.org/pdf/2501.01234v2", title: "2501.01234.pdf" }), {
    title: "",
    authors: "",
    year: "",
    journal: "",
    doi: "",
    arxiv: "2501.01234",
    url: "https://arxiv.org/abs/2501.01234",
  });
  const wrapped = "chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html?file=https%3A%2F%2Farxiv.org%2Fpdf%2Fhep-th%2F9901001.pdf";
  assert.equal(originalTabUrl({ url: wrapped }), "https://arxiv.org/pdf/hep-th/9901001.pdf");
  assert.equal(fallbackPaper({ url: wrapped, title: "hep-th_9901001.pdf" }).arxiv, "hep-th/9901001");
});

test("Chrome capture handoff accepts safe paper metadata and clears the address bar", () => {
  assert.deepEqual(readBrowserCapture("?paperlibCapture=1&title=Vision%20Paper&authors=Ada%20Lovelace&doi=10.1000%2Ftest&url=https%3A%2F%2Fpapers.example%2Fitem"), {
    title: "Vision Paper",
    authors: "Ada Lovelace",
    year: "",
    journal: "",
    doi: "10.1000/test",
    arxiv: "",
    url: "https://papers.example/item",
  });
  assert.equal(readBrowserCapture("?paperlibCapture=1&url=javascript%3Aalert(1)"), null);
  assert.equal(readBrowserCapture("?title=Not%20an%20extension%20capture"), null);
  assert.equal(captureClearedUrl({ pathname: "/", hash: "#library" }), "/#library");
});

test("online library search recognizes DOI URLs and arXiv identifiers", () => {
  assert.deepEqual(metadataQueryFromSearch("https://doi.org/10.1109/CVPR.2025.01234"), { doi: "10.1109/CVPR.2025.01234" });
  assert.deepEqual(metadataQueryFromSearch("doi: 10.1016/j.patcog.2025.111234"), { doi: "10.1016/j.patcog.2025.111234" });
  assert.deepEqual(metadataQueryFromSearch("arXiv:2501.01234v2"), { arxiv: "2501.01234" });
  assert.deepEqual(metadataQueryFromSearch("publisher-aware vision search"), { title: "publisher-aware vision search" });
});

test("paper sidebar links prefer DOI and fall back to the saved URL or arXiv", () => {
  assert.equal(paperLandingUrl({ url: "https://papers.example/item", doi: "10.5555/fallback" }), "https://doi.org/10.5555/fallback");
  assert.equal(paperLandingUrl({ doi: "doi:10.5555/example paper" }), "https://doi.org/10.5555/example%20paper");
  assert.equal(paperLandingUrl({ arxiv: "hep-th/9901001" }), "https://arxiv.org/abs/hep-th/9901001");
  assert.equal(paperLandingUrl({ url: "javascript:alert(1)" }), "");
  assert.equal(directPaperUrl({ title: "Attention Is All You Need" }), "");
  assert.equal(paperLandingUrl({ title: "Attention Is All You Need" }), "https://scholar.google.com/scholar?q=%22Attention%20Is%20All%20You%20Need%22");
  assert.equal(scholarTitleUrl(""), "");
  assert.equal(doiUrl("https://doi.org/10.1000/test"), "https://doi.org/10.1000/test");
  assert.equal(arxivUrl("https://arxiv.org/pdf/2401.12345.pdf"), "https://arxiv.org/abs/2401.12345");
  const published = { url: "https://openaccess.thecvf.com/content/CVPR2026/html/example.html", doi: "10.48550/arXiv.2501.01234", arxiv: "2501.01234" };
  assert.equal(officialPaperUrl(published), "https://openaccess.thecvf.com/content/CVPR2026/html/example.html");
  assert.equal(paperArxivUrl(published), "https://arxiv.org/abs/2501.01234");
  assert.equal(officialPaperUrl({ url: "https://arxiv.org/abs/2501.01234", doi: "10.48550/arXiv.2501.01234" }), "");
  assert.equal(paperArxivUrl({ url: "https://arxiv.org/pdf/2501.01234.pdf" }), "https://arxiv.org/abs/2501.01234");
});

test("arXiv papers are recognized even when older imports lack a dedicated identifier", () => {
  assert.equal(isArxivPaper({ arxiv: "2401.12345" }), true);
  assert.equal(isArxivPaper({ journal: "arXiv preprint arXiv:2209.14687" }), true);
  assert.equal(isArxivPaper({ doi: "10.48550/arXiv.2607.18237" }), true);
  assert.equal(isArxivPaper({ url: "https://arxiv.org/abs/2301.11699" }), true);
  assert.equal(isArxivPaper({ journal: "Nature Machine Intelligence" }), false);
});

test("collections use conventional venue abbreviations including WACV and workshops", () => {
  assert.equal(abbreviatedCollection({ journal: "Proceedings of the IEEE/CVF Winter Conference on Applications of Computer Vision" }).short, "WACV");
  assert.equal(abbreviatedCollection({ journal: "Proceedings of the IEEE/CVF Conference on Computer Vision and Pattern Recognition Workshops" }).short, "CVPRW");
  assert.equal(abbreviatedCollection({ journal: "International Conference on Computer Vision Workshops" }).short, "ICCVW");
  assert.equal(abbreviatedCollection({ journal: "European Conference on Computer Vision Workshops" }).short, "ECCVW");
  assert.equal(abbreviatedCollection({ journal: "Computer {Vision} and {Pattern} {Recognition}" }).short, "CVPR");
  assert.equal(abbreviatedCollection({ journal: "IEEE Transactions on Image Processing" }).short, "TIP");
  assert.equal(abbreviatedCollection({ journal: "ACM Transactions on Graphics" }).short, "TOG");
  assert.equal(abbreviatedCollection({ journal: "International Journal of Computer Vision" }).short, "IJCV");
  assert.equal(abbreviatedCollection({ journal: "Journal of Machine Learning Research" }).short, "JMLR");
  assert.equal(abbreviatedCollection({
    journal: "Lecture Notes in Computer Science",
    booktitle: "European Conference on Computer Vision",
    year: "2024",
  }).short, "ECCV");
  assert.equal(abbreviatedCollection({ journal: "Computer Vision – ECCV 2024" }).short, "ECCV");
  assert.equal(abbreviatedCollection({ journal: "Lecture Notes in Computer Science", series: "Computer Vision - ECCV 2024" }).short, "ECCV");
  assert.equal(abbreviatedCollection({ journal: "Lecture Notes in Computer Science" }).short, "Library");
  const publishedPreprint = abbreviatedCollection({
    arxiv: "2502.20272",
    type: "inproceedings",
    year: "2025",
    journal: "2025 IEEE/CVF Conference on Computer Vision and Pattern Recognition (CVPR)",
  });
  assert.equal(publishedPreprint.short, "CVPR");
  assert.deepEqual(publishedPreprint.properties.map(({ kind, short }) => ({ kind, short })), [
    { kind: "publication", short: "CVPR" },
    { kind: "preprint", short: "arXiv" },
  ]);
  assert.equal(abbreviatedCollection({ arxiv: "2311.14282", journal: "arXiv preprint arXiv:2311.14282" }).short, "arXiv");
  assert.equal(abbreviatedCollection({
    folders: ["Reading list"],
    journal: "Proceedings of the IEEE/CVF Winter Conference on Applications of Computer Vision",
  }).short, "WACV");
});

test("papers sort by modified, added, year, title, author, and private priority", () => {
  const papers = [
    { title: "Beta", authors: "Ada", year: "2022", priority: 1, journal: "WACV", folders: ["Vision"], slides: { name: "beta.pdf" }, createdAt: "2024-01-01T00:00:00Z", updatedAt: "2025-01-01T00:00:00Z" },
    { title: "Alpha", authors: "Zed", year: "2025", priority: 3, journal: "CVPR", folders: ["Enhancement"], createdAt: "2023-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" },
    { title: "Unknown", authors: "Mia", year: "", priority: 0, journal: "", folders: [], createdAt: "", updatedAt: "" },
  ];
  assert.equal(DEFAULT_PAPER_SORT, "added-desc");
  assert.deepEqual(sortPapers(papers).map(({ title }) => title), ["Beta", "Alpha", "Unknown"]);
  assert.deepEqual(sortPapers(papers, "modified-desc").map(({ title }) => title), ["Alpha", "Beta", "Unknown"]);
  assert.deepEqual(sortPapers(papers, "added-asc").map(({ title }) => title), ["Alpha", "Beta", "Unknown"]);
  assert.deepEqual(sortPapers(papers, "year-desc").map(({ title }) => title), ["Alpha", "Beta", "Unknown"]);
  assert.deepEqual(sortPapers(papers, "title-asc").map(({ title }) => title), ["Alpha", "Beta", "Unknown"]);
  assert.deepEqual(sortPapers(papers, "collection-asc").map(({ title }) => title), ["Alpha", "Unknown", "Beta"]);
  assert.deepEqual(sortPapers(papers, "collection-desc").map(({ title }) => title), ["Beta", "Unknown", "Alpha"]);
  assert.deepEqual(sortPapers(papers, "tags-asc").map(({ title }) => title), ["Alpha", "Beta", "Unknown"]);
  assert.deepEqual(sortPapers(papers, "tags-desc").map(({ title }) => title), ["Beta", "Alpha", "Unknown"]);
  assert.deepEqual(sortPapers(papers, "slides-desc").map(({ title }) => title), ["Beta", "Alpha", "Unknown"]);
  assert.deepEqual(sortPapers(papers, "slides-asc").map(({ title }) => title), ["Alpha", "Unknown", "Beta"]);
  assert.deepEqual(sortPapers(papers, "author-asc").map(({ title }) => title), ["Beta", "Unknown", "Alpha"]);
  assert.deepEqual(sortPapers(papers, "priority-desc").map(({ title }) => title), ["Alpha", "Beta", "Unknown"]);
  assert.deepEqual(sortPapers(papers, "priority-asc").map(({ title }) => title), ["Beta", "Alpha", "Unknown"]);
  assert.equal(validPaperSort("not-a-sort"), DEFAULT_PAPER_SORT);
  const firstHeaderClick = nextTableHeaderSort({}, "year", "added-desc");
  assert.deepEqual(firstHeaderClick, { sort: "year-desc", cycle: { field: "year", step: 1 } });
  const secondHeaderClick = nextTableHeaderSort(firstHeaderClick.cycle, "year", "added-desc");
  assert.deepEqual(secondHeaderClick, { sort: "year-asc", cycle: { field: "year", step: 2 } });
  assert.deepEqual(nextTableHeaderSort(secondHeaderClick.cycle, "year", "added-desc"), { sort: "added-desc", cycle: { field: "", step: 0 } });
  assert.deepEqual(papers.map(({ title }) => title), ["Beta", "Alpha", "Unknown"]);
});

test("password minimums keep Admin at 12 and managed accounts at 9", () => {
  assert.equal(ADMIN_PASSWORD_MIN_LENGTH, 12);
  assert.equal(ACCOUNT_PASSWORD_MIN_LENGTH, 9);
  assert.equal(passwordMinimumForRole("admin"), 12);
  assert.equal(passwordMinimumForRole("user"), 9);
  assert.equal(passwordMinimumForRole("visitor"), 9);
});

test("Users can bulk-star shared papers without edit ownership", () => {
  const owned = { permissions: { canEdit: true } };
  const shared = { permissions: { canEdit: false } };
  assert.deepEqual(bulkPaperPermissions("user", [owned, shared]), {
    canStar: true,
    canEdit: false,
    canDelete: false,
  });
  assert.equal(bulkPaperPermissions("admin", [shared]).canStar, true);
  assert.equal(bulkPaperPermissions("visitor", [owned]).canStar, false);
  assert.equal(bulkPaperPermissions("user", []).canStar, false);
});

test("account import parses CSV and JSON with explicit enabled values", () => {
  const csv = 'username,displayName,email,role,password,passwordHint,enabled\nalpha,"Alpha, Researcher",alpha@example.org,user,long-password-123,First advisor,true\nguest,Guest,,visitor,,,false\n';
  const accounts = parseAccountImport(csv, "accounts.csv");
  assert.equal(accounts[0].displayName, "Alpha, Researcher");
  assert.equal(accounts[0].email, "alpha@example.org");
  assert.equal(accounts[0].passwordHint, "First advisor");
  assert.equal(accounts[0].enabled, true);
  assert.equal(accounts[1].role, "visitor");
  assert.equal(accounts[1].enabled, false);
  const json = parseAccountImport('{"accounts":[{"username":"json-user","role":"user","password":"json-password-123","enabled":"no"}]}', "accounts.json");
  assert.equal(json[0].enabled, false);
  assert.match(accountImportCsvTemplate(), /^username,displayName,email,role,password,passwordHint,enabled/m);
  assert.match(accountImportCsvTemplate(), /replace-with-9-plus-characters/);
  assert.throws(() => parseAccountImport('username,role\n"broken,user', "broken.csv"), /unclosed quoted value/);
});
test("GitHub REST repository search builds public queries and maps safe results", async () => {
  const query = buildGithubRepositoryQuery('  RodNet: Visual "Pathway"  ');
  assert.match(query, /^"RodNet: Visual Pathway"/);
  assert.match(query, /in:name,description,readme/);
  assert.match(query, /is:public/);
  assert.match(query, /fork:false archived:false/);
  assert.equal(mapGithubRepository({ html_url: "https://github.com/acmlab/private", private: true }), null);

  let requestedUrl = "";
  let requestedOptions;
  const result = await searchGithubRepositories(
    { enabled: true, apiKey: "test-github-token" },
    { title: "Unique GitHub Search Regression 20260827" },
    {
      fetchImpl: async (url, options) => {
        requestedUrl = String(url);
        requestedOptions = options;
        return new Response(JSON.stringify({
          incomplete_results: false,
          items: [{
            html_url: "https://github.com/acmlab/paper-code.git?tab=readme",
            full_name: "acmlab/paper-code",
            description: "Official implementation",
            language: "Python",
            stargazers_count: 123,
            forks_count: 7,
            updated_at: "2026-08-01T00:00:00Z",
            topics: ["computer-vision"],
            private: false,
          }],
        }), { status: 200, headers: { "x-ratelimit-remaining": "29", "x-ratelimit-reset": "1800000000" } });
      },
    },
  );
  const url = new URL(requestedUrl);
  assert.equal(url.origin, "https://api.github.com");
  assert.equal(url.pathname, "/search/repositories");
  assert.equal(url.searchParams.get("per_page"), "10");
  assert.match(url.searchParams.get("q"), /is:public/);
  assert.equal(requestedOptions.headers.Authorization, "Bearer test-github-token");
  assert.deepEqual(result.repositories[0], {
    url: "https://github.com/acmlab/paper-code",
    fullName: "acmlab/paper-code",
    description: "Official implementation",
    language: "Python",
    stars: 123,
    forks: 7,
    updatedAt: "2026-08-01T00:00:00Z",
    topics: ["computer-vision"],
  });
  assert.equal(result.rateLimit.remaining, 29);

  await assert.rejects(
    searchGithubRepositories(
      { enabled: true },
      { title: "Unique GitHub Rate Limit Regression 20260827" },
      { fetchImpl: async () => new Response("{}", { status: 429, headers: { "retry-after": "30" } }) },
    ),
    /Try again in 30 seconds/,
  );
});

test("citation generator supports APA, MLA, Chicago, Harvard, Vancouver, and IEEE", () => {
  const paper = { title: "A Test Paper", authors: "Ada Lovelace and Alan Turing", year: "2026", journal: "Journal of Tests", volume: "12", number: "3", pages: "10-19", doi: "10.5555/test" };
  assert.deepEqual(CITATION_STYLES.map(({ id }) => id), ["apa", "mla", "chicago", "harvard", "vancouver", "ieee"]);
  for (const { id } of CITATION_STYLES) {
    const citation = formatCitation(paper, id);
    assert.match(citation, /A Test Paper/);
    assert.match(citation, /2026/);
    assert.match(citation, /10\.5555\/test/);
  }
  assert.match(formatCitation(paper, "apa"), /Lovelace, A\./);
  assert.match(formatCitation(paper, "vancouver"), /Lovelace A/);
});

test("login rejects incorrect passwords and creates a protected session", async () => {
  const rejected = await request("/api/session", { method: "POST", body: { password: "incorrect-password" } });
  assert.equal(rejected.status, 401);
  const accepted = await request("/api/session", { method: "POST", body: { password: "test-password-1234" } });
  assert.equal(accepted.status, 200);
  const acceptedPayload = await payload(accepted.clone());
  assert.equal(acceptedPayload.data.capabilities.pdfUpload, true);
  assert.equal(acceptedPayload.data.capabilities.slidesUpload, true);
  assert.equal(acceptedPayload.data.capabilities.pdfUploadMaxBytes, 10 * 1024 * 1024 - 1);
  cookie = accepted.headers.get("set-cookie").split(";")[0];
  const session = await request("/api/session");
  assert.equal(session.status, 200);
  assert.deepEqual((await payload(session)).data.identity, { accountId: "admin", username: "admin", displayName: "Admin", role: "admin" });
});

test("Admin controls password hints, which default off and never accept the password itself", async () => {
  assert.equal((await requestAs("", "/api/session/password-hint")).status, 401);
  const initialPolicy = await requestAs("", "/api/session/password-hint-policy");
  assert.deepEqual((await payload(initialPolicy)).data, { enabled: false });
  const disabledLookup = await requestAs("", "/api/session/password-hint", { method: "POST", body: { username: "admin" } });
  assert.equal(disabledLookup.status, 403);
  const disabledUpdate = await request("/api/settings/password-hint", { method: "PATCH", headers: { Origin: baseUrl }, body: { passwordHint: "not available" } });
  assert.equal(disabledUpdate.status, 403);
  const enabled = await request("/api/settings/password-hint-policy", { method: "PATCH", headers: { Origin: baseUrl }, body: { enabled: true } });
  assert.deepEqual((await payload(enabled)).data, { enabled: true });
  const missing = await requestAs("", "/api/session/password-hint", { method: "POST", body: { username: "unknown-user" } });
  assert.deepEqual((await payload(missing)).data, { hint: "" });
  const rejected = await request("/api/settings/password-hint", {
    method: "PATCH",
    headers: { Origin: baseUrl },
    body: { passwordHint: "test-password-1234" },
  });
  assert.equal(rejected.status, 400);
  const saved = await request("/api/settings/password-hint", {
    method: "PATCH",
    headers: { Origin: baseUrl },
    body: { passwordHint: "  lab phrase plus year  " },
  });
  assert.equal(saved.status, 200);
  assert.equal((await payload(saved)).data.passwordHint, "lab phrase plus year");
  assert.equal((await payload(await request("/api/settings"))).data.passwordHint, "lab phrase plus year");
  const shown = await requestAs("", "/api/session/password-hint", { method: "POST", body: { username: "ADMIN" } });
  assert.deepEqual((await payload(shown)).data, { hint: "lab phrase plus year" });
  await request("/api/settings/password-hint-policy", { method: "PATCH", headers: { Origin: baseUrl }, body: { enabled: false } });
  assert.equal((await requestAs("", "/api/session/password-hint", { method: "POST", body: { username: "admin" } })).status, 403);
  assert.equal((await payload(await request("/api/settings"))).data.passwordHint, "");
  await request("/api/settings/password-hint-policy", { method: "PATCH", headers: { Origin: baseUrl }, body: { enabled: true } });
  assert.equal((await payload(await request("/api/settings"))).data.passwordHint, "lab phrase plus year");
});

test("PDF uploads are disabled by default at session, collection, and attachment endpoints", async () => {
  const closedDataDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "paperlib-upload-closed-"));
  const closedApplication = await createPaperlibServer({
    dataDir: closedDataDirectory,
    pdfDir: path.join(closedDataDirectory, "papers"),
    host: "127.0.0.1",
    port: 0,
    password: "closed-upload-password",
    sessionSecret: "closed-upload-session-secret-that-is-long",
  });
  try {
    await new Promise((resolve) => closedApplication.server.listen(0, "127.0.0.1", resolve));
    const closedBaseUrl = `http://127.0.0.1:${closedApplication.server.address().port}`;
    const login = await fetch(`${closedBaseUrl}/api/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "closed-upload-password" }),
    });
    assert.equal(login.status, 200);
    const closedCapabilities = (await login.clone().json()).data.capabilities;
    assert.equal(closedCapabilities.pdfUpload, false);
    assert.equal(closedCapabilities.slidesUpload, false);
    const closedCookie = login.headers.get("set-cookie").split(";")[0];
    const paperResponse = await fetch(`${closedBaseUrl}/api/papers`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: closedCookie, Origin: closedBaseUrl },
      body: JSON.stringify({ title: "Upload-disabled paper" }),
    });
    const closedPaperId = (await paperResponse.json()).data.id;
    const uploadHeaders = { "Content-Type": "application/pdf", "X-File-Name": "closed.pdf", Cookie: closedCookie, Origin: closedBaseUrl };
    const collectionUpload = await fetch(`${closedBaseUrl}/api/papers/upload`, {
      method: "POST",
      headers: uploadHeaders,
      body: Buffer.from("%PDF-1.4\n%%EOF\n"),
    });
    assert.equal(collectionUpload.status, 403);
    assert.equal((await collectionUpload.json()).error.code, "PDF_UPLOAD_DISABLED");
    const attachmentUpload = await fetch(`${closedBaseUrl}/api/papers/${closedPaperId}/pdf`, {
      method: "PUT",
      headers: uploadHeaders,
      body: Buffer.from("%PDF-1.4\n%%EOF\n"),
    });
    assert.equal(attachmentUpload.status, 403);
    assert.equal((await attachmentUpload.json()).error.code, "PDF_UPLOAD_DISABLED");
    const slidesUpload = await fetch(`${closedBaseUrl}/api/papers/${closedPaperId}/slides`, {
      method: "PUT",
      headers: uploadHeaders,
      body: Buffer.from("%PDF-1.4\n%%EOF\n"),
    });
    assert.equal(slidesUpload.status, 403);
    assert.equal((await slidesUpload.json()).error.code, "PDF_UPLOAD_DISABLED");
  } finally {
    if (closedApplication.server.listening) await new Promise((resolve) => closedApplication.server.close(resolve));
    await fs.rm(closedDataDirectory, { recursive: true, force: true });
  }
});

test("title-only papers with punctuation can always be added", async () => {
  const title = "RodNet: Visual Pathway-Inspired Adaptive Sparse Network for Efficient Low-Light Image Enhancement";
  const created = await request("/api/papers", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { title },
  });
  assert.equal(created.status, 201);
  const paper = (await payload(created)).data;
  assert.equal(paper.title, title);
  assert.equal(paper.authors, "");
  assert.equal(paper.year, "");
  await request(`/api/papers/${paper.id}`, { method: "DELETE", headers: { Origin: baseUrl } });
});

test("adding a duplicate asks for create or replace and normalizes identifiers and titles", async () => {
  const originalResponse = await request("/api/papers", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { title: "Duplicate Detection Study", authors: "Original Author", year: "2025", doi: "10.9999/Duplicate", folders: ["Keep Me"], rating: 4, flagged: true, note: "Keep this note" },
  });
  assert.equal(originalResponse.status, 201);
  const original = (await payload(originalResponse)).data;

  const preflight = await request("/api/papers/duplicate-check", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { title: "Another title", doi: "https://doi.org/10.9999/duplicate" },
  });
  assert.equal(preflight.status, 200);
  const preflightResult = (await payload(preflight)).data;
  assert.equal(preflightResult.exists, true);
  assert.equal(preflightResult.matchedBy, "DOI");
  assert.equal(preflightResult.duplicate.id, original.id);
  const excludedPreflight = await request("/api/papers/duplicate-check", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { doi: "10.9999/duplicate", excludeId: original.id },
  });
  assert.deepEqual((await payload(excludedPreflight)).data, { exists: false, matchedBy: "", duplicate: null });

  const conflict = await request("/api/papers", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { title: "Another title", doi: "https://doi.org/10.9999/duplicate" },
  });
  assert.equal(conflict.status, 409);
  const conflictError = (await payload(conflict)).error;
  assert.equal(conflictError.code, "DUPLICATE_PAPER");
  assert.equal(conflictError.details.matchedBy, "DOI");
  assert.equal(conflictError.details.duplicate.id, original.id);

  const createdResponse = await request("/api/papers", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { title: "Duplicate Detection Study", doi: "10.9999/duplicate", _duplicateAction: "create" },
  });
  assert.equal(createdResponse.status, 201);
  const created = (await payload(createdResponse)).data;
  assert.notEqual(created.id, original.id);

  const titleConflict = await request("/api/papers", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { title: "Duplicate: Detection Study", authors: "Replacement Author", year: "2026" },
  });
  assert.equal(titleConflict.status, 409);
  assert.equal((await payload(titleConflict)).error.details.matchedBy, "title");

  const replacedResponse = await request("/api/papers", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { title: "Duplicate: Detection Study", authors: "Replacement Author", year: "2026", doi: "", folders: [], rating: 0, flagged: false, note: "", _duplicateAction: "replace" },
  });
  assert.equal(replacedResponse.status, 200);
  const replaced = (await payload(replacedResponse)).data;
  assert.equal(replaced.id, original.id);
  assert.equal(replaced.authors, "Replacement Author");
  assert.equal(replaced.doi, "10.9999/Duplicate");
  assert.deepEqual(replaced.folders, ["Keep Me"]);
  assert.equal(replaced.rating, 4);
  assert.equal(replaced.flagged, true);
  assert.equal(replaced.note, "Keep this note");

  await request(`/api/papers/${created.id}`, { method: "DELETE", headers: { Origin: baseUrl } });
  await request(`/api/papers/${original.id}`, { method: "DELETE", headers: { Origin: baseUrl } });
  await request("/api/folders", { method: "DELETE", headers: { Origin: baseUrl }, body: { name: "Keep Me" } });
});

test("plugin settings are private, validated, and enforced", async () => {
  const settingsResponse = await request("/api/settings");
  assert.equal(settingsResponse.status, 200);
  const settings = (await payload(settingsResponse)).data;
  assert.equal(settings.plugins.find((plugin) => plugin.id === "crossref").enabled, true);
  assert.equal(settings.plugins.find((plugin) => plugin.id === "semanticScholar").apiKeyConfigured, false);
  assert.equal(settings.plugins.find((plugin) => plugin.id === "openAlex").apiKeyConfigured, false);
  assert.equal(settings.plugins.find((plugin) => plugin.id === "github").apiKeyConfigured, false);
  assert.equal(settings.plugins.find((plugin) => plugin.id === "dblp").enabled, true);
  assert.equal(settings.plugins.find((plugin) => plugin.id === "arxiv").enabled, true);
  assert.equal(settings.plugins.find((plugin) => plugin.id === "googleScholar").enabled, true);

  const invalidEmail = await request("/api/settings/plugins/crossref", {
    method: "PATCH",
    headers: { Origin: baseUrl },
    body: { email: "not-an-email" },
  });
  assert.equal(invalidEmail.status, 400);

  const disabled = await request("/api/settings/plugins/crossref", {
    method: "PATCH",
    headers: { Origin: baseUrl },
    body: { enabled: false, email: "owner@example.org" },
  });
  assert.equal((await payload(disabled)).data.enabled, false);
  const blockedLookup = await request("/api/plugins/crossref/lookup", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { doi: "10.1000/example" },
  });
  assert.equal(blockedLookup.status, 400);

  await request("/api/settings/plugins/crossref", {
    method: "PATCH",
    headers: { Origin: baseUrl },
    body: { enabled: true },
  });
  const keyed = await request("/api/settings/plugins/semanticScholar", {
    method: "PATCH",
    headers: { Origin: baseUrl },
    body: { enabled: true, apiKey: "server-only-secret-key" },
  });
  const publicPlugin = (await payload(keyed)).data;
  assert.equal(publicPlugin.apiKeyConfigured, true);
  assert.equal(Object.hasOwn(publicPlugin, "apiKey"), false);
  const openAlexKeyed = await request("/api/settings/plugins/openAlex", {
    method: "PATCH",
    headers: { Origin: baseUrl },
    body: { enabled: true, apiKey: "openalex-server-only-key" },
  });
  const publicOpenAlex = (await payload(openAlexKeyed)).data;
  assert.equal(publicOpenAlex.apiKeyConfigured, true);
  assert.equal(Object.hasOwn(publicOpenAlex, "apiKey"), false);
  assert.doesNotMatch(JSON.stringify((await payload(await request("/api/settings"))).data), /openalex-server-only-key/);
  const githubKeyed = await request("/api/settings/plugins/github", {
    method: "PATCH",
    headers: { Origin: baseUrl },
    body: { enabled: true, apiKey: "github-server-only-token" },
  });
  const publicGithub = (await payload(githubKeyed)).data;
  assert.equal(publicGithub.apiKeyConfigured, true);
  assert.equal(Object.hasOwn(publicGithub, "apiKey"), false);
  const currentSettingsJson = JSON.stringify((await payload(await request("/api/settings"))).data);
  assert.doesNotMatch(currentSettingsJson, /github-server-only-token|openalex-server-only-key/);
  const githubLookup = await request("/api/plugins/github/lookup", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { title: "Attention Is All You Need" },
  });
  assert.equal(githubLookup.status, 200);
  assert.equal((await payload(githubLookup)).data.repositories[0].url, "https://github.com/acmlab/attention-code");
  assert.equal((await fs.stat(path.join(dataDirectory, "settings.json"))).mode & 0o777, 0o600);

  const scholar = await request("/api/plugins/googleScholar/lookup", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { title: "Attention Is All You Need" },
  });
  const scholarResult = (await payload(scholar)).data;
  assert.equal(scholarResult.candidates.length, 0);
  assert.match(scholarResult.externalUrl, /^https:\/\/scholar\.google\.com\/scholar\?q=/);
});

test("a public paper link can fill a metadata-only record", async () => {
  const scraped = await request("/api/papers/scrape", { method: "POST", headers: { Origin: baseUrl }, body: { url: "https://papers.example/article" } });
  assert.equal((await payload(scraped)).data.candidate.title, "Scraped Test Paper");

  const arxiv = await request("/api/papers/scrape", { method: "POST", headers: { Origin: baseUrl }, body: { url: "https://arxiv.org/pdf/2401.12345.pdf" } });
  const candidate = (await payload(arxiv)).data.candidate;
  assert.equal(candidate.title, "arXiv Test Paper");
  assert.equal(candidate.arxiv, "2401.12345");
});

test("paper CRUD, filtering, and input normalization work", async () => {
  const created = await request("/api/papers", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: {
      title: "  Attention Is All You Need  ",
      authors: "Ashish Vaswani and Noam Shazeer",
      year: "2017",
      tags: ["transformers", "transformers"],
      folders: ["Foundations"],
      rating: 9,
      url: "https://papers.example/attention",
      titleAbbr: "  Attention  ",
      githubUrls: [
        "https://github.com/paperlib/attention.git",
        "https://github.com/paperlib/attention?tab=readme",
        "https://github.com/features/actions",
        "javascript:alert(1)",
      ],
    },
  });
  assert.equal(created.status, 201);
  const paper = (await payload(created)).data;
  paperId = paper.id;
  assert.equal(paper.title, "Attention Is All You Need");
  assert.deepEqual(paper.tags, []);
  assert.ok(paper.folders.includes("transformers"));
  assert.equal(paper.rating, 5);
  assert.equal(paper.priority, 0);
  assert.equal(Object.hasOwn(paper, "priorityByOwner"), false);
  assert.equal(paper.url, "https://papers.example/attention");
  assert.equal(paper.titleAbbr, "Attention");
  assert.equal(paper.permissions.canEditTitleAbbr, true);

  assert.deepEqual(paper.githubUrls, ["https://github.com/paperlib/attention"]);
  const searched = await request("/api/papers?search=vaswani&tag=transformers");
  assert.equal((await payload(searched)).data.length, 1);
  assert.equal((await payload(await request("/api/papers?search=paperlib%20attention"))).data.length, 1);
  const indexStatus = (await payload(await request("/api/index/status"))).data;
  assert.equal(indexStatus.metadata.documentCount, 1);

  const updated = await request(`/api/papers/${paperId}`, {
    method: "PATCH",
    headers: { Origin: baseUrl },
    body: { flagged: true, note: "Read the architecture section again.", url: "javascript:alert(1)" },
  });
  assert.equal((await payload(updated)).data.flagged, true);
  assert.equal((await payload(await request("/api/papers?search=architecture"))).data.length, 1);
  assert.equal((await payload(await request(`/api/papers/${paperId}`))).data.url, "");
  const starred = await request("/api/papers?flagged=true");
  assert.equal((await payload(starred)).data.length, 1);
});

test("public tags are assignment-backed and disappear when their last paper is removed", async () => {
  const initial = (await payload(await request("/api/folders"))).data;
  assert.deepEqual(initial, ["Foundations", "transformers"]);
  const emptyCreate = await request("/api/folders", { method: "POST", headers: { Origin: baseUrl }, body: { name: "Empty tag" } });
  assert.equal(emptyCreate.status, 400);
  assert.equal((await payload(emptyCreate)).error.code, "PUBLIC_TAG_PAPER_REQUIRED");

  const created = await request("/api/folders", { method: "POST", headers: { Origin: baseUrl }, body: { name: "Inbox", paperId } });
  assert.equal(created.status, 201);
  const abbreviation = await request("/api/folders/abbreviations", { method: "PATCH", headers: { Origin: baseUrl }, body: { name: "Inbox", abbreviation: "IN" } });
  assert.deepEqual((await payload(abbreviation)).data, { name: "Inbox", abbreviation: "IN" });
  assert.deepEqual((await payload(await request("/api/folders/abbreviations"))).data, { Inbox: "IN" });
  const oversizedAbbreviation = await request("/api/folders/abbreviations", { method: "PATCH", headers: { Origin: baseUrl }, body: { name: "Inbox", abbreviation: "x".repeat(25) } });
  assert.equal(oversizedAbbreviation.status, 400);
  const renamed = await request("/api/folders", { method: "PATCH", headers: { Origin: baseUrl }, body: { name: "Inbox", newName: "To read" } });
  assert.equal(renamed.status, 200);
  assert.deepEqual((await payload(await request("/api/folders/abbreviations"))).data, { "To read": "IN" });
  assert.deepEqual(new Set((await payload(await request("/api/folders"))).data), new Set(["Foundations", "To read", "transformers"]));

  const unassigned = await request(`/api/papers/${paperId}`, {
    method: "PATCH",
    headers: { Origin: baseUrl },
    body: { folders: ["transformers", "To read"] },
  });
  assert.equal(unassigned.status, 200);
  assert.deepEqual((await payload(await request("/api/folders"))).data, ["To read", "transformers"]);

  const removed = await request("/api/folders", { method: "DELETE", headers: { Origin: baseUrl }, body: { name: "To read" } });
  assert.equal(removed.status, 200);
  assert.deepEqual((await payload(await request(`/api/papers/${paperId}`))).data.folders, ["transformers"]);
  assert.deepEqual((await payload(await request("/api/folders/abbreviations"))).data, {});

  const temporary = (await payload(await request("/api/papers", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { title: "Public tag deletion cleanup", folders: ["Delete with paper"] },
  }))).data;
  assert.ok((await payload(await request("/api/folders"))).data.includes("Delete with paper"));
  await request("/api/folders/abbreviations", { method: "PATCH", headers: { Origin: baseUrl }, body: { name: "Delete with paper", abbreviation: "DWP" } });
  await request(`/api/papers/${temporary.id}`, { method: "DELETE", headers: { Origin: baseUrl } });
  assert.ok(!(await payload(await request("/api/folders"))).data.includes("Delete with paper"));
  assert.equal(Object.hasOwn((await payload(await request("/api/folders/abbreviations"))).data, "Delete with paper"), false);

  const imported = await request("/api/import/json", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { folders: ["Orphan import tag"], papers: [{ title: "Assignment-backed import", authors: "Import Author", year: "2026", folders: ["Assigned import tag"] }] },
  });
  assert.equal(imported.status, 200);
  const foldersAfterImport = (await payload(await request("/api/folders"))).data;
  assert.ok(foldersAfterImport.includes("Assigned import tag"));
  assert.ok(!foldersAfterImport.includes("Orphan import tag"));
  const importedPaper = (await payload(await request("/api/papers?search=Assignment-backed%20import"))).data[0];
  await request(`/api/papers/${importedPaper.id}`, { method: "DELETE", headers: { Origin: baseUrl } });
  assert.ok(!(await payload(await request("/api/folders"))).data.includes("Assigned import tag"));
  assert.ok(application.store.get(paperId));
  const lastingAbbreviation = await request("/api/folders/abbreviations", { method: "PATCH", headers: { Origin: baseUrl }, body: { name: "transformers", abbreviation: "TR" } });
  assert.equal(lastingAbbreviation.status, 200);
});

test("Admin imports accounts atomically and performs bulk account actions", async () => {
  const imported = await request("/api/settings/accounts/import", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: {
      accounts: [
        { username: "bulk-user", displayName: "Bulk User", role: "user", password: "bulk-user-password-123", enabled: true },
        { username: "bulk-visitor", displayName: "Bulk Visitor", role: "visitor", password: "", enabled: true },
      ],
    },
  });
  assert.equal(imported.status, 201);
  const importedData = (await payload(imported)).data;
  assert.equal(importedData.created, 2);
  assert.ok(importedData.accounts.every((account) => !Object.hasOwn(account, "passwordHash")));
  const importedIds = importedData.accounts.map(({ id }) => id);
  const settingsFile = await fs.readFile(path.join(dataDirectory, "settings.json"), "utf8");
  assert.doesNotMatch(settingsFile, /bulk-user-password-123/);

  const rejectedBatch = await request("/api/settings/accounts/import", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: {
      accounts: [
        { username: "must-not-exist", role: "user", password: "atomic-password-123" },
        { username: "bulk-user", role: "user", password: "duplicate-password-123" },
      ],
    },
  });
  assert.equal(rejectedBatch.status, 409);
  const afterRejected = (await payload(await request("/api/settings"))).data.accounts;
  assert.equal(afterRejected.some((account) => account.username === "must-not-exist"), false);

  const userLogin = await requestAs("", "/api/session", { method: "POST", body: { username: "bulk-user", password: "bulk-user-password-123" } });
  const visitorLogin = await requestAs("", "/api/session", { method: "POST", body: { username: "bulk-visitor", password: "" } });
  assert.equal(userLogin.status, 200);
  assert.equal(visitorLogin.status, 200);
  const userSession = userLogin.headers.get("set-cookie").split(";")[0];
  const visitorSession = visitorLogin.headers.get("set-cookie").split(";")[0];
  assert.equal((await requestAs(userSession, "/api/settings/accounts/import", { method: "POST", headers: { Origin: baseUrl }, body: { accounts: [] } })).status, 403);
  assert.equal((await requestAs(visitorSession, "/api/settings/accounts/bulk", { method: "POST", headers: { Origin: baseUrl }, body: { ids: importedIds, action: "disable" } })).status, 403);

  const disabled = await request("/api/settings/accounts/bulk", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { ids: importedIds, action: "disable" },
  });
  assert.equal((await payload(disabled)).data.updated, 2);
  assert.equal((await requestAs("", "/api/session", { method: "POST", body: { username: "bulk-user", password: "bulk-user-password-123" } })).status, 401);

  await request("/api/settings/accounts/bulk", { method: "POST", headers: { Origin: baseUrl }, body: { ids: importedIds, action: "enable" } });
  const weakReset = await request("/api/settings/accounts/bulk", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { ids: importedIds, action: "reset-password", password: "short888" },
  });
  assert.equal(weakReset.status, 400);
  const reset = await request("/api/settings/accounts/bulk", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { ids: importedIds, action: "reset-password", password: "shared123" },
  });
  assert.equal((await payload(reset)).data.updated, 2);
  assert.equal((await requestAs("", "/api/session", { method: "POST", body: { username: "bulk-user", password: "shared123" } })).status, 200);
  assert.equal((await requestAs("", "/api/session", { method: "POST", body: { username: "bulk-visitor", password: "shared123" } })).status, 200);

  const deleted = await request("/api/settings/accounts/bulk", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { ids: importedIds, action: "delete" },
  });
  assert.equal((await payload(deleted)).data.updated, 2);
  assert.equal((await payload(await request("/api/settings"))).data.accounts.some((account) => importedIds.includes(account.id)), false);
});

test("signup approval grants bounded Editor access and pending Visitor sessions leak no permissions", async () => {
  const initialPolicy = await requestAs("", "/api/signup");
  assert.equal(initialPolicy.status, 200);
  assert.equal((await payload(initialPolicy)).data.inviteOnly, true);

  const uninvited = await requestAs("", "/api/signup", {
    method: "POST",
    headers: { Origin: baseUrl, "CF-Connecting-IP": "203.0.113.10" },
    body: { username: "uninvited-applicant", password: "candidate-pass-123", confirmPassword: "candidate-pass-123" },
  });
  assert.equal(uninvited.status, 403);
  assert.equal(application.settingsStore.accountByUsername("uninvited-applicant"), null);

  // Applications submitted before sign-up became invitation only stay in the queue until Admin resolves them.
  await application.settingsStore.createSignupApplication({ username: "paper-curator", displayName: "Paper Curator", email: "curator@example.org", password: "candidate-pass-123", passwordHint: "Conference room phrase" });
  await application.settingsStore.createSignupApplication({ username: "rejected-applicant", password: "rejected-pass-123" });
  assert.equal((await requestAs("", "/api/session", { method: "POST", body: { username: "paper-curator", password: "candidate-pass-123" } })).status, 401);

  const adminSettingsBefore = (await payload(await request("/api/settings"))).data;
  assert.equal(adminSettingsBefore.accounts.some((account) => account.username === "paper-curator"), false);
  const settingsFile = await fs.readFile(path.join(dataDirectory, "settings.json"), "utf8");
  assert.doesNotMatch(settingsFile, /candidate-pass-123|rejected-pass-123/);

  let signupAdmin = (await payload(await request("/api/admin/signup"))).data;
  assert.equal(signupAdmin.applications.length, 2);
  const curatorApplication = signupAdmin.applications.find((application) => application.username === "paper-curator");
  const rejectedApplication = signupAdmin.applications.find((application) => application.username === "rejected-applicant");
  assert.ok(curatorApplication);
  assert.equal(curatorApplication.email, "curator@example.org");
  assert.equal(curatorApplication.passwordHint, "Conference room phrase");
  assert.ok(rejectedApplication);
  assert.equal(Object.hasOwn(curatorApplication, "passwordHash"), false);
  assert.equal((await request("/api/admin/signup/" + rejectedApplication.id, { method: "DELETE", headers: { Origin: baseUrl } })).status, 200);

  const enabledPolicy = await request("/api/admin/signup", {
    method: "PATCH",
    headers: { Origin: baseUrl },
    body: { pendingVisitorAccess: true },
  });
  assert.equal((await payload(enabledPolicy)).data.pendingVisitorAccess, true);
  const pendingHint = await requestAs("", "/api/session/password-hint", { method: "POST", body: { username: "paper-curator" } });
  assert.equal((await payload(pendingHint)).data.hint, "Conference room phrase");
  const pendingLogin = await requestAs("", "/api/session", { method: "POST", body: { username: "paper-curator", password: "candidate-pass-123" } });
  assert.equal(pendingLogin.status, 200);
  let pendingVisitorSession = pendingLogin.headers.get("set-cookie").split(";")[0];
  const pendingLoginData = (await payload(pendingLogin)).data;
  assert.equal(pendingLoginData.identity.role, "visitor");
  assert.equal(pendingLoginData.capabilities.profileEdit, false);

  const visitorSettingsResponse = await requestAs(pendingVisitorSession, "/api/settings");
  assert.equal(visitorSettingsResponse.status, 200);
  const visitorSettings = (await payload(visitorSettingsResponse)).data;
  assert.equal(Object.hasOwn(visitorSettings, "accounts"), false);
  assert.doesNotMatch(JSON.stringify(visitorSettings), /server-only|github-server-only-token|openalex-server-only-key/);
  const restrictedSlides = { name: "restricted-slides.pdf", storedName: paperId + "--slides--restricted-slides.pdf", size: 321, uploadedAt: new Date().toISOString() };
  application.store.get(paperId).slides = restrictedSlides;
  await application.store.persist();
  const adminPaperWithSlides = (await payload(await request("/api/papers/" + paperId))).data;
  assert.equal(adminPaperWithSlides.slides.name, "restricted-slides.pdf");
  const visitorPapers = (await payload(await requestAs(pendingVisitorSession, "/api/papers"))).data;
  assert.ok(visitorPapers.every((paper) => paper.privateTags.length === 0 && paper.priority === 0 && paper.permissions.canEdit === false && paper.permissions.canDelete === false));
  assert.ok(visitorPapers.every((paper) => paper.owner.id === "" && paper.owner.name === "Contributor"));
  assert.ok(visitorPapers.every((paper) => !Object.hasOwn(paper, "slides")));
  delete application.store.get(paperId).slides;
  await application.store.persist();

  const forbiddenVisitorRequests = [
    ["/api/admin/signup", { method: "GET" }],
    ["/api/settings/profile", { method: "PATCH", body: { displayName: "Not approved" } }],
    ["/api/admin/users/status", { method: "GET" }],
    ["/api/admin/backup", { method: "GET" }],
    ["/api/export/json", { method: "GET" }],
    ["/api/papers", { method: "POST", body: { title: "Visitor injection" } }],
    [`/api/papers/${paperId}`, { method: "PATCH", body: { title: "Visitor overwrite" } }],
    [`/api/papers/${paperId}`, { method: "DELETE" }],
    [`/api/papers/${paperId}/title-abbreviation`, { method: "PATCH", body: { titleAbbr: "LEAK" } }],
    [`/api/papers/${paperId}/star`, { method: "PATCH", body: { flagged: true } }],
    [`/api/papers/${paperId}/priority`, { method: "PATCH", body: { level: 3 } }],
    [`/api/papers/${paperId}/private-tags`, { method: "PATCH", body: { tags: ["leak"] } }],
    [`/api/papers/${paperId}/slides`, { method: "GET" }],
    [`/api/papers/${paperId}/assistant`, { method: "GET" }],
    ["/api/papers/scrape", { method: "POST", body: { url: "https://example.com/paper" } }],
    ["/api/plugins/github/lookup", { method: "POST", body: { title: "Visitor online search" } }],
    ["/api/folders", { method: "POST", body: { name: "Visitor public tag" } }],
    ["/api/private-tags", { method: "POST", body: { name: "Visitor private tag" } }],
    ["/api/shared-tags", { method: "GET" }],
    ["/api/shared-tags/recipients", { method: "GET" }],
    ["/api/shared-tags", { method: "POST", body: { name: "Visitor shared tag" } }],
    ["/api/import/json", { method: "POST", body: { papers: [{ title: "Visitor import" }] } }],
    ["/api/settings/password", { method: "PATCH", body: {} }],
    ["/api/settings/password-hint-policy", { method: "PATCH", body: { enabled: false } }],
    ["/api/settings/plugins/github", { method: "PATCH", body: { enabled: false } }],
    ["/api/settings/accounts", { method: "POST", body: { username: "visitor-created", role: "visitor" } }],
    ["/api/admin/restore", { method: "POST", body: {} }],
    ["/api/feedback", { method: "POST", body: { message: "Visitor feedback" } }],
  ];
  for (const [url, options] of forbiddenVisitorRequests) {
    const response = await requestAs(pendingVisitorSession, url, {
      ...options,
      headers: ["GET", undefined].includes(options.method) ? {} : { Origin: baseUrl },
    });
    assert.equal(response.status, 403, `Visitor must be forbidden from ${options.method} ${url}`);
  }
  assert.equal((await requestAs(pendingVisitorSession, "/api/export/bibtex")).status, 200);

  const visitorLogout = await requestAs(pendingVisitorSession, "/api/session", { method: "DELETE", headers: { Origin: baseUrl } });
  assert.equal(visitorLogout.status, 200);
  assert.equal((await requestAs(pendingVisitorSession, "/api/session")).status, 401);
  const reloggedPending = await requestAs("", "/api/session", { method: "POST", body: { username: "paper-curator", password: "candidate-pass-123" } });
  assert.equal(reloggedPending.status, 200);
  pendingVisitorSession = reloggedPending.headers.get("set-cookie").split(";")[0];

  await request("/api/admin/signup", { method: "PATCH", headers: { Origin: baseUrl }, body: { pendingVisitorAccess: false } });
  assert.equal((await requestAs(pendingVisitorSession, "/api/session")).status, 401);
  await request("/api/admin/signup", { method: "PATCH", headers: { Origin: baseUrl }, body: { pendingVisitorAccess: true } });
  const secondPendingLogin = await requestAs("", "/api/session", { method: "POST", body: { username: "paper-curator", password: "candidate-pass-123" } });
  const secondPendingSession = secondPendingLogin.headers.get("set-cookie").split(";")[0];

  const approved = await request("/api/admin/signup/" + curatorApplication.id, {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { role: "editor" },
  });
  assert.equal(approved.status, 200);
  assert.equal((await payload(approved)).data.role, "editor");
  assert.equal((await requestAs(secondPendingSession, "/api/session")).status, 401);

  const editorLogin = await requestAs("", "/api/session", { method: "POST", body: { username: "paper-curator", password: "candidate-pass-123" } });
  assert.equal(editorLogin.status, 200);
  const editorSession = editorLogin.headers.get("set-cookie").split(";")[0];
  const editorLoginData = (await payload(editorLogin)).data;
  assert.equal(editorLoginData.identity.role, "editor");
  assert.equal(editorLoginData.capabilities.pdfUpload, false);
  assert.equal(editorLoginData.capabilities.slidesUpload, true);
  const editorHintUpdate = await requestAs(editorSession, "/api/settings/password-hint", { method: "PATCH", headers: { Origin: baseUrl }, body: { passwordHint: "Updated editor reminder" } });
  assert.equal((await payload(editorHintUpdate)).data.passwordHint, "Updated editor reminder");

  const originalPaper = (await payload(await request(`/api/papers/${paperId}`))).data;
  const editorPaper = (await payload(await requestAs(editorSession, `/api/papers/${paperId}`))).data;
  assert.equal(editorPaper.permissions.canEdit, true);
  assert.equal(editorPaper.permissions.canDelete, false);
  const editorSlides = Buffer.from("%PDF-1.4\nEditor slides\n%%EOF\n");
  const editorSlideUpload = await requestAs(editorSession, `/api/papers/${paperId}/slides`, {
    method: "PUT",
    headers: { "Content-Type": "application/pdf", "X-File-Name": "editor-slides.pdf", Origin: baseUrl },
    body: editorSlides,
  });
  assert.equal(editorSlideUpload.status, 200);
  assert.equal((await payload(editorSlideUpload)).data.slides.name, "editor-slides.pdf");
  assert.equal((await requestAs(editorSession, `/api/papers/${paperId}/slides`)).status, 200);
  assert.equal((await requestAs(editorSession, `/api/papers/${paperId}/pdf`, {
    method: "PUT",
    headers: { "Content-Type": "application/pdf", "X-File-Name": "editor-paper.pdf", Origin: baseUrl },
    body: editorSlides,
  })).status, 403);
  assert.equal((await requestAs(editorSession, `/api/papers/${paperId}/slides`, { method: "DELETE", headers: { Origin: baseUrl } })).status, 200);
  assert.equal((await requestAs(editorSession, "/api/folders", { method: "POST", headers: { Origin: baseUrl }, body: { name: "Editor Queue", paperId } })).status, 201);
  assert.equal((await requestAs(editorSession, "/api/folders", { method: "PATCH", headers: { Origin: baseUrl }, body: { name: "Editor Queue", newName: "Editor Shared" } })).status, 200);
  const editorTagAbbreviation = await requestAs(editorSession, "/api/folders/abbreviations", { method: "PATCH", headers: { Origin: baseUrl }, body: { name: "Editor Shared", abbreviation: "ES" } });
  assert.equal(editorTagAbbreviation.status, 200);
  assert.equal((await payload(editorTagAbbreviation)).data.abbreviation, "ES");
  const editorPreflight = await requestAs(editorSession, "/api/papers/duplicate-check", { method: "POST", headers: { Origin: baseUrl }, body: { title: originalPaper.title } });
  assert.equal((await payload(editorPreflight)).data.duplicate.id, paperId);
  const editorUpdate = await requestAs(editorSession, `/api/papers/${paperId}`, {
    method: "PATCH",
    headers: { Origin: baseUrl },
    body: { note: "Editor reviewed", folders: [...originalPaper.folders, "Editor Shared"] },
  });
  assert.equal(editorUpdate.status, 200);
  assert.equal((await payload(editorUpdate)).data.note, "Editor reviewed");
  assert.equal((await requestAs(editorSession, `/api/papers/${paperId}`, { method: "DELETE", headers: { Origin: baseUrl } })).status, 403);
  assert.equal((await requestAs(editorSession, "/api/folders", { method: "DELETE", headers: { Origin: baseUrl }, body: { name: "Editor Shared" } })).status, 200);

  const editorOwnedResponse = await requestAs(editorSession, "/api/papers", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { title: "Editor owned paper", authors: "Editor Author", year: "2026" },
  });
  assert.equal(editorOwnedResponse.status, 201);
  const editorOwned = (await payload(editorOwnedResponse)).data;
  assert.equal(editorOwned.permissions.canDelete, true);
  assert.equal((await requestAs(editorSession, `/api/papers/${editorOwned.id}`, { method: "DELETE", headers: { Origin: baseUrl } })).status, 200);

  const forbiddenEditorRequests = [
    ["/api/admin/users/status", { method: "GET" }],
    ["/api/admin/signup", { method: "GET" }],
    ["/api/admin/backup", { method: "GET" }],
    ["/api/export/json", { method: "GET" }],
    [`/api/papers/${paperId}/assistant`, { method: "GET" }],
    ["/api/settings/plugins/github", { method: "PATCH", body: { enabled: false } }],
    ["/api/settings/accounts", { method: "POST", body: { username: "editor-created", role: "visitor" } }],
  ];
  for (const [url, options] of forbiddenEditorRequests) {
    const response = await requestAs(editorSession, url, {
      ...options,
      headers: options.method === "GET" ? {} : { Origin: baseUrl },
    });
    assert.equal(response.status, 403, `Editor must be forbidden from ${options.method} ${url}`);
  }
  const editorSettings = (await payload(await requestAs(editorSession, "/api/settings"))).data;
  assert.equal(Object.hasOwn(editorSettings, "accounts"), false);

  const emptyFeedback = await requestAs(editorSession, "/api/feedback", { method: "POST", headers: { Origin: baseUrl }, body: { message: "   " } });
  assert.equal(emptyFeedback.status, 400);
  const oversizedFeedback = await requestAs(editorSession, "/api/feedback", { method: "POST", headers: { Origin: baseUrl }, body: { message: "x".repeat(1_001) } });
  assert.equal(oversizedFeedback.status, 400);
  const submittedFeedback = await requestAs(editorSession, "/api/feedback", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { message: "Please improve the slide filters." },
  });
  assert.equal(submittedFeedback.status, 201);
  const feedbackItem = (await payload(submittedFeedback)).data;
  assert.equal(feedbackItem.author, "Paper Curator");
  assert.equal(feedbackItem.role, "editor");
  assert.equal((await requestAs(editorSession, "/api/admin/feedback")).status, 403);
  const feedbackInbox = (await payload(await request("/api/admin/feedback"))).data;
  assert.ok(feedbackInbox.some((item) => item.id === feedbackItem.id && item.message === "Please improve the slide filters."));
  assert.equal((await request("/api/admin/feedback/" + feedbackItem.id, { method: "DELETE", headers: { Origin: baseUrl } })).status, 200);
  assert.equal((await payload(await request("/api/admin/feedback"))).data.some((item) => item.id === feedbackItem.id), false);

  await request(`/api/papers/${paperId}`, {
    method: "PATCH",
    headers: { Origin: baseUrl },
    body: { note: originalPaper.note, folders: originalPaper.folders },
  });
  await request("/api/admin/signup", { method: "PATCH", headers: { Origin: baseUrl }, body: { pendingVisitorAccess: false } });
  assert.equal((await request("/api/settings/accounts/" + curatorApplication.id, { method: "DELETE", headers: { Origin: baseUrl } })).status, 200);
  signupAdmin = (await payload(await request("/api/admin/signup"))).data;
  assert.equal(signupAdmin.applications.length, 0);

});

test("Admin invites are single use, role-bound, revocable and never included in backups", async () => {
  const client = (address) => ({ Origin: baseUrl, "CF-Connecting-IP": address });
  const created = await request("/api/admin/invites", { method: "POST", headers: { Origin: baseUrl }, body: { role: "user", note: "Visiting student" } });
  assert.equal(created.status, 201);
  const { token, record } = (await payload(created)).data;
  assert.match(token, /^llin_/);
  assert.equal(record.state, "open");
  assert.equal(Object.hasOwn(record, "hash"), false);
  assert.equal((await payload(await request("/api/admin/invites"))).data.invites.some((item) => item.id === record.id && item.note === "Visiting student"), true);
  assert.equal((await request("/api/admin/invites", { method: "POST", headers: { Origin: baseUrl }, body: { role: "admin" } })).status, 400);

  const checked = await requestAs("", "/api/signup/invite", { method: "POST", headers: client("203.0.113.20"), body: { invite: token } });
  assert.equal(checked.status, 200);
  assert.equal((await payload(checked)).data.role, "user");
  assert.equal((await requestAs("", "/api/signup/invite", { method: "POST", headers: client("203.0.113.20"), body: { invite: "llin_" + "x".repeat(43) } })).status, 403);

  const mismatch = await requestAs("", "/api/signup", { method: "POST", headers: client("203.0.113.20"), body: { invite: token, username: "invited-student", password: "invited-pass-123", confirmPassword: "other-pass-123" } });
  assert.equal(mismatch.status, 400);
  const noPassword = await requestAs("", "/api/signup", { method: "POST", headers: client("203.0.113.20"), body: { invite: token, username: "invited-student" } });
  assert.equal(noPassword.status, 400);
  const taken = await requestAs("", "/api/signup", { method: "POST", headers: client("203.0.113.20"), body: { invite: token, username: "admin", password: "invited-pass-123", confirmPassword: "invited-pass-123" } });
  assert.equal(taken.status, 400);
  const redeemed = await requestAs("", "/api/signup", { method: "POST", headers: client("203.0.113.20"), body: { invite: token, username: "invited-student", displayName: "Invited Student", password: "invited-pass-123", confirmPassword: "invited-pass-123" } });
  assert.equal(redeemed.status, 201);
  assert.deepEqual((await payload(redeemed)).data, { created: true, username: "invited-student", role: "user" });
  const login = await requestAs("", "/api/session", { method: "POST", body: { username: "invited-student", password: "invited-pass-123" } });
  assert.equal(login.status, 200);
  const studentSession = login.headers.get("set-cookie").split(";")[0];
  assert.equal((await payload(login)).data.identity.role, "user");
  const reused = await requestAs("", "/api/signup", { method: "POST", headers: client("203.0.113.21"), body: { invite: token, username: "second-student", password: "invited-pass-123", confirmPassword: "invited-pass-123" } });
  assert.equal(reused.status, 403);
  assert.equal((await payload(await request("/api/admin/invites"))).data.invites.find((item) => item.id === record.id).usedBy, "invited-student");

  assert.equal((await requestAs(studentSession, "/api/admin/invites")).status, 403);
  assert.equal((await requestAs(studentSession, "/api/admin/invites", { method: "POST", headers: { Origin: baseUrl }, body: { role: "editor" } })).status, 403);

  const revocable = (await payload(await request("/api/admin/invites", { method: "POST", headers: { Origin: baseUrl }, body: { role: "visitor" } }))).data;
  assert.equal((await request("/api/admin/invites/" + revocable.record.id, { method: "DELETE", headers: { Origin: baseUrl } })).status, 200);
  assert.equal((await request("/api/admin/invites/" + revocable.record.id, { method: "DELETE", headers: { Origin: baseUrl } })).status, 404);
  assert.equal((await requestAs("", "/api/signup/invite", { method: "POST", headers: client("203.0.113.22"), body: { invite: revocable.token } })).status, 403);

  const backup = await (await request("/api/admin/backup")).text();
  const stored = await fs.readFile(path.join(dataDirectory, "invites.json"), "utf8");
  const storedHash = JSON.parse(stored).invites[0].hash;
  assert.doesNotMatch(backup, new RegExp(storedHash));
  assert.doesNotMatch(backup, /llin_/);
  assert.doesNotMatch(stored, new RegExp(token));

  const atLimit = (await payload(await request("/api/admin/invites", { method: "POST", headers: { Origin: baseUrl }, body: { role: "user" } }))).data;
  const realAccounts = application.settingsStore.data.accounts;
  application.settingsStore.data.accounts = [...realAccounts, ...Array.from({ length: 2000 - realAccounts.length }, (_, index) => ({ ...structuredClone(realAccounts[0]), id: crypto.randomUUID(), username: `limit-filler-${index}` }))];
  const full = await requestAs("", "/api/signup", { method: "POST", headers: client("203.0.113.25"), body: { invite: atLimit.token, username: "over-limit", password: "invited-pass-123", confirmPassword: "invited-pass-123" } });
  application.settingsStore.data.accounts = realAccounts;
  assert.equal(full.status, 409);
  assert.match((await payload(full)).error.message, /account limit/);
  assert.equal((await requestAs("", "/api/signup/invite", { method: "POST", headers: client("203.0.113.25"), body: { invite: atLimit.token } })).status, 200, "the invite stays usable after the limit refusal");

  const statuses = [];
  for (let attempt = 0; attempt < 11; attempt++) statuses.push((await requestAs("", "/api/signup/invite", { method: "POST", headers: client("203.0.113.23"), body: { invite: "wrong" } })).status);
  assert.deepEqual(statuses.slice(0, 10), Array(10).fill(403));
  assert.equal(statuses[10], 429);
  assert.equal((await requestAs("", "/api/signup/invite", { method: "POST", headers: client("203.0.113.24"), body: { invite: "wrong" } })).status, 403);
  await application.settingsStore.deleteAccount(application.settingsStore.accountByUsername("invited-student").id);
});

test("Admin, User, and Visitor permissions isolate ownership and private tags", async () => {
  const publicTagResponse = await request("/api/folders", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { name: "Shared Review", paperId },
  });
  assert.equal(publicTagResponse.status, 201);

  const userAccountResponse = await request("/api/settings/accounts", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { username: "researcher", displayName: "Researcher", email: "researcher@example.org", role: "user", password: "userpass9", passwordHint: "Nine-character research login" },
  });
  assert.equal(userAccountResponse.status, 201);
  const userAccount = (await payload(userAccountResponse)).data;
  assert.equal(userAccount.role, "user");
  assert.equal(userAccount.email, "researcher@example.org");
  assert.equal(Object.hasOwn(userAccount, "passwordHash"), false);
  assert.equal(userAccount.passwordHint, "Nine-character research login");
  const adminManagedHint = await request("/api/settings/accounts/" + userAccount.id, { method: "PATCH", headers: { Origin: baseUrl }, body: { passwordHint: "Admin-managed research hint" } });
  assert.equal((await payload(adminManagedHint)).data.passwordHint, "Admin-managed research hint");
  const userHintBeforeLogin = await requestAs("", "/api/session/password-hint", { method: "POST", body: { username: "researcher" } });
  assert.equal((await payload(userHintBeforeLogin)).data.hint, "Admin-managed research hint");
  const rejectedMatchingHint = await request("/api/settings/accounts", { method: "POST", headers: { Origin: baseUrl }, body: { username: "matching-hint", role: "user", password: "matching99", passwordHint: "matching99" } });
  assert.equal(rejectedMatchingHint.status, 400);

  const invalidEmailAccount = await request("/api/settings/accounts", { method: "POST", headers: { Origin: baseUrl }, body: { username: "bad-email-user", role: "user", email: "not-an-email", password: "bademail9" } });
  assert.equal(invalidEmailAccount.status, 400);

  const visitorAccountResponse = await request("/api/settings/accounts", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { username: "reader", displayName: "Read Only", role: "visitor" },
  });
  assert.equal(visitorAccountResponse.status, 201);
  const visitorAccount = (await payload(visitorAccountResponse)).data;
  assert.equal(visitorAccount.passwordConfigured, false);
  const missingUserPassword = await request("/api/settings/accounts", { method: "POST", headers: { Origin: baseUrl }, body: { username: "no-password-user", role: "user" } });
  assert.equal(missingUserPassword.status, 400);
  const weakUserPassword = await request("/api/settings/accounts", { method: "POST", headers: { Origin: baseUrl }, body: { username: "weak-password-user", role: "user", password: "short888" } });
  assert.equal(weakUserPassword.status, 400);
  assert.match((await payload(weakUserPassword)).error.message, /at least 9 characters/);

  const settingsFile = await fs.readFile(path.join(dataDirectory, "settings.json"), "utf8");
  assert.doesNotMatch(settingsFile, /userpass9|visitor-password-123/);
  assert.match(settingsFile, /scrypt\$/);
  assert.equal((await fs.stat(path.join(dataDirectory, "settings.json"))).mode & 0o777, 0o600);

  const userLogin = await requestAs("", "/api/session", {
    method: "POST",
    body: { username: "researcher", password: "userpass9" },
  });
  assert.equal(userLogin.status, 200);
  let userSession = userLogin.headers.get("set-cookie").split(";")[0];
  const userLoginData = (await payload(userLogin)).data;
  assert.equal(userLoginData.identity.role, "user");
  assert.equal(userLoginData.capabilities.pdfUpload, false);
  assert.equal(userLoginData.capabilities.slidesUpload, false);
  const profileUpdate = await requestAs(userSession, "/api/settings/profile", { method: "PATCH", headers: { Origin: baseUrl }, body: { displayName: "Custom Researcher" } });
  assert.equal(profileUpdate.status, 200);
  assert.equal((await payload(profileUpdate)).data.identity.displayName, "Custom Researcher");
  assert.equal((await payload(await requestAs(userSession, "/api/session"))).data.identity.displayName, "Custom Researcher");
  assert.equal(application.settingsStore.accountById(userAccount.id).email, "researcher@example.org");
  const updatedUserHint = await requestAs(userSession, "/api/settings/password-hint", { method: "PATCH", headers: { Origin: baseUrl }, body: { passwordHint: "Current research phrase" } });
  assert.equal((await payload(updatedUserHint)).data.passwordHint, "Current research phrase");

  const userSettings = await requestAs(userSession, "/api/settings");
  assert.equal(Object.hasOwn((await payload(userSettings)).data, "accounts"), false);
  const adminPaperForUser = await requestAs(userSession, `/api/papers/${paperId}`);
  const adminPaper = (await payload(adminPaperForUser)).data;
  assert.equal(adminPaper.owner.id, "admin");
  assert.equal(adminPaper.permissions.canEdit, false);
  assert.equal(adminPaper.permissions.canEditTitleAbbr, true);
  assert.deepEqual(adminPaper.privateTags, []);

  const blockedAdminEdit = await requestAs(userSession, `/api/papers/${paperId}`, {
    method: "PATCH",
    headers: { Origin: baseUrl },
    body: { title: "User must not overwrite this" },
  });
  assert.equal(blockedAdminEdit.status, 403);
  assert.equal((await payload(blockedAdminEdit)).error.code, "PAPER_READ_ONLY");
  const sharedAbbreviation = await requestAs(userSession, `/api/papers/${paperId}/title-abbreviation`, {
    method: "PATCH",
    headers: { Origin: baseUrl },
    body: { titleAbbr: "SHARED-ATTN" },
  });
  assert.equal(sharedAbbreviation.status, 200);
  const sharedAbbreviationPaper = (await payload(sharedAbbreviation)).data;
  assert.equal(sharedAbbreviationPaper.titleAbbr, "SHARED-ATTN");
  const userPreflight = await requestAs(userSession, "/api/papers/duplicate-check", { method: "POST", headers: { Origin: baseUrl }, body: { title: adminPaper.title } });
  assert.equal(userPreflight.status, 200);
  assert.equal((await payload(userPreflight)).data.duplicate.id, paperId);
  assert.equal(sharedAbbreviationPaper.title, adminPaper.title);
  assert.equal((await payload(await request(`/api/papers/${paperId}`))).data.titleAbbr, "SHARED-ATTN");
  assert.equal((await payload(await request("/api/papers?search=SHARED-ATTN"))).data.length, 1);
  const invalidAbbreviation = await requestAs(userSession, `/api/papers/${paperId}/title-abbreviation`, {
    method: "PATCH", headers: { Origin: baseUrl }, body: { titleAbbr: 42 },
  });
  assert.equal(invalidAbbreviation.status, 400);
  assert.equal((await requestAs(userSession, `/api/papers/${paperId}`, { method: "DELETE", headers: { Origin: baseUrl } })).status, 403);
  assert.equal((await requestAs(userSession, `/api/papers/${paperId}/assistant`)).status, 403);
  assert.equal((await requestAs(userSession, "/api/settings/plugins/crossref", { method: "PATCH", headers: { Origin: baseUrl }, body: { enabled: false } })).status, 403);
  assert.equal((await requestAs(userSession, "/api/folders", { method: "POST", headers: { Origin: baseUrl }, body: { name: "User Public Tag" } })).status, 403);
  assert.equal((await requestAs(userSession, "/api/folders/abbreviations", { method: "PATCH", headers: { Origin: baseUrl }, body: { name: "transformers", abbreviation: "TR" } })).status, 403);
  assert.equal((await requestAs(userSession, "/api/settings/accounts/" + visitorAccount.id, { method: "PATCH", headers: { Origin: baseUrl }, body: { password: "must-not-change-123" } })).status, 403);

  const blockedUnknownPublicTag = await requestAs(userSession, "/api/papers", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { title: "Unknown public tag paper", folders: ["User Public Tag"] },
  });
  assert.equal(blockedUnknownPublicTag.status, 403);
  assert.equal((await payload(blockedUnknownPublicTag)).error.code, "PUBLIC_TAG_MANAGER_ONLY");

  const adminSuggestion = await request("/api/tag-suggestions", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { paperId, name: "Admin does not suggest" },
  });
  assert.equal(adminSuggestion.status, 403);

  const suggestedTag = await requestAs(userSession, "/api/tag-suggestions", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { paperId, name: "Proposed Shared" },
  });
  assert.equal(suggestedTag.status, 201);
  const suggestion = (await payload(suggestedTag)).data;
  assert.equal(suggestion.paperId, paperId);
  assert.equal(suggestion.paperTitle, adminPaper.title);
  assert.equal((await payload(await requestAs(userSession, "/api/tag-suggestions"))).data.length, 1);
  assert.equal((await requestAs(userSession, "/api/admin/tag-suggestions/" + suggestion.id, { method: "POST", headers: { Origin: baseUrl } })).status, 403);
  assert.equal((await payload(await request("/api/tag-suggestions"))).data.length, 1);
  const approvedSuggestion = await request("/api/admin/tag-suggestions/" + suggestion.id, { method: "POST", headers: { Origin: baseUrl } });
  assert.equal(approvedSuggestion.status, 200);
  assert.ok((await payload(await request("/api/folders"))).data.includes("Proposed Shared"));
  assert.ok((await payload(await request("/api/papers/" + paperId))).data.folders.includes("Proposed Shared"));
  assert.equal((await payload(await request("/api/tag-suggestions"))).data.length, 0);

  const userPaperResponse = await requestAs(userSession, "/api/papers", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { title: "Researcher owned paper", authors: "User Author", year: "2026" },
  });
  assert.equal(userPaperResponse.status, 201);
  const userPaper = (await payload(userPaperResponse)).data;
  assert.equal(userPaper.owner.id, userAccount.id);
  assert.equal(userPaper.permissions.canEdit, true);
  assert.deepEqual(userPaper.folders, []);

  const blockedExistingPublicTag = await requestAs(userSession, "/api/papers/" + userPaper.id, {
    method: "PATCH",
    headers: { Origin: baseUrl },
    body: { folders: ["Shared Review"] },
  });
  assert.equal(blockedExistingPublicTag.status, 403);
  assert.equal((await payload(blockedExistingPublicTag)).error.code, "PUBLIC_TAG_MANAGER_ONLY");

  const ownPaperSuggestion = await requestAs(userSession, "/api/tag-suggestions", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { paperId: userPaper.id, name: "Shared Review" },
  });
  assert.equal(ownPaperSuggestion.status, 201);
  const ownSuggestion = (await payload(ownPaperSuggestion)).data;
  assert.equal((await request("/api/admin/tag-suggestions/" + ownSuggestion.id, { method: "POST", headers: { Origin: baseUrl } })).status, 200);
  assert.deepEqual((await payload(await request("/api/papers/" + userPaper.id))).data.folders, ["Shared Review"]);

  const userJsonImport = await requestAs(userSession, "/api/import/json", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: {
      papers: [{ title: "User JSON import without public tags", authors: "Import Author", year: "2025", folders: ["Shared Review"] }],
      folders: ["User Import Folder"],
    },
  });
  assert.equal(userJsonImport.status, 200);
  assert.equal((await payload(userJsonImport)).data.imported, 1);
  const jsonImportedPapers = (await payload(await requestAs(userSession, "/api/papers?search=User%20JSON%20import"))).data;
  assert.equal(jsonImportedPapers.length, 1);
  assert.deepEqual(jsonImportedPapers[0].folders, []);

  const userBibtexImport = await requestAs(userSession, "/api/import/bibtex", {
    method: "POST",
    headers: { Origin: baseUrl, "Content-Type": "application/x-bibtex" },
    body: Buffer.from("@article{user-import-no-tags,\n  title={User BibTeX import without public tags},\n  author={BibTeX Author},\n  year={2024},\n  keywords={Shared Review}\n}\n"),
  });
  assert.equal(userBibtexImport.status, 200);
  assert.equal((await payload(userBibtexImport)).data.imported, 1);
  const bibtexImportedPapers = (await payload(await requestAs(userSession, "/api/papers?search=User%20BibTeX%20import"))).data;
  assert.equal(bibtexImportedPapers.length, 1);
  assert.deepEqual(bibtexImportedPapers[0].folders, []);
  assert.equal((await request("/api/papers/" + jsonImportedPapers[0].id, { method: "DELETE", headers: { Origin: baseUrl } })).status, 200);
  assert.equal((await request("/api/papers/" + bibtexImportedPapers[0].id, { method: "DELETE", headers: { Origin: baseUrl } })).status, 200);

  const userStar = await requestAs(userSession, "/api/papers/" + userPaper.id + "/star", { method: "PATCH", headers: { Origin: baseUrl }, body: { flagged: true } });
  assert.equal(userStar.status, 200);
  assert.equal((await payload(userStar)).data.flagged, true);
  assert.equal((await payload(await request("/api/papers/" + userPaper.id))).data.flagged, false);
  assert.equal((await request("/api/papers/" + userPaper.id + "/star", { method: "PATCH", headers: { Origin: baseUrl }, body: { flagged: true } })).status, 200);
  const adminSharedFlagBefore = (await payload(await request("/api/papers/" + paperId))).data.flagged;
  const userSharedStar = await requestAs(userSession, "/api/papers/" + paperId + "/star", { method: "PATCH", headers: { Origin: baseUrl }, body: { flagged: true } });
  assert.equal(userSharedStar.status, 200);
  assert.equal((await payload(userSharedStar)).data.flagged, true);
  assert.equal((await requestAs(userSession, "/api/papers/" + paperId + "/star", { method: "PATCH", headers: { Origin: baseUrl }, body: { flagged: false } })).status, 200);
  assert.equal((await payload(await request("/api/papers/" + paperId))).data.flagged, adminSharedFlagBefore);

  assert.equal((await requestAs(userSession, "/api/papers/" + userPaper.id + "/star", { method: "PATCH", headers: { Origin: baseUrl }, body: { flagged: false } })).status, 200);
  assert.equal((await payload(await requestAs(userSession, "/api/papers/" + userPaper.id))).data.flagged, false);
  assert.equal((await payload(await request("/api/papers/" + userPaper.id))).data.flagged, true);
  const userPriority = await requestAs(userSession, "/api/papers/" + userPaper.id + "/priority", { method: "PATCH", headers: { Origin: baseUrl }, body: { level: 2 } });
  assert.equal((await payload(userPriority)).data.priority, 2);
  assert.equal((await payload(await request("/api/papers/" + userPaper.id))).data.priority, 0);
  const adminPriority = await request("/api/papers/" + userPaper.id + "/priority", { method: "PATCH", headers: { Origin: baseUrl }, body: { level: 3 } });
  assert.equal((await payload(adminPriority)).data.priority, 3);
  const userPriorityView = (await payload(await requestAs(userSession, "/api/papers/" + userPaper.id))).data;
  assert.equal(userPriorityView.priority, 2);
  assert.equal(Object.hasOwn(userPriorityView, "priorityByOwner"), false);
  assert.equal((await request("/api/papers/" + userPaper.id + "/priority", { method: "PATCH", headers: { Origin: baseUrl }, body: { level: 4 } })).status, 400);
  await requestAs(userSession, "/api/papers/" + userPaper.id + "/priority", { method: "PATCH", headers: { Origin: baseUrl }, body: { level: 0 } });
  assert.equal((await payload(await requestAs(userSession, "/api/papers/" + userPaper.id))).data.priority, 0);
  assert.equal((await payload(await request("/api/papers/" + userPaper.id))).data.priority, 3);

  const readingPath = "/api/papers/" + userPaper.id + "/reading-status";
  const userReading = await requestAs(userSession, readingPath, { method: "PATCH", headers: { Origin: baseUrl }, body: { status: "reading" } });
  assert.equal(userReading.status, 200);
  assert.equal((await payload(userReading)).data.readingStatus, "reading");
  assert.equal((await payload(await request("/api/papers/" + userPaper.id))).data.readingStatus, "", "reading status is private to each account");
  assert.equal((await request(readingPath, { method: "PATCH", headers: { Origin: baseUrl }, body: { status: "skimmed" } })).status, 400);
  assert.equal((await payload(await request(readingPath, { method: "PATCH", headers: { Origin: baseUrl }, body: { status: "want" } }))).data.readingStatus, "want");
  const userReadingView = (await payload(await requestAs(userSession, "/api/papers/" + userPaper.id))).data;
  assert.equal(userReadingView.readingStatus, "reading");
  assert.equal(Object.hasOwn(userReadingView, "readingStatusByOwner"), false);
  const backupForReading = JSON.parse(await (await request("/api/admin/backup")).text());
  const backedUpPaper = backupForReading.payload.library.papers.find((item) => item.id === userPaper.id);
  assert.equal(backedUpPaper.readingStatusByOwner[userAccount.id], "reading");
  const preparedLibrary = application.store.prepareRestore(backupForReading.payload.library);
  assert.equal(preparedLibrary.papers.find((item) => item.id === userPaper.id).readingStatusByOwner[userAccount.id], "reading");
  await requestAs(userSession, readingPath, { method: "PATCH", headers: { Origin: baseUrl }, body: { status: "" } });
  assert.equal((await payload(await requestAs(userSession, "/api/papers/" + userPaper.id))).data.readingStatus, "");
  assert.equal((await payload(await request("/api/papers/" + userPaper.id))).data.readingStatus, "want");
  await request(readingPath, { method: "PATCH", headers: { Origin: baseUrl }, body: { status: "" } });


  const testPdf = Buffer.from("%PDF-1.4\n%%EOF\n");
  assert.equal((await requestAs(userSession, "/api/papers/" + userPaper.id + "/pdf", { method: "PUT", headers: { "Content-Type": "application/pdf", "X-File-Name": "blocked.pdf", Origin: baseUrl }, body: testPdf })).status, 403);
  assert.equal((await requestAs(userSession, "/api/papers/" + userPaper.id + "/slides", { method: "PUT", headers: { "Content-Type": "application/pdf", "X-File-Name": "blocked-slides.pdf", Origin: baseUrl }, body: testPdf })).status, 403);
  assert.equal((await requestAs(userSession, "/api/papers/upload", { method: "POST", headers: { "Content-Type": "application/pdf", "X-File-Name": "blocked.pdf", Origin: baseUrl }, body: testPdf })).status, 403);
  assert.equal((await requestAs(userSession, `/api/papers/${userPaper.id}`, { method: "PATCH", headers: { Origin: baseUrl }, body: { note: "My note" } })).status, 200);

  assert.equal((await requestAs(userSession, "/api/private-tags", { method: "POST", headers: { Origin: baseUrl }, body: { name: "My Secret Review" } })).status, 201);
  const privateAssignment = await requestAs(userSession, `/api/papers/${paperId}/private-tags`, {
    method: "PATCH",
    headers: { Origin: baseUrl },
    body: { tags: ["My Secret Review"] },
  });
  assert.deepEqual((await payload(privateAssignment)).data.privateTags, ["My Secret Review"]);
  assert.deepEqual((await payload(await requestAs(userSession, `/api/papers/${paperId}`))).data.privateTags, ["My Secret Review"]);
  assert.deepEqual((await payload(await request(`/api/papers/${paperId}`))).data.privateTags, []);
  assert.deepEqual((await payload(await requestAs(userSession, "/api/papers?search=My%20Secret%20Review"))).data.map((paper) => paper.id), [paperId]);
  assert.deepEqual((await payload(await request("/api/papers?search=My%20Secret%20Review"))).data, []);
  assert.doesNotMatch(JSON.stringify((await payload(await request("/api/papers"))).data), /My Secret Review/);

  const rejectedUserPassword = await requestAs(userSession, "/api/settings/password", {
    method: "PATCH",
    headers: { Origin: baseUrl },
    body: { currentPassword: "wrong-password", newPassword: "researcher-password-456", confirmPassword: "researcher-password-456" },
  });
  assert.equal(rejectedUserPassword.status, 400);
  const weakUserChange = await requestAs(userSession, "/api/settings/password", {
    method: "PATCH",
    headers: { Origin: baseUrl },
    body: { currentPassword: "userpass9", newPassword: "short888", confirmPassword: "short888" },
  });
  assert.equal(weakUserChange.status, 400);
  const oldUserSession = userSession;
  const changedUserPassword = await requestAs(userSession, "/api/settings/password", {
    method: "PATCH",
    headers: { Origin: baseUrl },
    body: { currentPassword: "userpass9", newPassword: "newpass99", confirmPassword: "newpass99" },
  });
  assert.equal(changedUserPassword.status, 200);
  userSession = changedUserPassword.headers.get("set-cookie").split(";")[0];
  assert.equal((await requestAs(oldUserSession, "/api/session")).status, 401);
  assert.equal((await requestAs(userSession, "/api/session")).status, 200);
  assert.equal((await requestAs("", "/api/session", { method: "POST", body: { username: "researcher", password: "userpass9" } })).status, 401);
  assert.equal((await requestAs("", "/api/session", { method: "POST", body: { username: "researcher", password: "newpass99" } })).status, 200);
  const changedSettingsFile = await fs.readFile(path.join(dataDirectory, "settings.json"), "utf8");
  assert.doesNotMatch(changedSettingsFile, /newpass99/);

  const visitorLogin = await requestAs("", "/api/session", {
    method: "POST",
    body: { username: "reader", password: "" },
  });
  assert.equal(visitorLogin.status, 200);
  const visitorSession = visitorLogin.headers.get("set-cookie").split(";")[0];
  const visitorHintUpdate = await requestAs(visitorSession, "/api/settings/password-hint", { method: "PATCH", headers: { Origin: baseUrl }, body: { passwordHint: "No password is required" } });
  assert.equal((await payload(visitorHintUpdate)).data.passwordHint, "No password is required");
  const visitorHintLookup = await requestAs("", "/api/session/password-hint", { method: "POST", body: { username: "reader" } });
  assert.equal((await payload(visitorHintLookup)).data.hint, "No password is required");
  const visitorPapers = await requestAs(visitorSession, "/api/papers");
  assert.equal(visitorPapers.status, 200);
  assert.equal((await requestAs(visitorSession, "/api/papers/duplicate-check", { method: "POST", headers: { Origin: baseUrl }, body: { title: adminPaper.title } })).status, 403);
  assert.equal((await requestAs(visitorSession, "/api/papers/" + adminPaper.id + "/reading-status", { method: "PATCH", headers: { Origin: baseUrl }, body: { status: "done" } })).status, 403);
  const visitorAbbreviations = await requestAs(visitorSession, "/api/folders/abbreviations");
  assert.equal(visitorAbbreviations.status, 200);
  assert.equal((await payload(visitorAbbreviations)).data.transformers, "TR");
  assert.equal((await requestAs(visitorSession, "/api/folders/abbreviations", { method: "PATCH", headers: { Origin: baseUrl }, body: { name: "transformers", abbreviation: "TR" } })).status, 403);
  assert.ok((await payload(visitorPapers)).data.every((paper) => paper.privateTags.length === 0 && paper.sharedTags.length === 0 && paper.priority === 0 && paper.permissions.canEdit === false && paper.permissions.canEditTitleAbbr === false));
  assert.deepEqual((await payload(await requestAs(visitorSession, "/api/papers?search=My%20Secret%20Review"))).data, []);
  const visitorWrite = await requestAs(visitorSession, "/api/papers", { method: "POST", headers: { Origin: baseUrl }, body: { title: "Forbidden" } });
  assert.equal(visitorWrite.status, 403);
  assert.equal((await payload(visitorWrite)).error.code, "VISITOR_READ_ONLY");
  assert.equal((await requestAs(visitorSession, `/api/papers/${userPaper.id}`, { method: "PATCH", headers: { Origin: baseUrl }, body: { title: "Forbidden" } })).status, 403);
  const visitorAbbreviation = await requestAs(visitorSession, `/api/papers/${userPaper.id}/title-abbreviation`, {
    method: "PATCH", headers: { Origin: baseUrl }, body: { titleAbbr: "Forbidden" },
  });
  assert.equal(visitorAbbreviation.status, 403);
  assert.equal((await payload(visitorAbbreviation)).error.code, "VISITOR_READ_ONLY");
  assert.equal((await requestAs(visitorSession, "/api/private-tags")).status, 403);
  assert.equal((await requestAs(visitorSession, "/api/settings/password", { method: "PATCH", headers: { Origin: baseUrl }, body: {} })).status, 403);
  const visitorProfile = await requestAs(visitorSession, "/api/settings/profile", { method: "PATCH", headers: { Origin: baseUrl }, body: { displayName: "Reader Choice" } });
  assert.equal(visitorProfile.status, 200);
  const visitorProfileData = (await payload(visitorProfile)).data;
  assert.equal(visitorProfileData.identity.displayName, "Reader Choice");
  assert.equal(visitorProfileData.capabilities.profileEdit, true);
  assert.equal((await requestAs(visitorSession, "/api/plugins/crossref/lookup", { method: "POST", headers: { Origin: baseUrl }, body: { title: "No online search" } })).status, 403);
  assert.equal((await requestAs(visitorSession, "/api/tag-suggestions", { method: "POST", headers: { Origin: baseUrl }, body: { name: "Visitor request" } })).status, 403);
  assert.equal((await requestAs(visitorSession, "/api/papers/" + userPaper.id + "/star", { method: "PATCH", headers: { Origin: baseUrl }, body: { flagged: true } })).status, 403);
  assert.equal((await requestAs(visitorSession, `/api/papers/${paperId}/assistant`)).status, 403);
  assert.equal((await requestAs(visitorSession, "/api/papers/" + userPaper.id + "/priority", { method: "PATCH", headers: { Origin: baseUrl }, body: { level: 3 } })).status, 403);
  assert.equal((await requestAs(visitorSession, "/api/export/json")).status, 403);
  assert.equal((await requestAs(visitorSession, "/api/export/bibtex")).status, 200);
  assert.equal((await requestAs(userSession, "/api/admin/users/status")).status, 403);
  assert.equal((await requestAs(visitorSession, "/api/admin/users/status")).status, 403);

  const userStatusResponse = await request("/api/admin/users/status");
  assert.equal(userStatusResponse.status, 200);
  const userStatus = (await payload(userStatusResponse)).data;
  assert.equal(userStatus.accounts.length, 3);
  assert.ok(userStatus.onlineCount >= 2);
  const monitoredUser = userStatus.accounts.find((account) => account.id === userAccount.id);
  assert.equal(monitoredUser.status, "online");
  assert.equal(monitoredUser.paperCount, 1);
  assert.equal(monitoredUser.privateTagCount, 1);
  assert.match(monitoredUser.lastLoginAt, /^\d{4}-/);

  const adminOverride = await request(`/api/papers/${userPaper.id}`, {
    method: "PATCH",
    headers: { Origin: baseUrl },
    body: { note: "Admin reviewed" },
  });
  assert.equal(adminOverride.status, 200);
  assert.equal((await payload(adminOverride)).data.note, "Admin reviewed");

  const disableUser = await request(`/api/settings/accounts/${userAccount.id}`, {
    method: "PATCH",
    headers: { Origin: baseUrl },
    body: { enabled: false },
  });
  assert.equal(disableUser.status, 200);
  assert.equal((await requestAs(userSession, "/api/session")).status, 401);
  const disabledStatus = (await payload(await request("/api/admin/users/status"))).data.accounts.find((account) => account.id === userAccount.id);
  assert.equal(disabledStatus.status, "disabled");

  assert.equal((await request(`/api/papers/${userPaper.id}`, { method: "DELETE", headers: { Origin: baseUrl } })).status, 200);
  assert.equal((await request(`/api/settings/accounts/${userAccount.id}`, { method: "DELETE", headers: { Origin: baseUrl } })).status, 200);
  assert.equal((await request(`/api/settings/accounts/${visitorAccount.id}`, { method: "DELETE", headers: { Origin: baseUrl } })).status, 200);
  assert.equal((await request("/api/folders", { method: "DELETE", headers: { Origin: baseUrl }, body: { name: "Shared Review" } })).status, 200);
  assert.equal((await request("/api/folders", { method: "DELETE", headers: { Origin: baseUrl }, body: { name: "Proposed Shared" } })).status, 200);
});

test("shared tags are collaborative while outsiders and Visitors are isolated", async () => {
  const createdAccounts = [];
  for (const input of [
    { username: "shared-owner", displayName: "Shared Owner", role: "user", password: "ownerpass9" },
    { username: "shared-member", displayName: "Shared Member", role: "user", password: "memberpass9" },
    { username: "shared-outsider", displayName: "Shared Outsider", role: "editor", password: "outsider99" },
    { username: "shared-visitor", displayName: "Shared Visitor", role: "visitor" },
  ]) {
    const response = await request("/api/settings/accounts", { method: "POST", headers: { Origin: baseUrl }, body: input });
    assert.equal(response.status, 201);
    createdAccounts.push((await payload(response)).data);
  }
  const [owner, member, outsider, visitor] = createdAccounts;
  async function login(username, password = "") {
    const response = await requestAs("", "/api/session", { method: "POST", body: { username, password } });
    assert.equal(response.status, 200);
    return response.headers.get("set-cookie").split(";")[0];
  }
  const ownerSession = await login(owner.username, "ownerpass9");
  const memberSession = await login(member.username, "memberpass9");
  const outsiderSession = await login(outsider.username, "outsider99");
  const visitorSession = await login(visitor.username);

  const recipientsResponse = await requestAs(ownerSession, "/api/shared-tags/recipients");
  assert.equal(recipientsResponse.status, 200);
  const recipients = (await payload(recipientsResponse)).data;
  assert.ok(recipients.some((account) => account.id === member.id));
  assert.ok(recipients.some((account) => account.id === outsider.id));
  assert.equal(recipients.some((account) => account.id === visitor.id), false);
  assert.ok(recipients.every((account) => !Object.hasOwn(account, "username") && !Object.hasOwn(account, "email") && !Object.hasOwn(account, "passwordHash")));

  const invalidRecipient = await requestAs(ownerSession, "/api/shared-tags", {
    method: "POST", headers: { Origin: baseUrl }, body: { name: "Invalid visitor share", memberIds: [visitor.id], paperIds: [paperId] },
  });
  assert.equal(invalidRecipient.status, 400);
  assert.equal((await payload(invalidRecipient)).error.code, "INVALID_SHARED_TAG_MEMBER");

  const createResponse = await requestAs(ownerSession, "/api/shared-tags", {
    method: "POST", headers: { Origin: baseUrl }, body: { name: "Vision team reading", memberIds: [member.id], paperIds: [paperId] },
  });
  assert.equal(createResponse.status, 201);
  const sharedTag = (await payload(createResponse)).data;
  assert.equal(sharedTag.owner.id, owner.id);
  assert.deepEqual(sharedTag.paperIds, [paperId]);
  assert.equal(sharedTag.permissions.canEdit, true);
  assert.equal(sharedTag.permissions.canDelete, true);

  const memberTags = (await payload(await requestAs(memberSession, "/api/shared-tags"))).data;
  assert.equal(memberTags.length, 1);
  assert.equal(memberTags[0].id, sharedTag.id);
  assert.equal(memberTags[0].permissions.canEdit, true);
  assert.equal(memberTags[0].permissions.canDelete, false);
  assert.deepEqual((await payload(await requestAs(outsiderSession, "/api/shared-tags"))).data, []);
  assert.equal((await requestAs(outsiderSession, "/api/shared-tags/" + sharedTag.id)).status, 404);
  assert.equal((await requestAs(outsiderSession, "/api/shared-tags/" + sharedTag.id, { method: "PATCH", headers: { Origin: baseUrl }, body: { name: "IDOR" } })).status, 404);

  const memberUpdate = await requestAs(memberSession, "/api/shared-tags/" + sharedTag.id, {
    method: "PATCH",
    headers: { Origin: baseUrl },
    body: { name: "Collaborative vision queue", memberIds: [member.id, outsider.id], paperIds: [] },
  });
  assert.equal(memberUpdate.status, 200);
  const updated = (await payload(memberUpdate)).data;
  assert.equal(updated.name, "Collaborative vision queue");
  assert.deepEqual(updated.paperIds, []);
  assert.ok(updated.members.some((account) => account.id === outsider.id));

  const outsiderUpdate = await requestAs(outsiderSession, "/api/shared-tags/" + sharedTag.id, {
    method: "PATCH", headers: { Origin: baseUrl }, body: { paperIds: [paperId] },
  });
  assert.equal(outsiderUpdate.status, 200);
  assert.deepEqual((await payload(outsiderUpdate)).data.paperIds, [paperId]);
  for (const session of [ownerSession, memberSession, outsiderSession]) {
    const matches = (await payload(await requestAs(session, "/api/papers?search=Collaborative%20vision%20queue"))).data;
    assert.ok(matches.some((paper) => paper.id === paperId && paper.sharedTags.includes("Collaborative vision queue")));
  }
  assert.ok((await payload(await request("/api/papers?search=Collaborative%20vision%20queue"))).data.some((paper) => paper.id === paperId));
  assert.deepEqual((await payload(await requestAs(visitorSession, "/api/papers?search=Collaborative%20vision%20queue"))).data, []);
  assert.equal((await requestAs(memberSession, "/api/shared-tags/" + sharedTag.id, { method: "DELETE", headers: { Origin: baseUrl } })).status, 403);

  assert.equal((await requestAs(visitorSession, "/api/shared-tags")).status, 403);
  assert.equal((await requestAs(visitorSession, "/api/shared-tags/recipients")).status, 403);
  assert.equal((await requestAs(visitorSession, "/api/shared-tags", { method: "POST", headers: { Origin: baseUrl }, body: { name: "Visitor leak" } })).status, 403);
  assert.equal((await requestAs(visitorSession, "/api/shared-tags/" + sharedTag.id, { method: "PATCH", headers: { Origin: baseUrl }, body: { name: "Visitor leak" } })).status, 403);

  const adminTags = (await payload(await request("/api/shared-tags"))).data;
  assert.ok(adminTags.some((tag) => tag.id === sharedTag.id));
  assert.equal((await requestAs(ownerSession, "/api/shared-tags/" + sharedTag.id, { method: "DELETE", headers: { Origin: baseUrl } })).status, 200);
  assert.deepEqual((await payload(await requestAs(memberSession, "/api/shared-tags"))).data, []);

  for (const account of createdAccounts) {
    assert.equal((await request("/api/settings/accounts/" + account.id, { method: "DELETE", headers: { Origin: baseUrl } })).status, 200);
  }
});

test("cross-origin mutations are rejected", async () => {
  const response = await request(`/api/papers/${paperId}`, {
    method: "PATCH",
    headers: { Origin: "https://attacker.example" },
    body: { title: "Compromised" },
  });
  assert.equal(response.status, 403);
});

test("PDF upload validates content and supports range viewing", async () => {
  const invalid = await request(`/api/papers/${paperId}/pdf`, {
    method: "PUT",
    headers: { "Content-Type": "application/pdf", "X-File-Name": "bad.pdf", Origin: baseUrl },
    body: Buffer.from("not a pdf"),
  });
  assert.equal(invalid.status, 400);

  const oversized = Buffer.alloc(10 * 1024 * 1024);
  oversized.write("%PDF-");
  const oversizedResponse = await request(`/api/papers/${paperId}/pdf`, {
    method: "PUT",
    headers: { "Content-Type": "application/pdf", "X-File-Name": "too-large.pdf", Origin: baseUrl },
    body: oversized,
  });
  assert.equal(oversizedResponse.status, 413);
  assert.equal((await payload(oversizedResponse)).error.code, "BODY_TOO_LARGE");

  const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
  const uploaded = await request(`/api/papers/${paperId}/pdf`, {
    method: "PUT",
    headers: { "Content-Type": "application/pdf", "X-File-Name": "attention.pdf", Origin: baseUrl },
    body: pdf,
  });
  assert.equal(uploaded.status, 200);
  assert.equal((await payload(uploaded)).data.pdf.name, "attention.pdf");

  const range = await request(`/api/papers/${paperId}/pdf`, { headers: { Range: "bytes=0-4" } });
  assert.equal(range.status, 206);
  assert.equal(await range.text(), "%PDF-");

  const slides = Buffer.from("%PDF-1.4\nSlide deck\n%%EOF\n");
  const slidesUploaded = await request(`/api/papers/${paperId}/slides`, {
    method: "PUT",
    headers: { "Content-Type": "application/pdf", "X-File-Name": "presentation.pdf", Origin: baseUrl },
    body: slides,
  });
  assert.equal(slidesUploaded.status, 200);
  const slidesPaper = (await payload(slidesUploaded)).data;
  assert.equal(slidesPaper.slides.name, "presentation.pdf");
  const storedSlidesPath = path.join(application.config.pdfDir, slidesPaper.slides.storedName);
  const slidesRange = await request(`/api/papers/${paperId}/slides`, { headers: { Range: "bytes=0-4" } });
  assert.equal(slidesRange.status, 206);
  assert.equal(await slidesRange.text(), "%PDF-");
  const slidesRemoved = await request(`/api/papers/${paperId}/slides`, { method: "DELETE", headers: { Origin: baseUrl } });
  assert.equal(slidesRemoved.status, 200);
  assert.equal((await payload(slidesRemoved)).data.slides, undefined);
  await assert.rejects(fs.stat(storedSlidesPath));
  assert.equal((await request(`/api/papers/${paperId}/slides`)).status, 404);
});

test("legacy Codex history remains readable but cannot bypass the Pi quota", async () => {
  const empty = await request(`/api/papers/${paperId}/assistant`);
  assert.equal((await payload(empty)).data.active, false);
  const summarized = await request(`/api/papers/${paperId}/assistant`, {
    method: "POST", headers: { Origin: baseUrl }, body: { action: "summarize" },
  });
  assert.equal(summarized.status, 410);
  const answered = await request(`/api/papers/${paperId}/assistant`, {
    method: "POST", headers: { Origin: baseUrl }, body: { message: "What is the main limitation?" },
  });
  assert.equal(answered.status, 410);
  assistantSessions.set(paperId, [{ role: "assistant", content: "Previously saved Codex answer" }]);
  const archived = await request(`/api/papers/${paperId}/assistant`);
  assert.match((await payload(archived)).data.messages[0].content, /Previously saved/);
  const reset = await request(`/api/papers/${paperId}/assistant`, { method: "DELETE", headers: { Origin: baseUrl } });
  assert.equal((await payload(reset)).data.active, false);
});
test("full backup restores all private metadata without changing local PDF files", async () => {
  const created = await request("/api/settings/accounts", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { username: "backup-user", displayName: "Backup User", email: "backup@example.org", role: "user", password: "backup-pass-123" },
  });
  assert.equal(created.status, 201);
  const account = (await payload(created)).data;
  const login = await request("/api/session", { method: "POST", body: { username: "backup-user", password: "backup-pass-123" } });
  const userCookie = login.headers.get("set-cookie").split(";")[0];

  await requestAs(userCookie, "/api/private-tags", { method: "POST", headers: { Origin: baseUrl }, body: { name: "Private backup tag" } });
  await requestAs(userCookie, `/api/papers/${paperId}/private-tags`, { method: "PATCH", headers: { Origin: baseUrl }, body: { tags: ["Private backup tag"] } });
  await requestAs(userCookie, `/api/papers/${paperId}/star`, { method: "PATCH", headers: { Origin: baseUrl }, body: { flagged: true } });
  await requestAs(userCookie, `/api/papers/${paperId}/priority`, { method: "PATCH", headers: { Origin: baseUrl }, body: { level: 3 } });
  const sharedBackupResponse = await requestAs(userCookie, "/api/shared-tags", { method: "POST", headers: { Origin: baseUrl }, body: { name: "Shared backup tag", memberIds: ["admin"], paperIds: [paperId] } });
  assert.equal(sharedBackupResponse.status, 201);
  const sharedBackupTag = (await payload(sharedBackupResponse)).data;
  assistantSessions.set(paperId, [{ role: "assistant", content: "Private restored summary", createdAt: new Date().toISOString() }]);

  const storedName = application.store.get(paperId).pdf.storedName;
  const pdfPath = path.join(application.config.pdfDir, storedName);
  const pdfBefore = await fs.readFile(pdfPath);
  const backupResponse = await request("/api/admin/backup");
  assert.equal(backupResponse.status, 200);
  assert.match(backupResponse.headers.get("content-disposition"), /paperlib-full-backup-/);
  const backup = await backupResponse.json();
  assert.equal(backup.format, "paperlib-private-web/full-backup");
  assert.equal(backup.includesPdfFiles, false);
  assert.equal(backup.summary.accounts >= 2, true);
  assert.equal(backup.payload.settings.accounts.some((item) => item.id === account.id && item.email === "backup@example.org" && item.passwordHash.startsWith("scrypt$")), true);
  assert.deepEqual(backup.payload.library.privateTagNames[account.id], ["Private backup tag"]);
  assert.equal(backup.payload.library.folderAbbreviations.transformers, "TR");
  assert.equal(backup.payload.settings.sharedTags.some((tag) => tag.id === sharedBackupTag.id && tag.ownerId === account.id && tag.paperIds.includes(paperId)), true);
  assert.match(JSON.stringify(backup.payload.codexSessions), /Private restored summary/);
  assert.doesNotMatch(JSON.stringify(backup), /%PDF-/);
  assert.equal((await requestAs(userCookie, "/api/admin/backup")).status, 403);
  assert.equal((await requestAs(userCookie, "/api/admin/restore", {
    method: "POST", headers: { Origin: baseUrl }, body: { confirm: "RESTORE ALL DATA", backup },
  })).status, 403);

  const corrupted = structuredClone(backup);
  corrupted.payload.library.papers[0].title = "Checksum tampering";
  const rejected = await request("/api/admin/restore", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { confirm: "RESTORE ALL DATA", backup: corrupted },
  });
  assert.equal(rejected.status, 400);
  assert.equal((await payload(rejected)).error.code, "INVALID_BACKUP");

  await request(`/api/papers/${paperId}`, { method: "PATCH", headers: { Origin: baseUrl }, body: { title: "Temporary changed title" } });
  await request(`/api/settings/accounts/${account.id}`, { method: "DELETE", headers: { Origin: baseUrl } });
  assistantSessions.clear();
  const restored = await request("/api/admin/restore", {
    method: "POST",
    headers: { Origin: baseUrl },
    body: { confirm: "RESTORE ALL DATA", backup },
  });
  assert.equal(restored.status, 200);
  assert.equal((await payload(restored)).data.pdfFilesChanged, false);
  cookie = restored.headers.get("set-cookie").split(";")[0];

  assert.equal(application.store.get(paperId).title, backup.payload.library.papers.find((paper) => paper.id === paperId).title);
  assert.equal((await payload(await request("/api/folders/abbreviations"))).data.transformers, "TR");
  assert.equal(application.settingsStore.accountById(account.id)?.username, "backup-user");
  const restoredSharedTag = (await payload(await request("/api/shared-tags"))).data.find((tag) => tag.id === sharedBackupTag.id);
  assert.equal(restoredSharedTag.owner.id, account.id);
  assert.deepEqual(restoredSharedTag.paperIds, [paperId]);
  assert.match(JSON.stringify(assistantSessions.get(paperId)), /Private restored summary/);
  assert.deepEqual(await fs.readFile(pdfPath), pdfBefore);
  assert.equal((await requestAs(userCookie, "/api/session")).status, 401);
  assert.equal((await request("/api/session")).status, 200);

  await request("/api/shared-tags/" + sharedBackupTag.id, { method: "DELETE", headers: { Origin: baseUrl } });
  await request(`/api/settings/accounts/${account.id}`, { method: "DELETE", headers: { Origin: baseUrl } });
  assistantSessions.clear();
});

test("uploading a PDF creates a record in the configured papers directory", async () => {
  const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Title (Scanned Neural Paper) /Author (Ada Lovelace) /Subject (An embedded abstract) /Keywords (doi:10.5555/neural arXiv:2401.12345) >>\nendobj\n%%EOF\n");
  const response = await request("/api/papers/upload", {
    method: "POST",
    headers: { "Content-Type": "application/pdf", "X-File-Name": encodeURIComponent("Neural Paper.pdf"), Origin: baseUrl },
    body: pdf,
  });
  assert.equal(response.status, 201);
  const paper = (await payload(response)).data;
  assert.equal(paper.title, "Scanned Neural Paper");
  assert.equal(paper.authors, "Ada Lovelace");
  assert.equal(paper.abstract, "An embedded abstract");
  assert.equal(paper.doi, "10.5555/neural");
  assert.equal(paper.arxiv, "2401.12345");
  assert.equal(paper.type, "preprint");
  assert.equal(paper.pdf.name, "Neural Paper.pdf");
  assert.match(paper.pdf.storedName, new RegExp(`^${paper.id}--`));
  assert.equal((await fs.readFile(path.join(application.config.pdfDir, paper.pdf.storedName))).subarray(0, 5).toString(), "%PDF-");
  const duplicate = await request("/api/papers/upload", {
    method: "POST",
    headers: { "Content-Type": "application/pdf", "X-File-Name": encodeURIComponent("Duplicate Neural Paper.pdf"), Origin: baseUrl },
    body: pdf,
  });
  assert.equal(duplicate.status, 409);
  assert.equal((await payload(duplicate)).error.code, "DUPLICATE_PAPER");
  const createdDuplicate = await request("/api/papers/upload", {
    method: "POST",
    headers: { "Content-Type": "application/pdf", "X-File-Name": encodeURIComponent("Duplicate Neural Paper.pdf"), "X-Duplicate-Action": "create", Origin: baseUrl },
    body: pdf,
  });
  assert.equal(createdDuplicate.status, 201);
  const copiedPaper = (await payload(createdDuplicate)).data;
  assert.notEqual(copiedPaper.id, paper.id);
  await request(`/api/papers/${copiedPaper.id}`, { method: "DELETE", headers: { Origin: baseUrl } });
  const removed = await request(`/api/papers/${paper.id}`, { method: "DELETE", headers: { Origin: baseUrl } });
  assert.equal(removed.status, 200);
  await assert.rejects(fs.stat(path.join(application.config.pdfDir, paper.pdf.storedName)));
});

test("BibTeX export and import preserve core metadata", async () => {
  const exported = await request("/api/export/bibtex");
  assert.equal(exported.status, 200);
  assert.match(await exported.text(), /github = \{https:\/\/github\.com\/paperlib\/attention\}/);
  const emptySelection = await request("/api/export/bibtex?ids=");
  assert.equal(emptySelection.status, 200);
  assert.equal(await emptySelection.text(), "");

  const imported = await request("/api/import/bibtex", {
    method: "POST",
    headers: { "Content-Type": "application/x-bibtex", Origin: baseUrl },
    body: "@inproceedings{lecun1998, title={Gradient-Based Learning}, author={Yann LeCun}, year={1998}, github={https://github.com/vision/gradient-code}, keywords={vision, classic}}\n@article{incomplete, title={Missing Author}, year={2020}}",
  });
  assert.equal(imported.status, 200);
  assert.equal((await payload(imported)).data.imported, 1);
  assert.equal((await payload(await request("/api/papers?search=Missing Author"))).data.length, 0);
  const papers = await request("/api/papers?search=Gradient-Based");
  const importedPapers = (await payload(papers)).data;
  assert.equal(importedPapers[0].year, "1998");
  assert.deepEqual(importedPapers[0].githubUrls, ["https://github.com/vision/gradient-code"]);
});

test("JSON backup is valid and deleting a paper removes its PDF", async () => {
  const backup = await request("/api/export/json");
  assert.equal(backup.status, 200);
  assert.equal((await backup.json()).papers.length, 2);
  const storedName = application.store.get(paperId).pdf.storedName;
  const deleted = await request(`/api/papers/${paperId}`, { method: "DELETE", headers: { Origin: baseUrl } });
  assert.equal(deleted.status, 200);
  await assert.rejects(fs.stat(path.join(application.config.pdfDir, storedName)));
});

test("changing the password rotates sessions and keeps private settings out of backups", async () => {
  const oldCookie = cookie;
  const rejected = await request("/api/settings/password", {
    method: "PATCH",
    headers: { Origin: baseUrl },
    body: { currentPassword: "wrong-current-password", newPassword: "changed-password-5678", confirmPassword: "changed-password-5678" },
  });
  assert.equal(rejected.status, 400);
  const weakAdminPassword = await request("/api/settings/password", {
    method: "PATCH",
    headers: { Origin: baseUrl },
    body: { currentPassword: "test-password-1234", newPassword: "adminpass", confirmPassword: "adminpass" },
  });
  assert.equal(weakAdminPassword.status, 400);
  assert.match((await payload(weakAdminPassword)).error.message, /at least 12 characters/);

  const changed = await request("/api/settings/password", {
    method: "PATCH",
    headers: { Origin: baseUrl },
    body: { currentPassword: "test-password-1234", newPassword: "changed-password-5678", confirmPassword: "changed-password-5678" },
  });
  assert.equal(changed.status, 200);
  cookie = changed.headers.get("set-cookie").split(";")[0];
  const staleSession = await fetch(`${baseUrl}/api/session`, { headers: { Cookie: oldCookie } });
  assert.equal(staleSession.status, 401);
  assert.equal((await request("/api/session")).status, 200);

  const oldLogin = await request("/api/session", { method: "POST", body: { password: "test-password-1234" } });
  assert.equal(oldLogin.status, 401);
  const newLogin = await request("/api/session", { method: "POST", body: { password: "changed-password-5678" } });
  assert.equal(newLogin.status, 200);

  const privateSettings = await fs.readFile(path.join(dataDirectory, "settings.json"), "utf8");
  assert.doesNotMatch(privateSettings, /changed-password-5678/);
  const backup = await request("/api/export/json");
  assert.equal(Object.hasOwn(await backup.json(), "passwordHash"), false);
});

test("metadata adapters map allow-listed provider responses", async () => {
  const realFetch = global.fetch;
  let requestedUrl = "";
  try {
    global.fetch = async (url) => {
      requestedUrl = String(url);
      return new Response(JSON.stringify({
        message: {
          title: ["A Test Paper"],
          author: [{ given: "Ada", family: "Lovelace" }],
          type: "journal-article",
          published: { "date-parts": [[2024]] },
          DOI: "10.5555/settings-test",
          "container-title": ["Journal of Tests"],
          abstract: "<jats:p>Safe metadata</jats:p>",
        },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    };
    const results = await lookupMetadata(
      "crossref",
      { enabled: true, email: "owner@example.org" },
      { doi: "https://doi.org/10.5555/settings-test" },
    );
    assert.equal(results[0].title, "A Test Paper");
    assert.equal(results[0].authors, "Ada Lovelace");
    assert.equal(results[0].type, "article");
    assert.equal(results[0].abstract, "Safe metadata");
    assert.match(requestedUrl, /api\.crossref\.org\/works\/10\.5555%2Fsettings-test/);
    assert.match(requestedUrl, /mailto=owner%40example\.org/);

    global.fetch = async () => new Response(JSON.stringify({
      message: {
        title: ["An ECCV Paper"],
        author: [{ given: "Ada", family: "Lovelace" }],
        type: "book-chapter",
        issued: { "date-parts": [[2024]] },
        DOI: "10.1007/eccv-test",
        "container-title": ["Lecture Notes in Computer Science", "Computer Vision – ECCV 2024"],
      },
    }), { status: 200, headers: { "Content-Type": "application/json" } });
    const eccvResults = await lookupMetadata("crossref", { enabled: true }, { doi: "10.1007/eccv-test" });
    assert.equal(eccvResults[0].journal, "Computer Vision – ECCV 2024");
    assert.equal(eccvResults[0].series, "Lecture Notes in Computer Science");
    assert.equal(eccvResults[0].year, "2024");
  } finally {
    global.fetch = realFetch;
  }
});

test("OpenAlex and DBLP provider records map into Paperlib metadata", () => {
  const openAlex = mapOpenAlexWork({
    id: "https://openalex.org/W1",
    title: "Open Graph Paper",
    type: "proceedings-article",
    publication_year: 2026,
    doi: "https://doi.org/10.5555/openalex",
    authorships: [{ author: { display_name: "Ada Lovelace" } }, { author: { display_name: "Alan Turing" } }],
    abstract_inverted_index: { Graphs: [0], help: [1] },
    primary_location: {
      landing_page_url: "https://example.org/open-graph",
      source: { display_name: "Test Conference", type: "conference", issn_l: "1234-5678" },
    },
    biblio: { volume: "4", issue: "2", first_page: "10", last_page: "19" },
  });
  assert.equal(openAlex.title, "Open Graph Paper");
  assert.equal(openAlex.authors, "Ada Lovelace and Alan Turing");
  assert.equal(openAlex.type, "inproceedings");
  assert.equal(openAlex.abstract, "Graphs help");
  assert.equal(openAlex.doi, "10.5555/openalex");
  assert.equal(openAlex.journal, "Test Conference");
  assert.equal(openAlex.pages, "10-19");

  const dblp = mapDblpHit({
    info: {
      title: "A DBLP Paper.",
      authors: { author: [{ text: "Ada Lovelace" }, "Alan Turing"] },
      type: "Conference and Workshop Papers",
      venue: "WACV",
      year: "2026",
      doi: "10.5555/dblp",
      ee: "https://doi.org/10.5555/dblp",
      pages: "20-29",
    },
  });
  assert.equal(dblp.title, "A DBLP Paper");
  assert.equal(dblp.authors, "Ada Lovelace and Alan Turing");
  assert.equal(dblp.type, "inproceedings");
  assert.equal(dblp.journal, "WACV");
  assert.equal(dblp.url, "https://doi.org/10.5555/dblp");
});

test("legacy ratings migrate once into Admin priority and stay cleared after restart", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "paperlib-priority-migration-"));
  const databaseFile = path.join(directory, "library.json");
  const pdfDir = path.join(directory, "papers");
  const id = "legacy-priority-paper";
  const timestamp = new Date().toISOString();
  try {
    await fs.writeFile(databaseFile, JSON.stringify({
      version: 3,
      papers: [{ id, title: "Legacy rated paper", rating: 4, folders: ["Assigned legacy tag"], createdAt: timestamp, updatedAt: timestamp }],
      folders: ["Assigned legacy tag", "Orphan legacy tag"],
    }));
    const migrated = new LibraryStore({ databaseFile, pdfDir });
    await migrated.initialize();
    assert.equal(migrated.get(id).priorityByOwner.admin, 2);
    assert.deepEqual(migrated.listFolders(), ["Assigned legacy tag"]);
    assert.deepEqual(JSON.parse(await fs.readFile(databaseFile, "utf8")).folders, ["Assigned legacy tag"]);
    await migrated.setPriority(id, "admin", 0);

    const reloaded = new LibraryStore({ databaseFile, pdfDir });
    await reloaded.initialize();
    assert.deepEqual(reloaded.get(id).priorityByOwner, {});
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("OpenAlex and DBLP lookups use their documented endpoints", async () => {
  const realFetch = global.fetch;
  const requests = [];
  try {
    global.fetch = async (url, options = {}) => {
      requests.push({ url: String(url), headers: options.headers ?? {} });
      if (String(url).includes("api.openalex.org")) {
        return new Response(JSON.stringify({ results: [{ title: "OpenAlex Lookup", publication_year: 2026 }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ result: { hits: { hit: [{ info: { title: "DBLP Lookup.", year: "2026" } }] } } }), { status: 200 });
    };
    const openAlex = await lookupMetadata("openAlex", { enabled: true, apiKey: "test-openalex-key" }, { doi: "10.5555/openalex-lookup" });
    const dblp = await lookupMetadata("dblp", { enabled: true }, { title: "Unique DBLP lookup title" });
    assert.equal(openAlex[0].title, "OpenAlex Lookup");
    assert.equal(dblp[0].title, "DBLP Lookup");
    assert.match(requests[0].url, /^https:\/\/api\.openalex\.org\/works\?/);
    assert.match(requests[0].url, /filter=doi%3A10\.5555%2Fopenalex-lookup/);
    assert.equal(requests[0].headers.Authorization, "Bearer test-openalex-key");
    assert.match(requests[1].url, /^https:\/\/dblp\.org\/search\/publ\/api\?/);
    assert.match(requests[1].url, /format=json/);
  } finally {
    global.fetch = realFetch;
  }
});

test("GitHub repository links are canonical, deduplicated, and limited to repository paths", () => {
  assert.equal(canonicalGithubUrl("https://github.com/PaperLib/PaperLib.git?tab=readme"), "https://github.com/PaperLib/PaperLib");
  assert.equal(canonicalGithubUrl("www.github.com/acmlab/code."), "https://github.com/acmlab/code");
  assert.equal(canonicalGithubUrl("https://github.com/features/actions"), "");
  assert.deepEqual(githubUrlsFrom(
    "Code: github.com/PaperLib/PaperLib.git and https://github.com/paperlib/paperlib/issues/1",
    ["https://github.com/another/project#readme", "javascript:alert(1)"],
  ), [
    "https://github.com/PaperLib/PaperLib",
    "https://github.com/another/project",
  ]);
});

test("scholarly HTML metadata is extracted without downloading a PDF", async () => {
  const metadata = extractPaperMetadata(`<!doctype html><html><head>
    <meta content="A &amp; B Paper" name="citation_title">
    <meta name="citation_author" content="Ada Lovelace">
    <meta name="citation_author" content="Alan Turing">
    <meta name="citation_publication_date" content="2025/03/01">
    <meta name="citation_conference_title" content="TestConf">
    <meta name="citation_doi" content="https://doi.org/10.5555/example">
    <meta name="citation_firstpage" content="10">
    <meta name="citation_lastpage" content="19">
    <meta name="citation_pdf_url" content="https://papers.example/paper.pdf">
    <a href="https://github.com/acmlab/paper-code/tree/main">Project code</a>
  </head></html>`, "https://papers.example/article");
  assert.equal(metadata.title, "A & B Paper");
  assert.equal(metadata.authors, "Ada Lovelace and Alan Turing");
  assert.equal(metadata.year, "2025");
  assert.equal(metadata.type, "inproceedings");
  assert.equal(metadata.doi, "10.5555/example");
  assert.equal(metadata.pages, "10--19");
  assert.equal(metadata.url, "https://papers.example/article");
  assert.equal(Object.hasOwn(metadata, "pdf"), false);
  assert.deepEqual(metadata.githubUrls, ["https://github.com/acmlab/paper-code"]);

  const preprint = extractPaperMetadata(`<meta name="citation_title" content="A Preprint">
    <meta name="citation_arxiv_id" content="2401.12345">`, "https://arxiv.org/abs/2401.12345");
  assert.equal(preprint.arxiv, "2401.12345");
  assert.equal(preprint.type, "preprint");
});

test("publisher pages map IEEE, Elsevier, and JSON-LD metadata", () => {
  const ieee = extractPaperMetadata(`<meta name="citation_title" content="IEEE Vision Paper">
    <meta name="citation_author" content="Ada Lovelace">
    <meta name="citation_conference_title" content="IEEE/CVF Conference on Computer Vision and Pattern Recognition">
    <meta name="citation_date" content="2026/06/01">
    <meta name="citation_doi" content="10.1109/CVPR.2026.12345">`, "https://ieeexplore.ieee.org/document/12345");
  assert.equal(ieee.title, "IEEE Vision Paper");
  assert.equal(ieee.journal, "IEEE/CVF Conference on Computer Vision and Pattern Recognition");
  assert.equal(ieee.doi, "10.1109/CVPR.2026.12345");

  const elsevier = extractPaperMetadata(`<meta name="dc.title" content="Elsevier Vision Paper">
    <meta name="dc.contributor.author" content="Grace Hopper">
    <meta name="prism.publicationName" content="Pattern Recognition">
    <meta name="prism.coverDate" content="2025-11-01">
    <meta name="prism.doi" content="10.1016/j.patcog.2025.111234">`, "https://www.sciencedirect.com/science/article/pii/S0031320325000012");
  assert.equal(elsevier.authors, "Grace Hopper");
  assert.equal(elsevier.year, "2025");
  assert.equal(elsevier.journal, "Pattern Recognition");

  const structured = extractPaperMetadata(`<script type="application/ld+json">{"@type":"ScholarlyArticle","headline":"Structured Publisher Paper","author":[{"name":"Alan Turing"}],"datePublished":"2024-03-02","isPartOf":{"name":"Machine Vision"},"identifier":"https://doi.org/10.1000/structured"}</script>`, "https://link.springer.com/article/structured");
  assert.equal(structured.title, "Structured Publisher Paper");
  assert.equal(structured.authors, "Alan Turing");
  assert.equal(structured.journal, "Machine Vision");
  assert.equal(structured.doi, "10.1000/structured");
});

test("link scraping blocks private networks and limits itself to HTML", async () => {
  assert.equal(isPrivateAddress("127.0.0.1"), true);
  assert.equal(isPrivateAddress("192.168.1.8"), true);
  assert.equal(isPrivateAddress("8.8.8.8"), false);
  await assert.rejects(
    scrapePaperUrl("http://private.example/paper", { resolver: async () => [{ address: "10.0.0.2", family: 4 }] }),
    /Private or local network URLs/,
  );
  const metadata = await scrapePaperUrl("https://public.example/paper", {
    resolver: async () => [{ address: "8.8.8.8", family: 4 }],
    fetcher: async () => new Response('<meta name="citation_title" content="Public Test">', { headers: { "Content-Type": "text/html" } }),
  });
  assert.equal(metadata.title, "Public Test");
});

test("PDF Info fields and arXiv Atom feeds map into Paperlib metadata", () => {
  const pdf = extractPdfMetadata(Buffer.from("%PDF-1.7\n<< /Title <FEFF004100200054006500730074> /Author (Ada\\ Lovelace) /Subject (Summary) /URI (https://github.com/acmlab/pdf-code) >>\n"));
  assert.equal(pdf.title, "A Test");
  assert.equal(pdf.authors, "Ada Lovelace");
  assert.equal(pdf.abstract, "Summary");
  assert.equal(arxivIdFrom("https://arxiv.org/pdf/2401.12345v2.pdf"), "2401.12345");
  assert.equal(arxivIdFrom("https://doi.org/10.48550/arXiv.2004.10934"), "2004.10934");

  assert.deepEqual(pdf.githubUrls, ["https://github.com/acmlab/pdf-code"]);
  const papers = parseArxivFeed(`<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
    <entry><id>https://arxiv.org/abs/2401.12345v2</id><published>2024-01-20T00:00:00Z</published>
    <title> A Test Preprint </title><summary> Abstract text. Code: https://github.com/acmlab/arxiv-code </summary>
    <author><name>Ada Lovelace</name></author><author><name>Alan Turing</name></author>
    <arxiv:doi>10.5555/arxiv-test</arxiv:doi><arxiv:journal_ref>Journal of Tests</arxiv:journal_ref></entry>
  </feed>`);
  assert.equal(papers[0].title, "A Test Preprint");
  assert.equal(papers[0].authors, "Ada Lovelace and Alan Turing");
  assert.equal(papers[0].year, "2024");
  assert.equal(papers[0].type, "preprint");
  assert.equal(papers[0].arxiv, "2401.12345");
  assert.equal(papers[0].doi, "10.5555/arxiv-test");
  assert.equal(papers[0].journal, "Journal of Tests");
  assert.deepEqual(papers[0].githubUrls, ["https://github.com/acmlab/arxiv-code"]);
});

test("Google Scholar integration creates only an official search URL", () => {
  const url = googleScholarSearchUrl({ doi: "https://doi.org/10.5555/example", title: "Ignored title" });
  assert.equal(url, "https://scholar.google.com/scholar?q=10.5555%2Fexample");
});

test("A backup larger than the restore limit is flagged on download and refused on restore with the setting to change", async () => {
  const original = application.config.maxBackupBytes;
  application.config.maxBackupBytes = 1024;
  try {
    const download = await request("/api/admin/backup");
    assert.equal(download.status, 200);
    assert.equal(download.headers.get("x-litralib-restore-limit-bytes"), "1024");
    assert.equal(download.headers.get("x-litralib-backup-exceeds-restore-limit"), "true");
    const settings = (await payload(await request("/api/settings"))).data;
    assert.equal(settings.backupRestoreLimitBytes, 1024);
    const restore = await request("/api/admin/restore", { method: "POST", headers: { Origin: baseUrl }, body: { confirm: "RESTORE ALL DATA", backup: { padding: "x".repeat(4096) } } });
    assert.equal(restore.status, 413);
    assert.match((await payload(restore)).error.message, /PAPERLIB_MAX_BACKUP_BYTES/);
  } finally {
    application.config.maxBackupBytes = original;
  }
  assert.equal((await request("/api/admin/backup")).headers.get("x-litralib-backup-exceeds-restore-limit"), null);
});

test("Library cards show an insight summary only to accounts allowed to read insights", async () => {
  const login = async (username, password) => (await requestAs("", "/api/session", { method: "POST", body: { username, password } })).headers.get("set-cookie").split(";")[0];
  for (const account of [{ username: "card-user", role: "user", password: "card-user-pass-1" }, { username: "card-visitor", role: "visitor", password: "card-visitor-pass-1" }]) {
    assert.equal((await request("/api/settings/accounts", { method: "POST", headers: { Origin: baseUrl }, body: account })).status, 201);
  }
  const cardPaperId = (await application.store.create({ title: "Card permission fixture", authors: "Fixture", abstract: "Abstract text." })).id;
  const previous = application.paperAssistant.data;
  application.paperAssistant.data = { sessions: { [cardPaperId]: { pi: { summary: { tldr: "Private insight summary for the card." } } } } };
  try {
    const cardFor = async (session) => (await payload(await requestAs(session, "/api/papers"))).data.find((paper) => paper.id === cardPaperId);
    assert.equal((await cardFor(cookie)).insightTldr, "Private insight summary for the card.");
    assert.equal(typeof (await cardFor(cookie)).discussionCount, "number");
    const userSession = await login("card-user", "card-user-pass-1");
    const visitorSession = await login("card-visitor", "card-visitor-pass-1");
    assert.equal(application.settingsStore.data.piInsightsShared, false);
    assert.equal((await cardFor(userSession)).insightTldr, "", "Users see insights only when Admin shares them");
    assert.equal((await cardFor(visitorSession)).insightTldr, "");
    await application.settingsStore.setPiInsightsShared(true);
    assert.equal((await cardFor(userSession)).insightTldr, "Private insight summary for the card.");
    assert.equal((await cardFor(visitorSession)).insightTldr, "", "Visitors never see insight summaries");
  } finally {
    await application.settingsStore.setPiInsightsShared(false);
    if (previous === undefined) delete application.paperAssistant.data; else application.paperAssistant.data = previous;
    for (const username of ["card-user", "card-visitor"]) await application.settingsStore.deleteAccount(application.settingsStore.accountByUsername(username).id);
  }
});

test("Paper page data follows each role's permissions", async () => {
  const login = async (username, password) => (await requestAs("", "/api/session", { method: "POST", body: { username, password } })).headers.get("set-cookie").split(";")[0];
  for (const account of [{ username: "page-user", role: "user", password: "page-user-pass-1" }, { username: "page-visitor", role: "visitor", password: "page-visitor-pass-1" }]) {
    assert.equal((await request("/api/settings/accounts", { method: "POST", headers: { Origin: baseUrl }, body: account })).status, 201);
  }
  const paper = await application.store.create({ title: "Paper page permission fixture", authors: "Fixture Author", abstract: "Abstract text.", year: "2024" });
  const adminId = application.settingsStore.accountByUsername("admin")?.id ?? "admin";
  const userId = application.settingsStore.accountByUsername("page-user").id;
  const previous = application.paperAssistant.data;
  const summary = { tldr: "Insight summary for the page.", problem: ["The problem."], method: ["Step one."], results: ["It works."], limitations: ["Small data."], takeaways: ["Use it."], keywords: ["fixture"], fingerprint: paperFingerprint(application.store.get(paper.id)), createdAt: "2026-11-01T00:00:00.000Z" };
  application.paperAssistant.data = { sessions: { [paper.id]: { pi: { summary } } } };
  const workspaces = application.settingsStore.data.researchWorkspaces ??= [];
  const mapRecord = (id, ownerId, question) => ({ id, ownerId, question, subquestions: [], paperIds: [paper.id], findings: [], revision: 1, createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z" });
  workspaces.push(mapRecord("00000000-0000-4000-8000-0000000000a1", adminId, "Admin's question about the fixture"), mapRecord("00000000-0000-4000-8000-0000000000b2", userId, "User's question about the fixture"));
  try {
    const pageFor = async (session, id = paper.id) => requestAs(session, `/api/papers/${id}/page`);
    const userSession = await login("page-user", "page-user-pass-1");
    const visitorSession = await login("page-visitor", "page-visitor-pass-1");
    assert.equal((await requestAs(cookie, `/api/papers/${paper.id}/reading-status`, { method: "PATCH", headers: { Origin: baseUrl }, body: { status: "reading" } })).status, 200);
    assert.equal((await requestAs(userSession, `/api/papers/${paper.id}/reading-status`, { method: "PATCH", headers: { Origin: baseUrl }, body: { status: "want" } })).status, 200);

    const admin = (await payload(await pageFor(cookie))).data;
    assert.equal(admin.paper.title, "Paper page permission fixture");
    assert.equal(admin.paper.readingStatus, "reading");
    assert.equal(admin.insight.status, "current");
    assert.equal(admin.insight.summary.tldr, "Insight summary for the page.");
    assert.deepEqual(admin.insight.summary.method, ["Step one."]);
    assert.equal(admin.insight.summary.fingerprint, undefined, "only the reading fields leave the server");
    assert.deepEqual(admin.researchMaps.map((map) => map.question), ["Admin's question about the fixture"], "only your own research maps");
    assert.equal(admin.paper.readingStatusByOwner, undefined);

    const user = (await payload(await pageFor(userSession))).data;
    assert.equal(user.insight.status, "restricted", "Users read insights only when Admin shares them");
    assert.equal(user.insight.summary, undefined);
    assert.equal(user.paper.readingStatus, "want", "each account sees only its own reading status");
    assert.deepEqual(user.researchMaps.map((map) => map.question), ["User's question about the fixture"]);

    const visitor = (await payload(await pageFor(visitorSession))).data;
    assert.equal(visitor.insight.status, "restricted");
    assert.equal(visitor.paper.readingStatus, "");
    assert.deepEqual(visitor.researchMaps, []);
    assert.equal(visitor.paper.owner.name, "Contributor");

    await application.settingsStore.setPiInsightsShared(true);
    assert.equal((await payload(await pageFor(userSession))).data.insight.status, "current");
    assert.equal((await payload(await pageFor(visitorSession))).data.insight.status, "restricted", "Visitors never see insights");

    application.store.get(paper.id).abstract = "A changed abstract.";
    const outdated = (await payload(await pageFor(cookie))).data.insight;
    assert.equal(outdated.status, "outdated", "an insight written for an older version is labelled outdated");
    assert.equal(outdated.summary.tldr, "Insight summary for the page.");

    assert.equal((await pageFor(cookie, "00000000-0000-4000-8000-00000000ffff")).status, 404);
    assert.equal((await pageFor("")).status, 401);
  } finally {
    await application.settingsStore.setPiInsightsShared(false);
    application.settingsStore.data.researchWorkspaces = workspaces.filter((item) => !item.question.endsWith("about the fixture"));
    if (previous === undefined) delete application.paperAssistant.data; else application.paperAssistant.data = previous;
    for (const username of ["page-user", "page-visitor"]) await application.settingsStore.deleteAccount(application.settingsStore.accountByUsername(username).id);
  }
});

test("Paper page addresses ask for sign-in and /abs/ finds papers by arXiv ID", async () => {
  const older = await application.store.create({ title: "Paper address fixture", authors: "Fixture", arxiv: "arXiv:2501.01234v1" });
  const newer = await application.store.create({ title: "Paper address duplicate", authors: "Fixture", arxiv: "https://arxiv.org/abs/2501.01234v3" });
  try {
    const signedOut = await requestAs("", `/paper/${older.id}`, { redirect: "manual" });
    assert.equal(signedOut.status, 303);
    assert.equal(signedOut.headers.get("location"), `/#next=${encodeURIComponent(`/paper/${older.id}`)}`);
    const absSignedOut = await requestAs("", "/abs/2501.01234", { redirect: "manual" });
    assert.equal(absSignedOut.status, 303, "signed-out visitors learn nothing about which papers exist");

    // There is no separate paper page: the address opens the paper's details in the library.
    const page = await requestAs(cookie, `/paper/${older.id}`, { redirect: "manual" });
    assert.equal(page.status, 302);
    assert.equal(page.headers.get("location"), `/#paper=${older.id}`);
    const comment = "11111111-2222-4333-8444-555555555555";
    assert.equal((await requestAs(cookie, `/paper/${older.id}?comment=${comment}&target=slides`, { redirect: "manual" })).headers.get("location"), `/#paper=${older.id}&comment=${comment}&target=slides`, "reply links keep their comment");
    assert.equal((await requestAs(cookie, `/paper/${older.id}?comment=../x`, { redirect: "manual" })).headers.get("location"), `/#paper=${older.id}`);
    // The PDF reading view stays.
    const view = await requestAs(cookie, `/paper/${older.id}?view=paper&page=2`, { redirect: "manual" });
    assert.equal(view.status, 200);
    assert.match(view.headers.get("content-type"), /text\/html/);
    assert.match(await view.text(), /paper-page\.js/);
    assert.equal((await requestAs(cookie, `/paper/${older.id}`, { method: "POST", headers: { Origin: baseUrl }, redirect: "manual" })).status, 405);

    const abs = await requestAs(cookie, "/abs/2501.01234v2", { redirect: "manual" });
    assert.equal(abs.status, 302);
    assert.equal(abs.headers.get("location"), `/#paper=${older.id}`, "the first-added copy wins");
    assert.equal((await requestAs(cookie, "/abs/2501.99999", { redirect: "manual" })).status, 404);
    assert.equal((await requestAs(cookie, "/paper/not-a-paper-id", { redirect: "manual" })).status, 404);
  } finally {
    for (const paper of [older, newer]) await application.store.remove(paper.id);
  }
});

test("Paper thumbnails follow PDF access and never block on rendering", async () => {
  // A stored PDF that cannot be rendered here: the request answers promptly instead of waiting.
  const local = await application.store.create({ title: "Thumbnail local fixture", authors: "Fixture" });
  await fs.mkdir(application.config.pdfDir, { recursive: true });
  await fs.writeFile(path.join(application.config.pdfDir, "thumbnail-fixture.pdf"), "%PDF-1.4\n%%EOF\n");
  application.store.get(local.id).pdf = { name: "thumbnail-fixture.pdf", storedName: "thumbnail-fixture.pdf", size: 15 };
  await application.store.persist();
  const pending = await request(`/api/papers/${local.id}/thumbnail`);
  assert.equal(pending.status, 404);
  assert.equal((await payload(pending)).error.code, "THUMBNAIL_PENDING");
  const visitor = (await payload(await request("/api/settings/accounts", { method: "POST", headers: { Origin: baseUrl }, body: { username: "thumb-visitor", role: "visitor", password: "thumb-visitor-pass" } }))).data;
  const visitorSession = (await requestAs("", "/api/session", { method: "POST", body: { username: "thumb-visitor", password: "thumb-visitor-pass" } })).headers.get("set-cookie").split(";")[0];
  const onlineOnly = await application.store.create({ title: "Thumbnail online fixture", authors: "Fixture", url: "https://arxiv.org/abs/2401.00001" });
  const visitorThumbnail = await requestAs(visitorSession, `/api/papers/${onlineOnly.id}/thumbnail`);
  assert.equal((await payload(visitorThumbnail)).error.code, "THUMBNAIL_UNAVAILABLE", "Visitors cannot use online PDFs, so they get no online thumbnail");
  await application.settingsStore.deleteAccount(visitor.id);
  const noSource = await application.store.create({ title: "No source fixture", authors: "Fixture" });
  assert.equal((await payload(await request(`/api/papers/${noSource.id}/thumbnail`))).error.code, "THUMBNAIL_UNAVAILABLE");
});

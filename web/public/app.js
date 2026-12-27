import { applyTheme, watchTheme, THEMES } from "./theme.js?v=2026-11-readray-1";
import { arrive, depart, departure, enterWorkspace, installDialogMotion, withMotion } from "./workspace-motion.js?v=4-shadow";
installDialogMotion();
import {createAiConnectionView} from "./ai-connection-view.js?v=5";
import { compileLibraryQuery, paperSearchScore } from "./library-search.js?v=0.29.0-search-1";
import { DEFAULT_IDLE_MINUTES as DEFAULT_AUTO_LOGOUT_MINUTES, normalizeIdleMinutes as normalizedAutoLogoutMinutes, idleDurationLabel } from "./session-policy.js?v=1";
import {createAgentTokensView} from "./agent-tokens-view.js?v=1";
import {createReadingSettingsView} from "./reading-settings-view.js?v=2026-11-readray-1";
import { createInvitesView, inviteFromHash, INVITE_ROLE_LABELS } from "./invites-view.js?v=1";
import { libraryViewKey, paperCard, readLibraryView, renderPaperCards } from "./paper-cards.js?v=7-about";
import { suggestNext, suggestionLine } from "./reading-suggestions.js?v=2";
import { activeLibraryFilterCount, EMPTY_LIBRARY_FILTERS, matchesLibraryFilters, normalizeLibraryFilters, renderFilterPanel } from "./library-filters.js?v=1";
import { rankPaperConnections } from "./paper-graph-model.js?v=0.26.0-insights-1";
import {createPiModelChoice} from "./pi-model-choice.js?v=3";
import { modelTokenAverage, modelTokenSummary } from "./pi-token-estimate.js?v=1";
import { allowanceSummary, createPiAllowanceView } from "./pi-allowance-view.js?v=1";
import { createLlmDefaultView } from "./llm-default-view.js?v=1";
import { createWriterAgentSettings } from "./writer-agent-settings.js?v=2";
import { createWriterTemplatesSettings } from "./writer-templates-settings.js?v=1";
import {openResearchPage} from "./research-page-link.js?v=1";
import { accountImportCsvTemplate, parseAccountImport } from "./account-import.js?v=0.22.0";
import { safariCaptureBookmarklet } from "./safari-capture.js?v=0.22.0";
import { displayAuthorNames } from "./author-search.js?v=0.22.0";
import { captureClearedUrl, readBrowserCapture } from "./browser-capture.js?v=0.22.0";
import { CITATION_STYLES, formatCitation } from "./citations.js?v=0.22.0";
import { fuzzyTextScore, paperMatchesSearch, parseCommandPaletteQuery, rankCommandPalettePapers } from "./command-palette.js?v=0.29.0-search-1";
import { mergeMetadataCandidates } from "./metadata-candidates.js?v=0.22.0";
import { metadataQueryFromSearch } from "./metadata-query.js?v=0.22.0";
import { bulkPaperPermissions } from "./paper-actions.js?v=0.22.0";
import { onlinePdfSources } from "./online-sources.js?v=0.24.0-reader-agent-1";
import { abbreviatedCollection } from "./paper-collection.js?v=0.22.0";
import { arxivUrl, directPaperUrl, doiUrl, officialPaperUrl, paperArxivUrl, paperLandingUrl } from "./paper-links.js?v=0.22.0";
import { DEFAULT_PAPER_SORT, nextTableHeaderSort, sortPapers, validPaperSort } from "./paper-sort.js?v=0.22.0";
import { sendToDesktopPaperlib } from "./paperlib-desktop.js?v=0.22.0";
import { ACCOUNT_PASSWORD_MIN_LENGTH, passwordMinimumForRole } from "./password-policy.js?v=0.22.0";
import { piSourceEligibility } from "./pi-source.js?v=0.24.0-reader-agent-1";
import { initializePanelWidths } from "./panel-widths.js?v=0.22.0";
import { initializeSidebarCollapse } from "./sidebar-state.js?v=0.27.0-motion-2";
import { paperViewHref } from "./paper-view.js?v=2026-11-readray-1";
import { addToMap } from "./add-to-map.js?v=2";
import { slideMenu } from "./slide-menu.js?v=3-motion";
import { canApply, libraryTags, paperTagKeys } from "./tag-model.js?v=3";
import { applyTag, createTag, removeTag, setTagColor, setTagOrder, suggestTag } from "./tag-actions.js?v=3";
import { renderTagSidebar, openTagContextMenu, openNewTagDialog, tagDot } from "./tag-sidebar.js?v=5";
import { openTagMenu } from "./tag-menu.js?v=4";
import { nextPathFromHash, paperCommentFromHash, paperIdFromHash, paperInterfaceLink, readIdFromHash, readPageFromHash, readSourceFromHash, readAnnotationFromHash } from "./paper-interface-link.js?v=2026-11-readray-1";
import { canGeneratePi, canAskPi, canReadPi, piWeeklyLimit } from "./pi-permissions.js?v=0.22.0";
import { generatedSlidesSection } from "./generated-slides.js?v=2026-12-pi-tabs-1";
import { piTabs } from "./pi-tabs.js?v=1";
import { importPdfs, installPdfDrop } from "./pdf-import.js?v=1";
import { renderMathIn } from "./math-render.js?v=0.31.0-math-3";
import { communitySection } from "./community-comments.js?v=0.31.0-mentions-1";
import { createTagCurator } from "./tag-curator.js?v=0.24.0-selection-1";
import { isTagFilterKind, paperMatchesTagFilters, tagFilterKey, toggleTagFilter } from "./tag-filters.js?v=0.22.0";
import { createDiscoveryView } from "./discovery.js?v=4";

const browserCaptureRequested = new URLSearchParams(window.location.search).get("paperlibCapture") === "1";
let pendingBrowserCapture = readBrowserCapture(window.location.search);
if (browserCaptureRequested) history.replaceState(null, "", captureClearedUrl(window.location));
let pendingPaperLink = paperIdFromHash(window.location.hash), pendingPaperComment = paperCommentFromHash(window.location.hash);
let pendingReadLink = readIdFromHash(window.location.hash);
// Links wait for the paper list: one followed while it is still loading is opened once it arrives.
let papersLoaded = false, signOuts = 0;
let pendingReadPage = readPageFromHash(window.location.hash);
let pendingReadSource = readSourceFromHash(window.location.hash), pendingReadAnnotation = readAnnotationFromHash(window.location.hash);
// Writer's quote links ("#read=…&source=…") open the paper view, which has Ask, Notes and Keep as evidence beside the
// PDF. The library's own read links never name a source, so they keep opening the reader here.
function openWriterReadLink(hash) {
  const id = readIdFromHash(hash), source = readSourceFromHash(hash);
  if (!id || !source) return false;
  window.location.replace(paperViewHref(id, readPageFromHash(hash), { source, annotation: readAnnotationFromHash(hash) }));
  return true;
}
if (openWriterReadLink(window.location.hash)) pendingReadLink = pendingPaperLink = null;
// A signed-out visit to /paper/<id> comes back here as "#next=/paper/<id>"; go there once signed in.
let pendingNextPath = nextPathFromHash(window.location.hash);
if (pendingNextPath) history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
function followNextPath() {
  if (!pendingNextPath) return false;
  const next = pendingNextPath;
  pendingNextPath = "";
  window.location.assign(next);
  return true;
}

const DEFAULT_PDF_UPLOAD_MAX_BYTES = 10 * 1024 * 1024 - 1;

const DEFAULT_FONT_SIZE = 14;
const LAYOUT_STORAGE_KEY = "paperlib-layout";
const CLOSE_CAPTURE_TAB_STORAGE_KEY = "paperlib-close-capture-tab-after-save";

function storedLayout() {
  try {
    const value = localStorage.getItem(LAYOUT_STORAGE_KEY);
    return ["horizontal", "vertical"].includes(value) ? value : "auto";
  } catch { return "auto"; }
}

function applyLayout(value = storedLayout()) {
  const layout = ["horizontal", "vertical"].includes(value) ? value : "auto";
  document.documentElement.dataset.layout = layout;
  return layout;
}

function storedFontSize() {
  try { return Number(localStorage.getItem("paperlib-font-size")) || DEFAULT_FONT_SIZE; } catch { return DEFAULT_FONT_SIZE; }
}

function applyFontSize(value = storedFontSize()) {
  const normalized = Math.min(20, Math.max(12, Math.round(Number(value) || DEFAULT_FONT_SIZE)));
  document.documentElement.style.setProperty("--font-size-offset", `${normalized - DEFAULT_FONT_SIZE}px`);
  document.documentElement.dataset.fontSize = String(normalized);
  return normalized;
}

function storedAutoLogoutMinutes() {
  try { return normalizedAutoLogoutMinutes(localStorage.getItem("paperlib-auto-logout-minutes")); }
  catch { return DEFAULT_AUTO_LOGOUT_MINUTES; }
}

function storedCloseCaptureTabAfterSave() {
  try { return localStorage.getItem(CLOSE_CAPTURE_TAB_STORAGE_KEY) === "true"; }
  catch { return false; }
}

function storedSessionActivityAt() {
  try {
    const timestamp = Number(localStorage.getItem("paperlib-last-session-activity"));
    return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : Date.now();
  } catch {
    return Date.now();
  }
}

function saveSessionActivity() {
  try { localStorage.setItem("paperlib-last-session-activity", String(lastSessionActivityAt)); } catch {}
}

let autoLogoutTimer;
let autoLogoutRunning = false;
let lastSessionActivityAt = storedSessionActivityAt();
let lastServerActivityAt = 0;
let serverActivityPending = false;

async function syncSessionActivity(force = false) {
  if (!state.identity || (elements.app.hidden && elements.discovery.hidden) || serverActivityPending) return;
  if (!force && Date.now() - lastServerActivityAt < 60_000) return;
  serverActivityPending = true;
  try {
    await api("/api/session/activity", { method: "PUT", body: { idleMinutes: storedAutoLogoutMinutes() } });
    lastServerActivityAt = Date.now();
  } catch (error) {
    if (force && error.status !== 401) toast("Could not update server automatic lock. Please retry.", true);
  } finally { serverActivityPending = false; }
}

async function lockLibrary(message = "") {
  if (autoLogoutRunning) return;
  autoLogoutRunning = true;
  clearTimeout(autoLogoutTimer);
  try { await api("/api/session", { method: "DELETE" }); } catch {}
  showLogin();
  if (message) toast(message);
  autoLogoutRunning = false;
}

function scheduleAutoLogout() {
  clearTimeout(autoLogoutTimer);
  if (!state.identity || (elements.app.hidden && elements.discovery.hidden)) return;
  const minutes = storedAutoLogoutMinutes();
  const remaining = minutes * 60000 - (Date.now() - lastSessionActivityAt);
  if (remaining <= 0) {
    void lockLibrary(`Locked after ${idleDurationLabel(minutes)} of inactivity.`);
    return;
  }
  autoLogoutTimer = setTimeout(() => scheduleAutoLogout(), remaining);
}

window.addEventListener("storage", event => {
  if (event.key === "paperlib-session-account" && state.identity && event.newValue !== state.identity.accountId) {
    if (event.newValue) location.reload();
    else showLogin();
    return;
  }
  if (event.key !== "paperlib-last-session-activity" || !state.identity) return;
  const timestamp = Number(event.newValue);
  if (Number.isFinite(timestamp) && timestamp > lastSessionActivityAt && timestamp <= Date.now() + 5000) {
    lastSessionActivityAt = timestamp;
    scheduleAutoLogout();
  }
});

function recordSessionActivity() {
  if (!state.identity || (elements.app.hidden && elements.discovery.hidden)) return;
  lastSessionActivityAt = Date.now();
  saveSessionActivity();
  scheduleAutoLogout();
  void syncSessionActivity();
}

applyTheme();
applyFontSize();
applyLayout();
watchTheme();

const state = {
  papers: [],
  identity: null,
  capabilities: { pdfUpload: false, slidesUpload: false, pdfUploadMaxBytes: DEFAULT_PDF_UPLOAD_MAX_BYTES, profileEdit: false },
  selectedId: null,
  filter: { kind: "all", value: "" },
  tagFilters: [],
  libraryFilters: { ...EMPTY_LIBRARY_FILTERS },
  search: "",
  settings: null,
  passwordHintsEnabled: false,
  lastExternalQuery: "",
  selectedIds: new Set(),
  selectedAccountIds: new Set(),
  accountFilters: { query: "", role: "all", status: "all" },
  folders: [],
  folderAbbreviations: {},
  privateTags: [],
  sharedTags: [],
  tagPreferences: { colors: {}, order: [] },
  sharedTagRecipients: [],
  editingSharedTagId: "",
  sort: DEFAULT_PAPER_SORT,
  headerSortCycle: { field: "", step: 0 },
  settingsCategory: "account",
  usersCategory: "requests",
};

const elements = {
  app: document.querySelector("#app"),
  topbar: document.querySelector(".topbar"),
  libraryHeader: document.querySelector(".library-header"),
  loginScreen: document.querySelector("#login-screen"),
  discovery: document.querySelector("#discovery"),
  loginForm: document.querySelector("#login-form"),
  loginUsername: document.querySelector("#username"),
  loginHintRow: document.querySelector("#login-hint-row"),
  passwordHintButton: document.querySelector("#password-hint-button"),
  loginPasswordHint: document.querySelector("#login-password-hint"),
  loginError: document.querySelector("#login-error"),
  signupDialog: document.querySelector("#signup-dialog"),
  signupForm: document.querySelector("#signup-form"),
  signupError: document.querySelector("#signup-error"),
  signupPolicyNote: document.querySelector("#signup-policy-note"),
  signupPasswordHintField: document.querySelector("#signup-password-hint-field"),
  pendingVisitorAccess: document.querySelector("#pending-visitor-access"),
  paperList: document.querySelector("#paper-list"),
  paperTableWrap: document.querySelector("#paper-table-wrap"),
  paperCards: document.querySelector("#paper-cards"),
  libraryViewButtons: [...document.querySelectorAll("[data-library-view]")],
  emptyState: document.querySelector("#empty-state"),
  resultCount: document.querySelector("#result-count"),
  searchFulltextStatus: document.querySelector("#search-fulltext-status"),
  allCount: document.querySelector("#all-count"),
  flaggedCount: document.querySelector("#flagged-count"),
  readingListCount: document.querySelector("#reading-list-count"),
  libraryFilterMenu: document.querySelector("#library-filter-menu"),
  libraryFilterCount: document.querySelector("#library-filter-count"),
  libraryFilterPanel: document.querySelector("#library-filter-panel"),
  slidesCount: document.querySelector("#slides-count"),
  tagNav: document.querySelector("#tag-nav"),
  tagsSection: document.querySelector("#tags-section"),
  tagsToggle: document.querySelector("#tags-toggle"),
  tagsTotal: document.querySelector("#tags-total"),
  newTagButton: document.querySelector("#new-tag-button"),
  newTagDialog: document.querySelector("#new-tag-dialog"),
  privateTagOptions: document.querySelector("#private-tag-options"),
  sharedTagDialog: document.querySelector("#shared-tag-dialog"),
  sharedTagForm: document.querySelector("#shared-tag-form"),
  sharedTagDialogTitle: document.querySelector("#shared-tag-dialog-title"),
  sharedTagId: document.querySelector("#shared-tag-id"),
  sharedTagSelectAll: document.querySelector("#shared-tag-select-all"),
  sharedTagMembers: document.querySelector("#shared-tag-members"),
  sharedTagError: document.querySelector("#shared-tag-error"),
  deleteSharedTagButton: document.querySelector("#delete-shared-tag-button"),
  viewTitle: document.querySelector("#view-title"),
  askThesePapers: document.querySelector("#ask-these-papers"),
  viewEyebrow: document.querySelector("#view-eyebrow"),
  activeTagFilters: document.querySelector("#active-tag-filters"),
  exportBibtexButton: document.querySelector("#export-bibtex-button"),
  desktopPaperlibButton: document.querySelector("#desktop-paperlib-button"),
  onlineSearchButton: document.querySelector("#online-search-button"),
  topCommandMenu: document.querySelector("#top-command-menu"),
  bulkToolbar: document.querySelector("#bulk-toolbar"),
  selectedCount: document.querySelector("#selected-count"),
  selectAllPapers: document.querySelector("#select-all-papers"),
  bulkTagsButton: document.querySelector("#bulk-tags-button"),
  paperSort: document.querySelector("#paper-sort"),
  paperSortHeaders: [...document.querySelectorAll("[data-paper-sort]")],
  bulkEditDialog: document.querySelector("#bulk-edit-dialog"),
  bulkEditForm: document.querySelector("#bulk-edit-form"),
  search: document.querySelector("#search"),
  detailPanel: document.querySelector("#detail-panel"),
  detailContent: document.querySelector("#detail-content"),
  paperDialog: document.querySelector("#paper-dialog"),
  paperForm: document.querySelector("#paper-form"),
  paperDialogTitle: document.querySelector("#paper-dialog-title"),
  paperDuplicatePreflight: document.querySelector("#paper-duplicate-preflight"),
  paperDuplicatePreflightCopy: document.querySelector("#paper-duplicate-preflight-copy"),
  paperDuplicatePreflightOpen: document.querySelector("#paper-duplicate-preflight-open"),
  importDialog: document.querySelector("#import-dialog"),
  importFile: document.querySelector("#import-file"),
  toast: document.querySelector("#toast"),
  settingsDialog: document.querySelector("#settings-dialog"),
  settingsCategoryButtons: [...document.querySelectorAll("[data-settings-category]")],
  settingsPanels: [...document.querySelectorAll("[data-settings-panel]")],
  restoreBackupFile: document.querySelector("#restore-backup-file"),
  restoreBackupSummary: document.querySelector("#restore-backup-summary"),
  restoreBackupConfirmation: document.querySelector("#restore-backup-confirmation"),
  restoreBackupError: document.querySelector("#restore-backup-error"),
  restoreBackupButton: document.querySelector("#restore-backup-button"),
  folderSettingsList: document.querySelector("#folder-settings-list"),
  folderOptions: document.querySelector("#folder-options"),
  accountCreateForm: document.querySelector("#account-create-form"),
  accountImportForm: document.querySelector("#account-import-form"),
  accountImportFile: document.querySelector("#account-import-file"),
  accountImportSummary: document.querySelector("#account-import-summary"),
  accountImportError: document.querySelector("#account-import-error"),
  accountTemplateButton: document.querySelector("#account-template-button"),
  accountSummary: document.querySelector("#account-summary"),
  piAdminUsageStatus: document.querySelector("#pi-admin-usage-status"),
  piAdminUsageAccounts: document.querySelector("#pi-admin-usage-accounts"),
  piAdminUsageRecords: document.querySelector("#pi-admin-usage-records"),
  piAdminUsageOlder: document.querySelector("#pi-admin-usage-older"),
  accountSearch: document.querySelector("#account-search"),
  accountRoleFilter: document.querySelector("#account-role-filter"),
  accountStatusFilter: document.querySelector("#account-status-filter"),
  clearAccountFilters: document.querySelector("#clear-account-filters"),
  accountBulkForm: document.querySelector("#account-bulk-form"),
  selectAllAccounts: document.querySelector("#select-all-accounts"),
  clearAccountSelection: document.querySelector("#clear-account-selection"),
  accountSelectedCount: document.querySelector("#account-selected-count"),
  accountBulkAction: document.querySelector("#account-bulk-action"),
  accountBulkPassword: document.querySelector("#account-bulk-password"),
  accountBulkError: document.querySelector("#account-bulk-error"),
  accountSettingsList: document.querySelector("#account-settings-list"),
  accountCreatePasswordHintField: document.querySelector("#account-create-password-hint-field"),
  sessionStatus: document.querySelector("#session-status"),
  profileSettingsSection: document.querySelector("#profile-settings-section"),
  profileForm: document.querySelector("#profile-form"),
  profileSettingsError: document.querySelector("#profile-settings-error"),
  passwordHintsEnabled: document.querySelector("#password-hints-enabled"),
  passwordHintSettingsSection: document.querySelector("#password-hint-settings-section"),
  passwordHintForm: document.querySelector("#password-hint-form"),
  passwordHintSettingsError: document.querySelector("#password-hint-settings-error"),
  passwordForm: document.querySelector("#password-form"),
  passwordSettingsError: document.querySelector("#password-settings-error"),
  passwordPolicyNote: document.querySelector("#password-policy-note"),
  feedbackForm: document.querySelector("#feedback-form"),
  feedbackMessage: document.querySelector("#feedback-message"),
  feedbackCount: document.querySelector("#feedback-count"),
  feedbackError: document.querySelector("#feedback-error"),
  feedbackList: document.querySelector("#feedback-list"),
  pluginSettings: document.querySelector("#plugin-settings"),
  metadataProvider: document.querySelector("#metadata-provider"),
  metadataLookupButton: document.querySelector("#metadata-lookup-button"),
  metadataLookupStatus: document.querySelector("#metadata-lookup-status"),
  metadataCollectionPreview: document.querySelector("#metadata-collection-preview"),
  scrapeLinkButton: document.querySelector("#scrape-link-button"),
  scrapeLinkStatus: document.querySelector("#scrape-link-status"),
  githubSearchButton: document.querySelector("#github-search-button"),
  githubSearchStatus: document.querySelector("#github-search-status"),
  uploadPapersButton: document.querySelector("#upload-papers-button"),
  uploadPapersInput: document.querySelector("#upload-papers-input"),
  themeSelect: document.querySelector("#theme-select"),
  layoutSelect: document.querySelector("#layout-select"),
  fontSizeRange: document.querySelector("#font-size-range"),
  fontSizeOutput: document.querySelector("#font-size-output"),
  autoLogoutSelect: document.querySelector("#auto-logout-select"),
  closeCaptureTabAfterSave: document.querySelector("#close-capture-tab-after-save"),
  lookupDialog: document.querySelector("#lookup-dialog"),
  lookupDialogTitle: document.querySelector("#lookup-dialog-title"),
  lookupResults: document.querySelector("#lookup-results"),
  backToTop: document.querySelector("#back-to-top"),
  commandPaletteButton: document.querySelector("#command-palette-button"),
  commandPaletteDialog: document.querySelector("#command-palette-dialog"),
  commandPaletteInput: document.querySelector("#command-palette-input"),
  commandPaletteResults: document.querySelector("#command-palette-results"),
  commandPaletteStatus: document.querySelector("#command-palette-status"),
  guideDialog: document.querySelector("#guide-dialog"),
  usersButton: document.querySelector("#users-button"),
  usersDialog: document.querySelector("#users-dialog"),
  usersCategoryButtons: [...document.querySelectorAll("[data-users-category]")],
  usersPanels: [...document.querySelectorAll("[data-users-panel]")],
  usersSummary: document.querySelector("#users-summary"),
  usersStatusList: document.querySelector("#users-status-list"),
  tagSuggestionsList: document.querySelector("#tag-suggestions-list"),
  signupAdminStatus: document.querySelector("#signup-admin-status"),
  signupApplicationsList: document.querySelector("#signup-applications-list"),

  refreshUsersButton: document.querySelector("#refresh-users"),
  duplicateDialog: document.querySelector("#duplicate-dialog"),
  duplicateMatch: document.querySelector("#duplicate-match"),
  duplicatePaperTitle: document.querySelector("#duplicate-paper-title"),
  duplicatePaperDetails: document.querySelector("#duplicate-paper-details"),
  duplicatePaperIdentifiers: document.querySelector("#duplicate-paper-identifiers"),
};
// The selection's small More menu (slide-menu.js): built once, its items shown or hidden by renderBulkSelection.
const upToTwelve = (run) => () => { if (state.selectedIds.size > 12) toast("Choose up to 12 papers.", true); else run(); };
const bulkMenu = slideMenu({ label: "More ▾", title: "More for the selected papers", className: "bulk-more-menu", items: [
  { label: "Use in research", hidden: true, run: upToTwelve(() => { if (canContribute()) openPaperConnections({ toggle: false, investigation: true }); }) },
  { label: "Generate insights", hidden: true, run: upToTwelve(() => void generateSelectedInsights()) },
  { label: "Star selected", hidden: true, run: () => {} },
  { label: "Edit selected", hidden: true, run: () => openBulkEditor() },
  { label: "Remove from shared tag", hidden: true, run: () => void removeSelectedFromSharedTag() },
  { label: "Delete selected", hidden: true, run: () => void deleteSelectedPapers() },
] });
document.querySelector("#bulk-more-host").replaceWith(bulkMenu.root);

let commandPaletteItems = [];
let commandPaletteIndex = 0;
let duplicateChoiceResolve = null;
let duplicatePreflightTimer = null;
let duplicatePreflightSequence = 0;
let paperDialogFromCapture = false;
let userStatusTimer = null;
const tagCurator = createTagCurator({ root: document.querySelector("#tag-curator"), api, onApplied: async changes => {
  for (const change of changes) if (change.kind === "rename") replaceSelectedTagFilter("folder", change.from, { kind: "folder", value: change.to });
  await Promise.all([loadPapers(), loadSettings()]);
} });
const discoveryView = createDiscoveryView({
  api,
  openLibrary: async () => {
    history.replaceState(null, "", "/");
    showApp();
    try { await Promise.all([loadPapers(), loadSettings()]); }
    catch (error) { toast(error.message, true); }
  },
  notify: toast,
});

function syncStickyHeaderOffsets() {
  const navigationHeight = window.matchMedia("(max-width: 760px)").matches && document.documentElement.dataset.layout !== "horizontal"
    ? Math.ceil(document.querySelector(".sidebar").getBoundingClientRect().height) : 0;
  const topbarHeight = Math.ceil(elements.topbar?.getBoundingClientRect().height ?? 64);
  const libraryHeight = getComputedStyle(elements.libraryHeader).position === "sticky"
    ? Math.ceil(elements.libraryHeader.getBoundingClientRect().height) : 0;
  const bulkHeight = elements.bulkToolbar?.hidden ? 0 : Math.ceil(elements.bulkToolbar.getBoundingClientRect().height + 12);
  document.documentElement.style.setProperty("--navigation-sticky-height", `${navigationHeight}px`);
  document.documentElement.style.setProperty("--topbar-sticky-height", `${navigationHeight + topbarHeight}px`);
  document.documentElement.style.setProperty("--library-header-sticky-height", `${libraryHeight}px`);
  document.documentElement.style.setProperty("--bulk-toolbar-sticky-height", `${bulkHeight}px`);
}

if (typeof ResizeObserver === "function") {
  const stickyHeaderObserver = new ResizeObserver(syncStickyHeaderOffsets);
  [elements.topbar, elements.libraryHeader, elements.bulkToolbar, document.querySelector(".sidebar")].filter(Boolean).forEach((item) => stickyHeaderObserver.observe(item));
}
if (elements.bulkToolbar && typeof MutationObserver === "function") {
  new MutationObserver(syncStickyHeaderOffsets).observe(elements.bulkToolbar, { attributes: true, attributeFilter: ["hidden"] });
}
requestAnimationFrame(syncStickyHeaderOffsets);

const mobileLibraryToggle = document.querySelector("#mobile-library-toggle");
const mobileViewport = window.matchMedia("(max-width: 760px)");
function setMobileNavigation(open) {
  // On phones the navigation opens as a sheet from the left edge and goes back to it (the sidebar itself stays,
  // folded into the top bar, so this follows the sheet state rather than visibility).
  const sidebar = document.querySelector(".sidebar"), wasOpen = elements.app.classList.contains("mobile-navigation-open");
  const leave = wasOpen && !open ? departure(sidebar) : null;
  applyMobileNavigation(open);
  const isOpen = elements.app.classList.contains("mobile-navigation-open");
  if (wasOpen && !isOpen) void leave?.play("left");
  else if (!wasOpen && isOpen) arrive(sidebar, "left");
}
function applyMobileNavigation(open) {
  const active = open && mobileViewport.matches && document.documentElement.dataset.layout !== "horizontal" && !elements.app.hidden;
  elements.app.classList.toggle("mobile-navigation-open", active);
  mobileLibraryToggle.setAttribute("aria-expanded", String(active));
  mobileLibraryToggle.textContent = active ? "Done" : "Library";
  document.body.classList.toggle("mobile-navigation-open", active);
  const sidebar = document.querySelector(".sidebar");
  sidebar.setAttribute("role", active ? "dialog" : "complementary");
  sidebar.setAttribute("aria-label", "Library navigation");
  if (active) sidebar.setAttribute("aria-modal", "true");
  else sidebar.removeAttribute("aria-modal");
  document.querySelector(".main-content").inert = active;
  elements.detailPanel.inert = active;
  if (!active && open) mobileLibraryToggle.focus();
}
mobileLibraryToggle.addEventListener("click", () => setMobileNavigation(!elements.app.classList.contains("mobile-navigation-open")));
mobileViewport.addEventListener("change", () => setMobileNavigation(false));
document.querySelector(".sidebar-footer").addEventListener("click", (event) => {
  if (event.target.closest("button")) setMobileNavigation(false);
});
document.addEventListener("keydown", (event) => {
  if (!elements.app.classList.contains("mobile-navigation-open")) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopImmediatePropagation();
    setMobileNavigation(false);
    mobileLibraryToggle.focus();
  }
  if (event.key === "Tab") {
    const focusable = [...document.querySelectorAll(".sidebar button:not(:disabled), .sidebar a[href], .sidebar input:not(:disabled)")].filter((item) => item.getClientRects().length);
    const first = focusable[0];
    const last = focusable.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }
});

function node(tag, className = "", text = "") {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== "") element.textContent = text;
  return element;
}

function button(text, className, action) {
  const element = node("button", className, text);
  element.type = "button";
  if (action) element.addEventListener("click", action);
  return element;
}

function setupTagSectionFold(buttonElement, sectionElement, storageKey, { collapsedByDefault = true } = {}) {
  let collapsed = collapsedByDefault;
  try {
    const stored = localStorage.getItem(storageKey);
    collapsed = stored === null ? collapsedByDefault : stored === "true";
  } catch {}

  const apply = (nextCollapsed, persist = false) => {
    collapsed = nextCollapsed;
    sectionElement.classList.toggle("is-collapsed", collapsed);
    buttonElement.setAttribute("aria-expanded", String(!collapsed));
    const scope = storageKey.includes("private") ? "private tags" : storageKey.includes("shared") ? "shared tags" : storageKey.includes("public") ? "public tags" : "tags";
    const action = collapsed ? "Expand" : "Collapse";
    buttonElement.setAttribute("aria-label", action + " " + scope);
    buttonElement.title = buttonElement.getAttribute("aria-label");
    if (persist) {
      try { localStorage.setItem(storageKey, String(collapsed)); } catch {}
    }
  };

  apply(collapsed);
  buttonElement.addEventListener("click", () => apply(!collapsed, true));
}

setupTagSectionFold(elements.tagsToggle, elements.tagsSection, "paperlib-tags-folded", { collapsedByDefault: false });

// Finder-style tags: the header ⋯ holds what is not adding a tag.
const tagsMenu = slideMenu({ title: "More for tags", className: "tags-more-menu", buttonClass: "nav-header-action", items: [
  { label: "Refresh tags", name: "Refresh tags", title: "Refresh tags", run: () => void refreshTags({ notify: true }) },
  { label: "Manage public tags", title: "Settings › Library", hidden: true, run: () => openSettings("library") },
] });
document.querySelector("#tags-more").append(tagsMenu.root);

function role() {
  return state.identity?.role ?? "visitor";
}

function roleDisplay(value) {
  const pro = value === "user-pro" || value === "editor-pro";
  const base = pro ? value.slice(0, -4) : value;
  const label = node("span", "role-display");
  label.setAttribute("aria-label", `${base}${pro ? " Pro" : ""}`);
  label.append(node("span", "role-display-base", base));
  if (pro) label.append(node("small", "role-display-tier", "Pro"));
  return label;
}

function canContribute() {
  return ["admin", "editor", "editor-pro", "user", "user-pro"].includes(role());
}
function canManagePublicTags() {
  return ["admin", "editor", "editor-pro"].includes(role());
}


function canUploadPdfs() {
  return role() === "admin" && state.capabilities.pdfUpload;
}

function canUploadSlides() {
  return ["admin", "editor", "editor-pro"].includes(role()) && state.capabilities.slidesUpload;
}

function canEditPaper(paper) {
  return Boolean(paper?.permissions?.canEdit);
}
function canDeletePaper(paper) {
  return Boolean(paper?.permissions?.canDelete);
}


function canEditTitleAbbreviation(paper) {
  return Boolean(paper?.permissions?.canEditTitleAbbr);
}

function setIdentity(identity, capabilities = {}) {
  if (state.identity?.accountId !== identity?.accountId || state.identity?.role !== identity?.role) piModelChoiceView.reset();
  if (state.identity?.accountId !== identity?.accountId || identity?.role !== "admin") aiConnectionView.reset();
  if (state.identity?.accountId !== identity?.accountId || state.identity?.role !== identity?.role) { agentTokensView.reset(); readingSettingsView.reset(); }
  try { localStorage.setItem("paperlib-session-account", identity?.accountId || ""); } catch {}
  state.identity = identity ?? null;
  state.capabilities = {
    pdfUpload: Boolean(capabilities.pdfUpload),
    slidesUpload: Boolean(capabilities.slidesUpload),
    pdfUploadMaxBytes: Number(capabilities.pdfUploadMaxBytes) || DEFAULT_PDF_UPLOAD_MAX_BYTES,
    profileEdit: Boolean(capabilities.profileEdit),
  };
  const currentRole = identity?.role ?? "guest";
  document.documentElement.dataset.role = currentRole;
  elements.uploadPapersButton.hidden = !canUploadPdfs();
  if (elements.sessionStatus && identity) elements.sessionStatus.replaceChildren(node("span", "", identity.displayName), roleDisplay(currentRole));
  document.querySelector("#pi-usage-badge").hidden = !canGeneratePi(currentRole);
  document.querySelector("#pi-usage-badge").textContent = "";
  document.querySelector("#pi-personal-records").replaceChildren();
  document.querySelector("#pi-default-token-estimates").hidden = true;
  document.querySelector("#pi-personal-usage").textContent = "Loading allowance…";
  document.querySelector("#pi-personal-older").hidden = true;
  document.querySelector("#pi-personal-policy").textContent = `${piWeeklyLimit(currentRole)} accepted ${currentRole === "editor" ? "insight or slide requests" : "insight, slide or question requests"} per week. Failed and cancelled tasks count; reading saved results is free. Resets Monday 00:00 Asia/Taipei.`;
  if (canGeneratePi(currentRole)) loadPersonalPiUsage().catch(() => {});
  if (elements.profileSettingsSection) elements.profileSettingsSection.hidden = !state.capabilities.profileEdit;
  if (elements.settingsPanels.length) setSettingsCategory();
  if (elements.profileForm && identity) elements.profileForm.elements.namedItem("displayName").value = identity.displayName ?? "";
  const personalMinimum = passwordMinimumForRole(currentRole);
  elements.passwordForm?.querySelectorAll('[name="newPassword"], [name="confirmPassword"]').forEach((field) => { field.minLength = personalMinimum; });
  if (elements.passwordPolicyNote) elements.passwordPolicyNote.textContent = `Use at least ${personalMinimum} characters.`;
}

async function api(path, options = {}) {
  const { includeResponseInfo = false, ...requestOptions } = options;
  const headers = new Headers(options.headers ?? {});
  if (options.body && typeof options.body === "object" && !(options.body instanceof Blob) && !(options.body instanceof ArrayBuffer)) {
    headers.set("Content-Type", "application/json");
    options.body = JSON.stringify(options.body);
  }
  const response = await fetch(path, { ...requestOptions, ...(options.body !== undefined ? { body: options.body } : {}), headers, credentials: "same-origin" });
  const contentType = response.headers.get("content-type") ?? "";
  const payload = contentType.includes("json") ? await response.json() : await response.text();
  if (!response.ok) {
    if (response.status === 401 && path !== "/api/session" && state.identity) {
      showLogin();
    }
    const error = new Error(payload?.error?.message ?? payload ?? `Request failed (${response.status})`);
    error.status = response.status;
    error.code = payload?.error?.code ?? "REQUEST_ERROR";
    error.details = payload?.error?.details ?? null;
    throw error;
  }
  return includeResponseInfo ? { data: payload.data, duplicateAction: response.headers.get("X-Paperlib-Duplicate-Action") } : payload.data;
}

function applyPasswordHintPolicy(enabled) {
  state.passwordHintsEnabled = Boolean(enabled);
  elements.loginHintRow.hidden = !state.passwordHintsEnabled;
  elements.signupPasswordHintField.hidden = !state.passwordHintsEnabled;
  elements.accountCreatePasswordHintField.hidden = !state.passwordHintsEnabled;
  elements.passwordHintsEnabled.checked = state.passwordHintsEnabled;
  if (!state.passwordHintsEnabled) {
    clearLoginPasswordHint();
    elements.signupPasswordHintField.querySelector("input").value = "";
    elements.accountCreatePasswordHintField.querySelector("input").value = "";
  }
  if (elements.settingsPanels.length) setSettingsCategory();
}

async function loadPasswordHintPolicy() {
  try {
    const policy = await api("/api/session/password-hint-policy");
    applyPasswordHintPolicy(policy.enabled);
  } catch {
    applyPasswordHintPolicy(false);
  }
}

function clearLoginPasswordHint() {
  elements.loginPasswordHint.hidden = true;
  elements.loginPasswordHint.textContent = "";
}

let readerModule;
function middleWorkspace(host) {
  const list = document.querySelector("#library-list-view");
  let previousScroll = 0, navigationObserver, updateNavigation = () => {}, exit = null;
  return {
    mount: host,
    // Copied before the reader or the graph empties the view, so its content is what slides away to the right.
    onBeforeClose: () => { exit = departure(host); },
    onOpen: () => {
      withMotion(elements.detailPanel, "right", () => elements.app.classList.remove("reader-details-open"));
      previousScroll = window.scrollY;
      list.hidden = true; host.hidden = false; elements.app.classList.add("reading"); document.documentElement.dataset.reading = "true";
      document.querySelector("#paper-graph-button").classList.toggle("active", host.id === "graph-host");
      const sidebar = document.querySelector(".sidebar");
      updateNavigation = () => {
        const navigation = sidebar.getBoundingClientRect(), main = host.closest(".main-content").getBoundingClientRect();
        host.style.setProperty("--reader-navigation-height", `${navigation.bottom <= main.top + 1 ? navigation.height : 0}px`);
        host.style.setProperty("--reader-topbar-height", `${elements.topbar.getBoundingClientRect().height}px`);
      };
      navigationObserver = new ResizeObserver(updateNavigation); navigationObserver.observe(sidebar); navigationObserver.observe(elements.topbar); updateNavigation();
      window.scrollTo({ top: 0, behavior: "instant" });
      enterWorkspace(host, { forward: true });
    },
    onFocus: enabled => {
      if (enabled) withMotion(elements.detailPanel, "right", () => elements.app.classList.remove("reader-details-open"));
      elements.app.classList.toggle("reader-focused", enabled);
      updateNavigation();
      window.scrollTo({ top: 0, behavior: "instant" });
    },
    onClose: () => {
      void (exit ? exit.play("right") : depart(host, "right"));
      exit = null;
      // The details move only if leaving the view hides or shows them (an overlay that docks again stays put).
      withMotion(elements.detailPanel, "right", () => {
        elements.app.classList.remove("reader-details-open");
        navigationObserver?.disconnect(); list.hidden = false; host.hidden = true; elements.app.classList.remove("reading"); delete document.documentElement.dataset.reading;
      });
      document.querySelector("#paper-graph-button").classList.remove("active");
      document.querySelector("#research-questions-button").classList.remove("active");
      if (window.innerWidth < 1200) { state.selectedId = null; render(); }
      window.scrollTo({ top: previousScroll, behavior: "instant" });
      enterWorkspace(list);
    },
  };
}
// "About this paper": the rest about the selected paper, in the middle where the list is, beside its details.
let aboutModule;
const aboutView = { paperId: "", token: 0, scroll: 0 };
// It opens once its data arrives, and only if the selection is still the one it was opened from: choosing another
// paper or closing the details meanwhile wins. A related paper's link keeps the current view up until then.
async function openAbout(id) {
  const identity = state.identity;
  if (!identity || !state.papers.some((paper) => paper.id === id)) return;
  if (graphModule && !graphModule.canLeavePaperGraph()) return;
  const token = ++aboutView.token, from = state.selectedId;
  try {
    aboutModule ??= await import("./paper-about.js?v=2026-11-readray-1");
    const data = await api(`/api/papers/${encodeURIComponent(id)}/page`);
    if (token !== aboutView.token || state.identity?.accountId !== identity.accountId || state.selectedId !== from || !state.papers.some((paper) => paper.id === id)) return;
    readerModule?.closeReader();
    graphModule?.closePaperGraph();
    const host = document.querySelector("#about-host"), list = document.querySelector("#library-list-view");
    const { element, heading } = aboutModule.paperAbout({ ...data, identity, api, toast, onClose: () => closeAbout(),
      openPaper: (next) => { if (state.papers.some((paper) => paper.id === next)) void openAbout(next); else toast("This paper is unavailable or has been deleted.", true); } });
    if (!aboutView.paperId) aboutView.scroll = window.scrollY;
    aboutView.paperId = id;
    // The details change only when this is another paper; otherwise they stay as they are (open discussion, scroll).
    if (state.selectedId !== id) openDetails(id);
    for (const item of elements.detailPanel.querySelectorAll(".detail-about-button")) item.setAttribute("aria-expanded", "true");
    host.replaceChildren(element);
    list.hidden = true;
    host.hidden = false;
    elements.app.classList.add("about-open");
    setMobileNavigation(false);
    window.scrollTo({ top: 0, behavior: "instant" });
    enterWorkspace(host, { forward: true });
    heading.focus({ preventScroll: true });
  } catch (error) { if (token === aboutView.token) toast(error.message, true); }
}
function closeAbout({ focus = true } = {}) {
  aboutView.token++;
  if (!aboutView.paperId) return;
  aboutView.paperId = "";
  const host = document.querySelector("#about-host"), list = document.querySelector("#library-list-view");
  void depart(host, "right");
  host.hidden = true;
  host.replaceChildren();
  list.hidden = false;
  elements.app.classList.remove("about-open");
  for (const item of elements.detailPanel.querySelectorAll(".detail-about-button")) item.setAttribute("aria-expanded", "false");
  window.scrollTo({ top: aboutView.scroll, behavior: "instant" });
  enterWorkspace(list);
  if (focus) elements.detailPanel.querySelector(".detail-about-button")?.focus({ preventScroll: true });
}
let graphModule;
async function openPaperConnections({ toggle = true, investigation = false, seedPaperIds, selectedPaperId } = {}) {
  const identity = state.identity;
  if (!identity) return;
  if (investigation) {
    if (!canContribute()) return;
    const ids = seedPaperIds ?? (state.selectedIds.size ? [...state.selectedIds] : state.selectedId ? [state.selectedId] : []);
    if (ids.length > 12) return toast("Choose up to 12 papers for a research map.", true);
    setMobileNavigation(false);
    openResearchPage(ids);
    return;
  }
  try {
    graphModule ??= await import("./paper-graph.js?v=2026-12-ai-allowance-1");
    if (state.identity?.accountId !== identity.accountId) return;
    if (!graphModule.canLeavePaperGraph()) return;
    setMobileNavigation(false);
    if (toggle && graphModule.isPaperGraphOpen()) {
      graphModule.closePaperGraph();
      return;
    }
    closeAbout({ focus: false });
    readerModule?.closeReader();
    const selectedId = selectedPaperId ?? state.selectedId;
    await graphModule.openPaperGraph({ ...middleWorkspace(document.querySelector("#graph-host")), research: canContribute() ? { api, initialPaperIds: seedPaperIds ?? (state.selectedIds.size && state.selectedIds.size <= 12 ? [...state.selectedIds] : selectedId ? [selectedId] : []) } : undefined, startInvestigation: investigation, onWorkflowChange: enabled => { document.querySelector("#research-questions-button").classList.toggle("active", enabled); document.querySelector("#paper-graph-button").classList.toggle("active", !enabled); }, loadGraph: () => api("/api/graph" + (selectedId ? "?focus=" + encodeURIComponent(selectedId) : "")), paperIds: filteredPapers().map(paper => paper.id), selectedId, onActivity: recordSessionActivity, openPaper: id => {
      if (!filteredPapers().some(paper => paper.id === id)) {
        clearLibrarySearch();
        state.tagFilters = [];
        state.filter = { kind: "all", value: "" };
              render({ details: false });
      }
      openDetails(id);
      requestAnimationFrame(() => revealPaperRow(id, { behavior: "smooth", block: "center" }));
    } });
  } catch (error) { toast(error.message, true); }
}
async function readAttachment(paper, kind = "pdf", sourceId, { initialPage, initialAnnotation } = {}) {
  const identity = state.identity;
  if (!identity) return;
  if (graphModule && !graphModule.canLeavePaperGraph()) return;
  try {
    if (canReadPi(role(), state.settings?.piInsightsShared)) {
      const generated = await api(`/api/papers/${paper.id}/generated-slides`).catch(error => { if (kind === "generated-slides") throw error; return null; });
      if (generated) paper = { ...paper, generatedSlides: generated.available ? generated.slides : undefined };
    }
    readerModule ??= await import("./reader.js?v=2026-12-projects-1");
    if (state.identity?.accountId !== identity.accountId) return;
    closeAbout({ focus: false });
    if (state.selectedId !== paper.id) openDetails(paper.id);
    graphModule?.closePaperGraph();
    const showDetails = (insights = false, discussion = "") => {
      if (state.identity?.accountId !== identity.accountId || !state.papers.some(item => item.id === paper.id)) return;
      state.selectedId = paper.id;
      withMotion(elements.detailPanel, "right", () => { elements.app.classList.add("reader-details-open"); render(); });
      if (insights) {
        const section = elements.detailPanel.querySelector(".pi-block");
        if (section) { section.open = true; section.scrollIntoView({ block: "nearest" }); }
      }
      if (discussion) {
        const community = elements.detailPanel.querySelector(".community-block");
        if (community) { community.dispatchEvent(new CustomEvent("open-community", {detail:{target:discussion}})); community.scrollIntoView({block:"nearest"}); }
      }
    };
    await readerModule.openReader({ paper, kind, sourceId, identity, toggle: true, initialPage, initialAnnotation, onActivity: recordSessionActivity, ...middleWorkspace(document.querySelector("#reader-host")), onShowDetails: () => showDetails(), onShowComments: target => showDetails(false,target), onShowInsights: canReadPi(role(), state.settings?.piInsightsShared) ? () => showDetails(true) : undefined });
  } catch (error) { toast(error.message, true); }
}

function showLogin() {
  papersLoaded = false; signOuts += 1;
  discoveryView.hide();
  researchInbox = [];
  renderResearchInbox();
  clearInsightBatch();
  const batchDialog = document.querySelector("#bulk-insights-dialog");
  if (batchDialog.open) batchDialog.close("cancel");
  aiConnectionView.reset();
  agentTokensView.reset(); readingSettingsView.reset();
  if (elements.settingsDialog.open) elements.settingsDialog.close();
  tagCurator.reset();
  tagAskPanel?.close({ focus: false });
  closeAbout({ focus: false });
  readerModule?.closeReader();
  graphModule?.closePaperGraph();
  pendingPaperLink = paperIdFromHash(window.location.hash);
  pendingPaperComment = paperCommentFromHash(window.location.hash);
  setMobileNavigation(false);
  clearTimeout(autoLogoutTimer);
  lastServerActivityAt = 0;
  setIdentity(null);
  state.papers = [];
  state.selectedId = null;
  state.selectedIds.clear();
  clearLoginPasswordHint();
  applyPasswordHintPolicy(false);
  void loadPasswordHintPolicy();
  elements.app.hidden = true;
  elements.backToTop.hidden = true;
  elements.loginScreen.hidden = false;
  setTimeout(() => { if (!elements.loginScreen.hidden) document.querySelector("#username").focus(); }, 0);
}

function showDiscovery() {
  if (!state.identity) return;
  setMobileNavigation(false);
  elements.app.hidden = true;
  elements.loginScreen.hidden = true;
  elements.backToTop.hidden = true;
  discoveryView.show(canContribute());
  scheduleAutoLogout();
}

// Research inbox: proposal sets from Pi or the person's own AI tools that wait for review on their maps.
let researchInbox = [];
function renderResearchInbox() {
  const button = document.querySelector("#research-inbox-button"), list = document.querySelector("#research-inbox-list");
  const waiting = researchInbox.reduce((total, set) => total + (set.state === "current" ? set.counts.pending : 0), 0);
  button.hidden = !researchInbox.length;
  document.querySelector("#research-inbox-count").textContent = String(waiting);
  if (!researchInbox.length) { list.hidden = true; button.setAttribute("aria-expanded", "false"); }
  list.replaceChildren(...researchInbox.map((set) => {
    const from = set.source.kind === "agent" ? "Proposal from " + set.source.name : { "pi-design": "Pi design guide", "pi-run": "Pi research run", watch: "New paper match" }[set.source.kind] || "Pi review";
    const item = node("button", "research-inbox-item", `${from} · ${set.counts.pending} pending${set.state === "stale" ? " · out of date" : ""}`);
    item.type = "button";
    item.addEventListener("click", () => { list.hidden = true; button.setAttribute("aria-expanded", "false"); openResearchPage([], set.workspaceId, set.id); });
    return item;
  }));
}
async function loadResearchInbox() {
  if (!canContribute()) { researchInbox = []; return renderResearchInbox(); }
  try { researchInbox = (await api("/api/research/proposals")).sets.filter((set) => set.counts.pending); } catch { researchInbox = []; }
  renderResearchInbox();
}
setInterval(() => { if (!document.hidden && !elements.app.hidden) { void loadResearchInbox(); void loadDiscussionInbox(); } }, 5 * 60 * 1000);

// Replies to you: replies in discussions you wrote in and @mentions of you. Opening the list marks them read.
let discussionInbox = { items: [], unread: 0 };
function renderDiscussionInbox() {
  const button = document.querySelector("#discussion-inbox-button"), list = document.querySelector("#discussion-inbox-list"), count = document.querySelector("#discussion-inbox-count");
  button.hidden = !discussionInbox.items.length;
  count.hidden = !discussionInbox.unread;
  count.textContent = String(discussionInbox.unread);
  button.setAttribute("aria-label", discussionInbox.unread ? `Replies to you, ${discussionInbox.unread} new` : "Replies to you");
  if (!discussionInbox.items.length) { list.hidden = true; button.setAttribute("aria-expanded", "false"); }
  list.replaceChildren(...discussionInbox.items.map((item) => {
    const link = node("a", "research-inbox-item discussion-inbox-item");
    const query = new URLSearchParams({ comment: item.commentId, ...(item.target === "slides" ? { target: "slides" } : {}) });
    link.href = `/#paper=${encodeURIComponent(item.paperId)}&${query}`;
    link.append(node("strong", "", `${item.author} ${item.kind === "mention" ? "mentioned you" : "replied"}`), node("span", "discussion-inbox-paper", item.paperTitle), node("span", "discussion-inbox-excerpt", item.excerpt));
    return link;
  }));
}
async function loadDiscussionInbox() {
  if (!canContribute()) { discussionInbox = { items: [], unread: 0 }; return renderDiscussionInbox(); }
  try { discussionInbox = await api("/api/discussion/inbox"); } catch { discussionInbox = { items: [], unread: 0 }; }
  renderDiscussionInbox();
}
function showApp({ resetActivity = false } = {}) {
  const arriving = elements.app.hidden;
  discoveryView.hide();
  elements.loginScreen.hidden = true;
  elements.app.hidden = false;
  if (arriving) enterWorkspace(elements.app);
  elements.autoLogoutSelect.value = String(storedAutoLogoutMinutes());
  if (resetActivity) {
    lastSessionActivityAt = Date.now();
    saveSessionActivity();
  } else {
    lastSessionActivityAt = storedSessionActivityAt();
  }
  scheduleAutoLogout();
  void syncSessionActivity(true);
  void loadResearchInbox();
  void loadDiscussionInbox();
  if (arriving && canGeneratePi(role())) void restoreInsightBatch().catch(() => {});
}

let toastTimer;
function toast(message, error = false) {
  clearTimeout(toastTimer);
  elements.toast.textContent = message;
  elements.toast.className = `toast show${error ? " error" : ""}`;
  toastTimer = setTimeout(() => { elements.toast.className = "toast"; }, 3200);
}

function revealPaperRow(id, { behavior = "auto", block = "nearest" } = {}) {
  closeAbout({ focus: false });
  readerModule?.closeReader();
  graphModule?.closePaperGraph();
  if (!id) return;
  let row = [...elements.paperList.children].find((item) => item.dataset.paperId === id);
  if (!row) {
    const index = [...tableView.papers, ...tableView.pdfTextOnly].findIndex(paper => paper.id === id);
    if (index >= 0) {
      tableView.limit = Math.max(tableView.limit, Math.ceil((index + 1) / TABLE_BATCH_SIZE) * TABLE_BATCH_SIZE);
      renderTable(tableView.papers, tableView.pdfTextOnly);
      row = [...elements.paperList.children].find(item => item.dataset.paperId === id);
    }
  }
  if (!row) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) behavior = 'auto';
  row.scrollIntoView({ behavior, block });
  row.classList.remove("paper-row-updated");
  void row.offsetWidth;
  row.classList.add("paper-row-updated");
  window.setTimeout(() => row.classList.remove("paper-row-updated"), 1800);
}

async function loadPapers({ retainSelection = true, revealId = "" } = {}) {
  const session = signOuts;
  const papers = await api("/api/papers");
  if (session !== signOuts) return;
  state.papers = papers;
  papersLoaded = true;
  state.selectedIds = new Set([...state.selectedIds].filter((id) => state.papers.some((paper) => paper.id === id)));
  if (!retainSelection || !state.papers.some((paper) => paper.id === state.selectedId)) state.selectedId = null;
  render();
  if (revealId) requestAnimationFrame(() => revealPaperRow(revealId));
}

async function loadSettings() {
  const [settings, folders, folderAbbreviations, privateTags, sharedTags, tagPreferences] = await Promise.all([
    api("/api/settings"),
    api("/api/folders"),
    api("/api/folders/abbreviations"),
    canContribute() ? api("/api/private-tags") : Promise.resolve([]),
    canContribute() ? api("/api/shared-tags") : Promise.resolve([]),
    canContribute() ? api("/api/tag-preferences") : Promise.resolve({ colors: {}, order: [] }),
  ]);
  const writingChanged = state.settings?.writingEnabled !== settings.writingEnabled;
  state.settings = settings;
  if (writingChanged && state.selectedId) renderDetails();
  document.querySelector("#writing-link").hidden = !settings.writingEnabled;
  document.querySelector("#pi-insights-shared").checked = Boolean(settings.piInsightsShared);
  applyPasswordHintPolicy(settings.passwordHintsEnabled);
  if (elements.passwordHintForm) elements.passwordHintForm.elements.namedItem("passwordHint").value = settings.passwordHint ?? "";
  state.folders = folders;
  state.folderAbbreviations = folderAbbreviations;
  state.privateTags = privateTags;
  state.sharedTags = sharedTags;
  state.tagPreferences = tagPreferences;
  pruneSelectedTagFilters();
  renderPluginSettings();
  renderProviderOptions();
  renderFolderSettings();
  renderAccountSettings();
  renderNavigation();
}

function renderProviderOptions() {
  const selected = elements.metadataProvider.value;
  const enabled = state.settings?.plugins.filter((plugin) => plugin.enabled && !plugin.externalSearch && !plugin.repositorySearch) ?? [];
  const automatic = node("option", "", "Auto (all sources)");
  automatic.value = "auto";
  elements.metadataProvider.replaceChildren(automatic, ...enabled.map((plugin) => {
    const option = node("option", "", plugin.name);
    option.value = plugin.id;
    return option;
  }));
  elements.metadataProvider.value = selected === "auto" || enabled.some((plugin) => plugin.id === selected) ? selected : "auto";
  elements.metadataLookupButton.disabled = enabled.length === 0;
  elements.metadataLookupStatus.textContent = enabled.length ? "" : "Enable a provider in Settings";
  const github = state.settings?.plugins.find((plugin) => plugin.id === "github");
  elements.githubSearchButton.disabled = !github?.enabled;
  if (!github?.enabled) elements.githubSearchStatus.textContent = "Enable GitHub in Settings to search repositories.";
}

function pluginCard(plugin) {
  const card = node("form", "plugin-card");
  const head = node("div", "plugin-card-head");
  const copy = node("div");
  copy.append(node("h4", "", plugin.name), node("p", "", plugin.description));
  const docs = node("a", "", "Official API docs ↗");
  docs.href = plugin.docsUrl;
  docs.target = "_blank";
  docs.rel = "noopener noreferrer";
  head.append(copy, docs);
  card.append(head);

  const fields = node("div", "plugin-card-fields");
  const enabledLabel = node("label", "switch-label");
  const enabled = node("input");
  enabled.type = "checkbox";
  enabled.name = "enabled";
  enabled.checked = plugin.enabled;
  enabledLabel.append(enabled, node("span", "", "Enabled"));
  fields.append(enabledLabel);

  if (plugin.id === "crossref") {
    const label = node("label", "", "Contact email (optional, enables the polite pool)");
    const input = node("input");
    input.type = "email";
    input.name = "email";
    input.autocomplete = "email";
    input.value = plugin.email ?? "";
    input.placeholder = "you@example.org";
    label.append(input);
    fields.append(label);
  } else if (["semanticScholar", "openAlex", "github"].includes(plugin.id)) {
    const label = node("label", "", plugin.id === "github" ? "Fine-grained token (optional, no permissions required)" : "API key (optional)");
    const input = node("input");
    input.type = "password";
    input.name = "apiKey";
    input.autocomplete = "off";
    const providerName = { openAlex: "OpenAlex", semanticScholar: "Semantic Scholar", github: "GitHub" }[plugin.id];
    input.placeholder = plugin.apiKeyConfigured ? "Saved credential. Enter a new value to replace it" : `Paste a ${providerName} credential`;
    label.append(input);
    fields.append(label);
    if (plugin.apiKeyConfigured) {
      const clearLabel = node("label", "switch-label");
      const clear = node("input");
      clear.type = "checkbox";
      clear.name = "clearApiKey";
      clearLabel.append(clear, node("span", "", "Remove saved API key"));
      fields.append(clearLabel);
    }
  }
  const save = button("Save plugin", "button ghost");
  save.type = "submit";
  fields.append(save);
  card.append(fields);
  card.addEventListener("submit", async (event) => {
    event.preventDefault();
    save.disabled = true;
    const data = new FormData(card);
    const body = { enabled: enabled.checked };
    if (plugin.id === "crossref") body.email = String(data.get("email") ?? "");
    if (["semanticScholar", "openAlex", "github"].includes(plugin.id) && data.get("apiKey")) body.apiKey = String(data.get("apiKey"));
    if (data.get("clearApiKey")) body.clearApiKey = true;
    try {
      await api(`/api/settings/plugins/${plugin.id}`, { method: "PATCH", body });
      await loadSettings();
      toast(`${plugin.name} settings saved`);
    } catch (error) {
      toast(error.message, true);
    } finally {
      save.disabled = false;
    }
  });
  return card;
}

function renderPluginSettings() {
  elements.pluginSettings.replaceChildren(...(state.settings?.plugins ?? []).map(pluginCard));
}

async function loadFeedback() {
  if (role() !== "admin") return;
  const feedback = await api("/api/admin/feedback");
  if (!feedback.length) {
    elements.feedbackList.replaceChildren(node("p", "muted", "No feedback yet."));
    return;
  }
  elements.feedbackList.replaceChildren(...feedback.map((item) => {
    const card = node("article", "feedback-card");
    const head = node("div", "feedback-card-head");
    const identity = node("div");
    identity.append(node("strong", "", item.author), node("span", "muted", `${item.role} · ${activityTime(item.createdAt)}`));
    const remove = button("Resolve", "button ghost", async () => {
      remove.disabled = true;
      try {
        await api("/api/admin/feedback/" + item.id, { method: "DELETE" });
        await loadFeedback();
        toast("Feedback resolved");
      } catch (error) {
        remove.disabled = false;
        toast(error.message, true);
      }
    });
    remove.setAttribute("aria-label", `Resolve feedback from ${item.author}`);
    head.append(identity, remove);
    card.append(head, node("p", "feedback-message", item.message));
    return card;
  }));
}

function availableSettingsCategories() {
  return ["account", "appearance", ...(canContribute() ? ["reading"] : []), ...(canManagePublicTags() ? ["library"] : []), ...(canContribute() ? ["capture", "agents"] : []), ...(canGeneratePi(role()) ? ["pi"] : []), ...(canContribute() ? ["feedback"] : []), ...(role() === "admin" ? ["ai", "writer", "integrations", "backup", "guest", "venues"] : [])];
}

function setSettingsCategory(category = state.settingsCategory) {
  const previous = state.settingsCategory;
  const available = availableSettingsCategories();
  state.settingsCategory = available.includes(category) ? category : available[0];
  for (const button of elements.settingsCategoryButtons) {
    const active = button.dataset.settingsCategory === state.settingsCategory;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
  for (const panel of elements.settingsPanels) {
    const capabilityHidden = (panel.id === "profile-settings-section" && !state.capabilities.profileEdit)
      || (panel.id === "password-hint-settings-section" && !state.passwordHintsEnabled);
    panel.hidden = panel.dataset.settingsPanel !== state.settingsCategory || capabilityHidden;
  }
  if (previous === "ai" && state.settingsCategory !== "ai") aiConnectionView.reset();
  if (state.settingsCategory === "ai") void aiConnectionView.load();
  if (state.settingsCategory === "ai") void writerAgentSettings.load();
  if (state.settingsCategory === "writer") void writerTemplatesSettings.load();
  if (previous === "agents" && state.settingsCategory !== "agents") agentTokensView.reset();
  if (state.settingsCategory === "agents" && (previous !== "agents" || !agentTokensView.isLoaded())) void agentTokensView.load();
  if (state.settingsCategory === "library" && role() === "admin" && elements.settingsDialog.open) loadFulltextSettings();
  else clearTimeout(fulltextSettingsTimer);
  if (previous === "reading" && state.settingsCategory !== "reading") readingSettingsView.reset();
  if (state.settingsCategory === "reading" && (previous !== "reading" || !readingSettingsView.isLoaded())) void readingSettingsView.load();
  if (state.settingsCategory === "backup" && role() === "admin") void refreshRestoreStatus();
  if (state.settingsCategory === "venues" && role() === "admin") void loadVenueCatalog();
  if (previous === "pi" && state.settingsCategory !== "pi") llmDefaultView.reset();
  if (state.settingsCategory === "pi") {
    void llmDefaultView.load();
    loadPersonalPiUsage().catch((error) => { document.querySelector("#pi-personal-usage").textContent = error.message; });
  }
  if (state.settingsCategory !== previous) {
    const content = document.querySelector("#settings-dialog .settings-category-content");
    content.scrollTop = 0;
    enterWorkspace(content);
  }
}

async function openSettings(category = state.settingsCategory, { paperId } = {}) {
  try {
    await Promise.all([loadSettings(), role() === "admin" ? loadFeedback() : Promise.resolve()]);
    elements.themeSelect.value = document.documentElement.dataset.themePreference ?? "system";
    elements.layoutSelect.value = storedLayout();
    elements.fontSizeRange.value = document.documentElement.dataset.fontSize ?? String(DEFAULT_FONT_SIZE);
    elements.fontSizeOutput.value = elements.fontSizeRange.value + " px";
    elements.closeCaptureTabAfterSave.checked = storedCloseCaptureTabAfterSave();
    if (elements.profileForm && state.identity) elements.profileForm.elements.namedItem("displayName").value = state.identity.displayName ?? "";
    setSettingsCategory(category);
    elements.settingsDialog.showModal();
    if (state.settingsCategory === "library" && role() === "admin") loadFulltextSettings();
    if (state.settingsCategory === "library" && canManagePublicTags()) await tagCurator.load(paperId);
  } catch (error) {
    toast(error.message, true);
  }
}
let pendingSystemBackup = null;
let backupDownloading = false;

async function loadVenueCatalog() {
  const host = document.querySelector("#venue-catalog-editions");
  const status = document.querySelector("#venue-catalog-message");
  const labels = { ccf: "CCF", nycu: "NYCU CS", scie: "SCIE", jcr: "JCR" };
  try {
    const editions = await api("/api/admin/venue-catalog");
    host.replaceChildren(...editions.map(item => node("li", "", `${labels[item.catalog]} · ${item.edition} · ${item.entries} entries · ${item.checkedAt}`)));
    if (!editions.length) host.append(node("li", "muted", "No catalog editions imported."));
  } catch (error) { status.textContent = error.message; }
}

document.querySelector("#venue-catalog-form").addEventListener("submit", async event => {
  event.preventDefault();
  const file = document.querySelector("#venue-catalog-file").files[0];
  const status = document.querySelector("#venue-catalog-message");
  const submit = event.currentTarget.querySelector('[type="submit"]');
  if (!file) return;
  submit.disabled = true;
  status.textContent = "Importing edition…";
  try {
    const edition = await api("/api/admin/venue-catalog", { method: "POST", body: JSON.parse(await file.text()) });
    status.textContent = `Imported ${edition.edition} with ${edition.entries} entries.`;
    document.querySelector("#venue-catalog-file").value = "";
    await loadVenueCatalog();
  } catch (error) { status.textContent = error instanceof SyntaxError ? "Choose a valid JSON file." : error.message; }
  finally { submit.disabled = false; }
});

async function downloadSystemBackup(event) {
  event.preventDefault();
  if (backupDownloading) return;
  const link = event.currentTarget;
  const status = document.querySelector("#backup-download-status");
  const endpoint = new URL(link.href);
  endpoint.searchParams.set("inspect", "true");
  backupDownloading = true;
  status.textContent = "Preparing the backup…";
  try {
    const { bytes, limit, exceedsLimit } = await api(endpoint.pathname + endpoint.search);
    const size = `${(bytes / 1048576).toFixed(1)} MB`;
    status.textContent = exceedsLimit
      ? `Backup is ${size}. Increase the ${Math.floor(limit / 1048576)} MB restore limit before restoring it.`
      : `Backup is ${size} and fits the current restore limit.`;
    const download = node("a");
    download.href = link.href;
    download.download = "";
    download.click();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    backupDownloading = false;
  }
}

async function refreshRestoreStatus() {
  const status = document.querySelector("#restore-recovery-status");
  try {
    const result = await api("/api/admin/restore-status");
    status.textContent = result.recoveryRequired ? "Restart LitraLib to finish restoring the previous version."
      : result.restoring ? "Restore is in progress."
      : result.recoveredOnStartup ? "LitraLib recovered the previous version after an interrupted restore." : "";
  } catch (error) {
    status.textContent = error.message;
  }
  status.hidden = !status.textContent;
}

function syncRestoreButton() {
  elements.restoreBackupButton.disabled = !pendingSystemBackup || elements.restoreBackupConfirmation.value !== "RESTORE ALL DATA";
}

async function inspectRestoreFile() {
  pendingSystemBackup = null;
  elements.restoreBackupError.textContent = "";
  const limit = state.settings?.backupRestoreLimitBytes || 50 * 1024 * 1024;
  const limitLabel = `${Math.floor(limit / 1048576)} MB`;
  elements.restoreBackupSummary.textContent = `Choose a LitraLib full-backup JSON file, up to ${limitLabel}.`;
  const file = elements.restoreBackupFile.files[0];
  if (!file) {
    syncRestoreButton();
    return;
  }
  if (file.size > limit) {
    elements.restoreBackupError.textContent = `This backup is larger than the restore limit of ${limitLabel}. Set PAPERLIB_MAX_BACKUP_BYTES higher and restart LitraLib, then restore again.`;
    syncRestoreButton();
    return;
  }
  try {
    const backup = JSON.parse(await file.text());
    if (elements.restoreBackupFile.files[0] !== file) return;
    if (backup?.format !== "paperlib-private-web/full-backup" || ![1, 2].includes(backup?.version)
      || typeof backup?.includesPdfFiles !== "boolean" || !backup?.payload) {
      throw new Error("Choose a supported LitraLib or legacy Paperlib full backup.");
    }
    const papers = backup.payload.library?.papers;
    const accounts = backup.payload.settings?.accounts;
    const sessions = backup.payload.codexSessions?.sessions;
    const attachments = backup.payload.attachments;
    if (!Array.isArray(papers) || !Array.isArray(accounts) || !sessions || typeof sessions !== "object"
      || (backup.includesPdfFiles && !Array.isArray(attachments))) throw new Error("Backup payload is incomplete.");
    const summary = { papers: papers.length, accounts: accounts.length + 1, codexSessions: Object.keys(sessions).length };
    const createdAt = activityTime(backup.createdAt);
    const pdfSummary = backup.includesPdfFiles ? `${attachments.length} PDF files` : "Data only";
    elements.restoreBackupSummary.textContent = `${createdAt} · ${summary.papers} papers · ${summary.accounts} accounts · ${summary.codexSessions} Codex sessions · ${pdfSummary}`;
    pendingSystemBackup = backup;
  } catch (error) {
    if (elements.restoreBackupFile.files[0] !== file) return;
    elements.restoreBackupError.textContent = error instanceof SyntaxError ? "Backup file is not valid JSON." : error.message;
  }
  syncRestoreButton();
}

async function restoreAllData() {
  if (!pendingSystemBackup || elements.restoreBackupConfirmation.value !== "RESTORE ALL DATA") return;
  const files = pendingSystemBackup.includesPdfFiles ? "This also restores the PDFs included in the backup." : "";
  if (!window.confirm(`Replace all LitraLib metadata, accounts, settings, and private data from this backup? ${files}`.trim())) return;
  elements.restoreBackupButton.disabled = true;
  elements.restoreBackupError.textContent = "";
  try {
    const result = await api("/api/admin/restore", {
      method: "POST",
      body: { confirm: "RESTORE ALL DATA", backup: pendingSystemBackup },
    });
    pendingSystemBackup = null;
    elements.restoreBackupFile.value = "";
    elements.restoreBackupConfirmation.value = "";
    const pdfResult = result.pdfFilesChanged ? "Included PDFs were restored." : "Local PDF files were unchanged.";
    elements.restoreBackupSummary.textContent = `Restored ${result.summary.papers} papers and ${result.summary.accounts} accounts. ${pdfResult}`;
    await Promise.all([loadPapers({ retainSelection: false }), loadSettings()]);
    toast("Full backup restored; other sessions were signed out");
  } catch (error) {
    elements.restoreBackupError.textContent = error.message;
  } finally {
    syncRestoreButton();
  }
}

function activityTime(value) {
  if (!value) return "Never";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Never";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}
async function loadSignupApplications() {
  const result = await api("/api/admin/signup");
  elements.pendingVisitorAccess.checked = result.pendingVisitorAccess;
  elements.signupAdminStatus.textContent = result.applications.length
    ? `${result.applications.length} pending access request${result.applications.length === 1 ? "" : "s"}`
    : "No pending access requests.";
  if (!result.applications.length) {
    elements.signupApplicationsList.replaceChildren();
    return;
  }
  elements.signupApplicationsList.replaceChildren(...result.applications.map((application) => {
    const card = node("article", "signup-application-card");
    const copy = node("div", "signup-application-copy");
    copy.append(
      node("strong", "", application.displayName || application.username),
      node("span", "muted", [`@${application.username}`, application.email, `requested ${activityTime(application.requestedAt)}`].filter(Boolean).join(" · ")),
      ...(state.passwordHintsEnabled && application.passwordHint ? [node("span", "muted", `Password hint: ${application.passwordHint}`)] : []),
    );
    const roleSelect = node("select");
    roleSelect.setAttribute("aria-label", `Role for @${application.username}`);
    roleSelect.append(new Option("User", "user"), new Option("User Pro", "user-pro"), new Option("Editor", "editor"), new Option("Editor Pro", "editor-pro"), new Option("Visitor", "visitor"));
    const actions = node("div", "signup-application-actions");
    const approve = button("Approve", "button primary", async () => {
      approve.disabled = true;
      try {
        await api("/api/admin/signup/" + application.id, { method: "POST", body: { role: roleSelect.value } });
        await Promise.all([loadSignupApplications(), loadSettings(), loadUserStatus()]);
        toast(`Approved @${application.username} as ${roleSelect.value}`);
      } catch (error) { toast(error.message, true); }
      finally { approve.disabled = false; }
    });
    const reject = button("Reject", "button danger", async () => {
      if (!window.confirm(`Reject the access request from @${application.username}?`)) return;
      reject.disabled = true;
      try {
        await api("/api/admin/signup/" + application.id, { method: "DELETE" });
        await loadSignupApplications();
        toast(`Rejected @${application.username}`);
      } catch (error) { toast(error.message, true); }
      finally { reject.disabled = false; }
    });
    actions.append(roleSelect, approve, reject);
    card.append(copy, actions);
    return card;
  }));
}

async function loadUserStatus() {
  elements.refreshUsersButton.disabled = true;
  try {
    const result = await api("/api/admin/users/status");
    elements.usersSummary.textContent = `${result.accounts.length} account${result.accounts.length === 1 ? "" : "s"} · ${result.onlineCount} online`;
    elements.usersStatusList.replaceChildren(...result.accounts.map((account) => {
      const card = node("article", "user-status-card");
      const head = node("div", "user-status-head");
      const identity = node("div");
      identity.append(node("strong", "", account.displayName), node("span", "muted", `@${account.username}`), roleDisplay(account.role));
      head.append(identity, node("span", `user-status-badge ${account.status}`, account.status));
      const metrics = node("dl", "user-status-metrics");
      for (const [label, value] of [
        ["Owned papers", String(account.paperCount)],
        ["Private tags", String(account.privateTagCount)],
        ["Last login", activityTime(account.lastLoginAt)],
        ["Last seen", activityTime(account.lastSeenAt)],
      ]) metrics.append(node("dt", "", label), node("dd", "", value));
      card.append(head, metrics);
      return card;
    }));
  } catch (error) {
    elements.usersSummary.textContent = "Could not load account status.";
    toast(error.message, true);
  } finally {
    elements.refreshUsersButton.disabled = false;
  }
}

async function loadTagSuggestions() {
  const suggestions = await api("/api/tag-suggestions");
  if (!suggestions.length) {
    elements.tagSuggestionsList.replaceChildren(node("p", "folder-empty", "No pending public tag requests."));
    return;
  }
  elements.tagSuggestionsList.replaceChildren(...suggestions.map((suggestion) => {
    const card = node("article", "tag-suggestion-card");
    const copy = node("div");
    copy.append(
      node("strong", "", suggestion.name),
      node("span", "tag-suggestion-paper", suggestion.paperTitle || "Unknown paper"),
      node("span", "muted", suggestion.requestedBy + " · " + activityTime(suggestion.createdAt)),
    );
    const actions = node("div", "tag-suggestion-actions");
    const approve = button("Approve", "button primary", async () => {
      approve.disabled = true;
      try {
        await api("/api/admin/tag-suggestions/" + suggestion.id, { method: "POST" });
        await Promise.all([loadTagSuggestions(), loadSettings(), loadPapers()]);
        toast("Approved " + suggestion.name + " for " + (suggestion.paperTitle || "paper"));
      } catch (error) { toast(error.message, true); }
      finally { approve.disabled = false; }
    });
    const reject = button("Reject", "button ghost", async () => {
      reject.disabled = true;
      try {
        await api("/api/admin/tag-suggestions/" + suggestion.id, { method: "DELETE" });
        await loadTagSuggestions();
        toast("Rejected public tag " + suggestion.name);
      } catch (error) { toast(error.message, true); }
      finally { reject.disabled = false; }
    });
    actions.append(approve, reject);
    card.append(copy, actions);
    return card;
  }));
}

function setUsersCategory(category = state.usersCategory) {
  const available = ["requests", "accounts", "create", "activity", "pi"];
  state.usersCategory = available.includes(category) ? category : available[0];
  for (const button of elements.usersCategoryButtons) {
    const active = button.dataset.usersCategory === state.usersCategory;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  for (const panel of elements.usersPanels) panel.hidden = panel.dataset.usersPanel !== state.usersCategory;
  if (state.usersCategory === "pi" && role() === "admin") void piAllowanceView.load();
}

async function openUsersPanel(category = state.usersCategory) {
  if (role() !== "admin") return;
  setUsersCategory(category);
  elements.usersDialog.showModal();
  await Promise.all([loadSettings(), loadUserStatus(), loadTagSuggestions(), loadSignupApplications(), invitesView.load(), loadPiUsageAdmin()]);
  clearInterval(userStatusTimer);
  userStatusTimer = setInterval(() => {
    if (elements.usersDialog.open) Promise.all([loadUserStatus(), loadSignupApplications(), state.usersCategory === "pi" ? loadPiUsageAdmin() : Promise.resolve()]);
  }, 30_000);
}

function clearLibrarySearch() {
  state.search = "";
  elements.search.value = "";
  elements.onlineSearchButton.hidden = true;
  scheduleFulltextSearch();
}

const COMMAND_PALETTE_RECENTS_KEY = "paperlib-command-palette-recents";

function recentCommandPaletteIds() {
  try {
    const value = JSON.parse(localStorage.getItem(COMMAND_PALETTE_RECENTS_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((id) => typeof id === "string").slice(0, 6) : [];
  } catch { return []; }
}

function rememberCommandPaletteItem(id) {
  if (!id || id === "external-search") return;
  const ids = [id, ...recentCommandPaletteIds().filter((item) => item !== id)].slice(0, 6);
  try { localStorage.setItem(COMMAND_PALETTE_RECENTS_KEY, JSON.stringify(ids)); } catch {}
}

function commandPaletteActions(query = "") {
  const actions = [
    { id: "new-paper", roles: ["admin", "editor", "editor-pro", "user", "user-pro"], label: "Add paper", detail: "Create a library record", keywords: "new create index", run: () => openPaperDialog() },
    { id: "upload-pdfs", roles: ["admin"], requiresPdfUpload: true, label: "Import PDFs", detail: "Recognise each paper and fill in its details", keywords: "attach upload files drop", run: () => elements.uploadPapersInput.click() },
    { id: "import-library", roles: ["admin", "editor", "editor-pro", "user", "user-pro"], label: "Import library", detail: "Import JSON or BibTeX", keywords: "backup bibtex json", run: () => elements.importDialog.showModal() },
    { id: "settings", label: "Open Settings", detail: "Appearance, tags, password, and APIs", keywords: "preferences theme font plugins", run: () => openSettings() },
    { id: "users", roles: ["admin"], label: "Monitor users", detail: "Account roles, activity, papers, and private tags", keywords: "admin accounts online status", run: () => openUsersPanel() },
    { id: "guide", label: "Open User Guide", detail: "Learn LitraLib features and shortcuts", keywords: "help docs documentation how to", run: () => elements.guideDialog.showModal() },
    { id: "export", label: elements.exportBibtexButton.textContent, detail: "Download BibTeX for the current scope", keywords: "download citation bibtex", run: () => elements.exportBibtexButton.click() },
    { id: "desktop", roles: ["admin"], label: elements.desktopPaperlibButton.textContent, detail: "Transfer the current scope to desktop Paperlib", keywords: "send bridge library", run: () => addPapersToDesktop(papersForDesktopTransfer()) },
    { id: "all", label: "Show all papers", detail: `${state.papers.length} papers`, keywords: "library view", run: () => { clearLibrarySearch(); setFilter("all"); } },
    ...(canContribute() ? [{ id: "reading-list", label: "Show my reading list", detail: `${state.papers.filter(onReadingList).length} to read`, keywords: "want to read next queue status", run: () => { clearLibrarySearch(); setFilter("reading-list"); } }] : []),
    { id: "starred", label: "Show starred papers", detail: `${state.papers.filter((paper) => paper.flagged).length} starred`, keywords: "favorites flagged view", run: () => { clearLibrarySearch(); setFilter("flagged"); } },
    { id: "slides", roles: ["admin", "editor", "editor-pro", "user", "user-pro"], label: "Show papers with slides", detail: `${state.papers.filter((paper) => paper.slides).length} with slides`, keywords: "presentation deck pdf library view", run: () => { clearLibrarySearch(); setFilter("slides"); } },
    { id: "recent", label: "Show recently added", detail: "Papers added in the last 30 days", keywords: "new latest view", run: () => { clearLibrarySearch(); setFilter("recent"); } },
  ];
  if (query.trim() && canContribute()) {
    actions.unshift({
      id: "external-search",
      label: `Search other sources for “${query.trim()}”`,
      detail: "Crossref, Semantic Scholar, OpenAlex, DBLP, and arXiv",
      keywords: "external online metadata",
      run: () => searchOtherSources(query.trim(), { immediate: true, includeLocalMatches: true }),
    });
  }
  return actions.filter((action) => (!action.roles || action.roles.includes(role())) && (!action.requiresPdfUpload || canUploadPdfs()));
}

function paletteTextMatches(item, needle) {
  return Number.isFinite(fuzzyTextScore(`${item.label} ${item.detail ?? ""} ${item.keywords ?? ""}`, needle));
}

function commandPaletteGroup(label, items, fragment) {
  if (!items.length) return;
  const heading = node("p", "command-palette-group-label");
  heading.append(node("span", "", label), node("small", "", String(items.length)));
  fragment.append(heading);
  for (const item of items) {
    const index = commandPaletteItems.push(item) - 1;
    const result = button("", "command-palette-item", () => executeCommandPaletteItem(index));
    result.id = `command-palette-item-${index}`;
    result.setAttribute("role", "option");
    result.dataset.index = String(index);
    const copy = node("span", "command-palette-item-copy");
    const itemLabel = node("span", "command-palette-item-label", item.label);
    if (item.tagColor) itemLabel.prepend(tagDot(item.tagColor), " ");
    copy.append(itemLabel);
    if (item.detail) copy.append(node("span", "command-palette-item-detail", item.detail));
    result.append(node("span", "command-palette-item-kind", item.kind ?? "Item"), copy);
    if (item.meta) result.append(node("span", "command-palette-item-meta", item.meta));
    result.addEventListener("pointerenter", () => setCommandPaletteIndex(index));
    fragment.append(result);
  }
}

function renderCommandPalette() {
  const query = elements.commandPaletteInput.value.trim();
  const parsedQuery = parseCommandPaletteQuery(query);
  const needle = parsedQuery.text.toLocaleLowerCase();
  commandPaletteItems = [];
  const fragment = document.createDocumentFragment();
  const searchablePapers = state.papers.map((paper) => ({
    ...paper,
    tagAbbreviations: paper.folders.map(folderAbbreviation).filter(Boolean),
    sharedTags: [...new Set([...(paper.sharedTags ?? []), ...state.sharedTags.filter((tag) => tag.paperIds.includes(paper.id)).map((tag) => tag.name)])],
  }));
  const papers = rankCommandPalettePapers(searchablePapers, query, query ? 12 : 5).map((paper) => {
    const collection = abbreviatedCollection(paper);
    const author = displayAuthorNames(paper.authors) || "Unknown author";
    return {
      id: `paper-${paper.id}`,
      kind: "Paper",
      label: paper.titleAbbr || paper.title,
      detail: [paper.titleAbbr ? paper.title : "", author].filter(Boolean).join(" · "),
      meta: [paper.year, collection.short].filter(Boolean).join(" / "),
      run: () => openDetails(paper.id),
    };
  });
  const tagCandidates = [
    ...state.folders.map((tag) => ({ id: "public-" + tag, label: tag, tagColor: state.tagPreferences.colors["public:" + tag], kind: "folder", kindLabel: "Public tag", value: tag, detail: ["Open public tag", folderAbbreviation(tag)].filter(Boolean).join(" · "), count: state.papers.filter((paper) => paper.folders.includes(tag)).length })),
    ...state.privateTags.map((tag) => ({ id: "private-" + tag, label: tag, tagColor: state.tagPreferences.colors["private:" + tag], kind: "private-tag", kindLabel: "Private tag", value: tag, detail: "Open my private tag", count: state.papers.filter((paper) => paper.privateTags.includes(tag)).length })),
    ...state.sharedTags.map((tag) => ({ id: "shared-" + tag.id, label: tag.name, tagColor: state.tagPreferences.colors["shared:" + tag.id], kind: "shared-tag", kindLabel: "Shared tag", value: tag.id, detail: "Open collaborative tag", count: tag.paperIds.length })),
  ];
  const tagFilters = parsedQuery.filters.filter(({ scope }) => scope === "tag");
  const tagQuery = tagFilters.map(({ query: value }) => value).join(" ") || (parsedQuery.filters.length ? "" : needle);
  const tags = tagCandidates
    .map((tag) => ({ ...tag, score: tagQuery ? fuzzyTextScore(tag.label + " " + tag.detail, tagQuery) : 0 }))
    .filter((tag) => (!parsedQuery.filters.length || tagFilters.length) && Number.isFinite(tag.score))
    .sort((left, right) => left.score - right.score || left.label.localeCompare(right.label))
    .slice(0, query ? 8 : 5)
    .map((tag) => ({
      id: "tag-" + tag.id,
      kind: tag.kindLabel,
      label: tag.label,
      detail: tag.detail,
      meta: tag.count + " paper" + (tag.count === 1 ? "" : "s"),
      run: () => { clearLibrarySearch(); setFilter(tag.kind, tag.value); },
    }));
  const actions = commandPaletteActions(query)
    .filter((item) => !parsedQuery.filters.length && (!query || item.id === "external-search" || paletteTextMatches(item, needle)))
    .slice(0, query ? 6 : 7)
    .map((item) => ({ ...item, kind: "Action" }));

  if (query) {
    commandPaletteGroup("Papers", papers, fragment);
    commandPaletteGroup("Tags", tags, fragment);
    commandPaletteGroup("Actions", actions, fragment);
  } else {
    const allItems = [...actions, ...papers, ...tags];
    const recent = recentCommandPaletteIds().map((id) => allItems.find((item) => item.id === id)).filter(Boolean).slice(0, 5);
    const recentIds = new Set(recent.map(({ id }) => id));
    commandPaletteGroup("Recent", recent, fragment);
    commandPaletteGroup("Quick actions", actions.filter(({ id }) => !recentIds.has(id)), fragment);
    commandPaletteGroup("Recently modified", papers.filter(({ id }) => !recentIds.has(id)), fragment);
    commandPaletteGroup("Tags", tags.filter(({ id }) => !recentIds.has(id)), fragment);
  }
  if (!commandPaletteItems.length) fragment.append(node("p", "command-palette-empty", "No matching papers, tags, or actions. Try a broader term or a scoped query."));
  elements.commandPaletteResults.replaceChildren(fragment);
  elements.commandPaletteStatus.textContent = commandPaletteItems.length
    ? `${commandPaletteItems.length} result${commandPaletteItems.length === 1 ? "" : "s"}${parsedQuery.filters.length ? " · scoped" : ""}`
    : "No results";
  setCommandPaletteIndex(0);
}

function setCommandPaletteIndex(index) {
  if (!commandPaletteItems.length) {
    elements.commandPaletteInput.removeAttribute("aria-activedescendant");
    return;
  }
  commandPaletteIndex = (index + commandPaletteItems.length) % commandPaletteItems.length;
  const results = elements.commandPaletteResults.querySelectorAll(".command-palette-item");
  results.forEach((item, itemIndex) => item.setAttribute("aria-selected", String(itemIndex === commandPaletteIndex)));
  const active = results[commandPaletteIndex];
  elements.commandPaletteInput.setAttribute("aria-activedescendant", active.id);
  active.scrollIntoView({ block: "nearest" });
}

function executeCommandPaletteItem(index = commandPaletteIndex) {
  const item = commandPaletteItems[index];
  if (!item) return;
  rememberCommandPaletteItem(item.id);
  elements.commandPaletteDialog.close();
  item.run();
}

function openCommandPalette() {
  if (!canContribute()) return;
  if (elements.app.hidden || elements.commandPaletteDialog.open) return;
  const otherDialog = document.querySelector("dialog[open]:not(#command-palette-dialog)");
  if (otherDialog) return;
  elements.commandPaletteInput.value = "";
  renderCommandPalette();
  elements.commandPaletteDialog.showModal();
  setTimeout(() => elements.commandPaletteInput.focus(), 0);
}

function selectedPaper() {
  return state.papers.find((paper) => paper.id === state.selectedId) ?? null;
}

function recentlyAdded(paper, now) {
  return now - Date.parse(paper.createdAt) <= 30 * 86400000;
}

function filteredPapers({ ignoreText = false } = {}) {
  const needle = ignoreText ? "" : state.search.trim().toLocaleLowerCase();
  const compiled = compileLibraryQuery(needle);
  const now = Date.now();
  const filtered = state.papers.filter((paper) => {
    if (state.filter.kind === "flagged" && !paper.flagged) return false;
    if (state.filter.kind === "slides" && !paper.slides) return false;
    if (state.filter.kind === "recent" && !recentlyAdded(paper, now)) return false;
    if (state.filter.kind === "recent-untagged" && (paper.folders.length || !recentlyAdded(paper, now))) return false;
    if (state.filter.kind === "reading-list" && !onReadingList(paper)) return false;
    if (!paperMatchesTagFilters(paper, state.tagFilters, state.sharedTags)) return false;
    if (!matchesLibraryFilters(paper, state.libraryFilters)) return false;
    if (!needle) return true;
    const sharedTags = [...new Set([...(paper.sharedTags ?? []), ...state.sharedTags.filter((tag) => tag.paperIds.includes(paper.id)).map((tag) => tag.name)])];
    return Number.isFinite(paperSearchScore(paper, compiled, { privateTags: paper.privateTags, sharedTags, tagAbbreviations: paper.folders.map(folderAbbreviation).filter(Boolean) }));
  });
  const sortable = state.sort.startsWith("tags-") ? filtered.map((paper) => ({
    ...paper,
    sharedTags: [...new Set([...(paper.sharedTags ?? []), ...state.sharedTags.filter((tag) => tag.paperIds.includes(paper.id)).map((tag) => tag.name)])],
  })) : filtered;
  const sorted = sortPapers(sortable, state.sort);
  // The reading list puts what you are reading now ahead of what you want to read; the chosen sort orders each part.
  return state.filter.kind === "reading-list" ? [...sorted.filter((paper) => paper.readingStatus === "reading"), ...sorted.filter((paper) => paper.readingStatus !== "reading")] : sorted;
}

function onReadingList(paper) {
  return paper.readingStatus === "want" || paper.readingStatus === "reading";
}

function countValues(field) {
  const counts = new Map();
  for (const paper of state.papers) {
    for (const value of paper[field] ?? []) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b));
}

function syncTagFilterState() {
  if (state.tagFilters.length === 1) state.filter = { ...state.tagFilters[0] };
  else state.filter = { kind: state.tagFilters.length ? "multi-tag" : "all", value: "" };
}

function selectedTagFilter(kind, value) {
  return state.tagFilters.some((filter) => filter.kind === kind && filter.value === value);
}

function tagFilterName(filter) {
  if (filter.kind === "shared-tag") return state.sharedTags.find((tag) => tag.id === filter.value)?.name ?? "Unavailable shared tag";
  return filter.value;
}

function pruneSelectedTagFilters() {
  if (!state.tagFilters.length && !isTagFilterKind(state.filter.kind)) return;
  state.tagFilters = state.tagFilters.filter((filter) => {
    if (filter.kind === "folder") return state.folders.includes(filter.value);
    if (filter.kind === "private-tag") return state.privateTags.includes(filter.value);
    if (filter.kind === "shared-tag") return state.sharedTags.some((tag) => tag.id === filter.value);
    return true;
  });
  syncTagFilterState();
}

function replaceSelectedTagFilter(kind, value, replacement = null) {
  state.tagFilters = state.tagFilters
    .map((filter) => filter.kind === kind && filter.value === value ? replacement : filter)
    .filter(Boolean)
    .filter((filter, index, filters) => filters.findIndex((item) => tagFilterKey(item) === tagFilterKey(filter)) === index);
  syncTagFilterState();
}

function setFilter(kind, value = "") {
  if (graphModule && !graphModule.canLeavePaperGraph()) return;
  closeAbout({ focus: false });
  readerModule?.closeReader();
  graphModule?.closePaperGraph();
  if (isTagFilterKind(kind)) {
    state.tagFilters = toggleTagFilter(state.tagFilters, { kind, value });
    syncTagFilterState();
  } else {
    state.tagFilters = [];
    state.filter = { kind, value };
  }
  render();
  enterWorkspace(document.querySelector("#library-list-view"));
}

function activeSharedTag() {
  if (state.tagFilters.length !== 1 || state.tagFilters[0].kind !== "shared-tag") return null;
  return state.sharedTags.find((tag) => tag.id === state.tagFilters[0].value) ?? null;
}

function navItem({ label, kind, value = "", count }) {
  const active = isTagFilterKind(kind) ? selectedTagFilter(kind, value) : state.filter.kind === kind && state.filter.value === value;
  const item = button("", `nav-item${active ? " active" : ""}`, () => setFilter(kind, value));
  const text = node("span", "", label);
  text.style.width = "auto";
  text.style.textAlign = "left";
  item.append(text);
  if (count !== undefined) item.append(node("b", "", String(count)));
  return item;
}

async function renameTag(folder) {
  const newName = window.prompt("Rename tag", folder)?.trim();
  if (!newName || newName === folder) return;
  try {
    await api("/api/folders", { method: "PATCH", body: { name: folder, newName } });
    replaceSelectedTagFilter("folder", folder, { kind: "folder", value: newName });
    await Promise.all([loadPapers(), loadSettings()]);
    toast(`Tag renamed to ${newName}`);
  } catch (error) { toast(error.message, true); }
}

async function deleteTag(folder) {
  if (!window.confirm(`Delete the tag “${folder}”? Papers will remain in your library.`)) return;
  try {
    await api("/api/folders", { method: "DELETE", body: { name: folder } });
    replaceSelectedTagFilter("folder", folder);
    await Promise.all([loadPapers(), loadSettings()]);
    toast(`Tag ${folder} deleted`);
  } catch (error) { toast(error.message, true); }
}

async function editTitleAbbreviation(paper) {
  if (!canEditTitleAbbreviation(paper)) return toast("Visitor mode is read-only", true);
  const value = window.prompt("Title abbreviation (leave blank to clear)", paper.titleAbbr ?? "");
  if (value === null || value.trim() === (paper.titleAbbr ?? "")) return;
  try {
    const updated = await api(`/api/papers/${paper.id}/title-abbreviation`, { method: "PATCH", body: { titleAbbr: value } });
    const index = state.papers.findIndex(({ id }) => id === updated.id);
    if (index !== -1) state.papers[index] = updated;
    render();
    revealPaperRow(updated.id);
    toast(updated.titleAbbr ? `Title abbreviation updated to ${updated.titleAbbr}` : "Title abbreviation cleared");
  } catch (error) { toast(error.message, true); }
}

async function renamePrivateTag(tag) {
  const newName = window.prompt("Rename private tag", tag)?.trim();
  if (!newName || newName === tag) return;
  try {
    await api("/api/private-tags", { method: "PATCH", body: { name: tag, newName } });
    replaceSelectedTagFilter("private-tag", tag, { kind: "private-tag", value: newName });
    await Promise.all([loadPapers(), loadSettings()]);
    toast(`Private tag renamed to ${newName}`);
  } catch (error) { toast(error.message, true); }
}

async function deletePrivateTag(tag) {
  if (!window.confirm(`Delete your private tag “${tag}”? Papers will remain in the library.`)) return;
  try {
    await api("/api/private-tags", { method: "DELETE", body: { name: tag } });
    replaceSelectedTagFilter("private-tag", tag);
    await Promise.all([loadPapers(), loadSettings()]);
    toast(`Private tag ${tag} deleted`);
  } catch (error) { toast(error.message, true); }
}

function sharedMemberInputs() {
  return [...elements.sharedTagMembers.querySelectorAll('input[name="memberIds"]')];
}

function syncSharedTagSelectAll() {
  const inputs = sharedMemberInputs();
  const selectedCount = inputs.filter((input) => input.checked).length;
  elements.sharedTagSelectAll.disabled = inputs.length === 0;
  elements.sharedTagSelectAll.checked = inputs.length > 0 && selectedCount === inputs.length;
  elements.sharedTagSelectAll.indeterminate = selectedCount > 0 && selectedCount < inputs.length;
}

async function openSharedTagDialog(tag = null) {
  if (!canContribute()) return;
  try {
    state.sharedTagRecipients = await api("/api/shared-tags/recipients");
    state.editingSharedTagId = tag?.id ?? "";
    elements.sharedTagForm.reset();
    elements.sharedTagError.textContent = "";
    elements.sharedTagId.value = tag?.id ?? "";
    elements.sharedTagForm.elements.namedItem("name").value = tag?.name ?? "";
    elements.sharedTagDialogTitle.textContent = tag ? "Edit shared tag" : "Create shared tag";
    const selected = new Set(tag?.members.map((member) => member.id) ?? []);
    const choices = state.sharedTagRecipients.filter((account) => account.id !== tag?.owner.id);
    const ownerNote = tag ? node("p", "shared-tag-owner", "Owner: " + tag.owner.name) : null;
    const memberRows = choices.map((account) => {
      const label = node("label", "shared-member-option");
      const input = node("input");
      input.type = "checkbox";
      input.name = "memberIds";
      input.value = account.id;
      input.checked = selected.has(account.id);
      label.append(input, node("span", "", account.displayName), roleDisplay(account.role));
      return label;
    });
    elements.sharedTagMembers.replaceChildren(...(ownerNote ? [ownerNote] : []), ...(memberRows.length ? memberRows : [node("p", "muted", "No other active contributor accounts are available.")]));
    syncSharedTagSelectAll();
    elements.deleteSharedTagButton.hidden = !tag?.permissions.canDelete;
    elements.sharedTagDialog.showModal();
    setTimeout(() => elements.sharedTagForm.elements.namedItem("name").focus(), 0);
  } catch (error) { toast(error.message, true); }
}

async function saveSharedTag() {
  const submit = document.querySelector("#save-shared-tag-button");
  submit.disabled = true;
  elements.sharedTagError.textContent = "";
  try {
    const existing = state.sharedTags.find((tag) => tag.id === state.editingSharedTagId);
    const memberIds = [...elements.sharedTagForm.querySelectorAll('input[name="memberIds"]:checked')].map((input) => input.value);
    if (existing?.members.some((member) => member.id === state.identity.accountId) && !memberIds.includes(state.identity.accountId)) memberIds.push(state.identity.accountId);
    const body = { name: elements.sharedTagForm.elements.namedItem("name").value, memberIds };
    if (existing) await api("/api/shared-tags/" + existing.id, { method: "PATCH", body });
    else await api("/api/shared-tags", { method: "POST", body });
    elements.sharedTagDialog.close();
    await loadSettings();
    toast(existing ? "Shared tag updated" : "Shared tag created");
  } catch (error) { elements.sharedTagError.textContent = error.message; }
  finally { submit.disabled = false; }
}

async function deleteSharedTag() {
  const tag = state.sharedTags.find((item) => item.id === state.editingSharedTagId);
  if (!tag?.permissions.canDelete) return;
  let moveToPrivate = false;
  if (tag.paperIds.length) {
    moveToPrivate = window.confirm(
      `Move ${tag.paperIds.length} paper${tag.paperIds.length === 1 ? "" : "s"} to your private tag “${tag.name}” before deleting the shared tag?\n\nChoose OK to keep a private copy, or Cancel to review permanent deletion.`,
    );
    if (!moveToPrivate && !window.confirm(`Delete “${tag.name}” without creating a private copy? The papers remain in the library.`)) return;
  } else if (!window.confirm(`Delete the empty shared tag “${tag.name}”?`)) return;
  try {
    if (moveToPrivate) {
      for (const paperId of tag.paperIds) {
        const paper = state.papers.find((item) => item.id === paperId);
        await api("/api/papers/" + paperId + "/private-tags", {
          method: "PATCH",
          body: { tags: [...new Set([...(paper?.privateTags ?? []), tag.name])] },
        });
      }
    }
    await api("/api/shared-tags/" + tag.id, { method: "DELETE" });
    replaceSelectedTagFilter("shared-tag", tag.id, moveToPrivate ? { kind: "private-tag", value: tag.name } : null);
    elements.sharedTagDialog.close();
    await Promise.all([loadSettings(), loadPapers()]);
    toast(moveToPrivate ? "Shared tag moved to your private tags" : "Shared tag deleted");
  } catch (error) {
    // From the sidebar row menu the dialog is closed; say it where it can be seen.
    if (elements.sharedTagDialog.open) elements.sharedTagError.textContent = error.message;
    else toast(error.message, true);
  }
}

// ---- Finder-style tags ----------------------------------------------------------------------------------
const TAG_FILTER_KIND = { public: "folder", private: "private-tag", shared: "shared-tag" };
const tagFilterValue = (tag) => (tag.kind === "shared" ? tag.id : tag.name);

function currentTags() {
  return libraryTags({ folders: state.folders, privateTags: state.privateTags, sharedTags: state.sharedTags, papers: state.papers, preferences: state.tagPreferences, identity: state.identity });
}

function tagContext() {
  return { api, identity: state.identity, sharedTags: state.sharedTags, preferences: state.tagPreferences };
}

async function saveTagColor(tag, color) {
  try {
    state.tagPreferences = await setTagColor(tag.key, color, tagContext());
    renderNavigation();
    render();
  } catch (error) { toast(error.message, true); }
}

function tagMenuActions(tag) {
  const actions = { color: state.tagPreferences.colors[tag.key] ?? null };
  if (!canContribute()) return actions;
  actions.onColor = (color) => void saveTagColor(tag, color);
  if (tag.kind === "public" && canManagePublicTags()) { actions.onRename = () => renameTag(tag.name); actions.onDelete = () => deleteTag(tag.name); }
  if (tag.kind === "private") { actions.onRename = () => renamePrivateTag(tag.name); actions.onDelete = () => deletePrivateTag(tag.name); }
  if (tag.kind === "shared") {
    const shared = state.sharedTags.find((item) => item.id === tag.id);
    if (shared?.permissions.canEdit) actions.onMembers = () => openSharedTagDialog(shared);
    if (shared?.permissions.canDelete) actions.onDelete = () => { state.editingSharedTagId = shared.id; void deleteSharedTag(); };
  }
  return actions;
}

function renderTags() {
  const tags = currentTags();
  elements.tagsTotal.textContent = String(tags.length);
  elements.tagsTotal.setAttribute("aria-label", `${tags.length} tags`);
  // Alone (no Manage public tags), Refresh shows as a small ↻ button instead of a one-item menu.
  tagsMenu.items[1].hidden = !canManagePublicTags();
  tagsMenu.items[0].label = canManagePublicTags() ? "Refresh tags" : "↻";
  tagsMenu.update();
  renderTagSidebar(elements.tagNav, {
    tags,
    preferences: state.tagPreferences,
    abbreviation: (tag) => folderAbbreviation(tag.name),
    isActive: (tag) => selectedTagFilter(TAG_FILTER_KIND[tag.kind], tagFilterValue(tag)),
    onFilter: (tag) => setFilter(TAG_FILTER_KIND[tag.kind], tagFilterValue(tag)),
    onContext: (tag, anchor) => openTagContextMenu(tag, anchor, tagMenuActions(tag)),
    paperDrop,
    onReorder: async (keys) => {
      try { state.tagPreferences = await setTagOrder(keys, tagContext()); }
      catch (error) { toast(error.message, true); renderNavigation(); }
    },
  });
}

// Coloured dots for a paper, Finder-style: one per colour of the person's own tags on it.
function paperTagDots(paper) {
  const colors = state.tagPreferences.colors;
  const tags = paperTagKeys(paper, state.sharedTags).filter((key) => colors[key]);
  if (!tags.length) return null;
  const host = node("span", "paper-tag-dots");
  const seen = new Set();
  for (const key of tags) if (!seen.has(colors[key])) { seen.add(colors[key]); host.append(tagDot(colors[key])); }
  host.setAttribute("role", "img");
  host.setAttribute("aria-label", `Tags: ${tags.map((key) => `${colors[key]} ${key.startsWith("shared:") ? state.sharedTags.find((tag) => `shared:${tag.id}` === key)?.name ?? "" : key.slice(key.indexOf(":") + 1)}`).join(", ")}`);
  return host;
}

async function reloadAfterTagChange() {
  await Promise.all([loadPapers(), refreshTags()]);
}

const tagMenuContext = {
  current: () => ({ papers: state.papers, tags: currentTags(), sharedTags: state.sharedTags, preferences: state.tagPreferences, identity: state.identity }),
  apply: async (tag, papers) => { const result = await applyTag(tag, papers, tagContext()); await reloadAfterTagChange(); return result; },
  remove: async (tag, papers) => { const result = await removeTag(tag, papers, tagContext()); await reloadAfterTagChange(); return result; },
  createPrivate: async (name, papers) => { await createTag({ kind: "private", name, papers }, tagContext()); await reloadAfterTagChange(); return { changed: papers.length, skipped: 0 }; },
  suggest: (name, papers) => suggestTag(name, papers, tagContext()),
  newTag: (papers) => newTag(papers),
};

// The one tag menu: for the selection when the paper is part of it, else for that paper.
function openPaperTagMenu(paper, anchor, point) {
  if (!canContribute()) return false;
  const papers = state.selectedIds.has(paper.id) && state.selectedIds.size > 1 ? selectedPapersForTags() : [paper];
  openTagMenu({ papers, anchor, point, ctx: tagMenuContext });
  return true;
}

function openSelectionTagMenu(anchor) {
  const papers = selectedPapersForTags();
  if (papers.length && canContribute()) openTagMenu({ papers, anchor, ctx: tagMenuContext });
}

// Right-click, ContextMenu / Shift+F10, and a long press on touch open the tag menu on cards and table rows.
let draggingPaperIds = [];
function setupPaperTagGestures(host) {
  const paperFor = (target) => { const element = target.closest?.("[data-paper-id]"); return element ? { element, paper: state.papers.find((item) => item.id === element.dataset.paperId) } : null; };
  host.addEventListener("contextmenu", (event) => {
    const hit = paperFor(event.target);
    if (!hit?.paper || event.target.closest("input, textarea, select")) return;
    if (openPaperTagMenu(hit.paper, hit.element, { x: event.clientX, y: event.clientY })) event.preventDefault();
  });
  host.addEventListener("keydown", (event) => {
    if (!(event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey))) return;
    const hit = paperFor(event.target);
    if (hit?.paper && openPaperTagMenu(hit.paper, event.target)) event.preventDefault();
  });
  let press = null;
  const cancel = () => { if (press) { clearTimeout(press.timer); press = null; } };
  host.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "touch") return;
    const hit = paperFor(event.target);
    if (!hit?.paper || !canContribute()) return;
    cancel();
    press = { x: event.clientX, y: event.clientY, timer: setTimeout(() => {
      press = null;
      if (openPaperTagMenu(hit.paper, hit.element, { x: event.clientX, y: event.clientY })) {
        // The finger lifting would also "click" the card; swallow that one click.
        const swallow = (click) => { click.preventDefault(); click.stopPropagation(); };
        host.addEventListener("click", swallow, { capture: true, once: true });
        setTimeout(() => host.removeEventListener("click", swallow, true), 800);
      }
    }, 500) };
  });
  host.addEventListener("pointermove", (event) => { if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) cancel(); });
  for (const type of ["pointerup", "pointercancel", "scroll"]) host.addEventListener(type, cancel, { passive: true });
  // Drag papers onto a tag in the sidebar.
  host.addEventListener("dragstart", (event) => {
    const hit = paperFor(event.target);
    if (!hit?.paper || !canContribute()) return;
    draggingPaperIds = state.selectedIds.has(hit.paper.id) && state.selectedIds.size > 1 ? [...state.selectedIds] : [hit.paper.id];
    event.dataTransfer.setData("text/x-paper-ids", JSON.stringify(draggingPaperIds));
    event.dataTransfer.setData("text/plain", hit.paper.title);
    event.dataTransfer.effectAllowed = "copy";
  });
  host.addEventListener("dragend", () => { draggingPaperIds = []; });
}

const paperDrop = {
  accepts: (tag) => draggingPaperIds.length > 0 && state.papers.some((paper) => draggingPaperIds.includes(paper.id) && canApply(tag, paper, state.identity)),
  drop: async (tag, ids) => {
    const papers = state.papers.filter((paper) => ids.includes(paper.id));
    try {
      const result = await applyTag(tag, papers, tagContext());
      toast(`Tagged ${result.changed} paper${result.changed === 1 ? "" : "s"} ${tag.name}${result.skipped ? ` (${result.skipped} skipped)` : ""}`);
      await reloadAfterTagChange();
    } catch (error) { toast(error.message, true); }
  },
};

function selectedPapersForTags() {
  return state.papers.filter((paper) => state.selectedIds.has(paper.id));
}

async function newTag(papers = selectedPapersForTags()) {
  const choice = await openNewTagDialog({ dialog: elements.newTagDialog, tags: currentTags(), papers, canPublic: canManagePublicTags(), canSuggest: state.identity?.role === "user", canShare: canContribute() });
  if (!choice) return;
  try {
    if (choice.action === "suggest") {
      const result = await suggestTag(choice.name, papers, tagContext());
      toast(`Suggested ${choice.name} for ${result.changed} paper${result.changed === 1 ? "" : "s"}${result.skipped ? ` (${result.skipped} already tagged or suggested)` : ""}; an editor will review it`);
      return;
    }
    if (choice.action === "use") {
      if (papers.length) { const result = await applyTag(choice.tag, papers, tagContext()); toast(`Tagged ${result.changed} paper${result.changed === 1 ? "" : "s"} ${choice.tag.name}`); }
      else setFilter(TAG_FILTER_KIND[choice.tag.kind], tagFilterValue(choice.tag));
    } else {
      const tag = await createTag({ kind: choice.kind, name: choice.name, color: choice.color, papers }, tagContext());
      toast(`Tag ${tag.name} created`);
      await Promise.all([loadPapers(), loadSettings()]);
      if (tag.kind === "shared") { const shared = state.sharedTags.find((item) => item.id === tag.id); if (shared) await openSharedTagDialog(shared); }
      return;
    }
    await Promise.all([loadPapers(), loadSettings()]);
  } catch (error) { toast(error.message, true); }
}

function renderNavigation() {
  elements.allCount.textContent = String(state.papers.length);
  if (canManagePublicTags()) {
    const now = Date.now();
    document.querySelector("#recent-untagged-count").textContent = String(state.papers.filter(paper => !paper.folders.length && recentlyAdded(paper, now)).length);
  }
  elements.flaggedCount.textContent = String(state.papers.filter((paper) => paper.flagged).length);
  elements.slidesCount.textContent = String(state.papers.filter((paper) => paper.slides).length);
  elements.readingListCount.textContent = String(state.papers.filter(onReadingList).length);
  for (const item of document.querySelectorAll(".sidebar [data-filter]")) {
    item.classList.toggle("active", item.dataset.filter === state.filter.kind);
  }
  const activeTab = state.filter.kind === "reading-list" ? "reading" : "library";
  for (const tab of document.querySelectorAll("#mobile-tabbar [data-tab]")) {
    if (tab.dataset.tab === activeTab) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
  renderTags();
  elements.folderOptions.replaceChildren(...state.folders.map((folder) => { const option = node("option"); option.value = folder; return option; }));
  elements.privateTagOptions.replaceChildren(...state.privateTags.map((tag) => { const option = node("option"); option.value = tag; return option; }));
}

function folderAbbreviation(folder) {
  return Object.hasOwn(state.folderAbbreviations, folder) && typeof state.folderAbbreviations[folder] === "string"
    ? state.folderAbbreviations[folder]
    : "";
}

async function saveFolderAbbreviation(folder, input, save) {
  save.disabled = true;
  try {
    const updated = await api("/api/folders/abbreviations", { method: "PATCH", body: { name: folder, abbreviation: input.value } });
    if (updated.abbreviation) Object.defineProperty(state.folderAbbreviations, folder, { value: updated.abbreviation, enumerable: true, configurable: true, writable: true });
    else delete state.folderAbbreviations[folder];
    input.value = updated.abbreviation;
    const status = input.closest(".folder-settings-row")?.querySelector(".folder-settings-identity small");
    if (status) status.textContent = updated.abbreviation ? "Sidebar: " + updated.abbreviation : "Full name shown in sidebar";
    renderNavigation();
    toast(updated.abbreviation ? "Public tag " + folder + " will show as " + updated.abbreviation : "Public tag " + folder + " now shows its full name");
  } catch (error) {
    toast(error.message, true);
  } finally {
    save.disabled = false;
  }
}

function renderFolderSettings() {
  document.querySelector("#settings-tags-count").textContent = `(${state.folders.length})`;
  if (!state.folders.length) {
    elements.folderSettingsList.replaceChildren(node("p", "folder-empty", "No public tags yet. Assign a new name from a paper or bulk selection."));
    return;
  }
  elements.folderSettingsList.replaceChildren(...state.folders.map((folder) => {
    const row = node("div", "folder-settings-row");
    const identity = node("div", "folder-settings-identity");
    identity.append(node("strong", "", folder), node("small", "", folderAbbreviation(folder) ? "Sidebar: " + folderAbbreviation(folder) : "Full name shown in sidebar"));
    const abbreviationLabel = node("label", "folder-abbreviation-field");
    abbreviationLabel.append(node("span", "", "Abbreviation"));
    const abbreviation = node("input");
    abbreviation.maxLength = 24;
    abbreviation.placeholder = "Optional";
    abbreviation.value = folderAbbreviation(folder);
    abbreviation.setAttribute("aria-label", "Sidebar abbreviation for " + folder);
    abbreviationLabel.append(abbreviation);
    const save = button("Save", "button primary", () => saveFolderAbbreviation(folder, abbreviation, save));
    abbreviation.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        void saveFolderAbbreviation(folder, abbreviation, save);
      }
    });
    const rename = button("Rename", "button ghost", () => renameTag(folder));
    const remove = button("Delete", "button danger", () => deleteTag(folder));
    const actions = node("div", "folder-settings-actions");
    actions.append(save, rename, remove);
    row.append(identity, abbreviationLabel, actions);
    return row;
  }));
}

function clearAccountFilters() {
  state.accountFilters = { query: "", role: "all", status: "all" };
  elements.accountSearch.value = "";
  elements.accountRoleFilter.value = "all";
  elements.accountStatusFilter.value = "all";
  renderAccountSettings();
}

function filteredAccounts(accounts = state.settings?.accounts ?? []) {
  const query = state.accountFilters.query.trim().toLocaleLowerCase();
  return accounts.filter((account) => {
    const matchesQuery = !query || [account.displayName, account.username, account.email]
      .filter(Boolean)
      .some((value) => String(value).toLocaleLowerCase().includes(query));
    const matchesRole = state.accountFilters.role === "all" || account.role === state.accountFilters.role;
    const matchesStatus = state.accountFilters.status === "all"
      || (state.accountFilters.status === "enabled" ? account.enabled : !account.enabled);
    return matchesQuery && matchesRole && matchesStatus;
  });
}

function renderAccountSummary(accounts, visibleAccounts) {
  if (!elements.accountSummary) return;
  const enabled = accounts.filter((account) => account.enabled).length;
  const roleCount = (role) => accounts.filter((account) => account.role === role).length;
  const filtersActive = Boolean(state.accountFilters.query)
    || state.accountFilters.role !== "all"
    || state.accountFilters.status !== "all";
  const metric = (value, singular, plural = singular + "s") => {
    const item = node("span", "account-summary-metric");
    item.append(node("strong", "", String(value)), node("small", "", value === 1 ? singular : plural));
    return item;
  };
  elements.accountSummary.replaceChildren(
    metric(accounts.length, "account"),
    metric(enabled, "enabled"),
    metric(roleCount("editor"), "editor"),
    metric(roleCount("editor-pro"), "Editor Pro"),
    metric(roleCount("user"), "user"),
    metric(roleCount("user-pro"), "User Pro"),
    metric(roleCount("visitor"), "visitor"),
    node("span", `account-filter-result${filtersActive ? " active" : ""}`, filtersActive ? `Showing ${visibleAccounts.length} of ${accounts.length}` : "All accounts shown"),
  );
  elements.clearAccountFilters.disabled = !filtersActive;
}

function renderAccountBulkSelection(accounts = state.settings?.accounts ?? [], visibleAccounts = filteredAccounts(accounts)) {
  const availableIds = new Set(accounts.map(({ id }) => id));
  state.selectedAccountIds = new Set([...state.selectedAccountIds].filter((id) => availableIds.has(id)));
  const count = state.selectedAccountIds.size;
  const visibleIds = visibleAccounts.map(({ id }) => id);
  const selectedVisible = visibleIds.filter((id) => state.selectedAccountIds.has(id)).length;
  elements.accountSelectedCount.textContent = `${count} selected`;
  elements.selectAllAccounts.disabled = visibleIds.length === 0;
  elements.selectAllAccounts.checked = Boolean(visibleIds.length) && selectedVisible === visibleIds.length;
  elements.selectAllAccounts.indeterminate = selectedVisible > 0 && selectedVisible < visibleIds.length;
  elements.accountBulkAction.disabled = count === 0;
  elements.accountBulkPassword.disabled = count === 0;
  elements.accountBulkForm.hidden = count === 0;
  elements.accountBulkForm.classList.toggle("has-selection", count > 0);
  const apply = elements.accountBulkForm.querySelector("button[type=submit]");
  apply.disabled = count === 0 || !elements.accountBulkAction.value;
}

function renderAccountSettings() {
  if (!elements.accountSettingsList) return;
  const accounts = state.settings?.accounts ?? [];
  const visibleAccounts = filteredAccounts(accounts);
  renderAccountSummary(accounts, visibleAccounts);
  if (!accounts.length) {
    state.selectedAccountIds.clear();
    elements.accountSettingsList.replaceChildren(node("p", "account-empty", "No additional accounts yet. Add an account from the Add accounts section."));
    renderAccountBulkSelection(accounts, visibleAccounts);
    return;
  }
  if (!visibleAccounts.length) {
    const empty = node("div", "account-empty");
    empty.append(
      node("strong", "", "No accounts match these filters"),
      node("span", "muted", "Try another name, role, or access status."),
      button("Clear filters", "button ghost", clearAccountFilters),
    );
    elements.accountSettingsList.replaceChildren(empty);
    renderAccountBulkSelection(accounts, visibleAccounts);
    return;
  }
  elements.accountSettingsList.replaceChildren(...visibleAccounts.map((account) => {
    const card = node("form", "account-settings-card");
    const heading = node("div", "account-settings-heading");
    const selectLabel = node("label", "account-settings-select");
    const select = node("input");
    select.type = "checkbox";
    select.checked = state.selectedAccountIds.has(account.id);
    select.setAttribute("aria-label", `Select @${account.username}`);
    select.addEventListener("change", () => {
      if (select.checked) state.selectedAccountIds.add(account.id);
      else state.selectedAccountIds.delete(account.id);
      renderAccountBulkSelection(accounts, visibleAccounts);
    });
    selectLabel.append(select);
    const identity = node("div", "account-settings-identity");
    identity.append(node("strong", "", account.displayName), node("span", "muted", [`@${account.username}`, account.email].filter(Boolean).join(" · ")));
    const badges = node("div", "account-settings-badges");
    const roleBadge = node("span", "account-settings-badge");
    roleBadge.append(roleDisplay(account.role));
    const statusBadge = node("span", `account-settings-badge${account.enabled ? "" : " disabled"}`, account.enabled ? "Enabled" : "Disabled");
    badges.append(roleBadge, statusBadge);
    heading.append(selectLabel, identity, badges);
    const fields = node("div", "account-settings-fields" + (state.passwordHintsEnabled ? "" : " without-password-hints"));
    const displayNameLabel = node("label", "", "Display name");
    const displayName = node("input");
    displayName.name = "displayName";
    displayName.maxLength = 80;
    displayName.value = account.displayName;
    displayNameLabel.append(displayName);
    const emailLabel = node("label", "", "Email");
    const email = node("input");
    email.type = "email";
    email.name = "email";
    email.maxLength = 320;
    email.value = account.email ?? "";
    email.placeholder = "Optional";
    emailLabel.append(email);
    const roleLabel = node("label", "", "Role");
    const roleSelect = node("select");
    roleSelect.name = "role";
    roleSelect.append(new Option("Editor", "editor"), new Option("Editor Pro", "editor-pro"), new Option("User", "user"), new Option("User Pro", "user-pro"), new Option("Visitor", "visitor"));
    roleSelect.value = account.role;
    roleLabel.append(roleSelect);
    const enabledLabel = node("label", "account-enabled-field");
    const enabledControl = node("span", "account-enabled-control");
    const enabledText = node("strong", "account-enabled-copy");
    const enabled = node("input");
    enabled.type = "checkbox";
    enabled.name = "enabled";
    enabled.checked = account.enabled;
    const showEnabledState = (value, pending = false) => {
      enabledText.textContent = pending ? "Updating..." : value ? "Enabled" : "Disabled";
      statusBadge.textContent = value ? "Enabled" : "Disabled";
      statusBadge.className = `account-settings-badge${value ? "" : " disabled"}`;
      enabled.setAttribute("aria-label", `${value ? "Disable" : "Enable"} @${account.username}`);
    };
    showEnabledState(account.enabled);
    enabledControl.append(enabled, enabledText);
    enabledLabel.append(node("span", "", "Access"), enabledControl);
    enabled.addEventListener("change", async () => {
      const previousEnabled = account.enabled;
      const nextEnabled = enabled.checked;
      enabled.disabled = true;
      showEnabledState(nextEnabled, true);
      try {
        const updated = await api(`/api/settings/accounts/${account.id}`, { method: "PATCH", body: { enabled: nextEnabled } });
        account.enabled = updated.enabled;
        enabled.checked = updated.enabled;
        showEnabledState(updated.enabled);
        renderAccountSummary(accounts, filteredAccounts(accounts));
        await loadUserStatus();
        toast(`${updated.enabled ? "Enabled" : "Disabled"} @${account.username}`);
        if (state.accountFilters.status !== "all") renderAccountSettings();
      } catch (error) {
        account.enabled = previousEnabled;
        enabled.checked = previousEnabled;
        showEnabledState(previousEnabled);
        toast(error.message, true);
      } finally {
        enabled.disabled = false;
      }
    });
    const passwordHintLabel = node("label", "", "Password hint");
    const passwordHint = node("input");
    passwordHint.name = "passwordHint";
    passwordHint.maxLength = 160;
    passwordHint.value = account.passwordHint ?? "";
    passwordHint.placeholder = "Optional";
    passwordHint.autocomplete = "off";
    passwordHintLabel.append(passwordHint);
    const passwordLabel = node("label", "", "Reset password");
    const password = node("input");
    password.type = "password";
    password.name = "password";
    password.minLength = ACCOUNT_PASSWORD_MIN_LENGTH;
    password.placeholder = "Leave blank to keep current";
    password.autocomplete = "new-password";
    passwordLabel.append(password);
    fields.append(displayNameLabel, emailLabel, roleLabel, enabledLabel, ...(state.passwordHintsEnabled ? [passwordHintLabel] : []), passwordLabel);
    const actions = node("div", "account-settings-actions");
    const save = button("Save changes", "button primary");
    save.type = "submit";
    save.disabled = true;
    const remove = button("Delete", "button danger", async () => {
      if (!window.confirm(`Delete @${account.username}? Their papers remain in the shared library as read-only records.`)) return;
      try {
        await api(`/api/settings/accounts/${account.id}`, { method: "DELETE" });
        await Promise.all([loadSettings(), loadPapers(), loadUserStatus()]);
        toast(`Deleted @${account.username}`);
      } catch (error) { toast(error.message, true); }
    });
    const syncSaveState = () => {
      save.disabled = displayName.value === account.displayName
        && email.value.trim() === (account.email ?? "")
        && roleSelect.value === account.role
        && (!state.passwordHintsEnabled || passwordHint.value.trim() === (account.passwordHint ?? ""))
        && !password.value;
      roleBadge.textContent = roleSelect.value;
    };
    [displayName, email, roleSelect, ...(state.passwordHintsEnabled ? [passwordHint] : []), password].forEach((field) => {
      field.addEventListener(field === roleSelect ? "change" : "input", syncSaveState);
    });
    actions.append(save, remove);
    card.append(heading, actions, fields);
    card.addEventListener("submit", async (event) => {
      event.preventDefault();
      save.disabled = true;
      try {
        const body = { displayName: displayName.value, email: email.value, role: roleSelect.value };
        if (state.passwordHintsEnabled) body.passwordHint = passwordHint.value;
        if (password.value) body.password = password.value;
        await api(`/api/settings/accounts/${account.id}`, { method: "PATCH", body });
        await Promise.all([loadSettings(), loadUserStatus()]);
        toast(`Updated @${account.username}`);
      } catch (error) {
        toast(error.message, true);
        syncSaveState();
      }
    });
    return card;
  }));
  renderAccountBulkSelection(accounts, visibleAccounts);
}

async function refreshTags({ notify = false } = {}) {
  try {
    const [folders, privateTags, sharedTags, tagPreferences] = await Promise.all([
      api("/api/folders"),
      canContribute() ? api("/api/private-tags") : Promise.resolve([]),
      canContribute() ? api("/api/shared-tags") : Promise.resolve([]),
      canContribute() ? api("/api/tag-preferences") : Promise.resolve({ colors: {}, order: [] }),
    ]);
    state.folders = folders;
    state.privateTags = privateTags;
    state.sharedTags = sharedTags;
    state.tagPreferences = tagPreferences;
    renderFolderSettings();
    renderNavigation();
    if (notify) toast("Tags updated");
  } catch (error) {
    toast(error.message, true);
  }
}

const TABLE_BATCH_SIZE = 100;
const tableView = { key: "", records: null, limit: TABLE_BATCH_SIZE, papers: [], pdfTextOnly: [] };
function renderTable(papers, pdfTextOnly = []) {
  const key = JSON.stringify([state.search, state.sort, state.filter, state.tagFilters]);
  if (tableView.key !== key || tableView.records !== state.papers) tableView.limit = TABLE_BATCH_SIZE;
  Object.assign(tableView, { key, records: state.papers, papers, pdfTextOnly });
  const paperRow = (paper) => {
    const row = node("tr", [paper.id === state.selectedId ? "selected" : "", state.selectedIds.has(paper.id) ? "multi-selected" : ""].filter(Boolean).join(" "));
    row.dataset.paperId = paper.id;
    row.draggable = canContribute();
    row.tabIndex = 0;
    row.addEventListener("click", (event) => {
      if (event.ctrlKey || event.metaKey) togglePaperSelection(paper.id);
      else openDetails(paper.id);
    });
    row.addEventListener("keydown", (event) => { if (event.key === "Enter" && event.target === row) openDetails(paper.id); });

    const starCell = node("td", "selection-cell");
    const selection = node("input");
    selection.type = "checkbox";
    selection.checked = state.selectedIds.has(paper.id);
    selection.setAttribute("aria-label", `Select ${paper.title}`);
    selection.addEventListener("click", (event) => event.stopPropagation());
    selection.addEventListener("change", () => togglePaperSelection(paper.id));
    const attentionControls = node("span", "paper-attention-controls");
    const star = button(paper.flagged ? "★" : "☆", `star-button${paper.flagged ? " on" : ""}`, async (event) => {
      event.stopPropagation();
      try {
        await api("/api/papers/" + paper.id + "/star", { method: "PATCH", body: { flagged: !paper.flagged } });
        await loadPapers({ revealId: paper.id });
        toast(paper.flagged ? "Removed from starred" : "Added to starred");
      } catch (error) { toast(error.message, true); }
    });
    star.setAttribute("aria-label", paper.flagged ? "Remove star" : "Add star");
    const priorityNames = ["none", "low", "medium", "high"];
    const currentPriority = Math.min(3, Math.max(0, Number(paper.priority) || 0));
    const nextPriority = currentPriority >= 3 ? 0 : currentPriority + 1;
    const priority = button("", "priority-button", async (event) => {
      event.stopPropagation();
      try {
        await api("/api/papers/" + paper.id + "/priority", { method: "PATCH", body: { level: nextPriority } });
        await loadPapers({ revealId: paper.id });
        toast(`Priority set to ${priorityNames[nextPriority]}`);
      } catch (error) { toast(error.message, true); }
    });
    priority.dataset.level = String(currentPriority);
    priority.setAttribute("aria-label", `Priority ${priorityNames[currentPriority]}. Set to ${priorityNames[nextPriority]}`);
    priority.title = priority.getAttribute("aria-label");
    priority.append(node("span"), node("span"), node("span"));
    const selectionTarget = node("label", "paper-selection-target");
    selectionTarget.addEventListener("click", (event) => event.stopPropagation());
    selectionTarget.append(selection);
    starCell.append(selectionTarget);
    if (canContribute()) {
      attentionControls.append(star, priority);
      starCell.append(attentionControls);
    }

    const paperCell = node("td", "paper-main-cell");
    const hasTitleAbbreviation = Boolean(paper.titleAbbr && paper.titleAbbr !== paper.title);
    const title = node("span", `paper-title${hasTitleAbbreviation ? " abbreviated" : ""}`, hasTitleAbbreviation ? paper.titleAbbr : paper.title);
    paperCell.append(title);
    if (hasTitleAbbreviation) paperCell.append(node("span", "paper-full-title", paper.title));
    paperCell.append(node("span", "paper-author", displayAuthorNames(paper.authors) || "Unknown author"));
    paperCell.append(node("span", "paper-owner", paper.owner?.id === state.identity?.accountId ? "Added by you" : `Added by ${paper.owner?.name || "Admin"}`));
    const quickActions = node("div", "paper-quick-actions");
    const onlineSource = role() === "visitor" ? null : onlinePdfSources(paper)[0];
    if (paper.pdf || onlineSource) {
      const read = button(paper.pdf ? "Read PDF" : "Read online", "button ghost paper-quick-read", event => {
        event.stopPropagation();
        void readAttachment(paper, paper.pdf ? "pdf" : "online", paper.pdf ? undefined : onlineSource?.id);
      });
      read.setAttribute("aria-label", `${paper.pdf ? "Read PDF" : "Read online"}: ${paper.title}`);
      quickActions.append(read);
    }
    // Connections, Use in research and editing live in the paper's details (its Use menu and Manage paper).
    paperCell.append(quickActions);
    const textHit = fulltextSearch.results.get(paper.id);
    if (textHit) paperCell.append(fulltextSnippet(paper, textHit));
    const yearCell = node("td", "paper-year-cell", paper.year || "n/a");
    const collectionCell = node("td", "paper-collection-cell");
    const collection = abbreviatedCollection(paper);
    const collectionProperties = node("div", "collection-properties");
    for (const property of collection.properties.length ? collection.properties : [collection]) {
      const collectionPill = node("span", `collection-pill ${property.kind || "library"}`, property.short);
      collectionPill.title = `${property.kind === "preprint" ? "Preprint" : property.kind === "publication" ? "Publication" : "Collection"}: ${property.full}`;
      collectionProperties.append(collectionPill);
    }
    collectionCell.append(collectionProperties);
    const tagsCell = node("td", "paper-tags-cell");
    const assignedTags = [
      ...(paper.folders ?? []).map((tag) => ({ tag, privateTag: false })),
      ...(paper.privateTags ?? []).map((tag) => ({ tag, privateTag: true })),
      ...state.sharedTags.filter((tag) => tag.paperIds.includes(paper.id)).map((tag) => ({ tag: tag.name, privateTag: false, sharedTagId: tag.id })),
    ];
    if (!assignedTags.length) {
      tagsCell.append(node("span", "paper-tags-empty", "No tags"));
    } else {
      const tagsList = node("div", "paper-tags-list");
      const tagPill = ({ tag, privateTag, sharedTagId }) => {
        const key = sharedTagId ? `shared:${sharedTagId}` : privateTag ? `private:${tag}` : `public:${tag}`;
        const pill = button("", `paper-tag-pill${privateTag ? " private" : sharedTagId ? " shared" : ""}`, (event) => {
          event.stopPropagation();
          setFilter(sharedTagId ? "shared-tag" : privateTag ? "private-tag" : "folder", sharedTagId || tag);
        });
        pill.append(tagDot(state.tagPreferences.colors[key] ?? null), node("span", "", tag));
        if (privateTag || sharedTagId) { const icon = node("span", `tag-kind ${privateTag ? "tag-kind-private" : "tag-kind-shared"}`, privateTag ? "🔒" : "👥"); icon.setAttribute("aria-hidden", "true"); pill.append(icon); }
        pill.title = sharedTagId ? `Open shared tag ${tag}` : privateTag ? `Open your private tag ${tag}` : `Open public tag ${tag}`;
        return pill;
      };
      tagsList.append(...assignedTags.slice(0, 3).map(tagPill));
      if (assignedTags.length > 3) {
        const hidden = assignedTags.slice(3);
        const names = hidden.map(({ tag, privateTag, sharedTagId }) => sharedTagId ? `${tag} (shared)` : privateTag ? `${tag} (private)` : tag).join(", ");
        const remaining = button(`+${hidden.length}`, "paper-tags-more", (event) => {
          event.stopPropagation();
          const pills = hidden.map(tagPill);
          remaining.replaceWith(...pills);
          pills[0].focus();
        });
        remaining.setAttribute("aria-label", `Show ${hidden.length} more ${hidden.length === 1 ? "tag" : "tags"}: ${names}`);
        remaining.title = names;
        tagsList.append(remaining);
      }
      tagsCell.append(tagsList);
    }
    const slidesCell = node("td", "paper-slides-cell");
    if (paper.slides) {
      const openSlides = button("PDF", "paper-slide-link", (event) => {
        event.stopPropagation();
        void readAttachment(paper, "slides");
      });
      openSlides.setAttribute("aria-label", `Open slides for ${paper.title}`);
      openSlides.title = paper.slides.name || "Open slide PDF";
      slidesCell.append(openSlides);
    } else {
      slidesCell.append(node("span", "paper-slides-empty sr-only", "No slides"));
    }
    const menuCell = node("td", "paper-menu-cell");
    if (canEditPaper(paper)) {
      const menu = button("Edit", "row-menu", (event) => { event.stopPropagation(); openPaperDialog(paper); });
      menu.setAttribute("aria-label", `Edit ${paper.title}`);
      menuCell.append(menu);
    } else if (canEditTitleAbbreviation(paper)) {
      const abbreviation = button("Abbr", "row-menu", (event) => { event.stopPropagation(); editTitleAbbreviation(paper); });
      abbreviation.setAttribute("aria-label", `Edit title abbreviation for ${paper.title}`);
      menuCell.append(abbreviation);
    }
    row.append(starCell, paperCell, yearCell, collectionCell, tagsCell);
    if (canContribute()) row.append(slidesCell);
    row.append(menuCell);
    return row;
  };
  const visiblePapers = papers.slice(0, tableView.limit);
  const visibleTextOnly = pdfTextOnly.slice(0, Math.max(0, tableView.limit - visiblePapers.length));
  const cardsView = currentLibraryView() === "cards";
  syncLibraryViewControls(cardsView);
  if (cardsView) {
    elements.paperList.replaceChildren();
    renderPaperCards(elements.paperCards, visiblePapers, visibleTextOnly, paperCardContext(pdfTextOnly.length));
  } else {
    elements.paperCards.replaceChildren();
    const rows = visiblePapers.map(paperRow);
    if (visibleTextOnly.length) {
      const textRows = visibleTextOnly.map(paperRow);
      const divider = node("tr", "fulltext-divider");
      const label = node("td", "", `Also found in PDF text (${pdfTextOnly.length})`);
      label.colSpan = textRows[0].children.length;
      divider.append(label);
      rows.push(divider, ...textRows);
    }
    elements.paperList.replaceChildren(...rows);
  }
  const total = papers.length + pdfTextOnly.length;
  document.querySelector('#library-more').hidden = total <= TABLE_BATCH_SIZE;
  document.querySelector('#library-shown').textContent = `${Math.min(tableView.limit, total)} of ${total} papers shown`;
  const more = document.querySelector('#library-show-more');
  more.hidden = tableView.limit >= total;
  more.textContent = `Show next ${Math.min(TABLE_BATCH_SIZE, Math.max(0, total - tableView.limit))} papers`;
}

// Library view: reading cards by default, the table for curation. Remembered per account in this browser.
let libraryViewCache = { accountId: null, view: "cards" };
function currentLibraryView() {
  const accountId = state.identity?.accountId ?? "";
  if (libraryViewCache.accountId !== accountId) libraryViewCache = { accountId, view: readLibraryView(localStorage, accountId) };
  return libraryViewCache.view;
}
function setLibraryView(view) {
  libraryViewCache = { accountId: state.identity?.accountId ?? "", view };
  try { localStorage.setItem(libraryViewKey(libraryViewCache.accountId), view); } catch {}
  render({ navigation: false, details: false });
}
function syncLibraryViewControls(cardsView) {
  elements.paperTableWrap.hidden = cardsView;
  elements.paperCards.hidden = !cardsView;
  elements.app.classList.toggle("library-cards", cardsView);
  for (const control of elements.libraryViewButtons) control.setAttribute("aria-pressed", String(control.dataset.libraryView === (cardsView ? "cards" : "table")));
}
function renderLibraryFilterPanel() {
  const tags = [
    ...state.folders.map((name) => ({ kind: "folder", value: name, label: name })),
    ...(canContribute() ? state.privateTags.map((name) => ({ kind: "private-tag", value: name, label: `${name} (private)` })) : []),
    ...(role() === "visitor" ? [] : state.sharedTags.map((tag) => ({ kind: "shared-tag", value: tag.id, label: `${tag.name} (shared)` }))),
  ].map((tag) => ({ ...tag, active: selectedTagFilter(tag.kind, tag.value) }));
  renderFilterPanel(elements.libraryFilterPanel, {
    filters: state.libraryFilters,
    canUseStatus: canContribute(),
    tags,
    onChange: (filters) => { state.libraryFilters = normalizeLibraryFilters(filters); render({ details: false }); },
    onTag: (kind, value) => setFilter(kind, value),
    onClear: () => {
      state.libraryFilters = { ...EMPTY_LIBRARY_FILTERS };
      if (state.tagFilters.length) setFilter("all");
      else render({ details: false });
    },
  });
}

// "Suggested next" under the reading list: built in this browser from the reader's private statuses and the
// shared Connections graph (0 model requests). The graph is fetched again only when papers or their tags
// change, not on every library reload (a star or a status change leaves it as it was).
const readingSuggestions = { key: null, graph: null, loading: null };
const suggestionGraphKey = () => state.papers.map((paper) => `${paper.id}:${(paper.folders ?? []).join("|")}:${(paper.privateTags ?? []).join("|")}`).join("\n");

function renderReadingSuggestions() {
  const host = document.querySelector("#reading-suggestions");
  const show = state.filter.kind === "reading-list" && canContribute() && !state.search.trim() && !state.tagFilters.length;
  host.hidden = !show;
  if (!show) return;
  host.querySelector("#reading-list-empty-note").hidden = state.papers.some(onReadingList);
  const list = host.querySelector("#reading-suggestions-list");
  const key = suggestionGraphKey();
  if (readingSuggestions.key !== key) {
    if (!readingSuggestions.loading) {
      readingSuggestions.loading = api("/api/graph")
        .then((graph) => { readingSuggestions.graph = graph; })
        .catch(() => { readingSuggestions.graph = null; })
        .finally(() => { readingSuggestions.key = key; readingSuggestions.loading = null; renderReadingSuggestions(); });
    }
    list.replaceChildren(node("p", "reading-suggestions-status", "Finding papers connected to your reading…"));
    return;
  }
  const graph = readingSuggestions.graph;
  const items = suggestNext(state.papers, (id) => graph ? rankPaperConnections(graph, id) : []);
  if (!items.length) {
    list.replaceChildren(node("p", "reading-suggestions-status", "No suggestions yet. Papers connected to what you read will appear here."));
    return;
  }
  const context = paperCardContext(0);
  list.replaceChildren(...items.map((item) => {
    const card = paperCard(item.paper, context);
    card.querySelector(".paper-card-meta")?.after(node("p", "paper-card-reason", suggestionLine(item)));
    return card;
  }));
}

function paperCardContext(textOnlyTotal) {
  const onlineSource = (paper) => role() === "visitor" ? null : onlinePdfSources(paper)[0];
  return {
    selectedId: state.selectedId,
    isSelected: (id) => state.selectedIds.has(id),
    tagDots: paperTagDots,
    draggable: canContribute(),
    toggleSelection: togglePaperSelection,
    openDetails,
    // Only a real venue or preprint server earns a badge; the default "Library" collection says nothing.
    collectionLabel: (paper) => { const collection = abbreviatedCollection(paper); const first = collection.properties[0] ?? collection; return first.kind === "library" || !first.kind && /^library$/i.test(first.short) ? "" : first.short || ""; },
    authorNames: (authors) => displayAuthorNames(authors),
    textHit: (paper) => { const hit = fulltextSearch.results.get(paper.id); return hit ? fulltextSnippet(paper, hit) : null; },
    // In the Slides list a card reads its slides; elsewhere the paper itself, and slides only when nothing else is readable.
    readSource: (paper) => { const online = onlineSource(paper), slides = paper.slides ? { label: "Read slides", kind: "slides" } : null; return state.filter.kind === "slides" && slides ? slides : paper.pdf ? { label: "Read PDF", kind: "pdf" } : online ? { label: "Read online", kind: "online", id: online.id } : slides; },
    read: (paper, source) => void readAttachment(paper, source.kind, source.id),
    canContribute: canContribute(),
    canUseOnline: (paper) => Boolean(onlineSource(paper)),
    async setReadingStatus(paper, status, control) {
      const previous = paper.readingStatus ?? "";
      control.disabled = true;
      try {
        const updated = await api("/api/papers/" + paper.id + "/reading-status", { method: "PATCH", body: { status } });
        paper.readingStatus = updated.readingStatus;
        control.dataset.status = updated.readingStatus || "none";
        if (state.filter.kind === "reading-list") render();
        else renderNavigation();
      } catch (error) { control.value = previous; toast(error.message, true); }
      finally { control.disabled = false; }
    },
    async toggleStar(paper) {
      try {
        await api("/api/papers/" + paper.id + "/star", { method: "PATCH", body: { flagged: !paper.flagged } });
        await loadPapers({ revealId: paper.id });
        toast(paper.flagged ? "Removed from starred" : "Added to starred");
      } catch (error) { toast(error.message, true); }
    },
    textOnlyTotal,
  };
}
elements.libraryViewButtons.forEach((control) => control.addEventListener("click", () => setLibraryView(control.dataset.libraryView)));

// PDF text search: a second, asynchronous layer under the instant metadata results. Only the latest
// request may change the list; older ones are aborted and their late answers ignored.
let fulltextSettingsTimer = 0;
const fulltextSearch = { seq: 0, timer: null, controller: null, loading: false, status: "", indexed: 0, total: 0, results: new Map(), settled: Promise.resolve(), settle: null };
const FULLTEXT_CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;

function fulltextQuery(search) {
  const text = parseCommandPaletteQuery(search).text.trim();
  return [...text].length >= 3 || (text.match(FULLTEXT_CJK)?.length ?? 0) >= 2 ? text : "";
}

function scheduleFulltextSearch() {
  clearTimeout(fulltextSearch.timer);
  fulltextSearch.controller?.abort();
  const seq = ++fulltextSearch.seq;
  const query = fulltextQuery(state.search);
  // `settled` lets the online lookup wait for this request before deciding there is no local match.
  fulltextSearch.settle?.();
  fulltextSearch.settled = new Promise((resolve) => { fulltextSearch.settle = resolve; });
  fulltextSearch.results = new Map();
  fulltextSearch.loading = Boolean(query && state.identity && fulltextSearch.status !== "off");
  if (!fulltextSearch.loading) { if (fulltextSearch.status !== "off") fulltextSearch.status = ""; renderFulltextStatus(); fulltextSearch.settle(); return; }
  renderFulltextStatus();
  fulltextSearch.timer = setTimeout(async () => {
    const controller = fulltextSearch.controller = new AbortController();
    let data = null;
    try { data = await api("/api/papers/fulltext?q=" + encodeURIComponent(query), { signal: controller.signal }); }
    catch { data = null; }
    if (seq !== fulltextSearch.seq) return;
    Object.assign(fulltextSearch, {
      loading: false,
      status: data?.status ?? "",
      indexed: data?.indexed ?? 0,
      total: data?.total ?? 0,
      results: new Map((data?.results ?? []).map((result) => [result.paperId, result])),
    });
    render({ navigation: false, details: false });
    fulltextSearch.settle();
  }, 300);
}

function renderFulltextStatus() {
  const { loading, status, indexed, total } = fulltextSearch;
  elements.searchFulltextStatus.textContent = !state.search.trim() ? ""
    : status === "unavailable" ? "PDF text search is unavailable on this server."
      : loading ? "Searching PDF text…"
        : status === "indexing" ? `PDF text: ${indexed} of ${total} PDFs indexed` : "";
}

// Papers whose PDF text matched but whose metadata did not; every other active filter still applies.
function fulltextOnlyPapers(matched) {
  if (!fulltextSearch.results.size) return [];
  const shown = new Set(matched.map((paper) => paper.id));
  const scoped = parseCommandPaletteQuery(state.search).filters.map((filter) => `${filter.scope}:"${filter.query}"`).join(" ");
  const candidates = new Map(filteredPapers({ ignoreText: true }).map((paper) => [paper.id, paper]));
  return [...fulltextSearch.results.keys()]
    .filter((id) => !shown.has(id) && candidates.has(id))
    .map((id) => candidates.get(id))
    .filter((paper) => !scoped || paperMatchesSearch({ ...paper,
      sharedTags: [...new Set([...(paper.sharedTags ?? []), ...state.sharedTags.filter(tag => tag.paperIds.includes(paper.id)).map(tag => tag.name)])],
      tagAbbreviations: paper.folders.map(folderAbbreviation).filter(Boolean) }, scoped));
}

function fulltextSnippet(paper, hit) {
  const snippet = button("", "paper-fulltext-snippet", (event) => {
    event.stopPropagation();
    const online = hit.source === "online" ? onlinePdfSources(paper)[0] : null;
    void readAttachment(paper, online ? "online" : "pdf", online?.id, { initialPage: hit.page });
  });
  const { text, highlights } = hit.snippet;
  snippet.append(`p. ${hit.page} · `);
  let cursor = 0;
  for (const [start, end] of highlights) {
    snippet.append(text.slice(cursor, start), node("mark", "", text.slice(start, end)));
    cursor = end;
  }
  snippet.append(text.slice(cursor));
  snippet.title = `Open page ${hit.page} of this PDF`;
  return snippet;
}

function renderHeader(papers) {
  const names = {
    all: ["Shared library", "All papers"],
    flagged: ["Saved for attention", "Starred papers"],
    slides: ["Slide library", "Presentation slides"],
    recent: ["Last 30 days", "Recently added"],
    "recent-untagged": ["Last 30 days", "Papers without public tags"],
    "reading-list": ["Only you see this list", "Reading list"],
    folder: ["Tag", state.filter.value],
    "private-tag": ["My private tag", state.filter.value],
    "shared-tag": ["Collaborative tag", activeSharedTag()?.name ?? "Shared tag"],
    tag: ["Tagged collection", state.filter.value],
    "multi-tag": ["Combined tag filter", state.tagFilters.map(tagFilterName).join(" + ")],
  };
  const [eyebrow, title] = names[state.filter.kind] ?? names.all;
  elements.viewEyebrow.textContent = eyebrow;
  elements.viewTitle.textContent = title;
  elements.resultCount.textContent = `${papers.length} paper${papers.length === 1 ? "" : "s"}`;
  const filterButtons = state.tagFilters.map((filter) => {
    const label = tagFilterName(filter);
    const remove = button(label + " ×", "active-tag-filter", () => setFilter(filter.kind, filter.value));
    const color = state.tagPreferences.colors[`${{ folder: "public", "private-tag": "private", "shared-tag": "shared" }[filter.kind]}:${filter.value}`];
    if (color) remove.prepend(tagDot(color), " ");
    remove.setAttribute("aria-label", "Remove tag filter " + label);
    return remove;
  });
  if (state.tagFilters.length > 1) {
    const clear = button("Clear all", "active-tag-filter-clear", () => setFilter("all"));
    filterButtons.push(clear);
  }
  elements.activeTagFilters.replaceChildren(...filterButtons);
  const filterCount = activeLibraryFilterCount(state.libraryFilters) + state.tagFilters.length;
  elements.libraryFilterCount.textContent = String(filterCount);
  elements.libraryFilterCount.hidden = filterCount === 0;
  elements.libraryFilterMenu.querySelector("summary").setAttribute("aria-label", filterCount ? `Filter papers, ${filterCount} active` : "Filter papers");
  if (elements.libraryFilterMenu.open) renderLibraryFilterPanel();
  elements.activeTagFilters.hidden = filterButtons.length === 0;
  renderAskThesePapers();
}

// Ask these papers: the whole library or the one selected tag, for accounts that can ask Pi.
let tagAskModule = null, tagAskPanel = null;
function tagAskScope() {
  const { kind, value } = state.filter;
  if (kind === "all") return { name: "" };
  if (kind === "folder") return { tag: `public:${value}`, name: value };
  if (kind === "private-tag") return { tag: `private:${value}`, name: value };
  if (kind === "shared-tag") { const tag = activeSharedTag(); return tag ? { tag: `shared:${tag.id}`, name: tag.name } : null; }
  return null;
}
function renderAskThesePapers() {
  const scope = canAskPi(role()) ? tagAskScope() : null;
  // "These papers" are the whole tag (or library): hidden while a search or a Filter-menu filter narrows the list.
  const narrowed = Boolean(state.search.trim()) || activeLibraryFilterCount(state.libraryFilters) > 0;
  elements.askThesePapers.hidden = !scope || narrowed;
  // The panel belongs to the scope it opened with: a new tag filter closes it.
  if (tagAskPanel && (!scope || tagAskPanel.scopeKey !== (scope.tag ?? ""))) tagAskPanel.close({ focus: false });
}
elements.askThesePapers.addEventListener("click", async () => {
  const scope = tagAskScope();
  if (!scope || !canAskPi(role()) || elements.askThesePapers.hidden) return;
  try {
    tagAskModule ??= await import("./tag-ask.js?v=2026-12-fulltext-1");
    tagAskPanel = tagAskModule.openTagAsk({ scope, api, toast });
  } catch (error) { toast(error.message, true); }
});

function renderExportLink() {
  const params = new URLSearchParams();
  if (state.selectedIds.size) {
    params.set("ids", [...state.selectedIds].join(","));
    elements.exportBibtexButton.textContent = `Export selected (${state.selectedIds.size})`;
    elements.desktopPaperlibButton.textContent = `Add selected to Paperlib (${state.selectedIds.size})`;
  } else if (state.tagFilters.length > 1) {
    const filteredIds = filteredPapers().map((paper) => paper.id);
    params.set("ids", filteredIds.join(","));
    elements.exportBibtexButton.textContent = `Export filtered (${filteredIds.length})`;
    elements.desktopPaperlibButton.textContent = `Add filtered to Paperlib (${filteredIds.length})`;
  } else if (state.filter.kind === "folder") {
    params.set("folder", state.filter.value);
    elements.exportBibtexButton.textContent = "Export tag BibTeX";
    elements.desktopPaperlibButton.textContent = "Add tag to Paperlib";
  } else if (state.filter.kind === "private-tag" || state.filter.kind === "shared-tag") {
    params.set("ids", filteredPapers().map((paper) => paper.id).join(","));
    const scope = state.filter.kind === "shared-tag" ? "shared" : "private";
    elements.exportBibtexButton.textContent = `Export ${scope} tag BibTeX`;
    elements.desktopPaperlibButton.textContent = `Add ${scope} tag to Paperlib`;
  } else {
    elements.exportBibtexButton.textContent = "Export BibTeX";
    elements.desktopPaperlibButton.textContent = "Add all to Paperlib";
  }
  elements.exportBibtexButton.href = `/api/export/bibtex${params.size ? `?${params}` : ""}`;
}

function papersForDesktopTransfer() {
  if (state.selectedIds.size) return state.papers.filter((paper) => state.selectedIds.has(paper.id));
  if (state.tagFilters.length > 1) return filteredPapers();
  if (state.filter.kind === "folder") return state.papers.filter((paper) => paper.folders.includes(state.filter.value));
  if (state.filter.kind === "private-tag") return state.papers.filter((paper) => paper.privateTags.includes(state.filter.value));
  if (state.filter.kind === "shared-tag") return state.papers.filter((paper) => activeSharedTag()?.paperIds.includes(paper.id));
  return state.papers;
}

function togglePaperSelection(id) {
  if (state.selectedIds.has(id)) state.selectedIds.delete(id);
  else state.selectedIds.add(id);
  render();
}

function renderBulkSelection(visiblePapers) {
  const count = state.selectedIds.size;
  const selectedPapers = state.papers.filter((paper) => state.selectedIds.has(paper.id));
  const permissions = bulkPaperPermissions(role(), selectedPapers);
  const allEditable = permissions.canEdit;
  elements.bulkToolbar.hidden = count === 0;
  elements.selectedCount.textContent = `${count} selected`;
  elements.bulkTagsButton.hidden = !count || !canContribute();
  // Everything else for the selection is in one small More menu. Export is the top bar's "Export selected"; Star and
  // Unstar are in Edit selected when every paper is editable, so the menu holds at most five items.
  const allStarred = selectedPapers.length > 0 && selectedPapers.every((paper) => paper.flagged);
  const tooMany = count > 12;
  const [research, insights, star, edit, remove, del] = bulkMenu.items;
  research.hidden = !canContribute();
  research.title = tooMany ? "Choose up to 12 papers" : "Compare selected papers around a research question";
  insights.hidden = !canGeneratePi(role()) || Boolean(insightBatch);
  insights.title = tooMany ? "Choose up to 12 papers" : "Generate Pi insights for the selected papers that need them";
  star.hidden = !permissions.canStar || allEditable;
  star.label = allStarred ? "Unstar selected" : "Star selected";
  star.run = () => setSelectedStarred(!allStarred);
  edit.hidden = !allEditable;
  remove.hidden = state.filter.kind !== "shared-tag" || !activeSharedTag()?.permissions.canEdit;
  del.hidden = !permissions.canDelete || bulkMenu.items.filter((item) => item !== del && !item.hidden).length >= 5;
  bulkMenu.update();
  const visibleIds = visiblePapers.map((paper) => paper.id);
  const visibleSelected = visibleIds.filter((id) => state.selectedIds.has(id)).length;
  elements.selectAllPapers.checked = visibleIds.length > 0 && visibleSelected === visibleIds.length;
  elements.selectAllPapers.indeterminate = visibleSelected > 0 && visibleSelected < visibleIds.length;
  elements.selectAllPapers.setAttribute('aria-label', `Select all ${visibleIds.length} matching library papers`);
  elements.selectAllPapers.title = `Select all ${visibleIds.length} matching library papers, including rows not yet shown`;
  const mobileSelectAll = document.querySelector("#mobile-select-all");
  mobileSelectAll.textContent = elements.selectAllPapers.checked ? "Deselect all" : `Select all ${visibleIds.length} matches`;
  mobileSelectAll.disabled = visibleIds.length === 0;
}

async function applyBulkEdit() {
  const data = Object.fromEntries(new FormData(elements.bulkEditForm));
  const tags = [];
  const folders = [];
  const papers = state.papers.filter((paper) => state.selectedIds.has(paper.id));
  if (!papers.length || !papers.every(canEditPaper)) return toast("Select only papers you can edit", true);
  const hasChanges = tags.length || folders.length || data.flagged !== "";
  if (!hasChanges) return toast("Choose at least one bulk change", true);
  const submit = document.querySelector("#apply-bulk-edit");
  submit.disabled = true;
  try {
    for (const paper of papers) {
      const changes = {};
      if (tags.length) changes.tags = [...new Set([...paper.tags, ...tags])];
      if (folders.length) changes.folders = [...new Set([...paper.folders, ...folders])];
      if (data.flagged !== "") changes.flagged = data.flagged === "true";
      await api(`/api/papers/${paper.id}`, { method: "PATCH", body: changes });
    }
    elements.bulkEditDialog.close();
    elements.bulkEditForm.reset();
    await loadPapers({ revealId: papers[0]?.id });
    toast(`Updated ${papers.length} paper${papers.length === 1 ? "" : "s"}`);
  } catch (error) {
    toast(error.message, true);
  } finally {
    submit.disabled = false;
  }
}

function openBulkEditor(fieldName = "") {
  elements.bulkEditDialog.showModal();
  if (fieldName) setTimeout(() => elements.bulkEditForm.elements.namedItem(fieldName)?.focus(), 0);
}


async function removeSelectedFromSharedTag() {
  const tag = activeSharedTag();
  const selectedIds = [...state.selectedIds];
  if (!tag?.permissions.canEdit || !selectedIds.length) return;
  try {
    const removing = new Set(selectedIds);
    await api("/api/shared-tags/" + tag.id, { method: "PATCH", body: { paperIds: tag.paperIds.filter((id) => !removing.has(id)) } });
    state.selectedIds.clear();
    await loadSettings();
    toast("Removed " + selectedIds.length + " paper" + (selectedIds.length === 1 ? "" : "s") + " from " + tag.name);
  } catch (error) { toast(error.message, true); }
}

async function setSelectedStarred(flagged) {
  const papers = state.papers.filter((paper) => state.selectedIds.has(paper.id));
  if (!papers.length || !canContribute()) return;
  try {
    for (const paper of papers) await api("/api/papers/" + paper.id + "/star", { method: "PATCH", body: { flagged } });
    await loadPapers({ revealId: papers[0]?.id });
    toast((flagged ? "Starred " : "Unstarred ") + papers.length + " paper" + (papers.length === 1 ? "" : "s"));
  } catch (error) {
    toast(error.message, true);
  }
}

async function addPapersToDesktop(papers) {
  if (!papers.length) return toast("No papers are available to transfer", true);
  elements.desktopPaperlibButton.disabled = true;
  toast("Connecting to desktop Paperlib…");
  try {
    const result = await sendToDesktopPaperlib(papers, {
      fallbackUrl: window.location.href,
      onProgress: ({ imported, total }) => {
        elements.desktopPaperlibButton.textContent = `Adding ${imported}/${total}`;
      },
    });
    toast(`Added ${result.imported} paper${result.imported === 1 ? "" : "s"} to desktop Paperlib`);
  } catch (error) {
    toast(`${error.message} Open desktop Paperlib on this computer and try again, or use Export BibTeX.`, true);
  } finally {
    elements.desktopPaperlibButton.disabled = false;
    renderExportLink();
  }
}

async function deleteSelectedPapers() {
  const selected = state.papers.filter((paper) => state.selectedIds.has(paper.id));
  if (!selected.every(canEditPaper)) return toast("Select only papers you can edit", true);
  const ids = selected.map((paper) => paper.id);
  if (!ids.length || !window.confirm(`Delete ${ids.length} selected paper${ids.length === 1 ? "" : "s"} and their stored PDFs? This cannot be undone.`)) return;
  try {
    for (const id of ids) await api(`/api/papers/${id}`, { method: "DELETE" });
    state.selectedIds.clear();
    state.selectedId = null;
    await loadPapers();
    toast(`Deleted ${ids.length} paper${ids.length === 1 ? "" : "s"}`);
  } catch (error) {
    toast(error.message, true);
  }
}

function metadataRow(list, label, value) {
  if (!value) return;
  list.append(node("dt", "", label), node("dd", "", value));
}

function metadataLinkRow(list, label, href, text = href) {
  if (!href) return;
  const link = node("a", "metadata-link", text);
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  const value = node("dd");
  value.append(link);
  list.append(node("dt", "", label), value);
}

function githubRepositoryName(url) {
  try {
    return new URL(url).pathname.split("/").filter(Boolean).slice(0, 2).join("/");
  } catch {
    return url;
  }
}

function metadataLinksRow(list, label, links) {
  if (!links?.length) return;
  const value = node("dd", "metadata-link-list");
  for (const href of links) {
    const link = node("a", "metadata-link", `${githubRepositoryName(href)} ↗`);
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    value.append(link);
  }
  list.append(node("dt", "", label), value);
}

function detailLink(label, href, style = "ghost") {
  const link = node("a", `button ${style}`, label);
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

function detailButton(label, action, style = "ghost") {
  return button(label, `button ${style}`, action);
}

function detailManageAction(control, symbol, label) {
  control.replaceChildren();
  const symbolElement = node("span", "detail-action-symbol", symbol);
  symbolElement.setAttribute("aria-hidden", "true");
  control.append(symbolElement, node("span", "detail-action-label", label));
  return control;
}

function detailAuthors(paper) {
  const text = displayAuthorNames(paper.authors) || "Unknown author";
  const separators = text.match(/\s(?:and|&)\s|;/gi)?.length ?? 0;
  const shouldFold = text.length > 150 || separators >= 5;
  const copy = node("p", "detail-authors", text);
  if (!shouldFold) return copy;

  const wrapper = node("div", "detail-authors-wrap");
  copy.classList.add("collapsed");
  copy.id = `paper-authors-${paper.id}`;
  const toggle = button("Show more", "detail-authors-toggle", () => {
    const expanded = toggle.getAttribute("aria-expanded") === "true";
    toggle.setAttribute("aria-expanded", String(!expanded));
    toggle.textContent = expanded ? "Show more" : "Show less";
    copy.classList.toggle("collapsed", expanded);
  });
  toggle.setAttribute("aria-controls", copy.id);
  toggle.setAttribute("aria-expanded", "false");
  wrapper.append(copy, toggle);
  return wrapper;
}

// One "Tags" field (Finder-style): every tag on the paper with its colour; × where this person may take it off;
// "＋ Tag…" opens the same tag menu as a right-click.
function tagsField(paper) {
  const section = node("section", "detail-block detail-tags");
  section.append(node("h3", "", "Tags"));
  const tags = currentTags();
  const byKey = new Map(tags.map((tag) => [tag.key, tag]));
  const chips = node("div", "chips");
  for (const key of paperTagKeys(paper, state.sharedTags)) {
    const tag = byKey.get(key);
    if (!tag) continue;
    const chip = node("span", `chip tag-chip tag-chip-${tag.kind}`);
    chip.dataset.tagKey = key;
    chip.append(tagDot(tag.color), node("span", "", tag.name));
    if (tag.kind !== "public") { const icon = node("span", `tag-kind tag-kind-${tag.kind}`, tag.kind === "private" ? "🔒" : "👥"); icon.setAttribute("aria-hidden", "true"); chip.append(icon); }
    if (canApply(tag, paper, state.identity)) {
      const remove = button("×", "chip-remove", async () => {
        remove.disabled = true;
        try {
          await removeTag(tag, [paper], tagContext());
          await reloadAfterTagChange();
          toast(`Removed ${tag.name}`);
        } catch (error) { toast(error.message, true); remove.disabled = false; }
      });
      remove.setAttribute("aria-label", `Remove tag ${tag.name}`);
      chip.append(remove);
    }
    chips.append(chip);
  }
  if (chips.childElementCount) section.append(chips);
  else section.append(node("p", "detail-tags-empty", "No tags yet"));
  if (canContribute()) {
    const add = button("＋ Tag…", "button ghost detail-tag-add", () => openPaperTagMenu(paper, add));
    add.setAttribute("aria-haspopup", "dialog");
    section.append(add);
  }
  return section;
}

async function copyText(value) {
  try {
    await navigator.clipboard.writeText(value);
    return;
  } catch {}
  const input = node("textarea");
  input.value = value;
  input.style.position = "fixed";
  input.style.opacity = "0";
  document.body.append(input);
  input.select();
  const copied = document.execCommand("copy");
  input.remove();
  if (!copied) throw new Error("Copy is not available in this browser.");
}

function citationSection(paper) {
  const section = node("section", "detail-block citation-block");
  const heading = node("div", "citation-heading");
  heading.append(node("h3", "", "Cite this paper"));
  const select = node("select", "citation-style-select");
  select.setAttribute("aria-label", "Citation style");
  select.replaceChildren(...CITATION_STYLES.map(({ id, label }) => {
    const option = node("option", "", label);
    option.value = id;
    return option;
  }));
  try { select.value = localStorage.getItem("paperlib-citation-style") || "apa"; } catch { select.value = "apa"; }
  if (!CITATION_STYLES.some(({ id }) => id === select.value)) select.value = "apa";
  heading.append(select);
  const preview = node("p", "citation-preview");
  const copy = detailButton("Copy citation", async () => {
    try {
      await copyText(preview.textContent);
      toast(`${select.options[select.selectedIndex].text} citation copied`);
    } catch (error) { toast(error.message, true); }
  });
  const update = () => {
    preview.textContent = formatCitation(paper, select.value);
    try { localStorage.setItem("paperlib-citation-style", select.value); } catch {}
  };
  select.addEventListener("change", update);
  update();
  section.append(heading, preview, copy);
  return section;
}

function drawPersonalPiUsage(usage) {
  if (!canGeneratePi(role())) return;
  if (Object.hasOwn(usage, 'canChooseModel')) {
    piModelChoiceView.update(usage);
    const defaults = document.querySelector("#pi-default-token-estimates");
    const defaultFeatures = ["note", "research", "research-answer", "research-review", "research-design", "research-draft", "research-run"];
    defaults.hidden = !defaultFeatures.some(feature => modelTokenAverage(usage.tokenAverages, usage, feature));
    if (!defaults.hidden) defaults.textContent = `Admin default · ${modelTokenSummary(usage.tokenAverages, usage, defaultFeatures)}`;
  }
  const badge = document.querySelector("#pi-usage-badge");
  badge.textContent = `AI ${usage.used}/${usage.limit}`;
  badge.title = `${allowanceSummary(usage)} · Open LLM settings`;
  document.querySelector("#pi-personal-usage").textContent = `${usage.model} · ${allowanceSummary(usage)} · Resets ${new Date(usage.resetsAt).toLocaleString(undefined, { timeZone: "Asia/Taipei" })} (Taipei)`;
  document.querySelector("#pi-personal-policy").textContent = usage.mode === "tokens"
    ? "Regular units are used first, followed by available grace. Tasks already accepted keep their allowance terms. Reading saved results is free."
    : "Accepted requests, including failed and cancelled tasks, count toward your allowance. Reading saved results is free.";
}

async function loadPersonalPiUsage(before = "") {
  if (!canGeneratePi(role())) return null;
  const identity = state.identity;
  const usage = await api(`/api/pi/usage?limit=20${before ? "&before=" + encodeURIComponent(before) : ""}`);
  if (state.identity !== identity) return null;
  drawPersonalPiUsage(usage);
  document.querySelector("#pi-personal-records").replaceChildren(piUsageLog(usage.records));
  const older = document.querySelector("#pi-personal-older");
  older.hidden = usage.records.length < 20;
  older.onclick = () => loadPersonalPiUsage(usage.records.at(-1)?.id || "").catch((error) => toast(error.message, true));
  return usage;
}

function piUsageLog(records, names = new Map()) {
  const list = node("ol", "pi-usage-records");
  if (!records.length) return node("p", "muted", "No Pi requests recorded.");
  for (const record of records) {
    const item = node("li", "pi-usage-record");
    const head = node("div", "pi-usage-record-head");
    const labels = { ask: "Question", slides: "Slides", "writer-agent": "Writer agent", note: "Note version", research: "External research", "connection-test": "Connection test", summarize: "Summary" };
    head.append(node("strong", "", `${names.has(record.accountId) ? names.get(record.accountId) + " · " : ""}${labels[record.action] ?? "AI task"}`), node("span", "user-status-badge", record.status));
    item.append(head, node("p", "", record.paperTitle || "Paper"), node("small", "muted", `${new Date(record.createdAt).toLocaleString()} · ${record.provider ? record.provider + " / " : ""}${record.model}`));
    if (record.tokens) {
      const { input, output, cacheRead, cacheWrite, totalTokens } = record.tokens;
      const details = [`${input.toLocaleString()} input`, `${output.toLocaleString()} output`];
      if (cacheRead) details.push(`${cacheRead.toLocaleString()} cache read`);
      if (cacheWrite) details.push(`${cacheWrite.toLocaleString()} cache write`);
      item.append(node("p", "muted", `${totalTokens.toLocaleString()} tokens · ${details.join(" · ")}`));
    } else if (!["queued", "running"].includes(record.status)) item.append(node("p", "muted", "Token usage unavailable"));
    if (record.allowance?.mode === "tokens") {
      const { basis, cost, rate } = record.allowance;
      item.append(node("p", "muted", `${cost.toLocaleString()} cost units · ${basis} · ${rate.toLocaleString()} units per 100 tokens`));
    } else if (record.allowance) item.append(node("p", "muted", "Accepted in Requests mode"));
    list.append(item);
  }
  return list;
}

async function loadPiUsageAdmin(before = "") {
  if (role() !== "admin") return;
  try {
    const data = await api(`/api/admin/pi/usage?limit=50${before ? "&before=" + encodeURIComponent(before) : ""}`);
    elements.piAdminUsageStatus.textContent = "The log includes task metadata and provider-reported token counts.";
    elements.piAdminUsageAccounts.replaceChildren(...data.accounts.map((account) => {
      const card = node("article", "pi-usage-account");
      card.append(node("strong", "", account.displayName), node("span", "", allowanceSummary(account)), node("small", "muted", `Resets ${new Date(account.resetsAt).toLocaleString(undefined, { timeZone: "Asia/Taipei" })} (Taipei)`));
      return card;
    }));
    elements.piAdminUsageRecords.replaceChildren(piUsageLog(data.records, new Map(data.accounts.map((a) => [a.accountId, a.displayName]))));
    elements.piAdminUsageOlder.hidden = data.records.length < 50;
    elements.piAdminUsageOlder.onclick = () => loadPiUsageAdmin(data.records.at(-1)?.id || "");
  } catch (error) { elements.piAdminUsageStatus.textContent = error.message; }
}

// The open tab of the Pi block stays when the details are drawn again; another paper starts at Summary.
let piTabState = { paperId: "", tab: "summary" };
function piSection(paper, readOnly = false, onSlidesAvailable) {
  const chatAllowed = !readOnly && canAskPi(role());
  const section = node("details", "detail-block folded-detail pi-block");
  section.append(node("summary", "", "Paper insights · Pi"));
  const intro = node("p", "assistant-intro", readOnly ? "Saved paper essentials shared by Admin. Read-only." : "The concepts, how and why the method works, evidence and limits. The server's Pi model provider receives the extracted paper text.");
  const summary = node("div", "pi-summary");
  const messages = node("div", "assistant-messages");
  const status = node("p", "assistant-status", "Loading insights…");
  status.setAttribute("aria-live", "polite");
  const askStatus = node("p", "assistant-status");
  askStatus.setAttribute("aria-live", "polite");
  // Each tab reports its own requests: a question never writes under the summary, nor the reverse.
  const say = (action, text) => { (action === "ask" ? askStatus : status).textContent = text; };
  const controls = node("div", "assistant-controls"), askControls = node("div", "assistant-controls");
  const modelPicker = piModelChoiceView.mount(chatAllowed ? {} : { features: ["summarize", "slides"], title: "Model for insights and slides" });
  const eligible = piSourceEligibility(paper);
  if (!eligible && !readOnly) section.append(node("p", "pi-warning", "Pi requires a supported online paper or an attached paper PDF. Slides alone do not unlock analysis. Existing saved results remain readable."));
  else if (eligible && !paper.pdf && !readOnly) section.append(node("p", "muted", "Uses the full text from this paper’s supported online source. No PDF upload is needed."));
  let activeJob = "", activeAction = "", busy = false, remaining = 0;
  const generate = detailButton("Generate essentials", () => start({ action: "summarize" }), "primary");
  const cancelButton = (label) => {
    const control = detailButton(label, async () => {
      if (!activeJob) return;
      control.disabled = true;
      try { await api(`/api/pi/jobs/${activeJob}`, { method: "DELETE" }); } catch (error) { toast(error.message, true); }
      finally { control.disabled = false; }
    });
    control.hidden = true;
    return control;
  };
  const cancel = cancelButton("Cancel summary"), cancelAsk = cancelButton("Cancel question");
  controls.append(generate, cancel); askControls.append(cancelAsk);
  const form = node("form", "assistant-form");
  const question = node("textarea");
  question.rows = 3; question.maxLength = 4000; question.required = true;
  question.placeholder = "Ask about the method, evidence, or limitations…";
  question.setAttribute("aria-label", "Question about this paper");
  const send = detailButton("Ask Pi", () => {}, "primary"); send.type = "submit";
  form.append(question, send);
  const setBusy = (value) => { busy = value; modelPicker.querySelector('select').disabled = value; generate.disabled = value || remaining <= 0 || !eligible; send.disabled = value || remaining <= 0 || !eligible; question.disabled = value || !eligible; cancel.hidden = !activeJob || activeAction === "ask"; cancelAsk.hidden = !activeJob || activeAction !== "ask"; };
  const drawUsage = (usage) => {
    remaining = usage.mode === "tokens" ? Infinity : usage.remaining;
    drawPersonalPiUsage(usage);
    setBusy(busy);
  };
  const loadUsage = async (before = "") => {
    const usage = await loadPersonalPiUsage(before);
    if (usage) drawUsage(usage);
  };
  const draw = (data) => {
    if (data.usage) drawUsage(data.usage);
    summary.replaceChildren();
    if (data.summary) {
      const item = data.summary;
      const source = item.source?.kind === "abstract" ? "Legacy abstract / metadata" : item.source?.kind === "arxiv-html" ? "arXiv HTML" : item.source?.kind === "neurips-pdf" ? "NeurIPS official PDF" : item.source?.kind === "arxiv-pdf" ? "arXiv PDF" : item.source?.kind === "online-pdf" ? "Online paper PDF" : "Stored PDF";
      summary.append(node("p", "pi-source", `${source}${item.source?.slidesIncluded ? " + presentation slides" : ""}${item.source?.truncated ? item.source?.preprocessing ? " · selected excerpts" : " · text truncated" : ""} · ${item.model || "Pi"}`));
      if (item.source?.warning) summary.append(node("p", "pi-warning", item.source.warning));
      if (data.stale) summary.append(node("p", "pi-warning", "Paper metadata changed. Regenerate to refresh this summary."));
      summary.append(node("h4", "pi-core-heading", "Core idea"), node("p", "pi-tldr", item.tldr));
      for (const [field, label] of [["keywords", "Suggested keywords"], ["categoryTags", "Suggested category tags"], ["problem", "Problem & motivation"], ["method", "How it works"], ["contributions", "What's new"], ["results", "Evidence & results"], ["limitations", "Limitations"], ["takeaways", "Key takeaways"], ["readingGuide", "Reading guide"]]) {
        if (!item[field]?.length) continue;
        const details = node("details", "pi-summary-section");
        const list = node("ul"); item[field].forEach((text) => list.append(node("li", "", text)));
        details.append(node("summary", "", label), list);
        if (field === "categoryTags") details.append(node("p", "muted", "Suggestions only · Paper tags are not changed automatically."));
        summary.append(details);
      }
      generate.textContent = "Regenerate essentials";
      if (item.equations?.length) {
        const equations = node("details", "pi-summary-section"); equations.append(node("summary", "", "Key equations & walkthrough"));
        for (const equation of item.equations) {
          const card = node("article", "pi-equation");
          card.append(node("h5", "", equation.title), node("p", "", `\\[${equation.latex}\\]`), node("p", "pi-equation-source", equation.reference), node("p", "", equation.explanation));
          const symbols = node("ul", "pi-equation-symbols");
          for (const symbol of equation.symbols) symbols.append(node("li", "", `\\(${symbol.symbol}\\): ${symbol.meaning}`));
          const steps = node("ol", "pi-equation-walkthrough"); for (const step of equation.steps) steps.append(node("li", "", step));
          const evidence = node("details"); evidence.append(node("summary", "", "Source excerpt"), node("p", "", equation.sourceQuote));
          card.append(symbols, steps, evidence); equations.append(card);
        }
        summary.append(equations);
      }
      if (canManagePublicTags()) {
        const suggestions = node("details", "pi-summary-section");
        suggestions.append(node("summary", "", "Public tag suggestions"));
        const list = node("ul");
        for (const tag of item.publicTagSuggestions ?? []) list.append(node("li", "", `${tag.name}: ${tag.reason}`));
        suggestions.append(list, node("p", "muted", "Review against the current dictionary before applying. Existing insights can be reused."), detailButton("Review public tags", () => openSettings("library", { paperId: paper.id })));
        summary.append(suggestions);
      }
    } else summary.append(node("p", "assistant-empty", readOnly ? "No saved insights for this paper yet." : "Generate a concise, structured reading note: core idea, method, evidence, and limitations."));
    if (!data.messages?.length) messages.replaceChildren(node("p", "assistant-empty", "No questions yet. Ask about the method, evidence or limitations."));
    else messages.replaceChildren(...data.messages.map((message) => {
      const item = node("article", `assistant-message ${message.role}`);
      item.append(node("strong", "", message.role === "assistant" ? "Pi" : "You"), node("p", "", message.content)); return item;
    }));
    status.textContent = readOnly ? "Saved insights · Read-only" : chatAllowed ? "Summary visibility for Users is controlled by Admin." : "Insights and slides share your weekly allowance.";
    renderMathIn(summary, api); renderMathIn(messages, api);
    section.querySelector('.generated-slides-section')?.dispatchEvent(new Event('refresh-slides'));
  };
  const load = async () => {
    const data = await api(`/api/papers/${paper.id}/pi${readOnly ? "/insights" : ""}`);
    if (section.isConnected) draw(data);
    return data;
  };
  const pending = job => ["queued", "running"].includes(job?.status);
  const showOutcome = job => {
    if (job.status === "failed") say(job.action, job.error || "Pi task failed.");
    else if (job.status === "cancelled") say(job.action, job.action === "ask" ? "Question cancelled." : "Summary cancelled.");
    else if (job.status === "completed") say(job.action, job.action === "ask" ? "" : "Insights ready.");
  };
  const followJob = async (job, notifyFailure = false) => {
    activeJob = job.id;
    activeAction = job.action;
    setBusy(true);
    while (section.isConnected && pending(job)) {
      say(job.action, job.status === "queued" ? "Queued: waiting for Pi…" : job.action === "ask" ? "Pi is reading the paper to answer…" : "Pi is reading and analyzing the paper…");
      await new Promise((resolve) => setTimeout(resolve, 1500));
      if (!section.isConnected) return;
      job = await api(`/api/pi/jobs/${activeJob}`);
    }
    if (!section.isConnected) return;
    if (job.status === "completed") {
      if (job.action === "ask") question.value = "";
      await load();
    }
    showOutcome(job);
    if (notifyFailure && job.status === "failed") toast(job.error || "Pi task failed.", true);
  };
  const finishFollowing = () => {
    activeJob = ""; activeAction = "";
    setBusy(false);
    if (section.isConnected && !readOnly) void loadUsage().catch(() => {});
  };
  const start = async (body) => {
    if (busy) return;
    setBusy(true); say(body.action, "Queuing Pi task…");
    try {
      const modelChoice = piModelChoiceView.value();
      const job = await api(`/api/papers/${paper.id}/pi`, { method: "POST", body: { ...body, ...(modelChoice && modelChoice !== 'default' ? {modelChoice} : {}) } });
      await followJob(job, true);
    } catch (error) { if (section.isConnected) { say(body.action, error.message); toast(error.message, true); } }
    finally { finishFollowing(); }
  };
  form.addEventListener("submit", (event) => { event.preventDefault(); if (question.value.trim()) start({ action: "ask", message: question.value.trim() }); });
  const summaryTab = node("div", "pi-tab-panel"), askTab = node("div", "pi-tab-panel"), slidesTab = node("div", "pi-tab-panel");
  summaryTab.append(intro, summary, ...(readOnly ? [status] : [controls, status]));
  askTab.append(node("p", "assistant-intro", "Your questions and the answers are private to your account."), messages, form, askControls, askStatus);
  slidesTab.append(generatedSlidesSection({ paper, api, canGenerate: !readOnly && canGeneratePi(role()), read: readAttachment, notify: toast, onUsage: readOnly ? undefined : loadUsage, onAvailable: onSlidesAvailable, modelChoice: () => piModelChoiceView.value() }));
  if (piTabState.paperId !== paper.id) piTabState = { paperId: paper.id, tab: "summary" };
  const tabs = piTabs({ label: "Paper insights", prefix: "pi", initial: piTabState.tab, onSelect: (tab) => { piTabState.tab = tab; },
    tabs: [{ id: "summary", label: "Summary", body: summaryTab }, ...(chatAllowed ? [{ id: "ask", label: "Ask", body: askTab }] : []), { id: "slides", label: "Slides", body: slidesTab }] });
  section.append(tabs.element, ...(readOnly ? [] : [modelPicker]));
  setBusy(true);
  void load().then(async ({ insightsJob }) => {
    if (readOnly || !section.isConnected || !insightsJob) return;
    if (pending(insightsJob)) {
      section.open = true;
      await followJob(insightsJob);
    } else showOutcome(insightsJob);
  }).catch((error) => { status.textContent = error.message; }).finally(finishFollowing);
  return section;
}

function renderDetails() {
  const paper = selectedPaper();
  if (state.identity && !elements.app.hidden && !pendingPaperLink) {
    if (paper) history.replaceState(null, "", `${window.location.pathname}${window.location.search}#paper=${paper.id}`);
    else if (window.location.hash.startsWith("#paper=")) history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
  }
  // The details slide in from the right edge and slide back out to it.
  const wasOpen = !elements.detailPanel.hidden;
  if (wasOpen && !paper) void depart(elements.detailPanel, "right");
  elements.detailPanel.hidden = !paper;
  elements.app.classList.toggle("with-detail", Boolean(paper));
  if (paper && !wasOpen) requestAnimationFrame(() => { if (!elements.detailPanel.hidden && !elements.detailPanel.getAnimations().length) arrive(elements.detailPanel, "right"); });
  if (aboutView.paperId && aboutView.paperId !== paper?.id) closeAbout({ focus: false });
  if (!paper) return;

  const content = document.createDocumentFragment();
  content.append(node("p", "eyebrow", `${paper.type || "article"}${paper.year ? ` / ${paper.year}` : ""}`));
  const title = node("h2", "detail-title");
  const locateTitle = button(paper.title, "detail-title-button", () => revealPaperRow(paper.id, { behavior: "smooth", block: "center" }));
  locateTitle.title = "Locate this paper in the library";
  locateTitle.setAttribute("aria-label", `Locate ${paper.title} in the library`);
  title.append(locateTitle);
  content.append(title);
  content.append(detailAuthors(paper));
  // The rest about the paper (key points, key figure, overview, related papers, Cite) opens in the middle.
  const aboutButton = button("About this paper", "detail-page-link detail-about-button", () => aboutView.paperId === paper.id ? closeAbout() : void openAbout(paper.id));
  aboutButton.setAttribute("aria-controls", "about-host");
  aboutButton.setAttribute("aria-expanded", String(aboutView.paperId === paper.id));
  content.append(aboutButton);

  const actions = node("div", "detail-actions");
  const viewActions = node("div", "detail-view-actions");
  const managementActions = node("div", "detail-manage-grid");
  const primaryDoiUrl = doiUrl(paper.doi);
  const officialUrl = officialPaperUrl(paper);
  const preprintUrl = paperArxivUrl(paper);
  const shownPaperUrls = new Set();
  // Fewest buttons: one Read (the paper's first source; the reader's Document list switches to the others) and one
  // small "Use" menu. Links to the paper elsewhere are plain links under them.
  const sourceLinks = node("p", "detail-source-links");
  const appendPaperLink = (label, url) => {
    if (!url || shownPaperUrls.has(url)) return;
    const anchor = node("a", "", label + " ↗");
    anchor.href = url; anchor.target = "_blank"; anchor.rel = "noopener noreferrer";
    if (shownPaperUrls.size) sourceLinks.append(" · ");
    sourceLinks.append(anchor);
    shownPaperUrls.add(url);
  };
  if (paper.publisherReader && role() === "admin") {
    const open = detailButton("Read publisher", async () => {
      const tab = window.open("about:blank", "_blank");
      if (!tab) { toast("Allow the publisher tab to open.", true); return; }
      tab.opener = null;
      tab.document.body.textContent = "Opening the publisher’s article…";
      open.disabled = true;
      try {
        const result = await fetch(`/api/papers/${paper.id}/publisher`, { method: "POST", credentials: "same-origin" });
        if (!result.ok) {
          const { error } = await result.json();
          const link = error?.details?.url;
          if (!link?.startsWith("https://")) throw new Error(error?.message || "Publisher unavailable.");
          if (tab.closed) return;
          const doc = tab.document;
          doc.title = "Publisher access";
          doc.body.textContent = error.message;
          const wait = error.details.retryAfterSeconds;
          if (wait) doc.body.append(" Try Read publisher again in " + wait + " seconds.");
          const article = doc.createElement("a");
          article.href = link;
          article.rel = "noopener noreferrer";
          article.textContent = "Open article on " + new URL(link).hostname;
          doc.body.append(doc.createElement("p"), article);
          return;
        }
        const file = await result.blob();
        if (!["application/pdf", "text/plain"].includes(file.type.split(";")[0])) throw new Error("Unexpected document type.");
        const src = URL.createObjectURL(file);
        tab.location.replace(src);
        setTimeout(() => URL.revokeObjectURL(src), 300000);
      } catch (error) {
        if (!tab.closed) tab.document.body.textContent = error.message;
        toast(error.message, true);
      } finally { open.disabled = false; }
    });
    open.title = "Open the official PDF or article text in a new tab";
    viewActions.append(open);
  }
  appendPaperLink("Open DOI", primaryDoiUrl);
  appendPaperLink("Open official", officialUrl);
  appendPaperLink("Open arXiv", preprintUrl);
  if (!shownPaperUrls.size) {
    const paperUrl = paperLandingUrl(paper);
    if (paperUrl) appendPaperLink(directPaperUrl(paper) ? "Open paper" : "Find paper", paperUrl);
  }
  const reads = [];
  if (paper.pdf) reads.push(["Read PDF", () => readAttachment(paper, "pdf")]);
  if (role() !== "visitor") {
    const online = onlinePdfSources(paper);
    for (const source of online) reads.push([online.length === 1 ? "Read online" : `Read online · ${source.label}`, () => readAttachment(paper, "online", source.id), `Read the public PDF from ${source.label}; no upload or permanent attachment`]);
  }
  if (reads.length) {
    const [label, run, hint] = reads[0];
    const read = detailButton(label, run, "primary");
    read.classList.add("detail-read");
    read.title = hint || (reads.length > 1 ? "Open the reader; its Document list has this paper's other copies" : "Open the reader");
    viewActions.append(read);
  }
  // Slides stay one click from the paper: one deck is a plain "Read slides" button, both decks a two-item
  // Slides menu. The generated item appears once the Pi section reports a readable deck (Pi readers only).
  const slideItems = [
    { label: "Read slides", title: paper.slides?.name ? `Read the uploaded slides (${paper.slides.name})` : "Read the uploaded slides", hidden: !paper.slides, run: () => readAttachment(paper, "slides") },
    { label: "Read generated slides", title: "Read the Pi-generated presentation", hidden: true, run: () => readAttachment(paper, "generated-slides") },
  ];
  const slides = slideMenu({ label: "Slides ▾", title: "Read this paper's slides", buttonClass: reads.length ? "button ghost" : "button primary", className: "detail-slides", items: slideItems });
  viewActions.append(slides.root);
  // Add to map: this paper into one of your maps, optionally under one of its points (as on the paper page).
  let mapPanel = null, mapChooser = null;
  const closeMap = () => { mapChooser?.destroy(); mapChooser = null; mapPanel?.remove(); mapPanel = null; use.trigger.focus(); };
  const openMap = () => {
    if (mapPanel) { closeMap(); return; }
    mapPanel = node("section", "map-chooser-panel detail-map-chooser");
    mapPanel.setAttribute("aria-label", "Add to map");
    const body = node("div", "paper-notes-chooser");
    mapPanel.append(body);
    viewActions.after(mapPanel);
    mapChooser = addToMap(body, { api, paperId: paper.id, toast: (message) => toast(message), help: "The paper joins the map's papers. Under a point, it is filed as evidence for it.", onClose: closeMap });
  };
  const use = slideMenu({ label: "Use ▾", title: "Use this paper", buttonClass: "button ghost", className: "detail-use", items: [
    { label: "Add to map", hidden: !canContribute(), run: openMap },
    { label: "Use in Writer", href: "/writing.html?paper=" + encodeURIComponent(paper.id), target: "_blank", hidden: !(canContribute() && state.settings?.writingEnabled) },
    { label: "Use in research", hidden: !canContribute(), run: () => openPaperConnections({ toggle: false, investigation: true, seedPaperIds: [paper.id] }) },
    { label: "Related papers", run: () => openPaperConnections() },
  ] });
  viewActions.append(use.root);
  const onSlidesAvailable = (manifest) => { slideItems[1].hidden = !manifest; slides.update(); };
  const share = detailButton("", async () => {
    try {
      await copyText(paperInterfaceLink(window.location, paper.id));
      toast("Paper interface link copied · Sign-in required");
    } catch (error) { toast(error.message, true); }
  });
  share.title = "Share this paper's library details · Recipient must sign in";
  share.setAttribute("aria-label", "Copy library link");
  share.dataset.tooltip = "Copy library link · Sign-in required";
  share.dataset.tooltipAlign = "end";
  const shareIcon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  shareIcon.setAttribute("viewBox", "0 0 24 24");
  shareIcon.setAttribute("width", "18"); shareIcon.setAttribute("height", "18");
  shareIcon.setAttribute("fill", "none"); shareIcon.setAttribute("stroke", "currentColor");
  shareIcon.setAttribute("stroke-width", "2"); shareIcon.setAttribute("stroke-linecap", "round"); shareIcon.setAttribute("stroke-linejoin", "round");
  shareIcon.setAttribute("aria-hidden", "true");
  for (const d of ["M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71", "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"]) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path"); path.setAttribute("d", d); shareIcon.append(path);
  }
  share.append(shareIcon);
  share.classList.add("paper-share-link");
  title.append(share);
  if (viewActions.childElementCount) actions.append(viewActions);
  if (sourceLinks.childElementCount) actions.append(sourceLinks);

  if (!canEditPaper(paper) && canEditTitleAbbreviation(paper)) {
    managementActions.append(detailManageAction(detailButton("Edit abbreviation", () => editTitleAbbreviation(paper)), "Ab", "Edit abbreviation"));
  }
  if (canEditPaper(paper)) {
    managementActions.append(detailManageAction(detailButton("Edit record", () => openPaperDialog(paper)), "✎", "Edit record"));
    if (canUploadPdfs()) {
      const uploadLabel = node("label", "button ghost");
      detailManageAction(uploadLabel, paper.pdf ? "PDF↻" : "PDF+", paper.pdf ? "Replace PDF" : "Attach PDF");
      const upload = node("input");
      upload.type = "file";
      upload.accept = "application/pdf,.pdf";
      upload.hidden = true;
      upload.addEventListener("change", async () => {
        await uploadPdf(paper, upload.files[0]);
        upload.value = "";
      });
      uploadLabel.append(upload);
      managementActions.append(uploadLabel);
      if (paper.pdf) managementActions.append(detailManageAction(detailButton("Remove PDF", () => removePdf(paper)), "PDF−", "Remove PDF"));
    }
    if (canUploadSlides()) {
      const slidesLabel = node("label", "button ghost");
      detailManageAction(slidesLabel, paper.slides ? "SLD↻" : "SLD+", paper.slides ? "Replace slides" : "Attach slides");
      const slidesUpload = node("input");
      slidesUpload.type = "file";
      slidesUpload.accept = "application/pdf,.pdf";
      slidesUpload.hidden = true;
      slidesUpload.addEventListener("change", async () => {
        await uploadSlides(paper, slidesUpload.files[0]);
        slidesUpload.value = "";
      });
      slidesLabel.append(slidesUpload);
      managementActions.append(slidesLabel);
      if (paper.slides) managementActions.append(detailManageAction(detailButton("Remove slides", () => removeSlides(paper)), "SLD−", "Remove slides"));
    }
    if (canDeletePaper(paper)) managementActions.append(detailManageAction(detailButton("Delete paper", () => deletePaper(paper), "danger"), "×", "Delete paper"));
  }
  if (managementActions.childElementCount) {
    const management = node("details", "detail-manage-actions");
    const summary = node("summary");
    summary.append(node("span", "", "Manage paper"), node("small", "", "Edit and attachments"));
    management.append(summary, managementActions);
    actions.append(management);
  }
  if (actions.childElementCount) content.append(actions);
  content.append(communitySection({paper,identity:state.identity,api,onShowPassage:paper.pdf||state.identity.role!=="visitor"?(anchor)=>{location.assign(`/paper/${paper.id}?view=paper&page=${anchor.page}`);}:undefined}));
  if (canGeneratePi(role()) && canReadPi(role(), state.settings?.piInsightsShared)) content.append(piSection(paper, false, onSlidesAvailable));
  else if (role() === "user" && state.settings?.piInsightsShared) content.append(piSection(paper, true, onSlidesAvailable));

  const metadata = node("section", "detail-block");
  metadata.append(node("h3", "", "Metadata"));
  const list = node("dl", "metadata-list");
  metadataRow(list, "Title abbreviation", paper.titleAbbr);
  metadataRow(list, "Published", paper.journal || paper.booktitle);
  metadataRow(list, "Year", paper.year);
  metadataLinkRow(list, "DOI", doiUrl(paper.doi), paper.doi);
  metadataLinkRow(list, "arXiv", arxivUrl(paper.arxiv), paper.arxiv);
  metadataLinkRow(list, "Source", paper.url, paper.url);
  metadataLinksRow(list, "GitHub", paper.githubUrls);
  metadataRow(list, "Added by", paper.owner?.id === state.identity?.accountId ? "You" : paper.owner?.name);
  metadataRow(list, "Added", new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(paper.createdAt)));
  if (paper.pdf) metadataRow(list, "PDF", `${paper.pdf.name} / ${formatBytes(paper.pdf.size)}`);
  if (paper.slides) metadataRow(list, "Slides", `${paper.slides.name} / ${formatBytes(paper.slides.size)}`);
  metadata.append(list);
  content.append(metadata, tagsField(paper));
  if (paper.abstract) {
    const abstract = node("details", "detail-block folded-detail abstract-block");
    abstract.append(node("summary", "", "Abstract"), node("p", "", paper.abstract));
    content.append(abstract);
  }
  content.append(citationSection(paper));

  if (paper.note) {
    const notes = node("section", "detail-block");
    notes.append(node("h3", "", "Notes"), node("p", "", paper.note));
    content.append(notes);
  }
  elements.detailContent.replaceChildren(content);
  if (role() !== "visitor") renderMathIn(elements.detailContent, api);
}

function render({ navigation = true, details = true } = {}) {
  const papers = filteredPapers();
  const pdfTextOnly = fulltextOnlyPapers(papers);
  if (navigation) renderNavigation();
  updatePaperSortHeaders();
  renderHeader([...papers, ...pdfTextOnly]);
  renderExportLink();
  renderTable(papers, pdfTextOnly);
  renderBulkSelection(papers);
  if (details) renderDetails();
  renderFulltextStatus();
  const visible = papers.length + pdfTextOnly.length;
  // An empty reading list shows a short note above "Suggested next" instead of the large empty state.
  const emptyReadingList = visible === 0 && state.filter.kind === "reading-list" && canContribute() && !state.search.trim() && !state.tagFilters.length && !activeLibraryFilterCount(state.libraryFilters);
  elements.emptyState.hidden = visible !== 0 || emptyReadingList;
  const cardsView = currentLibraryView() === "cards";
  elements.paperTableWrap.hidden = visible === 0 || cardsView;
  elements.paperCards.hidden = visible === 0 || !cardsView;
  if (!visible) {
    const filtered = Boolean(state.search.trim() || state.filter.kind !== "all" || state.tagFilters.length || activeLibraryFilterCount(state.libraryFilters));
    document.querySelector("#empty-title").textContent = filtered ? "No papers match this view" : "Your library is ready";
    document.querySelector("#empty-copy").textContent = filtered
      ? "Try fewer words or clear your filters. Search online when you want to look beyond this library."
      : canContribute() ? "Add your first paper, or import an existing JSON or BibTeX library." : "Papers will appear here when a contributor adds them.";
    document.querySelector("#empty-add").hidden = filtered || !canContribute();
    document.querySelector("#empty-reset").hidden = !filtered;
    document.querySelector("#empty-online").hidden = !canContribute() || state.search.trim().length < 4;
  }
  renderReadingSuggestions();
}

function formControl(name) {
  return elements.paperForm.elements.namedItem(name);
}

function updateMetadataCollectionPreview() {
  const snapshot = Object.fromEntries(new FormData(elements.paperForm));
  const collection = abbreviatedCollection(snapshot);
  const properties = collection.properties.length ? collection.properties.map(({ short }) => short) : [collection.short];
  elements.metadataCollectionPreview.textContent = "Collection: " + properties.join(" + ");
  elements.metadataCollectionPreview.title = collection.properties.length
    ? collection.properties.map(({ full }) => full).join(" + ")
    : collection.full;
}

function paperDuplicatePreflightPayload() {
  const snapshot = Object.fromEntries(new FormData(elements.paperForm));
  return {
    title: String(snapshot.title ?? "").trim(),
    doi: String(snapshot.doi ?? "").trim(),
    arxiv: String(snapshot.arxiv ?? "").trim(),
    url: String(snapshot.url ?? "").trim(),
    journal: String(snapshot.journal ?? "").trim(),
    booktitle: String(snapshot.booktitle ?? "").trim(),
    year: String(snapshot.year ?? "").trim(),
    excludeId: String(snapshot.id ?? "").trim(),
  };
}

function hidePaperDuplicatePreflight() {
  elements.paperDuplicatePreflight.hidden = true;
  elements.paperDuplicatePreflightCopy.textContent = "";
  elements.paperDuplicatePreflightOpen.dataset.paperId = "";
}

async function runPaperDuplicatePreflight(payload, sequence) {
  try {
    const result = await api("/api/papers/duplicate-check", { method: "POST", body: payload });
    if (sequence !== duplicatePreflightSequence || formControl("id").value) return null;
    if (!result.exists || !result.duplicate) {
      hidePaperDuplicatePreflight();
      return result;
    }
    const duplicate = result.duplicate;
    const context = [displayAuthorNames(duplicate.authors), duplicate.journal, duplicate.year].filter(Boolean).join(" / ");
    const duplicateLabel = duplicate.titleAbbr ? duplicate.titleAbbr + ": " + duplicate.title : duplicate.title || "Untitled paper";
    elements.paperDuplicatePreflightCopy.textContent = "Matched by " + result.matchedBy + ": " + duplicateLabel + (context ? " / " + context : "");
    if (result.sourcesWillUpdate) elements.paperDuplicatePreflightCopy.textContent += " · Saving will update sources on this record.";
    elements.paperDuplicatePreflightOpen.dataset.paperId = duplicate.id;
    elements.paperDuplicatePreflight.hidden = false;
    return result;
  } catch {
    if (sequence === duplicatePreflightSequence) hidePaperDuplicatePreflight();
    return null;
  }
}

function schedulePaperDuplicatePreflight(delay = 350) {
  clearTimeout(duplicatePreflightTimer);
  duplicatePreflightTimer = null;
  const payload = paperDuplicatePreflightPayload();
  const sequence = ++duplicatePreflightSequence;
  hidePaperDuplicatePreflight();
  if (payload.excludeId || (!payload.doi && !payload.arxiv && payload.title.length < 3)) return;
  duplicatePreflightTimer = setTimeout(() => {
    duplicatePreflightTimer = null;
    void runPaperDuplicatePreflight(payload, sequence);
  }, delay);
}

async function checkPaperDuplicatePreflight() {
  clearTimeout(duplicatePreflightTimer);
  duplicatePreflightTimer = null;
  const payload = paperDuplicatePreflightPayload();
  const sequence = ++duplicatePreflightSequence;
  hidePaperDuplicatePreflight();
  if (payload.excludeId || (!payload.doi && !payload.arxiv && payload.title.length < 3)) return null;
  return runPaperDuplicatePreflight(payload, sequence);
}

async function openPreflightDuplicatePaper() {
  const id = elements.paperDuplicatePreflightOpen.dataset.paperId;
  if (!id) return;
  clearTimeout(duplicatePreflightTimer);
  duplicatePreflightSequence += 1;
  elements.paperForm.reset();
  elements.paperDialog.close("duplicate");
  clearLibrarySearch();
  state.tagFilters = [];
  state.filter = { kind: "all", value: "" };
  await loadPapers({ retainSelection: false });
  if (!state.papers.some((paper) => paper.id === id)) {
    toast("The matching paper is no longer available", true);
    return;
  }
  state.selectedId = id;
  render();
  requestAnimationFrame(() => revealPaperRow(id, { behavior: "smooth", block: "center" }));
}

function openPaperDialog(paper = null) {
  if (paper && !canEditPaper(paper)) return toast("You can edit only papers that you added", true);
  if (!paper && !canContribute()) return toast("Visitor mode is read-only", true);
  clearTimeout(duplicatePreflightTimer);
  duplicatePreflightSequence += 1;
  hidePaperDuplicatePreflight();
  paperDialogFromCapture = false;
  elements.paperForm.reset();
  elements.paperForm.querySelectorAll(".paper-form-section").forEach((section) => {
    section.open = section.hasAttribute("data-default-open");
  });
  elements.paperDialogTitle.textContent = paper ? "Edit paper" : "Add paper";
  formControl("id").value = paper?.id ?? "";
  for (const field of ["title", "titleAbbr", "authors", "year", "type", "journal", "url", "doi", "arxiv", "abstract", "note"]) {
    if (paper && formControl(field)) {
      formControl(field).value = field === "authors" ? displayAuthorNames(paper[field]) : paper[field] ?? (field === "type" ? "article" : "");
    }
  }
  formControl("folders").value = paper?.folders.join(", ") ?? "";
  formControl("privateTags").value = paper?.privateTags.join(", ") ?? "";
  formControl("flagged").checked = paper?.flagged ?? false;
  formControl("githubUrls").value = paper?.githubUrls?.join("\n") ?? "";
  updateMetadataCollectionPreview();
  elements.paperDialog.showModal();
  elements.githubSearchStatus.textContent = githubSearchEnabled() ? "Search GitHub REST by paper title, or enter one repository URL per line." : "Enable GitHub in Settings to search repositories.";
  elements.githubSearchButton.disabled = !githubSearchEnabled();
  setTimeout(() => formControl("title").focus(), 0);
}

function applyMetadata(paper) {
  for (const field of ["title", "authors", "year", "type", "journal", "url", "doi", "arxiv", "abstract"]) {
    if (paper[field] && formControl(field)) formControl(field).value = field === "authors" ? displayAuthorNames(paper[field]) : paper[field];
  }
  if (elements.lookupDialog.open) elements.lookupDialog.close();
  updateMetadataCollectionPreview();
  const collection = abbreviatedCollection(Object.fromEntries(new FormData(elements.paperForm)));
  elements.metadataLookupStatus.textContent = "Metadata applied";
  toast("Metadata applied - Collection " + collection.short);
  if (paper.githubUrls?.length) {
    const current = formControl("githubUrls").value.split(/[\n,]+/).map((value) => value.trim()).filter(Boolean);
    formControl("githubUrls").value = [...new Set([...current, ...paper.githubUrls])].join("\n");
  }
  schedulePaperDuplicatePreflight(0);
}

function showLookupResults(candidates, { fromSearch = false, query = "" } = {}) {
  elements.lookupDialogTitle.textContent = fromSearch ? "Results from other sources" : "Choose a match";
  const results = candidates.map((paper) => {
    const result = button("", "lookup-result", () => {
      if (fromSearch) {
        if (elements.lookupDialog.open) elements.lookupDialog.close();
        openPaperDialog();
      }
      applyMetadata(paper);
    });
    const collection = abbreviatedCollection(paper);
    result.append(
      node("strong", "", paper.title),
      node("span", "", [paper._providerName, displayAuthorNames(paper.authors), collection.short !== "Library" ? "Collection " + collection.short : "", paper.year].filter(Boolean).join(" / ")),
      node("span", "", paper.doi ? `DOI ${paper.doi}` : "No DOI returned"),
    );
    if (paper.abstract) result.append(node("span", "lookup-abstract", paper.abstract));
    if (paper.githubUrls?.length) result.append(node("span", "lookup-code-links", `GitHub ${paper.githubUrls.map(githubRepositoryName).join(", ")}`));
    return result;
  });
  if (fromSearch) {
    const addManual = button("", "lookup-result manual-add-result", () => {
      if (elements.lookupDialog.open) elements.lookupDialog.close();
      openPaperDialog();
      formControl("title").value = query;
      formControl("title").focus();
    });
    addManual.append(
      node("strong", "", "Add this title manually"),
      node("span", "", query),
      node("span", "", "Create the record now; metadata can be fetched later."),
    );
    results.unshift(addManual);
  }
  const scholarEnabled = state.settings?.plugins.some((plugin) => plugin.id === "googleScholar" && plugin.enabled);
  if (fromSearch && scholarEnabled) {
    const scholar = node("a", "lookup-result scholar-result");
    scholar.href = `https://scholar.google.com/scholar?q=${encodeURIComponent(`"${query}"`)}`;
    scholar.target = "_blank";
    scholar.rel = "noopener noreferrer";
    scholar.append(node("strong", "", "Search this title on Google Scholar ↗"), node("span", "", "Open the official Google Scholar results page"));
    results.push(scholar);
  }
  elements.lookupResults.replaceChildren(...results);
  if (!elements.lookupDialog.open) elements.lookupDialog.showModal();
}

function githubSearchEnabled() {
  return state.settings?.plugins.some((plugin) => plugin.id === "github" && plugin.enabled) ?? false;
}

function attachGithubRepository(repository) {
  const field = formControl("githubUrls");
  const current = field.value.split(/[\n,]+/).map((value) => value.trim()).filter(Boolean);
  if (!current.some((value) => value.toLocaleLowerCase() === repository.url.toLocaleLowerCase())) current.push(repository.url);
  field.value = current.join("\n");
  elements.githubSearchStatus.textContent = `${repository.fullName || githubRepositoryName(repository.url)} added. Review it, then save the paper.`;
  if (elements.lookupDialog.open) elements.lookupDialog.close();
  toast("GitHub repository added to the paper form");
}

function showGithubRepositoryResults(repositories) {
  elements.lookupDialogTitle.textContent = "Choose a GitHub repository";
  const results = repositories.map((repository) => {
    const result = button("", "lookup-result github-repository-result", () => attachGithubRepository(repository));
    const details = [
      repository.language,
      `★ ${new Intl.NumberFormat().format(repository.stars)}`,
      repository.forks ? `${new Intl.NumberFormat().format(repository.forks)} forks` : "",
      repository.updatedAt ? `Updated ${activityTime(repository.updatedAt)}` : "",
    ].filter(Boolean).join(" · ");
    result.append(
      node("strong", "", repository.fullName || githubRepositoryName(repository.url)),
      node("span", "github-repository-description", repository.description || "No repository description"),
      node("span", "", details),
      node("span", "lookup-code-links", repository.url),
    );
    return result;
  });
  elements.lookupResults.replaceChildren(...results);
  if (!elements.lookupDialog.open) elements.lookupDialog.showModal();
}

async function searchGithubForPaper() {
  const title = formControl("title").value.trim();
  if (!title) {
    elements.githubSearchStatus.textContent = "Enter the paper title first.";
    formControl("title").focus();
    return;
  }
  elements.githubSearchButton.disabled = true;
  elements.githubSearchStatus.textContent = "Searching public GitHub repositories…";
  try {
    const result = await api("/api/plugins/github/lookup", { method: "POST", body: { title } });
    if (!result.repositories.length) {
      elements.githubSearchStatus.textContent = "No public repository match found. You can still paste a URL.";
      toast("No matching GitHub repository found", true);
      return;
    }
    elements.githubSearchStatus.textContent = `${result.repositories.length} possible repositor${result.repositories.length === 1 ? "y" : "ies"} found.`;
    showGithubRepositoryResults(result.repositories);
  } catch (error) {
    elements.githubSearchStatus.textContent = "GitHub search unavailable. You can still paste a repository URL.";
    toast(error.message, true);
  } finally {
    elements.githubSearchButton.disabled = !githubSearchEnabled();
  }
}

function uniqueCandidates(candidates) {
  return mergeMetadataCandidates(candidates);
}

async function enabledProviderCandidates(query) {
  const providers = state.settings?.plugins.filter((plugin) => plugin.enabled && !plugin.externalSearch && !plugin.repositorySearch) ?? [];
  const responses = await Promise.allSettled(providers.map(async (provider) => ({
    provider,
    result: await api(`/api/plugins/${provider.id}/lookup`, { method: "POST", body: query }),
  })));
  return uniqueCandidates(responses.flatMap((response) => response.status === "fulfilled"
    ? response.value.result.candidates.map((paper) => ({ ...paper, _providerName: response.value.provider.name }))
    : []));
}

let onlineSearchTimer;
let onlineSearchToken = 0;
// Library matches by metadata or by PDF text.
function localMatchCount() {
  const papers = filteredPapers();
  return papers.length + fulltextOnlyPapers(papers).length;
}

async function searchOtherSources(query, { immediate = false, includeLocalMatches = false } = {}) {
  if (!canContribute()) return;
  clearTimeout(onlineSearchTimer);
  const normalized = query.trim();
  if (normalized.length < 4 || (!includeLocalMatches && filteredPapers().length) || (!includeLocalMatches && state.lastExternalQuery === normalized)) return;
  const run = async () => {
    const token = ++onlineSearchToken;
    await fulltextSearch.settled;
    if (token !== onlineSearchToken || state.search.trim() !== normalized) return;
    const hasLocalMatches = localMatchCount() > 0;
    if (!includeLocalMatches && hasLocalMatches) return;
    state.lastExternalQuery = normalized;
    const providers = state.settings?.plugins.filter((plugin) => plugin.enabled && !plugin.externalSearch && !plugin.repositorySearch) ?? [];
    const scholarEnabled = state.settings?.plugins.some((plugin) => plugin.id === "googleScholar" && plugin.enabled);
    if (!providers.length && !scholarEnabled) {
      showLookupResults([], { fromSearch: true, query: normalized });
      return;
    }
    toast(hasLocalMatches ? "Searching online scholarly sources…" : "No local match. Searching online scholarly sources…");
    const candidates = (await enabledProviderCandidates(metadataQueryFromSearch(normalized))).slice(0, 20);
    if (token !== onlineSearchToken || state.search.trim() !== normalized || (!includeLocalMatches && localMatchCount())) return;
    showLookupResults(candidates, { fromSearch: true, query: normalized });
    if (!candidates.length) toast("No metadata match found. You can still add the title manually.");
  };
  if (immediate) await run();
  else onlineSearchTimer = setTimeout(run, 850);
}

function handleLibrarySearch() {
  state.search = elements.search.value;
  scheduleFulltextSearch();
  elements.onlineSearchButton.hidden = !canContribute() || state.search.trim().length < 4;
  state.lastExternalQuery = "";
  onlineSearchToken += 1;
  if (elements.lookupDialog.open) elements.lookupDialog.close();
  render({ navigation: false, details: false });
  clearTimeout(onlineSearchTimer);
}

async function lookupPaperMetadata() {
  const provider = elements.metadataProvider.value;
  if (!provider) return;
  elements.metadataLookupButton.disabled = true;
  elements.metadataLookupStatus.textContent = provider === "auto" ? "Checking all enabled sources..." : "Looking up...";
  try {
    const query = { doi: formControl("doi").value, arxiv: formControl("arxiv").value, title: formControl("title").value };
    const candidates = provider === "auto"
      ? await enabledProviderCandidates(query)
      : mergeMetadataCandidates((await api("/api/plugins/" + provider + "/lookup", { method: "POST", body: query })).candidates
        .map((paper) => ({ ...paper, _providerName: elements.metadataProvider.selectedOptions[0]?.textContent || provider })));
    if (!candidates.length) {
      elements.metadataLookupStatus.textContent = "No matches found";
      toast("No metadata matches found", true);
      return;
    }
    if (candidates.length === 1) applyMetadata(candidates[0]);
    else showLookupResults(candidates);
  } catch (error) {
    elements.metadataLookupStatus.textContent = "Lookup unavailable. You can still save this paper.";
    toast(error.message + " You can still save this paper.", true);
  } finally {
    elements.metadataLookupButton.disabled = false;
  }
}

async function scrapePaperLink() {
  const url = formControl("url").value.trim();
  if (!url) {
    elements.scrapeLinkStatus.textContent = "Enter a paper URL first.";
    formControl("url").focus();
    return;
  }
  elements.scrapeLinkButton.disabled = true;
  elements.scrapeLinkStatus.textContent = "Reading page metadata…";
  try {
    const result = await api("/api/papers/scrape", { method: "POST", body: { url } });
    applyMetadata(result.candidate);
    elements.scrapeLinkStatus.textContent = "Metadata extracted. Review it, then save the paper.";
    return true;
  } catch (error) {
    elements.scrapeLinkStatus.textContent = error.message;
    elements.metadataLookupStatus.textContent = error.message;
    toast(error.message, true);
    return false;
  } finally {
    elements.scrapeLinkButton.disabled = false;
  }
}

async function consumeBrowserCapture() {
  if (!pendingBrowserCapture) return;
  const capture = pendingBrowserCapture;
  pendingBrowserCapture = null;
  if (!canContribute()) {
    toast("Visitor mode cannot add captured papers", true);
    return;
  }
  openPaperDialog();
  paperDialogFromCapture = true;
  for (const field of ["title", "authors", "year", "journal", "doi", "arxiv", "url"]) {
    if (capture[field] && formControl(field)) formControl(field).value = capture[field];
  }
  updateMetadataCollectionPreview();
  elements.metadataLookupStatus.textContent = "Captured from browser. Checking metadata…";
  void checkPaperDuplicatePreflight();
  const scraped = capture.url ? await scrapePaperLink() : false;
  if (!scraped && (capture.title || capture.doi || capture.arxiv)) await lookupPaperMetadata();
  await checkPaperDuplicatePreflight();
}

async function savePaper() {
  const data = Object.fromEntries(new FormData(elements.paperForm));
  const id = data.id;
  const closeAfterCapture = paperDialogFromCapture && storedCloseCaptureTabAfterSave();
  delete data.id;
  const privateTags = String(data.privateTags ?? "").split(",").map((value) => value.trim()).filter(Boolean);
  delete data.privateTags;
  data.githubUrls = String(data.githubUrls ?? "").split(/[\n,]+/).map((value) => value.trim()).filter(Boolean);
  const existingPaper = state.papers.find((paper) => paper.id === id);
  if (canManagePublicTags()) {
    data.tags = existingPaper?.tags ?? [];
    data.folders = data.folders.split(",").map((value) => value.trim()).filter(Boolean);
  } else {
    delete data.tags;
    delete data.folders;
  }
  data.flagged = formControl("flagged").checked;
  const saveButton = document.querySelector("#save-paper-button");
  saveButton.disabled = true;
  try {
    let paper;
    let duplicateChoice = "";
    if (id) {
      paper = await api(`/api/papers/${id}`, { method: "PATCH", body: data });
    } else {
      const result = await createPaperWithDuplicateChoice(data);
      if (!result) return;
      paper = result.paper;
      duplicateChoice = result.choice;
    }
    const tagsToSave = duplicateChoice === "merge-sources" ? [...new Set([...(paper.privateTags ?? []), ...privateTags])] : privateTags;
    await api(`/api/papers/${paper.id}/private-tags`, { method: "PATCH", body: { tags: tagsToSave } });
    state.selectedId = paper.id;
    elements.paperDialog.close();
    await loadPapers({ revealId: paper.id });
    await refreshTags();
    toast(id ? "Paper updated" : duplicateChoice === "merge-sources" ? "Sources updated on the existing paper" : duplicateChoice === "replace" ? "Existing paper replaced" : duplicateChoice === "create" ? "Duplicate added as a new paper" : "Paper added to your library");
    if (closeAfterCapture) window.setTimeout(() => {
      window.close();
      window.setTimeout(() => toast("Paper saved. Chrome kept this tab open; you can close it safely."), 600);
    }, 200);
  } catch (error) {
    toast(error.message, true);
  } finally {
    saveButton.disabled = false;
  }
}

function finishDuplicateChoice(choice = null) {
  const resolve = duplicateChoiceResolve;
  duplicateChoiceResolve = null;
  if (elements.duplicateDialog.open) elements.duplicateDialog.close(choice ?? "cancel");
  resolve?.(choice);
}

function chooseDuplicateAction(details, incomingTitle = "This paper") {
  if (duplicateChoiceResolve) finishDuplicateChoice();
  const duplicate = details?.duplicate ?? {};
  elements.duplicateMatch.textContent = `${incomingTitle} matched an existing record by ${details?.matchedBy ?? "metadata"}.`;
  elements.duplicatePaperTitle.textContent = duplicate.titleAbbr ? `${duplicate.titleAbbr}: ${duplicate.title}` : duplicate.title || "Untitled paper";
  elements.duplicatePaperDetails.textContent = [displayAuthorNames(duplicate.authors), duplicate.journal, duplicate.year].filter(Boolean).join(" / ") || "No author or publication details";
  elements.duplicatePaperIdentifiers.textContent = [duplicate.doi ? `DOI ${duplicate.doi}` : "", duplicate.arxiv ? `arXiv ${duplicate.arxiv}` : "", duplicate.hasPdf ? "PDF attached" : ""].filter(Boolean).join(" / ");
  elements.duplicateDialog.showModal();
  return new Promise((resolve) => { duplicateChoiceResolve = resolve; });
}

async function createPaperWithDuplicateChoice(data) {
  try {
    const result = await api("/api/papers", { method: "POST", body: data, includeResponseInfo: true });
    return { paper: result.data, choice: result.duplicateAction || "" };
  } catch (error) {
    if (error.code !== "DUPLICATE_PAPER") throw error;
    const choice = await chooseDuplicateAction(error.details, data.title || "This paper");
    if (!choice) return null;
    const paper = await api("/api/papers", { method: "POST", body: { ...data, _duplicateAction: choice } });
    return { paper, choice };
  }
}

async function updatePaper(id, changes, successMessage) {
  try {
    await api(`/api/papers/${id}`, { method: "PATCH", body: changes });
    await loadPapers({ revealId: id });
    toast(successMessage);
  } catch (error) {
    toast(error.message, true);
  }
}

async function deletePaper(paper) {
  if (!window.confirm(`Delete “${paper.title}” and its stored paper or slide PDFs? This cannot be undone.`)) return;
  try {
    await api(`/api/papers/${paper.id}`, { method: "DELETE" });
    state.selectedId = null;
    await loadPapers();
    toast("Paper deleted");
  } catch (error) {
    toast(error.message, true);
  }
}

function validPdfUpload(file, label = "PDF") {
  if (!file) return false;
  if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
    toast(`Please choose a PDF file for ${label.toLocaleLowerCase()}`, true);
    return false;
  }
  if (file.size > state.capabilities.pdfUploadMaxBytes) {
    toast(`${label} must be smaller than 10 MB`, true);
    return false;
  }
  return true;
}

async function uploadPdf(paper, file) {
  if (!validPdfUpload(file, "Paper PDF")) return;
  toast("Uploading paper PDF...");
  try {
    const updated = await api(`/api/papers/${paper.id}/pdf`, {
      method: "PUT",
      headers: { "Content-Type": "application/pdf", "X-File-Name": encodeURIComponent(file.name) },
      body: file,
    });
    await loadPapers({ revealId: paper.id });
    await reviewUploadedMetadata([updated]);
  } catch (error) {
    toast(error.message, true);
  }
}

async function uploadSlides(paper, file) {
  if (!validPdfUpload(file, "Slide PDF")) return;
  toast("Uploading slide PDF...");
  try {
    await api(`/api/papers/${paper.id}/slides`, {
      method: "PUT",
      headers: { "Content-Type": "application/pdf", "X-File-Name": encodeURIComponent(file.name) },
      body: file,
    });
    await loadPapers({ revealId: paper.id });
    toast("Slide PDF attached");
  } catch (error) {
    toast(error.message, true);
  }
}

async function removePdf(paper) {
  if (!window.confirm(`Remove the paper PDF from “${paper.title}”? The library record will remain.`)) return;
  try {
    await api(`/api/papers/${paper.id}/pdf`, { method: "DELETE" });
    await loadPapers({ revealId: paper.id });
    toast("Paper PDF removed");
  } catch (error) {
    toast(error.message, true);
  }
}

async function removeSlides(paper) {
  if (!window.confirm(`Remove the slide PDF from “${paper.title}”?`)) return;
  try {
    await api(`/api/papers/${paper.id}/slides`, { method: "DELETE" });
    await loadPapers({ revealId: paper.id });
    toast("Slide PDF removed");
  } catch (error) {
    toast(error.message, true);
  }
}

// apply(paper, record) saves the chosen record and resolves to the paper that now holds the PDF.
async function reviewUploadedMetadata(papers, { found, apply = (paper, record) => api(`/api/papers/${paper.id}`, { method: "PATCH", body: record }) } = {}) {
  const reviewEntries = [];
  for (const paper of papers) {
    toast(`Scanning metadata for ${paper.title}…`);
    const candidates = found ?? await enabledProviderCandidates({ title: paper.title, doi: paper.doi, arxiv: paper.arxiv });
    for (const candidate of candidates.slice(0, 15)) reviewEntries.push({ target: paper, candidate });
  }
  if (!reviewEntries.length) {
    toast(`PDF${papers.length === 1 ? "" : "s"} stored; no additional metadata matches found`);
    return;
  }
  const renderReviews = () => {
    elements.lookupDialogTitle.textContent = `Review uploaded PDF metadata (${new Set(reviewEntries.map((entry) => entry.target.id)).size})`;
    elements.lookupResults.replaceChildren(...reviewEntries.map(({ target, candidate }) => {
      const result = button("", "lookup-result", async () => {
        result.disabled = true;
        const allowed = Object.fromEntries(["title", "authors", "year", "type", "journal", "doi", "arxiv", "abstract", "url", "githubUrls", "volume", "number", "pages", "publisher", "issn", "isbn"]
          .filter((field) => candidate[field])
          .map((field) => [field, candidate[field]]));
        try {
          const saved = await apply(target, allowed);
          for (let index = reviewEntries.length - 1; index >= 0; index -= 1) {
            if (reviewEntries[index].target.id === target.id) reviewEntries.splice(index, 1);
          }
          await loadPapers({ revealId: saved.id });
          if (reviewEntries.length) renderReviews();
          else elements.lookupDialog.close();
          toast(`Metadata applied to ${target.pdf?.name ?? target.title}`);
        } catch (error) {
          result.disabled = false;
          toast(error.message, true);
        }
      });
      result.append(
        node("strong", "", candidate.title),
        node("span", "", `Uploaded: ${target.pdf?.name ?? target.title}`),
        node("span", "", [candidate._providerName, displayAuthorNames(candidate.authors), candidate.journal, candidate.year].filter(Boolean).join(" / ")),
      );
      if (candidate.abstract) result.append(node("span", "lookup-abstract", candidate.abstract));
      if (candidate.githubUrls?.length) result.append(node("span", "lookup-code-links", `GitHub ${candidate.githubUrls.map(githubRepositoryName).join(", ")}`));
      return result;
    }));
  };
  renderReviews();
  if (!elements.lookupDialog.open) elements.lookupDialog.showModal();
}

// Dropped or chosen PDFs. While one tag is shown, the papers added (or given a PDF) also get that tag.
let importingPdfs = false;
async function uploadPaperFiles(files) {
  const chosen = [...files];
  elements.uploadPapersInput.value = "";
  if (!chosen.length || !canUploadPdfs()) return;
  if (importingPdfs) return toast("An import is already running. Wait for it to finish.", true);
  importingPdfs = true;
  const filter = state.tagFilters.length === 1 ? state.tagFilters[0] : null;
  const tag = filter ? currentTags().find((item) => TAG_FILTER_KIND[item.kind] === filter.kind && tagFilterValue(item) === filter.value) : null;
  try {
    const result = await importPdfs({
      files: chosen, api, maxBytes: state.capabilities.pdfUploadMaxBytes, tagName: tag?.name ?? "",
      onImported: async (papers) => {
        if (!papers.length) return "";
        let note = "";
        if (tag) {
          try { await applyTag(tag, papers, tagContext()); note = `Tagged ${tag.name}`; }
          catch (error) { note = `The tag ${tag.name} was not added: ${error.message}`; }
        }
        await Promise.all([loadPapers(), loadSettings()]);
        return note;
      },
      onReview: ({ file, paper, candidates }, settle) => {
        const current = state.papers.find((item) => item.id === paper.id) ?? paper;
        if (!candidates.length) return openPaperDialog(current);
        const named = candidates.map((item) => ({ ...item, _providerName: state.settings?.plugins.find((plugin) => plugin.id === item._provider)?.name }));
        void reviewUploadedMetadata([current], { found: named, apply: async (target, record) => {
          const { duplicate } = await api("/api/papers/duplicate-check", { method: "POST", body: { title: record.title, doi: record.doi, arxiv: record.arxiv, excludeId: target.id } });
          if (!duplicate) {
            const updated = await api(`/api/papers/${target.id}`, { method: "PATCH", body: record });
            settle("imported", updated);
            return updated;
          }
          // The chosen paper is already in the library: it keeps its record, and the copy made for review goes away.
          let owner = state.papers.find((item) => item.id === duplicate.id) ?? duplicate;
          if (!duplicate.hasPdf) {
            owner = await api(`/api/papers/${duplicate.id}/pdf`, { method: "PUT", headers: { "Content-Type": "application/pdf", "X-File-Name": encodeURIComponent(file.name) }, body: file });
            if (tag) await applyTag(tag, [owner], tagContext());
          }
          await api(`/api/papers/${target.id}`, { method: "DELETE" });
          settle(duplicate.hasPdf ? "skipped" : "attached", owner);
          return owner;
        } });
      },
    });
    if (!result.open) toast(`PDF import: ${result.summary}`);
  } catch (error) { toast(error.message, true); }
  finally { importingPdfs = false; }
}

async function importFile(file) {
  if (!file) return;
  const bibtex = file.name.toLowerCase().endsWith(".bib");
  try {
    const body = bibtex ? await file.text() : JSON.parse(await file.text());
    const result = await api(bibtex ? "/api/import/bibtex" : "/api/import/json", {
      method: "POST",
      headers: bibtex ? { "Content-Type": "application/x-bibtex" } : {},
      body,
    });
    elements.importDialog.close();
    elements.importFile.value = "";
    await loadPapers({ retainSelection: false });
    const skipped = result.skippedIncomplete ? `; skipped ${result.skippedIncomplete} incomplete` : "";
    const duplicates = result.skippedDuplicate ? `; skipped ${result.skippedDuplicate} duplicate${result.skippedDuplicate === 1 ? "" : "s"}` : "";
    const enriched = result.updatedSources ? `; updated sources on ${result.updatedSources} existing paper${result.updatedSources === 1 ? "" : "s"}` : "";
    const folders = result.foldersAdded ? `; restored ${result.foldersAdded} tag${result.foldersAdded === 1 ? "" : "s"}` : "";
    toast(`Imported ${result.imported} paper${result.imported === 1 ? "" : "s"}${enriched}${skipped}${duplicates}${folders}`);
  } catch (error) {
    toast(error.message, true);
  }
}

function openDetails(id) {
  if (graphModule && !graphModule.canLeavePaperGraph()) return;
  if (aboutView.paperId && aboutView.paperId !== id) closeAbout({ focus: false });
  readerModule?.closeReader();
  graphModule?.closePaperGraph();
  state.selectedId = id;
  for (const row of elements.paperList.querySelectorAll('tr[data-paper-id]')) row.classList.toggle('selected', row.dataset.paperId === id);
  renderDetails();
}

function consumePaperLink() {
  if (window.location.hash === "#settings=agents" && canContribute()) {
    history.replaceState(null, "", window.location.pathname + window.location.search);
    void openSettings("agents");
    return;
  }
  if (pendingReadLink && !pendingPaperLink) pendingPaperLink = pendingReadLink;
  if (!pendingPaperLink || !state.identity || elements.app.hidden || !papersLoaded) return;
  const id = pendingPaperLink;
  const read = pendingReadLink === id;
  const initialPage = read ? pendingReadPage || undefined : undefined;
  const requestedSource = read ? pendingReadSource : "", initialAnnotation = read ? pendingReadAnnotation || undefined : undefined;
  const comment = read ? null : pendingPaperComment;
  pendingPaperLink = pendingPaperComment = null;
  pendingReadLink = null;
  pendingReadPage = 0;
  pendingReadSource = pendingReadAnnotation = "";
  if (!state.papers.some((paper) => paper.id === id)) {
    state.selectedId = null;
    render();
    toast("This paper is unavailable or has been deleted.", true);
    return;
  }
  clearLibrarySearch();
  state.tagFilters = [];
  state.filter = { kind: "all", value: "" };
  state.selectedIds.clear();
  setMobileNavigation(false);
  render({ details: false });
  openDetails(id);
  // A reply link opens the discussion at its comment.
  if (comment) {
    const community = elements.detailPanel.querySelector(".community-block");
    community?.dispatchEvent(new CustomEvent("open-community", { detail: { commentId: comment.commentId, target: comment.target } }));
  }
  // Revealing the row closes any open reader, so a requested reader opens only after that, in the same frame.
  requestAnimationFrame(() => {
    revealPaperRow(id, { block: comment ? "nearest" : "center" });
    if (comment) elements.detailPanel.querySelector(`[data-comment-id="${CSS.escape(comment.commentId)}"]`)?.scrollIntoView({ block: "nearest" });
    if (!read) return;
    const paper = state.papers.find((item) => item.id === id);
    // A requested source (Writer quote links) is used only when this paper offers it to this account.
    const online = requestedSource.startsWith("online:") && role() !== "visitor" ? onlinePdfSources(paper).find((item) => `online:${item.id}` === requestedSource) : null;
    const source = paper && (requestedSource === "pdf" && paper.pdf ? { kind: "pdf" } : online ? { kind: "online", id: online.id } : paperCardContext(0).readSource(paper));
    if (source) void readAttachment(paper, source.kind, source.id, { initialPage, initialAnnotation });
    else toast("This paper has no PDF or online source to read.", true);
  });
}

// Keep paper and reader deep links intact when skipping the navigation.
for (const skip of document.querySelectorAll("button.workspace-skip")) {
  skip.addEventListener("click", () => document.getElementById(skip.getAttribute("aria-controls")).focus());
}

window.addEventListener("hashchange", () => {
  if (openWriterReadLink(window.location.hash)) return;
  pendingPaperLink = paperIdFromHash(window.location.hash);
  pendingPaperComment = paperCommentFromHash(window.location.hash);
  pendingReadLink = readIdFromHash(window.location.hash);
  pendingReadPage = readPageFromHash(window.location.hash);
  pendingReadSource = readSourceFromHash(window.location.hash); pendingReadAnnotation = readAnnotationFromHash(window.location.hash);
  consumePaperLink();
});

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "";
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// Invite links carry their token in the URL fragment; opening one shows the account form.
async function openInviteSignup() {
  const invite = inviteFromHash(location.hash);
  if (!invite || state.identity) return;
  elements.signupError.textContent = "";
  elements.signupError.className = "form-error";
  elements.signupForm.elements.namedItem("invite").value = invite;
  elements.signupPolicyNote.textContent = "Checking your invite…";
  const submit = elements.signupForm.querySelector('button[type="submit"]');
  const fields = elements.signupForm.querySelector(".settings-form");
  submit.disabled = true;
  fields.hidden = false;
  submit.hidden = false;
  if (!elements.signupDialog.open) elements.signupDialog.showModal();
  try {
    const [policy, details] = await Promise.all([api("/api/signup"), api("/api/signup/invite", { method: "POST", body: { invite } })]);
    applyPasswordHintPolicy(policy.passwordHintsEnabled);
    elements.signupPolicyNote.textContent = `You're invited as ${INVITE_ROLE_LABELS[details.role] ?? details.role}. This link works once and expires on ${new Date(details.expiresAt).toLocaleDateString(undefined, { dateStyle: "medium" })}.`;
    submit.disabled = false;
    setTimeout(() => elements.signupForm.elements.namedItem("username").focus(), 0);
  } catch (error) {
    elements.signupPolicyNote.textContent = error.message;
    fields.hidden = true;
    submit.hidden = true;
  }
}
window.addEventListener("hashchange", () => void openInviteSignup());
elements.signupDialog.querySelectorAll('[value="cancel"]').forEach((control) => control.addEventListener("click", () => elements.signupDialog.close()));
elements.signupForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = elements.signupForm.querySelector('button[type="submit"]');
  elements.signupError.textContent = "";
  elements.signupError.className = "form-error";
  submit.disabled = true;
  try {
    const input = Object.fromEntries(new FormData(elements.signupForm));
    const result = await api("/api/signup", { method: "POST", body: input });
    elements.signupForm.reset();
    elements.signupDialog.close();
    history.replaceState(null, "", location.pathname + location.search);
    elements.loginForm.elements.namedItem("username").value = result.username;
    elements.loginError.className = "form-success";
    elements.loginError.textContent = "Account created. Sign in with your new password.";
    elements.loginForm.elements.namedItem("password").focus();
  } catch (error) {
    elements.signupError.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});

elements.pendingVisitorAccess.addEventListener("change", async () => {
  const previous = !elements.pendingVisitorAccess.checked;
  elements.pendingVisitorAccess.disabled = true;
  try {
    const result = await api("/api/admin/signup", { method: "PATCH", body: { pendingVisitorAccess: elements.pendingVisitorAccess.checked } });
    elements.pendingVisitorAccess.checked = result.pendingVisitorAccess;
    toast(result.pendingVisitorAccess ? "Pending applicants now have Visitor access" : "Pending Visitor access disabled");
  } catch (error) {
    elements.pendingVisitorAccess.checked = previous;
    toast(error.message, true);
  } finally {
    elements.pendingVisitorAccess.disabled = false;
  }
});
elements.loginUsername.addEventListener("input", clearLoginPasswordHint);
elements.passwordHintButton.addEventListener("click", async () => {
  clearLoginPasswordHint();
  const username = elements.loginUsername.value.trim();
  if (!username) {
    elements.loginPasswordHint.textContent = "Enter your exact username first.";
    elements.loginPasswordHint.hidden = false;
    elements.loginUsername.focus();
    return;
  }
  elements.passwordHintButton.disabled = true;
  try {
    const result = await api("/api/session/password-hint", { method: "POST", body: { username } });
    elements.loginPasswordHint.textContent = result.hint || "No password hint is set for this username.";
    elements.loginPasswordHint.hidden = false;
  } catch (error) {
    elements.loginPasswordHint.textContent = error.message;
    elements.loginPasswordHint.hidden = false;
  } finally {
    elements.passwordHintButton.disabled = false;
  }
});

document.querySelector("#open-discovery").addEventListener("click", showDiscovery);

elements.loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = elements.loginForm.querySelector("button[type=submit]");
  elements.loginError.textContent = "";
  elements.loginError.className = "form-error";
  submit.disabled = true;
  try {
    const credentials = Object.fromEntries(new FormData(elements.loginForm));
    const session = await api("/api/session", { method: "POST", body: credentials });
    setIdentity(session.identity, session.capabilities);
    elements.loginForm.reset();
    clearLoginPasswordHint();
    const entry = new URLSearchParams(location.search);
    if ((entry.has("signin") || entry.has("discover")) && !pendingNextPath && !pendingBrowserCapture && !pendingPaperLink && !pendingReadLink) {
      history.replaceState(null, "", "/");
    }
    showApp({ resetActivity: true });
    if (followNextPath()) return;
    await Promise.all([loadPapers({ retainSelection: false }), loadSettings()]);
    consumePaperLink();
    await consumeBrowserCapture();
  } catch (error) {
    elements.loginError.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});
// The form posts by script only: Sign in is enabled now that the handler is in place.
elements.loginForm.querySelector("button[type=submit]").disabled = false;

elements.paperForm.addEventListener("submit", (event) => { event.preventDefault(); savePaper(); });
elements.paperForm.addEventListener("input", (event) => {
  if (["journal", "year", "type", "arxiv", "doi", "url"].includes(event.target?.name)) updateMetadataCollectionPreview();
  if (["title", "doi", "arxiv", "url", "journal", "booktitle", "year"].includes(event.target?.name)) schedulePaperDuplicatePreflight();
});
elements.paperForm.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  const field = event.target;
  if (!(field instanceof HTMLInputElement) || ["checkbox", "file", "button", "submit"].includes(field.type)) return;
  event.preventDefault();
  if (!elements.paperForm.reportValidity()) return;
  savePaper();
});
elements.paperDialog.querySelectorAll("[value=cancel]").forEach((control) => control.addEventListener("click", (event) => {
  event.preventDefault();
  elements.paperForm.reset();
  elements.paperDialog.close("cancel");
}));
elements.paperDialog.addEventListener("cancel", () => elements.paperForm.reset());
elements.paperDialog.addEventListener("close", () => {
  clearTimeout(duplicatePreflightTimer);
  duplicatePreflightSequence += 1;
  paperDialogFromCapture = false;
  hidePaperDuplicatePreflight();
});
elements.importDialog.querySelector("[value=cancel]").addEventListener("click", (event) => { event.preventDefault(); elements.importDialog.close(); });
elements.importFile.addEventListener("change", () => importFile(elements.importFile.files[0]));
elements.search.addEventListener("input", () => { if (graphModule && !graphModule.canLeavePaperGraph()) { elements.search.value = state.search; return; } closeAbout({ focus: false }); readerModule?.closeReader(); graphModule?.closePaperGraph(); handleLibrarySearch(); });
elements.onlineSearchButton.addEventListener("click", () => searchOtherSources(elements.search.value, { immediate: true, includeLocalMatches: true }));
const densityButton = document.querySelector("#library-density");
document.querySelector('#library-show-more').addEventListener('click', () => {
  const previous = tableView.limit;
  tableView.limit += TABLE_BATCH_SIZE;
  renderTable(tableView.papers, tableView.pdfTextOnly);
  elements.paperList.querySelectorAll('tr[data-paper-id]')[previous]?.focus({ preventScroll: true });
});
function setLibraryDensity(compact) {
  elements.app.classList.toggle("library-compact", compact);
  densityButton.setAttribute("aria-pressed", String(compact));
}
try { setLibraryDensity(localStorage.getItem("litralib-library-compact") === "true"); } catch {}
densityButton.addEventListener("click", () => {
  const compact = densityButton.getAttribute("aria-pressed") !== "true";
  setLibraryDensity(compact);
  try { localStorage.setItem("litralib-library-compact", String(compact)); } catch {}
});
document.querySelector("#empty-online").addEventListener("click", () => elements.onlineSearchButton.click());
document.querySelector("#mobile-tabbar").addEventListener("click", (event) => {
  const tab = event.target.closest("[data-tab]")?.dataset.tab;
  if (!tab) return;
  if (tab === "library") { clearLibrarySearch(); setFilter("all"); window.scrollTo({ top: 0 }); }
  else if (tab === "reading") { clearLibrarySearch(); setFilter("reading-list"); window.scrollTo({ top: 0 }); }
  else if (tab === "search") { window.scrollTo({ top: 0 }); elements.search.focus(); }
  else if (tab === "research" && canContribute()) openPaperConnections({ toggle: false, investigation: true, seedPaperIds: [] });
});
elements.libraryFilterMenu.addEventListener("toggle", () => { if (elements.libraryFilterMenu.open) renderLibraryFilterPanel(); });
elements.libraryFilterMenu.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !elements.libraryFilterMenu.open) return;
  event.stopPropagation();
  elements.libraryFilterMenu.open = false;
  elements.libraryFilterMenu.querySelector("summary").focus();
});
document.addEventListener("click", (event) => {
  // composedPath, not contains: choosing a tag redraws the panel, which detaches the clicked button.
  if (elements.libraryFilterMenu.open && !event.composedPath().includes(elements.libraryFilterMenu)) elements.libraryFilterMenu.open = false;
});
document.querySelector("#empty-reset").addEventListener("click", () => {
  clearLibrarySearch();
  state.libraryFilters = { ...EMPTY_LIBRARY_FILTERS };
  setFilter("all");
  elements.search.focus();
});
elements.topCommandMenu.addEventListener("click", (event) => {
  if (!event.target.closest("button, a")) return;
  requestAnimationFrame(() => elements.topCommandMenu.removeAttribute("open"));
});
elements.topCommandMenu.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  elements.topCommandMenu.removeAttribute("open");
  elements.topCommandMenu.querySelector("summary")?.focus();
});
document.addEventListener("click", (event) => {
  if (elements.topCommandMenu.open && !elements.topCommandMenu.contains(event.target)) elements.topCommandMenu.removeAttribute("open");
});
elements.commandPaletteButton.addEventListener("click", openCommandPalette);
elements.commandPaletteInput.addEventListener("input", renderCommandPalette);
elements.commandPaletteInput.addEventListener("keydown", (event) => {
  const moves = { ArrowDown: 1, ArrowUp: -1, PageDown: 5, PageUp: -5 };
  if (Object.hasOwn(moves, event.key)) {
    event.preventDefault();
    setCommandPaletteIndex(commandPaletteIndex + moves[event.key]);
    return;
  }
  if (event.key === "Home" || event.key === "End") {
    event.preventDefault();
    setCommandPaletteIndex(event.key === "Home" ? 0 : commandPaletteItems.length - 1);
    return;
  }
  if (event.key === "Enter") {
    event.preventDefault();
    executeCommandPaletteItem();
  }
});
elements.commandPaletteDialog.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  event.preventDefault();
  event.stopPropagation();
  elements.commandPaletteDialog.close("cancel");
  requestAnimationFrame(() => elements.commandPaletteButton.focus());
}, true);
elements.commandPaletteDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  elements.commandPaletteDialog.close("cancel");
  requestAnimationFrame(() => elements.commandPaletteButton.focus());
});
elements.commandPaletteDialog.addEventListener("click", (event) => {
  if (event.target !== elements.commandPaletteDialog) return;
  elements.commandPaletteDialog.close("cancel");
  requestAnimationFrame(() => elements.commandPaletteButton.focus());
});
function updatePaperSortHeaders() {
  for (const header of elements.paperSortHeaders) {
    const field = header.dataset.paperSort;
    const active = state.sort.startsWith(field + "-");
    const ascending = active && state.sort.endsWith("-asc");
    const overrideStep = state.headerSortCycle.field === field ? state.headerSortCycle.step : 0;
    header.setAttribute("aria-sort", active ? (ascending ? "ascending" : "descending") : "none");
    const indicator = header.querySelector(".paper-sort-indicator");
    if (indicator) indicator.textContent = active ? (ascending ? "↑" : "↓") : "↕";
    const control = header.querySelector(".paper-sort-button");
    if (control) {
      const label = control.textContent.trim().replace(/[↕↑↓]/g, "").trim();
      control.title = overrideStep === 1 ? "Reverse this order" : overrideStep === 2 ? "Return to the Sort menu order" : "Sort by " + label;
      control.setAttribute("aria-label", label + ". " + control.title);
    }
  }
}

function setMenuPaperSort(value) {
  state.headerSortCycle = { field: "", step: 0 };
  state.sort = validPaperSort(value);
  elements.paperSort.value = state.sort;
  try { localStorage.setItem("paperlib-paper-sort", state.sort); } catch {}
  render();
}

try { state.sort = validPaperSort(localStorage.getItem("paperlib-paper-sort")); } catch { state.sort = DEFAULT_PAPER_SORT; }
elements.paperSort.value = state.sort;
elements.paperSort.addEventListener("change", () => setMenuPaperSort(elements.paperSort.value));
for (const header of elements.paperSortHeaders) {
  header.querySelector(".paper-sort-button")?.addEventListener("click", () => {
    const next = nextTableHeaderSort(state.headerSortCycle, header.dataset.paperSort, elements.paperSort.value);
    state.headerSortCycle = next.cycle;
    state.sort = next.sort;
    render();
  });
}
elements.selectAllPapers.addEventListener("change", () => {
  const visible = filteredPapers();
  if (elements.selectAllPapers.checked) for (const paper of visible) state.selectedIds.add(paper.id);
  else for (const paper of visible) state.selectedIds.delete(paper.id);
  render();
});
document.querySelector("#mobile-select-all").addEventListener("click", () => { elements.selectAllPapers.click(); elements.topCommandMenu.open = false; });
elements.bulkTagsButton.addEventListener("click", () => openSelectionTagMenu(elements.bulkTagsButton));
setupPaperTagGestures(elements.paperCards);
setupPaperTagGestures(elements.paperList);
document.querySelector("#clear-selection-button").addEventListener("click", () => { state.selectedIds.clear(); render(); });
elements.backToTop.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));
const topObserverTarget = document.querySelector("#top-sentinel");
if (topObserverTarget) {
  new IntersectionObserver(([entry]) => {
    elements.backToTop.hidden = entry.isIntersecting || elements.app.hidden;
  }, { rootMargin: "0px", threshold: 0 }).observe(topObserverTarget);
}
elements.bulkEditForm.addEventListener("submit", (event) => { event.preventDefault(); applyBulkEdit(); });
elements.bulkEditDialog.querySelectorAll("[value=cancel]").forEach((item) => item.addEventListener("click", (event) => { event.preventDefault(); elements.bulkEditDialog.close(); }));
elements.sharedTagForm.addEventListener("submit", (event) => { event.preventDefault(); saveSharedTag(); });
elements.sharedTagSelectAll.addEventListener("change", () => {
  for (const input of sharedMemberInputs()) input.checked = elements.sharedTagSelectAll.checked;
  elements.sharedTagSelectAll.indeterminate = false;
});
elements.sharedTagMembers.addEventListener("change", (event) => {
  if (event.target.matches('input[name="memberIds"]')) syncSharedTagSelectAll();
});
elements.sharedTagDialog.querySelectorAll("[value=cancel]").forEach((item) => item.addEventListener("click", (event) => { event.preventDefault(); elements.sharedTagDialog.close(); }));
elements.sharedTagDialog.addEventListener("click", (event) => { if (event.target === elements.sharedTagDialog) elements.sharedTagDialog.close(); });
elements.deleteSharedTagButton.addEventListener("click", deleteSharedTag);
elements.profileForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = elements.profileForm.querySelector("button[type=submit]");
  elements.profileSettingsError.textContent = "";
  submit.disabled = true;
  try {
    const result = await api("/api/settings/profile", { method: "PATCH", body: Object.fromEntries(new FormData(elements.profileForm)) });
    setIdentity(result.identity, result.capabilities);
    await loadPapers();
    toast("Display name updated");
  } catch (error) {
    elements.profileSettingsError.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});

elements.feedbackMessage.addEventListener("input", () => {
  elements.feedbackCount.value = String(elements.feedbackMessage.value.length);
});

elements.feedbackForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = elements.feedbackForm.querySelector("button[type=submit]");
  elements.feedbackError.textContent = "";
  submit.disabled = true;
  try {
    await api("/api/feedback", { method: "POST", body: { message: elements.feedbackMessage.value } });
    elements.feedbackForm.reset();
    elements.feedbackCount.value = "0";
    if (role() === "admin") await loadFeedback();
    toast("Feedback sent to Admin");
  } catch (error) {
    elements.feedbackError.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});
elements.passwordHintsEnabled.addEventListener("change", async () => {
  const previous = state.passwordHintsEnabled;
  elements.passwordHintsEnabled.disabled = true;
  try {
    const result = await api("/api/settings/password-hint-policy", { method: "PATCH", body: { enabled: elements.passwordHintsEnabled.checked } });
    applyPasswordHintPolicy(result.enabled);
    if (state.settings) state.settings.passwordHintsEnabled = result.enabled;
    await loadSettings();
    toast(result.enabled ? "Password hints enabled" : "Password hints disabled");
  } catch (error) {
    applyPasswordHintPolicy(previous);
    toast(error.message, true);
  } finally {
    elements.passwordHintsEnabled.disabled = false;
  }
});

elements.passwordHintForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = elements.passwordHintForm.querySelector("button[type=submit]");
  elements.passwordHintSettingsError.textContent = "";
  submit.disabled = true;
  try {
    const body = Object.fromEntries(new FormData(elements.passwordHintForm));
    const result = await api("/api/settings/password-hint", { method: "PATCH", body });
    elements.passwordHintForm.elements.namedItem("passwordHint").value = result.passwordHint;
    if (state.settings) state.settings.passwordHint = result.passwordHint;
    toast(result.passwordHint ? "Password hint saved" : "Password hint removed");
  } catch (error) {
    elements.passwordHintSettingsError.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});

elements.passwordForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = elements.passwordForm.querySelector("button[type=submit]");
  elements.passwordSettingsError.textContent = "";
  submit.disabled = true;
  try {
    const body = Object.fromEntries(new FormData(elements.passwordForm));
    await api("/api/settings/password", { method: "PATCH", body });
    elements.passwordForm.reset();
    toast("Password updated; your older sessions were signed out");
  } catch (error) {
    elements.passwordSettingsError.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});
elements.restoreBackupFile.addEventListener("change", inspectRestoreFile);
for (const link of document.querySelectorAll(".backup-download a")) link.addEventListener("click", downloadSystemBackup);
elements.restoreBackupConfirmation.addEventListener("input", syncRestoreButton);
elements.restoreBackupButton.addEventListener("click", restoreAllData);
elements.accountCreateForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = elements.accountCreateForm.querySelector("button[type=submit]");
  submit.disabled = true;
  try {
    await api("/api/settings/accounts", { method: "POST", body: Object.fromEntries(new FormData(elements.accountCreateForm)) });
    elements.accountCreateForm.reset();
    await Promise.all([loadSettings(), loadUserStatus()]);
    toast("Account created");
  } catch (error) { toast(error.message, true); }
  finally { submit.disabled = false; }
});

elements.accountImportFile.addEventListener("change", async () => {
  elements.accountImportError.textContent = "";
  const file = elements.accountImportFile.files[0];
  if (!file) {
    elements.accountImportSummary.textContent = "Choose a CSV or JSON file with up to 200 accounts.";
    return;
  }
  try {
    const accounts = parseAccountImport(await file.text(), file.name);
    const editors = accounts.filter((account) => ["editor", "editor-pro"].includes(String(account.role).toLocaleLowerCase())).length;
    const users = accounts.filter((account) => String(account.role || "user").toLocaleLowerCase() === "user").length;
    const userPros = accounts.filter((account) => String(account.role).toLocaleLowerCase() === "user-pro").length;
    const editorPros = accounts.filter((account) => String(account.role).toLocaleLowerCase() === "editor-pro").length;
    const visitors = accounts.length - editors - users - userPros;
    elements.accountImportSummary.textContent = `Ready to import ${accounts.length} account${accounts.length === 1 ? "" : "s"}: ${editorPros} Editor Pro, ${editors - editorPros} Editor, ${userPros} User Pro, ${users} User, ${visitors} Visitor.`;
  } catch (error) {
    elements.accountImportSummary.textContent = "This file is not ready to import.";
    elements.accountImportError.textContent = error.message;
  }
});

elements.accountImportForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = elements.accountImportForm.querySelector("button[type=submit]");
  submit.disabled = true;
  elements.accountImportError.textContent = "";
  try {
    const file = elements.accountImportFile.files[0];
    if (!file) throw new Error("Choose a CSV or JSON account file.");
    const accounts = parseAccountImport(await file.text(), file.name);
    const result = await api("/api/settings/accounts/import", { method: "POST", body: { accounts } });
    elements.accountImportForm.reset();
    elements.accountImportSummary.textContent = "Choose a CSV or JSON file with up to 200 accounts.";
    await Promise.all([loadSettings(), loadUserStatus()]);
    toast(`Created ${result.created} account${result.created === 1 ? "" : "s"}`);
  } catch (error) {
    elements.accountImportError.textContent = error.message;
    toast(error.message, true);
  } finally { submit.disabled = false; }
});

elements.accountTemplateButton.addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([accountImportCsvTemplate()], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "paperlib-accounts-template.csv";
  link.click();
  URL.revokeObjectURL(url);
});

elements.accountSearch.addEventListener("input", () => {
  state.accountFilters.query = elements.accountSearch.value;
  renderAccountSettings();
});

elements.accountRoleFilter.addEventListener("change", () => {
  state.accountFilters.role = elements.accountRoleFilter.value;
  renderAccountSettings();
});

elements.accountStatusFilter.addEventListener("change", () => {
  state.accountFilters.status = elements.accountStatusFilter.value;
  renderAccountSettings();
});

elements.clearAccountFilters.addEventListener("click", clearAccountFilters);

elements.selectAllAccounts.addEventListener("change", () => {
  const accounts = state.settings?.accounts ?? [];
  const visibleIds = filteredAccounts(accounts).map(({ id }) => id);
  if (elements.selectAllAccounts.checked) {
    visibleIds.forEach((id) => state.selectedAccountIds.add(id));
  } else {
    visibleIds.forEach((id) => state.selectedAccountIds.delete(id));
  }
  renderAccountSettings();
});

elements.clearAccountSelection.addEventListener("click", () => {
  state.selectedAccountIds.clear();
  elements.accountBulkForm.reset();
  elements.accountBulkPassword.hidden = true;
  renderAccountSettings();
});

elements.accountBulkAction.addEventListener("change", () => {
  elements.accountBulkError.textContent = "";
  const needsPassword = elements.accountBulkAction.value === "reset-password";
  elements.accountBulkPassword.hidden = !needsPassword;
  elements.accountBulkPassword.required = needsPassword;
  if (!needsPassword) elements.accountBulkPassword.value = "";
  renderAccountBulkSelection();
});

elements.accountBulkForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const action = elements.accountBulkAction.value;
  const ids = [...state.selectedAccountIds];
  if (!action || !ids.length) return;
  if (action === "delete" && !window.confirm(`Delete ${ids.length} selected account${ids.length === 1 ? "" : "s"}? Their papers remain in the shared library as read-only records.`)) return;
  const submit = elements.accountBulkForm.querySelector("button[type=submit]");
  elements.accountBulkError.textContent = "";
  submit.disabled = true;
  try {
    const result = await api("/api/settings/accounts/bulk", {
      method: "POST",
      body: { ids, action, password: elements.accountBulkPassword.value },
    });
    state.selectedAccountIds.clear();
    elements.accountBulkForm.reset();
    elements.accountBulkPassword.hidden = true;
    await Promise.all([loadSettings(), loadPapers(), loadUserStatus()]);
    const labels = { enable: "Enabled", disable: "Disabled", "reset-password": "Reset passwords for", delete: "Deleted" };
    toast(`${labels[action]} ${result.updated} account${result.updated === 1 ? "" : "s"}`);
  } catch (error) {
    elements.accountBulkError.textContent = error.message;
    toast(error.message, true);
  }
  finally {
    submit.disabled = false;
    renderAccountBulkSelection();
  }
});

elements.newTagButton.addEventListener("click", () => void newTag());
elements.metadataLookupButton.addEventListener("click", lookupPaperMetadata);
elements.paperDuplicatePreflightOpen.addEventListener("click", openPreflightDuplicatePaper);
elements.desktopPaperlibButton.addEventListener("click", () => addPapersToDesktop(papersForDesktopTransfer()));
elements.scrapeLinkButton.addEventListener("click", scrapePaperLink);
elements.layoutSelect.addEventListener("change", () => {
  setMobileNavigation(false);
  const layout = applyLayout(elements.layoutSelect.value);
  try { localStorage.setItem(LAYOUT_STORAGE_KEY, layout); } catch {}
  syncStickyHeaderOffsets();
  toast(layout === "auto" ? "Automatic layout selected" : `${layout[0].toUpperCase()}${layout.slice(1)} layout selected`);
});
elements.themeSelect.addEventListener("change", () => {
  const preference = applyTheme(elements.themeSelect.value);
  try { localStorage.setItem("paperlib-theme", preference); } catch {}
  toast(`${THEMES.find((theme) => theme.value === preference).label} theme selected`);
});
elements.fontSizeRange.addEventListener("input", () => {
  const size = applyFontSize(elements.fontSizeRange.value);
  elements.fontSizeOutput.value = `${size} px`;
  try { localStorage.setItem("paperlib-font-size", String(size)); } catch {}
});
elements.closeCaptureTabAfterSave.addEventListener("change", () => {
  try { localStorage.setItem(CLOSE_CAPTURE_TAB_STORAGE_KEY, String(elements.closeCaptureTabAfterSave.checked)); } catch {}
  toast(elements.closeCaptureTabAfterSave.checked ? "Capture tabs will close after saving" : "Capture tabs will stay open after saving");
});
document.querySelector("#copy-safari-capture").addEventListener("click", async () => {
  const code = safariCaptureBookmarklet(window.location.origin);
  const field = document.querySelector("#safari-capture-code");
  field.value = code;
  field.hidden = false;
  try {
    await copyText(code);
    toast("Safari bookmark code copied");
  } catch {
    field.focus();
    field.select();
    toast("Select and copy the bookmark code below");
  }
});
elements.autoLogoutSelect.addEventListener("change", () => {
  const minutes = normalizedAutoLogoutMinutes(elements.autoLogoutSelect.value);
  elements.autoLogoutSelect.value = String(minutes);
  try { localStorage.setItem("paperlib-auto-logout-minutes", String(minutes)); } catch {}
  lastSessionActivityAt = Date.now();
  saveSessionActivity();
  scheduleAutoLogout();
  toast(`Automatic lock set to ${idleDurationLabel(minutes)}`);
  void syncSessionActivity(true);
});
document.querySelector("#add-paper-button").addEventListener("click", () => openPaperDialog());
elements.githubSearchButton.addEventListener("click", searchGithubForPaper);
document.querySelector("#upload-papers-button").addEventListener("click", () => elements.uploadPapersInput.click());
elements.uploadPapersInput.addEventListener("change", () => uploadPaperFiles(elements.uploadPapersInput.files));
installPdfDrop({
  // The library list only: not over a dialog, the reader or the graph, and not for accounts that cannot upload.
  enabled: () => canUploadPdfs() && !elements.app.hidden && !document.querySelector("dialog[open]") && document.querySelector("#library-list-view").checkVisibility(),
  onFiles: (files) => void uploadPaperFiles(files),
});
document.querySelector("#import-button").addEventListener("click", () => elements.importDialog.showModal());
initializePanelWidths();
initializeSidebarCollapse();
document.querySelector("#pi-insights-shared").addEventListener("change", async (event) => {
  const input = event.target;
  input.disabled = true;
  try {
    const result = await api("/api/settings/pi-insights-policy", { method: "PATCH", body: { enabled: input.checked } });
    state.settings.piInsightsShared = result.enabled;
    input.checked = result.enabled;
    toast(result.enabled ? "Users and User Pro can read all saved Pi insights" : "User Pro AI and User insight access disabled");
  } catch (error) { input.checked = Boolean(state.settings?.piInsightsShared); toast(error.message, true); }
  finally { input.disabled = false; }
});
function loadFulltextSettings() {
  clearTimeout(fulltextSettingsTimer);
  api("/api/index/status").then(({ fulltext }) => renderFulltextSettings(fulltext)).catch((error) => { document.querySelector("#fulltext-settings-counts").textContent = error.message; });
}
function renderFulltextSettings(fulltext) {
  const counts = document.querySelector("#fulltext-settings-counts");
  if (fulltext.status === "off") counts.textContent = "PDF text search is off on this server.";
  else if (fulltext.status === "unavailable") counts.textContent = fulltext.reason;
  else counts.textContent = `${fulltext.indexed} indexed · ${fulltext.noText} without text · ${fulltext.failed} failed · ${fulltext.pending} waiting${fulltext.tooLarge ? ` · ${fulltext.tooLarge} too large` : ""}`;
  document.querySelector("#fulltext-online").checked = fulltext.online !== false;
  document.querySelector("#fulltext-doi").checked = fulltext.doi === true;
  document.querySelector("#fulltext-doi").disabled = fulltext.online === false;
  document.querySelector("#rebuild-fulltext").disabled = fulltext.status === "off";
  clearTimeout(fulltextSettingsTimer);
  // Counts refresh while indexing runs and the panel stays open.
  if (fulltext.status === "indexing") fulltextSettingsTimer = setTimeout(() => { if (elements.settingsDialog.open && state.settingsCategory === "library") loadFulltextSettings(); }, 5000);
}
const onlineSwitch = document.querySelector("#fulltext-online");
const doiSwitch = document.querySelector("#fulltext-doi");
for (const input of [onlineSwitch, doiSwitch]) input.addEventListener("change", async () => {
  onlineSwitch.disabled = doiSwitch.disabled = true;
  try {
    const result = await api("/api/settings/fulltext-online", { method: "PUT", body: { enabled: onlineSwitch.checked, doi: doiSwitch.checked } });
    renderFulltextSettings({ ...result.fulltext, online: result.enabled, doi: result.doi });
    toast(input === doiSwitch ? (result.doi ? "DOI lookup enabled" : "DOI lookup disabled")
      : result.enabled ? "Online PDFs will be indexed" : "Online PDF text removed from search");
  } catch (error) { input.checked = !input.checked; toast(error.message, true); }
  finally { onlineSwitch.disabled = false; doiSwitch.disabled = !onlineSwitch.checked; }
});
document.querySelector("#rebuild-fulltext").addEventListener("click", async (event) => {
  if (!window.confirm("Rebuild the PDF text index? Search inside PDFs is incomplete until it finishes.")) return;
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const result = await api("/api/index/fulltext/rebuild", { method: "POST" });
    renderFulltextSettings({ ...result.fulltext, online: onlineSwitch.checked, doi: doiSwitch.checked });
    toast("Rebuilding the PDF text index");
  } catch (error) { toast(error.message, true); button.disabled = false; }
});
document.querySelector("#pi-usage-badge").addEventListener("click", () => openSettings("pi"));
document.querySelector("#refresh-pi-usage").addEventListener("click", () => loadPersonalPiUsage().catch((error) => toast(error.message, true)));
setInterval(() => { if (!document.hidden && !elements.app.hidden) loadPersonalPiUsage().catch(() => {}); }, 60000);
const agentTokensView = createAgentTokensView({host:document.querySelector("#agent-tokens-settings"),api,isAdmin:()=>role()==="admin"});
const readingSettingsView = createReadingSettingsView({ host: document.querySelector("#reading-settings"), api, toast });
const invitesView = createInvitesView({ host: document.querySelector("#invites-admin"), api, toast });
const aiConnectionView = createAiConnectionView({host:document.querySelector("#ai-connection-settings"),api,isAdmin:()=>role()==="admin",onSaved:()=>loadPersonalPiUsage()});
const writerAgentSettings = createWriterAgentSettings({ host: document.querySelector("#writer-agent-settings"), api, isAdmin: () => role() === "admin" });
const writerTemplatesSettings = createWriterTemplatesSettings({ host: document.querySelector("#writer-templates-settings"), api, isAdmin: () => role() === "admin" });
const piModelChoiceView = createPiModelChoice({ identity: () => state.identity });
const piAllowanceView = createPiAllowanceView({ host: document.querySelector("#pi-allowance-settings"), api, onSaved: () => {
  void loadPiUsageAdmin();
  void loadPersonalPiUsage().catch(() => {});
} });
const llmDefaultView = createLlmDefaultView({
  host: document.querySelector("#llm-admin-default-settings"), api, isAdmin: () => role() === "admin",
  onSaved: () => loadPersonalPiUsage().catch(() => {}), onManage: () => setSettingsCategory("ai"),
});
document.querySelector('#pi-model-choice-settings').append(piModelChoiceView.mount());
elements.settingsDialog.addEventListener("close",()=>{aiConnectionView.reset();llmDefaultView.reset();agentTokensView.reset();readingSettingsView.reset();clearTimeout(fulltextSettingsTimer);});
elements.settingsDialog.addEventListener("cancel",()=>{aiConnectionView.reset();llmDefaultView.reset();});
for (const control of document.querySelectorAll("select[data-dialog-width]")) {
  const dialog = control.closest("dialog");
  const key = `paperlib-dialog-width:${dialog.id}`;
  let storedWidth;
  try { storedWidth = localStorage.getItem(key); } catch { /* Use the default if storage is unavailable. */ }
  control.value = dialog.dataset.width = storedWidth === "narrow" ? "narrow" : "wide";
  control.addEventListener("change", () => {
    dialog.dataset.width = control.value;
    try { localStorage.setItem(key, control.value); } catch { /* The width still applies in this tab. */ }
  });
}
document.querySelector("#settings-button").addEventListener("click", () => openSettings());
for (const button of elements.settingsCategoryButtons) button.addEventListener("click", () => {
  setSettingsCategory(button.dataset.settingsCategory);
  if (state.settingsCategory === "library" && canManagePublicTags()) void tagCurator.load();
});
elements.usersButton.addEventListener("click", () => openUsersPanel());
for (const button of elements.usersCategoryButtons) button.addEventListener("click", () => setUsersCategory(button.dataset.usersCategory));
elements.refreshUsersButton.addEventListener("click", () => Promise.all([loadUserStatus(), loadTagSuggestions(), loadSignupApplications(), loadPiUsageAdmin()]));
document.querySelector("#guide-button").addEventListener("click", () => elements.guideDialog.showModal());
document.querySelector("#close-settings").addEventListener("click", () => { aiConnectionView.reset(); elements.settingsDialog.close(); });
document.querySelector("#close-users").addEventListener("click", () => elements.usersDialog.close());
document.querySelector("#close-guide").addEventListener("click", () => elements.guideDialog.close());
document.querySelector("#close-duplicate").addEventListener("click", () => finishDuplicateChoice());
document.querySelector("#duplicate-cancel").addEventListener("click", () => finishDuplicateChoice());
document.querySelector("#duplicate-create").addEventListener("click", () => finishDuplicateChoice("create"));
document.querySelector("#duplicate-replace").addEventListener("click", () => finishDuplicateChoice("replace"));
elements.duplicateDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  finishDuplicateChoice();
});
elements.duplicateDialog.addEventListener("click", (event) => {
  if (event.target === elements.duplicateDialog) finishDuplicateChoice();
});
elements.guideDialog.addEventListener("click", (event) => {
  if (event.target === elements.guideDialog) elements.guideDialog.close();
});
elements.usersDialog.addEventListener("click", (event) => {
  if (event.target === elements.usersDialog) elements.usersDialog.close();
});
elements.usersDialog.addEventListener("close", () => {
  invitesView.reset();
  clearInterval(userStatusTimer);
  userStatusTimer = null;
});
document.querySelector("#close-lookup").addEventListener("click", () => elements.lookupDialog.close());
document.querySelector("#close-detail").addEventListener("click", () => { state.selectedId = null; render(); });
document.querySelector("#logout-button").addEventListener("click", () => lockLibrary());
document.querySelector("#paper-graph-button").addEventListener("click", () => openPaperConnections({ toggle: true }));
// The library has no separate "intent" buttons: Reading list and Research map are in the sidebar, and search covers
// the text of every paper.

// Batch insights: one explicit, budgeted action; papers with current insights or no readable source are skipped and not charged.
let insightBatch = null;
const dismissedBatchKey = () => `paperlib-dismissed-insight-batch:${state.identity?.accountId}`;
function showInsightBatch(batch) {
  const status = document.querySelector("#bulk-insights-status"), stop = document.querySelector("#bulk-insights-cancel");
  const dismiss = document.querySelector("#bulk-insights-dismiss");
  const needed = batch.items.filter((item) => item.status !== "skipped");
  const done = batch.items.filter((item) => item.status === "done").length;
  document.querySelector("#insight-batch-toolbar").hidden = false;
  status.hidden = false;
  status.textContent = batch.status === "running" ? `Insights: ${done} of ${needed.length} done · In progress` : batch.status === "cancelled" ? `Insights stopped: ${done} of ${needed.length} done` : `Insights: ${done} of ${needed.length} done${batch.items.some((item) => item.status === "failed") ? " · some failed" : ""}`;
  if (batch.model) status.textContent += ` · ${batch.model}`;
  stop.hidden = batch.status !== "running";
  dismiss.hidden = !stop.hidden;
  dismiss.onclick = () => {
    try { sessionStorage.setItem(dismissedBatchKey(), batch.id); } catch {}
    clearInsightBatch();
    renderBulkSelection(filteredPapers());
  };
}
// Signing out forgets the batch display and stops following it; the next account never sees it.
function clearInsightBatch() {
  insightBatch = null;
  document.querySelector("#insight-batch-toolbar").hidden = true;
  document.querySelector("#bulk-insights-status").hidden = true;
  document.querySelector("#bulk-insights-cancel").hidden = true;
  document.querySelector("#bulk-insights-dismiss").hidden = true;
}
function attachInsightBatch(batch) {
  if (insightBatch === batch.id) return;
  showInsightBatch(batch);
  if (batch.status !== "running") return;
  insightBatch = batch.id;
  renderBulkSelection(filteredPapers());
  void followInsightBatch(batch.id);
}
async function restoreInsightBatch() {
  const accountId = state.identity?.accountId;
  if (!accountId || insightBatch) return;
  const { batch } = await api("/api/pi/batches");
  if (!batch || insightBatch || accountId !== state.identity?.accountId || elements.app.hidden) return;
  let dismissed;
  try { dismissed = sessionStorage.getItem(dismissedBatchKey()); } catch {}
  if (batch.status === "running" || batch.id !== dismissed) attachInsightBatch(batch);
}
async function followInsightBatch(id) {
  if (insightBatch !== id) return;
  try {
    const batch = await api("/api/pi/batches/" + id);
    if (insightBatch !== id) return;
    showInsightBatch(batch);
    if (batch.status === "running") { setTimeout(() => void followInsightBatch(id), 800); return; }
    insightBatch = null;
    await loadPapers();
    void loadPersonalPiUsage().catch(() => {});
  } catch (error) {
    if (insightBatch !== id) return;
    clearInsightBatch();
    toast(error.message, true);
  }
  renderBulkSelection(filteredPapers());
}
async function chooseInsightBatch(plan, usage) {
  const dialog = document.querySelector("#bulk-insights-dialog");
  if (dialog.open) return null;
  const form = dialog.querySelector("form");
  const onlyMissing = form.elements.namedItem("onlyMissing");
  const model = form.elements.namedItem("modelChoice");
  const details = dialog.querySelector("#bulk-insights-plan");
  const estimate = dialog.querySelector("#bulk-insights-estimate");
  const generate = form.querySelector('[value="generate"]');
  form.reset();
  model.replaceChildren(new Option(`Admin default${usage.model ? ` · ${usage.model}` : ""}`, "default"));
  for (const choice of usage.modelChoices ?? []) {
    if (choice.available) model.add(new Option(`${choice.name} · ${choice.model}`, choice.id));
  }
  model.disabled = !usage.canChooseModel;
  const personalChoice = piModelChoiceView.value();
  if (!model.disabled && Array.from(model.options).some(option => option.value === personalChoice)) model.value = personalChoice;
  const skipped = plan.current.length + plan.ineligible.length + plan.missing.length;
  let previewRequest = 0;
  const refreshPlan = async () => {
    const request = ++previewRequest;
    const outdated = onlyMissing.checked ? plan.outdated.length : 0;
    const count = plan.needed.length - outdated;
    const papers = `${count} ${count === 1 ? "paper" : "papers"}`;
    const skippedCount = `${skipped + outdated} skipped`;
    details.textContent = `${papers} · ${skippedCount}${count ? " · Checking allowance…" : ""}`;
    const target = model.value === "default" ? usage : usage.modelChoices?.find(choice => choice.id === model.value);
    const average = modelTokenAverage(usage.tokenAverages, target, "summarize");
    estimate.textContent = average
      ? `~${average.averageTokens.toLocaleString()} tokens per paper · ~${(count * average.averageTokens).toLocaleString()} tokens for this batch · ${average.samples} ${average.samples === 1 ? "run" : "runs"}`
      : "No measured Insights runs for this model yet";
    generate.disabled = true;
    if (!count) return;
    try {
      const preview = await api("/api/pi/allowance/preview", { method: "POST", body: { count, modelChoice: model.value } });
      if (request !== previewRequest) return;
      const cost = preview.mode === "tokens"
        ? `${preview.estimate.toLocaleString()} estimated cost units · ${preview.graceRequired.toLocaleString()} from grace`
        : `${preview.count} Pi ${preview.count === 1 ? "request" : "requests"}`;
      details.textContent = `${papers} · ${cost} · ${skippedCount} · ${preview.remaining.toLocaleString()} ${preview.unit} left this week.${preview.fits ? "" : " Insufficient allowance."}`;
      generate.disabled = !preview.fits;
    } catch (error) {
      if (request !== previewRequest) return;
      if (error.status === 404 && plan.mode === undefined) {
        details.textContent = `${papers} · ${count} Pi requests · ${skippedCount} · ${plan.remaining} left this week.`;
        generate.disabled = count > plan.remaining;
      } else details.textContent = `${papers} · ${skippedCount} · ${error.message}`;
    }
  };
  refreshPlan();
  onlyMissing.onchange = refreshPlan;
  model.onchange = refreshPlan;
  dialog.returnValue = "cancel";
  return new Promise(resolve => {
    dialog.addEventListener("close", () => {
      previewRequest++;
      resolve(dialog.returnValue === "generate" ? { onlyMissing: onlyMissing.checked, modelChoice: model.value } : null);
    }, { once: true });
    dialog.showModal();
  });
}
async function generateSelectedInsights() {
  if (insightBatch) return;
  const ids = [...state.selectedIds];
  const accountId = state.identity?.accountId;
  try {
    const [plan, usage] = await Promise.all([
      api("/api/pi/batches/plan?ids=" + ids.map(encodeURIComponent).join(",")),
      api("/api/pi/usage?limit=1"),
    ]);
    if (!Array.isArray(plan.outdated)) throw new Error("Batch options will be available when the server update finishes.");
    if (state.identity?.accountId !== accountId || insightBatch) return;
    const choices = await chooseInsightBatch(plan, usage);
    if (!choices || insightBatch || state.identity?.accountId !== accountId) return;
    const batch = await api("/api/pi/batches", { method: "POST", body: { paperIds: ids, ...choices } });
    if (state.identity?.accountId !== accountId) return;
    attachInsightBatch(batch);
  } catch (error) {
    if (error.status === 409) void restoreInsightBatch().catch(() => {});
    toast(error.message, true);
  }
}
document.querySelector("#bulk-insights-cancel").addEventListener("click", async () => {
  if (!insightBatch) return;
  const stop = document.querySelector("#bulk-insights-cancel");
  stop.disabled = true;
  try {
    await api("/api/pi/batches/" + insightBatch, { method: "DELETE" });
  } catch (error) { toast(error.message, true); }
  finally { stop.disabled = false; }
});
document.querySelector("#research-questions-button").addEventListener("click", () => openPaperConnections({ toggle: false, investigation: true }));
document.querySelector("#research-inbox-button").addEventListener("click", (event) => {
  const list = document.querySelector("#research-inbox-list");
  list.hidden = !list.hidden;
  event.currentTarget.setAttribute("aria-expanded", String(!list.hidden));
  if (!list.hidden) void loadResearchInbox();
});
document.querySelector("#discussion-inbox-button").addEventListener("click", async (event) => {
  const list = document.querySelector("#discussion-inbox-list");
  list.hidden = !list.hidden;
  event.currentTarget.setAttribute("aria-expanded", String(!list.hidden));
  if (list.hidden || !discussionInbox.unread) return;
  try { await api("/api/discussion/inbox/seen", { method: "PUT", body: {} }); discussionInbox.unread = 0; renderDiscussionInbox(); } catch { /* The count stays until the next check. */ }
});
document.querySelectorAll("[data-filter]").forEach((item) => item.addEventListener("click", () => { setFilter(item.dataset.filter); setMobileNavigation(false); }));
document.querySelectorAll("[data-action=new]").forEach((item) => item.addEventListener("click", () => openPaperDialog()));

document.addEventListener("pointerdown", recordSessionActivity, { passive: true });
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) scheduleAutoLogout();
});
document.addEventListener("keydown", (event) => {
  recordSessionActivity();
  if (event.key === "Escape" && aboutView.paperId && !document.querySelector("dialog[open]") && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) { event.preventDefault(); closeAbout(); return; }
  if (event.key === "Escape" && state.selectedId && elements.detailPanel.contains(event.target) && !document.querySelector("dialog[open]")) {
    event.preventDefault(); state.selectedId = null; render(); return;
  }
  if (event.key === "Escape" && readerModule?.isReaderOpen() && !document.querySelector("dialog[open]")) { event.preventDefault(); readerModule.closeReader(); return; }
  if (event.key === "Escape" && graphModule?.isPaperGraphOpen() && !document.querySelector("dialog[open]")) { event.preventDefault(); if (graphModule.canLeavePaperGraph()) graphModule.closePaperGraph(); return; }
  const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);
  if (event.key === "Escape" && state.selectedId && !document.querySelector("dialog[open]")) {
    event.preventDefault();
    state.selectedId = null;
    render();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLocaleLowerCase() === "k" && !elements.app.hidden && canContribute()) {
    event.preventDefault();
    openCommandPalette();
    return;
  }
  if (event.key === "/" && !typing && !elements.app.hidden) {
    event.preventDefault();
    elements.search.focus();
  }
  if (event.key.toLowerCase() === "n" && !typing && !elements.app.hidden && canContribute()) openPaperDialog();
});

try {
  const session = await api("/api/session");
  setIdentity(session.identity, session.capabilities);
  const explore = new URLSearchParams(location.search).get("discover") === "1";
  if (explore && !pendingNextPath && !pendingBrowserCapture && !pendingPaperLink && !pendingReadLink) {
    lastSessionActivityAt = storedSessionActivityAt();
    showDiscovery();
  } else {
    showApp();
  }
  if (elements.discovery.hidden && !followNextPath()) {
    await Promise.all([loadPapers({ retainSelection: false }), loadSettings()]);
    consumePaperLink();
    await consumeBrowserCapture();
  }
} catch {
  showLogin();
  void openInviteSignup();
}

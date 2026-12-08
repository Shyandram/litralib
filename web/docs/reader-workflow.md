# Reader workflow review

## Purpose

Help researchers read a saved paper comfortably, locate the section or term they need, compare available document versions, and return to the library without losing their place. The PDF is the main content; library management and infrequent tools should stay out of the way while reading.

## Existing functions and decisions

| User task | Existing support | Revised behavior |
| --- | --- | --- |
| Open a document | Uploaded paper PDFs, permitted uploaded/generated slides, and allowlisted public online sources | Keep existing source and role checks; switch available documents from More without returning to paper details. |
| Read comfortably | Fit width, fit page, fixed zoom, browser fullscreen | Compact controls and optional Focus reading, which temporarily hides the surrounding library chrome. Slides initially fit the page; papers initially fit the width. |
| Find a passage | PDF text search and match navigation | Find opens a dedicated row only when requested. Ctrl/Command F opens it; Escape dismisses it without leaving the paper. |
| Navigate a paper | Page input, previous/next buttons, embedded outline | Add keyboard page navigation and G for the page input. Narrow contents drawers close after selecting a section, based on actual workspace width. |
| Check references | PDF link annotations and destinations | Preview the linked passage without moving, jump to its exact PDF destination on request, highlight it and return to the prior reading position. Detect ordinary URLs in PDF text. |
| Use paper agents | Essentials, private questions and generated slides | Use the same supported online paper sources as reading; open Paper insights from More without losing the PDF. Existing permissions and quotas apply. |
| Resume reading | Browser-local page and zoom, scoped to account/document/version | Also retain the within-page vertical offset. Restore old saved records compatibly, and offer Start from page 1 under More. |
| Recover from failure | Error text and original-file link, with close/reopen instructions | Show the loading stage and transfer progress; offer Retry and Open original directly in the failure state. Authorization failures retain the explicit error and do not offer a misleading retry. |
| Consult metadata | Desktop details and a paper-details reopening action | Keep the details action available. It preserves the document, page and zoom; focus can be exited to consult details. |
| Return to the library | Close icon, Escape, same-document toggle and list restoration | Preserve these behaviors and restore focus/layout when reading ends, sources switch, or the account signs out. |

## Diagnosis

The previous toolbar always displayed document search and several secondary actions. On a narrow middle column those controls wrapped into multiple rows while the surrounding library sidebars further reduced the available PDF area. Users needed to leave the reader to choose another source. Load errors required reconstructing the reading flow, and page-only restoration could lose a substantial portion of a long page.

The revision separates everyday reading controls from occasional actions. The title/source, close control, page navigation, zoom, Contents, Find, Focus and the annotations button remain easy to reach. More contains document switching, opening the original, full screen, starting over and keyboard help. Annotations use an optional drawer and a text-selection action bar; no automatic model call or separate document backend is added.

## Highlights, comments and page notes

Select readable text within one page, then choose **Highlight** or **Comment** from the floating action bar. Four highlight colors are available. **My highlights and comments** (the pen button) opens the saved list; select a page number to jump back, Edit to change the color/comment, or Delete to remove an annotation after confirmation. Clicking a saved highlight also opens its editor. Cancel never saves a draft. **+ Page note** supports thoughts not tied to a text selection, including image-only/scanned pages. Export downloads this document's annotations as Markdown; it does not modify or embed comments into the PDF.

Approved Admin, Editor, Editor Pro, User and User Pro accounts can annotate documents they may read. Visitors have no annotation UI or API access. Annotations are private to their account in ordinary APIs, including for Admin: normal Admin annotation requests do not expose other users' notes. The admin full-data backup necessarily includes all accounts' annotations. They are plaintext application data on the private server, not end-to-end encrypted. Public paper responses, search and Pi source prompts exclude them. There are no AI calls or quota charges.

Saved records live under each paper's `readerAnnotationsByOwner` field in `web/data/library.json`, written atomically with the existing library queue without rebuilding the public search index. They contain selected text, page, normalized selection rectangles, color, comment, timestamps, source and a document-version key. Coordinates scale with the page. The browser derives the version key from both PDF.js identifiers and the attachment revision (stored name, upload/generation time, size), or the online source URL. Account, paper, source and version scope keep replaced attachments separate even when their PDF identifiers are reused. Old annotations remain in backups, but the reader shows only the current version's records. This key is not a server-certified content hash or proof that a quote occurs in the PDF. Private annotation changes do not change the paper's modification date, original PDF bytes, or insight freshness.

The same authenticated annotation endpoint is used for attached papers, uploaded slides, generated slides and supported online PDFs. Existing source and insight-view policy checks apply. API: `GET/POST /api/papers/:id/annotations?document=pdf|slides|generated-slides|online:official|online:arxiv&fingerprint=...`, and `PATCH/DELETE .../annotations/:annotationId` with the same query. Only the signed-in owner is ever used; ownership cannot be submitted or changed. Updates include the last `updatedAt` and reject stale edits with 409. Limits: 500 annotations per account/paper across versions, 6,000 selected characters, 4,000 comment characters, 100 rectangles, and 60 accepted/attempted mutations per minute. Geometry and restore data are validated, annotation writes drain before backup/restore, and failed persistence rolls back the affected annotation list.

Implementation assumptions: a read-heavy private deployment (assumed 20:1 reads:writes and at most 10 annotation requests/second), shared application storage with isolated per-account records, internal/private research notes, and the project Admin as operator/error-budget owner. This preserves the existing single-server availability and manual-backup model rather than introducing a new infrastructure SLO. Local API targets are p50 <50 ms, p95 <150 ms, p99 <300 ms; operational planning target is 99.5% availability, RPO = the last successful admin backup and RTO = 30 minutes if a valid backup/server is available. These are design targets/assumptions, not measured production service guarantees. No new network dependency or database is added. Unit/API and browser tests cover the actual behavior.

## Boundaries

The browser implementation is `public/reader.js`, `reader-references.js`, `reader.css`, and `reader-state.js`; `app.js` owns library layout and selection. Local PDF.js supplies rendering, text selection, outlines and search. Server paper/attachment/online-PDF authorization, provider allowlists, transfer limits, and private data projection remain in their existing routes. Visitor source selection includes only available paper attachments. Reading state remains local to the current browser and scoped by account, document type and file version; it is not synced or backed up.

Search relies on an existing text layer; no OCR is added. Only embedded PDF outlines are available. Focus is optional and does not change saved sidebar widths or appearance settings. An online download can still fail at its provider; recovery offers another supported source or the original rather than bypassing access controls.

## Verification

`npm test` runs source selection, progress normalization, attachment permissions and the other web regressions. `npm run test:reader-layout` checks online PDFs, uploaded PDFs and slides at seven widths, including sidebar resizing, details reopening, outline/zoom layout and returning to library filters. `npm run test:reader-workflow` exercises failure/retry, focus, source switching, text search, section jumps, keyboard navigation, within-page resume and slide defaults. Both browser commands accept `PLAYWRIGHT_MODULE` and `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`; workflow screenshots can be saved with `READER_SCREENSHOT_DIR`.

`npm run test:reader-links` adds real PDF annotation coverage at desktop and mobile widths: named destinations, selected reference text, exact jumps, return position, embedded and detected external URLs, Escape, insights entry and cleanup. `reader-references.test.mjs` checks coordinate resolution and two-column excerpts. `online-agents.test.mjs` verifies every supported reader provider is eligible, PDF text reaches both Essentials and questions, reader downloads are reused, temporary files are removed, failures never use abstract-only analysis, cancellation is honored and quota accounting is unchanged.

Release verification: 165 automated tests passed. Reader layout passed at seven widths (1440–320 px), reading workflow at four widths (1440, 1024, 390, 320 px), and reference navigation at 1440, 390 and 320 px. The online agent integration used real sandboxed PDF text extraction with a stubbed model, verifying both Essentials and question evidence and shared quota/cache behavior. Versioned public app, reader stylesheet and all reader/agent module dependencies matched local files byte-for-byte.

PDF link alignment: scope `box-sizing: content-box` to PDF.js page elements. The application-wide border-box reset otherwise subtracts the page border from the canvas while text/annotation layers retain the full PDF viewport, displacing link hit areas. Browser link regressions compare annotation rectangles with coordinates on the actual canvas (not just the text layer) and hit-test the painted citation at fit width, fit page, 100%, 150% and 200%, on desktop and mobile.

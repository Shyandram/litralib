# Paper Reader: product direction

## Reviewed references

The user requested a web paper reader first, with Windows/macOS/Linux desktop delivery later, and explicitly allowed a product separate from LitraLib. This prototype therefore has its own page, browser storage and optional annotation service. It reuses vendored PDF.js assets, the existing research retrieval engine and adapted PDF reference navigation, while keeping its own reader UI and private key scope separate from LitraLib's library/account APIs.

| Reference | Evidence actually reviewed | Decision |
| --- | --- | --- |
| Existing LitraLib | Repository `web/docs/reader-workflow.md`; actual baseline library, reading, annotation and focus screens captured in Chromium at 1440/390 px | Keep reading progress, search, outline and private annotation concepts. Remove the surrounding library/tag/metadata columns from the default reading experience. |
| Zotero Reader | Official [toolbar source](https://github.com/zotero/reader/blob/master/src/common/components/toolbar.js) and [sidebar source](https://github.com/zotero/reader/blob/master/src/common/components/sidebar/sidebar.js) | Keep compact page/zoom tools and a distinct contents/annotations workspace. Source confirms sidebar modes and reading/annotation actions; this is not a claim to have run Zotero. |
| Mozilla PDF.js | Official [viewer markup](https://github.com/mozilla/pdf.js/blob/master/web/viewer.html) and the repository's vendored PDF.js viewer | Use actual PDF rendering, text selection, search and embedded destinations. Put frequent page/zoom/find actions in a stable toolbar. |

Zotero, Paperpile and Papers marketing/support websites returned HTTP 403 in the cloud environment. No current screenshot or product-specific visual claim is based on those inaccessible pages. No Zotero UI code or styles were copied. Reference sources were fetched before implementing this independent workspace.

## First version

A calm paper-colored workspace with restrained green actions. Opening a paper is the primary action; the center is the PDF, with contents on the left and notes on the right only when requested. Mobile uses one optional overlay panel at a time. Focus hides the product header and side panels temporarily. Local file bytes never leave the browser; the server serves assets and accepts only optional authenticated annotation JSON, with no PDF upload endpoint.

The first complete task is: open a PDF → find/navigate a passage → highlight or write a note → export notes or reopen and resume. The browser stores file bytes in one IndexedDB store and reading/annotation metadata separately, so saving a page or note does not rewrite the PDF. A SHA-256 content identity reopens the existing record for an identical file. Closing the reader and returning later restores page/zoom and saved notes. Removing a recent paper removes both its file and notes after confirmation.

Browser storage is local to the browser profile and site origin. It is not PDF backup or guaranteed permanent storage. Optional annotation sync uses a private workspace key and stores only annotation snapshots on the server. The welcome screen explains this and offers notes export. Password-protected files currently show an explicit unsupported state. Search needs a PDF text layer; scanned PDFs do not gain OCR. Selection highlights are restricted to one page. PDF annotation export is Markdown, not embedding marks back into PDF bytes. There is no AI requirement or model call.

## Deferred

Document tabs, thumbnails, split/reference panes, OCR, complete bibliography parsing, stylus drawing, dark paper rendering, notes/PDF backup bundles, account-based synchronization and packaged desktop installers need separate product/implementation work. Existing desktop/ is retained as a prior experiment; it is not the entry point for this product.

## Annotation architecture update

The user requested selectable colors, underline and other marking styles, and browser-side PDF loading with server-connected annotations. The selection toolbar now offers six colors and highlight/underline/strike-through. Existing marks can change style in the notes editor; old style-less records default to highlights. Notes show their style/color, and Markdown exports retain both.

PDF bytes remain in the browser's files store. The annotation API receives only a SHA-256 document identity plus bounded, page-normalized marks and text. Sync is opt-in, scoped by a private workspace key, and does not add LitraLib accounts. Another browser must open the identical PDF and supply the same key. A local write queue, debounce, server revisions, explicit conflicts and lost-acknowledgement recovery protect offline and overlapping edits. Only rendered-page overlays are painted; lookup is grouped by page. API validation, independent-browser tests and failure cases are documented in README.md. This is a single-process file-backed prototype, not a distributed collaboration service.

## Research and reference connections

Selected original-paper marks can become question-specific evidence. This adapts the existing LitraLib GraphRAG retrieval engine with server-derived source snapshots, stable finding citations and private key isolation. The working answer and assessments are written by the reader; model generation and migration of account-owned LitraLib workspaces are deferred. Quote, interpretation and assessment remain separate. Source changes are visible and stale evidence is excluded from fresh retrieval.

PDF reference navigation adapts the existing product's actual embedded-destination preview, exact jump and return interaction. The reference panel reads named destinations locally, provides a labeled numbered-reference fallback, and offers direct identifiers plus explicitly requested database metadata. Crossref DOI records and bibliographic search candidates have distinct presentation. PDF bytes stay local; only the chosen citation/DOI is sent for lookup. Desktop and mobile behavior is checked with actual PDF.js rendering; online metadata is injected in tests while this cloud's Crossref network rule awaits application.

## Project-wide evidence workflow

See [PRODUCT.md](../PRODUCT.md) for the entire LitraLib/Paperlib product direction. The reader now has direct selected-text actions, an active-question reading strip, Gather/Assess/Write, and shared current-evidence review logic with the main workbench. These interaction patterns align the products while their authentication and saved investigations remain separate.

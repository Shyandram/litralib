# Paper Reader

The reader is also built into LitraLib Web at `/reader/`, available from **Local PDF reader ↗**. In that mode it uses the signed-in Web account automatically; no separate sync key or service is needed. PDF bytes remain in account-separated browser storage, while annotations and explicitly captured research sync privately and are included in version 2 Web metadata backups. Existing library PDFs continue to use the library viewer.

The standalone instructions below remain supported. Standalone keys, annotations and browser storage are retained separately; they are not silently migrated into a Web account. When running standalone browser tests, set `PLAYWRIGHT_MODULE` to the installed `web/node_modules/playwright/index.mjs` if Playwright is not otherwise resolvable.


An independent browser-based reader for academic papers. PDF loading/rendering stays in the browser. Optional server sync transfers annotations, never the PDF file. The app reuses the repository's PDF.js distribution and needs no LitraLib accounts, database, Realm or Electron.

```sh
npm --prefix reader start
```

The Node server defaults to loopback port 3212; `HOST` and `PORT` are configurable. Use HTTPS for remote hosting (localhost also works). The browser uses SHA-256 to identify the exact file and IndexedDB to keep files separate from notes and progress. Saving a mark does not rewrite or upload the PDF.

Open/drop a PDF up to 64 MB. The reader includes contents, search, page/zoom navigation, focus mode, highlights, underlines, strike-through marks, passage comments, page notes and Markdown export. Select text, choose a style and one of six colors, then apply the mark or add a comment. Edit existing marks from Notes to change style/color. Older highlights without a style field remain compatible.

Recently read documents and local annotations survive reload in the same browser profile and origin. Browser storage can be cleared or evicted; export important notes. Original PDFs are never modified. The first app load needs its assets; an offline service worker and OCR/password unlocking are not included.

## Annotation sync

Sync is off by default. Open **Annotation sync → Enable sync** to create a private workspace, then **Download key**. On a second browser, open the same PDF, enter that key and enable sync. PDFs must still be available on each device. Selected text and note content *are* sent to the server when sync is enabled; this is explained before enabling it.

The 43-character key is a bearer credential, not a password/account login. Anyone holding it can read and change that workspace's annotations. It is retained in the browser's local storage and can be downloaded by the user; it is not logged or stored as plaintext on the server. Keep the key private. There is no key-recovery service or end-to-end encryption. Disconnecting stops sync but does not delete server records. Removing a recent PDF removes its browser copy only, so opening it again with the same key can retrieve its synced marks.

Annotation changes are saved locally first, debounced, and sent as bounded JSON snapshots. Geometry uses page-normalized rectangles, so marks scale with the PDF. Reading position remains browser-local and does not trigger sync writes. Rendered-page overlays are indexed by page; pages rendered later receive their marks on demand. File bytes are stored separately from lightweight metadata.

Offline or failed requests retain a pending local version; reconnection, opening the paper, explicit Sync now, or the periodic visible-document check retries. The API uses revisions to reject stale writes. Conflicts keep the browser version until the user explicitly chooses the server or browser copy. The previous browser annotations are retained in the local record's `sync.backup` after resolving a conflict. An acknowledged or subsequently verified identical server snapshot clears pending state without rewriting it. Local edits made while a request is in flight remain pending for the next update.

The annotation service exposes `GET/PUT /api/annotations/:sha256`, authenticated by the sync key. PUT accepts exactly `{revision, annotations}`. It rejects PDF/file fields, invalid geometry/styles, duplicate IDs, oversized requests and cross-origin mutations. Limits: 500 annotations per paper, 100 rectangles per mark, 6,000 selected characters, 4,000 note characters, a 2 MiB request body and 60 writes per minute per client IP. The first reached limit applies.

Server data defaults to ignored `reader/data.local/`, outside the public asset root. Set `PAPER_READER_DATA_DIR` to a persistent private directory/volume and back it up for a real deployment. Each workspace is namespaced by the hash of its key; atomic revision-checked JSON writes are serialized in a single Node process. Multiple independent server processes sharing that directory are not supported. A file hash identifies identical bytes, not the same title or another PDF revision; a replaced file starts a separate annotation document.

Static-only deployment still supports browser-local reading. Sync requires routing the same-origin `/api/` endpoints to this Node service. Serve `reader/public` and mount `web/public/vendor/pdfjs-6.4.299` at `/vendor/` and the fixed `web/public/evidence-review.js` / `evidence-review.css` assets at `/shared/`, retaining the vendor license. No remote deployment is created by the start command; this cloud onboarding UI does not expose loopback previews.

## Research from selected passages

Enable annotation sync, select a passage, and choose **Add to question**. This saves a normal mark and opens the question; **Notes → Use as evidence** also remains available. Create or choose a research question, optionally add shared concepts, and **Capture as evidence**. The server reads the synced mark itself; the capture request cannot submit a replacement quote. Only explicitly captured text marks enter retrieval. Page notes, private interpretations, unselected marks and full PDF text are excluded.

Research separates **Gather / Assess / Write** into keyboard-accessible steps. The active question appears while reading, and the last question ID is restored only if it belongs to the connected key. **Evidence check** counts current assessments, links to focused filters, and suggests the next review action. Filters retain drafts. Assessment counts are not confidence scores.

**Find relevant passages** reuses LitraLib's existing GraphRAG BM25 and two-hop concept retrieval engine across the question's selected papers. Shared concepts are user-supplied links, not inferred claims. Every captured passage starts as Unresolved; assess support/challenge/context and write your interpretation separately. This version saves a working answer and next steps, with stable evidence citations and Markdown brief export. It does not generate AI answers, call a model or import account-owned LitraLib research workspaces. The independent reader uses the annotation key as its private research scope.

Choose **Cite in answer** to insert a stable source citation. Source buttons below the answer and on evidence/results reopen the correct browser-stored PDF and show the marked passage. On another device, open the identical original file first. A replaced PDF has a different hash. Captured quotes are immutable snapshots: changed or deleted marks remain visible as outdated/missing sources and are excluded from subsequent retrieval. Use **Refresh sources** to see changes, or capture the updated mark as new evidence. Question writes check revisions; rejected stale saves keep your draft visible. Closing or switching with an unsaved draft asks before discarding it.

Private endpoints: `GET/POST /api/research/workspaces`, `GET/PATCH/DELETE /api/research/workspaces/:id`, `POST /api/research/workspaces/:id/evidence`, `GET /api/research/workspaces/:id/export`, and `POST /api/research/retrieve`. The same bearer key and same-origin mutation rules apply. Research JSON lives under the key-hashed private `research/` folder. Limits are 30 questions per key, 80 captured passages from 12 PDFs per question, 8 shared concepts per passage, an 8,000-character working answer and 120 research mutations/retrievals per minute per client IP. Atomic revision checks serialize research writes in this single Node process.

## PDF references and online records

Click an embedded internal PDF link to preview its destination text, **Go to reference**, and **Back to reading**. The reader uses the PDF's actual destination, including position within the page. **Find online** opens the reference panel with that excerpt. Existing external publisher links still open in a new tab.

Select text and choose **Look up citation** to use it without adding a mark or making an automatic network request. Open **References → Read PDF references** to inspect up to 100 usable citation/bibliography destinations locally. When the PDF cannot enumerate named destinations, embedded citation links in the first 200 pages are inspected instead. If no destinations are usable, the reader looks for possible numbered references in the final five pages; these are explicitly labeled as candidates. Author-year references without links, malformed PDFs and scanned bibliographies may require pasting/selecting a citation. No OCR or complete automatic bibliography parsing is claimed.

DOI, arXiv and PMID identifiers get direct links. Crossref, Semantic Scholar and Google Scholar search links are also available. **Check Crossref** requests metadata through `POST /api/references/lookup`: only the chosen DOI or citation text is sent, never PDF bytes or annotations. Lookup is explicit, not triggered by opening a paper, previewing a link or scanning references. A DOI record is labeled separately from title/citation search candidates; check title, authors and year before relying on a candidate. The server uses only fixed Crossref HTTPS endpoints, allows no user-supplied URL, limits requests to 30/minute/IP, and caches at most 128 responses for 15 minutes. It needs no API key.

The server needs outbound HTTPS access to `api.crossref.org`. On the current self-hosted host, a live lookup through the reader API returned HTTP 200 and the exact DOI record for `10.1038/nature14539` on 2026-10-19. An earlier cloud environment returned proxy HTTP 403, so connectivity must still be checked on each deployment. If lookup fails, direct identifier and database search links remain available in the user's browser.

## Verification

```sh
npm --prefix reader test
PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs \
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium \
npm --prefix reader run test:browser
# Use the same browser overrides for synchronization checks:
npm --prefix reader run test:sync
# Same overrides for research and reference flows:
npm --prefix reader run test:research
```

Server tests cover static assets, traversal/upload rejection, workspace isolation, mark validation, restart persistence and stale/concurrent updates. The normal browser test runs desktop/mobile reading, marks, notes, export, reload/resume, quota-failure recovery and zero uploads with sync off. Sync browser tests cover mark styles/colors, two independent browser profiles opening the same PDF, annotation-only request bodies, offline retry, explicit conflict resolution, edits during an in-flight write and a committed write whose reply was lost. Research server tests cover selected-source provenance, private scope, graph retrieval, freshness, stable citations, stale saves and restart persistence. Reference tests cover identifier parsing, fixed database endpoints and exact/candidate distinction. The research browser suite runs desktop/mobile capture, cross-paper retrieval, clickable answer citations, saved assessments, unsaved guards, PDF preview/jump/back and explicit Crossref lookup using an injected metadata response. `READER_SCREENSHOT_DIR` optionally captures the normal reader test. See [PRODUCT.md](PRODUCT.md) for reviewed product references and design decisions.

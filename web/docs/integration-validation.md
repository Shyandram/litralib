# Integrated reader and research validation

Validated on the self-hosted host on 2026-10-19, after fast-forwarding `feat/private-web` to `da316cde` and restoring the existing local sidebar, discussion and reader work.

## Integration

Both merge conflicts were asset-version conflicts in `app.js` and `index.html`. The resolved entry points load the new research page and evidence-review assets together with the local sidebar/discussion modules. Fresh application, reader and design cache versions expose the combined implementation to returning browsers. Original icon concepts and the selected production master are retained in `litralib-icon-concepts/`.

## Automated checks

- Web: `npm --prefix web test` — 218 tests passed.
- Reader/desktop servers: `node --test reader/tests/*.test.mjs desktop/tests/*.test.mjs` — 9 tests passed.
- Research Chromium suites: `browser-research-map`, `browser-research-analysis`, `browser-research-graphrag`, `browser-research-mobile`, `browser-research-workbench` — all passed, including phone layouts down to 320px.
- Reader Chromium suites: standalone reading, annotation sync and research/reference workflows; desktop local-library reading; web reader layout, workflow, links and annotations — all passed.
- Local feature Chromium suites: community discussion and sidebar collapse — both passed. `npm --prefix web run test:sidebar-collapse` is now available.
- All 15 browser suites used isolated fixture data. They cover editing and layout, retrieval/capture/citations, review acceptance and staleness, persistence, cross-account boundaries, offline sync/conflicts, PDF continuity, mobile interaction and session cleanup.
- Synthetic GraphRAG evaluation retained precision@3 and recall@10 of 1.0 over its three small fixture queries; this is regression evidence, not a production retrieval benchmark.

## Live checks

- Pi isolation reports Landlock ABI 8. One real API review of a synthetic two-node map completed using the normal isolated worker and existing configured model. It identified the unsupported universal conclusion, reported one concern and returned three validated recommendations. A temporary library held the map and its one usage receipt; no production research content was sent.
- Reader `POST /api/references/lookup` returned HTTP 200 and an exact Crossref DOI record for `10.1038/nature14539` (Deep learning).
- The existing Web service was restarted after a private metadata backup and a check for pending Pi jobs (zero). Library, settings and assistant JSON hashes matched their backups exactly after restart.
- The live service serves the research page, analysis module and local sidebar/discussion modules with HTTP 200. Unauthenticated workspace/analysis API requests return HTTP 401.

## Limits

The real Pi check confirms one successful structured review, not broad reasoning quality. Chromium validation does not cover physical phones, Safari or Firefox. The desktop local service and reader passed browser tests; the native Electron window/installer was not run because its Electron dependency is not installed on this host. The standalone reader retains its documented separate start command and private key scope; it is not silently merged into account-owned Web research.

## Candidate-panel and documentation update

The follow-up canvas change removes all transient candidates from the map model, including the node picker and automatic layout. The Candidates count button opens a bounded filterable panel; only explicit capture inserts evidence into the draft. The canvas browser suite now stresses 120 candidates at four viewport sizes, checks source links, mobile list-position recovery, reopening, duplicate protection, modal shortcut isolation and candidate cleanup. A model regression checks that even 300 retrieval candidates cannot alter graph nodes/edges. The root and Web README now explain current entry points, storage, deployment and the difference between the primary canvas and advanced comparison workbench. Detailed server contracts remain in `server-reference.md`.

## Glass styling follow-up

The neutral glass layer covers navigation, reader headers and floating tools while passage previews/PDFs remain solid. A dedicated browser suite checks six light/dark and 1440/390/320px combinations, real preference emulation for three solid fallbacks, evidence capture/save, runtime errors and conservative token contrast. Minimum checked ratios are 4.5876:1 in light mode and 4.8188:1 in dark mode. The [design assessment](glass-design.md) records the fit decision and remaining physical-device/performance limits.

Final checks after the menu correction: all 218 Web unit/API tests passed, along with the glass suite (six theme/size combinations) and the canvas, Pi-review, settings-layout, sidebar-collapse and reader-layout browser suites. The live service returns 200 for the current entry pages, glass stylesheet and candidate module.

## Glass login follow-up

The login page now uses the shared glass card and a continuous neutral background, compact phone spacing, a direct Sign in action, explicit passwordless-Visitor guidance and opaque error feedback. All 218 Web unit/API tests passed. The expanded glass suite passed six theme/size cases (1440/390/320px, light/dark) using actual invalid-password recovery, valid sign-in through Enter, registration entry, reduced-transparency fallback and reduced-height/enlarged-text checks. Login token contrast retained the same conservative minimum ratios as the shared glass surfaces. No authentication handler or permissions changed.

## Research navigation and interaction refinement

The explicit ← Library link now has a touch-size target and an end-to-end unsaved-leave cancellation/return check. Phones use Map / Node details instead of the small split editor. Selected-node evidence/connection actions precede the fields; Add node opens a type picker, and mobile Pi review and connection forms remain in More. Tablet header wrapping prevents overlapping controls. Rounded controls/panels retain semantic graph shapes and source labels.

Validation passed: 218 Web unit/API tests; canvas browser workflow at 1440/768/390/320px; Pi-review workflow at four sizes; six light/dark glass/login/source-capture cases. Phone assertions check usable detail-pane height and that Find related evidence is visible immediately. Real library navigation, cancel/confirm of leaving an unsaved draft, 120-candidate review, capture/citations, layout/undo, export and private cleanup remain covered. This is task-based Chromium/visual inspection, not a moderated user study or physical-device test.

## Paper relationships and Admin AI connection — October 19, 2026

Research and Paper connections now share paired insight excerpts, field labels, shared terms and source actions. Research computes related-paper suggestions on demand; optional dashed, undirected links are limited to eight papers already in the map. Browser checks verify actual edge styles, source pairs, retry/navigation races, no implicit model calls and saves without derived links or evidence. The existing graph retrieval synthetic evaluation remains precision@3 0.444 direct / 1.000 graph and recall@10 0.389 / 1.000 on its three small fixture questions; this is not a production relevance benchmark.

Admin has a separate Settings → AI connection screen for the existing Pi account login or an OpenAI/Anthropic/Google API key and installed-SDK model. Tests cover private atomic credential persistence, restart, input validation, redacted HTTP responses, non-Admin denial, busy-task conflicts, selected-model receipts and the production sandbox worker path with a fake SDK. The installed SDK's local catalog was also read successfully without credentials or model calls. No live API key was supplied or paid model request made.

Validation passes 221/221 web tests, the new relationship and AI-connection browsers at 1440/768/390/320px, existing Paper connections at 1440/1024/768/390/320px, Research canvas at four sizes, settings at five sizes with non-Admin roles, and light/dark glass/login/reading flows at 1440/390/320px. Documentation and responsive screenshots were reviewed.

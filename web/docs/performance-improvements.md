# Responsiveness and presentation — 6 November 2026

This pass targets measured browser work in the library, repeated asset transfers across website pages, and brief, accessible UI transitions. The neutral slate theme remains in place.

## Changes

- **Render the initial 100 papers.** Larger results offer **Show next 100 papers** with a shown/total count. Search, sorting, filters, export and bulk selection continue to use the complete in-memory collection. The selection control explains that it includes matching rows not yet shown. Deep links and Locate paper reveal the required batch automatically.
- **Reuse the search index already in the application.** Compile each query once and score the original paper objects, allowing the existing WeakMap of normalized fields to work. Previously, copying every paper before each match discarded that cache. Only tag sorting needs enriched copies.
- **Keep unchanged panels intact during search.** Metadata and PDF-text updates refresh results without rebuilding navigation, comments, insights and the details panel. Selecting a paper updates row selection and details without rebuilding the table.
- **Revalidate static files.** Scripts, styles, HTML and reader assets now return ETags. An unchanged conditional GET returns HTTP 304 with no body; HEAD does not stream the file. Updated files get a different validator. Private API responses remain `no-store`, and reader authorization is checked before conditional responses.
- **Subtle presentation transitions.** Dialogs and menus enter in 120–140 ms; buttons change color and borders without shifting position. These transitions only run when reduced motion is not requested. Locate paper also respects reduced motion. Rows are not animated on every search.

## Before/after measurement

The same local Chromium fixture contained 1,000 synthetic papers with title, author, tags and repeated abstract text. Five queries matched the collection while a paper's details were open. Each sample measures the synchronous input handler and two animation frames; it is an approximate browser responsiveness measurement, not a production INP metric. No live provider or model was called.

| Metric | Before | After |
| --- | ---: | ---: |
| Initial paper rows in DOM | 1,000 | 100 |
| DOM elements after the search sequence | 29,865 | 4,668 |
| Search input handler, five-query range | 62–157 ms | 5–29 ms |
| Search to next painted-frame opportunity, range | 193–255 ms | 30–44 ms |
| Median search/frame sample | 232 ms | 32 ms |
| Repeated detail requests during those searches | 15 | 0 |
| Initial library-ready time, single sample | 381 ms | 357 ms |

The median search/frame sample fell about 86% in this fixture. Initial startup showed a much smaller change; this work is not a claim of a universal website speedup. Hardware, collection content, network latency and concurrent work affect timings. Timing thresholds are deliberately not CI gates; the regression test checks bounded DOM size, correct results and eliminated redundant requests instead.

The later regression fixture adds unique synthetic DOIs to test lookup beyond the initial batch. Its timings remain comparable, but the table above uses the preserved original before/after pair.

## Validation

- **375 unit/integration tests passed**, including conditional static requests, changed-file invalidation, HEAD, API no-store behavior and protected reader access.
- **Seven browser suites passed:** performance, library full-text, library polish, usability workflows, paper graph, sidebar collapse and research UX.
- Large-library checks cover loading another batch, searching outside rendered rows, selecting all 1,000 matches, resetting pagination after query changes and revealing a late paper through a deep link.
- Existing browser coverage checks desktop/mobile layouts, keyboard reading, button contrast, account isolation, examples, research recovery, reader handoff and graph navigation.
- Used Node 22.23.2 and the locally installed Chromium 1243 executable. The exact pinned Chromium build, other browser engines, production traffic and native/container deployment were not exercised.

Run from the repository root:

```sh
npm --prefix web run test:performance
node --test web/tests/*.test.mjs reader/tests/*.test.mjs desktop/tests/*.test.mjs
```

`PERFORMANCE_REPORT=/tmp/performance.json` writes the measurements. Use `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` if the installed browser differs from Playwright's default. CI includes the performance workflow test.

## Remaining limits

The client still downloads the complete permitted library, and JSON persistence still serializes whole-library mutations. Progressive rendering reduces initial DOM work; it is not server-side pagination or a database migration. Repeatedly loading all batches, or revealing a paper far down a very large list, can still produce a large DOM. Shared-tag membership scans and derived sorting may become significant at larger scales. Measure those workloads before adding more caching or changing storage.

The previously documented settings-write, backup-boundary and legacy Electron risks are not addressed by this performance pass. No deployment or live-data mutation was performed.

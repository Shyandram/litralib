# Library, research maps and connections — evaluation, 6 November 2026

The three requested workflows are implemented and pass the automated acceptance tasks below. The changes give the existing Web workspace a clearer path from finding a paper to inspecting a relationship and building a source-backed answer. They preserve account permissions and keep AI work explicit.

## What changed

| Workflow | Previously | Now |
| --- | --- | --- |
| Library | Unlabeled desktop add icon; typing a query could launch online lookup | Labeled **Add paper**, clearer navigation groups, local search until **Search online** is chosen, and useful empty-result recovery |
| Research map | Nine initial node types with little workflow guidance | **Ask a question → Find evidence → Write an answer**, four common types, advanced types under **More types**, and two editable examples |
| Connections | Explanations and excerpts behind successive disclosures; no direct pair handoff | A specific starting paper, plain-language reasons on each result, a paired excerpt preview after one disclosure, and **Use both in research** |
| Interrupted work | Unsaved map lived only in memory | Same-tab, account-scoped recovery; explicit restore/discard/download; newer saved revisions cannot be overwritten by an older recovery draft |
| Small screens | Library add/search controls occupied the connections screen; short map screens hid the welcome actions below controls | Focused connections toolbar and a short-screen welcome with reachable actions; advanced controls return when the map has content |

The visual changes reuse the existing light/dark theme, typography, control styles and native dialogs. The connection graph, scoring controls and advanced investigation remain available in Options. Similarity is explicitly described as text/topic overlap: it is not a citation, agreement, or a verified finding.

## Try the workflows

**Library:** search for a title, author, tag or DOI. Choose a paper to open its details and read it. If no paper matches, choose **Clear search and filters** to recover or **Search online** to request external metadata. Typing and Enter do not start online lookup.

**Connections:** open a paper's **Related papers**, or use **Paper connections** in the sidebar. Choose the starting paper, open a result, and read the quick comparison. **Inspect all matching excerpts and sources** exposes the complete saved text and source links. **Open paper** returns to the library; **Explore from here** changes the starting paper; **Use both in research** opens an unsaved map containing that pair.

**Research:** use **Start a research map**, then **Ask a question**. Write a specific question and choose **Find evidence**. Inspect a candidate's passage and source before choosing **Keep as evidence**. Assess it as supporting, challenging, context or unresolved; write your own interpretation separately. Use **Write an answer** and cite the kept passages. **Save** or Ctrl/Command S persists your private map.

**Examples:** open **Examples & help** or **Try an example**. **Compare two explanations** gives an urban-cooling question, two illustrative hypotheses, an unfinished answer and a next check. **Plan a research test** gives a fictional observation, a retrieval question, a planned experiment and an answer explicitly stating that the test has not run. Both are editable, unsaved, and contain no paper IDs, captured evidence or AI-generated results. Add real library sources before drawing conclusions.

**Recovery:** reload a tab containing an unsaved edit, then choose **Restore draft**. Saving clears that recovery entry. If the server map has changed, download the draft for reconciliation instead of overwriting the saved version. Recovery is per account and tab, expires after seven days, and depends on available browser session storage; use Save for durable storage. Protected excerpts are not cached in recovery. Their references are rechecked against current sources and permissions, and changed, missing or restricted evidence is labeled accordingly.

## Evaluation evidence

Baseline: 362 unit/integration tests passed before changes. Final: **374/374 passed**, with no failures or skips, using Node 22.23.2. The new regressions cover valid examples, recovery evidence permissions/version changes, DNS pinning/rebinding, metadata deadlines and size limits, rejected account edits, 101 public tags/starrers, PDF suffix ranges and awaited indexing shutdown.

Eight browser suites passed:

| Suite | Tested widths | Evidence |
| --- | --- | --- |
| `browser-usability-workflows.mjs` | 1440, 390, 320 | Explicit online lookup using fixtures; clear empty results; connection reasons/preview; exact two-paper handoff; both examples; guided real-source capture; save/reload; recovery; revision conflict; account isolation; zero Pi usage |
| `browser-research-ux.mjs` | 1440, 1024, 768, 390, 320 | Login/error layout, welcome, editing, keyboard Save, menus, focus navigation, reload; light/dark modes |
| `browser-research-map.mjs` | 1440, 768, 390, 320 | Node creation/drag, retrieval/capture, assessments/citations, persistence/export, conflicting drafts, session cleanup and visitor denial |
| `browser-research-actions.mjs` | 1440, 390, 320 | Context actions, delete/confirmation/cancel, citation/source preservation, save/reload and Escape |
| `browser-paper-graph.mjs` | 1440, 1024, 768, 390, 320 | Ranking, limits, search, navigation history, graph views, isolated papers, layout and return to the library |
| `browser-paper-relations.mjs` | 1440, 768, 390, 320 | Paired sources, topic fallback, stale/restricted insights, safe titles, optional graph links, retry and stale responses |
| `browser-account-reader.mjs` | 1440, 390 | PDF rendering, synced annotation state, reload and account isolation |
| `browser-library-fulltext.mjs` | Desktop | PDF text hits/snippets, reader handoff, filters, empty results, online PDF indexing and permissions |

Screenshots from the usability suite were visually inspected in desktop light mode and mobile light/dark modes, including 320×568. That inspection found and corrected an oversized Add paper label and short-screen crowding. Functional layout checks include horizontal overflow and reachable controls. This is developer evaluation with synthetic fixtures, not a human usability study, accessibility certification or measured satisfaction improvement.

CI now includes the new usability suite, connections suite and full-text workflow. Reproduce from the repository root:

```sh
node --test web/tests/*.test.mjs reader/tests/*.test.mjs desktop/tests/*.test.mjs
npm --prefix web run test:usability
npm --prefix web run test:research-ux
npm --prefix web run test:research-map
npm --prefix web run test:research-actions
npm --prefix web run test:paper-graph
npm --prefix web run test:paper-relations
npm --prefix web run test:account-reader
npm --prefix web run test:library-fulltext
```

Set `USABILITY_SCREENSHOTS=/tmp/litralib-usability` to capture screenshots. Local checks used the installed Chromium 1243 binary through `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`; Playwright's expected 1248 headless shell was unavailable. CI installs its matching browser. Exact pinned-browser CI execution, container builds, native desktop execution, live providers and paid AI calls were not exercised here.

## Correctness fixes and remaining work

Fixed alongside the interface changes:

- Public metadata fetching now validates and pins the socket address, rejects private/mapped IPv6 addresses, checks redirects, and retains one deadline through DNS, headers and body reads. Unused/oversized bodies are cancelled.
- An invalid account edit no longer publishes a role, name or other partial field change before validation completes.
- Whole-library public tags, tag renames and per-account stars no longer inherit the 100-item per-paper cap.
- Local PDFs use the existing correct range parser, including suffix ranges and HTTP 416 responses.
- Application shutdown waits for in-flight full-text indexing and database closure.

The initial project scan also found issues outside the completed workflow changes. They remain explicit follow-up work:

1. **High priority: failed-write consistency.** Settings mutators still publish changes before persistence completes. Validation failure is fixed, but a filesystem failure can still leave changed settings in memory. Introduce serialized transactions across settings/account/research writers, and exercise concurrent failure/restart cases. Token/proposal stores need the same review.
2. **Backup boundary consistency.** Account and other aggregate write limits do not consistently match restore limits; large exports can exceed the restore request cap. Align limits and verify export/restore at boundaries. Multi-file restore also needs crash-recovery evaluation.
3. **Legacy desktop isolation.** The original `app/` Electron application has weaker WebSocket/renderer isolation than the newer `desktop/` wrapper. It was reviewed statically, not hardened or validated for shipping in this change.
4. **Capacity and real-user evaluation.** Benchmark large libraries/concurrent reader requests and run a small participant study using the library, connections, evidence and recovery tasks above. Record task success, time, errors and participant feedback before claiming improved usability quantitatively.

These known limitations mean the result is a tested workflow improvement, not a blanket production-readiness guarantee. No deployment, production data mutation or paid model request was performed.

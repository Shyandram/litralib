# Paper connections: product survey and implementation

Surveyed October 17, 2026. This is an assessment of official product documentation and the local implementation, not a hands-on comparative usability study. Product features below describe the current documentation; older documentation dates are retained rather than presented as new releases.

## Product evidence

| Product / evidence | Relevant pattern | Application to LitraLib |
| --- | --- | --- |
| [ResearchRabbit, July 9, 2026 release](https://www.researchrabbit.ai/releases/major-release-2026-07-09-2) | Seed-relative ranking; default 20 mapped results with 10/20/40 controls; a reading list preserves discoveries during exploration. | Start from a known paper, bound the display, allow pivots and Back. Existing library papers already provide a saved collection. |
| [ResearchRabbit algorithm guide, November 19, 2025](https://learn.researchrabbit.ai/en/articles/12875619-what-s-behind-researchrabbit-s-search-algorithm) | Candidate selection and ranking are distinct stages; citations, references, authors and sometimes semantic similarity supply different connections. | Separate complete candidate memberships from sparse drawing edges. Make the evidence source visible. |
| [Connected Papers: how it works](https://www.connectedpapers.com/about) | A few dozen origin-related papers form a similarity map based on co-citation and bibliographic coupling; the map is explicitly distinct from a citation tree. | Keep the starting point obvious, limit visual clutter, state what a connection actually means. |
| [Litmaps search algorithms, December 9, 2024](https://docs.litmaps.com/en/articles/9029858-search-algorithms-in-litmaps) | Shared citations/references, common authors and similar text are separate discovery algorithms. | Evidence controls should change both the matching candidates and their ranking. Different relationship types should retain their provenance. |
| [Litmaps Monitor, February 26, 2025](https://docs.litmaps.com/en/articles/9126249-monitor-get-alerts-for-important-research) | Saved searches can be monitored for relevant new research. | Useful future direction after saved connection searches and external discovery have a defined data model. |
| [Inciteful Academic documentation](https://incitefulmed.com/academic/help/) | Paper Discovery separates similar/important work; Literature Connector explores paths between two starting papers. The former inciteful.xyz site redirects to IncitefulMed Academic. | Preserve the distinction between local topic similarity, citation importance and a path between papers. A future connector needs explicit path semantics. |

## Diagnosis of the previous implementation

The feature boundary is `public/paper-graph-model.js`, `public/paper-graph.js`, and `public/paper-graph.css`. Its consumers are the authenticated `/api/graph` route, library navigation and middle-workspace mounting in `app.js`, the asset references in `index.html`, and the graph tests. Cytoscape is a locally hosted, lazily imported renderer. Topic evidence depends on the normal paper presenter, visible shared tags and `canReadPi`; it has no model-service or credential dependency.

Confirmed issues:

1. **Discovery depended on drawing limits (medium risk).** The server sampled broad topics and capped every node at eight links; filtering then removed existing edges without rebuilding them. Two papers in a narrower scope could share a topic yet have no edge. Mind maps and inspector results inherited that missing information.
2. **Broad tags dominated explanations (medium risk).** Every tag contributed the same fixed weight. A general library organization tag had the same contribution as a specific research topic. Evidence filtering removed reasons without recalculating scores.
3. **The initial view required graph interpretation (low risk).** A whole-library force layout opened without a useful selected-paper result list. Search could remove the starting paper. Redrawing randomized positions. Titles were truncated even in the inspector.
4. **The node cap could hide the selected paper (medium risk).** Only the first 600 input records were considered, regardless of the paper from which exploration began.
5. **Mobile entry was awkward (low risk).** Open paper details covered the navigation toggle. A direct paper-details action was needed.

## Implemented decisions

After density feedback, the default is a compact list of ten ranked matches. Each row initially shows its title, year and one topic hint; expanding it reveals the full title, authors, reasons and actions. Only one row stays open. Show more exposes additional results, and the inspector opens only on request in visual views. Secondary view/evidence/scope/sort controls, Refresh and explanatory text live under Options. It retains 10/20/40 limits, relevance/newest order, paper/topic pivots, Back and search that preserves the starting point. A direct Related papers action works from mobile details. Local network and mind-map views show bounded neighborhoods; library overview remains optional. Stable concentric placement highlights the network seed. Keyboard-accessible selection and theme updates remain supported.

Focused candidates come from all returned topic memberships, independent of sparse overview edges. Scope/evidence filters rebuild overview relationships when needed. Topic weights discount frequent memberships; weighted overlap over the topic union ranks matches and discourages papers with many unrelated tags from dominating. Every edge retains its actual reasons. This is a transparent heuristic; no relevance-quality benchmark or semantic equivalence is claimed.

The API can prioritize a requested seed and its strongest matches before applying the 600-node cap. Larger libraries remain bounded, and the UI discloses incomplete coverage. It still returns only normal account-visible metadata and permitted saved keywords. No external discovery, new paid service, model call or database migration is introduced.

## Follow-up priorities

1. **Verified citation/reference connections.** Reuse existing metadata providers only after specifying identifier resolution, provider coverage, pagination, caching, rate limits and source/timestamp provenance. Distinguish a direct citation from bibliographic coupling and topic similarity. Evaluate against known paper pairs before enabling it by default.
2. **Multiple seed papers and comparison.** Rank the union of their candidate sets and show evidence per seed. This is more useful for a research question than adding more nodes to a global map.
3. **Better coverage beyond 600 papers.** Add authenticated server-side scoped/seed queries or paginated candidates; visual limits should remain separate from searchable-library coverage.
4. **Saved explorations and monitoring.** Define account-scoped saved queries and freshness semantics before introducing scheduled external searches.
5. **Evaluate ranking with real judgments.** Have researchers label related/unrelated pairs and compare ranking precision for specific versus broad tags. The current improvement is supported by deterministic regression cases, not an empirical relevance study.

## Validation

`node --test tests/paper-graph.test.mjs` covers permissions and policy revocation, sampling recovery, scoped links, evidence scoring, broad-topic discounting, selected-paper prioritization, full titles and two-hop limits. `npm run test:paper-graph` checks the actual interface in Chromium at 1440, 1024, 768, 390 and 320 pixels: entry from paper details, ranking, result limits, search, Back, all visual modes, empty results and return to the library.

The original ranking revision passed the full web suite (114/114 tests). The density revision passes its eight model/API tests and Chromium checks at all five widths, including keyboard expansion, one open result at a time, hidden default inspector, newest-first ordering and opening whole-library results from a filtered library view. At the latest full-suite run, 110 tests passed and an unrelated generated-slides test module failed to import while that feature was being edited in the shared workspace.

An illustrative local stress case with 600 papers and 40 tag memberships per paper took about 389 ms to build the server graph. Focused filtering/ranking took about 52 ms after avoiding unneeded overview-edge reconstruction, compared with about 429 ms when that reconstruction was included. These are single local measurements, not production latency guarantees.

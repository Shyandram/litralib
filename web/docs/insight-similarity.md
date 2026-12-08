# Insight-led paper similarity

Implemented and evaluated October 18, 2026. The goal is to make the saved research content determine related-paper ranking, with inspectable reasons and the existing account permissions. No external service, model request, quota reservation or database migration is introduced.

## Diagnosis and feature boundary

The previous graph compared visible tags (base weight 3) and saved insight keywords/categories (weight 1). It did not compare the actual problem, method, results or limitations. Consequently, identical organizational tags could dominate despite unrelated research content.

The feature comprises `public/paper-similarity.js`, `public/paper-graph-model.js`, the graph renderer/style, and their tests. The authenticated `/api/graph` route supplies only account-visible metadata and current permitted summaries. Dependencies are `canReadPi`, `paperFingerprint`, visible tag memberships, and the existing shared client/server graph model. Library navigation, the research workbench, the in-app guide and asset versions are consumers. There are no new credentials or environment variables. Baseline graph model/API tests passed before changes; their old assertions described topic matching rather than this requested content ranking.

## Ranking and explanations

1. Compare current saved insights within matching fields. Weights are problem 25%, method 30%, contributions 12%, results 16%, limitations 7%, takeaways 5%, overview 5%.
2. Normalize Unicode and segment words with `Intl.Segmenter`, remove common filler, cap term repetition, and build corpus TF-IDF vectors. Each field retains up to six 800-character excerpts, 100 word features and 20 lower-weight phrase features. Reserving a word budget prevents rare phrases from eliminating the common words needed to connect independently written summaries.
3. A matched field needs at least two distinct common content words and cosine overlap of 0.08. Total weighted content overlap must reach 0.04. Missing dimensions contribute zero; they do not cause the remaining dimension to be rescaled to a perfect whole-record match.
4. Qualifying content matches rank ahead of topic-only links. Within these groups, default ranking combines 85% content overlap with 15% weighted topic overlap. The latter includes permitted saved keywords/categories. Tags-only mode uses the original tag score; Insights-only excludes tags and retains both content and permitted keyword matches.
5. Each content explanation names the aligned field, shared terms, both bounded saved excerpts, their save dates and source fingerprints. The UI distinguishes content matches from topic fallbacks and labels missing, outdated and restricted insight content.

Insight candidates include papers without any common tags. Focused ranking compares every eligible returned profile, independent of sparse drawing edges. Large libraries retain the selected seed and its strongest matches before the 600-node cap. The overview retains bounded strongest candidates per paper, cyclically distributes equal scores, and respects eight links per paper and 1,800 total edges. Explanations are materialized only for retained candidates; the comparison cache is bounded.

The source fingerprint is checked before both insight text and saved keywords enter the graph. Other accounts' tags, conversations, reading annotations, usage records and reading guides are excluded. Revoking sharing affects the next graph request; Refresh obtains a new graph and logout discards the existing graph. No persistent similarity index or background agent is added.

## Evaluation

The full web suite passes **197/197** tests. Graph/model/API and similarity tests cover:

- Content matches outranking identical tags, including cross-collection pairs with no shared tags.
- Filters that change both candidates and scores; scoped graph reconstruction and insight-text search.
- Matching fields rather than accidental cross-field words; filler-only text rejection.
- Chinese text, sparse fields, capped repeated text and opposing findings without agreement labels.
- Missing/stale/restricted content, policy revocation, owner-private tags and excluded chat data.
- Seed prioritization beyond 600 papers, dense tied-score overview bounds, complete focused results.
- An explicit synonym-only counterexample: “Automobiles decelerate on icy roads” and “Cars brake on frozen streets” are **not** retrieved as an insight match. This preserves a documented limitation rather than presenting lexical matching as semantic retrieval.

Chromium checks pass at **1440, 1024, 768, 390 and 320 px** for the graph: ranking, both excerpts, evidence filters, search, result limits, history, all visual modes, layout, empty results, library return and logout. The research-question workflow passes at **1440, 768, 390 and 320 px**, including comparison, capture, map, persistence, export and logout.

Read-only evaluation of the local library, reporting counts rather than private paper content:

| Measure | Result |
| --- | ---: |
| Library papers | 250 |
| Current saved insights | 114 |
| Outdated saved insights excluded | 1 |
| Papers without insights | 135 |
| Current-insight papers with qualifying content matches | 95 |
| Those papers whose first result is a content match | 95 |
| First result changed relative to the previous topic ranking | 74 |
| Graph build in this run | 555 ms |
| Uncompressed graph JSON | 3.32 MB |

An earlier prototype found matches for only two papers because rare phrases crowded out shared words. Evaluation exposed that defect; the reserved word budget corrected it before deployment. These figures measure coverage and intended ranking behavior, **not relevance precision**. No researcher-labeled production evaluation or comparative usability study has been performed.

Dense synthetic stress cases with identical problem/method/result content and no tags:

| Papers | Build | Overview edges | Papers linked in overview | Observed process heap |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 46 ms | 396 | 99 | 57 MB |
| 600 | 1,273 ms | 1,800 | 463 | 85 MB |

These are individual local measurements, not latency guarantees. The bounded overview can omit papers/edges; focused results remain complete within the returned nodes. Long, fully populated 600-paper summaries may consume more resources than these compact stress summaries.

## Limits and GraphRAG

Text overlap does not prove scientific agreement, citation relationships, causality or correctness. Opposing findings may be topically similar. The interface exposes both saved excerpts so researchers can inspect that distinction and return to the original paper. Paraphrases with no shared terms, cross-language equivalents, and some specialized synonyms remain weak spots.

The [local GraphRAG prototype](research-graphrag.md) separately supplies question-directed passage retrieval through saved concept bridges and optional cited-answer synthesis. It adds neither semantic embeddings nor verified agreement/contradiction relations. The paper-similarity display continues to use the existing lexical ranking and consumes no model allowance.

## Shared relationship display — October 19, 2026

Paper connections and Research now use one explanation renderer: aligned dimension badges, shared terms, paired saved insight excerpts, save dates and source-paper actions. Shared tags/keywords appear separately. Results show named dimensions instead of a similarity percentage. Library graph edge inspection uses the same source comparison.

Research compares on demand from a selected paper using the existing permission-projected `/api/graph?focus=` endpoint. The panel starts with five results; optional dashed undirected edges show at most eight matches whose endpoints already exist in the map. The accessible link list opens the same comparison as tapping an edge. Links are view state, excluded from authored edges, evidence, saves, export and model-review input. New selection/map/session/source refresh invalidates this state; late responses cannot repopulate a different selection. Refresh rereads server permissions and current insights.

Reproduce with `npm run test:paper-relations` and `npm run test:paper-graph` from `web/` with Playwright/Chromium. The new Research test covers source pairs, topic fallback, outdated sources, HTML-like titles, actual line/arrow styles, mobile layout, dark mode, explicit refresh, transient failure/retry, delayed response suppression, and persistence without computed links or evidence. This evaluates behavior and presentation, not researcher-rated relevance precision.

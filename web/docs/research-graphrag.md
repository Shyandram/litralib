# Research graph retrieval and cited answers

This is a local GraphRAG prototype built into the research-question workbench. It combines question-specific passage retrieval with traversal of existing saved insight concepts, then optionally supplies those passages to the existing Pi model for a cited draft answer. It does not install Microsoft's GraphRAG package or claim its global community-summary pipeline.

The design follows the graph-plus-text context pattern described in [Microsoft GraphRAG Local Search](https://microsoft.github.io/graphrag/query/local_search/). Saved insight keywords supply explicit concept associations; the source insight itself remains secondary evidence. Concept paths are never labeled as scientific agreement, contradiction or causality.

```mermaid
flowchart LR
  Q[Research question] --> R[BM25 passage retrieval]
  A[Account permissions and source versions] --> R
  R --> G[Up to two concept hops across papers]
  G --> E[Source-linked evidence graph]
  E --> W[Compare papers and capture evidence]
  E --> P[Optional Pi cited answer]
  P --> V[Validate citation IDs and recheck source versions]
  V --> S[Review and save draft with its evidence]
```

## Interface

The primary [Research canvas](research-map.md) uses the same retrieval API, with results in a separate **Candidates** panel. Candidates never enter its map, layout, saved data or Pi map-review input; only passages explicitly kept as evidence do.

The following discovery graph and cited-answer controls belong to **Paper connections → Options → Advanced investigation**. In that workbench, enter a question and choose **Find relevant papers**. This starts retrieval immediately. The main steps are **Find papers → Saved evidence → My answer**. Phones initially show paper cards; **Read evidence** opens passages in a reading sheet, and **Save passage** adds them to the investigation. Switch **Papers / Graph** to inspect connections. Search spans the current library rather than the discovery graph's 600-node drawing limit. Starting from comparison papers is an explicit option under search options. Saved investigations, New and Export are in **My questions**.

The graph has question, concept, paper and evidence nodes. Click a node or choose it from **Controls** to inspect its passages. Drag, zoom, Fit, Back to question and **Expand graph** work with mouse or touch. Expanded view retains the evidence inspector and can be closed with its button or Escape. A node list provides a keyboard and renderer-failure alternative. The optional source actions add a paper to comparison or open the original. **View question map**, under **Saved evidence**, shows an interactive graph and a readable outline; passages can be reassigned to optional subquestions there. See [mobile flow review](research-mobile-ux.md).

**Generate cited answer · 1 Pi request** is offered only to accounts with current Pi question access. It is explicit, uses one existing allowance reservation, and counts failures/cancellations under the existing policy. Every answer statement must name retrieved evidence IDs; invented or empty citation sets fail validation. Clicking a citation opens its passage. **Use answer and capture its sources** checks freshness again, adds the cited evidence as Unresolved, and uses stable evidence-note IDs in the saved working answer and exported Markdown. This validates citation membership, not whether each generated statement is scientifically entailed by its sources. Researchers still review the answer and source passages.

### Ask these papers (a tag or the whole library)

When the library shows **All papers** or a single public, private or shared tag, accounts with Pi question access (`canAskPi`) get **Ask these papers** in the list header (hidden while a search or a Filter-menu filter narrows the list, so it never means fewer papers than it asks). It opens a side panel with the scope (`@<tag name>` or `Whole library`), three starter questions, and a question box. **Ask · 1 Pi request** retrieves passages (free) and then requests one cited answer. Each claim lists its sources: the paper title (into the paper view), then `p.N` (into the reader at that page) when the passage has a recorded page. Closing the panel or choosing another filter cancels a pending answer, including one whose request is still in flight.

Ask these papers also searches the papers' PDF pages (`fullText: true` in both requests). Page passages come after the abstract, insight and highlight passages and never replace them: up to 8 more, or as many as fill the usual 18 when little else matches. SQLite FTS5 picks at most 60 pages that contain any word of the question, within the scope; those pages are split into sentence groups, reference lists are dropped, and the rest is ranked by BM25 with at most three passages per paper (`src/page-passages.mjs`). Only text of the PDF the reader opens is used, so `p.N` leads to that page. A page passage has kind `page` and a version made from the document, page and text; when the PDF or its text changes, the answer is withdrawn like any other changed source. Accounts without access to saved insights still get page passages, since they can open the PDFs; Visitors cannot use this. If the full-text index is off or empty, the answer uses the other sources alone.

Without `fullText` nothing changes. The Research canvas, research runs and Advanced investigation do not send it yet, because investigations cannot save or recheck page passages.

`POST /api/research/retrieve` and `POST /api/research/answers` accept an optional `scope: { tag }` with a tag key: `public:<name>`, `private:<name>` or `shared:<id>`. Without `scope` (or without `scope.tag`) they search the whole library as before. The server resolves the key with the visibility rules of tag search: public tags for everyone, private tags only for their owner, shared tags only for their owner, their members and Admin, and no private or shared tags for Visitors. An unknown or invisible key is a 404 `TAG_NOT_FOUND` (the same answer for both, and nothing about the tag or its papers); a `scope` that is not an object is a 400. A tag scope reads at most 300 of the tag's papers, the first 300 in library order (the others are not searched), and `meta.truncated` says when the cap applied.

Answers follow the asker's own Settings → Reading: with a language other than English the prompt says `Respond in <language>.` (and the worker gets the same language), otherwise it keeps "Respond in the language of the question." byte for byte; non-empty memory adds a `READER PREFERENCES JSON` block after the evidence. Another account's memory never reaches the prompt.

## Retrieval, provenance and limits

- Source units are library abstracts, permitted current insight fields and the current owner's eligible original-paper highlights. Chats, private/shared tags, paper notes, other owners' highlights and presentation slides are excluded. Stale insights supply neither passages nor concept links.
- The corpus analyzer examined 114 current insight documents (458,633 characters, about 4,023 characters/document). It recommended sentence chunks around 1,014 characters. The implementation groups sentences toward 1,000 characters, splits exceptional long sentences, and retains the exact parent field/index/quote/version so captured evidence remains server-verifiable. Abstracts, insights and highlights keep separate source labels; PDF highlights retain recorded page and document fingerprint.
- BM25 ranks direct question matches. Up to five seed papers expand through at most eight usable saved concepts per paper, two paper hops and 80 visited papers. Concepts appearing throughout a large part of the corpus are excluded as expansion hubs. A graph expansion must retrieve a real passage containing the connecting concept's terms; a path alone never produces evidence.
- Results retain up to 18 passages, at most two per paper, reserving some space for graph expansion. Up to 3,000 library papers and 40,000 chunks are analyzed per request; incomplete coverage is labeled. The investigation's existing 12-paper/80-note save limits remain enforced.
- Read/save requests validate source permissions and versions. Generated answers are owner-private, and another account, including Admin, cannot browse them through the normal answer endpoint. Revoked source access or changed evidence suppresses the answer and its source snapshot. Model jobs share the existing serialized Pi runner, request accounting, restore pause/drain and cancellation behavior.
- Retrieval and graph exploration make no model calls. Optional synthesis is a model request and sends the selected bounded passages to the configured Pi provider. Answer jobs/results live in server memory for up to an hour of normal cleanup and are removed on restart; usage receipts persist. Copy the draft and sources into an investigation and Save to keep them. Leaving the workbench cancels a pending answer; switching investigation tabs preserves its in-memory state.

No embedding service or vector database is added. Direct lexical matches and saved concept bridges cannot provide arbitrary synonym-only or cross-language semantic retrieval. This prototype supplies an inspectable local graph retrieval and generation path; semantic entity resolution, global community reports and contradiction verification remain future work.

## Evaluation

See [PDF index performance and evidence coverage](index-performance.md) for the offline benchmark and how Ask makes room for papers missing from a full shortlist.

`node scripts/eval-page-passages.mjs <data directory copy> <cases.json> [split]` compares retrieval without and with page text on labelled questions (right paper, right page, time). It is read-only and makes no model request. Keep real questions, labels and data out of the repository.

Run `npm run eval:research-graph -- /tmp/paperlib-graph-evaluation`. The fixture contains nine short documents in ecology, pharmacology and unrelated distractor topics, with three manually labeled questions. The direct baseline uses the same passage retriever with zero graph hops, isolating the effect of graph expansion.

| Synthetic measure | Direct passages | Two-hop graph |
| --- | ---: | ---: |
| Standard precision@3 (denominator = 3) | 0.444 | 1.000 |
| Recall@10 | 0.389 | 1.000 |

The `rag-architect` skill's `retrieval_evaluator.py` was also run through its retriever adapter with the actual rankings. Its precision denominator and NDCG ideal list shrink with returned-list length; those figures overstate a short direct result list. The table instead uses standard fixed-k precision from the evaluation script and the same recall definition. These three small synthetic cases establish an inspectable graph-retrieval contrast, not production retrieval quality. Empty, irrelevant, Chinese, stale-source and broad-hub cases are additional regression tests.

Three read-only queries against the actual 250-paper library, with 114 current insight records, analyzed 2,480 permitted passage chunks each. They returned 18 passages each, including 3–4 graph-expanded passages, in 75–96 ms in one local run. Their graphs contained 37–39 nodes. No researcher relevance labels were collected for these production queries. The architecture-design helper was run from these measured requirements; its generic vector-stack recommendations and unverified cost estimates were not used to introduce a new service.

The exact proposed commit passes 201/201 web tests in an isolated checkout. Automated coverage includes multi-hop paths, exact parent provenance, Unicode questions, restricted/stale content, owner isolation, invented-citation rejection, usage accounting, duplicate requests, cancellation, quota exhaustion, and restore pause. Browser tests cover node selection, both graph modes, expanded view, capture, cited draft import, save, layout and logout at 1440, 768, 390 and 320 pixels. The existing paper-connections browser flow also passes at 1440, 1024, 768, 390 and 320 pixels. Generation tests use a deterministic fake runner; no live-model answer-quality benchmark is claimed.

Reproduce with `node --test tests/research-graphrag.test.mjs`, `npm run test:research-graphrag` (Playwright/Chromium), and `npm run test:research-workbench`.

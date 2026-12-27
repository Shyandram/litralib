# PDF index performance and evidence coverage

Run `node scripts/bench-index.mjs` from `web/` on a Node release with built-in SQLite and FTS5. The script creates and removes a temporary database. It needs no library, PDFs, network access or model credentials.

## How the index works

New databases store page text once in `page_text`. The word index reads that text through FTS5 external content. The trigram index stores only postings for Chinese, Japanese and Korean runs. Searches shorter than three characters check the original text of pages with CJK runs. On replacement, the index removes old tokens before removing the text, in one transaction.

Existing indexes remain readable and writable in their previous layout. Storage savings apply when a fresh index file is created. Opening an existing index does not trigger a PDF download or a schema conversion. Older releases do not understand the new layout. For a downgrade, stop the service and set aside the derived index and its SQLite sidecar files together before starting older code. Rebuilding requires access to the original PDFs.

An unchanged PDF refresh checks one document record. Search ranks papers by their best match per term, tracks the best page as hits arrive, then checks visibility in rank order until the result limit is filled. A multi-term query can match across pages.

Ask checks the requested paper IDs against the current documents. If a full 60-page shortlist misses papers and one paper has more than three pages, a second query finds the best page per missing paper. Those pages can replace lower-ranked surplus pages. At most 60 pages reach passage scoring. A long paper can still account for several top passages.

Field Survey alternates among project subtopics before filling remaining slots from enabled sources. Online discovery alternates between survey and systematic review results. Each of up to 12 sources contributes up to 12 excerpts. Selection filters dates by scope, skips duplicate text and likely bibliography entries, samples across distinct years, then fills remaining slots from other pages first. A timeline point still requires a quote containing its year. A date in an excerpt alone does not establish a milestone.

## Benchmark

The fixture generates 1,000 papers with eight pages each. Every third paper has repeated Chinese text alongside English. One run builds an index, checkpoints its journal, then performs five warmups and 30 measured requests per operation. Times below are medians across three paired runs on Node 22.23.2 using the same script against release `b92533a` and the updated code. Figures depend on machine, SQLite version and corpus.

| Measurement | Earlier | Updated |
|---|---:|---:|
| Database bytes after checkpoint | 6,881,280 | 6,033,408 |
| Build from generated text | 560 ms | 505 ms |
| Unchanged document check | 1.687 ms | 0.016 ms |
| Common English term | 10.162 ms | 4.910 ms |
| Two English terms | 2.377 ms | 1.660 ms |
| Two Chinese characters | 2.605 ms | 2.005 ms |
| Ask page retrieval over 16 papers | 3.765 ms | 1.989 ms |
| Ask page retrieval, p95 | 4.492 ms | 2.390 ms |
| Relevant papers in the first ten distinct results | 17/18 | 18/18 |
| Distinct years in 12 survey excerpts | 1 | 12 |
| Last survey page represented | 12 of 24 | 24 of 24 |

The refresh check substitutes a stable file key to isolate metadata work. Timings exclude PDF extraction, filesystem checks for that key, network requests and answer generation. The nine retrieval questions each have two relevant papers. Eight use overlapping vocabulary. The ninth pairs a long paper with a short one and accounts for the recall gain. The survey repeats one year on its first 12 pages and introduces different years later. These cases test specific failure modes. Real literature coverage and generated answer quality require separate evaluation.

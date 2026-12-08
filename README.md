# LitraLib

A self-hosted paper library and research workspace for collecting papers, reading original passages, and developing answers with traceable evidence. This repository builds on [Paperlib](https://github.com/Future-Scholars/paperlib) and keeps its import/export compatibility.

LitraLib connects a shared library with private research maps. Start with a question, an idea or an experimental observation; compare relevant passages; keep the evidence you choose; and record what supports, challenges or limits your answer.

## Choose a starting point

| Component | Use it for | Guide |
| --- | --- | --- |
| Web workspace (`web/`) | Shared library, accounts, PDF reading, research canvas, tags and optional Pi assistance | [Web setup and usage](web/README.md) |
| Built-in / standalone reader (`reader/`) | Local PDFs with Web account sync, or independent private-key sync | [Reader guide](reader/README.md) |
| Web capture extension (`browser-extension/`) | Capture metadata from a paper page into the Web library | [Extension guide](browser-extension/README.md) |
| Desktop prototype (`desktop/`) | Run the Web library in a separate Electron application with local data | [Desktop guide](desktop/README.md) |
| Writer (`integrations/overleaf/`) | LaTeX writing on Overleaf Community Edition, signed in with LitraLib accounts, with a library/research panel and citations from your library | [Writer guide](integrations/overleaf/README.md) |

The Web workspace is the current delivery focus. The built-in reader at `/reader/` uses Web accounts and keeps PDF bytes on the device. The optional standalone reader retains separate key-based authentication. The desktop prototype is not a packaged installer.

## Start the Web workspace

Use Node.js 22 or newer. From the repository root:

```sh
npm --prefix web install --ignore-scripts
PAPERLIB_PASSWORD='replace-with-a-unique-password-of-at-least-12-characters' npm --prefix web start
```

Open `http://127.0.0.1:3210` and sign in as `admin` with that password. The default bind is loopback. For persistent server configuration, HTTPS, Docker and password hashes, follow the [Web deployment guide](web/README.md#deployment).

Each component has its own start command.

## From papers to an answer

1. **Collect.** Add a paper by title, DOI, arXiv identifier, public article link, import or the capture extension. Read PDFs and slides where available and permitted.
2. **Explore.** Open Research from the library, selected papers or paper details. Create typed question, claim, statement, experiment, idea, note or answer nodes. Arrange them and name their relationships.
3. **Review candidates.** Find related evidence opens a separate **Candidates** panel. Filter and scroll the results, preview passages and open their sources. The canvas stays focused on your research; candidates never become graph nodes automatically.
4. **Keep and assess.** Choose **Keep as evidence** to add a passage to the map as Unresolved. Record your assessment and interpretation separately from the quoted source.
5. **Write and revisit.** Cite kept passages in an answer, record the next check, save privately and export a source-linked Markdown brief. Optionally request a Pi structure/argument review and inspect each proposed edit before accepting it.

Closing Candidates keeps the latest results available through its count button in the same tab. A new search replaces them; changing maps or reloading clears them. Only kept evidence is saved or exported.

## What is available

- Shared paper metadata, public tags with canonical names and abbreviations, private tags/stars/priorities, role-aware editing and tag curation.
- A card library with a private reading list, connected reading suggestions, filters and a phone tab bar; a page per paper (`/paper/<id>`, `/abs/<arXiv ID>`) with the abstract, a question-led AI overview, library context, citation, related papers and discussion.
- PDF reading with navigation, search, reading-position recovery and account-private highlights/comments; shared paper and uploaded-slide discussions.
- Paper connections ranked using current permitted insight content and topics, with paired excerpts and optional similarity links in Research.
- A free research canvas with editable typed nodes, directed relationships, automatic layout, saved evidence, citations and explicit saves.
- Local GraphRAG-style retrieval using text relevance and bounded concept traversal. It requires no embedding service or model request.
- Optional Pi insights, questions, slide generation and research-map review, with Admin-managed AI connections, usage accounting and isolated workers.
- Independent browser PDF reading with local storage, optional annotation-only sync, captured-passage research and explicit reference lookup.

## Appearance

The Web workspace uses neutral frosted glass on navigation and floating tools, with solid PDF and evidence-reading surfaces. Light, dark, sepia, dim and high-contrast themes (or follow the system), and reduced-transparency/high-contrast fallbacks are supported. The [design assessment](web/docs/glass-design.md) explains where glass fits and records the contrast/workflow checks.

## Storage and access

Web metadata is stored in atomic JSON files, with a derived inverted search index; this Web implementation does not require SQL or a graph database. Research workspaces belong to their account and are included in administrative metadata backups. PDFs require a separate backup. [Storage and permissions](web/README.md#storage-and-access) explains the boundaries.

Choose **Local PDF reader ↗** in the Web library to read local PDFs with private account sync. Annotations and captured research are included in version 2 metadata backups; local files remain in account-separated browser storage. The independent reader also keeps PDF bytes in browser storage. Enabling sync transfers annotations and explicitly captured research, using a private bearer key. It does not upload PDF bytes. Browser storage is not a permanent backup; export notes and retain original files.

## Verification

```sh
npm --prefix web test
npm --prefix reader test
npm --prefix desktop test
```

Chromium workflow checks are separate scripts. See the [Web checks](web/README.md#verification), [reader checks](reader/README.md#verification) and [integration validation](web/docs/integration-validation.md). Optional native Pi/PDF/math operations require their documented host dependencies. Live Pi and Crossref paths were verified on the self-hosted host; the native Electron window and physical-device Safari/Firefox remain unverified.

Product direction and implementation details: [Product](PRODUCT.md), [Research canvas](web/docs/research-map.md), [Retrieval](web/docs/research-graphrag.md), [Pi review](web/docs/research-analysis.md).

## Attribution and license

Derived from [Future Scholars' Paperlib](https://github.com/Future-Scholars/paperlib). The original Paperlib desktop application is not included in this repository; component notices and licenses are kept. Distributed under [GPL-3.0](LICENSE).

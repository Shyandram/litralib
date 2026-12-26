# LitraLib Web

A self-hosted shared paper library with private research maps. Read and organize papers together, then build your own source-linked reasoning: questions, claims, observations, evidence assessments and working answers.

For the built-in local-PDF reader and optional standalone service, see [reader/README.md](../reader/README.md). For the native prototype, see [desktop/README.md](../desktop/README.md). This guide covers the account-based Web service.

## Start locally

Use Node.js 22 or newer. Run from the repository root:

```sh
npm --prefix web install --ignore-scripts
PAPERLIB_PASSWORD='replace-with-a-unique-password-of-at-least-12-characters' npm --prefix web start
```

Open `http://127.0.0.1:3210`; username `admin`, password as configured above. Direct Node startup uses loopback and `web/data/` by default. Set environment variables through your shell or process manager; direct Node startup does not load `web/.env` automatically.

## Use the workspace

### Collect and read

Add metadata manually, import JSON/BibTeX, index a public paper link, or use the [capture extension](../browser-extension/README.md). Enabled metadata providers can enrich a reviewed record. Adding a link does not automatically download a PDF. Existing duplicate handling preserves personal state and attachments while reporting enriched sources.

Open **Read PDF**, uploaded slides or accessible generated slides from paper details. The reader supports search, outline, page/zoom controls, focus mode and precise position recovery. Select original-paper text to highlight/comment; **My annotations** revisits, edits and exports your private marks. Annotations retain document/version identity and are separate from shared **Discussion**. The reader's speech-bubble button opens the relevant discussion without replacing the document.

The library opens as cards (the table remains under the view switch). Contributors see three starting points: **Read next** opens the **Reading list** (Reading first, then Want to read) with up to five suggested papers connected to what you are reading or have finished; **Search the library** focuses full-text search; **Start a research question** opens Research. **Filter** narrows the list by year, PDF availability, your reading status (contributors) and tags. Phones show a bottom tab bar for Library, Reading list, Search and Research.

Clicking a paper opens its details beside the list; **About this paper** there opens the rest in the middle of the library, with the details still open: a **Key points | Deep research** switch (when the account may read insights), the AI overview written as questions, key equations, how to read it, external research, what the library knows about the paper (who added it, its strongest connection, your research maps that use it), related papers, BibTeX and facts. Overview points that clearly match one page of the indexed PDF text get a `p.N` link that opens the reader at that page, and the paper's key figure sits beside the key points. A **Figures** gallery shows the PDF's own figures (for whoever may read the PDF); a figure opens large with zoom and pan, **Open p.N**, and **Ask about this figure**, which opens the reader with the figure quoted in Ask. Old `/paper/<id>` and `/abs/<arXiv ID>` addresses open the paper's details in the library. The reader is `/paper/<id>?view=paper` (with optional `page`, `source`, `annotation` and `askFigure`); signed-out visitors return to it after signing in. In the reader's **Ask** tab, `/` as the first character offers fixed skills (critique the limitations, lineage and gaps tables, explain simply, hard terms, what reproducing needs, compare with papers brought in with `@`); `/remember <text>` saves a preference to your memory without a Pi request.

Use the panel icon beside the library search to collapse/expand the desktop sidebar. The choice is remembered without changing panel widths or resetting the current PDF. Phones retain Library/Done navigation.

Open **Weekly papers** for last week’s new papers in your topics, and **Magazine** beside it for the monthly issue with features, sources and a Complete Index. See [the monthly magazine](docs/magazine.md) for reading and publishing.

### Write from papers and maps

The optional [writing integration](../integrations/overleaf/README.md) uses the complete Overleaf framework, running as native processes without Docker. Set `PAPERLIB_WRITING_ORIGIN` on LitraLib to the writing server’s HTTPS origin (loopback HTTP is accepted for local development), and `LITRALIB_URL` on the writing web service to LitraLib’s origin. **Writing ↗** appears for signed-in contributors; paper details and the research map’s **More** menu provide **Use in writing**. Unsaved map changes are saved before handoff.

Sign in to a writing account, choose a project, and connect a scoped personal LitraLib token in its LitraLib panel. References become native bibliography files; private research snapshots require preview and explicit sharing confirmation. The accounts have separate sign-ins, and revoking the token stops future access without removing already imported project files. Native CE development currently requires trusted fixtures; see the [deployment limits and backups](../integrations/overleaf/OPERATIONS.md) before using real data.

### Read local PDFs with your account

Choose **Local PDF reader ↗** from the library navigation (or open `/reader/`). Open a local PDF up to 64 MB; the file stays on your device. Notes, highlights and explicitly captured research sync privately to your signed-in account, with revision checks and explicit conflict resolution. Open the identical file on another device to retrieve its annotations. Local browser records are separated by account; changing accounts or ending the session locks the previous reader tab. Visitors cannot use account sync.

The reader includes reference navigation/lookup and its passage-based research questions. Its captured research is available in the reader; existing library research maps remain available through **Research map ↗**. The existing library PDF viewer is preserved. Standalone sync keys and existing standalone browser data are not automatically imported into an account.

Large result sets initially show 100 papers. **Show next 100 papers** loads more; search and bulk selection still cover all matches. See [responsiveness and performance measurements](docs/performance-improvements.md).

Use **Compact** above the library list for denser browsing. **Read PDF / Read online** and **Connections** work directly from a paper row; **Edit** opens its metadata form. See the [library UI and UX review](docs/library-ui-ux.md) for the visual changes and evaluation.

**Ask these papers** (in the list header on All papers or a single public, private or shared tag, for accounts that can ask Pi) asks one question across those papers and returns a cited answer: each claim lists its papers, with `p.N` links into the reader. It uses 1 Pi request, follows Settings → Reading, and is hidden while a search or Filter narrows the list. See [GraphRAG](docs/research-graphrag.md).

### Develop a research map

Start with **Ask a question → Find evidence → Write an answer**. **Examples & help** offers two editable, clearly labeled examples without invented source evidence or AI requests. The palette initially shows Question, Paper, Note and Answer; **More types** reveals the advanced choices. Unsaved work can be recovered after a reload in the same tab and account. See the [workflow guide and evaluation](docs/usability-improvements.md) for examples, recovery limits, test results and remaining issues.

Open Research from the library, selected papers or **Use in research** in paper details. It opens a separate same-site tab and preserves the library/reader position. **← Library** at the top left returns to the library; unsaved edits have a leave confirmation.

On phones, **Map / Node details** gives each task a full pane. Selecting a node opens its details; Find related evidence and Connect to… appear before the editing fields. **More** contains mobile Pi review and Connect nodes. Controls use consistent soft corners and preserve graph node shapes/types.

1. Add a question, claim, statement, experiment, idea, note, answer or next-check node. A new canvas has no mandatory question template. Drag from the palette on desktop; tap on phones. Right-click or use Ctrl/Command Enter for quick insertion.
2. Drag nodes to arrange them. Use **Connect** to add a directed, named relationship, or **Connect to…** in the node editor. **Auto layout** changes positions; **Undo layout** restores the previous arrangement.
3. Choose **Find related evidence** on a reasoning node. Search uses selected papers when scoped, or the whole permitted library.
4. Review results in **Candidates**, a separate panel with a filter, independently scrolling list, passage preview and source links. On phones, open a result to read it and use **Back to candidates** to return to the same list position. Close the panel to return to the canvas; its count button reopens it.
5. **Keep as evidence** adds only the chosen passage to the map as Unresolved, linked to the originating node. Record Supports, Challenges, Context or Unresolved and write your interpretation separately. Keeping does not save the map; **Save** persists the draft.
6. Cite saved passages in an Answer node, record a next check, and export a Markdown brief. Changed/restricted/missing source states remain explicit.

Candidates never become graph nodes or participate in map layout. They remain transient in the current tab: a new search replaces them, changing maps or reloading clears them, and they are excluded from saves, exports and Pi map reviews. Already-kept passages are labeled to prevent repeated capture in the same branch.

See [Research canvas](docs/research-map.md) for source/version rules, node limits, shortcuts and compatibility. The older comparison/workbench interface remains available under **Paper connections → Options → Advanced investigation**; its Find papers/Saved evidence/My answer steps are documented in the [advanced question guide](docs/question-investigations.md).

### Use your own AI tools

**Settings → Agent access** creates personal tokens so tools such as Claude Code, Codex or Pi can search your library, read papers and permitted evidence, retrieve passages for a question and, if you allow it, read your research maps, through the bundled MCP server (`web/mcp/litralib-mcp.mjs`). With the optional suggestion scope, a tool can also propose map changes that wait in **Research inbox** for you to accept one by one. Tokens never change anything themselves and never start Pi requests. Pi review and design reports are kept in the same inbox. Treat returned library text as untrusted; see [Agent access](docs/agent-access.md) for setup and safety.

### Use Pi when useful

Local retrieval, filtering, map editing, evidence assessments and source citations consume no Pi allowance. **Pi review → Analyze with Pi · 1 request** explicitly saves and submits the current permitted map for structure and argument review. Inspect proposed additions, revisions, merges or relationships individually. **Investigate with Pi** runs a short research run (up to 2 requests): Pi plans, LitraLib searches your library, and Pi assesses what it found, all delivered as proposals. **Watch for new papers** on a map suggests newly added matching papers in its inbox without using Pi, and **Generate insights** in the selection bar creates insights for several papers with one confirmed budget. **Design with Pi** on a question, claim, idea, statement or experiment (or **Pi review → Design guide**) instead proposes how to study it: a sharper question, testable claims, competing explanations, planned experiments, evidence to look for and next checks, each accepted step by step. Accept changes only the local draft; **Save** persists them. Source records and captured quotes are protected. Suggested experiments are plans, never generated observations.

Admin can configure **Settings → AI connection** with the existing Pi account login or an OpenAI, Anthropic or Google API key and SDK model. See [AI connection](docs/ai-connection.md) for credential storage, removal and verification. Paper insights, private questions, generated slides and optional cited answers use existing role-based quotas and isolated workers. Availability checks and denied preflight requests do not consume quota; accepted failures/cancellations do. See [Pi review](docs/research-analysis.md) and the [server feature reference](docs/server-reference.md#local-pi-paper-insights-api).

### Import PDFs

An Admin can drop PDFs on the library list. LitraLib recognises each paper from its first page, fills in its details, adds the PDF to a paper that has none, and lists the ones that need a check. See [Import PDFs](docs/server-reference.md#import-pdfs).

### Organize and compare

Public tags use canonical full names with separate abbreviations and legacy aliases. Admin and Editor roles manage public tags; other contributors can suggest assignments. Tag curator provides review, selection/bulk actions and explicit apply/undo. Private tags, stars, priorities and reading status (Want to read / Reading / Done, `PATCH /api/papers/:id/reading-status`) belong to your account.

**Paper connections** opens a compact ranked list. Expand a result to inspect the matching insight fields, shared terms and paired source excerpts. Select a library paper in Research → **Show related papers** to use the same comparison; **View links on map** adds temporary dashed links between its related papers already in the map. Visual network/mind-map views remain under Options. Current permitted insight content is the primary signal; topic-only matches are a fallback. Similarity is local text overlap, not an agreement verdict or calibrated probability. See [Insight similarity](docs/insight-similarity.md).

Settings groups account/appearance, library preferences and role-appropriate administration. Admin manages accounts, provider configuration, backups and system operations. See the [detailed settings reference](docs/server-reference.md#settings-and-metadata-plugins).

## Appearance

The login page uses a frosted card over a shared neutral backdrop, with a direct Sign in action and readable input/error surfaces. Navigation, reader headers and floating dialogs use a restrained neutral glass layer. Evidence previews, map content and original PDF pages keep stable reading backgrounds. The five themes (Light, Dark, Sepia, Dim and High contrast) share the same token system; reduced-transparency, increased-contrast and forced-colors preferences restore solid surfaces. See the [glass design assessment](docs/glass-design.md) for the suitability decision, measured contrast and limits.

## Deployment

### Docker Compose

From the repository root:

```sh
cp web/.env.example web/.env
node web/scripts/hash-password.mjs 'replace-with-a-long-unique-password'
openssl rand -hex 32
```

Put the generated hash and secret in `web/.env` as `PAPERLIB_PASSWORD_HASH` and `PAPERLIB_SESSION_SECRET`, then run:

```sh
docker compose -f compose.web.yml up -d --build
docker compose -f compose.web.yml ps
curl http://127.0.0.1:3210/api/health
```

Compose binds to loopback by default and mounts `web/data/` at `/data` and the sibling `../papers/` directory at `/papers`. Direct Node startup instead stores PDFs under `web/data/pdfs/` unless `PAPERLIB_PAPERS_DIR` is set. Keep those paths consistent with your deployment and backups.

For a public HTTPS deployment, set `PAPERLIB_PUBLIC_ORIGIN=https://your-host` and `PAPERLIB_COOKIE_SECURE=true`, with the existing supported reverse-proxy/tunnel setup. Keep `web/.env` private. The [server feature reference](docs/server-reference.md#secure-remote-access-recommended) records the tunnel, session and operation details; `.env.example` lists supported deployment variables.

### Optional native operations

Core library and map operations do not require a model login. Pi, server-side PDF extraction, generated slides and equation rendering need their respective runtime dependencies. Build/check the existing Linux isolation launcher before enabling those operations:

```sh
npm --prefix web run build:sandbox
web/bin/pi-sandbox --check
```

The launcher requires Linux Landlock ABI 6 or newer and seccomp on x86-64, a C compiler at build time, and the configured Node/SDK/authentication for Pi. It refuses unavailable isolation. Slide/equation PDF operations also use the existing Poppler, ImageMagick and MathJax setup. See [runtime details](docs/server-reference.md#pi-process-isolation).

## Storage and access

| Data | Storage and scope |
| --- | --- |
| Paper metadata, marks, shared discussion | `library.json`; APIs project account/role permissions |
| Search | Derived `search-index.json` inverted index; rebuildable from metadata |
| Accounts, tag dictionary, provider settings, private maps | `settings.json`; private administrative file |
| Pi insights, histories and usage receipts | `codex-sessions.json`; APIs enforce access |
| Shared paper variants (notes in other lengths and languages, external research) | `paper-variants.json`; follow the insight permission, included in full backups |
| Account reader annotations/research | `reader-accounts/`; private account namespaces, no PDF bytes |
| Research watches and proposal inboxes | `research-watches.json`, `research-proposals.json`; included in version 2 backups |
| PDFs and slide files | Configured papers directory; separate from metadata backups |

These are atomic JSON files; the Web service does not use SQL, a vector database or a persistent graph database. Retrieval and graph views derive their structures from current permitted records.

Admin can manage the shared library, accounts and system configuration. Editor/Editor Pro manage public library content and tags within their role; Users manage their own contributed records and private organization. Visitors have read-only permitted access and cannot open private research maps. Pi permissions/quotas differ by role; see the [account reference](docs/server-reference.md#account-permissions). Sign-up is invitation only: Admin creates a single-use link in **User management → Requests → Invites** that sets the new account's role and expires after 7 days.

Research maps are account-private, revision checked and included in full administrative metadata backups. Other accounts cannot browse them through normal APIs. Version 2 full backups contain private accounts/settings/content, watches, proposal inboxes and synced account-reader annotations/research. Version 1 backups remain supported and restore the newer sections as empty. Backups exclude PDF files, personal agent tokens/activity, AI connection credentials and Pi login; back up attachments separately. A service restart requires a fresh sign-in. Independent-reader keys and browser PDF storage are separate from this Web data.

## Verification

From the repository root:

```sh
npm --prefix web test
npm --prefix web run test:research-map
npm --prefix web run test:research-analysis
npm --prefix web run test:research-graphrag
npm --prefix web run test:research-mobile
npm --prefix web run test:reader-workflow
npm --prefix web run test:community
npm --prefix web run test:sidebar-collapse
npm --prefix web run test:glass
npm --prefix web run test:cards
npm --prefix web run test:paper-page
```

Browser scripts require Playwright and Chromium. An existing install can be selected through `PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs` and, when needed, `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/path/to/chromium`. Browser/API fixtures use temporary libraries. Native-operation tests need the host dependencies above.

[Integration validation](docs/integration-validation.md) records the tested scope and limits. Candidate-panel checks include 120 results, filtering, source preview, reopening, capture, unchanged canvas nodes and phone layouts. Real Pi review and Crossref DOI lookup have also succeeded on this self-hosted host; this is not a broad model-quality benchmark. Native Electron windows, physical-device Safari and Firefox remain unverified.

Further reading: [Product direction](../PRODUCT.md), [Reading and annotations](docs/reader-workflow.md), [Research canvas](docs/research-map.md), [Retrieval and GraphRAG](docs/research-graphrag.md), [Pi map review](docs/research-analysis.md), [Detailed server contracts](docs/server-reference.md).

Development checks use the pinned Playwright dependency installed by `npm --prefix web ci --ignore-scripts`. Install Chromium with `npm --prefix web exec -- playwright install chromium`, then run `npm --prefix web run test:account-reader`. The CI workflow runs API/unit tests, selected browser workflows, native Electron navigation and a clean container startup. Native PDF/math checks require the documented kernel and packages; unavailable isolation fails explicitly.

The Docker image installs locked production Web dependencies, Poppler, ImageMagick, fonts and a compiled isolation launcher. Pi SDK/authentication still require explicit deployment configuration. Docker cannot supply a newer host kernel: verify Landlock ABI 6+ before enabling native operations.


## Field Survey

When reviewing a timeline proposal, fill in **Why this is a key milestone** only for work that changed the approach, evidence or evaluation. Describe what changed relative to earlier work. Leave it empty for supporting events. Select a key milestone to locate it in the map or list and inspect its sources.

Open **Field Survey** in the Library sidebar, enter a field and optional years, then select **Start survey**. This creates a private research topic. To reuse a topic, open it and select **Field Survey**. The three views share the same topic.

- **Timeline** groups saved milestones by research direction and year. Choose **Map** to compare directions or **List** to read in order. Only years with evidence appear. The year columns are equally spaced. Select a milestone to see its description and open the review reference for the exact passage. The reading path lists cited reviews and marked papers. With Pi access, choose sources and review the proposed timeline before saving. Up to twelve reviews with dated passages can inform a draft. You can also use **Find papers** and mark milestones in **Literature**.
- **Find a question** shows counts by publication year, comparison notes about limitations, and unresolved or conflicting PDF passages. The counts cover saved works, including candidates. A limitation in one paper still needs checking against later research.
- **Write a review** brings together comparison notes on included papers and saved evidence. In **Literature**, open the screening form and expand **Comparison fields** to add methods, datasets, results and limitations. Follow **Build outline and export** to assemble the text and download Markdown or BibTeX.

A saved timeline citation does not add a paper to Literature. Add the sources you intend to screen. Readers of a shared topic can see its public papers and milestones. Comparison notes, highlights and outlines stay private.

### From a survey to the shared Library

In **Field Survey → Find papers**, review the search terms and sources before pressing **Search**. A fresh survey search includes the Library, online indexes and arXiv titles. The external sources receive your search terms. The arXiv title search retrieves up to 100 recent matches when enabled. Check **Search coverage** for limits or unavailable providers. Adding a result to the topic saves a candidate for screening.

Use **Review papers for Library** or filter **Literature** by **Outside Library**. Members can select up to 20 records on the current page and confirm **Add to Library**, including from a read-only public topic. This shares the bibliographic fields and available abstracts with Library members. Project notes, screening decisions, labels and PDF files stay separate. The server checks DOI, arXiv ID and normalized title again when saving and skips matches without overwriting existing records.

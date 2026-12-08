# Agentic use of the library workspace: design and plan

Status: phases 0 to 5 are built (2026-10-21): the Origin rule, personal agent tokens, the MCP server, the proposal inbox, budgeted Pi research runs (2 requests: plan, then assess what the server found), map watches (no model calls) and batch insights with an explicit budget. See [Agent access](agent-access.md), [Pi research runs](research-analysis.md#research-runs) and [Map watches and batch insights](research-analysis.md#map-watches-and-batch-insights).

## Why

LitraLib already has capable AI pieces: paper insights, Pi questions, generated slides, GraphRAG answers, and Pi review and design guidance for research maps. Each one is a single click that makes one model call about one thing. Real research work is multi-step: find the papers that bear on a question, read the relevant passages, decide what supports or challenges a claim, plan the next check, and repeat. Today a person does every step by hand. The user also already works with general-purpose agents (Pi CLI, Codex, Claude Code), but those agents cannot see the library.

The goal is to let agents do multi-step library and research work **without weakening what makes LitraLib trustworthy**:

- AI use is an explicit, budgeted choice (PRODUCT.md: "AI assistance is an explicit choice").
- Original quotes, AI summaries and the researcher's interpretation stay distinguishable, with provenance.
- The shared library and each person's private reasoning keep their privacy scopes and role limits.
- People decide. Pi suggestions today are accepted one at a time into a draft; nothing is applied automatically.

## What exists today (verified in code)

- **One isolated, single-shot Pi stack.** `runPiWorker` runs the Pi SDK under the Landlock/seccomp sandbox with `noTools`, one prompt in and one answer out. A serial in-memory queue; jobs are not resumed after restart.
- **Quota and receipts.** Weekly limits by role (Admin and Editor Pro 50, Editor 5, User Pro 10), reserved before queuing; failed and cancelled jobs count. Receipts hold metadata only.
- **Proposal-shaped outputs already exist**, but only in the browser: Pi review and design reports (`research-analysis.mjs`) and tag-curator proposals are reviewed and accepted individually. Map reports are transient.
- **Local retrieval with no model call:** `POST /api/research/retrieve` (BM25 plus concept hops over abstracts, current insights and the account's own highlights).
- **Access is cookie-only.** Sessions are HMAC cookies tracked in memory (lost on restart) with an idle lock. There are no API tokens, no MCP or CLI client, no scheduler and no notifications.
- **Gap (closed in phase 0):** `assertSameOrigin` accepted signed-in mutations that carried no `Origin` header, while `docs/server-reference.md` said mutations require a matching Origin. They now require `Origin` or `Sec-Fetch-Site: same-origin`.

## The rethink: agents propose, people decide

Today "propose, then accept" is a per-feature habit. Make it the architecture, so that every agent, inside or outside LitraLib, works through the same four parts.

### 1. Agent access: scoped personal tokens

- An account can create **personal agent tokens** in Settings, with a name ("Claude Code on lab PC"), an expiry and scopes:
  - `library:read`: search and read paper records, permitted insights, own annotations.
  - `research:read`: own research maps and saved evidence.
  - `propose`: create proposal sets (see 3). Never direct writes.
  - `pi:run`: start Pi jobs; spends the account's normal quota.
- A token can never exceed its account's role. It is shown once, stored hashed, revocable, and listed with its last use. Tokens stop working when the account is disabled, deleted or unapproved, and when its `sessionVersion` changes (role or password change), as cookie sessions already do.
- Every token request writes an **agent activity log** entry (token name, route family, counts; no content), visible to the account and to Admin in aggregate.
- Tokens use `Authorization: Bearer`; cookie mutations then always require a matching `Origin` (closing the gap above).

### 2. One tool surface

The same tool definitions serve Pi's internal runs and external agents:

| Tool | Scope | Model call | Notes |
|---|---|---|---|
| `search_library` | library:read | no | Existing search index; `query`, `starred`, `limit` and a `tag` argument (a key from `list_tags`). Records carry tags, priority, insight status and the account's own reading status. |
| `list_tags` | library:read | no | The tags the account can see (public, private and shared) as `{ key, kind, name, count }`; keys are `public:<name>`, `private:<name>` or `shared:<id>`. |
| `get_paper` | library:read | no | Metadata, abstract, permitted insight, own highlights. Never PDF text. |
| `retrieve_evidence` | library:read | no | Wraps `/api/research/retrieve`; every passage carries paper ID, field and version hash. An optional `tag` argument searches only that tag's papers. |
| `list_research_maps` and `get_research_map` | research:read | no | Own maps only, with node and evidence IDs. |
| `propose_map_steps` | research:read + propose | no | Same item types and key/`new:<key>` dependencies as design guidance. |
| `propose_evidence` | research:read + propose | no | A retrieved passage plus suggested Supports/Challenges and a note, kept as a proposal. |

Not built yet: `propose_tags` and `propose_metadata` (propose; would reuse tag-curator and metadata-provider validation) and `run_pi_insight`/`run_pi_design` (`pi:run`, which tokens cannot be given yet; existing jobs, existing quota).

Library text returned to agents is marked as **untrusted source content**, as Pi prompts already treat it. Inside LitraLib, no tool writes directly, so text injected into a paper can at most create a proposal that a person reviews. That guarantee stops at LitraLib's boundary. External agents (Pi CLI, Codex, Claude Code) also hold their own shell, file and network tools, and injected text returned by `get_paper` or `retrieve_evidence` could steer those tools, for example to leak private maps the token can read. LitraLib cannot prevent that. Mitigations: tokens are read-only by default, scopes are least-privilege (`research:read` only when needed), and the MCP setup notes tell users to run library-reading agents without unattended shell or network permissions.

### 3. Proposal inbox

- A server-side **proposal set** generalizes today's transient reports: source (Pi design, Pi review, or the name of an external agent token), target (a research map, a paper or tags), reason and caveat per item, provenance links, `key` dependencies, and per-item status (pending, accepted, dismissed or stale).
- Staleness reuses the existing signatures: a map proposal goes stale when the map's semantic content or source versions change; a paper proposal goes stale when the paper's fingerprint changes.
- **Agent inbox** in the library sidebar and in the research map's Pi panel lists pending sets. Accepting runs the same validated apply functions as today (`applyAnalysisRecommendation`, tag-curator apply) and, for maps, still lands in the unsaved draft until Save.
- Accepted AI content keeps its existing marker (`origin: 'pi'`, extended to `origin: 'agent:<token name>'`) through export.

### 4. Pi research runs (multi-step, server-orchestrated)

- A **research run** starts from a map node with an explicit budget ("up to 4 Pi requests"). It is a short server-driven loop: plan (1 request); the server runs `retrieve_evidence` itself for each evidence need (no model call); assess candidates against the claims (1 to 2 requests); write one proposal set with design steps, evidence to keep (with suggested assessments), and a draft answer citing only kept evidence.
- The **Pi worker stays tool-less and sandboxed**; the server performs every tool step deterministically between single-shot calls. This keeps today's isolation model instead of giving the model live tool access.
- The run shows its steps as they happen, can be cancelled, and charges only the requests actually made. Its only output is a proposal set.

### Triggers

Manual first. Later, opt-in **watches** with no model calls: "tell me when a newly added paper matches this map" adds an inbox notice. Any model spend from a watch requires a person to start a budgeted run.

## Goals, non-goals and anti-goals

- **Goals:** external agents can use the library safely within hours of setup; multi-step research help with visible, capped cost; one review flow for everything AI produces.
- **Non-goals:** embeddings or a vector database (retrieval stays lexical plus concept hops for now); autonomous literature search on the open web; replacing the manual workflow.
- **Anti-goals** (failure even if it works): any agent writing directly to the shared library or someone's map; model spend nobody explicitly started; AI text that can pass as the researcher's own words or as an original quote; tokens that see more than their account.

## Plan

Each phase ships on its own, with docs and tests, and keeps every existing suite passing.

| Phase | Deliverable | Verification |
|---|---|---|
| 0. Hygiene | Make code and docs agree on the Origin check: require a matching Origin for cookie-authenticated mutations; document session keep-alive for scripted clients. The desktop prototype already sends its own Origin header (`desktop/local-server.mjs`, `desktop/main.mjs`), so it needs no change. | Unit tests for missing, mismatched and matching Origin; existing browser suites. |
| 1. Tokens and activity log | Settings → Agent tokens (create, scope, expire, revoke); Bearer auth middleware mapped to the account identity; activity log. | API tests: scopes, role ceiling, revocation, expiry, no cookie/Origin bypass, log contains no content. |
| 2. Read tools and MCP server | `web/mcp/` stdio MCP server wrapping the read tools with a token from the environment; setup notes for Pi CLI, Codex and Claude Code, including the injection caveat above. To keep the no-new-dependencies rule, it hand-rolls the small JSON-RPC-over-stdio subset MCP needs (initialize, tools/list, tools/call) on Node built-ins. | Contract tests against a temporary library; a manual run from one external agent. |
| 3. Proposal store and Agent inbox | Server proposal sets; inbox UI; move Pi review/design reports onto it (reports survive closing the tab); `propose_*` tools in MCP. | API tests for staleness and dependency gating; browser test: an external proposal accepted into a map draft, then saved. |
| 4. Pi research runs | Budgeted server-orchestrated runs producing one proposal set; step display; cancellation. | Fixture-runner tests for budget enforcement, cancellation charging and provenance; one real synthetic run, as done for Pi review. |
| 5. Watches and batch intake | Map watches (inbox notices, no model calls); "Generate insights for N selected papers · N requests" with an explicit budget. | Tests for no model spend from watches; batch quota accounting. |

**Recommended order:** 0 → 1 → 2 first. They are small, change no AI behavior, and let the user's existing agents (Pi CLI, Codex, Claude Code) use the library right away through MCP. Phase 3 is the core of the redesign; phase 4 builds on it.

## Decisions for the owner

1. **External or internal first:** start with MCP access for your own agents (recommended), or with Pi research runs inside the app?
2. **Shared-library proposals:** may agent tokens propose public tags and metadata changes (reviewed by Admin/Editor), or only changes to the owner's private maps at first?
3. **PDF text for external agents:** keep it excluded (insights, abstracts and highlights only), or allow bounded excerpts for roles that can already read the PDF?
4. **MCP SDK:** hand-roll the stdio protocol with no new dependency (recommended, matches the project rule), or add the official MCP SDK for broader protocol coverage?
5. **Persisting reports:** move Pi review/design reports into the inbox so they survive closing the tab (recommended), or keep them transient as today?

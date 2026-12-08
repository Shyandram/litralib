# Pi review of research structure and arguments

Open **Pi review** in the Research canvas; on phones choose **More → Pi review**. Opening the panel checks access, runtime availability and remaining quota; it never calls a model. Add an optional review focus and select **Analyze with Pi · 1 request**. This explicitly saves the current draft and submits its saved map for review.

Pi reviews the overall research structure and argument: assumptions, disconnected branches, circular reasoning, unsupported causal steps, redundant claims, counterarguments and useful follow-up experiments. The report separates its overview, strengths, concerns, proposed edits and scope limitations. This is assistance in reasoning, not a fact-checking verdict or a confidence score.

Each proposal shows a reason, caveat, affected nodes and the proposed content or relationship. Inspect opens the referenced node. Accept changes only the local draft; Save persists it. Dismiss leaves the map unchanged. There is no bulk automatic cleanup. Supported edits are additions, revisions, compatible merges, node removals, and additions/removals of user-authored relationships. Source records, library papers, captured evidence, citation links and provenance links cannot be rewritten or deleted by these actions. Experimental observations cannot be rewritten or merged by Pi. Merges retain the complete original notes and rewire connections; a merge that cannot preserve them within the text limit is rejected. Removing a reasoning node does not delete paper evidence.

Accepted Pi additions/revisions carry an authorship marker in the node editor and Markdown export. Suggested experiments have stage **planned**, visibly distinct from recorded observations; users can set the stage after recording their own observations. Pi does not manufacture experimental outcomes. Existing observation records retain their prior meaning.

## Design guide

Pi can also help plan research before a map is built out. Choose **Design with Pi** on a question, claim, idea, statement or experiment node, or open **Pi review** and switch to **Design guide**. **Design from** names the starting node (or the whole map), and the optional **Design brief** (up to 1000 characters) states what you want to find out and your constraints: data, equipment, time or skills. **Design with Pi · 1 request** saves the map and makes one request, with the same access, quota, receipts, isolation, staleness and cancellation rules as a structure review. Opening the panel or switching modes never calls a model.

The report has a **Design overview**, **Already defined**, **Design risks to resolve** and numbered **Proposed design steps**. Steps can sharpen the question, state testable claims with what would challenge them, name competing explanations, plan experiments or analyses that would discriminate between claims (comparison, variables, controls, measurement), phrase evidence needs as questions to run **Find related evidence** on, and list next checks. Design guidance can only add nodes, add relationships and sharpen editable reasoning nodes; it cannot remove or merge anything, and experimental records stay protected. Proposed experiments are always **planned**, and Pi produces no results, papers or citations of its own.

A step may build on an earlier proposed step, for example an experiment that tests a proposed claim. Such a step names what it builds on and can be accepted only after that step is accepted; the new connection then points at the node you accepted. **Open in map** selects an accepted step's node so you can continue with Find related evidence. As with reviews, accepting changes only the local draft, **Save** persists it, and switching to **Structure review** hides the design report rather than mixing the two.

API: `POST /api/research/analyses` accepts `mode: "design"` and an optional `anchorId` (an existing question, claim, idea, statement or experiment node in the saved map). `focus` carries the design brief. Results report `mode` and `anchorId`. Usage receipts are titled "Research design guidance" and contain no map text or brief.

`node --test web/tests/research-analysis.test.mjs` covers design-mode parsing (step keys, forward references, additive-only edits), gated acceptance and API validation. `npm --prefix web run test:research-design` checks the browser flow at 1440 and 390px: anchoring from a node, the brief, gated steps, Open in map, mode switching, draft-only acceptance and saved planned experiments.

## Research runs

**Investigate with Pi** on a question, claim, idea, statement or experiment (or **Pi review → Research run**) starts a short research run on the saved map. **Investigate from** names the starting node, and an optional brief says what to look into. **Run research · up to 2 Pi requests** needs at least 2 requests left and then:

1. **Plan the study** (1 request): Pi proposes design steps and up to four evidence questions.
2. **Search your library** (no model call): LitraLib runs its local retrieval for each question and skips passages already kept on the map (at most 12 passages).
3. **Assess the evidence** (1 request): Pi says which passages support, challenge or give context for which step, and drafts an answer. This step is skipped, and not charged, when nothing was found.
4. **Prepare proposals** (no model call): everything is validated again and saved as one **Pi research run** set in the map's inbox.

The step list updates while the run works, and **Cancel analysis** stops it; requests already made still count. The results open in the same review dialog under **Run summary** and **Proposed steps and evidence**. Each kept passage shows the exact quote, re-read from the source (Pi cannot introduce passages or quotes of its own), and is recorded as proposed by Pi with a `Pi note:`. The draft answer cites papers by title and starts "Draft from a Pi research run; check every cited passage." Nothing changes on the map until you accept items and Save; if the saved map changes during a run, its results arrive out of date. Evidence comes only from your library by local text retrieval, so missing evidence is not proof that none exists.

API: `GET /api/research/runs` (access, availability, usage and `budget: 2`; no model call), `POST /api/research/runs` `{workspaceId, revision, anchorId?, brief?}`, `GET /api/research/runs/:id` (status, `steps`, `requestsUsed`, `proposalSetId`), `DELETE /api/research/runs/:id`. Usage receipts are titled "Research run · plan" and "Research run · assess" and contain no map text. `node --test web/tests/research-runs.test.mjs` covers charging, cancellation, skipped steps, references outside the run, already-kept passages and staleness; `npm --prefix web run test:research-run` covers the browser flow at 1440 and 390px.

## Map watches and batch insights

**Watch for new papers** (research map → More) is an opt-in watch on a saved map. When a paper is added to the library afterwards (directly, by PDF upload, or by JSON or BibTeX import), LitraLib compares its title and abstract with the map's question and node labels. A paper that shares at least three of the map's topic words, and at least a quarter of them, arrives in the map's inbox as **New paper match**: its abstract is proposed as Unresolved evidence connected to the node it shares the most words with. Matching is local and never calls a model or uses Pi requests. Each paper is suggested at most once per map, at most 5 suggestions wait per map, papers added before the watch started are ignored, replacing a duplicate does not count as a new paper, and deleting a map removes its watch. Matching by shared words can be wrong; check each suggestion. Watches are stored in `data/research-watches.json` (not part of system backups). API: `GET`, `PUT` and `DELETE /api/research/workspaces/:id/watch`; map lists include `watching`.

**Generate insights** in the library's selection bar creates Pi insights for up to 12 selected papers in one step. It first shows how many papers need an insight and asks to confirm "Generate insights for N papers · N Pi requests". Papers whose insight is current, and papers without a PDF or supported online source, are skipped and not charged; the batch starts only if enough requests are left. Papers are processed one at a time as ordinary insight requests with their own receipts; **Stop insights** stops before the next paper and cancels the one in progress. API: `GET /api/pi/batches/plan?ids=` (no charge), `POST /api/pi/batches` `{paperIds}`, `GET /api/pi/batches/:id`, `DELETE /api/pi/batches/:id`. Tests: `node --test web/tests/research-watches.test.mjs web/tests/pi-batches.test.mjs`, `npm --prefix web run test:research-watch` and `test:batch-insights`.

## Saved reports and the inbox

A finished review or design report is also saved as a **proposal set** in the map's inbox (**Inbox (N)** beside the status line, and **Research inbox** in the library sidebar), so closing the tab no longer loses it. Reopening a set shows the same report with the items already accepted or dismissed. A set stays acceptable while the saved map keeps the content and sources it was made for; once they change it is shown as out of date and its remaining items can only be dismissed. Sets are kept for 30 days and are removed with their map. Proposals from your own AI tools use the same inbox; see [Agent access](agent-access.md).

API: `GET /api/research/proposals?workspaceId=` lists sets with `state` (`current` or `stale`); `GET /api/research/proposals/:id`; `PATCH /api/research/proposals/:id/items/:itemId` with `{status: "accepted" | "dismissed"}`; `DELETE /api/research/proposals/:id` dismisses the remaining items. Map lists include `pendingProposals`. `npm --prefix web run test:research-inbox` checks the flow at 1440 and 390px.

## Input and validity

The server reads the account-owned saved workspace and validates its revision. Client-supplied quotes or snapshots are ignored. Input includes node types and text, explicit relationships, citation references, selected-paper metadata and current permitted captured excerpts. Outdated/restricted/missing excerpts are omitted. It does not include full PDFs, uncaptured library content, private paper notes/tags/chats or external web searches. Text and citation links are bounded and truncation is labeled in the model input; excessively dense maps fail before quota reservation. Structural recommendations may legitimately have no evidence citation, but returned node and evidence IDs must exist in the supplied map. Invented IDs, unsupported actions and edits to protected data fail validation.

The analysis is tied to semantic content and source state. Changing premises, nodes, relationships, observations or source versions invalidates it; moving nodes or running Auto layout does not. The browser blocks stale recommendations and rechecks the server before accepting each edit, including changes in another tab. Independently accepted edits can be combined in the local draft, with each action revalidating its targets. Saving semantic changes requires a fresh review before further old suggestions can be applied. Failed saves and revision conflicts retain the draft.

Reports are private, transient server jobs and remain in the browser tab for review. They are not saved as part of the map or its backups. Accepted edits persist normally after Save. Changing maps clears the panel and requests cancellation of a running review. Logout/account changes clear its private content. Cancel stops a pending job when available.

## Pi integration and API

The feature uses the existing Pi runner, [Admin-selected AI connection](ai-connection.md), isolated worker, permission checks, shared queue and usage receipts. It requires existing Pi question access, including the existing shared-insight rule for non-admin accounts. One accepted analysis reserves one `ask` request; failed or cancelled accepted work counts. Availability checks, denied/stale requests and failed preflight do not reserve quota. Receipts contain metadata only, not map text, focus or prompts. Restore pauses/cancels analysis and drains queues before changing stored data.

- `GET /api/research/analyses`: permissions, runtime availability and quota; no model call.
- `POST /api/research/analyses`: `{workspaceId, revision, focus?}`; returns an accepted job.
- `GET /api/research/analyses/:id`: owner-only status/report, rechecking semantic content and sources.
- `DELETE /api/research/analyses/:id`: owner-only cancellation.

No new dependencies, network destinations or credentials are introduced beyond the existing Pi setup.

## Verification and runtime requirements

`node --test web/tests/research-analysis.test.mjs` checks structured output and protected edits, source and ownership boundaries, quota/failed/cancelled jobs, preflight failures, stale map/source invalidation, layout-only compatibility, merge preservation, authored-plan markers and bounded input. The focused canvas/workspace/GraphRAG/layout suite also runs with it.

`npm --prefix web run test:research-analysis`, with the existing Playwright and Chromium path overrides, exercises 1440/768/390px and 320×568: explicit generation, inspect/accept/dismiss, unsaved draft behavior, persistence, staleness from local edits and another tab, cancellation, logout cleanup, horizontal overflow and unavailable-runtime controls. The runner returns controlled fixture JSON; these checks do not measure real model quality. Existing `test:research-map` and `test:research-graphrag` retain their workflows.

Pi requires a host supporting the existing isolation and Pi authentication. The earlier cloud environment failed its isolation preflight; the UI correctly disabled generation without consuming quota. On the current self-hosted host, `web/bin/pi-sandbox --check` reports Landlock ABI 8. A real isolated review on 2026-10-19 completed through the HTTP API using a synthetic two-node map: it identified the unsupported generalization and returned three validated recommendations. The test used a temporary library and usage receipt; no production research content was submitted. This confirms a live request on this host, not general model quality or availability on other hosts.

The focused server/model/layout/usage suite covers cancellation during backup restore and preservation of its receipt. The analysis, canvas and GraphRAG browser suites pass at four sizes. On the current self-hosted service, assets return 200, anonymous analysis access returns 401, and a real isolated synthetic-map review completed successfully as described above. The earlier cloud runtime blocker is historical deployment evidence.

Post-merge validation on 2026-10-19: 218 web unit/API tests, 9 reader/desktop server tests, and 15 browser suites passed. See [integration validation](integration-validation.md) for the combined scope and remaining limits.

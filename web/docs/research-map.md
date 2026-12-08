# Research canvas

Use the canvas to explore a question, compare explanations and preserve the evidence behind a working answer. It opens `/research.html` in a separate same-site tab, leaving the library and reading position available. Start from library Research, selected papers, a paper's **Use in research** action or Paper connections. Links contain IDs only.

Use **← Library** at the top left to return to the paper library in the current tab. Unsaved edits trigger the existing browser leave confirmation; cancelling keeps the draft. The original library tab is also still available when Research was opened separately. For an individual source, **Open source paper** opens its matching library record in a new tab.

## Build your reasoning

A new map starts empty. Add a Motivation (why the work matters), Challenge (what is hard or missing), Question, Claim, Statement, Experiment, Idea, Note, Answer or Next check. Experiments and ideas can come before questions. Motivation, Challenge, Claim and the other less common types are under **More types** in the palette.

- Desktop: drag a palette item to the canvas, right-click blank space to search node types, or use Ctrl/Command Enter. Tab on blank canvas also opens quick insertion; normal control navigation remains available.
- Tablet widths (701 to 1100px) keep the palette on one row that scrolls sideways, like phones; a faded right edge shows that more node types follow.
- A new map's details pane lists the usual loop (add a node, Find related evidence, Keep as evidence, Cite in answer, Save) below its quick starts. It is guidance only; any order works and no template is required.
- Phone: use **Map / Node details** to switch between the canvas and a full-height reading/editing pane. Selecting a node opens its details. Tap **＋ Node** for the type picker, or tap a palette item in Map. New-map details offer Ask a question, Record an observation and Explore an idea.
- Edit the label/details, then **Add node**. Distinct outlines and visible type labels distinguish node types without relying only on color.
- Drag nodes to arrange them. On desktop, enable **Connect** and drag between nodes; on phones use **More → Connect nodes** or the front-facing **Connect to…** action in the editor. Confirm a direction and a meaningful relationship such as motivates, tests or challenges.
- **Auto layout** arranges connected branches, shared dependencies, cycles and disconnected components. **Undo layout** restores the preceding arrangement. Both affect positions only.
- Right-click a node for edit, connect and delete actions; right-click an authored connection to edit or delete it. Blank-canvas right-click still opens node creation. Shift+F10 opens actions for the selected node. Escape closes the action menu. These menus stay on-screen on narrow layouts.
- **Delete** is also available beside the close button at the top of a selected node/connection's editor, including on phones. Deletions require confirmation and remain a draft until Save. Removing a node also removes its authored connections, not its saved evidence or library paper. Cited evidence cannot be deleted until its citations are removed. Paper removal is map-only and requires removing its saved evidence first. Automatic provenance/citation links are not independently deletable.

Paper nodes come from real library records. Experiment nodes separate setup/recorded observations from interpretation. Suggested next nodes are editable templates; only confirming Add node inserts them. They do not invoke a model or invent results.

**Fit graph** shows the whole map. The always-visible **− / percentage / +** controls zoom around the viewport center; click the percentage to return to 100% for reading. The percentage also follows wheel and pinch zoom. At overview scale, zoom in or select a node to read it. **Controls** contains the node picker and return-to-start action; its menu stays within the graph panel. Escape closes this menu.

Evidence nodes show the captured statement, not the paper title or your interpretation. Each has a separate source-paper node and provenance; select the evidence to read its complete statement and add your assessment. Similar statements from different papers remain separate source-backed records, and can support the same claim without being merged or automatically counted as independent confirmation. Saved AI insight statements remain labeled as secondary evidence, not quotations from the original paper.

## Find evidence without filling the canvas

Select a reasoning node and choose **Find related evidence**, now at the top of its editor rather than below its text fields. Selected-paper entry points initially scope retrieval to those papers; the scope control can use the whole library. Keeping the first source does not silently restrict later whole-library searches.

Search opens **Candidates**, a separate bounded panel. Its list scrolls independently; filter by paper title, passage or evidence label. Select a result to read the full passage and **Open source paper**. On a phone, **Back to candidates** restores the list position. Escape or **Close candidates** returns to the unchanged canvas. The compact **Candidates (count)** button beside the status reopens the latest results.

Only **Keep as evidence** inserts a passage into the map, initially Unresolved and linked to the originating node by informed by. Already-kept passages are labeled and cannot be captured repeatedly into that branch. The new evidence remains an unsaved map draft until **Save**.

Candidates never enter the graph, node picker, automatic layout, saved map, Markdown export or Pi map-review input. They exist only in the current tab. A new search replaces them; changing maps, deleting their originating branch, logging out or reloading clears them. Closing the panel or saving the current map retains them in that tab. To retain a candidate across sessions, keep its passage and save the map.

## Compare related papers

Select a library paper → **Show related papers**. This compares current permitted saved insight fields and shared topics across the library, using the same ranking as Paper connections. The top five results appear first; **Show more related papers** expands the list. The panel identifies papers already in this map. Results outside the map remain in the panel and do not add nodes or evidence.

Expand a result, then **Inspect matching insight excerpts** to read both sources under the matching dimension, their shared terms and save dates. Source titles open the library paper. Insight matches and topic-only matches have distinct labels. Similarity uses local text overlap; it does not establish agreement, citation relationships or a calibrated probability.

**View links on map** shows up to eight strongest related papers already in the map as dashed, undirected lines and returns phones to Map. Tap a line, or open the **similarity links · dashed lines** list, to compare the sources. The **Show similarity links on map** checkbox hides or restores them. Selecting another node, refreshing source data, switching maps or ending the session clears the comparison. **Refresh related papers** obtains current permissions and source versions.

Similarity exploration makes no model requests and does not mark the map dirty. These computed links and excerpt previews never become authored connections, saved evidence, Markdown content or Pi review input. To use an insight as evidence, capture its passage through the existing evidence controls and assess it yourself.

## Storyline: build the argument as a list

A map opens on its **Storyline**, a short list of plain questions you answer by typing. **Map / Storyline** at the top of the board switches to the canvas, which shows the same points, connected and laid out for you. Nothing extra is stored: the list is worked out from node types, connections and positions each time, shows the current draft (including unsaved edits), and switching views never marks the map as changed. A Writer link to a point (`research.html?id=…&node=…`) opens the Storyline with that point chosen and scrolled into view; **Show on map** shows it on the canvas.

| Section | Prompts (what each line makes) | Also listed |
|---|---|---|
| Introduction | What are you asking? (on a free canvas a Question node, the first naming an untitled map; on a classic map a sub-question) · Why does it matter? (Motivation) · What is hard or missing? (Challenge) · What do you claim? (Claim) | |
| Related work | none | Saved passages and papers under the Challenge or Claim they inform; the rest under Background |
| Approach | What is your idea? (Idea) | Statements |
| Experiments | How will you test it? (Experiment, planned) | |
| Conclusion | What is the answer so far? · What will you check next? (on a classic map the working answer and next checks while empty, otherwise Answer and Next nodes) | |

- **Type and press Enter** to add a point. An empty prompt shows an example in grey. Click a point's text to edit it in place (Enter keeps it, Escape puts the old text back). A chosen point offers **Details** (the usual editor), **Show on map**, **Move up / Move down** (also Alt+↑/↓), **Move to…** another prompt (choose the prompt, then **Move**; this changes its type) and **Delete**. Delete asks first when the point has evidence under it, details, any connection drawn by hand, or may be written in a Writer project, and always for the working answer or next check. A save, or leaving the page, first keeps an edit still open in place; a line typed but not entered is not added. Enter and Escape are left to an input method while it is composing.
- **Connections made for you.** Each point gets the one connection its place implies: Motivation "motivates", Challenge "challenges" and Claim "answers" the map's question; an Idea "addresses" the Challenge it was added under (its "Add an idea for this" line), otherwise the question; an Experiment "tests" the Claim or Idea it was added under, otherwise the newest Idea, else the newest Claim. A point added before there is a question is connected when the first question arrives. Connections you draw on the map are never changed or removed by the list; Move to… replaces only the list's own connection.
- **Evidence under a point.** Each Challenge and Claim has an **Add evidence** line that searches this map's saved passages, excerpts of its papers not kept yet, and its papers, on the page with no request. Choosing an excerpt keeps it as an Unresolved passage. Filing adds a "supports" connection. **Remove from this point** removes only what the list filed (a passage that came with its filed paper leaves with that paper); evidence connected by hand is changed in the map view.
- **Placement and Tidy up.** New points are placed in storyline columns (motivations and challenges, question and claims, ideas, experiments, answer and next checks, notes) below the points already there; existing points never move. **Tidy up** in the map view lays out every point again in storyline order, and asks first when any point was placed by hand (its saved place differs from its own position; a point with no position of its own was placed by the map). Undo layout puts them back.
- **Limits in words.** At 60 points the add lines close and say so; at 180 connections a point is added without its connection, and evidence cannot be filed until one is removed. Saving never fails because of a list edit.
- **Add to map** from a paper page, or **Keep as evidence** on a highlight in the paper view's Notes, asks which map and, optionally, under which Challenge or Claim. The server checks the point and the limits again.
- Inside a group, a node comes after any node of the same group that connects to it; otherwise top to bottom, then left to right, by position. Notes are listed last under **Not in the storyline**; Statements and Notes stay editable there.
- All map text is shown as plain text. The list never asks a model for anything.
- For maintainers: a connection counts as the list's own while its ID is `<point id>-11ed00000000` (or `…-11ed00000000-<n>`) with the point as its source and the rule's relation word, or for filed evidence `<passage or paper id>-<point id>` with "supports"; any other connection, or one whose relation was renamed, is the author's. No marker is stored.

**More → Export brief** follows the same order, with every node ID, authorship line, experiment stage, interpretation, relationship and source record the export had before. A map with no free canvas exports exactly as it did.

## Assess, cite and save

For a saved passage, choose Supports, Challenges, Context or Unresolved and write your own interpretation. Abstracts, original PDF highlights and saved AI insights retain distinct source labels. A current source record is not a scientific truth verdict.

**Cite in answer** inserts a stable evidence reference into an Answer node. Source actions lead back to the saved passage/library paper. Changed, restricted or missing sources remain labeled. Missing counterevidence in a map does not establish that none exists in the literature.

**Save** is explicit and revision checked. Failed requests and conflicting saves retain the draft. **More** contains rename, source refresh, export and deletion. Markdown export includes saved interpretations, relationships, observations and source snapshots, with current access rechecked.

## Optional Pi review

Open **Pi review** (on phones: **More → Pi review**) to check availability without a model call. **Analyze with Pi · 1 request** explicitly saves and submits the permitted saved map for structure/argument review. Inspect proposals and accept or dismiss them individually. Accepted edits change the draft; Save persists them. Quotes, provenance and experimental observations are protected, and proposed experiments are marked planned. See [Pi review](research-analysis.md).

## Storage and compatibility

Maps are account-private entries in `settings.json`, included in administrative full metadata backups. Visitors cannot open them. Identity is rechecked before API operations and on focus; logout, account change and idle locking clear private content, including candidate previews.

Each account can save 30 maps. A map supports 12 papers, 12 legacy subquestions, 80 saved passages, 60 typed custom nodes, 180 explicit connections and bounded positions. The server validates identity, revisions, node/edge IDs, endpoints and source versions. Clients omitting `canvas` preserve existing canvas data.

Legacy investigations retain their question/subquestion tree when opened in the canvas. The comparison workbench is available under Paper connections → Options → Advanced investigation and preserves custom canvas data on save. Independent-reader key-owned questions remain separate from Web account-owned maps.

The canvas is a research editor. It does not implement draw.io XML import, arbitrary vector shapes, resizing/grouping or a general edit-history stack; Undo layout restores only the last layout operation.

## Verification

`npm --prefix web run test:research-map` checks 1440/768/390px and 320×568. Coverage includes experiment-first creation, editable templates, retrieval and explicit capture, 120-result candidate filtering/scrolling/reopening, unchanged canvas nodes, source links, duplicate protection, assessments, citations, layout/undo, persistence/export, conflicts, source scope and session cleanup. Checks also cover actual return-to-library navigation, unsaved-leave cancellation, phone view switching and immediate visibility of Find related evidence. Desktop checks include real palette drop, node dragging and drag-to-connect. No implicit model requests are allowed.

Model/layout/workspace/GraphRAG and Pi-review tests cover limits, ownership, source validation, source changes, backups, protected edits and usage. See [integration validation](integration-validation.md). These are Chromium and server checks; physical phones, Firefox/Safari and native Electron windows remain outside current validation.

`npm --prefix web run test:paper-relations` checks the shared comparison at 1440/768/390/320px: content-first ranking, paired excerpts, topic fallback, stale insight exclusion, safe titles, real dashed undirected edges, keyboard-accessible edge list, retry, late replies after navigation, no implicit writes and no derived links/evidence in a saved map.


`npm --prefix web run test:research-storyline` checks the Storyline at 1440, 390 and 320px: that every map opens on it (a Writer `&node=` link chooses and scrolls to its point), section and group order, building a whole connected map from the keyboard alone, editing, moving and deleting without saving, filing evidence, 44px phone targets with no sideways scroll, the 60-point and 180-connection limits, Tidy up asking first, old maps opening and saving unchanged, export order, Writer's outline of a map the list made, text shown literally, and that nothing is sent to a model.

## Workspace usability

The map keeps document selection and saving in the header, node types above the canvas, and zoom/navigation below it. Auto layout is separate from node creation. A persistent status label distinguishes a new map, unsaved changes, active work and a privately saved map; Ctrl/Cmd+S saves the current draft. Saving remains explicit.

An empty canvas offers **Ask a question** and **Add a library paper**. On desktop the inspector puts editable content before exploration actions; on phones **Find related evidence** stays immediately reachable. Small maps fit at no more than 100% scale. Larger maps retain overview zoom and a reminder to zoom in to read labels.

Node search explains an empty result and closes with Escape, including when text is entered. More closes on Escape or a click outside. Normal Tab navigation is preserved; Tab creates a node only when the canvas itself has focus. Ctrl/Cmd+Enter also opens node creation.

Run `npm --prefix web run test:research-ux` for login background bounds, quick start, keyboard saving, persistence, menus and focus-navigation checks at 320–1440px in light/dark themes. Existing map, zoom and glass browser suites cover evidence/citation workflows and contrast/transparency fallbacks. This validation uses browser automation and visual inspection, not a participant usability study.

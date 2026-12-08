# Mobile comparison-workbench flow

This records the retained **Paper connections → Options → Advanced investigation** interface. The current primary interface is the [Research canvas](research-map.md), whose candidate search results use a separate mobile panel and never fill the canvas automatically.

The user reported that Research questions had a poor phone layout and was difficult to understand. This review uses that report, browser reproduction and inspection of task completion. It is not a comparative study with recruited participants.

## Observed problems

- The first view combined file management, question editing, optional subquestions, four view modes and comparison controls before establishing what to do first.
- Starting graph retrieval required entering a question, switching modes and pressing another search button.
- At a 390 × 844 viewport, the first evidence inspector started around y=1,447. A large graph and controls appeared before readable evidence.
- Opening a graph node on a narrow screen updated an inspector further down the page, so the result of tapping was easy to miss.
- Technical counts, duplicate question fields and graph controls competed with the research question. The library's add/search toolbar occupied additional phone space during the investigation.

## Revised task journey

| Step | Visible action | Result |
| --- | --- | --- |
| Ask | Enter a question; **Find relevant papers** | One action starts retrieval. Optional subquestions and manual paper selection stay available. |
| Read | Pick a paper card; **Read evidence** | A phone reading sheet shows its source passages with readable text. |
| Keep | **Save passage** | Immediate confirmation and **Review saved evidence** lead to the saved note. |
| Interpret | **Saved evidence** | Assign a subquestion and record Supports, Challenges, Context or Unresolved. |
| Answer | **My answer**, then **Save** | Keep a working answer and next steps. |

The three primary tabs describe these tasks: Find papers, Saved evidence and My answer. Comparison is reached through the selected-paper action or optional manual selection; the question map is reached from saved evidence. **My questions** contains saved investigations, New and Export. Phone results default to paper cards, with an explicit Graph switch; larger screens retain their graph entry. Zoom and node selection live under Controls. The main library add/search toolbar is hidden only on normal narrow-screen research workspaces, while Library navigation remains accessible.

Reading sheets use a native modal dialog, a single scrollable reading body, 15px passage text and touch-sized actions. Back to results restores the prior result position. Graph fullscreen mode and its source inspector remain available. Very long paper titles and previews are visually bounded on cards; the reading sheet retains the full title and passage.

Two asynchronous behaviors were also corrected: slow loading of saved investigations no longer rebuilds the user's active search, and saving a question no longer resets its results. Entering a question and immediately searching remains usable while the saved-question request is delayed.

## Validation

`npm run test:research-mobile` covers 320 × 568, 390 × 844, 430 × 932, 768 × 1024 and 1440 × 1000 in Chromium, with touch input enabled on phone widths. Tasks check:

- The initial primary action is visible, optional subquestions are collapsed, and workflow tabs do not appear before starting.
- One action produces one retrieval request. Paper results become visible within the first viewport rather than following a graph.
- Delaying saved-question loading does not reopen the question editor or discard results.
- A passage can be read, saved, reviewed and used in a working answer; the investigation can be saved.
- Returning from the reading sheet preserves list position; passage text is at least 15px.
- Graph nodes, fullscreen return, keyboard Escape and horizontal overflow remain usable.
- The flow makes zero Pi requests unless optional AI synthesis is explicitly requested.

The exact staged version passes 201/201 web tests in an isolated checkout. The existing investigation and GraphRAG browser tests additionally exercise optional subquestions, manual comparison, evidence assessments, saved-question reopening, Markdown export, cited AI draft import and logout through the new controls, at 1440, 768, 390 and 320px. The mobile task test also uses long titles and author lists. These checks establish behavior and layout constraints, not that every user will understand the flow without further feedback. Physical-device Safari and a moderated usability study have not been performed.

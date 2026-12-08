# LitraLib: from a shared library to a traceable research answer

## Product scope and direction

This project includes the LitraLib web library, its reading and research workspaces, browser capture, import/export compatibility, and an independent browser PDF reader. The earlier `desktop/` experiment remains in the repository; Paperlib's original desktop application is not included. The current delivery priority is web; Windows/macOS/Linux installers are future work.

The core job is: **collect relevant papers, understand the conditions behind their claims, and develop an answer whose evidence can be inspected later.** A lab member preparing related work or evaluating a method should be able to explain which original passages, abstracts or saved insights support their answer, which challenge it, and what to check next.

The intended differentiation is the combination of a shared paper collection and a private, source-linked reasoning trail. These are product decisions grounded in the implemented workflow, not a claim of market exclusivity or a completed competitive study. Existing product/source reviews are recorded in [reader direction](reader/PRODUCT.md), [paper connections survey](web/docs/paper-connections-survey.md), and [question investigations](web/docs/question-investigations.md).

| Product promise | Concrete behavior | What to preserve |
| --- | --- | --- |
| A shared library, with personal research judgment | Capture and discover papers together; tags, investigations and permitted content follow their existing privacy scopes. | Account and role boundaries. Reader keys and LitraLib accounts are separate. |
| Reading serves a question | Start from a library question, a selected group of papers, one paper's details, or a selected original passage. | A blank question must not silently inherit a bulk selection. A paper action must seed only that paper. |
| Conclusions keep their evidence | Saved passages have versions and source labels; answer citations lead back to evidence/source actions. | Original quotes, AI summaries and the researcher's interpretation stay distinguishable. |
| Counterevidence and changes remain visible | Evidence check shows current supports/challenges/unassessed passages and changed/unavailable sources, with review filters and a next action. | Counts are not confidence, consensus or completeness. No challenging passages saved does not mean no counterevidence exists. |
| AI assistance is an explicit choice | Retrieval, evidence assessment, citations and review need no new model call. | Existing model consent, usage accounting and sandboxing. |
| Local PDF reading is useful on its own | Independent reader keeps PDFs in the browser and can sync chosen marks/research through a private key. | No automatic PDF upload or database lookup; no claim that browser storage is permanent backup. |

## Candidates and saved reasoning

Discovery results belong in a separate Candidates panel, with filtering, scrolling, source preview and a compact count/reopen action. The research canvas contains only the user's reasoning, selected library records and explicitly kept evidence. Candidate count must not enlarge the graph or change its arrangement. Only keeping a passage adds it to the draft; Save persists it. Results remain transient in the current tab/map and are excluded from export and Pi map-review input. See [Research canvas](web/docs/research-map.md).

## A coherent user journey

1. **Collect and orient.** The library explains the next research action alongside collection management. A visible Start a question entry works on phones as well as desktop. Bulk Investigate selected and paper-level Use in research remove the need to find these actions in secondary menus.
2. **Read and keep.** In the independent reader, select text and choose Add to question. It saves a normal local mark, opens the question, and lets the user confirm capture. Look up citation sends selected text into References without creating an annotation or contacting a database automatically. The active question remains visible while reading.
3. **Assess.** Both products share the evidence-review logic. Only current sources contribute to assessment counts. Users can narrow to unresolved, supporting, challenging or changed sources, with an explicit empty state. Filtering preserves interpretations and draft answers.
4. **Write and revisit.** Cite saved evidence in the working answer and inspect it again through source actions. Retain uncertainty and the next discriminating observation. Save or export the brief with provenance.

The independent reader separates Gather, Assess and Write into keyboard-accessible steps, remembers the last question ID after checking it against the current key's accessible list, and keeps Save/Export available. LitraLib Research now opens a separate, map-first browser tab with one selected-node editor. Its previous Find papers / Saved evidence / My answer interface remains available under Advanced investigation. Shared review language and logic connect the experiences without implying shared authentication or migrated workspaces.

## This iteration's UX acceptance criteria

- Library, selected-paper and paper-detail entry points have explicit, predictable scope.
- Research actions do not reserve AI quota or make model requests.
- Current assessment counts exclude outdated, missing and restricted sources. Changed captures remain visible for inspection.
- An evidence filter never destroys a draft. An empty filtered view explains what it means.
- Citation actions retain stable finding IDs and return to inspectable evidence.
- Selected-text actions fit the viewport, including on phones; citation lookup does not add an unwanted mark.
- Question steps and save state are apparent. Leaving an unsaved investigation retains its existing guard.
- Light/dark LitraLib views and desktop/mobile workflows remain usable.

These checks establish implementation behavior. Follow-up usability work should measure whether people can complete a first question without explanation, retrieve an answer's source, identify changed evidence, and capture a counterexample. No completion-rate or satisfaction improvement is claimed without observing users.

## Boundaries and follow-up priorities

The two research stores are still separate. A later bridge needs explicit identity mapping, user-selected import and source-version handling; reusing a retrieval engine does not transfer account-owned investigations. Other follow-ups include better original-PDF navigation in the main research workbench, bibliography resolution beyond embedded/numbered references, offline/back-up UX, and desktop packaging. Maintain Paperlib attribution and compatibility rather than renaming upstream interfaces or environment variables throughout the repository.

Validation for this iteration is documented in [the UX change record](web/docs/evidence-journey-ux.md). Cloud limitations for Pi isolation and live Crossref access are recorded there separately from the verified interaction flows.

## Map-first Research update

Research is now a dedicated diagram-editor tab on the same website, using the existing account/session. Users drag or quick-insert their own question, claim, statement, experiment, idea, note, answer and next-check nodes and connect them with named relationships. A map can begin with experimental observations that later motivate a question. Suggested prompts require review and explicit addition. One-click layout organizes branches and can restore the previous arrangement. Type labels and shapes distinguish claims, statements and real library papers. Source-backed evidence and stable citations connect the research reasoning to original material. The library remains in its original tab; optional comparison and AI controls remain in Advanced investigation. See [Research canvas](web/docs/research-map.md).

## Assisted critique of research reasoning

The canvas now offers explicit Pi review of its overall structure and arguments, including missing assumptions, counterarguments, duplicate claims and proposed experiments. Recommendations can add, revise, merge or remove reasoning nodes and relationships; users inspect reasons and proposed content before accepting each edit into an unsaved draft. Saved evidence and original observations remain protected, merged notes retain their originals, and stale recommendations are blocked. Pi-proposed experiments remain plans until the user records observations. This makes reasoning review part of the source-linked workflow without equating an AI critique with verified scientific truth. [Implementation and verification](web/docs/research-analysis.md) distinguish controlled-runner tests from the cloud kernel limitation preventing live Pi calls.

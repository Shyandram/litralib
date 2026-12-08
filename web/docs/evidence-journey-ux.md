# From reading to an inspectable answer

The product direction is [PRODUCT.md](../../PRODUCT.md): a shared collection supports private research reasoning, with source passages and interpretation kept distinct.

## Current journey

1. **Collect and orient.** Start Research from the library, selected papers or one paper's Use in research action. A blank map does not inherit an implicit selection. Paper-level actions seed only that paper.
2. **Develop the map.** Create question, claim, statement, experiment, idea, note or answer nodes. Name relationships and arrange the map manually or with Auto layout. No fixed question-first scaffold is required.
3. **Review candidates separately.** Find related evidence opens the Candidates panel. A bounded scrolling list, filter and passage preview handle many results without adding them to the canvas. Close/reopen through the count button. Only explicit Keep as evidence inserts a passage; it still needs Save to persist.
4. **Assess and write.** Captures begin Unresolved. Your assessment and interpretation remain separate from the quote. Stable answer citations reopen saved evidence; changed or unavailable sources remain visible. Assessment counts are not confidence scores.
5. **Ask for critique when needed.** Pi review is explicit and metered. Each proposed edit is inspectable; acceptance changes the draft. It cannot rewrite original evidence or manufacture observations.

## Reading paths

The account-based reader preserves paper/page/zoom while opening details, discussion and source-linked research actions. Private annotations retain document version and account identity. Sidebar collapse expands reading space without recreating the document.

The independent reader keeps original PDFs in browser storage. Select text → Add to question captures a synced mark into key-owned research. Gather/Assess/Write, evidence filters, citations and source reopening preserve the same distinction between a source and an interpretation. Look up citation prepares an explicit reference lookup; opening a PDF does not contact Crossref automatically. Shared evidence-review helpers serve both products, while storage and authentication remain separate.

## Mobile map and selected-node content

Phones now use explicit Map / Node details views instead of a cramped canvas/editor split. Selecting a node opens a full editing pane, with Find related evidence and Connect to… before the fields. The compact header keeps Library, Add node, Save and More visible; mobile Pi review and connection forms remain in More. The back-to-library link uses normal navigation and the existing unsaved-leave confirmation. Uniform 12px control corners and 20px panel/canvas corners soften the tools while semantic node shapes and source labels remain intact.

## Candidate panel behavior on phones

The initial panel shows the candidate list. Selecting a row opens a readable passage preview with Keep as evidence and Open source paper. Back to candidates restores the list position. The Close action remains outside the scrolling content. Filtering and viewing candidates make no model requests, and unsaved results remain available only within the same tab/map until replaced or cleared.

## Verification and limits

The integration baseline passed 218 Web tests, 9 reader/desktop server tests and 15 Chromium suites. The candidate update extends the canvas suite with 120-result filtering, scrolling/reopening, source links, no graph-node insertion, capture and duplicate protection at 1440/768/390/320px. Session changes clear private content and transient candidates. See [integration validation](integration-validation.md).

On the self-hosted host, a real isolated Pi review and exact Crossref DOI lookup succeeded. Earlier cloud isolation/network failures were deployment-specific and should not be read as current host status. A successful live check is not a broad model-quality benchmark. Physical-device Safari/Firefox, native Electron windows and moderated usability studies remain unverified.

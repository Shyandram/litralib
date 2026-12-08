# TODOs and source candidates

Upload review.tex, refs.bib and notes.md, and choose review.tex as the native main document. Open Submission checklist, then Scan source checks. The example has27 TODO locations (25 Markdown comments and2 TeX markers), one unreferenced label location sec:unused, and one uncited entry unused. The cited child entry needs its parent crossref, so parent is not an uncited candidate. Adding `\nocite{*}` makes every bibliography entry used in this literal check.

Filter by polish to find the TeX TODO and choose it to open the exact source line. Switch Source check kind to review labels or bibliography entries. Next findings pages through the Markdown TODOs. Reader access can scan and jump. Editing source while the report is open requires scanning again before jumping.

These are static review candidates, not automatic cleanup. Source files are unchanged. TODO rules are lexical and may flag examples; macro/package/conditional behavior is not executed. Markdown contributes TODOs, not TeX symbol uses. Project-local .research sources are excluded. Incomplete source selection, dynamic arguments, parse bounds and list caps are shown. A zero count does not establish submission readiness. The markup-looking text in this example remains literal text in the interface. No provider/model call is used.

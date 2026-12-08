# Source reference example

Create a blank native Writer project and upload main.tex, references.bib and the sections/method.tex folder. Choose main.tex as the main document, then compile normally. All metadata is synthetic; no library token, external lookup or model call is needed.

In source mode, hover writerReferenceExample or put the caret inside its citation key and use **Source reference** or **Alt+Enter**. The card reads the real project bibliography. Choose **Open source** to reach its current entry. Do the same for sec:writerMethod to reach the other source file, and for sec:writerOverview to test a definition in the current file. Escape closes keyboard reference help.

For an intentional missing-source example, temporarily change the citation key to missingExample. For an ambiguity example, copy the entry with the same key into a second bibliography file, refresh context and choose which source to review. Malformed or excluded sources produce an incomplete-coverage notice rather than a claim that a definition is absent. Remove deliberate duplicates before compiling a final bibliography.

This resolves literal project source. It does not verify publications, evaluate arbitrary BibTeX expressions or TeX macros, or provide the later full reference-audit workflow. An outdated source is refreshed before navigation; if its live document changes during opening, the jump is refused and a notice asks you to retry. Current limits and acceptance commands are documented in the source-context design and integration validation docs.

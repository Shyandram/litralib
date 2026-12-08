# Writer semantic highlights

Upload main.tex and choose it as the native project's main document. Select First phrase to check., then open Highlights from the source toolbar (or Alt+Shift+H). On first use, explicitly select Add this package line to the main document with the highlight, then choose To check. The tool adds xcolor at the end of the main preamble and the colorbox in one native edit. Undo restores both together. Recompile to see the printed highlight.

Reopen with the caret inside the marked text to recolor or remove its wrapper. Removing a wrapper preserves its text and leaves an existing package declaration alone. Use Highlights in this document to select a recognized mark. Reader access can inspect/select marks, while source edits require writer access. Meanings and recent custom colors belong to the current Writer account in this browser; only the TeX color/text is shared with collaborators.

For a selected child file, xcolor must already be declared in the main preamble (including literal preamble inputs), or you must explicitly confirm your class/main preamble loads it. The tool never silently edits another file. Comments, macro definitions and literal code are ignored. Complete inline math/reference tokens may remain inside a marked passage; partial structures, environments, comments and paragraph breaks are refused. Colorboxes are inline boxes, so keep highlights short; they do not provide paragraph wrapping in the PDF. Changing source, selection, root or permissions while the palette is open requires refreshing the selection.

The default Keep tone is neutral sand rather than green. Existing named/hl marks are recognized for inspection/removal without guessing their rendered color. No provider/model call or new project store is used.

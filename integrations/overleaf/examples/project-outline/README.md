# Project outline example

Upload these TeX files to a native Writer project with the same folder structure, and set main.tex as its main document in the normal project settings. Open **Project outline** from the source toolbar.

The outline reads Introduction, Method and training, Checks, Acknowledgments, Discussion and Additional details, in source order across files. It uses the short introduction title, leaves Acknowledgments unnumbered and switches the appendix to A. Comments, macro definitions and literal examples do not create sections. Select a section or use Arrow keys and Enter to open its actual file/line.

Filter by title/file, refresh after source edits, or choose notes.tex as the temporary starting file to inspect an unlinked file. The outline selector changes this view without changing the main document used for compilation. The default option reads the current project main document again. A changed main document or source while a jump is pending refuses the stale jump and asks for refresh.

This is a static source outline. It does not execute packages, conditionals, dynamic includes or custom counters, and it does not prove what a PDF contains. Missing/cyclic/unread links and source/outline limits remain visible in coverage details. It uses the existing authorized project sources and native navigation: no model/provider call, new project store or source edit is involved.

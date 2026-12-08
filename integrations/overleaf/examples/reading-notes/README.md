# Reading notes beside the draft

Read what you already know about a cited paper without leaving Writer, and put a chosen piece into the draft with its source.

## Try it

1. Link a paper to a citation key (LitraLib tab → **References from your library**, see `../library-references/`).
2. In the linked list, choose **Reading notes** on that key. Three groups appear, always labelled:
   - **From the paper** (Original): the abstract.
   - **Your notes** (Personal): your page notes and highlight comments from the LitraLib reader. Only you see them here.
   - **Generated summary** (Pi, not reviewed): the saved Pi summary, marked **Outdated** when the paper changed after it was made.
3. Place the cursor in a `.tex` file and press an insert button.

Writer types the item as comment lines, one ordinary edit (collaborators see it live, History records it, **Ctrl+Z** removes it):

```latex
% My note, PDF p. 3 — Fixture Tone Mapping for Night Scenes [author2026fixture]
% Tone first, then curves.
% LitraLib: https://paperlib.example/#read=…&page=3&source=pdf&annotation=…
```

- Comment lines never appear in the PDF and cannot break the compile; uncomment or rewrite what you want to keep.
- The first line always says what kind it is. Generated text says `not reviewed` and whether it is current.
- Inserted in the middle of a line, the note starts on its own line; the rest of your line stays as it was.
- Anything you insert is visible to the project's collaborators. Nothing is inserted unless you press the button.

## Limits

- Writer stores nothing for reading notes and adds no files.
- Only saved summaries are shown; Writer never asks Pi to make one.

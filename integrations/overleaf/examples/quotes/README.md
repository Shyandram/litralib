# Quotes from your highlights

Quote passages you highlighted in the LitraLib reader and jump from the draft back to the exact highlight.

## Try it

1. In LitraLib, open a paper's PDF and highlight a passage (optionally add a comment: that is your private note).
2. In Writer, link the paper to a citation key (LitraLib tab → **References from your library**, see `../library-references/`).
3. Open the `.tex` file and place the cursor where the quote goes.
4. In the linked list, choose **Quote a highlight** on that key, then **Insert at cursor**.

Writer types, as one ordinary edit (collaborators see it live, History records it, **Ctrl+Z** removes it):

```latex
``Tone fell 50\% \& the first estimation step\_2 converged.''~\cite{author2026fixture}
% litralib:quote k3m7q2xa
```

- The quote is cleaned for PDF artefacts (ligatures such as ﬁ, line-break hyphenation) and escaped, so `%`, `&`, `_`, `$` cannot break the compile or comment out the citation.
- Inserted in the middle of a line, it starts on a new line; the rest of your line stays as it was.
- With csquotes loaded, `\enquote{…}` is used instead of ``` ``…'' ```.
- **Add the PDF page to the citation** gives `\cite[PDF p.~7]{key}`. It is the PDF page, which may differ from the printed page number, so it is off by default.
- **Include my note in the draft** adds your highlight comment as `% Note: …` lines. Without it, your note never leaves the library.
- The `% litralib:quote` line is a comment: it does not appear in the PDF. Keep it if you want Writer to find the quote again.

## Quotes in this project

Each quote shows its citation key, PDF page and state:

| State | Who sees it | Meaning |
| --- | --- | --- |
| Your highlight | the person who inserted it | The highlight still exists; **Open highlight in LitraLib** opens the reader at that page and outlines it. |
| Highlight deleted | the person who inserted it | The highlight was removed in the library. The quote text stays in the draft. |
| Paper available / Not available to you | everyone else | Only whether *you* can read the paper. Collaborators never see someone else's highlights, notes or whether they changed. **Open page in LitraLib** opens the paper at that page. |
| Quote removed from the draft | everyone | The marker is gone (deleted or undone). **Forget** drops it from the list. |
| Marker appears twice | everyone | A copy of the marker exists; remove one. |

**Show in draft** jumps to the quote.

## Limits

- Only highlights on the paper's PDF or its online PDF copies (not slides or page notes).
- Library highlights cannot change their text, so there is no "highlight edited" state.
- Writer stores the marker, paper, highlight ID, PDF version and page; never the quote text or your note.

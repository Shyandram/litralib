# Sections linked to your research maps

Link a section of your manuscript to a part of one of your LitraLib research maps (the question, a sub-question, a finding, a canvas node, the answer or the next steps). When that part of the map changes, Writer tells you and shows what changed. It never rewrites your prose.

## Try it

1. In LitraLib, open a research map and save it (for example, add a sub-question "Pilot result: accuracy +1.2 points").
2. In Writer, open the project's LitraLib tab. Under **Sections linked to research maps**, choose **Link a section to a map**.
3. Choose the map, the part of the map and a section heading from the project outline, then **Link section**.

Writer types one comment line under the heading, as one ordinary edit (collaborators see it live, History records it, **Ctrl+Z** removes it):

```latex
\section{Method}\label{sec:method}
% litralib:map q7k2m4xa
We map tone adaptively ...
```

- The heading must be on its own line; only `\label{…}` and a comment may follow it.
- Rename or move the heading as you like: the marker identifies the link. If the marker sits under prose instead of a heading, the list says **Not under a heading**.
- The comment does not appear in the PDF.

## What the list shows

| State | Who sees it | Meaning |
| --- | --- | --- |
| Up to date | the person who linked it | The map part is unchanged since you linked or last reviewed it. **Open in LitraLib** opens the map with that part selected. |
| Map changed | the person who linked it | **Compare with the map** shows the part as it was and as it is now. Edit your section if needed, then **Mark reviewed**. The draft is not changed. Edits elsewhere in the map do not count. |
| Removed from the map | the person who linked it | That part (or the whole map) was deleted. |
| Library unreachable | the person who linked it | Retry later. |
| Research link | everyone else | Only that the section has a link. Collaborators never see which map, which part, its text or the library link. |
| Marker removed from the draft / Marker appears twice | everyone | The comment line was deleted or copied. **Forget** drops a link whose marker is gone. |

**Show section** jumps to the marker.

## In LitraLib: Used in Writer

On the research map page, **Used in Writer** lists your own linked sections (project and heading, with a Writer link and a button that selects the map part). Only you see it, and only for projects your Writer account can still open.

## Limits and storage

- Your own maps only. Links are per library account; a collaborator who links the same section to their own map gets a separate marker.
- Writer stores the marker, map and part IDs, a content version and the part's label and text when you linked or last reviewed it (for the comparison; a sub-question's wording is its label, a finding's label is your reading note). Both are returned only to you and deleted with **Forget** or when the project is deleted.
- The older **Research maps and token access** import (a Markdown snapshot shared with collaborators) still works.

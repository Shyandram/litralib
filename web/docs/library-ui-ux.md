# Library visual and UX review — 6 November 2026

This pass improves the library's visual hierarchy and reduces the work needed to read a paper or inspect its connections. It builds on the earlier [workflow improvements](usability-improvements.md).

## Findings and changes

| Observed issue | UX consequence | Implemented change |
| --- | --- | --- |
| Neutral gray styling gave primary, secondary and destructive actions similar emphasis | The next action was harder to distinguish | Slate primary actions, quieter secondary buttons, red destructive states, clear pressed and keyboard-focus states; matching light/dark surfaces |
| The row's “More” button opened the edit form directly | The label implied a menu that did not exist | The visible label is now **Edit**, matching its accessible name and action |
| Reading and connections usually required opening paper details first | Two clicks along the ordinary row-to-details route | **Read PDF / Read online** and **Connections** are available directly in each applicable row; full details remain available through the title |
| Fixed comfortable spacing was the only browsing density | More scrolling when scanning a collection | **Compact** reduces row spacing and hides the repeated owner line; it preserves authors, titles, tags and actions. The preference persists locally without refetching or rebuilding paper rows |
| Mobile header instructions repeated the research invitation | The first paper could be pushed below a short screen | Shorter mobile header, compact sort controls and one research entry action; the first title is visible at the tested 320×568 viewport |
| At 768px, the expanded sidebar left too little room for the table | Titles wrapped almost word by word and could collide with tags | The paper area switches to cards below 620px of **available pane width**, including when details are open. Tablet search gets its own usable-width row |
| Hover movement, blur and inconsistent action treatment added visual noise | Dense controls felt less stable | Buttons remain in place, share corner/spacing treatment, and use color/border feedback. Navigation uses solid or nearly solid fills without backdrop blur |

The direct actions use the existing reader and graph flows, including permission checks. The chosen row determines the graph's starting paper even when another paper was previously selected. Visitors keep browsing actions but do not gain edit/add or online-reading privileges.

## Evaluation

The new `browser-library-polish.mjs` suite passed at:

- 1440×1000, light and dark
- 768×1000, light, with the sidebar expanded
- 390×844, dark
- 320×568, light

It verifies density persistence, unchanged paper counts, keyboard activation of direct reading, the correct starting paper for connections, Edit behavior, visitor restrictions, readable title width, no page-wide horizontal overflow, primary-button contrast of at least 4.5:1, and at least 44px-high mobile quick actions. Screenshots were visually reviewed; that review caught the tablet wrapping problem and prompted the pane-width layout fix.

For the representative two-line PDF paper in the fixture, comfortable → compact heights were 138 → 113px at desktop, 264 → 244px at tablet, and 280 → 260px on phones. These are fixture measurements comparing the two new density modes, not a claim that all content or the old interface improves by the same percentage. The ordinary reading/connections path changes from two clicks to one.

All 374 unit/integration tests passed. The new library-polish suite and the existing usability-workflows, library-fulltext, paper-graph, sidebar-collapse and research-UX browser suites passed. CI includes `test:library-polish`.

Reproduce from the repository root:

```sh
npm --prefix web run test:library-polish
```

Set `POLISH_SCREENSHOTS=/tmp/litralib-polish` for screenshots. These checks used the available Chromium 1243 executable via `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`, not Playwright's unavailable default 1248 shell.

## Limits and next evaluation

This is an implementation review and automated task evaluation, not a participant usability study or complete accessibility audit. The efficiency changes reduce navigation and scrolling; no backend throughput or large-library rendering speedup is claimed. No new dependencies, remote fonts or image assets were added.

A useful participant study would ask new and returning users to find and read a paper, open connections from a different paper, switch density, and edit metadata. Record completion, misclicks and time without prompting. Large-library performance, screen-reader testing and other browser engines remain separate evaluation work. The persistence/backup/legacy-desktop findings in the earlier review are unchanged by this visual pass.

Palette revision: replaced the green/teal palette with neutral slate, white and charcoal following user feedback. Button hierarchy and layout behavior are preserved.

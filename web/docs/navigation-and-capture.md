# Navigation and Web Capture update

The library's top action bar remains visible while scrolling, including mobile screens and the paper connections workspace. On mobile it sits below the Library navigation bar. Measured header heights keep bulk actions and scroll targets below the fixed area. The reader's explicitly selected focus mode still provides its existing distraction-free view.

Switching library filters, opening or closing the reader/connections workspace, changing settings categories, and switching research map panes uses a 160 ms opacity transition. The navigation does not move. Repeated arrivals cancel the previous animation, and the system's reduced-motion preference disables these transitions. Search keystrokes do not trigger transitions.

Web Capture 1.2.0 shows the destination before handing a paper to the website for review. It retains Manifest V3's existing activeTab, scripting, and storage permissions. Failed tab creation restores the controls for retry; restricted browser pages do not offer an unusable capture action. Shared URL validation rejects non-web protocols and credential-bearing URLs while allowing local HTTP development. The website download and install/update instructions point to the rebuilt 1.2.0 archive.

## Verification

- Targeted Node tests: server/capture compatibility, destination validation, and byte-for-byte archive/source consistency (59 passing).
- `browser-navigation.mjs`: 1440, 768, 390 and 320 px; scrolling, mobile navigation overlap, reader/connections entry and return, reduced motion, and horizontal overflow.
- `browser-extension.mjs`: light/dark popup, keyboard handoff, duplicate-click suppression, browser-page rejection, PDF fallback, failure/retry, and destination settings. Chrome APIs are mocked; no claims of Chrome Web Store publication or testing against live publisher sites.
- Existing library polish, sidebar/reader, paper connections and research UX browser suites cover responsive layout and workflow regressions.

Build the extension with `node browser-extension/build.mjs`. Unpacked extensions require replacing their loaded files and pressing Reload in `chrome://extensions`; changing the website alone cannot update an already installed extension.

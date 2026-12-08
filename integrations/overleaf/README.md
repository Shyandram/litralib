# LitraLib Writer on Overleaf

This directory develops against the **complete Overleaf application**. The native LitraLib module adds a library/research panel to Overleaf's editor rail and uses Overleaf's own document creation API. It does not replace the source editor, collaboration, history, file storage or PDF compiler.

Status: the full native framework integration and acceptance workflows are implemented.

## Source setup

`upstream.json` pins the exact upstream source, Node version and package manager. Use a separate checkout:

```sh
git clone https://github.com/overleaf/overleaf.git ../overleaf-writing-upstream
git -C ../overleaf-writing-upstream checkout e039ad26c5bf5422eb57b89fc7e57c75055e631d
node integrations/overleaf/prepare.mjs ../overleaf-writing-upstream
node integrations/overleaf/prepare.mjs ../overleaf-writing-upstream --check
node --test integrations/overleaf/tests/*.test.mjs
```

The prepare command verifies the commit before copying the module/compiler adapter and registering the backend, editor entries and command runner. It refuses unrelated edits in the registration and native history binding files. The module directory in that checkout is generated: edit this repository's `module/` or `compiler/` and rerun prepare. Keep the upstream checkout outside this repository; do not merge unrelated Git histories or vendor generated build assets.

## Native runtime (no Docker)

The user requires native processes. The former Compose setup has been removed. See [native setup](NATIVE.md) for the pinned toolchain and commands. MongoDB, Redis, Overleaf's ten services and its LaTeX compiler run directly; all development listeners use dedicated loopback ports and separate fixture data. The launcher runs in the foreground and stops its own processes on exit.

## Library navigation

Set `PAPERLIB_WRITING_URL=https://litralib.example.com/writer/` on LitraLib to select Writer’s base URL. Legacy `PAPERLIB_WRITING_ORIGIN` remains accepted for an origin mounted at `/`. **Writer ↗** appears in library navigation, with **Use in Writer** in paper details and the research map’s **More** menu. Handoffs carry source IDs, expire after 15 minutes and recheck source permissions when connected; private notes still require explicit sharing confirmation. **Open library ↗** in the editor returns to LitraLib. On phones, **Write / PDF / Library / Files** switches between full-width native views.

## Module connection

Set `LITRALIB_URL` on the Overleaf **web service** to a fixed LitraLib HTTPS origin. For local-only development, loopback HTTP is accepted. Browser-supplied URLs and redirects are rejected. The writing server must be able to reach that configured origin.

Inside the native LitraLib rail panel, connect a personal token created in LitraLib **Settings → Agent access**, with `library:read` and optional `research:read`. The token stays in the React component's memory. It is not persisted in browser storage, a project, the Overleaf user record, or the server configuration. Reloading, changing projects, disconnecting or unmounting removes it. This is explicit account linking; it is not SSO. Overleaf still enforces its own login and project permissions, and LitraLib checks the token's current owner/scopes/revocation on every request.

Search papers, select up to 30 references and add a new `.bib` file to the open project. Citation keys use the complete LitraLib paper ID and remain stable when metadata changes. Existing bibliography files are never overwritten. `Copy citation` copies the matching LaTeX command for the source editor. Bibliography style/package configuration remains part of the actual Overleaf document.

Research maps can be previewed privately. Import requires confirmation that the resulting `.md` snapshot is visible to project collaborators and a matching saved-map revision. Only current, permitted quotations enter the snapshot; other source states remain explicit. Imports retain source/version links and separate interpretations from quotations. They are not automatic two-way synchronization.

## Source reference help

In a .tex source, hover a citation/reference key, press **Alt+Enter**, or use the native **Source reference** toolbar button. Cards resolve real saved project .tex/.bib definitions and open the current source line. Duplicate definitions and incomplete coverage stay explicit; Refresh retries source reads, and Escape closes help. Read-only collaborators can use this without connecting a library token. Source context remains in the existing project and is not sent to a model or external lookup. See [the multi-file example](examples/source-context/README.md) and [tested bounds](VALIDATION.md#lattice-source-reference-cards-milestone).

## Check bibliography

Use **Check bibliography** in the native source toolbar to review local .bib entries. Filter by citation key, file or finding, then open the exact source row. Refresh reads current saved source; all project readers can use it without a library token. The report checks Lattice-derived required-field/type rules and duplicate literal keys/titles/DOIs, while keeping malformed and unresolved coverage explicit. It makes no changes and does not verify publications. Try the [synthetic example](examples/bibliography-check/README.md). Online checking and accept/reject replacements remain separate work.

## Security and license boundaries

The pinned upstream CE runner does not isolate document commands. This integration selects its own native Landlock/seccomp and cgroup adapter, with no unprotected fallback. See [compiler controls and tested limits](COMPILER.md). The fixture launcher is not an Internet deployment recipe; [operational deployment requirements](OPERATIONS.md) still apply.

The Overleaf framework is AGPL-3.0. This native module and its preparation code are provided under AGPL-3.0-only; see `LICENSE` and retain upstream notices/source access in any deployed modification. Selected original Lattice heading-formatting modules and adapted citation/reference scanners are included under Apache-2.0 in module/frontend/lattice/, with their LICENSE, NOTICE, source digests and recorded adaptations. They enhance the existing native outline and source-reference help; this is not full Lattice feature parity. No Trellis/tldraw components are included. See the active Lattice goal in web/docs/lattice-integration-goal.md.

## Validation limits

Node tests exercise scoped access, native-operation boundaries, gateway transport and local configuration. The separate browser run verifies the core writing workflow. Desktop/mobile navigation, native collaboration, permission checks, conflicting imports and recovery have browser acceptance coverage. The native command boundary has adversarial regression coverage and independent review; see [operations and release boundary](OPERATIONS.md).

Development checkpoint: 417 passing web backend tests (4 environment-dependent skips), 55 native unit tests and 5 real prefix/React-adapter checks pass. The unchanged native compiler suite previously passed 13 tests. The complete upstream frontend builds with two upstream bundle-size warnings. Real browser checks cover native editing/save/reopen, compilation with resolved citations, library and dirty-map handoff, mobile pane switching, read-only/outsider permissions, CSRF, private-map account separation, token revocation/reconnection, stale-map conflicts, concurrent imports, simultaneous edits and offline-edit recovery. See [validation](VALIDATION.md) and [operations](OPERATIONS.md). The native compiler boundary is implemented and validated; public deployment remains outside the supplied fixture setup.

See [OPERATIONS.md](OPERATIONS.md) for account binding, revocation, backups, source availability and the native production deployment boundary.

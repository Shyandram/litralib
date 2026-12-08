# Native operation and release boundary

## What is delivered

The integration runs the complete pinned Overleaf Community Edition application as native processes. The fixture profile is for a trusted local development account. The separate explicit production profile, private accounts and public security contract are described in PRODUCTION.md. Production now signs into native Writer with the LitraLib account using the one-time-code/browser-binding flow in PRODUCTION.md. Native sessions, project permissions and data stores remain separate.

Set `PAPERLIB_WRITING_URL=https://litralib.example.com/writer/` on LitraLib, and `LITRALIB_URL` on the Overleaf web service to the library origin. The legacy `PAPERLIB_WRITING_ORIGIN` is still accepted for root mounts. HTTPS is required outside loopback. An unset writing base disables library navigation. The fixture helper configures both sides at ports 18319 and 18320.

A paper or map handoff sends only validated source IDs. Overleaf holds those IDs in its authenticated session for at most 15 minutes. Opening or creating a project opens its LitraLib panel; connecting a personal token rechecks the source account and scopes. The handoff is consumed after successful reads. It never imports automatically. The most recently opened handoff replaces an earlier pending handoff in the same writing session.

## Accounts and revocation

Production permits library admin/editor-pro/editor roles only. Manage accounts in LitraLib; its admin becomes native Writer site admin through SSO. Local Writer passwords/reset/invites and first-admin CLI are disabled in SSO mode. Account disable/disallowed role takes effect within five minutes, including existing realtime sockets. Ordinary library logout/lock is not Writer-wide logout in v1. Native project ownership persists. The explicit library-token panel below is still a separate data capability in v1; SSO alone does not copy all library notes into a shared project.

Create a personal access token in LitraLib **Settings → Agent access**. `library:read` permits references; `research:read` also permits that account's saved maps. The connected identity is shown in the panel. A writing account can explicitly connect a different library account by supplying its token. This is a capability granted by that token, not an inferred email match.

The token remains in the current panel's memory. Disconnecting, reloading, changing projects, or receiving an authentication/scope denial clears it. Every source read and import checks the current LitraLib identity and scopes; token revocation takes effect on the next request. Revoking a token does not undo earlier project imports. Imported references and research notes become ordinary Overleaf project files with that project's collaborators and history. Review sensitive notes before confirming the sharing checkbox.

Overleaf's native CSRF, session and project-write middleware protect imports. Read-only collaborators can browse permitted sources and copy citations but cannot create files. Native project permissions also protect compiled PDFs. Only the permission-checked web route exposes output files through the gateway.

A map revision conflict returns 409. Select the map again to preview its current version, review it, and reconfirm sharing. Temporary read failures can be retried. Imports generate distinct filenames and preserve existing files; if the connection is lost after creation, check the project file tree before retrying to avoid a duplicate snapshot. The connector does not provide two-way synchronization or merge bibliography files.

## Cold backup and restore

Back up the writing database and filesystem together. A project ZIP alone omits users, permissions, history and other projects. The fixture's `data/` includes MongoDB, Redis, document and file stores, history and compiler output; `secrets.json` contains session and service credentials. Treat the archive as private account data.

1. Stop the foreground native supervisor with Ctrl+C and wait for it to exit. Verify ports 18320–18333 are closed. Do not copy a running MongoDB data directory.
2. In a private directory (`umask 077`), archive `data/` and `secrets.json` together. Record the upstream revision, the integration source revision/patch, and the normalized Yarn lockfile alongside the archive. Example from the repository root:

   ```sh
   umask 077
   mkdir -p ../writing-backups
   tar -C ../writing-native-runtime -czf ../writing-backups/writing-cold.tar.gz data secrets.json
   sha256sum ../writing-backups/writing-cold.tar.gz > ../writing-backups/writing-cold.tar.gz.sha256
   sha256sum -c ../writing-backups/writing-cold.tar.gz.sha256
   ```

3. Restore into a **new empty runtime directory**, never over a running instance. Verify the archive checksum first. Extract the trusted backup, restore the same native toolchain versions and build/check the sandbox as described in [NATIVE.md](NATIVE.md), and keep directory permissions private. Rebuild the pinned application and module; generated source assets and browser credentials are not database backups.
4. Start the restored instance on the dedicated ports after the original has stopped. Verify login, project files, saved text, permissions and a newly compiled PDF before replacing the original. Preserve the original data until this succeeds. For a real deployment, validate that its own backup schedule and independent restore environment meet its recovery needs.

A cold restore was exercised into a separate empty runtime on the validation host. The restored instance retained its project and history, and passed fresh editing, imports, save/reopen and native compilation with resolved citations. The pinned source and native binaries were reused; an independent-host restore still needs validation before deployment.

LitraLib's data must be backed up separately using its own deployment procedure. Imported research files are snapshots, so restoring a writing backup does not restore the original library maps.

## Deployment work still required

The configured native adapter replaces CE's unprotected command runner with per-job filesystem/network restrictions, a scrubbed environment, cgroup limits and tested cancellation/cleanup. Compiler, word count and SyncTeX all use this boundary. See [COMPILER.md](COMPILER.md) for exact host requirements, limits and evidence.

Use explicit `--fixtures` for development and `--production` only with the settings and acceptance steps in PRODUCTION.md. The production source profile is implemented; no public deployment was performed by Codex. Run services under dedicated least-privilege OS identities, keep MongoDB/Redis/internal APIs private, configure TLS and secure cookies, and validate backup restoration, mail/account recovery and service restart behavior for that deployment. These operational controls are not supplied by the fixture launcher. Docker remains excluded by the user's requirement.

## Upstream source and license

Overleaf is pinned in `upstream.json`; retain its AGPL license and all applicable upstream notices. The integration module and preparation/runtime code carry AGPL-3.0-only notices and the full license is included here. The selected first-party Lattice heading modules retain Apache-2.0 notices under module/frontend/lattice/; they do not bring Trellis/tldraw licensing or a desktop backend into this build.

For a network deployment, provide users with access to the corresponding modified source: the exact upstream revision, these integration files, the generated registration/history/compiler patches, the reviewed lockfile and build/setup instructions. Keep upstream copyright notices and offer that source from the deployed service. A link to an unmodified upstream repository alone does not describe this modified build. Do not publish runtime secrets, account state, document data or test browser storage in a source bundle.

Before an upstream upgrade, prepare a new checkout, inspect changes to the module loader, editor extension points, authorization middleware and native services, then repeat the acceptance workflows. `prepare.mjs` rejects a different upstream commit and unrelated edits at its patched integration points.

## Integration metadata and native project retention

Include the full Writer Mongo database in production backups, including litralibSubmissionChecklists (shared project checklist) and litralibAuditReports (private reviewer reports). Claude owns production backup/service wiring and will test one restore before the later approved go-live; development acceptance does not establish that restore.

Native recoverable deletion retains this metadata for undelete. The integration's promises projectExpired hook removes the expired project's shared checklist and every private reviewer report during final native expiration, before native project PII redaction. Cleanup uses fixed project filters and acknowledged majority/journal deletes, is safe to retry after partial cleanup, and rejects on failure. Run the existing native expiration process on its existing retention policy; do not remove integration metadata at initial recoverable deletion or add a separate guessed retention timer. Restoring a full backup restores the native project, retention state and metadata together. Future integration stores must join this final-expiration hook as well as full backup coverage. Native prepare and a Writer process restart load this backend hook; this change does not require a frontend rebuild.

## Current-source word-budget adapter

After native prepare and frontend rebuild, restart both Writer web and CLSI when the milestone is approved for adoption. The strict writerProof=1 branch and shared fingerprint helper must be present on CLSI; a legacy/missing receipt cannot establish a checklist budget result. Ordinary wordcount remains on its existing native branch. The strict count uses an exclusive temporary native job identity beside the ordinary working directory and existing project lock/RequestParser/ResourceWriter/CommandRunner. It requires nativeRunner=true and preserves the regular compile/history/PDF files. Existing native body/file/transfer/output/task/time limits apply. Measurement POST is project-read+CSRF protected and rate-limited to4/minute/project, runs only on explicit request, and adds no persistent store.

## Source-check and Markdown snapshot adapter

The checklist source-check milestone requires native prepare, frontend rebuild and Writer web restart when approved. Regular project sources adds editable Markdown documents and includes their text/version in its regular revision; TeX root metadata and the independent Bib-only manifest/revision keep their prior scope. Markdown source sign-offs use the same native ID/version/content signature as TeX/Bib. No data migration/new collection, external provider/model, endpoint or compiler permission is introduced. Source findings are ephemeral advisory locations and never an automatic cleanup/readiness verdict. .research sources are excluded from this analysis; native project sharing remains authoritative for all file access.

Figure replacement adds private schema1 litralibFigureEdits metadata. Include it in the full Writer Mongo dump, restore and final-expiration lifecycle. Rolling back across its introduction requires restoring the entire pre-upgrade database state, including removing collections created after that snapshot; merely dropping collections present in an old dump does not establish this. Test that case before go-live. Browser checklist templates remain separate local preferences.

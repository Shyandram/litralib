# Native writing development

No Docker or container runtime is used. This document describes the **local fixture environment**. The separately configured production profile is in PRODUCTION.md; these fixture steps must not be used as its public configuration. Document commands use the tested native Landlock/seccomp and cgroup boundary described in [COMPILER.md](COMPILER.md). Keep real tokens and private papers out of this development instance.

## Dependencies

Validated host: Ubuntu 24.04 x86_64, with `gcc`, `make`, Perl, TeX Live 2023 (`pdflatex`, `bibtex`) Poppler and Nginx already installed. Compilation also requires Landlock ABI 6+, seccomp, a delegated systemd user manager, GNU coreutils and tmpfs; see [compiler requirements](COMPILER.md). The runtime directory is a sibling of the source checkout, outside this repository:

```sh
mkdir -p ../writing-native-runtime/toolchain ../writing-native-runtime/debs ../writing-native-runtime/system
npm install --prefix ../writing-native-runtime/toolchain --no-audit --no-fund --ignore-scripts node-linux-x64@24.18.1 @yarnpkg/cli-dist@4.18.0
```

Use the official MongoDB archive `https://fastdl.mongodb.org/linux/mongodb-linux-x86_64-ubuntu2404-8.0.17.tgz`. Verify its SHA-256 against the adjacent `.sha256` file before extracting it into the runtime directory. The inspected digest is `fe7bccea2ac1eed16867e9ae5a60481455ee30796f285fe67d0d02a6c2abbdda`.

Native Ubuntu packages can be downloaded and extracted with `dpkg-deb -x PACKAGE ../writing-native-runtime/system`; this does not install or start system services. Validated package versions:

- `redis-server` and `redis-tools`: `7.0.15-1ubuntu0.24.04.5`, from Ubuntu's `pool/universe/r/redis/` archive.
- `libjemalloc2`: `5.3.0-2build1`; `liblzf1`: `3.6-4`; `liblua5.1-0`: `5.1.5-9build2`.
- `latexmk`: `4.83-1`.
- `texlive-extra-utils`: `2023.20240207-1` (TeXcount). Validated package SHA-256: `a4d1bf34ffc298ac3a1a65fafb14db408b14a26a83e044755a2620a4aa48ea30`.
- `qpdf`: `11.9.0-1.1ubuntu0.1` (the host already supplies `libqpdf29t64`).

Use current authenticated Ubuntu package indexes when downloading packages. No root permission is needed to extract them into the workspace. The launcher expects `system/usr/bin/redis-server`, `system/usr/bin/latexmk`, `system/usr/bin/qpdf`, `system/usr/bin/texcount`, and `mongodb-linux-x86_64-ubuntu2404-8.0.17/bin/mongod` beneath the runtime directory.

## Prepare and build

First run the source preparation in [README](README.md). With absolute source/runtime paths, install using the pinned toolchain:

```sh
export WRITING_RUNTIME="$(realpath ../writing-native-runtime)"
export WRITING_SOURCE="$(realpath ../overleaf-writing-upstream)"
export PATH="$WRITING_RUNTIME/toolchain/node_modules/node-linux-x64/bin:$PATH"
cd "$WRITING_SOURCE"
YARN_ENABLE_SCRIPTS=false YARN_IGNORE_SCRIPTS=1 node "$WRITING_RUNTIME/toolchain/node_modules/@yarnpkg/cli-dist/bin/yarn.js" install --no-immutable
```

The public upstream checkout's initial lockfile contains entries for absent workspaces. Yarn removes 331 unused resolutions during the first installation; the validated normalization adds **no package resolutions**. Keep and inspect that local diff, then use `--immutable` for subsequent installs. `YARN_IGNORE_SCRIPTS=1` is also required because one upstream Git dependency bootstraps through Yarn Classic. Build scripts are disabled initially; required native addons must be built explicitly if runtime validation identifies them.

Return to this repository, then select the same mount for the build, runtime and library fixture:

```sh
export LITRALIB_WRITING_BASE_PATH=/writer/
node integrations/overleaf/native.mjs build-sandbox "$WRITING_SOURCE" "$WRITING_RUNTIME" --fixtures
node integrations/overleaf/native.mjs check "$WRITING_SOURCE" "$WRITING_RUNTIME" --fixtures
node integrations/overleaf/native.mjs build "$WRITING_SOURCE" "$WRITING_RUNTIME" --fixtures
LITRALIB_URL=http://127.0.0.1:18319 node integrations/overleaf/native.mjs start "$WRITING_SOURCE" "$WRITING_RUNTIME" --fixtures
```

The library URL must point to a separately seeded **fixture** LitraLib server. The default is `http://127.0.0.1:18319`; the launcher rejects non-loopback origins. The gateway is `http://127.0.0.1:18320/writer/`. Root paths are rejected. The frontend build records its mount and upstream pin; startup refuses a missing/mismatched build record. Run preparation and rebuild after frontend source changes; the record is not a content-freshness check. For legacy local root fixtures, unset `LITRALIB_WRITING_BASE_PATH` and rebuild before starting. Nginx defaults to `/usr/sbin/nginx`; set `NGINX_BIN` for a different native installation.

The launcher checks every port before starting, initializes its Mongo replica set, runs upstream CE migrations, starts the ten real Overleaf services and waits for their listeners before opening the gateway. It generates local service secrets in `secrets.json` with mode 0600. It deliberately does not inherit cloud credentials or unrelated application secrets. Application services run in foreground process groups. Document commands use transient systemd user units with per-job limits; no persistent system services or system packages are changed, and no existing databases are attached. Ctrl+C stops the runtime; its data remains under `data/`. Logs are under `logs/`.

| Port | Process |
| --- | --- |
| 18320 | Browser gateway |
| 18321–18330 | Web, realtime, document updater, compiler, filestore, docstore, chat, notifications, project history, history v1 |
| 18331 | MongoDB replica set `litralib-writing`, database `litralib_writing_fixture` |
| 18332 | Dedicated Redis |
| 18333 | Upstream Nginx compiled-file server, accessed through Overleaf’s permission-checked web routes |

The history service's listener is patched by `prepare.mjs` to honor `LISTEN_ADDRESS` and default to loopback. Other listeners use their upstream configuration. Conversion paths that require containers are disabled. The compiler explicitly selects the LitraLib native adapter. Startup verifies its helper, kernel and resource controls; unavailable isolation fails closed.

## Validation status

The production frontend build passes with two upstream bundle-size warnings. Native startup/migrations, shutdown/restart, and the actual writing workflow pass. Desktop/mobile navigation, native permission enforcement, revocation, stale-map conflicts, concurrent imports and simultaneous/offline editing also pass. See [validation evidence and commands](VALIDATION.md). The native compiler boundary and review regressions pass. Public service deployment remains a separate operational task; see [OPERATIONS.md](OPERATIONS.md).

The Nginx process uses a generated configuration based on the pinned upstream `server-ce/nginx/clsi-nginx.conf`. It keeps upstream symlink restrictions and runs with its own PID, logs, temporary directories and loopback listener. It does not change or reload the host’s Nginx service.

### Example library

In a separate terminal, start synthetic papers and maps before connecting the editor:

```sh
node integrations/overleaf/examples/library-fixture.mjs "$WRITING_RUNTIME/library-fixture.json"
```

The mode-0600 state file contains the fixture token and account credentials. Use it only with this local example. Stop the fixture with Ctrl+C to remove its temporary library data. In the editor, create a blank project, open **LitraLib**, connect the fixture token, search “Attention”, add its reference, and preview/import the research map. The generated `.bib` file provides the citation key; include that key and bibliography filename in the document and recompile.

This token workflow predates library sign-in. Its automated check (`tests/browser-native.mjs`) was retired on 2026-11-21; the same features are covered by the sign-in suites `references-native.mjs` (library papers into `refs.bib`), `maps-native.mjs` (research map import), and `cite-native.mjs` (citations, the compiled bibliography, word count, source/PDF navigation in both directions and the compiled PDF refused without a project session). They run against the fixture started by `tests/sso-native-runtime.mjs start` with `sso-library-fixture.mjs`; `compiler-native.mjs` checks the same tools inside the compile sandbox.

The final browser run used the installed Chromium through `CHROMIUM_PATH`; use that variable when the Playwright default browser is not installed. Test services are stopped after validation; generated Overleaf fixture data and screenshots remain in the runtime directory.

See [OPERATIONS.md](OPERATIONS.md) for account binding, revocation, backups, source availability and the native production deployment boundary.

## Isolated owner trial

For a separately approved disposable trial, see OWNER-TRIAL.md. LITRALIB_WRITING_PORT_BASE=18520 selects library18519 and native18520–18533, with a distinct Writer cookie and fresh runtime-profile/replica checks. The default18320 fixture remains unchanged. Use separate physical source/data directories and a fresh browser profile; the library cookie still shares its hostname across ports. The synthetic library uses private temporary data beneath the state-file directory and disables host Pi/Codex/model tooling. This loopback profile is not public deployment configuration.

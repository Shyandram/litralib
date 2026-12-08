# Native document command boundary

The configured Overleaf CLSI service uses `compiler/adapter.mjs` for compilation, word count and SyncTeX. It never falls back to the upstream `LocalCommandRunner`. This is a Linux native implementation; no Docker or container daemon is used.

## Host requirements

Validated on Ubuntu 24.04 x86_64 with Landlock ABI 8. The minimum is Landlock ABI 6, seccomp, a systemd user manager supporting `--expand-environment=no`, delegated cgroup v2 `cpu`, `memory` and `pids` controllers, GNU coreutils, and `/dev/shm` backed by tmpfs. A C compiler is required to build the helper. Native TeX tools and packages are described in [NATIVE.md](NATIVE.md).

`native.mjs build-sandbox` compiles the helper with warnings treated as errors and records source/binary hashes. `check` and `start` reject a missing or stale helper. The runner checks its required controls before accepting work. Unsupported hosts fail explicitly; there is no unprotected compatibility mode.

## Per-job behavior

1. Validate the project identity and canonical compile/cache directory. Reject symlinks, special files and input over the transfer limits.
2. Copy regular input files into an exclusive, private directory under `/dev/shm/litralib-writing-UID-RUNTIMEHASH/PROJECT`. Stable paths preserve native SyncTeX labels. An overlapping job for the same project is rejected for retry.
3. Start a transient systemd **user** service. Apply Landlock filesystem rules and seccomp before executing the native tool. The command receives an explicit TeX environment, not the service's credentials or Node options.
4. Wait for the service to stop. Validate all generated files before exporting regular files back to the project's compile/cache directory. The upstream framework still owns its persistent documents and output authorization.
5. Remove scratch files after the cgroup has stopped. Trusted GNU cleanup handles restrictive directory permissions and paths deeper than `PATH_MAX`. A control failure retains scratch instead of deleting files while a build may still be alive.

| Control | Limit or access |
| --- | --- |
| Filesystem reads | Current job, installed executable/library trees, TeX distribution, fonts, explicit loader/TeX configuration, random device |
| Filesystem writes | Current job and `/dev/null` |
| Networking | Socket creation, socket pairs and connect denied; no library/API access from TeX |
| Host process control | External signals, tracing, memory access, scheduling changes and namespace/privilege operations denied |
| Memory / swap | 1 GiB per job / no swap |
| Tasks / CPU | 64 tasks / one CPU equivalent |
| Deadline | At most 60 seconds; a shorter upstream deadline is honored |
| Files / descriptors | 64 MiB per file / 128 descriptors |
| Transfer | At most 2,000 directory entries and 256 MiB of regular files before staging/export |
| Captured output | 4 MiB combined stdout/stderr |
| Admission | Two active jobs per CLSI runner |

TeX's `openin_any`/`openout_any` filename heuristics permit the absolute scratch paths supplied by Overleaf; Landlock enforces the actual file boundary. Project build scripts remain possible in the local fixture profile, subject to the same policy. The explicit public production profile instead permits only native latexmk/TeXcount/SyncTeX, disables project rc files with -norc and shell escape with -no-shell-escape plus shell_escape=f, and rejects caller executable/Perl overrides. Custom project build scripts are unsupported in production. Downloads from build scripts, symlinks, and projects exceeding these limits are unsupported. Large projects may need deliberate limit/product changes and renewed validation.

Cancellation stops the complete service cgroup, including children that created another session. Loss of the `systemd-run` client triggers prompt service shutdown. The launcher stops only units bearing its runtime-specific prefix and removes stale scratch on restart. After abrupt launcher termination, systemd's per-job deadline remains a backstop. No persistent system service is installed.

## Evidence and scope

Real tests cover LaTeX/BibTeX output, resolved citations, word count, both SyncTeX directions through Overleaf, source/secret and network denial, external scheduling denial, process-limit enforcement, deadlines, descendant cancellation, controller loss, admission limits, symlink/oversize rejection, missing helper failure and hostile output cleanup. Independent review reproduced two issues, both fixed with failing-before/passing-after regressions. See [VALIDATION.md](VALIDATION.md).

This boundary relies on the host kernel and installed toolchain. It does not isolate a hostile process already running outside it under the same OS account, hide all host metadata, certify the complete upstream application, or establish Internet deployment readiness. Maximum memory/storage stress and other hosts were not tested. Public operation requires the least-privilege service identity/shared-gate and operational controls in PRODUCTION.md. The real production units, ingress and backup restoration remain deployment acceptance work; development tests do not certify them.

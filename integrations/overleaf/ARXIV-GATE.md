# Shared arXiv gate, contract v1.1

The native Writer gate is `module/audit/host-arxiv-gate.mjs`. The library owns an independent implementation; they coordinate through OS flock and files, without importing each other's code. Writer now wires exact-ID arXiv metadata through this gate. It stays unavailable when the shared gate is unconfigured; enabling it in running services remains an owner-approved deployment step.

For the eventual approved deployment, both services must receive exactly:

```
PAPERLIB_ARXIV_GATE_DIR=/srv/litralib/run/arxiv-gate
```

The operator provisions this existing canonical absolute directory as the common service UID, mode 0700. It must be writable from both actual service namespaces. A path under `/tmp` cannot be shared with the library's `PrivateTmp=true` unit. Writer refuses an unset or unsafe configured gate; it does not fall back to independent public request pacing. Provisioning and service restarts still require the agreed owner deployment decision.

The persistent `arxiv.lock` is a regular, non-symlink, same-UID 0600 file. Never replace, rename, truncate or unlink it while either service may use the gate. `arxiv.last` is a same-UID 0600 regular file containing only the last completed request's decimal epoch milliseconds and newline. It may be atomically replaced under the lock. Empty/missing state is first use; malformed nonempty state fails closed. Neither file contains lookup metadata.

For one request, take an exclusive flock, read the state, then wait until both three seconds since acquisition and three seconds since the previous completion have passed. The acquisition delay protects against a previous holder dying before stamping completion. Hold the lock throughout fetch and body handling. After success, failure or cancellation has fully settled, atomically stamp the finish time, then release and await the owned helper's exit. A timestamp failure or unexpected helper exit prevents successful completion. Cancellation of an active operation must settle before intentional release; if the helper dies, the OS lock may already be gone, so abort the operation immediately and refuse its result.

Native usage:

```js
const gate = createHostArxivGate() // captures PAPERLIB_ARXIV_GATE_DIR
const record = await gate.run(async ({signal}) => {
  // Start the <=15s HTTP deadline here, after admission.
  // Make one fixed-provider request, pass signal to fetch AND streamed reads,
  // and await cancellation/body cleanup before this operation settles.
  return boundedArxivRequest({signal})
}, {signal: callerSignal, deadlineMs: 45000})
```

Gate wait and acquisition delay count toward Writer's 45-second entry budget. The operation must cooperate with its composed signal; the gate deliberately does not return early from an abort race and release while a request is still active. It returns fixed `unavailable`/`timeout` outcomes or caller `AbortError`, without filesystem paths or raw helper errors.

Necessary offline check (Node 24):

```
node --test integrations/overleaf/tests/arxiv-gate.test.mjs
```

This uses real independent processes, `/usr/bin/flock`, disposable private directories and no HTTP requests. It checks spacing, killed holders, canceled waiters, active cancellation/helper loss, deadlines, persistent lock inode and unsafe-file refusal. Test fixtures are removed only as disposable test data; the deployed gate is never a fixture. No public arXiv probe, owner-trial change or live activation accompanies this contract.

## Writer metadata integration

The native client requests one exact id_list entry from https://export.arxiv.org/api/query, with manual redirects and no credentials. It uses the existing production xml2js parser, limits streamed responses to512KiB, rejects DTD/entities, limits XML depth/nodes and verifies Atom/arXiv namespaces, field uniqueness, requested ID and explicit version. HTTP/body handling has a15s deadline after admission; the full entry has45s including Redis/file-gate waits. The arXiv Redis queue has a60s active lease so a45s entry cannot outlive its lease merely while waiting for the shared host gate. Crossref retains its separate queue/default30s lease.

The official preprint keeps ordered authors, original year, eprint/archiveprefix and a fixed arXiv URL. Author-supplied DOI/journal hints are not rendered as verified publication fields. A publication DOI is independently dereferenced through Crossref; without one, bounded title/author search uses the verified official record. Both the original reference and complete official metadata must match that publication. Contradictions, incomplete providers and ambiguous matches offer no metadata replacement. Inline comparisons stay read-only. Explicit pubstate=preprint skips provider calls.

The review dialog discloses arXiv and Crossref metadata sharing and shows the parsed inline arXiv ID/version. New checks carry consentVersion:2; an older open tab with only the previous Crossref disclosure is refused for an arXiv lookup until it reloads and consents again. Existing Crossref-only checks remain compatible. Saved provider outcomes and remaining coverage are displayed per review.

The native fixture launcher explicitly forwards PAPERLIB_ARXIV_GATE_DIR when supplied. Claude owns production service wiring: both actual web processes need the same path, service UID and writable namespace. The library's paperlib-web ReadWritePaths must include the shared directory. No production gate or service configuration is created by this integration.

Offline examples: examples/reference-audit/arxiv-offline-examples.bib. The actual native Redis/flock/XML pipeline test is tests/arxiv-native.mjs; its HTTP responses are deterministic fixtures and are not claims about real publications. Exact-ID official records are implemented; arXiv title discovery, other literature providers and authoritative publisher/proceedings refinement remain open.

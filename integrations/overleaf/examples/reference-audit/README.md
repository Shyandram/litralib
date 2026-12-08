# Saved reference reviews in Writer

Use a disposable native Writer project. Upload references.bib for the preprint/identity-conflict examples, then choose **Check bibliography** from the source toolbar. The initial local findings and loading saved reviews do not query external services.

Select an entry, read the sharing statement and confirm it, then choose **Check selected online**. Each batch contains at most20 entries, with up to4 pending requests and explicit progress/cancel. Provider requests contain only the selected DOI or the shown parsed title/authors. Full source prose, comments, project paths and library credentials are not sent. There are no paid/model calls.

- **writerAuditPreprint:** explicit pubstate=preprint keeps it a preprint and skips publication lookup. The saved review explains that decision; it is not a claim that the synthetic arXiv identifier exists.
- **writerAuditIdentityConflict:** the real DOI deliberately has a synthetic, mismatching title/author here. The result must show a non-applicable candidate and identity differences, never an accepted replacement. This is a matching example, not a verdict about the actual publication.
- **A real matching entry:** use a correctly attributed paper from your own bibliography to review metadata differences. A separate local cleanup preview may protect title casing, remove exact repeated authors or a redundant annual volume. Preview text is inert; opening it does not compile or change the entry.

Choose **Keep current entry** to save your decision without changing the bibliography. Close/reopen or reload the project to see it again. Reports are private to the native account/project: another collaborator can run their own checks but cannot read yours. Reader accounts can check and keep their own reviews. Applying or undoing requires current writer permission. A changed entry requires a fresh check; stale saved revisions are rejected. Exact entries can keep their reviews when surrounding text moves them to another offset. A formatting-only match can retain an informational review, but cannot authorize a saved replacement.

Cancel stops the pending client requests; completed reviews remain saved. Refresh can retrieve a response completed just before cancellation. Project/dialog changes invalidate late responses. Source navigation and local checks remain usable independently of the library connection.

To try applying a real metadata difference, use **matching-example.bib alone in a new project**. It contains cached public Crossref citation metadata with a deliberately incorrect venue and a demonstration note. The conflict example uses the same DOI, so uploading both files intentionally makes the complete-project duplicate guard refuse an automatic replacement.

1. Select writerAuditMatching, confirm the metadata-sharing statement and run the online check. Provider metadata can change; review the actual result rather than expecting a fixed set of edits.
2. Open **Metadata preview** and inspect the exact before/after text. **Apply metadata changes** becomes available after that preview opens. Applying changes the shared bibliography, preserves the local note and records native History.
3. Choose **Undo this change** to restore the exact original entry. Reopen/reload to see the saved decision. Local cleanup has its own preview and **Apply local cleanup** action; it is a separate choice from metadata changes.
4. If a change remains pending or uncertain after a network failure, choose **Check change status**. This reconciles the existing native operation and never repeats the edit. Missing/expired evidence stays uncertain; inspect History manually. Do not create a replacement to work around uncertainty.
5. A collaborator edit, duplicate citation identity or incomplete bibliography can refuse application. Refresh and inspect the source. An unrelated external native edit retains its usual warning; only a confirmed operation initiated in this dialog is acknowledged automatically.

Use Alt+↑ / Alt+↓ to move through the review queue and Tab to reach previews/actions. Opening a preview does not change source. Crossref is the only online provider here; arXiv-record, publisher/proceedings and other database refinements remain incomplete. Unknown/missing notices or a metadata match never verify publication validity or safety.

## Inline online comparison

Upload inline-online-example.tex in a disposable project, open Check bibliography and select writerInlineOnline. The example uses public cached citation metadata, abbreviated authors and a deliberately wrong venue. Review the parsed lookup values shown under the entry. Selecting it opens the compact Online checks panel; confirm sharing and choose Check selected online.

The comparison accepts an ordered family-name/first-initial author prefix only when omitted authors are explicitly marked with et al. or others. Title, DOI and year guards still apply. Only stated differences are shown; a full matched metadata record is available for manual reference. Inline prose never has Apply or Undo controls. Keep current entry saves your personal review; reload retains it. A changed comment or prose snapshot invalidates an in-flight check, and a formatting-only prior comparison remains informational.

writerInlineIncomplete demonstrates a missing-identity skip without a provider lookup. Reader accounts may check and keep their own inline reviews but cannot see another account’s report. Crossref is currently the online provider; additional arXiv/Anthology/publisher/proceedings refinements remain incomplete. A matching record or absent notice is not publication-validity evidence.

### arXiv metadata and offline examples

Upload `arxiv-offline-examples.bib`, open **Check bibliography**, select its two entries, read/agree to the expanded arXiv/Crossref sharing disclosure and run the check. `KeepDeclaredPreprint` is skipped because its explicit preprint state is preserved. `ConflictingArxivIdentity` is incomplete with an identity error and offers no metadata replacement. Neither example makes a provider request; their numerical IDs are synthetic placeholders, not metadata for real papers. Keep the explicit preprint state on the first example.

The deterministic positive pipeline can be exercised with Node24 from the repository root:

```
node --test integrations/overleaf/tests/arxiv-native.mjs
```

It uses the pinned native Redis/XML dependencies, a disposable loopback Redis and real flock gate, with fixed synthetic arXiv/Crossref responses. It checks official identity before independent publication lookup, full author agreement, preserved eprint/private notes, queue ownership and cleanup. It does not contact arXiv or claim the fixture is a real publication. No Docker or running Writer service is required.

In an approved configured deployment, use an existing paper's correct arXiv ID/version for a real selected lookup. Missing gate configuration is shown as incomplete, rather than silently bypassing the shared gate. An older open tab must reload and agree to the expanded disclosure before an arXiv check. arXiv title discovery and further publisher/proceedings/providers remain outside the currently implemented coverage.

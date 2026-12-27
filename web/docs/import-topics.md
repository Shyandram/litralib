# Public topics on import

Set `PAPERLIB_AUTO_TAG_IMPORTS=1` in the server environment and restart the Library to enable local classification. The default is off. Remove the setting or set it to 0 to stop classifying new papers. Existing assignments stay in place.

When an Admin, Editor or Editor Pro adds a new paper, the server appends up to three public labels in the same transaction. This covers individual entries, project collection, JSON, BibTeX and permitted PDF uploads. A filename alone is insufficient evidence. Standard users still suggest public tags through the existing review flow. The server ignores client requests to turn automatic tagging on.

The rules in `src/import-topics.mjs` cover English titles in image restoration, enhancement, generation and related tasks. For example, a paper about Retinex for low-light image enhancement can receive both the general topic and the Retinex subtopic. The public dictionary resolves aliases and can match other multiword phrases in the title. An explicit task statement in the abstract can supply evidence when the title is inconclusive. Classification runs locally without model calls, PDF downloads or access to private tags, notes or chat.

## Review

Open **Recent untagged** in the Library sidebar to see papers created in the last 30 days with no public tags. This includes imports by users who cannot assign public tags. The count ignores private and shared tags. Inspect the paper and add or correct public tags in the tag menu. Use the Library settings review for older records. A paper with any public label leaves the queue, even if a more precise subtopic exists.

Automatic labels are suggestions applied immediately. Ambiguous phrases can lead to mistakes. Existing labels are preserved and duplicates, replacements, edits and backup restores do not reclassify papers. Reimporting a duplicate will therefore respect a manual removal. No scheduled library scan runs.

Run `node --test tests/import-topics.test.mjs tests/pdf-import.test.mjs` from the web directory to exercise the rules, permissions and import paths. Run `npm run test:tag-curator` with Chromium installed to check the sidebar and manual review.

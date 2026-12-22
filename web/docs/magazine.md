# The monthly magazine

The magazine reads one calendar month of new papers as an issue: features that compare papers, short highlights, the month's counts and a Complete Index. **Weekly** stays the running list; **Magazine** beside it opens the latest issue. Members read published issues. Editor Pro and Admin also see drafts and earlier revisions.

## What an issue covers

The issue `2026-12` appears on 1 December and covers papers posted on arXiv or published by a venue from 1 November up to, not including, 1 December (Taipei time). A paper published by a conference or journal in that month belongs even if its preprint is older. Venue and rank are shown as labels; they never decide what is included. A paper found late is marked as late and keeps its own date.

Each topic has at least one feature and its highlights. The Complete Index lists every paper kept from every source, says which sources were complete, partial, failed or not queried, and marks papers that are retracted or not verified as peer reviewed.

## Reading

- The top bar has **Contents** and **Aa** (text size, theme, pages or scrolling).
- Turn pages with the arrow keys, Page Up/Down, Space, a swipe or the buttons at the bottom. Wide windows show two columns.
- Your place and settings follow your account to other devices. The place is a paragraph, not a page number, so it survives a different text size.
- A citation such as `[3]` opens the paper, the version that was read, the quoted passages with their pages, and **Add to library**.
- The address of the page you are on can be shared with another member.

## Making an issue

An issue is prepared in a folder outside the repository and the data directory:

```
/path/to/issue/
  issue.json                  sections, references and figures
  index.json                  the Complete Index and the status of each source
  figures/<sha256>.jpg        JPEG images, named by their SHA-256
  sources/<ref>.pdf           the exact PDF each reference was read from
  sources/<ref>.abstract.txt  its abstract
```

`src/magazine-format.mjs` defines both JSON files. Every number and statement carries its evidence: a quote with its page, a calculation from quoted values, or a count that can be repeated. Run the commands from `web/`:

```sh
node scripts/magazine.mjs check   --issue /path/to/issue --weekly /path/to/data/weekly
node scripts/magazine.mjs draft   --issue /path/to/issue --weekly /path/to/data/weekly --data /path/to/data
node scripts/magazine.mjs publish --issue /path/to/issue --weekly /path/to/data/weekly --data /path/to/data --id 2026-12 --approved-by "Editor name"
node scripts/magazine.mjs withdraw-figure --data /path/to/data --id 2026-12 --figure <sha256> --note "Reason"
```

- `check` finds each quote on its page without cutting a number, looks for every number in the evidence beside it, repeats calculations and counts, and confirms the images. It shows where a statement came from, not that it was understood correctly, and it does not check numbers written as words. An editor still reads the issue.
- `draft` checks, then saves a draft that only Editor Pro and Admin can open.
- `publish` needs the approving editor's name and refuses an issue that differs from the reviewed draft. Publishing the same month again makes a new revision, needs `--note`, and lists the correction on the cover. Earlier revisions are kept.
- `withdraw-figure` deletes an image from every revision and says so on the cover.

Weekly deletes its files after about three months. Keep a copy of the month's weekly files with the issue folder and pass it as `--weekly`, so that a later correction can repeat the counts. After withdrawing a figure, remove it from the issue folder too, or the next draft brings it back.

Counts use the weekly files (`total`, `topic:<id>`, `topic:<id>/subtask:<name>`) or the issue's index (the same, plus `type:<source type>`).

## Sources and figures

Use only PDFs you may read, and get subscription papers through your own access; LitraLib does not work around publishers' bot checks. A figure needs an open license (CC0, CC BY, CC BY-SA) or a recorded permission. Otherwise describe it and link to the paper.

## Backup

A full backup includes issues, revisions and reading places. Images are included in **Download backup with PDFs**; without them, a restore keeps the images already on the server. An older backup without a magazine leaves the issues alone. A restore returns to the moment of the backup, so withdraw a figure again if the backup was made before it was withdrawn.

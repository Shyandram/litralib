// SPDX-License-Identifier: AGPL-3.0-only
// Agent edits in project History (docs/superpowers/specs/2026-11-11-agent-history-design.md, part 2). The Agent writes
// through the native compare-and-set with source "litralib-agent" (its Undo with "litralib-agent-undo"), which History
// keeps as the version's origin kind with the asker as its author. CE's version row names only Dropbox, upload, Git
// and GitHub origins; these two lines add the Agent's, so the row reads "Ana Li (via Agent)" or "Ana Li (Agent change
// undone)". Literal text, as comments-patches.mjs does: Writer has no locale of its own.
export default [
  ['services/web/frontend/js/features/history/components/change-list/origin.tsx', [
    ["  if (origin?.kind === 'github') result = t('history_entry_origin_github')\n",
      "  if (origin?.kind === 'github') result = t('history_entry_origin_github')\n  if (origin?.kind === 'litralib-agent') result = 'via Agent'\n  if (origin?.kind === 'litralib-agent-undo') result = 'Agent change undone'\n"],
  ]],
  ['services/web/frontend/js/features/history/services/types/shared.ts', [
    ["          | 'history-migration'\n", "          | 'history-migration'\n          | 'litralib-agent'\n          | 'litralib-agent-undo'\n"],
  ]],
]

// SPDX-License-Identifier: AGPL-3.0-only
// Comments without tracked changes (module/comments, web/docs/lattice-unpack/comments.md). CE's review panel shows only
// when trackChangesVisible is on; Writer turns it on (LITRALIB_WRITING_COMMENTS=off turns it back off) and forces
// trackChanges off, because tracked changes need Server Pro's routes. The controls that exist only for tracked changes
// (the Editing/Reviewing switch, "Suggest edits", the Reviewer role and its upgrade prompts) then key on trackChanges.
export default [
  ['services/web/app/src/Features/Project/ProjectEditorHandler.mjs', [
    ['    if (result.features.trackChanges) {\n      result.trackChangesState',
      "    // LitraLib Writer: the review panel for comments; tracked changes stay off.\n    result.features.trackChanges = false\n    result.features.trackChangesVisible = process.env.LITRALIB_WRITING_COMMENTS !== 'off'\n\n    if (result.features.trackChanges) {\n      result.trackChangesState"],
  ]],
  ['services/web/frontend/js/features/source-editor/components/toolbar/toolbar-layout.tsx', [
    ['        features.trackChangesVisible && <ReviewModeSwitcher />}', '        features.trackChanges && <ReviewModeSwitcher />}'],
  ]],
  ['services/web/frontend/js/features/review-panel/components/review-panel-container.tsx', [
    ["import { useFeatureFlag } from '@/shared/context/split-test-context'\n", "import { useFeatureFlag } from '@/shared/context/split-test-context'\nimport { useProjectContext } from '@/shared/context/project-context'\n"],
    ["  const isToolbarMigration = useFeatureFlag('writefull-toolbar-migration')\n", "  const isToolbarMigration = useFeatureFlag('writefull-toolbar-migration')\n  const { features } = useProjectContext()\n"],
    ['{!focusMode && !isToolbarMigration && <ReviewModeSwitcher />}', '{!focusMode && !isToolbarMigration && features.trackChanges && <ReviewModeSwitcher />}'],
  ]],
  ['services/web/frontend/js/features/ide-react/components/toolbar/review-mode-options.tsx', [
    ['  if (!features.trackChangesVisible) {\n    return null', '  if (!features.trackChanges) {\n    return null'],
  ]],
  ['services/web/frontend/js/features/source-editor/hooks/use-context-menu-items.tsx', [
    ['        show: canEdit && features.trackChangesVisible,', '        show: canEdit && features.trackChanges,'],
  ]],
  ['services/web/frontend/js/features/share-project-modal/components/add-collaborators-select.tsx', [
    ['    if (features.trackChangesVisible) {\n      options.push({\n        key: \'review\',', '    if (features.trackChanges) {\n      options.push({\n        key: \'review\','],
  ]],
  ['services/web/frontend/js/features/share-project-modal/components/edit-member.tsx', [
    ['            {features.trackChangesVisible && (\n              <DropdownMenuItem\n                as="button"\n                eventKey="review"', '            {features.trackChanges && (\n              <DropdownMenuItem\n                as="button"\n                eventKey="review"'],
    ['      features.trackChangesVisible\n        ? [\n            { key: \'owner\', label: t(\'make_owner\') },', '      features.trackChanges\n        ? [\n            { key: \'owner\', label: t(\'make_owner\') },'],
  ]],
  // The panel is for comments only in Writer: name it so, and say how to add one when it is empty.
  ['services/web/frontend/js/features/review-panel/components/review-panel-header.tsx', [
    ["        title={t('review')}", "        title=\"Comments\""],
    // Handing tagged comments to the Agent in one go (comment-batch.jsx), under the panel's title.
    ["import RailPanelHeader from '@/features/ide-react/components/rail/rail-panel-header'", "import RailPanelHeader from '@/features/ide-react/components/rail/rail-panel-header'\nimport { ReviewPanelHand } from '../../../../../modules/litralib/frontend/comment-batch'"],
    ["        actions={<ReviewPanelResolvedThreadsButton key=\"resolve-threads\" />}", "        actions={<><ReviewPanelHand key=\"hand\" /><ReviewPanelResolvedThreadsButton key=\"resolve-threads\" /></>}"],
  ]],
  ['services/web/frontend/js/features/review-panel/components/review-panel-empty-state.tsx', [
    ["          <strong>{t('no_comments_or_suggestions')}</strong>", "          <strong>No comments yet</strong>"],
    ["        <p>{t('no_one_has_commented_or_left_any_suggestions_yet')}</p>", "        <p>Select text in the editor, then choose Add comment or press Ctrl+Shift+C.</p>"],
  ]],
  // "@Agent" in a thread (module/frontend/comment-agent.jsx): a reply addressed to the Agent goes to Writer's Agent
  // route, which posts it and asks the Agent; the box is cleared unless nothing was posted.
  ['services/web/frontend/js/features/review-panel/components/review-panel-comment-content.tsx', [
    ["import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'\n", "import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'\nimport { useCommentAgent, CommentAgentChoices } from '../../../../../modules/litralib/frontend/comment-agent'\n"],
    ["    const commentInputRef = useRef<MentionsInputHandle | null>(null)\n", "    const commentInputRef = useRef<MentionsInputHandle | null>(null)\n    const agent = useCommentAgent(comment.op.t, content)\n"],
    ["return onReply(value)\n          .then(() => {\n            commentInputRef.current?.clear()", "return Promise.resolve<boolean | void>(agent.enabled && agent.addressed ? agent.submit(value) : onReply(value))\n          .then(posted => {\n            if (posted !== false) commentInputRef.current?.clear()"],
    ['[onReply, submitting]', '[onReply, submitting, agent]'],
    ["placeholder={t('reply')}", "placeholder={agent.placeholder ?? t('reply')}"],
    // MentionsInput reads its placeholder once, when it mounts, and whether the Agent can be asked is known a moment
    // later: the (still empty) input is mounted again when the placeholder changes.
    ["          <MentionsInput\n            ref={commentInputRef}\n", "          <MentionsInput\n            key={agent.inputKey}\n            ref={commentInputRef}\n"],
    ["            disabled={submitting}\n          />\n        )}\n", "            disabled={submitting}\n          />\n        )}\n        <CommentAgentChoices agent={agent} />\n"],
  ]],
  // The Agent user's messages carry an "Agent" badge; its id reaches the page as a meta tag (agent/native.mjs).
  ['services/web/frontend/js/features/review-panel/components/review-panel-entry-user.tsx', [
    ["import { useTranslation } from 'react-i18next'\n", "import { useTranslation } from 'react-i18next'\nimport getMeta from '@/utils/meta'\n"],
    ["      {userName}\n", "      {userName}\n      {Boolean(user?.id) && user?.id === getMeta('ol-litralibAgentUser') && <span className=\"lt-agent-badge\">Agent</span>}\n"],
  ]],
  ['services/web/app/views/project/editor/_meta.pug', [
    ['!= moduleIncludes("editor:meta", locals)', 'meta(name="ol-litralibAgentUser" content=(settings.litralibAgentUserId || \'\'))\n\n!= moduleIncludes("editor:meta", locals)'],
  ]],
]

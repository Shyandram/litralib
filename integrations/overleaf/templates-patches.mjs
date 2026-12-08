// SPDX-License-Identifier: AGPL-3.0-only
// Project templates (module/templates, docs/superpowers/specs/2026-11-10-writer-project-templates-design.md): Writer's
// New project menu gets "From a template…" through two module slots that CE leaves empty (Server Pro fills them with
// its GitHub import). Its click opens the slot's modal, which is our dialog.
export default [
  ['services/web/config/settings.defaults.js', [
    ['    importProjectFromGithubModalWrapper: [],', "    importProjectFromGithubModalWrapper: [Path.resolve(__dirname, '../modules/litralib/frontend/templates/template-modal.jsx')],"],
    ['    importProjectFromGithubMenu: [],', "    importProjectFromGithubMenu: [Path.resolve(__dirname, '../modules/litralib/frontend/templates/template-menu.jsx')],"],
  ]],
  // The welcome page of an empty project list has its own "Create a new project" list that does not read the slot.
  ['services/web/frontend/js/features/project-list/components/welcome-message-new/welcome-message-create-new-project-dropdown.tsx', [
    ["import { useFeatureFlag } from '@/shared/context/split-test-context'\n",
      "import { useFeatureFlag } from '@/shared/context/split-test-context'\nimport LitralibNewProjectItems from '../../../../../../modules/litralib/frontend/templates/template-menu'\n"],
    ['        {isOverleaf && (\n',
      "        <li role=\"none\"><LitralibNewProjectItems onClick={e => handleDropdownItemClick(e, 'import_from_github', 'import-from-github')} /></li>\n        {isOverleaf && (\n"],
  ]],
]

// SPDX-License-Identifier: AGPL-3.0-only
// Which of Writer's New project items was chosen. Overleaf's menu slot opens one modal slot for both ("From a
// template…" and "From Git..."), so the menu notes the choice here before it opens the modal, and the modal wrapper
// reads it. No imports.
let choice = 'template'
export const chooseNewProject = value => { choice = value === 'git' ? 'git' : 'template' }
export const newProjectChoice = () => choice

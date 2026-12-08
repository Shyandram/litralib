// SPDX-License-Identifier: AGPL-3.0-only
// The Agent's flow (docs/superpowers/specs/2026-11-11-agent-inline-review-design.md, Addendum): a person's setting
// "When the Agent edits", for all of their projects and kept on Writer's server (which follows it, not the browser), and
// the Agent's explanation of a turn's changes, which is its reply. Pure, shared by turns.mjs and the Agent panel.
export const EDIT_MODES = Object.freeze([
  // The change goes in at once and each place is marked with Keep / Revert.
  Object.freeze({ id: 'mark', name: 'Mark changes for me to review' }),
  // The change comes back as a suggestion (line comparison, Apply / Discard); marked once applied.
  Object.freeze({ id: 'ask', name: 'Ask before changing' }),
  // The change goes in with no marks; Undo remains.
  Object.freeze({ id: 'plain', name: 'Change without marks' }),
])
export const DEFAULT_EDITS = 'mark'
export const isEditMode = value => typeof value === 'string' && EDIT_MODES.some(mode => mode.id === value)
export const normalizeEdits = value => (isEditMode(value) ? value : DEFAULT_EDITS)

export const NO_EXPLANATION = 'The Agent gave no explanation.'
// LitraLib answers "Done." when the Agent's reply was empty: that is not an explanation.
const PLACEHOLDER = 'Done.'
// Turns whose files changed or wait as a suggestion, and the file states that mean the Agent changed (or proposed) one.
// done: an applied turn beyond the Undo window (Agent history); its explanation stays.
const SETTLED = ['applying', 'applied', 'done', 'proposed', 'undoing', 'undone', 'discarded']
const CHANGED = ['pending', 'writing', 'applied', 'undone', 'kept']

// The explanation block of a turn that changed (or proposes to change) files: { given, text }; null for any other
// turn (a question's answer, a turn that changed nothing, one still under way or failed).
export function turnExplanation(turn) {
  if (!turn || !SETTLED.includes(turn.status) || !Array.isArray(turn.files) || !turn.files.some(file => CHANGED.includes(file?.state))) return null
  const text = typeof turn.answer === 'string' ? turn.answer.trim() : ''
  return text && text !== PLACEHOLDER ? { given: true, text } : { given: false, text: '' }
}

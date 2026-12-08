// SPDX-License-Identifier: AGPL-3.0-only
// The one-time "How Writer works" card: whether this browser has seen it. A browser that refuses storage (a private
// window) still shows the card, and "Got it" then holds for as long as the page is open.
const KEY = 'litralib-writer-welcome-v1'
export const WELCOME_EVENT = 'litralib:welcome'
export const WELCOME_LINES = [
  { name: 'Sources', text: 'the papers you have read, with their quotes and notes.' },
  { name: 'Argument', text: 'what your research map says each section should argue.' },
  { name: 'Review', text: 'the checks to run before you send the paper.' },
  { name: 'Agent', text: 'ask for a change and keep or revert each place.' },
]

export function welcomeState(storage) {
  let held = null   // the answer for this page when storage cannot be used
  return {
    seen() {
      if (held !== null) return held
      try { return storage?.getItem(KEY) === '1' } catch { return false }
    },
    dismiss() {
      try { if (!storage) throw new Error('no storage'); storage.setItem(KEY, '1'); held = null } catch { held = true }
    },
    reopen() {
      try { if (!storage) throw new Error('no storage'); storage.removeItem(KEY); held = null } catch { held = false }
    },
  }
}

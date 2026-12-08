// SPDX-License-Identifier: AGPL-3.0-only
// Quick requests in the Agent composer (docs/superpowers/specs/2026-11-16-agent-quick-requests-design.md): one tap
// sends a fixed request. The passage ones show while a passage is selected (editor or PDF); "Fix compile errors"
// while the last compile has errors. passage: whether the selected passage (or, on a phone, this section) goes with it;
// the compile errors say where to look themselves. Labels and requests are text, never HTML.
export const QUICK_PASSAGE = Object.freeze([
  { id: 'shorten', label: 'Shorten', passage: true, request: 'Shorten the selected passage by about a third. Keep its meaning, citations, labels, math and LaTeX commands.' },
  { id: 'grammar', label: 'Fix grammar', passage: true, request: 'Fix grammar, spelling and punctuation in the selected passage only. Change nothing else.' },
  { id: 'academic', label: 'Academic English', passage: true, request: 'Rewrite the selected passage in clear academic English, translating it if it is in another language. Keep citations, labels, math and LaTeX commands.' },
  { id: 'explain', label: 'Explain', passage: true, request: 'Explain the selected passage, and its math if it has any, in plain words. Do not change any file.' },
])
export const QUICK_COMPILE = Object.freeze({ id: 'compile', label: 'Fix compile errors', passage: false, request: 'Fix the errors of the last compile. Change only what the errors need.' })

// The chips to show: the passage ones with a selected passage, then Fix compile errors with errors.
export function quickRequests({ focus, compileErrors } = {}) {
  return [...(focus && String(focus.text ?? '').trim() ? QUICK_PASSAGE : []), ...(Number(compileErrors) > 0 ? [QUICK_COMPILE] : [])]
}

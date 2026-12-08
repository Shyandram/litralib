// SPDX-License-Identifier: AGPL-3.0-only
// Writer on phones (docs/superpowers/specs/2026-11-11-writer-on-phones-design.md): Overleaf renders the editor page
// without a viewport tag (ProjectController's metadata.viewport === false), so phone browsers lay it out about 980px
// wide and never reach the phone layout. With the LitraLib shell the page gets one: device width; viewport-fit=cover
// makes the safe-area insets real; interactive-widget=resizes-content shrinks the layout for Android's keyboard (iOS
// ignores it). Pinch zoom stays allowed. Same anchor as the shell, comments and git hunks, applied after them.
export default [
  ['services/web/app/views/project/editor/_meta.pug', [
    ['!= moduleIncludes("editor:meta", locals)',
      'if settings.litralibShell !== \'stock\'\n\tmeta(name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content")\n\n!= moduleIncludes("editor:meta", locals)'],
  ]],
]

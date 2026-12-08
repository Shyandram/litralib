// SPDX-License-Identifier: AGPL-3.0-only
// Lattice interface (web/docs/writer-lattice-redesign.md): the editor page renders the LitraLib shell instead of
// Overleaf's layout unless LITRALIB_WRITING_SHELL=stock, and every page takes the Lattice theme.
export default [
  // Release 5: a short editor toolbar in the Writer shell. Math, insert (link, citation, figure, table) and lists live
  // under "More"; the slash menu and the selection bar serve them in the text. The stock shell is unchanged.
  ['services/web/frontend/js/features/source-editor/components/codemirror-toolbar.tsx', [
    ["      // find all the available items\n      for (const buttonGroup of buttonGroups) {",
      "      // LitraLib: in the Writer shell these groups always sit under More.\n      if (document.querySelector('meta[name=\"ol-litralibShell\"]')?.getAttribute('content') !== 'stock') {\n        for (const buttonGroup of buttonGroups) {\n          if (/^(group-math|group-misc|misc-.*|group-list)$/.test(buttonGroup.dataset.overflow || '')) {\n            overflowedItemsRef.current.add(buttonGroup.dataset.overflow!)\n            buttonGroup.classList.add('overflow-hidden')\n          }\n        }\n      }\n\n      // find all the available items\n      for (const buttonGroup of buttonGroups) {"],
  ]],
  ['services/web/frontend/js/features/ide-react/components/layout/main-layout.tsx', [
    ["import importOverleafModules from '../../../../../macros/import-overleaf-module.macro'",
      "import importOverleafModules from '../../../../../macros/import-overleaf-module.macro'\nimport LitralibShell, { litralibShellEnabled } from '../../../../../../modules/litralib/frontend/shell/lattice-shell'"],
    ['export default function MainLayout() {\n',
      "export default function MainLayout() {\n  if (litralibShellEnabled()) return <LitralibShell panels={mainEditorLayoutPanels} modals={mainEditorLayoutModalsModules} />\n  return <OverleafMainLayout />\n}\n\nfunction OverleafMainLayout() {\n"],
  ]],
  ['services/web/app/views/project/editor/_meta.pug', [
    ['!= moduleIncludes("editor:meta", locals)',
      'meta(name="ol-litralibShell" content=(settings.litralibShell || \'lattice\'))\n\n!= moduleIncludes("editor:meta", locals)'],
  ]],
  ['services/web/frontend/stylesheets/main-style.scss', [
    ["@import '../fonts/inter/inter.css';", "@import '../fonts/inter/inter.css';\n@import '../../modules/litralib/frontend/lattice/design/fonts/ioskeley-mono.css';"],
    ["@import 'ciam/all';", "@import 'ciam/all';\n\n// LitraLib Writer: Lattice theme over every page\n@import '../../modules/litralib/frontend/shell/theme';"],
  ]],
  // Writer's own word for the build button (docs/superpowers/specs/2026-11-13-one-product-design.md, Words).
  ['services/web/locales/en.json', [
    ['  "recompile": "Recompile",', '  "recompile": "Update preview",'],
  ]],
  // The default editor face becomes Lattice's Ioskeley Mono; the other font choices (incl. OpenDyslexic) stay.
  ['services/web/frontend/js/shared/utils/styles.ts', [
    ["  monaco: ['Monaco', 'Menlo',", "  monaco: ['Ioskeley Mono', 'Monaco', 'Menlo',"],
  ]],
]

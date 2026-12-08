// SPDX-License-Identifier: AGPL-3.0-only
// Git clone, pull and push (module/git): the switch reaches the project list (New project > From Git...) and the editor
// (the Git panel) as meta ol-litralibGit = 'on' | 'off'. The project list page has no module include hook, so both
// pages are patched; the editor's at the same anchor the shell and comment patches use.
const TAG = "content=(settings.litralibGit && settings.litralibGit.enabled ? 'on' : 'off')"
export default [
  ['services/web/app/views/project/list-react.pug', [
    ["\tmeta(name='ol-inactiveTutorials' data-type='json' content=inactiveTutorials)\n",
      "\tmeta(name='ol-inactiveTutorials' data-type='json' content=inactiveTutorials)\n\tmeta(name='ol-litralibGit' " + TAG + ")\n"],
  ]],
  ['services/web/app/views/project/editor/_meta.pug', [
    ['!= moduleIncludes("editor:meta", locals)', 'meta(name="ol-litralibGit" ' + TAG + ')\n\n!= moduleIncludes("editor:meta", locals)'],
  ]],
]

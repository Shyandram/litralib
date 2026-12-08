// Writer on phones: the editor page gets a viewport tag (phone-patches.mjs) so phone browsers lay it out at their own
// width and reach the phone layout at all, and the upstream behaviour the phone features rely on without patching is
// pinned here, so an Overleaf upgrade fails loudly instead of quietly breaking a phone feature.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import phonePatches from '../phone-patches.mjs'
import shellPatches from '../shell-patches.mjs'
import commentsPatches from '../comments-patches.mjs'
import gitPatches from '../git-patches.mjs'

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..')
const upstream = path.join(root, '../../../overleaf-writing-upstream')
const pin = JSON.parse(await fs.readFile(path.join(root, 'upstream.json'), 'utf8')).commit
const show = file => execFileSync('git', ['show', `${pin}:${file}`], { cwd: upstream, encoding: 'utf8' })
const META = 'services/web/app/views/project/editor/_meta.pug'
const VIEWPORT = 'meta(name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content")'
const hunks = (patches, file) => patches.filter(([name]) => name === file).flatMap(([, replacements]) => replacements)
function apply(file, replacements, text = show(file)) {
  for (const [before, after] of replacements) {
    assert.equal(text.split(before).length, 2, `${file}: ${before}`)
    text = text.replace(before, () => after)
  }
  return text
}
// _meta.pug as prepare.mjs leaves it: shell, comments, git, then phone (the order of its `changes`).
const metaSets = [shellPatches, commentsPatches, gitPatches, phonePatches]
const fullMeta = () => apply(META, metaSets.flatMap(set => hunks(set, META)))

test('phone patches change only the editor page meta, once', () => {
  assert.deepEqual(phonePatches.map(([file]) => file), [META])
  assert.equal(hunks(phonePatches, META).length, 1)
})

test('the editor page gets one viewport tag in its head, only with the LitraLib shell', () => {
  const meta = fullMeta()
  assert.equal(meta.split('name="viewport"').length, 2, 'exactly one viewport meta')
  assert.ok(meta.includes(`if settings.litralibShell !== 'stock'\n\t${VIEWPORT}\n\n!= moduleIncludes("editor:meta", locals)`), 'inside the shell condition, indented with a tab, before the module includes')
  assert.ok(meta.indexOf(VIEWPORT) < meta.indexOf('!= moduleIncludes("editor:meta", locals)'))
  // The page puts editor/_meta into `block meta`, which layout-base.pug renders inside head (a viewport tag in body is
  // ignored by phone browsers).
  const layout = show('services/web/app/views/layout-base.pug').split('\n')
  assert.equal(layout[18], '\thead', 'head at line 19')
  assert.equal(layout[51], '\t\tblock meta', 'block meta inside head at line 52')
  assert.ok(layout.slice(19, 51).every(line => line === '' || line.startsWith('\t\t')), 'nothing between them leaves head')
  const ide = show('services/web/app/views/project/ide-react.pug')
  assert.match(ide, /^extends \.\.\/layout-react$/m)
  assert.match(show('services/web/app/views/layout-react.pug'), /^extends \.\/layout-base$/m)
  assert.match(ide, /^block append meta\n\tinclude editor\/_meta$/m)
})

test('prepare.mjs applies the phone patch last and upgrades a checkout prepared by the release before', async () => {
  const prepare = await fs.readFile(path.join(root, 'prepare.mjs'), 'utf8')
  assert.match(prepare, /^import phonePatches from '\.\/phone-patches\.mjs'$/m)
  assert.match(prepare, /  \.\.\.gitPatches,\n  \.\.\.phonePatches,\n/, 'after the git hunks in changes')
  assert.match(prepare, /\[\.\.\.transactionPatches, \.\.\.auditUiPatches, \.\.\.wordcountPatches, \.\.\.templatesPatches, \.\.\.iconsPatches, \.\.\.commentsPatches, \.\.\.gitPatches, \.\.\.phonePatches\]/)
  // The acceptance loop in prepare.mjs: the fully patched file with one set's hunks reversed. For the phone set that
  // is exactly what the release before wrote (shell, comments and git hunks only).
  const patched = fullMeta()
  let old = patched
  for (const [before, after] of [...hunks(phonePatches, META)].reverse()) old = old.replace(after, () => before)
  assert.equal(old, apply(META, [shellPatches, commentsPatches, gitPatches].flatMap(set => hunks(set, META))))
  assert.doesNotMatch(old, /name="viewport"/)
})

// Behaviour the phone features rely on without patching it (counts at the pinned commit).
const JS = 'services/web/frontend/js/features/'
const PINS = [
  ['services/web/app/src/Features/Project/ProjectController.mjs', 'metadata: { viewport: false },', 1, 'the editor page has no viewport tag of its own, so phone-patches.mjs adds one'],
  [JS + 'source-editor/extensions/index.ts', '  EditorView.lineWrapping,', 1, 'phone editing relies on lines always wrapping'],
  [JS + 'source-editor/extensions/index.ts', 'moduleExtensions.map(extension => extension(options)),', 1, 'the source editor module extension slot'],
  [JS + 'source-editor/extensions/theme.ts', "fontSize: 'var(--font-size)',", 5, 'the 16px phone editor text overrides the theme font size on .cm-content, .cm-gutters and the cursor'],
  [JS + 'source-editor/extensions/context-menu.ts', '  !isMobile', 1, 'the editor context menu stays off on touch devices (the key bar replaces it)'],
  [JS + 'pdf-preview/hooks/use-mouse-wheel-zoom.ts', 'if ((event.metaKey || event.ctrlKey) && !isScrollingRef.current) {', 1, 'pinch zoom sends Ctrl+wheel to the PDF viewer'],
  [JS + 'pdf-preview/hooks/use-mouse-wheel-zoom.ts', 'const SCALE_FACTOR_DIVISOR = 20', 1, 'pinch zoom (pinchStep) inverts the wheel zoom factor'],
  [JS + 'pdf-preview/hooks/use-mouse-wheel-zoom.ts', 'const MAX_SCALE_FACTOR = 1.2', 1, 'pinch zoom (pinchStep) caps each step at the wheel zoom maximum'],
  [JS + 'pdf-preview/hooks/use-mouse-wheel-zoom.ts', "pdfJsWrapper.container.addEventListener('wheel', wheelListener)", 1, 'pinch zoom dispatches its wheel events on the PDF container'],
  [JS + 'pdf-preview/hooks/use-synctex.ts', "'synctex:sync-to-position',", 1, 'the PDF tap bar Edit here jumps through the synctex:sync-to-position event'],
  [JS + 'pdf-preview/components/pdf-js-viewer.tsx', "textLayerDiv.addEventListener('dblclick', doubleClickListener)", 1, 'the PDF double-click jump has no touch equivalent, so the tap bar adds one'],
  [JS + 'pdf-preview/components/pdf-js-viewer.tsx', 'if (!pdfJsWrapper.isVisible()) {', 2, 'Update preview and back relies on the parked (laid out) PDF keeping its tracked position'],
  [JS + 'pdf-preview/util/pdf-js-wrapper.ts', 'return this.viewer.container.offsetParent !== null', 1, 'parked panes use visibility: hidden, which still counts as visible'],
  [JS + 'ide-react/context/editor-manager-context.tsx', 'if (!options.keepCurrentView) {', 1, 'Back on a phone and the Comments sheet open docs with keepCurrentView'],
  ['services/web/frontend/stylesheets/pages/editor/review-panel.scss', '--review-panel-width: 230px;', 1, 'the review panel is too narrow for phones, so phones use the Comments sheet'],
]

test('the upstream behaviour the phone features rely on is still there', () => {
  for (const [file, text, count, feature] of PINS) assert.equal(show(file).split(text).length - 1, count, `${file}: "${text.trim()}" (${feature})`)
})

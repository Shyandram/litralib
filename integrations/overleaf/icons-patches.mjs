// SPDX-License-Identifier: AGPL-3.0-only
// One icon set (docs/superpowers/specs/2026-11-10-writer-as-product-design.md, goal 7): Overleaf's icon component draws
// the Phosphor glyph that module/frontend/shell/stock-glyphs.jsx maps a stock name to, inside the same span, so
// Overleaf's own sizing and colour rules keep working; an unmapped name keeps the stock font. The browser-tab icons
// are replaced file for file (brand/), compile-status variants included.
export default [
  ['services/web/frontend/js/shared/components/material-icon.tsx', [
    ["import unfilledIconTypes from '../../../fonts/material-symbols/unfilled-symbols.mjs'",
      "import unfilledIconTypes from '../../../fonts/material-symbols/unfilled-symbols.mjs'\nimport { stockGlyph } from '../../../../modules/litralib/frontend/shell/stock-glyphs'"],
    ['  return (\n    <>\n      <span\n        className={iconClassName}',
      "  const Glyph = stockGlyph(type)\n\n  return (\n    <>\n      <span\n        className={Glyph ? iconClassName + ' lt-stock-glyph' : iconClassName}"],
    ['        {type}\n      </span>', '        {Glyph ? <Glyph size="1em" weight="regular" /> : type}\n      </span>'],
  ]],
  // No "Overleaf" in the interface: the footer's notice goes with "Powered by Overleaf" (nav.hide_powered_by); the
  // credit and the AGPL source stay one link away (Source code (AGPL)). Logos are named after Writer.
  ['services/web/app/views/layout/thin-footer.pug', [
    ["\t\tif settings.env === 'server-ce'\n", "\t\tif settings.env === 'server-ce' && !settings.nav.hide_powered_by\n"],
  ]],
  ['services/web/frontend/js/shared/components/footer/thin-footer.tsx', [
    ["        {env === 'server-ce' && (", "        {env === 'server-ce' && showPoweredBy && ("],
  ]],
  ['services/web/frontend/js/shared/components/sidebar/ds-nav-overleaf-logo.tsx', [
    ['alt="Overleaf, A Digital Science Solution"', 'alt={appName}'],
  ]],
  ['services/web/frontend/js/shared/components/interstitial.tsx', [
    ['alt="Overleaf"', 'alt="LitraLib Writer"'],
  ]],
  // Writer's words (docs/superpowers/specs/2026-11-21-writer-own-transitions-design.md, decision 2): every interface
  // string, in the browser and on server pages, says "Writer" where Overleaf's says "Overleaf" (module/frontend/
  // brand-words.mjs); the editor themes named after Overleaf are labelled for Writer, their stored values unchanged.
  ['services/web/frontend/js/i18n.ts', [
    ["import getMeta from '@/utils/meta'\n", "import getMeta from '@/utils/meta'\nimport { writerWords } from '../../modules/litralib/frontend/brand-words.mjs'\n"],
    ["i18n.addResourceBundle(LANG, 'translation', lang)", "i18n.addResourceBundle(LANG, 'translation', writerWords(lang))"],
  ]],
  ['services/web/app/src/infrastructure/Translations.mjs', [
    ["import SafeHTMLSubstitution from '../Features/Helpers/SafeHTMLSubstitution.mjs'\n", "import SafeHTMLSubstitution from '../Features/Helpers/SafeHTMLSubstitution.mjs'\nimport { writerWords } from '../../../modules/litralib/frontend/brand-words.mjs'\n"],
    ['  en,\n', '  en: writerWords(en),\n'],
  ]],
  ['services/web/frontend/js/features/ide-settings/hooks/use-editor-theme-option-groups.tsx', [
    ["const overrides = new Map([['overleaf', 'overleaf light']])", "const overrides = new Map([\n  ['overleaf', 'classic light'],\n  ['overleaf_dark', 'writer dark'],\n])"],
  ]],
  // Writer's own loading screen for every transition (docs/superpowers/specs/2026-11-21-writer-own-transitions-design.md):
  // the mark whole and still, a progress bar with its value, the label in the interface font (shell/theme.scss), in
  // place of Overleaf's logo filling up, its serif label and blinking dots.
  ['services/web/frontend/js/shared/components/loading-branded.tsx', [
    ['      <div className="loading-screen-brand-container">\n        <div\n          className="loading-screen-brand"\n          style={{ height: `${loadProgress}%` }}\n        />\n      </div>\n',
      '      <div className="lt-loading-mark" aria-hidden="true" />\n      {!hasError && (\n        <div\n          className="lt-loading-bar"\n          role="progressbar"\n          aria-label={label || t(\'loading\')}\n          aria-valuemin={0}\n          aria-valuemax={100}\n          aria-valuenow={Math.round(loadProgress)}\n        >\n          <span style={{ width: `${Math.round(loadProgress)}%` }} />\n        </div>\n      )}\n'],
    ['type LoadingBrandedTypes = {\n', "import { useTranslation } from 'react-i18next'\n\ntype LoadingBrandedTypes = {\n"],
    ['}: LoadingBrandedTypes) {\n  return (\n', '}: LoadingBrandedTypes) {\n  const { t } = useTranslation()\n  return (\n'],
    ['        <div className="h3 loading-screen-label" aria-live="polite">\n          {label}\n          <span className="loading-screen-ellip" aria-hidden="true">\n            .\n          </span>\n          <span className="loading-screen-ellip" aria-hidden="true">\n            .\n          </span>\n          <span className="loading-screen-ellip" aria-hidden="true">\n            .\n          </span>\n        </div>\n',
      '        <div className="lt-loading-label" aria-live="polite">\n          {label}\n          <span aria-hidden="true">…</span>\n        </div>\n'],
  ]],
  // A share link's "Join project" screen and the project list's loading are Writer's too (review of 2026-11-21).
  ['services/web/frontend/js/features/token-access/components/access-attempt-screen.tsx', [
    ['        <div className="loading-screen">\n          <div className="loading-screen-brand-container">\n            <div\n              className="loading-screen-brand"\n              style={{ height: loadingScreenBrandHeight }}\n            />\n          </div>\n\n          <h3 className="loading-screen-label text-center">\n            {t(\'join_project\')}\n            {inflight && <LoadingScreenEllipses />}\n          </h3>\n', '        <div className="loading-screen">\n          <div className="lt-loading-mark" aria-hidden="true" />\n          <div\n            className="lt-loading-bar"\n            role="progressbar"\n            aria-label={t(\'join_project\')}\n            aria-valuemin={0}\n            aria-valuemax={100}\n            aria-valuenow={parseInt(loadingScreenBrandHeight, 10) || 0}\n          >\n            <span style={{ width: loadingScreenBrandHeight }} />\n          </div>\n\n          <div className="lt-loading-label">\n            {t(\'join_project\')}\n            {inflight && <span aria-hidden="true">…</span>}\n          </div>\n'],
    ['  return (\n    <div className="loading-screen">\n      <div className="loading-screen-brand-container">\n        <div\n          className="loading-screen-brand"\n          style={{ height: loadingScreenBrandHeight }}\n        />\n      </div>\n\n      <h3 className="loading-screen-label text-center">\n        {t(\'join_project\')}\n        {inflight && <LoadingScreenEllipses />}\n      </h3>\n', '  return (\n    <div className="loading-screen">\n      <div className="lt-loading-mark" aria-hidden="true" />\n      <div\n        className="lt-loading-bar"\n        role="progressbar"\n        aria-label={t(\'join_project\')}\n        aria-valuemin={0}\n        aria-valuemax={100}\n        aria-valuenow={parseInt(loadingScreenBrandHeight, 10) || 0}\n      >\n        <span style={{ width: loadingScreenBrandHeight }} />\n      </div>\n\n      <div className="lt-loading-label">\n        {t(\'join_project\')}\n        {inflight && <span aria-hidden="true">…</span>}\n      </div>\n'],
  ]],
  ['services/web/frontend/js/features/project-list/components/project-list-root.tsx', [
    ["      <LoadingBranded loadProgress={loadProgress} label={t('loading')} />\n", '      <div className="loading-screen lt-loading-page">\n        <LoadingBranded loadProgress={loadProgress} label={t(\'loading\')} />\n      </div>\n'],
  ]],
  ['services/web/app/views/project/ide-react.pug', [
    ["\t\t\t.loading-screen-brand-container\n\t\t\t\t.loading-screen-brand(style='height: 20%')\n\t\t\th3.loading-screen-label #{translate(\"loading\")}\n\t\t\t\tspan.loading-screen-ellip .\n\t\t\t\tspan.loading-screen-ellip .\n\t\t\t\tspan.loading-screen-ellip .\n",
      "\t\t\t.lt-loading-mark(aria-hidden='true')\n\t\t\t.lt-loading-bar(role='progressbar' aria-label=translate(\"loading\") aria-valuemin='0' aria-valuemax='100' aria-valuenow='20')\n\t\t\t\tspan(style='width: 20%')\n\t\t\t.lt-loading-label #{translate(\"loading\")}\n\t\t\t\tspan(aria-hidden='true') …\n"],
  ]],
  ['services/web/app/views/project/editor/new_from_template.pug', [
    ["\t\t\t.loading-screen-brand-container\n\t\t\t\t.loading-screen-brand(\n\t\t\t\t\tstyle=\"height: 20%;\"\n\t\t\t\t)\n\n\t\t\th3.loading-screen-label() #{translate(\"Opening template\")}\n\t\t\t\tspan.loading-screen-ellip .\n\t\t\t\tspan.loading-screen-ellip .\n\t\t\t\tspan.loading-screen-ellip .\n",
      "\t\t\t.lt-loading-mark(aria-hidden='true')\n\t\t\t.lt-loading-bar(role='progressbar' aria-label=translate(\"Opening template\") aria-valuemin='0' aria-valuemax='100' aria-valuenow='20')\n\t\t\t\tspan(style='width: 20%')\n\t\t\t.lt-loading-label #{translate(\"Opening template\")}\n\t\t\t\tspan(aria-hidden='true') …\n"],
  ]],
  // The example project of the New project menu is Writer's (Community Edition uses example-project-sp); projects
  // already made are the writers' own and stay as they are.
  ['services/web/app/templates/project_files/example-project-sp/main.tex', [
    ["Once you're familiar with the editor, you can find various project settings in the Overleaf menu, accessed via the button in the very top left of the editor.",
      "Once you're familiar with the editor, you can find the project settings under More, at the top right of the window."],
    ["With Overleaf, all the formatting", 'With Writer, all the formatting'],
    ["If you're using Rich Text mode,", "If you're using Visual,"],
    ['Overleaf supports many different languages,', 'LaTeX supports many different languages,'],
    ['To change the spell check language, simply open the Overleaf menu at the top left of the editor window, scroll down to the spell check setting, and adjust accordingly.',
      'To change the spell check language, open Settings from More, at the top right of the window, and choose it there.'],
    ['We hope you find Overleaf useful!', 'We hope you find Writer useful!'],
  ]],
  // The browser manifest is Writer's and lives under the Writer path (Overleaf's sat at the site root, the library's);
  // the pinned-tab colour is Lattice's text colour, not Overleaf green.
  ['services/web/app/views/_metadata.pug', [
    ["\tcolor='#046530'\n", "\tcolor='#242426'\n"],
    ["\thref='/web.sitemanifest.json'\n", "\thref=buildBaseAssetPath() + 'web.sitemanifest.json'\n"],
  ]],
]

export const brandCopies = [
  ...['favicon.svg', 'favicon-compiled.svg', 'favicon-compiling.svg', 'favicon-error.svg', 'favicon-16x16.png',
    'favicon-32x32.png', 'apple-touch-icon.png', 'favicon.ico', 'mask-favicon.svg'].map(name => ['brand/' + name, 'services/web/public/' + name]),
  // Overleaf's own marks, file for file (docs/superpowers/specs/2026-11-17-no-overleaf-marks-design.md): the "O" of the
  // loading screen, the empty PDF and file panes and the password pages; the wordmarks of the project list, the navbar,
  // invitations and notices; the image other sites show for a shared link.
  ...[['ol-mark.svg', ['overleaf-o.svg', 'overleaf-o-dark.svg', 'overleaf-o-white.svg']], ['ol-mark-grey.svg', ['overleaf-o-grey.svg']],
    ['ol-wordmark.svg', ['overleaf.svg', 'overleaf-black.svg', 'overleaf-green.svg']], ['ol-wordmark-dark.svg', ['overleaf-white.svg']],
    ['litralib-mark-192.png', ['overleaf_og_logo.png']]].flatMap(([from, names]) => names.map(name => ['brand/' + from, 'services/web/public/img/ol-brand/' + name])),
  ...[['ol-wordmark.svg', ['overleaf.svg', 'overleaf-black.svg', 'overleaf-green.svg', 'overleaf-logo.svg', 'overleaf-a-ds-solution-mallard.svg']],
    ['ol-wordmark-dark.svg', ['overleaf-white.svg', 'overleaf-a-ds-solution-mallard-dark.svg']]].flatMap(([from, names]) => names.map(name => ['brand/' + from, 'services/web/frontend/js/shared/svgs/' + name])),
  // Writer's browser manifest and its icon; Overleaf's green logo at the site root, which its manifest named.
  ...['web.sitemanifest.json', 'litralib-mark-192.png'].map(name => ['brand/' + name, 'services/web/public/' + name]),
  ['brand/ol-mark.svg', 'services/web/public/overleaf-logo.svg'],
]

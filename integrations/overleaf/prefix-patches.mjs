// SPDX-License-Identifier: AGPL-3.0-only
// Exact integration points at the pinned upstream revision. No body rewrites.
export default [
  ['services/web/app/src/infrastructure/Server.mjs', [
    ["import express from 'express'", "import express from 'express'\nimport { configurePublicPath } from '../../../modules/litralib/public-path-server.mjs'"],
    ['const app = express()', 'const app = express()\nconst writerMount = configurePublicPath(app, Settings)'],
    ['      domain: Settings.cookieDomain,', '      domain: Settings.cookieDomain,\n      path: Settings.cookiePath || Settings.publicPath || "/",'],
    ['app.use(publicApiRouter)', 'app.use(writerMount, publicApiRouter)'],
    ['app.use(webRouter)', 'app.use(writerMount, webRouter)'],
  ]],
  ['services/web/app/src/infrastructure/Views.mjs', [
    ["import Settings from '@overleaf/settings'", "import Settings from '@overleaf/settings'\nimport writerPugPlugin from '../../../modules/litralib/public-path-pug.cjs'"],
    ['const PUG_COMPILE_ARGUMENTS = {', 'const PUG_COMPILE_ARGUMENTS = {\n  plugins: [writerPugPlugin],'],
  ]],
  ['services/web/babel.config.cjs', [
    ['module.exports = {', "const writerPath = require('node:path')\nconst writerFs = require('node:fs')\nconst writerCrypto = require('node:crypto')\nconst writerPlugin = writerPath.join(__dirname, 'modules/litralib/public-path-babel.cjs')\nmodule.exports = {"],
    ["  plugins: ['macros'],", "  plugins: ['macros', [writerPlugin, { webRoot: __dirname, revision: writerCrypto.createHash('sha256').update(writerFs.readFileSync(writerPlugin)).digest('hex') }]],"],
  ]],
  ['services/web/webpack.config.js', [
    ["    publicPath: '/',", "    publicPath: process.env.LITRALIB_WRITING_BASE_PATH || '/',"],
    ["    workerPublicPath: '/',", "    workerPublicPath: process.env.LITRALIB_WRITING_BASE_PATH || '/',"],
    ['    new webpack.EnvironmentPlugin({', "    new webpack.EnvironmentPlugin({\n      LITRALIB_WRITING_BASE_PATH: '/',"],
  ]],
  ['services/web/app/src/infrastructure/ExpressLocals.mjs', [
    ["import Settings from '@overleaf/settings'", "import Settings from '@overleaf/settings'\nimport { publicUrl as writerPublicUrl } from '../../../modules/litralib/public-path.mjs'"],
    ["return staticFilesBase + '/'", "return staticFilesBase + (Settings.publicPath || '/')"],
    ['res.locals.mathJaxPath = `/js/libs/mathjax-${PackageVersions.version.mathjax}/tex-svg.js`', 'res.locals.mathJaxPath = writerPublicUrl(Settings.publicPath, `/js/libs/mathjax-${PackageVersions.version.mathjax}/tex-svg.js`)'],
    ['res.locals.dictionariesRoot = `/js/dictionaries/${PackageVersions.version.dictionaries}/`', 'res.locals.dictionariesRoot = writerPublicUrl(Settings.publicPath, `/js/dictionaries/${PackageVersions.version.dictionaries}/`)'],
  ]],
  ['services/web/app/src/Features/Compile/ClsiManager.mjs', [
    ["import Settings from '@overleaf/settings'", "import Settings from '@overleaf/settings'\nimport { publicUrl as writerPublicUrl } from '../../../../modules/litralib/public-path.mjs'"],
    ['url: new URL(file.url).pathname,', 'url: writerPublicUrl(Settings.publicPath, new URL(file.url).pathname),'],
  ]],
  ['services/web/frontend/js/features/ide-react/hooks/use-convert-project.ts', [
    ['const url = new URL(window.location.origin)\n    url.pathname = `/project/${projectId}/download/conversion/${type}`', 'const url = new URL(`/project/${projectId}/download/conversion/${type}`, window.location.origin)'],
  ]],
  // Share links: upstream uses window.location.origin for everyone but admins, which drops the base path.
  ['services/web/frontend/js/features/share-project-modal/components/link-sharing.tsx', [
    ['let origin = window.location.origin\n', "let origin = (getMeta('ol-ExposedSettings').siteUrl || window.location.origin).replace(/\\/$/, '')\n"],
  ]],
  ['services/real-time/app.js', [
    ["import Settings from '@overleaf/settings'", "import Settings from '@overleaf/settings'\nimport { normalizePublicPath } from '../web/modules/litralib/public-path.mjs'"],
    ['io.configure(function () {', "io.configure(function () {\n  io.set('resource', normalizePublicPath(Settings.publicPath) + 'socket.io')"],
    ["app.get('/socket.io/socket.io.js', function (req, res) {", "app.get(normalizePublicPath(Settings.publicPath) + 'socket.io/socket.io.js', function (req, res) {"],
  ]],
]

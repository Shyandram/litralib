// SPDX-License-Identifier: AGPL-3.0-only
// Explicit native runtime profile. Every service/database binds dedicated loopback ports.
const Path = require('node:path')
const nativePaths = require('./compiler/paths.cjs')
const profile = require('./runtime-contract.cjs').runtimeContract()
const ports = profile.ports
const { normalizePublicPath } = require('./module/public-path.mjs')
const publicPath = normalizePublicPath(process.env.LITRALIB_WRITING_BASE_PATH)
const root = process.env.LITRALIB_WRITING_RUNTIME
if (!root || !Path.isAbsolute(root)) throw new Error('An absolute LITRALIB_WRITING_RUNTIME is required')
const secrets = require('./runtime-contract.cjs').readSecrets(root, profile.production)
const url = port => `http://127.0.0.1:${port}`
const internalPorts = ports.internal
const historyRoot = Path.join(root, 'data/history')
module.exports = {
  // Overleaf then logs a failed stream pipe (a browser that went away mid-download) instead of exiting.
  catchErrors: true,
  appName: profile.production ? 'LitraLib Writer' : 'LitraLib Writer — local development',
  publicPath,
  litralibProduction: profile.production,
  litralibSsoEnabled: require('./module/sso/config.mjs').ssoEnabled(),
  // Lattice interface; LITRALIB_WRITING_SHELL=stock backs out to Overleaf's layout without touching data.
  litralibShell: process.env.LITRALIB_WRITING_SHELL === 'stock' ? 'stock' : 'lattice',
  // Git clone, pull and push (module/git). Off with LITRALIB_WRITING_GIT=off, or when the invite secret (the credential
  // vault's key) is not at least 128 bits of hex. The file:// test transport only outside production. The working copies
  // live in data/git (inside the cold backup); one-command key files in tmp/git (outside it). GitHub (SSH keys) only with
  // LITRALIB_WRITING_GIT_GITHUB=on; otherwise Overleaf only. No null in here: Overleaf's settings merge recurses into
  // object values and throws on one.
  litralibGit: {
    enabled: process.env.LITRALIB_WRITING_GIT !== 'off' && typeof secrets.invite === 'string' && /^(?:[0-9a-f]{2}){16,}$/i.test(secrets.invite),
    github: process.env.LITRALIB_WRITING_GIT_GITHUB === 'on',
    testRoot: !profile.production && process.env.LITRALIB_WRITING_GIT_TEST_ROOT && Path.isAbsolute(process.env.LITRALIB_WRITING_GIT_TEST_ROOT) ? process.env.LITRALIB_WRITING_GIT_TEST_ROOT : '',
    dataDir: Path.join(root, 'data'),
    tempRoot: Path.join(root, 'tmp/git'),
  },
  siteUrl: profile.publicOrigin + publicPath.slice(0, -1),
  wsUrl: profile.publicOrigin + publicPath + 'socket.io',
  allowedOrigins: [profile.publicOrigin],
  mongo: { url: `mongodb://127.0.0.1:${ports.mongo}/${profile.database}?replicaSet=${profile.replica}` },
  internal: {
    ...Object.fromEntries(Object.entries(internalPorts).map(([name, port]) => [name, { host: '127.0.0.1', port }])),
    load_balancer_agent: { load_port: ports.clsiLoad, local_port: ports.clsiLocal },
  },
  apis: {
    web: { url: url(ports.internal.web), user: 'litralib-native', pass: secrets.api },
    realTime: { url: url(ports.internal.realTime) },
    documentupdater: { url: url(ports.internal.documentupdater) },
    clsi: { url: url(ports.internal.clsi), downloadHost: url(ports.output) },
    filestore: { url: url(ports.internal.filestore) },
    docstore: { url: url(ports.internal.docstore), pubUrl: url(ports.internal.docstore) },
    chat: { internal_url: url(ports.internal.chat) },
    notifications: { url: url(ports.internal.notifications) },
    project_history: { url: url(ports.internal.history), sendProjectStructureOps: true },
    v1_history: { url: `${url(ports.historyV1)}/api`, user: 'staging', pass: secrets.history },
  },
  security: { sessionSecret: secrets.session },
  httpAuthUsers: { 'litralib-native': secrets.api },
  projectInviteEncryptorOptions: { cipherLabel: '2026.3-v3', cipherPasswords: { '2026.3-v3': secrets.invite } },
  cookieName: ports.cookieName,
  cookiePath: publicPath,
  sameSiteCookie: 'lax',
  behindProxy: true,
  trustedProxyIps: 'loopback',
  secureCookie: profile.production,
  useMinifiedJs: true,
  cacheStaticAssets: true,
  allowAnonymousReadAndWriteSharing: false,
  ...(profile.production ? { disableLinkSharing: true, enabledLinkedFileTypes: [], enableGithubSync: false, enableGitBridge: false, enableHomepage: false } : {}),
  restrictInvitesToExistingAccounts: true,
  i18n: { defaultLng: 'en', subdomainLang: { www: { lngCode: 'en', url: profile.publicOrigin } } },
  // All document commands use the native Landlock/seccomp and cgroup boundary.
  clsi: { nativeRunner: true, dockerRunner: false, optimiseInDocker: false },
  enableConversions: false,
  enablePandocConversions: false,
  enablePdfConversions: false,
  enablePng2pdfConversions: false,
  path: { synctexBaseDir: compileName => Path.join(nativePaths(root).scratchRoot, compileName), ...Object.fromEntries(['dumpFolder', 'uploadFolder', 'projectHistories', 'compilesDir', 'clsiCacheDir', 'outputDir'].map(name => [name, Path.join(root, 'data', name)])) },
  filestore: { backend: 'fs', stores: {
    template_files: Path.join(root, 'data/template-files'),
    global_blobs: Path.join(historyRoot, 'global-blobs'),
    project_blobs: Path.join(historyRoot, 'project-blobs'),
  } },
  docstore: { backend: 'fs', bucket: Path.join(root, 'data/docstore') },
  defaultFeatures: { collaborators: -1, versioning: true, compileTimeout: 60, compileGroup: 'standard', trackChanges: false, references: true },
  // AGPL-3.0 section 13: every page footer offers the exact modified source of this build (served by the library).
  nav: { title: 'LitraLib Writer', hide_powered_by: true, header_extras: [{ text: 'LitraLib', url: profile.publicLibraryOrigin }], right_footer: [{ text: 'Source code (AGPL)', url: profile.publicLibraryOrigin + '/writer-source/' }] },
}

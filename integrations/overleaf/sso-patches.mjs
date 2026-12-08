// SPDX-License-Identifier: AGPL-3.0-only
export default [
  ['services/web/app/src/Features/User/UserPagesController.mjs',[
    ["import Settings from '@overleaf/settings'","import Settings from '@overleaf/settings'\nimport { ssoLoginPath } from '../../../../modules/litralib/sso/login.mjs'"],
    ["    const { query } = parseReq(req, loginPageSchema, { logOnly: true })","    const { query } = parseReq(req, loginPageSchema, { logOnly: true })\n    if (Settings.litralibSsoEnabled && !req.query?.sso) return res.redirect(ssoLoginPath(query.redir || req.session.postLoginRedirect, Settings.publicPath))\n    if (Settings.litralibSsoEnabled) return res.render('user/litralib-login', { title: 'Sign in to Writer', ssoSignIn: ssoLoginPath(query.redir || req.session.postLoginRedirect, Settings.publicPath), metadata: { robotsNoindexNofollow: true } })"],
  ]],
  ['services/web/app/src/Features/User/UserController.mjs',[
    ["import Modules from '../../infrastructure/Modules.mjs'","import Modules from '../../infrastructure/Modules.mjs'\nimport Settings from '@overleaf/settings'"],
    ["  const redirectUrl = requestedRedirect || '/login'\n\n  await doLogout(req)\n","  let redirectUrl = requestedRedirect || '/login'\n  const litralibAccount = Settings.litralibSsoEnabled ? req.session?.nativeLibrarySso?.accountId : undefined\n\n  await doLogout(req)\n  if (Settings.litralibSsoEnabled) redirectUrl = await (await import('../../../../modules/litralib/sso/native.mjs')).nativeSsoSignOut(litralibAccount)\n"],
  ]],
  ['services/web/app/src/infrastructure/Features.mjs',[
    ["      (Boolean(Settings.ldap)","      (Boolean(Settings.litralibSsoEnabled) || Boolean(Settings.ldap)"],
  ]],

  ['services/real-time/app/js/SessionSockets.js',[
    ["import Errors from './Errors.js'", "import Errors from './Errors.js'\nimport { guardNativeSocket } from './litralib-sso/socket.mjs'"],
    ['        next(null, socket, session)', '        guardNativeSocket(socket, session, { readSession: () => new Promise((resolve, reject) => sessionStore.get(sessionId, (error, value) => error ? reject(error) : resolve(value))), invalidate: () => new Promise(resolve => sessionStore.destroy(sessionId, () => resolve())) }).then(allowed => next(allowed ? null : missingSessionError, socket, session), () => next(missingSessionError, socket))'],
  ]],
  ['services/real-time/app/js/AuthorizationManager.js',[
    ["import Errors from './Errors.js'", "import Errors from './Errors.js'\nimport { isSsoSocketCurrent } from './litralib-sso/socket.mjs'"],
    ['    if (allowedLevels.includes(client.ol_context.privilege_level)) {', '    if (isSsoSocketCurrent(client) && allowedLevels.includes(client.ol_context.privilege_level)) {'],
  ]],
]

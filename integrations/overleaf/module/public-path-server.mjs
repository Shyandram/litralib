// SPDX-License-Identifier: AGPL-3.0-only
import { normalizePublicPath, publicUrl } from './public-path.mjs'
import pugPlugin from './public-path-pug.cjs'
import { callbackInput } from './sso/client.mjs'
import { publicRoutePolicy, USER_CONTENT_CSP } from './public-policy.mjs'

export function configurePublicPath(app, settings) {
  const base = normalizePublicPath(settings.publicPath)
  if (normalizePublicPath(settings.cookiePath || base) !== base) throw new Error('Writer cookiePath must match publicPath')
  app.locals.writerBasePath = base
  app.locals.writerPublicUrl = value => publicUrl(base, value)
  const options = app.get('view options') || {}
  app.set('view options', { ...options, plugins: [...(options.plugins || []), pugPlugin] })
  const mount = base === '/' ? '/' : base.slice(0, -1)
  app.use(mount, (req, res, next) => {
    if (settings.litralibSsoEnabled && /^\/litralib\/sso\/?$/i.test(req.path)) {
      let input
      try { input=callbackInput(req.originalUrl, req.headers.cookie) } catch { input={error:true} }
      Object.defineProperty(req, 'litralibSsoCallback', {value:input, enumerable:false})
      req.url=req.url.split('?')[0]; req.originalUrl=req.originalUrl.split('?')[0]; req.query={}; req._parsedUrl=undefined; req._parsedOriginalUrl=undefined
    }
    const policy = publicRoutePolicy(new URL(req.originalUrl || base + req.path.replace(/^\//, ''), 'http://writer.invalid').pathname, base, {singleSignOn:settings.litralibSsoEnabled,method:req.method})
    if (settings.litralibProduction || settings.litralibSsoEnabled) {
      res.setHeader('X-Content-Type-Options', 'nosniff')
      if (policy.blocked) { res.status(404).end('Not found'); return }
    }
    const redirect = res.redirect
    res.redirect = function (...args) {
      const index = typeof args[0] === 'number' ? 1 : 0
      args[index] = publicUrl(base, args[index])
      return redirect.apply(this, args)
    }
    // Files in this paper and compile output are user-controlled. Keep those
    // documents inert on the shared library origin, even when opened directly.
    if (policy.userContent) {
      const writeHead = res.writeHead
      res.writeHead = function (...args) {
        const headersIndex = typeof args[1] === 'string' ? 2 : 1
        const supplied = args[headersIndex]
        const headers = {}
        if (Array.isArray(supplied)) for (let i = 0; i < supplied.length; i += 2) headers[String(supplied[i]).toLowerCase()] = supplied[i + 1]
        else for (const [key, value] of Object.entries(supplied || {})) headers[key.toLowerCase()] = value
        const type = String(headers['content-type'] || this.getHeader('content-type') || '').toLowerCase()
        headers['x-content-type-options'] = 'nosniff'
        headers['content-security-policy'] = USER_CONTENT_CSP
        if (!/^(application\/pdf|image\/(png|jpeg|gif|webp|avif|bmp))(?:;|$)/.test(type)) {
          const disposition = String(headers['content-disposition'] || this.getHeader('content-disposition') || '')
          headers['content-disposition'] = disposition.replace(/^inline\b/i, 'attachment') || 'attachment'
        }
        args[headersIndex] = headers
        return writeHead.apply(this, args)
      }
    }
    next()
  })
  return mount
}

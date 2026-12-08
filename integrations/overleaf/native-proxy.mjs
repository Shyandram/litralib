// SPDX-License-Identifier: AGPL-3.0-only
// Loopback gateway for Overleaf's separate web and realtime services.
import http from 'node:http'
import { isIP } from 'node:net'
import { publicRoutePolicy, USER_CONTENT_CSP } from './module/public-policy.mjs'
import { normalizePublicPath } from './module/public-path.mjs'
export function createGateway({ webPort = 18321, realtimePort = 18322, publicPath = '/', publicOrigin = 'http://127.0.0.1:18320', production = false, singleSignOn = production } = {}) {
  const base = normalizePublicPath(publicPath), bare = base.slice(0, -1)
  const origin = new URL(publicOrigin)
  if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash || !['https:', 'http:'].includes(origin.protocol) || (origin.protocol === 'http:' && !['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname))) throw new Error('Writer gateway requires a fixed HTTPS origin or loopback HTTP')
  if (production && origin.protocol !== 'https:') throw new Error('Production gateway requires HTTPS public origin')
  const requestPath = req => {
    if (!req.url?.startsWith('/') || req.url.startsWith('//')) return null
    try {
      const url = new URL(req.url, origin)
      if (base !== '/' && url.pathname !== bare && !url.pathname.startsWith(base)) return null
      return url.pathname + url.search
    } catch { return null }
  }
  const target = req => requestPath(req).startsWith(base + 'socket.io/') ? realtimePort : webPort
  // Only the loopback Cloudflare Tunnel may reach the production gateway.
  // Cloudflare overwrites CF-Connecting-IP; caller-controlled XFF is ignored.
  const clientAddress = req => production && isIP(req.headers['cf-connecting-ip'] || '') ? req.headers['cf-connecting-ip'] : '127.0.0.1'
  // Writer shares the library's origin, so browsers also send the library session cookie (Path=/). Writer never
  // needs it: drop it here so no Writer process sees or logs library sessions.
  const withoutLibraryCookies = headers => {
    const cookie = headers.cookie === undefined ? undefined : String(headers.cookie).split(';').map(part => part.trim()).filter(part => part && !/^paperlib_session=/i.test(part)).join('; ')
    const { cookie: _drop, ...rest } = headers
    return cookie ? { ...rest, cookie } : rest
  }
  const options = req => ({ hostname: '127.0.0.1', port: target(req), method: req.method, path: requestPath(req),
    headers: { ...withoutLibraryCookies(req.headers), 'x-forwarded-for': clientAddress(req), 'x-forwarded-proto': origin.protocol.slice(0, -1), 'x-forwarded-host': origin.host } })
  const server = http.createServer((req, res) => {
    const path = requestPath(req)
    const policy = production && path ? publicRoutePolicy(new URL(path, origin).pathname, base, {singleSignOn,method:req.method}) : {}
    if (production) res.setHeader('X-Content-Type-Options', 'nosniff')
    if (path === null) { res.writeHead(404); res.end('Not found'); return }
    if (base !== '/' && new URL(path, origin).pathname === bare) {
      res.writeHead(308, { Location: base + new URL(path, origin).search }); res.end(); return
    }
    if (policy.blocked) { res.writeHead(404); res.end('Not found'); return }
    const upstream = http.request(options(req), response => {
      const headers = { ...response.headers }
      if (production) headers['x-content-type-options'] = 'nosniff'
      if (policy.userContent) headers['content-security-policy'] = USER_CONTENT_CSP
      res.writeHead(response.statusCode, headers)
      response.pipe(res)
      response.on('error', () => res.destroy())
    })
    upstream.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end('Writer service unavailable') })
    req.on('aborted', () => upstream.destroy())
    res.on('close', () => upstream.destroy())
    req.pipe(upstream)
  })
  server.on('upgrade', (req, socket, head) => {
    if (production && req.headers.origin !== origin.origin) return socket.destroy()
    if (!requestPath(req)?.startsWith(base + 'socket.io/')) return socket.destroy()
    const upstream = http.request(options(req))
    upstream.on('error', () => socket.destroy())
    socket.on('error', () => upstream.destroy())
    upstream.on('response', response => { response.resume(); socket.destroy() })
    upstream.on('upgrade', (response, remote, remoteHead) => {
      socket.write(`HTTP/1.1 ${response.statusCode} ${response.statusMessage}\r\n`)
      for (let i = 0; i < response.rawHeaders.length; i += 2) socket.write(`${response.rawHeaders[i]}: ${response.rawHeaders[i + 1]}\r\n`)
      socket.write('\r\n')
      if (remoteHead.length) socket.write(remoteHead)
      if (head.length) remote.write(head)
      remote.on('error', () => socket.destroy())
      socket.on('close', () => remote.destroy())
      remote.on('close', () => socket.destroy())
      socket.pipe(remote).pipe(socket)
    })
    upstream.end()
  })
  return server
}

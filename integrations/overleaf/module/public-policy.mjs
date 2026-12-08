// SPDX-License-Identifier: AGPL-3.0-only
export const USER_CONTENT_CSP = "sandbox; default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
// Decode exactly once, as Express does. Reject ambiguous separators/second decoding.
export function publicRoutePolicy(pathname, base, {singleSignOn=false,method='GET'}={}) {
  let decoded
  try { decoded = decodeURIComponent(pathname) } catch { return { blocked: true } }
  if (/%|\\|[\u0000-\u001f\u007f]/.test(decoded) || /%2f|%5c/i.test(pathname)) return { blocked: true }
  if (!decoded.startsWith(base)) return { blocked: true }
  const local = decoded.slice(base.length).toLowerCase()
  if (/^(?:register|signup|launchpad|internal|metrics|status|health_check|api\/private)(?:\/|$)/.test(local)) return { blocked: true }
  if (singleSignOn && (/^(?:user\/password|user\/activate|admin\/(?:register|user)|read-only\/one-time-login)(?:\/|$)/.test(local) || /^login(?:\/|$)/.test(local) && (local !== 'login' || !['GET','HEAD'].includes(method)))) return { blocked: true }
  const dashboard = /^project(?:\/(?:owned|shared|archived|trashed|untagged|tags\/[^/]+))?\/?$/.test(local)
  const editor = /^project\/[a-f0-9]{24}(?:\/(?:detacher|detached))?\/?$/.test(local)
  return { blocked: false, userContent: !editor && !dashboard && /^(?:project|download|exports)(?:\/|$)/.test(local) }
}

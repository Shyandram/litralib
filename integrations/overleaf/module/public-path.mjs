// SPDX-License-Identifier: AGPL-3.0-only
export function normalizePublicPath(value = '/') {
  if (value === '' || value === null) return '/'
  if (typeof value !== 'string' || !/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]*$/.test(value)) throw new Error('Writer publicPath must be a plain absolute mount path')
  return value.endsWith('/') ? value : value + '/'
}

export function publicUrl(mount, value) {
  const base = normalizePublicPath(mount)
  if (base === '/' || typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return value
  const url = new URL(value, 'https://writer.invalid')
  const bare = base.slice(0, -1)
  let pathname = url.pathname
  if (pathname === bare) pathname = '/'
  else if (pathname.startsWith(base)) pathname = '/' + pathname.slice(base.length)
  return bare + pathname + url.search + url.hash
}

export function routePath(mount, value) {
  const base = normalizePublicPath(mount)
  if (base === '/' || typeof value !== 'string') return value
  if (value === base.slice(0, -1)) return '/'
  return value.startsWith(base) ? '/' + value.slice(base.length) : value
}

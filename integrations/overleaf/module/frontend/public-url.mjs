// SPDX-License-Identifier: AGPL-3.0-only
import { normalizePublicPath, publicUrl as prefixUrl, routePath as unmount } from '../public-path.mjs'
let mountedAt
function base() {
  return mountedAt ??= normalizePublicPath(
    (typeof document !== 'undefined' && document.documentElement?.dataset.writerBasePath) || process.env.LITRALIB_WRITING_BASE_PATH || '/'
  )
}
export const publicUrl = value => prefixUrl(base(), value)
export const routePath = value => unmount(base(), value)

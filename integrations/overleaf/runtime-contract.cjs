// SPDX-License-Identifier: AGPL-3.0-only
const Path = require('node:path')
const runtimePorts = require('./runtime-ports.cjs')
function origin(value, label, { loopback = false, https = false } = {}) {
  let url
  try { url = new URL(value) } catch { throw Error(`Explicit ${label} origin is required`) }
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash || !['http:', 'https:'].includes(url.protocol) || (https && url.protocol !== 'https:') || (loopback && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) throw Error(`Invalid ${label} origin`)
  return url.origin
}
function runtimeContract(env = process.env) {
  const mode = env.LITRALIB_WRITING_PROFILE || 'fixtures'
  if (!['fixtures', 'production'].includes(mode)) throw Error('Unknown Writer runtime profile')
  const production = mode === 'production', ports = runtimePorts(env.LITRALIB_WRITING_PORT_BASE)
  if (production && (ports.gateway !== 18400 || env.LITRALIB_WRITING_BASE_PATH !== '/writer/')) throw Error('Production requires the reserved 18400 profile and /writer/ mount')
  if (production && (!env.PAPERLIB_ARXIV_GATE_DIR || !Path.isAbsolute(env.PAPERLIB_ARXIV_GATE_DIR) || env.PAPERLIB_ARXIV_GATE_DIR.startsWith('/tmp/'))) throw Error('Production requires an explicit shared persistent PAPERLIB_ARXIV_GATE_DIR')
  return Object.freeze({ production, ports,
    database: production ? 'litralib_writing' : 'litralib_writing_fixture',
    replica: production ? 'litralib-writing-production' : 'litralib-writing',
    publicOrigin: production ? origin(env.LITRALIB_WRITING_PUBLIC_ORIGIN, 'Writer public', { https: true }) : ports.origin,
    libraryOrigin: origin(env.LITRALIB_URL || (production ? undefined : ports.libraryOrigin), 'private library', { loopback: true }),
    publicLibraryOrigin: production ? origin(env.LITRALIB_PUBLIC_URL, 'library public', { https: true }) : env.LITRALIB_URL || ports.libraryOrigin,
  })
}
module.exports = { runtimeContract }
function readSecrets(root, production) {
  const Fs = require('node:fs'), file = Path.join(root, 'secrets.json')
  const stat = Fs.lstatSync(file)
  if (production && (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o077) || stat.nlink !== 1)) throw Error('Production secrets must be an owned private regular file')
  const data = JSON.parse(Fs.readFileSync(file, 'utf8'))
  if (production && (!['session','api','history','jwt','invite'].every(key => /^[a-f0-9]{64}$/.test(data[key])) || new Set(['session','api','history','jwt','invite'].map(key => data[key])).size !== 5)) throw Error('Production secrets require five independent 256-bit keys')
  return data
}
module.exports.readSecrets = readSecrets

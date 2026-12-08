// SPDX-License-Identifier: AGPL-3.0-only
const Path = require('node:path')
const { createHash } = require('node:crypto')
module.exports = runtime => {
  const tag = createHash('sha256').update(Path.resolve(runtime)).digest('hex').slice(0, 16)
  return { tag, scratchRoot: `/dev/shm/litralib-writing-${process.getuid()}-${tag}`, unitPrefix: `litralib-tex-${tag}-` }
}

// SPDX-License-Identifier: AGPL-3.0-only
import fs from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
const execute = promisify(execFile)
// Call only after the entire job cgroup has stopped. Builds can create mode-000
// directories and relative paths deeper than PATH_MAX. GNU coreutils traverses
// these relative to directory descriptors; Node's recursive rm uses full paths.
export async function removeScratch(directory) {
  const info = await fs.lstat(directory).catch(error => { if (error.code !== 'ENOENT') throw error })
  if (!info) return
  if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid()) throw new Error('Unsafe scratch directory')
  // There are no remaining sandbox writers. Recursive chmod does not follow
  // symlinks encountered in the tree; neither does rm. Never invoke a shell.
  const options = { env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' }, timeout: 30000, maxBuffer: 65536 }
  await execute('/usr/bin/chmod', ['-R', 'u+rwX', '--', directory], options)
  await execute('/usr/bin/rm', ['-rf', '--', directory], options)
}

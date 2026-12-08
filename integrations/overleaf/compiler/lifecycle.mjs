// SPDX-License-Identifier: AGPL-3.0-only
import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import nativePaths from './paths.cjs'
import { removeScratch } from './cleanup.mjs'
import { createNativeRunner } from './runner.mjs'
const execute = promisify(execFile)
const source = fileURLToPath(new URL('./sandbox.c', import.meta.url))
const digest = value => createHash('sha256').update(value).digest('hex')
export async function buildSandbox(runtime) {
  const bin = path.join(runtime, 'bin'), binary = path.join(bin, 'writing-sandbox')
  await fs.mkdir(bin, { recursive: true, mode: 0o700 })
  const temp = binary + '.' + randomUUID()
  try {
    await execute('/usr/bin/cc', ['-O2', '-Wall', '-Wextra', '-Werror', source, '-o', temp])
    await execute(temp, ['--check'])
    await fs.rename(temp, binary)
    await fs.writeFile(binary + '.json', JSON.stringify({ source: digest(await fs.readFile(source)), binary: digest(await fs.readFile(binary)) }) + '\n', { mode: 0o600 })
  } finally { await fs.rm(temp, { force: true }) }
}
export async function checkSandbox(runtime) {
  const binary = path.join(runtime, 'bin/writing-sandbox')
  const manifest = JSON.parse(await fs.readFile(binary + '.json', 'utf8'))
  if (manifest.source !== digest(await fs.readFile(source)) || manifest.binary !== digest(await fs.readFile(binary))) throw new Error('Native compiler sandbox is stale; run build-sandbox')
  await createNativeRunner({ runtime }).check()
}
export async function stopRuntimeJobs(runtime) {
  const { unitPrefix, scratchRoot } = nativePaths(runtime)
  const env = { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8', XDG_RUNTIME_DIR: `/run/user/${process.getuid()}`, DBUS_SESSION_BUS_ADDRESS: `unix:path=/run/user/${process.getuid()}/bus` }
  const control = args => execute('/usr/bin/systemctl', ['--user', ...args], { env, timeout: 10000, maxBuffer: 65536 })
  const { stdout } = await control(['list-units', '--all', '--plain', '--no-legend', '--no-pager', unitPrefix + '*.service'])
  const units = stdout.split('\n').map(line => line.trim().split(/\s+/)[0]).filter(Boolean)
  for (const unit of units) {
    if (!unit.startsWith(unitPrefix) || !/^[a-z0-9-]+\.service$/.test(unit)) throw new Error('Unexpected native compiler unit identity')
    await control(['stop', unit])
    const { stdout: state } = await control(['show', unit, '--property=ActiveState', '--value'])
    if (!['inactive', 'failed'].includes(state.trim())) throw new Error('Native compiler job is still active')
  }
  const info = await fs.lstat(scratchRoot).catch(error => { if (error.code !== 'ENOENT') throw error })
  if (info) {
    if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077)) throw new Error('Unsafe native scratch directory')
    await removeScratch(scratchRoot)
  }
}

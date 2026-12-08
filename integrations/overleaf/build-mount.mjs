// SPDX-License-Identifier: AGPL-3.0-only
import fs from 'node:fs/promises'
import path from 'node:path'
import { normalizePublicPath } from './module/public-path.mjs'
const filename = directory => path.join(directory, '.litralib-writer-build.json')
export async function invalidateBuildMount(directory) { await fs.rm(filename(directory), { force: true }) }
export async function recordBuildMount(directory, publicPath, commit) {
  await fs.writeFile(filename(directory), JSON.stringify({ version: 1, publicPath: normalizePublicPath(publicPath), commit }) + '\n')
}
export async function verifyBuildMount(directory, publicPath, commit) {
  let build
  try { build = JSON.parse(await fs.readFile(filename(directory), 'utf8')) }
  catch { throw new Error('Build the Writer frontend for this mount before starting the native fixture') }
  if (build.version !== 1 || build.publicPath !== normalizePublicPath(publicPath) || build.commit !== commit) throw new Error('Writer frontend build does not match the selected mount and upstream pin; rebuild before starting')
}

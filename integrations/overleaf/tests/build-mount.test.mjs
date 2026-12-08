import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { recordBuildMount, verifyBuildMount, invalidateBuildMount } from '../build-mount.mjs'

test('native launch refuses absent, mismatched or invalidated frontend mount builds', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'writer-build-'))
  try {
    await assert.rejects(verifyBuildMount(directory, '/writer/', 'fixture-pin'), /build/i)
    await recordBuildMount(directory, '/writer/', 'fixture-pin')
    await verifyBuildMount(directory, '/writer/', 'fixture-pin')
    await assert.rejects(verifyBuildMount(directory, '/', 'fixture-pin'), /match/i)
    await assert.rejects(verifyBuildMount(directory, '/writer/', 'other-pin'), /match/i)
    await invalidateBuildMount(directory)
    await assert.rejects(verifyBuildMount(directory, '/writer/', 'fixture-pin'), /build/i)
  } finally { await fs.rm(directory, { recursive: true, force: true }) }
})

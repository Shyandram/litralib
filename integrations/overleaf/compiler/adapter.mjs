// SPDX-License-Identifier: AGPL-3.0-only
import path from 'node:path'
import { createNativeRunner } from './runner.mjs'
const runtime = process.env.LITRALIB_WRITING_RUNTIME
if (!runtime || !path.isAbsolute(runtime)) throw new Error('An absolute native writing runtime is required')
const runner = createNativeRunner({ runtime, strictCompile: process.env.LITRALIB_WRITING_PROFILE === 'production' })
// Startup fails closed rather than falling back to Overleaf's unprotected runner.
await runner.check()
export default runner

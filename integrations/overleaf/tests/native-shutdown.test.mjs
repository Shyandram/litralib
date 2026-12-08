// Exercise the launcher's real lifecycle block with disposable detached child processes.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'

const source = await fs.readFile(new URL('../native.mjs', import.meta.url), 'utf8')
const from = source.indexOf('  const children = [], handles = []')
const to = source.indexOf('  const waitPort = port => waitForPort(', from)
assert.ok(from > 0 && to > from, 'native lifecycle boundaries must exist')
const lifecycle = source.slice(from, to)

for (const scenario of ['startup failure', 'overlapping stop signals']) {
  test(`${scenario} waits for owned children and runtime cleanup`, { timeout: 10000 }, async t => {
    const runtime = await fs.mkdtemp(path.join(os.tmpdir(), 'writer-stop-test-'))
    await fs.mkdir(path.join(runtime, 'logs'))
    let workerPid
    t.after(async () => {
      if (workerPid) { try { process.kill(-workerPid, 'SIGKILL') } catch (e) { if (e.code !== 'ESRCH') throw e } }
      await fs.rm(runtime, { recursive: true, force: true })
    })
    const script = `
      import fs from 'node:fs/promises'
      import path from 'node:path'
      import { spawn } from 'node:child_process'
      const runtime = ${JSON.stringify(runtime)}, source = runtime, env = process.env, envFor = () => env
      let supervisedChildren
      const stopRuntimeJobs = async () => {
        await new Promise(resolve => setTimeout(resolve, 40))
        await fs.writeFile(path.join(runtime, 'cleanup-complete'), 'yes')
      }
      ${lifecycle}
      const worker = "process.on('SIGTERM',()=>setTimeout(()=>process.exit(0),150));console.log(process.pid);setInterval(()=>{},1000)"
      await start('worker', process.execPath, ['-e', worker])
      // Wait for the actual child's signal handler before inducing a failure.
      while (!(await fs.readFile(path.join(runtime,'logs/worker.log'),'utf8')).trim()) await new Promise(r=>setTimeout(r,5))
      if (${JSON.stringify(scenario)} === 'startup failure') {
        await start('clsi', process.execPath, ['-e', 'process.exit(1)'])
        try {
          while (!stopping) await new Promise(r=>setTimeout(r,5))
          throw new Error('Service did not start')
        } catch (error) { await stop(); throw error }
      } else {
        process.emit('SIGTERM')
        setTimeout(()=>process.emit('SIGINT'),10)
      }
    `
    const supervisor = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore','pipe','pipe'] })
    let diagnostics = ''
    supervisor.stderr.on('data', chunk => { diagnostics += chunk })
    const code = await new Promise((resolve,reject) => { supervisor.once('error',reject);supervisor.once('exit',resolve) })
    workerPid = Number((await fs.readFile(path.join(runtime, 'logs/worker.log'), 'utf8')).trim())
    assert.ok(Number.isSafeInteger(workerPid) && workerPid > 1)
    assert.equal(code, scenario === 'startup failure' ? 1 : 0, diagnostics)
    assert.equal(await fs.readFile(path.join(runtime, 'cleanup-complete'), 'utf8').catch(() => null), 'yes', 'supervisor exited before runtime cleanup completed')
    assert.throws(() => process.kill(workerPid, 0), { code: 'ESRCH' }, 'supervisor left its worker running')
    workerPid = undefined
  })
}

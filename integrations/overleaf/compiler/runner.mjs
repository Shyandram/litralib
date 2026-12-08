// SPDX-License-Identifier: AGPL-3.0-only
import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import nativePaths from './paths.cjs'
import { removeScratch } from './cleanup.mjs'
import { productionCommand } from './production-command.mjs'
const execute = promisify(execFile)
const DEFAULTS = { memoryBytes: 1073741824, tasks: 64, timeoutMs: 60000, fileBytes: 67108864, files: 2000, transferBytes: 268435456, outputBytes: 4194304, jobs: 2 }
const idPattern = /^[a-f0-9]{24}(?:-[a-f0-9]{24})?$/
const within = (root, file) => file.startsWith(root + path.sep)
const failure = (message, attributes = {}) => Object.assign(new Error(message), attributes)

export function createNativeRunner({ runtime, toolRoot = runtime, sandbox = path.join(runtime, 'bin/writing-sandbox'), limits = {}, strictCompile = false }) {
  runtime = path.resolve(runtime); toolRoot = path.resolve(toolRoot)
  const options = { ...DEFAULTS }
  for (const [key, value] of Object.entries(limits)) {
    if (!(key in DEFAULTS) || !Number.isSafeInteger(value) || value <= 0 || value > DEFAULTS[key]) throw new Error('Compiler limits may only be tightened')
    options[key] = value
  }
  const { scratchRoot, unitPrefix } = nativePaths(runtime), jobs = new Map()
  const controlEnv = { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8', XDG_RUNTIME_DIR: `/run/user/${process.getuid()}`, DBUS_SESSION_BUS_ADDRESS: `unix:path=/run/user/${process.getuid()}/bus` }
  const binaryDirs = [path.join(toolRoot, 'system/usr/bin'), '/usr/bin', '/bin']
  const systemctl = args => execute('/usr/bin/systemctl', ['--user', ...args], { env: controlEnv, timeout: 5000, maxBuffer: 65536 })
  let ready
  async function check() {
    if (!ready) ready = (async () => {
      if (process.platform !== 'linux' || process.arch !== 'x64') throw new Error('Native compiler requires Linux x86_64')
      if ((await fs.statfs('/dev/shm')).type !== 0x01021994) throw new Error('Native compiler scratch storage must be tmpfs')
      await execute(sandbox, ['--check'], { env: controlEnv, timeout: 5000 })
      const { stdout } = await systemctl(['show', '--property=ControlGroup', '--value'])
      const group = stdout.trim()
      if (!group.startsWith('/user.slice/') || group.includes('..')) throw new Error('A delegated systemd user manager is required')
      const controllers = (await fs.readFile(path.join('/sys/fs/cgroup', group, 'cgroup.controllers'), 'utf8')).trim().split(/\s+/)
      if (!['cpu', 'memory', 'pids'].every(name => controllers.includes(name))) throw new Error('Native compiler requires delegated cpu, memory and pids controllers')
      await fs.mkdir(scratchRoot, { recursive: true, mode: 0o700 })
      const stat = await fs.lstat(scratchRoot)
      if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077)) throw new Error('Native compiler scratch directory must be private and owned by this account')
      await fs.access('/usr/bin/systemd-run'); await fs.access('/usr/bin/env')
      for (const binary of ['/usr/bin/chmod', '/usr/bin/rm']) {
        const { stdout } = await execute(binary, ['--version'], { env: controlEnv, timeout: 5000 })
        if (!stdout.includes('GNU coreutils')) throw new Error('Native compiler cleanup requires GNU coreutils')
      }
    })()
    return ready
  }
  async function listFiles(directory, excluded) {
    const result = []; let bytes = 0, entries = 0
    async function walk(relative = '') {
      const stream = await fs.opendir(path.join(directory, relative))
      for await (const entry of stream) {
        const name = path.join(relative, entry.name)
        if (name === excluded) continue
        if (++entries > options.files) throw new Error('Compiler file count limit exceeded')
        const info = await fs.lstat(path.join(directory, name))
        if (info.isSymbolicLink() || (!info.isDirectory() && !info.isFile())) throw new Error('Compiler files must be regular files or directories; symbolic links are not supported')
        if (info.isDirectory()) await walk(name)
        else {
          bytes += info.size
          if (info.size > options.fileBytes || bytes > options.transferBytes) throw new Error('Compiler file size limit exceeded')
          result.push(name)
        }
      }
    }
    await walk(); return result
  }
  async function copyFiles(source, destination, files) {
    for (const file of files) {
      const target = path.join(destination, file)
      await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 })
      // Atomic replacement does not follow an existing destination symlink.
      const temp = target + `.litralib-${randomUUID()}`
      try { await fs.copyFile(path.join(source, file), temp); await fs.rename(temp, target) }
      finally { await fs.rm(temp, { force: true }) }
    }
  }
  async function executableFor(command) {
    if (typeof command !== 'string' || !command || command.includes('\0')) throw new Error('Invalid compiler command')
    const candidates = path.isAbsolute(command) ? [command] : binaryDirs.map(dir => path.join(dir, command))
    if (!path.isAbsolute(command) && path.basename(command) !== command) throw new Error('Compiler command must name a native tool')
    for (const candidate of candidates) {
      if (!binaryDirs.some(dir => within(dir, candidate))) continue
      if ((await fs.stat(candidate).catch(() => null))?.isFile()) return candidate
    }
    throw new Error('Required native TeX tool is unavailable')
  }
  async function policy(job) {
    const result = []
    const readable = ['/usr/lib', '/lib', '/lib64', '/etc/ld.so.cache', '/usr/share/perl', '/usr/share/perl5', '/etc/LatexMk', '/etc/texmf', '/etc/fonts', '/usr/share/fonts', '/var/cache/fontconfig', '/var/lib/texmf', '/usr/share/texmf', '/usr/share/texlive', path.join(toolRoot, 'system/usr/share/texlive'), path.join(toolRoot, 'system/usr/lib')]
    const executable = [...binaryDirs, '/lib64/ld-linux-x86-64.so.2', '/usr/share/texlive', '/usr/share/texmf', path.join(toolRoot, 'system/usr/share/texlive')]
    for (const value of readable) if (await fs.stat(value).catch(() => null)) result.push('--read', value)
    for (const value of executable) if (await fs.stat(value).catch(() => null)) result.push('--exec', value)
    result.push('--read', '/dev/urandom', '--write', '/dev/null', '--write', job, '--exec', job, '--')
    return result
  }
  async function stop(record, error) {
    record.reason ||= error
    if (record.stopping) return record.stopping
    record.stopping = (async () => {
      if (!record.process) return
      // The service may still be registering when cancellation arrives.
      for (let attempt = 0; attempt < 50; attempt++) {
        try { await systemctl(['stop', record.unit]); return }
        catch { await new Promise(resolve => setTimeout(resolve, 20)) }
      }
      throw new Error('Native compiler service could not be stopped')
    })()
    return record.stopping
  }
  async function perform(record, projectId, command, directory, timeout, environment, cwd) {
    let timer, job, cache
    try {
      await check()
      if (!idPattern.test(String(projectId))) throw new Error('Invalid native compile identity')
      const roots = [path.join(runtime, 'data/compilesDir', projectId), path.join(runtime, 'data/outputDir', projectId)]
      directory = path.resolve(directory)
      if (!roots.some(root => directory === root || within(root, directory))) throw new Error('Compile directory does not belong to this project')
      if (await fs.realpath(directory) !== directory) throw new Error('Compile directory cannot be a symbolic link')
      if (!Array.isArray(command) || !command.length || command.some(arg => typeof arg !== 'string' || arg.includes('\0'))) throw new Error('Invalid native compile arguments')
      if (strictCompile) command = productionCommand(command)
      const executable = await executableFor(command[0])
      const files = await listFiles(directory)
      if (record.reason) throw record.reason
      job = path.join(scratchRoot, projectId)
      // Exclusive creation also rejects overlapping native jobs for this project.
      await fs.mkdir(job, { mode: 0o700 }); record.job = job
      await copyFiles(directory, job, files)
      cache = await fs.mkdtemp(path.join(job, '.litralib-cache-'))
      const runCwd = cwd ? path.resolve(job, cwd) : job
      if (runCwd !== job && !within(job, runCwd)) throw new Error('Compile working directory escapes the project')
      // Overleaf passes absolute job paths. Landlock enforces the filesystem
      // boundary; TeX's path-name heuristics must not reject our own staging path.
      const env = {
        PATH: binaryDirs.join(':'), HOME: job, TMPDIR: cache, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8',
        LD_LIBRARY_PATH: path.join(toolRoot, 'system/usr/lib/x86_64-linux-gnu'),
        ...(strictCompile ? { shell_escape: 'f' } : {}), TEXMFHOME: cache, TEXMFVAR: cache, TEXMFCONFIG: cache, openin_any: 'a', openout_any: 'a',
      }
      for (const key of ['CHKTEX_OPTIONS', 'CHKTEX_ULIMIT_OPTIONS', 'CHKTEX_EXIT_ON_ERROR', 'CHKTEX_VALIDATE', 'max_print_line']) {
        if (typeof environment?.[key] === 'string' && environment[key].length < 256 && !environment[key].includes('\0')) env[key] = environment[key]
      }
      const duration = Math.min(options.timeoutMs, Number.isFinite(timeout) && timeout > 0 ? timeout : options.timeoutMs)
      const args = ['--user', '--quiet', '--wait', '--pipe', '--collect', '--service-type=exec', '--expand-environment=no', '--description=LitraLib native document build', `--unit=${record.unit}`,
        `--working-directory=${runCwd}`, `--property=MemoryMax=${options.memoryBytes}`, '--property=MemorySwapMax=0', `--property=TasksMax=${options.tasks}`,
        '--property=CPUQuota=100%', `--property=RuntimeMaxSec=${duration / 1000}s`, '--property=TimeoutStopSec=1s', '--property=KillMode=control-group',
        '--property=SendSIGKILL=yes', '--property=OOMPolicy=kill', '--property=NoNewPrivileges=yes', '--property=UMask=0077',
        `--property=LimitFSIZE=${options.fileBytes}`, '--property=LimitNOFILE=128', '--', '/usr/bin/env', '-i',
        ...Object.entries(env).map(([key, value]) => `${key}=${value}`), sandbox, ...await policy(job), executable,
        ...command.slice(1).map(arg => arg.replaceAll('$COMPILE_DIR', job).replaceAll(directory + '/', job + '/'))]
      if (record.reason) throw record.reason
      let stdout = '', stderr = '', captured = 0
      const status = await new Promise((resolve, reject) => {
        const child = spawn('/usr/bin/systemd-run', args, { env: controlEnv, stdio: ['ignore', 'pipe', 'pipe'] })
        record.process = child
        timer = setTimeout(() => { void stop(record, failure('Native compilation timed out', { timedout: true })).catch(reject) }, duration)
        const capture = target => chunk => {
          captured += chunk.length
          if (captured > options.outputBytes) { void stop(record, failure('Compiler output limit exceeded')).catch(reject); return }
          if (target === 'stdout') stdout += chunk.toString(); else stderr += chunk.toString()
        }
        child.stdout.on('data', capture('stdout')); child.stderr.on('data', capture('stderr'))
        child.once('error', reject)
        // The service owns the pipe descriptors too: waiting for close after
        // the systemd client dies would leave the build running until timeout.
        child.once('exit', (code, signal) => {
          if (signal || code === null) void stop(record, failure('Native compiler supervisor stopped unexpectedly')).catch(reject)
        })
        child.once('close', (code, signal) => { record.closed = true; resolve({ code, signal }) })
      })
      clearTimeout(timer)
      if (record.reason) throw record.reason
      if (status.signal || status.code === null || status.code >= 128) throw new Error('Native compiler was stopped by a resource or service limit')
      if (status.code === 1 || status.code === 126 || status.code === 127) throw failure('Native compiler could not execute the requested tool', { code: status.code })
      const outputFiles = await listFiles(job, path.basename(cache))
      if (record.reason) throw record.reason
      await copyFiles(job, directory, outputFiles)
      return { stdout, stderr, exitCode: status.code }
    } finally {
      clearTimeout(timer)
      // Always wait for the cgroup to stop before inspecting/removing job files.
      if (record.process && !record.closed) await stop(record, record.reason || failure('Native compile cancelled', { terminated: true }))
      if (record.stopping) await record.stopping
      if (job && record.job === job) await removeScratch(job)
    }
  }
  const runner = {
    scratchRoot, check,
    run(projectId, command, directory, image, timeout, environment, compileGroup, cwd, callback) {
      const unit = `${unitPrefix}${randomUUID()}.service`
      if (jobs.size >= options.jobs) { queueMicrotask(() => callback(new Error('Native compiler is busy; retry shortly'))); return unit }
      const record = { unit }; jobs.set(unit, record)
      record.done = perform(record, projectId, command, directory, timeout, environment, cwd)
        .then(result => { jobs.delete(unit); callback(null, result) }, error => { jobs.delete(unit); callback(error) })
      return unit
    },
    kill(handle, callback = () => {}) {
      const record = jobs.get(handle)
      if (!record) { queueMicrotask(() => callback(null)); return }
      void stop(record, failure('Native compile cancelled', { terminated: true })).then(() => record.done).then(() => callback(null), callback)
    },
    async shutdown() { await Promise.all([...jobs.values()].map(async record => { await stop(record, failure('Native compile cancelled', { terminated: true })); await record.done })) },
    canRunSyncTeXInOutputDir() { return true },
  }
  runner.promises = { run: promisify(runner.run), kill: promisify(runner.kill) }
  return runner
}

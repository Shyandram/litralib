// SPDX-License-Identifier: AGPL-3.0-only
// Running git (and ssh-keygen) for Writer: no shell, an environment built from scratch (nothing inherited), no user or
// system configuration, hooks off, only the ssh and https transports (file:// too when a test root is set), no
// redirects, received objects checked, symlinks never created, a time limit that kills the whole process group.
//   SSH: the key sits in a 0600 file in a 0700 directory for one call; ssh uses only that key, no agent, no config file,
//   and GitHub's host keys pinned in ./known-hosts. Overleaf: the token is only in the child's environment and reaches
//   git through a fixed ask-pass script. Every message that comes back has the secret removed (redact).
import { spawn } from 'node:child_process'
import { rmSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { fail } from '../projects/private.mjs'
import { redact } from './vault.mjs'

// merge.directoryRenames=false: a file added in a folder the other side renamed stays where it was added (git's default
// merge, ort, honours it; it ignores merge.renames=false, so sync.mjs keeps renamed files whole another way).
const CONFIG = ['core.hooksPath=/dev/null', 'core.symlinks=false', 'core.fsmonitor=false', 'core.sshCommand=', 'protocol.allow=never', 'protocol.ssh.allow=always', 'protocol.https.allow=always',
  'http.followRedirects=false', 'transfer.fsckObjects=true', 'submodule.recurse=false', 'credential.helper=', 'gc.auto=0', 'commit.gpgsign=false', 'core.autocrlf=false', 'core.quotePath=false',
  'merge.renames=false', 'merge.directoryRenames=false', 'diff.renames=false']
const SSH_OPTIONS = knownHosts => ['IdentitiesOnly=yes', 'IdentityAgent=none', 'BatchMode=yes', 'StrictHostKeyChecking=yes', 'UserKnownHostsFile=' + knownHosts, 'GlobalKnownHostsFile=/dev/null',
  'UpdateHostKeys=no', 'ForwardAgent=no', 'ConnectTimeout=20', 'ControlMaster=no']
// Git runs GIT_ASKPASS as a program (never through a shell), so this is written as an executable file per call.
const ASKPASS = '#!/bin/sh\ncase "$1" in\n  Username*) printf \'%s\\n\' git ;;\n  *) printf \'%s\\n\' "$LITRALIB_GIT_TOKEN" ;;\nesac\n'
const PRIVATE_KEY = /^-----BEGIN ((?:OPENSSH|RSA|EC|DSA) )?PRIVATE KEY-----\n[\s\S]+\n-----END \1PRIVATE KEY-----\n$/
const quote = word => "'" + word.replace(/'/g, "'\\''") + "'"

export class GitError extends Error {
  constructor(message, { stderr = '', code = null, timedOut = false, aborted = false } = {}) {
    super(message)
    this.name = 'GitError'
    Object.assign(this, { stderr, code, timedOut, aborted })
  }
}

const PRIVATE = 'litralib-git-'
// What is live in this process: child process groups and private directories (a key may be in one). stopGitChildren()
// kills the groups and removes the directories synchronously, so it can run from an 'exit' handler.
const liveGroups = new Set(), liveDirs = new Set()
export function stopGitChildren() {
  for (const pid of liveGroups) { try { process.kill(-pid, 'SIGKILL') } catch {} }
  liveGroups.clear()
  for (const dir of liveDirs) { try { rmSync(dir, { recursive: true, force: true }) } catch {} }
  liveDirs.clear()
}

// Once per process: on exit, and on SIGTERM / SIGINT, the live groups and directories go first. A signal is passed on
// to the process's own handling (Overleaf's graceful shutdown); when nothing else listens it is raised again, so the
// default exit still happens. A SIGKILL leaves orphans behind: sweep() at the next start removes their directories.
let hooked = false
function hookExit() {
  if (hooked) return
  hooked = true
  process.on('exit', stopGitChildren)
  for (const name of ['SIGTERM', 'SIGINT']) {
    const onSignal = () => {
      stopGitChildren()
      if (process.listenerCount(name) === 1) { process.removeListener(name, onSignal); process.kill(process.pid, name) }
    }
    process.on(name, onSignal)
  }
}

// One child process: own process group, killed with SIGKILL at the time limit or on abort; output capped.
// codes: exit codes besides 0 that are an answer, not a failure (merge-tree's 1: the merge has conflicts).
function launch(file, args, { cwd, env, timeoutMs, maxBytes, signal, raw, secrets, codes = [] }) {
  return new Promise((resolve, reject) => {
    if (!Array.isArray(args) || args.some(arg => typeof arg !== 'string' || arg.includes('\0'))) return reject(new TypeError('Git arguments must be strings.'))
    const out = [], err = []
    let outBytes = 0, errBytes = 0, timedOut = false, aborted = false, overflow = false, settled = false, child
    const kill = () => { try { process.kill(-child.pid, 'SIGKILL') } catch {} }
    const onAbort = () => { aborted = true; kill() }
    const finish = (code, failure) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (child?.pid) liveGroups.delete(child.pid)
      signal?.removeEventListener('abort', onAbort)
      const stderr = redact(Buffer.concat(err).toString('utf8'), secrets)
      if (!failure && (code === 0 || codes.includes(code)) && !timedOut && !aborted && !overflow) return resolve({ stdout: raw ? Buffer.concat(out) : Buffer.concat(out).toString('utf8'), stderr })
      const message = failure ? 'Git could not be started.' : timedOut ? 'Git took too long and was stopped.' : aborted ? 'Git was stopped.' : overflow ? 'Git produced too much output.' : stderr.trim() || `Git failed (exit ${code}).`
      reject(new GitError(message, { stderr, code, timedOut, aborted }))
    }
    const timer = setTimeout(() => { timedOut = true; kill() }, timeoutMs)
    try { child = spawn(file, args, { cwd, env, shell: false, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }) } catch { return finish(null, true) }
    if (child.pid) liveGroups.add(child.pid)
    if (signal) { if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true }) }
    child.stdout.on('data', chunk => { outBytes += chunk.length; if (outBytes > maxBytes) { overflow = true; kill() } else out.push(chunk) })
    child.stderr.on('data', chunk => { if (errBytes < 65536) { err.push(chunk); errBytes += chunk.length } })
    child.on('error', () => finish(null, true))
    child.on('close', code => finish(code, false))
  })
}

// credential: { kind: 'ssh', key } | { kind: 'overleaf', token } | null
export function createGit({ gitPath = '/usr/bin/git', sshPath = '/usr/bin/ssh', sshKeygenPath = '/usr/bin/ssh-keygen', knownHosts = fileURLToPath(new URL('./known-hosts', import.meta.url)),
  tempRoot = os.tmpdir(), timeoutMs = 180000, testRoot = null } = {}) {
  const config = testRoot ? [...CONFIG.slice(0, 7), 'protocol.file.allow=always', ...CONFIG.slice(7)] : CONFIG
  const prefix = config.flatMap(item => ['-c', item])
  hookExit()
  // A private 0700 directory for one call (empty HOME, key or ask-pass), always removed afterwards.
  async function privately(work) {
    await fs.mkdir(tempRoot, { recursive: true, mode: 0o700 })
    const dir = await fs.mkdtemp(path.join(tempRoot, PRIVATE))
    liveDirs.add(dir)
    try {
      const home = path.join(dir, 'home')
      await fs.mkdir(home, { mode: 0o700 })
      return await work(dir, { PATH: '/usr/bin:/bin', HOME: home, LC_ALL: 'C' })
    } finally { await fs.rm(dir, { recursive: true, force: true }); liveDirs.delete(dir) }
  }
  return {
    // At startup: private directories a killed process left behind (a key may be in one). Only Writer's own
    // litralib-git-* entries go, whatever else shares the temp root, and never one a call in this process is using.
    async sweep() {
      const names = await fs.readdir(tempRoot).catch(error => { if (error.code === 'ENOENT') return []; throw error })
      await Promise.all(names.filter(name => name.startsWith(PRIVATE) && !liveDirs.has(path.join(tempRoot, name))).map(name => fs.rm(path.join(tempRoot, name), { recursive: true, force: true })))
    },
    run(args, { cwd, credential = null, maxBytes = 4 << 20, signal, raw = false, codes = [] } = {}) {
      return privately(async (dir, base) => {
        // Repository discovery stops at the working directory itself: a repository around it (its config could
        // rewrite addresses) is never found. GIT_DIR and the rest are never inherited (the environment is built here).
        const env = { ...base, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '/bin/false', GIT_SSH_COMMAND: '/bin/false',
          GIT_CEILING_DIRECTORIES: path.dirname(path.resolve(cwd ?? tempRoot)) }
        const secrets = []
        if (credential?.kind === 'ssh' && typeof credential.key === 'string' && credential.key) {
          const key = path.join(dir, 'key')
          await fs.writeFile(key, credential.key, { mode: 0o600, flag: 'wx' })
          env.GIT_SSH_COMMAND = [sshPath, '-F', '/dev/null', '-i', key, ...SSH_OPTIONS(knownHosts).flatMap(option => ['-o', option])].map(quote).join(' ')
          secrets.push(credential.key)
        } else if (credential?.kind === 'overleaf' && typeof credential.token === 'string' && credential.token) {
          const askpass = path.join(dir, 'askpass')
          await fs.writeFile(askpass, ASKPASS, { mode: 0o700, flag: 'wx' })
          Object.assign(env, { GIT_ASKPASS: askpass, LITRALIB_GIT_TOKEN: credential.token })
          secrets.push(credential.token)
        } else if (credential) throw new TypeError('Unknown git credential.')
        return launch(gitPath, [...prefix, ...args], { cwd, env, timeoutMs, maxBytes, signal, raw, secrets, codes })
      })
    },
    // -> { key (normalised, one final newline), fingerprint: 'SHA256:...', type: 'ED25519' | 'RSA' | ... }
    async inspectKey(text) {
      if (typeof text !== 'string' || !text.trim()) throw fail(400, 'Paste an SSH private key.')
      if (Buffer.byteLength(text) > 16384) throw fail(400, 'This key is too long.')
      const key = text.replace(/\r\n?/g, '\n').trim() + '\n'
      if (!PRIVATE_KEY.test(key)) throw fail(400, 'This is not an SSH private key.')
      return privately(async (dir, env) => {
        const file = path.join(dir, 'key'), options = { cwd: dir, env, timeoutMs: Math.min(timeoutMs, 20000), maxBytes: 65536, secrets: [key] }
        await fs.writeFile(file, key, { mode: 0o600, flag: 'wx' })
        const pub = await launch(sshKeygenPath, ['-y', '-P', '', '-f', file], options).catch(error => {
          throw /passphrase/i.test(error.stderr) ? fail(400, 'This key has a passphrase. Use a key without one.') : fail(400, 'This is not a usable SSH private key.')
        })
        await fs.writeFile(file + '.pub', pub.stdout, { mode: 0o600, flag: 'wx' })
        const listed = await launch(sshKeygenPath, ['-l', '-E', 'sha256', '-f', file + '.pub'], options).catch(() => { throw fail(400, 'This is not a usable SSH private key.') })
        const match = /^\d+ (SHA256:[A-Za-z0-9+/=]+) [\s\S]*\(([A-Za-z0-9-]+)\)\s*$/.exec(listed.stdout)
        if (!match) throw fail(400, 'This is not a usable SSH private key.')
        return { key, fingerprint: match[1], type: match[2] }
      })
    },
  }
}

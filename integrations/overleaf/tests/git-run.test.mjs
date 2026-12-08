// Every git (and ssh-keygen) child runs without a shell, with an environment built from scratch, no user or system
// configuration, hooks off, only the ssh and https transports, GitHub's pinned host keys and a time limit. An SSH key
// lives in a private 0600 file for one call; an Overleaf token only in the child's environment, read by ask-pass.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createGit, GitError, stopGitChildren } from '../module/git/run.mjs'

const KNOWN_HOSTS = fileURLToPath(new URL('../module/git/known-hosts', import.meta.url))
const PREFIX = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.symlinks=false', '-c', 'core.fsmonitor=false', '-c', 'core.sshCommand=', '-c', 'protocol.allow=never', '-c', 'protocol.ssh.allow=always',
  '-c', 'protocol.https.allow=always', '-c', 'http.followRedirects=false', '-c', 'transfer.fsckObjects=true', '-c', 'submodule.recurse=false', '-c', 'credential.helper=', '-c', 'gc.auto=0',
  '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', 'core.quotePath=false', '-c', 'merge.renames=false', '-c', 'merge.directoryRenames=false', '-c', 'diff.renames=false']
const ENV = ['GIT_ASKPASS', 'GIT_CEILING_DIRECTORIES', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM', 'GIT_SSH_COMMAND', 'GIT_TERMINAL_PROMPT', 'HOME', 'LC_ALL', 'PATH']
const SSH_OPTIONS = ['IdentitiesOnly=yes', 'IdentityAgent=none', 'BatchMode=yes', 'StrictHostKeyChecking=yes', 'UserKnownHostsFile=' + KNOWN_HOSTS, 'GlobalKnownHostsFile=/dev/null', 'UpdateHostKeys=no',
  'ForwardAgent=no', 'ConnectTimeout=20', 'ControlMaster=no']
const TOKEN = 'olp_' + 'T'.repeat(28)

// A stand-in for git: records its argv, environment, the private files under the temp root, and what ask-pass says.
async function setup() {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'git-run-'))
  const tempRoot = path.join(tmp, 'run'), out = path.join(tmp, 'out.json')
  await fs.mkdir(tempRoot, { mode: 0o700 })
  const fake = path.join(tmp, 'fake-git')
  await fs.writeFile(fake, `#!${process.execPath}
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { execFileSync, spawn } = require('child_process')
const args = process.argv.slice(2), files = []
const walk = dir => { for (const name of fs.readdirSync(dir)) { const full = path.join(dir, name), info = fs.lstatSync(full); files.push({ name, dir: info.isDirectory(), mode: info.mode & 0o777, sha: info.isFile() ? crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex') : null }); if (info.isDirectory()) walk(full) } }
walk(${JSON.stringify(tempRoot)})
const ask = prompt => { try { return execFileSync(process.env.GIT_ASKPASS, [prompt], { env: process.env }).toString() } catch { return null } }
fs.writeFileSync(${JSON.stringify(out)}, JSON.stringify({ args, env: process.env, files, user: ask("Username for 'https://git.overleaf.com': "), pass: ask("Password for 'https://git@git.overleaf.com': ") }))
if (args.includes('sleep')) { const child = spawn('/bin/sleep', ['30'], { stdio: 'ignore' }); fs.writeFileSync(${JSON.stringify(out)} + '.pid', String(child.pid)); setInterval(() => {}, 1000) }
else if (args.includes('fail')) { process.stderr.write('fatal: Authentication failed for https://git:' + process.env.LITRALIB_GIT_TOKEN + '@git.overleaf.com/x (' + process.env.LITRALIB_GIT_TOKEN + ')\\n'); process.exit(1) }
else process.stdout.write('ok\\n')
`, { mode: 0o755 })
  const read = async () => JSON.parse(await fs.readFile(out, 'utf8'))
  return { tmp, tempRoot, fake, read, done: () => fs.rm(tmp, { recursive: true, force: true }) }
}
async function keygen(dir, name, passphrase) {
  const file = path.join(dir, name)
  execFileSync('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', passphrase, '-C', 'test@example.com', '-f', file], { env: { PATH: '/usr/bin:/bin' } })
  return { file, text: await fs.readFile(file, 'utf8'), fingerprint: execFileSync('/usr/bin/ssh-keygen', ['-l', '-E', 'sha256', '-f', file + '.pub']).toString().split(' ')[1] }
}
const sshWords = command => command.split(' ').map(word => word.replace(/^'|'$/g, ''))

test('the shipped known-hosts file pins exactly GitHub\'s three published host keys', async () => {
  const lines = (await fs.readFile(KNOWN_HOSTS, 'utf8')).split('\n')
  assert.equal(lines.pop(), '')
  assert.deepEqual(lines.map(line => line.split(' ').slice(0, 2).join(' ')), ['github.com ssh-ed25519', 'github.com ecdsa-sha2-nistp256', 'github.com ssh-rsa'])
  assert.equal(lines[0], 'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl')
})

test('SSH: exact config prefix, nothing inherited, every ssh option, and a 0600 key file only during the call', async () => {
  const s = await setup()
  process.env.SECRET_CANARY = 'canary-' + crypto.randomBytes(6).toString('hex')
  try {
    const key = await keygen(s.tmp, 'id', '')
    const git = createGit({ gitPath: s.fake, tempRoot: s.tempRoot })
    assert.deepEqual(await git.run(['fetch', '--', 'ssh://git@github.com/o/n.git', '-x'], { cwd: s.tmp, credential: { kind: 'ssh', key: key.text } }), { stdout: 'ok\n', stderr: '' })
    const seen = await s.read()
    assert.deepEqual(seen.args, [...PREFIX, 'fetch', '--', 'ssh://git@github.com/o/n.git', '-x'])
    assert.deepEqual(Object.keys(seen.env).sort(), ENV)
    assert.ok(!JSON.stringify(seen.env).includes(process.env.SECRET_CANARY))
    assert.equal(seen.env.PATH, '/usr/bin:/bin')
    assert.equal(seen.env.GIT_CONFIG_NOSYSTEM, '1')
    assert.equal(seen.env.GIT_CONFIG_GLOBAL, '/dev/null')
    assert.equal(seen.env.GIT_TERMINAL_PROMPT, '0')
    assert.equal(seen.env.LC_ALL, 'C')
    assert.equal(seen.env.GIT_CEILING_DIRECTORIES, path.dirname(s.tmp))
    assert.ok(seen.env.HOME.startsWith(s.tempRoot + path.sep))
    const words = sshWords(seen.env.GIT_SSH_COMMAND)
    assert.deepEqual(words.slice(0, 3), ['/usr/bin/ssh', '-F', '/dev/null'])
    assert.equal(words[3], '-i')
    assert.ok(words[4].startsWith(s.tempRoot + path.sep) && words[4].endsWith(path.sep + 'key'))
    const options = []
    for (let i = 5; i < words.length; i += 2) { assert.equal(words[i], '-o'); options.push(words[i + 1]) }
    assert.deepEqual(options, SSH_OPTIONS)
    const keyFile = seen.files.find(file => file.name === 'key')
    assert.equal(keyFile.mode, 0o600)
    assert.equal(keyFile.sha, crypto.createHash('sha256').update(key.text).digest('hex'))
    for (const dir of seen.files.filter(file => file.dir)) assert.equal(dir.mode, 0o700, dir.name)
    assert.ok(!JSON.stringify(seen.args).includes('PRIVATE') && !JSON.stringify(seen.env).includes('PRIVATE'))
    assert.equal(seen.user, null, 'no ask-pass answers for SSH')
    assert.deepEqual(await fs.readdir(s.tempRoot), [], 'the key and its directory are gone')
  } finally { delete process.env.SECRET_CANARY; await s.done() }
})

test('file transport only with a test root; no credential means no key and an ask-pass that answers nothing', async () => {
  const s = await setup()
  try {
    await createGit({ gitPath: s.fake, tempRoot: s.tempRoot, testRoot: s.tmp }).run(['status'], { cwd: s.tmp })
    const seen = await s.read()
    const at = PREFIX.indexOf('protocol.https.allow=always') + 1
    assert.deepEqual(seen.args, [...PREFIX.slice(0, at), '-c', 'protocol.file.allow=always', ...PREFIX.slice(at), 'status'])
    assert.equal(seen.env.GIT_SSH_COMMAND, '/bin/false')
    assert.equal(seen.user, null)
    assert.ok(!seen.files.some(file => file.name === 'key'))
  } finally { await s.done() }
})

test('Overleaf: the token is never in argv, only in LITRALIB_GIT_TOKEN, and ask-pass answers git and the token', async () => {
  const s = await setup()
  try {
    await createGit({ gitPath: s.fake, tempRoot: s.tempRoot }).run(['ls-remote', '--', 'https://git.overleaf.com/0123456789abcdef01234567'], { cwd: s.tmp, credential: { kind: 'overleaf', token: TOKEN } })
    const seen = await s.read()
    assert.ok(!seen.args.some(arg => arg.includes(TOKEN)))
    assert.deepEqual(Object.keys(seen.env).sort(), [...ENV, 'LITRALIB_GIT_TOKEN'].sort())
    assert.equal(seen.env.LITRALIB_GIT_TOKEN, TOKEN)
    assert.deepEqual(Object.entries(seen.env).filter(([, value]) => value.includes(TOKEN)).map(([name]) => name), ['LITRALIB_GIT_TOKEN'])
    assert.equal(seen.env.GIT_SSH_COMMAND, '/bin/false')
    assert.equal(seen.user, 'git\n')
    assert.equal(seen.pass, TOKEN + '\n')
    assert.ok(!seen.files.some(file => file.sha && file.name !== 'askpass'), 'nothing but the ask-pass script on disk')
    assert.deepEqual(await fs.readdir(s.tempRoot), [])
  } finally { await s.done() }
})

test('a child that runs too long is killed with its process group', async () => {
  const s = await setup()
  try {
    const started = Date.now()
    await assert.rejects(createGit({ gitPath: s.fake, tempRoot: s.tempRoot, timeoutMs: 300 }).run(['sleep'], { cwd: s.tmp }), error => error instanceof GitError && error.timedOut === true)
    assert.ok(Date.now() - started < 3000)
    const pid = Number(await fs.readFile(path.join(s.tmp, 'out.json.pid'), 'utf8'))
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
    assert.deepEqual(await fs.readdir(s.tempRoot), [])
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 200)
    await assert.rejects(createGit({ gitPath: s.fake, tempRoot: s.tempRoot }).run(['sleep'], { cwd: s.tmp, signal: controller.signal }), error => error instanceof GitError && error.aborted === true)
  } finally { await s.done() }
})

test('a working directory inside another repository never picks up that repository\'s config (or an inherited GIT_DIR)', async () => {
  const s = await setup()
  const env = { PATH: '/usr/bin:/bin', HOME: s.tmp, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
  const sh = (cwd, ...args) => execFileSync('/usr/bin/git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'init.defaultBranch=main', '-c', 'protocol.file.allow=always', ...args], { cwd, env }).toString()
  try {
    const root = path.join(s.tmp, 'root'), outer = path.join(s.tmp, 'outer'), nested = path.join(outer, 'data', 'scratch')
    await fs.mkdir(root); await fs.mkdir(nested, { recursive: true })
    const tips = {}
    for (const name of ['repo', 'evil']) {
      const seed = path.join(s.tmp, 'seed-' + name)
      sh(s.tmp, 'init', '-q', seed); await fs.writeFile(path.join(seed, 'a.txt'), name + '\n'); sh(seed, 'add', 'a.txt'); sh(seed, 'commit', '-q', '-m', name)
      sh(s.tmp, 'clone', '-q', '--bare', seed, path.join(root, name + '.git'))
      tips[name] = sh(seed, 'rev-parse', 'HEAD').trim()
    }
    // The outer repository's own config would send every transfer elsewhere and run a command for ssh.
    sh(s.tmp, 'init', '-q', outer)
    sh(outer, 'config', `url.file://${root}/evil.git.insteadOf`, `file://${root}/repo.git`)
    sh(outer, 'config', 'core.sshCommand', 'touch ' + path.join(s.tmp, 'ran'))
    assert.ok(sh(nested, 'ls-remote', '--', `file://${root}/repo.git`).includes(tips.evil), 'the hostile config is live for plain git')
    process.env.GIT_DIR = path.join(outer, '.git')
    const git = createGit({ tempRoot: s.tempRoot, testRoot: root })
    const listed = (await git.run(['ls-remote', '--', `file://${root}/repo.git`], { cwd: nested })).stdout
    assert.ok(listed.includes(tips.repo) && !listed.includes(tips.evil), listed)
    await git.run(['clone', '-q', '--', `file://${root}/repo.git`, path.join(nested, 'copy')], { cwd: nested })
    assert.equal((await git.run(['rev-parse', 'HEAD'], { cwd: path.join(nested, 'copy') })).stdout.trim(), tips.repo)
    // In a directory that is not a repository itself, nothing above it is found either.
    await assert.rejects(git.run(['rev-parse', '--git-dir'], { cwd: nested }), GitError)
    await assert.rejects(fs.access(path.join(s.tmp, 'ran')))
  } finally { delete process.env.GIT_DIR; await s.done() }
})

test('startup sweep: private directories a killed process left (a key among them) are removed, nothing else', async () => {
  const s = await setup()
  try {
    const left = path.join(s.tempRoot, 'litralib-git-AbC123')
    await fs.mkdir(path.join(left, 'home'), { recursive: true, mode: 0o700 })
    await fs.writeFile(path.join(left, 'key'), 'not a real key\n', { mode: 0o600 })
    await fs.writeFile(path.join(s.tempRoot, 'unrelated.txt'), 'stays\n')
    // A call already running in this process keeps its directory.
    const git = createGit({ gitPath: s.fake, tempRoot: s.tempRoot })
    const running = git.run(['sleep'], { cwd: s.tmp })
    for (let n = 0; n < 100 && !(await fs.readFile(path.join(s.tmp, 'out.json.pid'), 'utf8').catch(() => '')); n++) await new Promise(resolve => setTimeout(resolve, 50))
    try {
      const live = (await fs.readdir(s.tempRoot)).filter(name => name !== 'litralib-git-AbC123' && name.startsWith('litralib-git-'))
      assert.equal(live.length, 1)
      await git.sweep()
      assert.deepEqual((await fs.readdir(s.tempRoot)).sort(), [live[0], 'unrelated.txt'])
    } finally { stopGitChildren() }
    await assert.rejects(running, GitError)
    assert.deepEqual(await fs.readdir(s.tempRoot), ['unrelated.txt'])
    await createGit({ gitPath: s.fake, tempRoot: path.join(s.tmp, 'missing') }).sweep()
  } finally { await s.done() }
})

test('live children are stopped with their process group on demand, and when the process gets SIGTERM', async () => {
  const s = await setup()
  try {
    const pidFile = path.join(s.tmp, 'out.json.pid')
    const gone = async pid => { for (let n = 0; n < 50; n++) { try { process.kill(pid, 0) } catch (error) { if (error.code === 'ESRCH') return true } await new Promise(resolve => setTimeout(resolve, 50)) } return false }
    const sleeper = async () => { for (let n = 0; n < 100; n++) { const text = await fs.readFile(pidFile, 'utf8').catch(() => ''); if (text) return Number(text); await new Promise(resolve => setTimeout(resolve, 50)) } throw new Error('no sleeper') }
    // In this process: stopGitChildren() reaches the child and its group.
    const running = createGit({ gitPath: s.fake, tempRoot: s.tempRoot }).run(['sleep'], { cwd: s.tmp })
    const first = await sleeper()
    stopGitChildren()
    await assert.rejects(running, GitError)
    assert.equal(await gone(first), true)
    assert.deepEqual(await fs.readdir(s.tempRoot), [])
    await fs.rm(pidFile)
    // A web process told to stop: the child group dies and the key's directory is gone before it exits.
    const key = await keygen(s.tmp, 'id', '')
    const script = path.join(s.tmp, 'server.mjs')
    await fs.writeFile(script, `import { createGit } from ${JSON.stringify(new URL('../module/git/run.mjs', import.meta.url).href)}
createGit({ gitPath: ${JSON.stringify(s.fake)}, tempRoot: ${JSON.stringify(s.tempRoot)} }).run(['sleep'], { cwd: ${JSON.stringify(s.tmp)}, credential: { kind: 'ssh', key: process.env.TEST_KEY } }).catch(() => {})
`)
    const child = spawn(process.execPath, [script], { env: { PATH: '/usr/bin:/bin', TEST_KEY: key.text }, stdio: 'ignore' })
    const second = await sleeper()
    assert.equal((await fs.readdir(s.tempRoot)).length, 1, 'the key directory exists while git runs')
    const exited = new Promise(resolve => child.on('exit', (code, signal) => resolve({ code, signal })))
    child.kill('SIGTERM')
    assert.deepEqual(await exited, { code: null, signal: 'SIGTERM' })
    assert.equal(await gone(second), true)
    assert.deepEqual(await fs.readdir(s.tempRoot), [])
  } finally { await s.done() }
})

test('an error that mentions the token comes back redacted', async () => {
  const s = await setup()
  try {
    const error = await createGit({ gitPath: s.fake, tempRoot: s.tempRoot }).run(['fail'], { cwd: s.tmp, credential: { kind: 'overleaf', token: TOKEN } }).then(() => null, error => error)
    assert.ok(error instanceof GitError)
    assert.equal(error.code, 1)
    assert.equal(error.timedOut, false)
    for (const text of [error.message, error.stderr, JSON.stringify(error), String(error.stack)]) assert.ok(!text.includes(TOKEN), text)
    assert.match(error.stderr, /Authentication failed for https:\/\/git\.overleaf\.com\/x \(\[hidden\]\)/)
  } finally { await s.done() }
})

test('inspectKey: a passphrase-less key gives its fingerprint; a passphrase, a public key or garbage is refused', async () => {
  const s = await setup()
  try {
    const git = createGit({ tempRoot: s.tempRoot })
    const plain = await keygen(s.tmp, 'plain', '')
    const seen = await git.inspectKey('\n  ' + plain.text.replace(/\n/g, '\r\n') + '\n\n')
    assert.deepEqual(seen, { key: plain.text, fingerprint: plain.fingerprint, type: 'ED25519' })
    assert.match(seen.fingerprint, /^SHA256:[A-Za-z0-9+/]{43}$/)
    assert.ok(seen.key.endsWith('-----\n') && !seen.key.endsWith('\n\n'))
    const pkcs8 = path.join(s.tmp, 'pkcs8')
    execFileSync('/usr/bin/ssh-keygen', ['-q', '-t', 'rsa', '-b', '2048', '-m', 'PKCS8', '-N', '', '-f', pkcs8], { env: { PATH: '/usr/bin:/bin' } })
    const pkcs8Text = await fs.readFile(pkcs8, 'utf8')
    assert.match(pkcs8Text, /^-----BEGIN PRIVATE KEY-----\n/)
    assert.equal((await git.inspectKey(pkcs8Text)).type, 'RSA')
    const locked = await keygen(s.tmp, 'locked', 'secret')
    await assert.rejects(git.inspectKey(locked.text), { status: 400, message: 'This key has a passphrase. Use a key without one.' })
    for (const text of ['hello', await fs.readFile(plain.file + '.pub', 'utf8'), '-----BEGIN OPENSSH ' + 'PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----\n', 'x'.repeat(16385), '', null])
      await assert.rejects(git.inspectKey(text), { status: 400 }, String(text).slice(0, 40))
    assert.deepEqual(await fs.readdir(s.tempRoot), [])
  } finally { await s.done() }
})

test('real git under the scrubbed environment: init and commit work, a pre-commit hook never runs, output is capped', async () => {
  const s = await setup()
  try {
    const git = createGit({ tempRoot: s.tempRoot })
    const repo = path.join(s.tmp, 'repo'), marker = path.join(s.tmp, 'hook-ran')
    await git.run(['init', '-q', '--', repo], { cwd: s.tmp })
    await fs.writeFile(path.join(repo, '.git', 'hooks', 'pre-commit'), `#!/bin/sh\ntouch ${marker}\n`, { mode: 0o755 })
    await fs.writeFile(path.join(repo, 'a.txt'), 'hello\n')
    await git.run(['add', '--', 'a.txt'], { cwd: repo })
    await git.run(['-c', 'user.name=Test Person', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', 'first'], { cwd: repo })
    assert.equal((await git.run(['log', '--format=%an <%ae> %s'], { cwd: repo })).stdout, 'Test Person <test@example.com> first\n')
    await assert.rejects(fs.access(marker))
    await assert.rejects(git.run(['log', '--format=%H%n%H%n%H'], { cwd: repo, maxBytes: 20 }), GitError)
    assert.ok(Buffer.isBuffer((await git.run(['ls-files', '-z'], { cwd: repo, raw: true })).stdout))
    assert.deepEqual(await fs.readdir(s.tempRoot), [])
  } finally { await s.done() }
})

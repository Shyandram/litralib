// SPDX-License-Identifier: AGPL-3.0-only
// Requires native Linux/systemd and the documented TeX toolchain; no Docker.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createNativeRunner } from '../compiler/runner.mjs'
const base = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const toolRoot = process.env.WRITING_NATIVE_TOOLCHAIN || path.join(base, 'writing-native-runtime')
const id = '111111111111111111111111-222222222222222222222222'
async function fixture(t, limits = {}, strictCompile = false) {
  const runtime = await fs.mkdtemp(path.join(os.tmpdir(), 'writing-runner-'))
  const dir = path.join(runtime, 'data/compilesDir', id)
  await fs.mkdir(dir, { recursive: true }); await fs.mkdir(path.join(runtime, 'data/outputDir'), { recursive: true })
  const sandbox = path.join(runtime, 'sandbox')
  execFileSync('cc', ['-O2', '-Wall', '-Wextra', '-Werror', fileURLToPath(new URL('../compiler/sandbox.c', import.meta.url)), '-o', sandbox])
  const runner = createNativeRunner({ runtime, toolRoot, sandbox, limits, strictCompile })
  t.after(async () => { await runner.shutdown(); await fs.rm(runner.scratchRoot, { recursive: true, force: true }); await fs.rm(runtime, { recursive: true, force: true }) })
  await runner.check()
  const run = (command, timeout = 10000, environment = {}) => runner.promises.run(id, command, dir, null, timeout, environment, 'standard', null)
  return { runtime, dir, runner, run }
}
test('native jobs scrub secrets, deny sibling access/network and export only their regular files', async t => {
  const { runtime, dir, run } = await fixture(t)
  const secret = path.join(runtime, 'service-secret'); await fs.writeFile(secret, 'PRIVATE-CANARY', { mode: 0o600 })
  const code = String.raw`use Socket; die 'environment leaked' if $ENV{'WEB_API_PASSWORD'} || $ENV{'PERL5OPT'};
    open(my $bad, '<', $ARGV[0]) and die 'secret readable';
    socket(my $s, AF_INET, SOCK_STREAM, 0) and die 'network allowed';
    chmod(0777, $ARGV[0]) and die 'chmod allowed';
    open(my $f, '>', 'result.txt') or die $!; print $f 'isolated'; close $f;
    print "native boundary passed\n";`
  const result = await run(['perl', '-e', code, secret], 10000, { WEB_API_PASSWORD: 'must-not-inherit', PERL5OPT: '-MDoesNotExist' })
  assert.equal(result.exitCode, 0, result.stderr); assert.match(result.stdout, /native boundary passed/)
  assert.equal(await fs.readFile(path.join(dir, 'result.txt'), 'utf8'), 'isolated')
  assert.equal((await fs.stat(secret)).mode & 0o777, 0o600)
  assert.deepEqual(await fs.readdir(path.join(runtime, 'data/compilesDir')), [id])
})
test('native jobs preserve real latexmk, bibliography, word count and source/PDF sync', async t => {
  const { dir, runner, run } = await fixture(t)
  await fs.writeFile(path.join(dir, 'main.tex'), String.raw`\documentclass{article}
\begin{document}A native citation~\cite{source}.
\bibliographystyle{plain}\bibliography{refs}\end{document}`)
  await fs.writeFile(path.join(dir, 'refs.bib'), '@article{source,title={A protected native bibliography},author={Ada Writer},year={2026}}\n')
  const compile = await run(['latexmk', '-pdf', '-synctex=1', '-interaction=nonstopmode', '-jobname=output', '-outdir=$COMPILE_DIR', '$COMPILE_DIR/main.tex'], 30000)
  assert.equal(compile.exitCode, 0, compile.stdout + compile.stderr)
  const pdf = execFileSync('pdftotext', [path.join(dir, 'output.pdf'), '-'], { encoding: 'utf8' })
  assert.match(pdf, /protected native bibliography/); assert.doesNotMatch(pdf, /\[\?\]/)
  const count = await run(['texcount', '-nocol', '-inc', '$COMPILE_DIR/main.tex'])
  assert.equal(count.exitCode, 0, count.stderr); assert.match(count.stdout, /Words in text/)
  const sync = await run(['synctex', 'view', '-i', `2:0:${runner.scratchRoot}/${id}/main.tex`, '-o', `${runner.scratchRoot}/${id}/output.pdf`])
  assert.equal(sync.exitCode, 0, sync.stderr); assert.match(sync.stdout, /Page:1/)
})
test('native staging rejects symlinks and oversized files before execution', async t => {
  const { runtime, dir, run } = await fixture(t, { transferBytes: 1024 })
  await fs.writeFile(path.join(runtime, 'secret'), 'never stage'); await fs.symlink(path.join(runtime, 'secret'), path.join(dir, 'escape'))
  await assert.rejects(run(['true']), /regular|symbolic|symlink/i)
  await fs.unlink(path.join(dir, 'escape')); await fs.writeFile(path.join(dir, 'large'), Buffer.alloc(1025))
  await assert.rejects(run(['true']), /size|limit/i)
})
test('native cancellation kills descendants even after they create a new session', async t => {
  const { dir, runner } = await fixture(t)
  let handle
  const result = new Promise((resolve, reject) => {
    handle = runner.run(id, ['perl', '-MPOSIX', '-e', 'my $p=fork(); if(!$p){setsid(); open(my $f, ">", "child.pid"); print $f $$; close $f; while(1){sleep 1}} sleep 30;'], dir, null, 10000, {}, 'standard', null, (error, value) => error ? reject(error) : resolve(value))
  })
  // Attach the rejection handler before cancellation can complete.
  const rejected = assert.rejects(result, error => error.terminated === true)
  let controlGroup
  for (let i = 0; i < 100; i++) {
    try { controlGroup = execFileSync('systemctl', ['--user', 'show', handle, '--property=ControlGroup', '--value'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() } catch {}
    if (controlGroup) break
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  assert.ok(controlGroup)
  const marker = path.join(runner.scratchRoot, id, 'child.pid')
  for (let i = 0; i < 100 && !(await fs.stat(marker).catch(() => null)); i++) await new Promise(resolve => setTimeout(resolve, 20))
  const childPid = Number(await fs.readFile(marker, 'utf8'))
  assert.ok(childPid > 1)
  assert.ok((await fs.readFile('/proc/' + childPid + '/cgroup', 'utf8')).includes(controlGroup))
  const cg = path.join('/sys/fs/cgroup', controlGroup)
  assert.equal((await fs.readFile(path.join(cg, 'memory.max'), 'utf8')).trim(), '1073741824')
  assert.equal((await fs.readFile(path.join(cg, 'pids.max'), 'utf8')).trim(), '64')
  await runner.promises.kill(handle); await rejected
  await assert.rejects(fs.access(cg), { code: 'ENOENT' })
  await assert.rejects(fs.access('/proc/' + childPid), { code: 'ENOENT' })
})
test('native deadlines stop an infinite build and clean its scratch directory', async t => {
  const { runner, run } = await fixture(t)
  await assert.rejects(run(['perl', '-e', 'while(1){}'], 500), error => error.timedout === true)
  assert.deepEqual(await fs.readdir(runner.scratchRoot), [])
})

test('native export rejects oversized output without replacing original files', async t => {
  const { dir, runner, run } = await fixture(t, { transferBytes: 1024 })
  await fs.writeFile(path.join(dir, 'original'), 'preserve me')
  await assert.rejects(run(['perl', '-e', 'open(my $f, ">", "oversized"); print $f "x" x 2048; close $f;']), /size limit/)
  assert.deepEqual(await fs.readdir(dir), ['original'])
  assert.equal(await fs.readFile(path.join(dir, 'original'), 'utf8'), 'preserve me')
  assert.deepEqual(await fs.readdir(runner.scratchRoot), [])
})

test('native jobs fail closed if the sandbox executable disappears', async t => {
  const { runtime, dir, run } = await fixture(t)
  await fs.unlink(path.join(runtime, 'sandbox'))
  await assert.rejects(run(['perl', '-e', 'open(my $f, ">", "should-not-exist"); print $f "unsafe";']), /could not execute/)
  assert.deepEqual(await fs.readdir(dir), [])
})

test('losing the systemd client still stops the build service before cleanup', async t => {
  const { dir, runner } = await fixture(t)
  let handle
  const settled = new Promise(resolve => {
    handle = runner.run(id, ['perl', '-e', 'open(my $f, ">", "ready"); close $f; sleep 30;'], dir, null, 10000, {}, 'standard', null, (error, value) => resolve({ error, value }))
  })
  try {
    const ready = path.join(runner.scratchRoot, id, 'ready')
    for (let i = 0; i < 100 && !(await fs.stat(ready).catch(() => null)); i++) await new Promise(resolve => setTimeout(resolve, 20))
    await fs.access(ready)
    const group = execFileSync('systemctl', ['--user', 'show', handle, '--property=ControlGroup', '--value'], { encoding: 'utf8' }).trim()
    const clientPid = Number(execFileSync('pgrep', ['-f', '^/usr/bin/systemd-run .*--unit=' + handle.replaceAll('.', '\\.')], { encoding: 'utf8' }).trim())
    assert.ok(clientPid > 1)
    const stoppedAt = Date.now()
    process.kill(clientPid, 'SIGKILL')
    assert.ok((await settled).error)
    assert.ok(Date.now() - stoppedAt < 2500, 'Controller failure must stop the job promptly, not wait for its full compile timeout')
    await assert.rejects(fs.access(path.join('/sys/fs/cgroup', group)), { code: 'ENOENT' })
  } finally {
    try { execFileSync('systemctl', ['--user', 'stop', handle], { stdio: 'ignore' }) } catch {}
  }
})

test('native admission limits reject excess jobs and overlapping projects without removing live files', async t => {
  const { runtime, dir, runner, run } = await fixture(t)
  const hold = (project, directory) => {
    let handle
    const settled = new Promise(resolve => { handle = runner.run(project, ['perl', '-e', 'open(my $f, ">", "ready"); close $f; sleep 30;'], directory, null, 10000, {}, 'standard', null, error => resolve(error)) })
    return { handle, settled }
  }
  const first = hold(id, dir)
  const marker = path.join(runner.scratchRoot, id, 'ready')
  for (let i = 0; i < 100 && !(await fs.stat(marker).catch(() => null)); i++) await new Promise(resolve => setTimeout(resolve, 20))
  await fs.access(marker)
  await assert.rejects(run(['true']), { code: 'EEXIST' })
  await fs.access(marker)
  const secondId = '333333333333333333333333'
  const secondDir = path.join(runtime, 'data/compilesDir', secondId)
  await fs.mkdir(secondDir)
  const second = hold(secondId, secondDir)
  await assert.rejects(run(['true']), /busy/)
  await runner.promises.kill(first.handle); await runner.promises.kill(second.handle)
  assert.equal((await first.settled).terminated, true)
  assert.equal((await second.settled).terminated, true)
  assert.deepEqual(await fs.readdir(runner.scratchRoot), [])
})

test('native task limits actually bound a finite subprocess burst', async t => {
  const { run } = await fixture(t, { tasks: 8 })
  // At most 12 attempted children; never an unbounded fork stress test.
  const result = await run(['perl', '-e', 'my @p; my $denied=0; for(1..12){my $p=fork(); if(!defined $p){$denied++;last} if(!$p){sleep 1;exit 0} push @p,$p} waitpid($_,0) for @p; die "limit did not apply" unless $denied; print "bounded children=".scalar(@p);'])
  assert.equal(result.exitCode, 0, result.stderr)
  assert.match(result.stdout, /bounded children=[0-7]$/)
})

test('native cleanup removes non-readable job directories and allows the next compile', async t => {
  const { runner, run } = await fixture(t)
  // The sandbox allows mkdir with its caller-selected mode, but forbids chmod.
  // Cleanup runs only after the service is stopped and must recover traversal.
  try {
    await assert.rejects(run(['perl', '-e', 'mkdir("locked", 0300) or die $!; open(my $f, ">", "locked/held") or die $!; print $f "discard";']), /EACCES|permission/)
    assert.deepEqual(await fs.readdir(runner.scratchRoot), [])
    assert.equal((await run(['true'])).exitCode, 0)
  } finally {
    // Keep the pre-fix failing test from leaving a deliberately locked fixture.
    await fs.chmod(path.join(runner.scratchRoot, id, 'locked'), 0o700).catch(() => {})
  }
})

test('native cleanup removes paths deeper than PATH_MAX and permits a retry', async t => {
  const { runner, run } = await fixture(t)
  try {
    await assert.rejects(run(['perl', '-e', 'for(1..90){my $d="x" x 50; mkdir($d) or die $!; chdir($d) or die $!} open(my $f, ">", "held"); print $f "x";']), /ENAMETOOLONG/)
    assert.deepEqual(await fs.readdir(runner.scratchRoot), [])
    assert.equal((await run(['true'])).exitCode, 0)
  } finally {
    // GNU traversal cleans the deliberately deep pre-fix fixture too.
    execFileSync('/usr/bin/chmod', ['-R', 'u+rwX', '--', runner.scratchRoot])
    execFileSync('/usr/bin/rm', ['-rf', '--', path.join(runner.scratchRoot, id)])
  }
})

test('native cancellation before launch and file-count rejection leave no job behind', async t => {
  const { dir, runner, run } = await fixture(t, { files: 2 })
  let handle
  const cancelled = new Promise(resolve => { handle = runner.run(id, ['true'], dir, null, 10000, {}, 'standard', null, error => resolve(error)) })
  await runner.promises.kill(handle)
  assert.equal((await cancelled).terminated, true)
  assert.deepEqual(await fs.readdir(runner.scratchRoot), [])
  for (const file of ['a', 'b', 'c']) await fs.writeFile(path.join(dir, file), '')
  await assert.rejects(run(['true']), /file count limit/)
  assert.deepEqual(await fs.readdir(runner.scratchRoot), [])
  await fs.unlink(path.join(dir, 'c'))
  assert.equal((await run(['true'])).exitCode, 0)
})


test('production native latexmk ignores project rc and actually disables shell escape', async t => {
  const { dir, run } = await fixture(t, {}, true)
  await fs.writeFile(path.join(dir, 'latexmkrc'), "system('touch rc-sentinel');\n")
  await fs.writeFile(path.join(dir, 'main.tex'), String.raw`\documentclass{article}
\begin{document}Public production example.
\typeout{SHELL-ESCAPE-STATE:\the\pdfshellescape}
\immediate\write18{touch shell-sentinel}
\end{document}`)
  const result = await run(['latexmk','-cd','-jobname=output','-auxdir=$COMPILE_DIR','-outdir=$COMPILE_DIR','-synctex=1','-interaction=batchmode','-time','-f','-pdf','$COMPILE_DIR/main.tex'])
  assert.equal(result.exitCode,0,result.stderr+'\n'+result.stdout)
  assert.match(await fs.readFile(path.join(dir,'output.log'),'utf8'),/SHELL-ESCAPE-STATE:0/)
  assert.ok((await fs.stat(path.join(dir,'output.pdf'))).size>0)
  for (const file of ['rc-sentinel','shell-sentinel']) await assert.rejects(fs.access(path.join(dir,file)))
  await assert.rejects(run(['latexmk','-shell-escape','$COMPILE_DIR/main.tex']),/Unsupported public latexmk/)
})

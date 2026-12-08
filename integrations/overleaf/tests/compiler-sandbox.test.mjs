// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
const here = path.dirname(fileURLToPath(import.meta.url))

test('native compiler policy permits own files and subprocesses but denies host access and control', async t => {
  const canary = spawn('/usr/bin/sleep', ['30'], { stdio: 'ignore' })
  t.after(() => { canary.kill('SIGKILL') })
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'writing-policy-'))
  try {
    const executable = path.join(dir, 'sandbox'), job = path.join(dir, 'job'), secret = path.join(dir, 'private-canary')
    await fs.mkdir(job); await fs.writeFile(secret, 'PRIVATE-CANARY', { mode: 0o600 }); await fs.symlink(secret, path.join(job, 'escape'))
    execFileSync('cc', ['-O2', '-Wall', '-Wextra', '-Werror', path.join(here, '../compiler/sandbox.c'), '-o', executable])
    const policy = ['--read', '/usr/lib', '--read', '/lib', '--read', '/lib64', '--read', '/etc/ld.so.cache', '--exec', '/usr/bin', '--exec', '/lib64/ld-linux-x86-64.so.2', '--write', '/dev/null', '--write', job, '--']
    const perl = String.raw`
      use strict; use warnings; use Socket;
      open(my $own, '>', 'own') or die "own write denied"; print $own "allowed"; close $own;
      open(my $bad, '<', $ARGV[0]) and die "secret readable";
      open(my $link, '<', 'escape') and die "symlink escaped";
      chmod(0777, $ARGV[0]) and die "host chmod allowed";
      socket(my $socket, AF_INET, SOCK_STREAM, 0) and die "network socket allowed";
      socketpair(my $a, my $b, AF_UNIX, SOCK_STREAM, 0) and die "unix socket allowed";
      my $attr = pack('LLQlLQQQ', 48, 5, 0, 0, 0, 0, 0, 0);
      syscall(314, int($ARGV[1]), $attr, 0) == -1 or die "external scheduler change allowed";
      syscall(251, 1, int($ARGV[1]), 3 << 13) == -1 or die "external IO priority change allowed";
      my $pid = fork(); defined($pid) or die "native subprocess denied";
      if (!$pid) { exec('/usr/bin/true'); exit 1; } waitpid($pid, 0); $? == 0 or die "child failed";
      print "policy passed\n";
    `
    const result = spawnSync(executable, [...policy, '/usr/bin/perl', '-e', perl, secret, String(canary.pid)], { cwd: job, encoding: 'utf8', timeout: 10000, env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' } })
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /policy passed/)
    assert.equal(await fs.readFile(path.join(job, 'own'), 'utf8'), 'allowed')
    assert.equal((await fs.stat(secret)).mode & 0o777, 0o600)
  } finally { await fs.rm(dir, { recursive: true, force: true }) }
})

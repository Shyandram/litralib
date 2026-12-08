// Saved git credentials are sealed with AES-256-GCM under a key derived from the runtime's invite secret and bound to
// their owner; git messages shown to people have every secret, URL password and control character removed.
import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { createVault, redact } from '../module/git/vault.mjs'

const SECRET = 'ab'.repeat(32), OTHER = 'cd'.repeat(32), OWNER = 'd'.repeat(24)
const KEY = '-----BEGIN OPENSSH ' + 'PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW\nQyNTUxOQAAACCdemoKeyLineNumberTwoXXXXXXXXXXXXXXXXXXXXXXXXXXAAAAA\nAAAA\n-----END OPENSSH PRIVATE KEY-----\n'

test('seal and open round trip; the sealed text has the v1 format and never the secret', () => {
  const vault = createVault(SECRET)
  const sealed = vault.seal(KEY, OWNER)
  assert.match(sealed, /^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]+$/)
  assert.ok(!sealed.includes('PRIVATE'))
  assert.equal(vault.open(sealed, OWNER), KEY)
  assert.notEqual(vault.seal(KEY, OWNER), sealed, 'a fresh IV every time')
  assert.equal(vault.open(vault.seal('', OWNER), OWNER), '')
})

test('the key is HKDF-SHA-256 of the secret bytes with its own label', () => {
  const sealed = createVault(SECRET).seal('token-value', OWNER)
  const [, iv, tag, body] = sealed.split('.')
  const key = Buffer.from(crypto.hkdfSync('sha256', Buffer.from(SECRET, 'hex'), Buffer.alloc(0), 'litralib-git-credentials-v1', 32))
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'))
  decipher.setAAD(Buffer.from(OWNER))
  decipher.setAuthTag(Buffer.from(tag, 'base64url'))
  assert.equal(Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString(), 'token-value')
})

test('a wrong owner, a changed byte, another secret or a malformed text cannot be opened', () => {
  const vault = createVault(SECRET)
  const sealed = vault.seal(KEY, OWNER)
  assert.throws(() => vault.open(sealed, 'e'.repeat(24)))
  assert.throws(() => createVault(OTHER).open(sealed, OWNER))
  const parts = sealed.split('.')
  for (const index of [1, 2, 3]) {
    const bytes = Buffer.from(parts[index], 'base64url')
    bytes[0] ^= 1
    assert.throws(() => vault.open(parts.map((part, i) => i === index ? bytes.toString('base64url') : part).join('.'), OWNER), undefined, 'part ' + index)
  }
  for (const text of ['', 'v1', 'v2.' + parts.slice(1).join('.'), parts.slice(0, 3).join('.'), sealed + '.x', null]) assert.throws(() => vault.open(text, OWNER))
})

test('the vault needs a real hex secret', () => {
  for (const secret of ['', 'zz'.repeat(32), 'ab'.repeat(8), 'abc', undefined]) assert.throws(() => createVault(secret), /secret/)
})

test('redact removes a multi-line key, each long key line, a token inside a longer message and URL passwords', () => {
  const token = 'olp_' + 'Q'.repeat(30)
  const message = 'fatal: auth failed for ' + token + ' at https://git:' + token + '@git.overleaf.com/x and https://bob:pw@example.com/y\n' + KEY + 'partial: ' + KEY.split('\n')[2]
  const clean = redact(message, [KEY, token])
  assert.ok(!clean.includes(token))
  for (const line of KEY.split('\n').filter(line => line.length > 8)) assert.ok(!clean.includes(line), line)
  assert.ok(!clean.includes('bob:pw') && !clean.includes('pw@'))
  assert.match(clean, /^fatal: auth failed for /)
  assert.match(clean, /https:\/\/git\.overleaf\.com\/x/)
})

test('redact strips control characters, keeps line breaks, ignores empty secrets and cuts to 600 characters', () => {
  assert.equal(redact('a\x1b[31mred\x1b[0m\x07b\r\nc\td\x00', ['', null, undefined]), 'aredb\nc d')
  assert.equal(redact('x'.repeat(1000), []).length, 600)
  assert.equal(redact(undefined, []), '')
  assert.equal(redact('to\x01ken-abcdefgh-123', ['token-abcdefgh-123']).includes('token-abcdefgh-123'), false)
})

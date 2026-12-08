// SPDX-License-Identifier: AGPL-3.0-only
// Saved git credentials (an SSH private key or an Overleaf token) are sealed with AES-256-GCM. The key is derived with
// HKDF-SHA-256 from the runtime's invite secret under its own label, and the owner's ID is bound in as additional data,
// so a sealed credential opens only for the person who saved it. Format: v1.<iv>.<tag>.<cipher>, each base64url.
// redact() is the one way a git message reaches a person: secrets, URL passwords and control characters removed.
import crypto from 'node:crypto'

const LABEL = 'litralib-git-credentials-v1'
const SEALED = /^v1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]*)$/

export function createVault(secretHex) {
  if (typeof secretHex !== 'string' || !/^(?:[0-9a-f]{2}){16,}$/i.test(secretHex)) throw new Error('The git vault needs a hex secret of at least 128 bits.')
  const key = Buffer.from(crypto.hkdfSync('sha256', Buffer.from(secretHex, 'hex'), Buffer.alloc(0), LABEL, 32))
  return {
    seal(text, owner) {
      const iv = crypto.randomBytes(12)
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
      cipher.setAAD(Buffer.from(String(owner)))
      const body = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()])
      return ['v1', iv, cipher.getAuthTag(), body].map(part => typeof part === 'string' ? part : part.toString('base64url')).join('.')
    },
    open(sealed, owner) {
      const match = typeof sealed === 'string' ? SEALED.exec(sealed) : null
      const [iv, tag, body] = match ? match.slice(1).map(part => Buffer.from(part, 'base64url')) : []
      if (!match || iv.length !== 12 || tag.length !== 16) throw new Error('This saved credential cannot be read.')
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
      decipher.setAAD(Buffer.from(String(owner)))
      decipher.setAuthTag(tag)
      return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8')
    },
  }
}

export function redact(message, secrets = []) {
  let text = String(message ?? '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\r\n/g, '\n').replace(/\t/g, ' ').replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, '')
  const hidden = new Set()
  for (const secret of secrets) {
    if (typeof secret !== 'string' || !secret) continue
    hidden.add(secret)
    for (const line of secret.split(/\r?\n/)) if (line.trim().length > 8) hidden.add(line.trim())
  }
  for (const secret of [...hidden].sort((a, b) => b.length - a.length)) text = text.split(secret).join('[hidden]')
  return text.replace(/(https?:\/\/)[^\s/@]+@/gi, '$1').slice(0, 600)
}

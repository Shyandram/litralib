// SPDX-License-Identifier: AGPL-3.0-only
// Writer -> library templates, over the Agent's private channel (POST /api/writing/agent: shared sign-in secret,
// loopback only, the account ID from the native user's litralib binding). "templates" is the list (null when the
// library is older or unreachable, so Writer simply offers no templates); "template-zip" is one template's files
// as a zip (at most 50 MB) with its main document and compiler in headers.
export class TemplateError extends Error {
  constructor(status, message) { super(message); this.status = status }
}
export const TEMPLATE_LIMIT_BYTES = 50 * 1024 * 1024
const COMPILERS = new Set(['pdflatex', 'xelatex', 'lualatex', 'latex'])
const ID = /^(kit-[a-z0-9-]{1,40}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/
const unavailable = () => new TemplateError(503, 'LitraLib is unavailable. Try again shortly.')
const gone = () => new TemplateError(404, 'That template is no longer available.')
const text = (value, max) => typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, max) : ''

async function readAll(body, max) {
  const chunks = []; let bytes = 0
  for await (const chunk of body) { bytes += chunk.byteLength; if (bytes > max) return null; chunks.push(Buffer.from(chunk)) }
  return Buffer.concat(chunks, bytes)
}

export function createTemplateLibrary({ origin, secret, fetcher = fetch }) {
  let url; try { url = new URL(origin) } catch { url = null }
  const ready = url && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && url.pathname === '/' && typeof secret === 'string' && /^[a-f0-9]{64}$/i.test(secret)
  const post = (body, timeoutMs) => fetcher(url.origin + '/api/writing/agent', { method: 'POST', headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' }, body: JSON.stringify(body), redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(timeoutMs) })
  return {
    async list(accountId) {
      if (!ready) return null
      try {
        const response = await post({ action: 'templates', accountId }, 10_000)
        if (!response.ok || !response.body) return null
        const raw = await readAll(response.body, 2 * 1024 * 1024)
        const rows = raw && JSON.parse(raw.toString('utf8'))?.data?.templates
        if (!Array.isArray(rows)) return null
        return rows.filter(row => row && ID.test(String(row.id)) && text(row.name, 120)).slice(0, 300).map(row => ({
          id: row.id, kind: row.kind === 'kit' ? 'kit' : 'admin', name: text(row.name, 120), description: text(row.description, 500),
          venue: text(row.venue, 80), version: text(row.version, 40), hidden: row.hidden === true,
          license: row.license && /^https:\/\//.test(String(row.license.url)) ? { name: text(row.license.name, 120), url: String(row.license.url).slice(0, 500) } : null,
        }))
      } catch { return null }
    },
    async zip(accountId, templateId) {
      if (!ID.test(String(templateId))) throw gone()
      if (!ready) throw unavailable()
      let response
      try { response = await post({ action: 'template-zip', accountId, templateId }, 120_000) } catch { throw unavailable() }
      if (response.status === 404) throw gone()
      const type = String(response.headers.get('content-type') || '').split(';')[0].trim()
      if (!response.ok || type !== 'application/zip' || !response.body) throw unavailable()
      let bytes
      try { bytes = await readAll(response.body, TEMPLATE_LIMIT_BYTES) } catch { throw unavailable() }
      if (!bytes) throw new TemplateError(413, 'That template is larger than 50 MB.')
      let main = ''
      try { main = decodeURIComponent(response.headers.get('x-template-main') || '') } catch { main = '' }
      if (main.length > 500 || main.includes('\\') || main.startsWith('/') || main.split('/').includes('..')) main = ''
      const compiler = response.headers.get('x-template-compiler')
      return { bytes, main, compiler: COMPILERS.has(compiler) ? compiler : 'pdflatex' }
    },
  }
}

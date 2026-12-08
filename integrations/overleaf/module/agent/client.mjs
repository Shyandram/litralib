// SPDX-License-Identifier: AGPL-3.0-only
// Writer -> library agent turns (POST /api/writing/agent: shared sign-in secret, loopback only). The account ID always
// comes from the native user's litralib binding, never from the browser. A finished turn returns whole changed files,
// so responses may be several MB (LaTeX backslashes double in JSON); everything else is small.
// `code` is the library's refusal code (WRITER_AGENT_BUSY, PI_WEEKLY_LIMIT, ...) when it sent one, else ''.
export class AgentError extends Error {
  constructor(status, message, code = '') { super(message); this.status = status; this.code = typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,40}$/.test(code) ? code : '' }
}
const unavailable = () => new AgentError(503, 'LitraLib is unavailable. Try again shortly.')
const PASSED = new Set([400, 403, 404, 409, 413, 429, 503])

export function createAgentLibrary({ origin, secret, fetcher = fetch, maxBytes = 12 * 1024 * 1024 }) {
  let url; try { url = new URL(origin) } catch { url = null }
  const ready = url && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && url.pathname === '/' && typeof secret === 'string' && /^[a-f0-9]{64}$/i.test(secret)
  async function request(body, timeoutMs) {
    if (!ready) throw unavailable()
    let response
    try { response = await fetcher(url.origin + '/api/writing/agent', { method: 'POST', headers: { Authorization: 'Bearer ' + secret, Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(body), redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(timeoutMs) }) }
    catch { throw unavailable() }
    if (!response.body) throw unavailable()
    const chunks = []; let bytes = 0
    try {
      for await (const chunk of response.body) { bytes += chunk.byteLength; if (bytes > maxBytes) throw Error('too large'); chunks.push(chunk) }
    } catch { throw unavailable() }
    let parsed
    try { parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, bytes))) } catch { throw unavailable() }
    if (!response.ok) {
      const message = parsed?.error?.message
      // A 500 with a code is the library refusing a start it did not accept (it stores a job only once nothing can fail).
      const refused = PASSED.has(response.status) || (response.status === 500 && typeof parsed?.error?.code === 'string' && parsed.error.code)
      if (refused && typeof message === 'string' && message) throw new AgentError(response.status, message.slice(0, 300), parsed?.error?.code)
      throw unavailable()
    }
    return parsed?.data
  }
  return {
    start: (accountId, input) => request({ action: 'start', accountId, ...input }, 60_000).then(data => data?.job),
    // By job id (a string or { jobId }) or by the request id Writer chose ({ requestId }).
    status: (accountId, ref) => request({ action: 'status', accountId, bibRules: true, ...(typeof ref === 'string' ? { jobId: ref } : { jobId: ref?.jobId, requestId: ref?.requestId }) }, 20_000).then(data => data?.job),
    cancel: (accountId, jobId) => request({ action: 'cancel', accountId, jobId }, 20_000).then(data => data?.job),
    usage: accountId => request({ action: 'usage', accountId }, 10_000),
  }
}

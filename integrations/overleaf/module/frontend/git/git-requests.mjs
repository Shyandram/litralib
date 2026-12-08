// SPDX-License-Identifier: AGPL-3.0-only
// The Git routes (module/git/handlers.mjs) from the browser. Every call sends Overleaf's CSRF token; a refusal comes
// back as an Error carrying the server's own sentence (already free of secrets). The global fetch is called directly
// so Writer's base path is added at build time (public-path-babel.cjs). No imports (a .mjs here resolves only fully
// specified paths): the two plain-text metas are read from the page.
const meta = name => (typeof document === 'undefined' ? null : document.querySelector(`meta[name="${name}"]`)?.getAttribute('content')) ?? null

export const gitEnabled = () => meta('ol-litralibGit') === 'on'
export const POLL_MS = 2000

async function call(path, body) {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET', credentials: 'same-origin', signal: AbortSignal.timeout(60000),
    headers: { Accept: 'application/json', 'X-CSRF-Token': meta('ol-csrfToken'), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw Object.assign(new Error(typeof result.error === 'string' && result.error ? result.error : 'Writer could not reach Git right now. Try again shortly.'), { status: response.status })
  return result
}

// -> { credentials, hosts } (hosts as the server sent it; git-text.mjs cleanHosts reads it).
export const listCredentials = async () => { const result = await call('/litralib/git/credentials'); return { credentials: result.credentials ?? [], hosts: result.hosts } }
// The hosts in use, for New project's menu before any dialog opens: asked once per page and kept (null until known; a
// failed ask is tried again next time). git-text.mjs newProjectWords reads them.
let hosts = null, asking = null
export const cachedHosts = () => hosts
export function loadHosts() {
  if (hosts) return Promise.resolve(hosts)
  asking ??= listCredentials().then(result => { hosts = Array.isArray(result.hosts) ? result.hosts : ['overleaf']; return hosts }, () => null).finally(() => { asking = null })
  return asking
}
export const addCredential = input => call('/litralib/git/credentials', input)
export const removeCredential = id => call('/litralib/git/credentials/delete', { id })
export const startClone = input => call('/litralib/git/clone', input)
export const cloneState = job => call('/litralib/git/clone/' + encodeURIComponent(job))
export const projectStatus = projectId => call(`/project/${projectId}/litralib/git`)
export const projectAction = (projectId, action, input = {}) => call(`/project/${projectId}/litralib/git/${action}`, input)

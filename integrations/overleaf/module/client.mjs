// SPDX-License-Identifier: AGPL-3.0-only
// Fixed administrator-configured origin; no browser-supplied host or URL.
export class LibraryError extends Error {
  constructor(status, message) { super(message); this.status = status }
}
export const paperId = value => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value)
export const citationKey = id => {
  if (!paperId(id)) throw new LibraryError(400, 'Choose a valid library paper.')
  return `ll${id.replaceAll('-', '').toLowerCase()}`
}

export function libraryOrigin(value) {
  let url
  try { url = new URL(value) } catch { throw new LibraryError(503, 'LitraLib has not been configured on this writing server.') }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new LibraryError(503, 'Configure a LitraLib HTTPS origin, or local HTTP for development.')
  }
  return url.origin
}

export function createLibraryClient({ origin, fetcher = fetch }) {
  const base = libraryOrigin(origin)
  async function request(token, route) {
    if (typeof token !== 'string' || !/^llat_[A-Za-z0-9_-]{20,200}$/.test(token)) throw new LibraryError(401, 'Connect with a personal LitraLib token.')
    let response
    try {
      response = await fetcher(`${base}/api/agent/v1/${route}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        redirect: 'error', signal: AbortSignal.timeout(12000),
      })
    } catch { throw new LibraryError(502, 'LitraLib could not be reached. Try again.') }
    if (!response.ok) {
      await response.body?.cancel()
      if ([401, 403].includes(response.status)) throw new LibraryError(response.status, 'The LitraLib token is expired, revoked, or missing the required scope.')
      if (response.status === 404) throw new LibraryError(404, 'This library item is unavailable to your account.')
      throw new LibraryError(502, 'LitraLib could not complete this request. Try again.')
    }
    const chunks = []; let size = 0
    try {
      for await (const chunk of response.body) {
        size += chunk.length
        if (size > 2 * 1024 * 1024) throw new Error('Response too large')
        chunks.push(chunk)
      }
      const result = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (!result || !Object.hasOwn(result, 'data')) throw new Error('Invalid response')
      return result.data
    } catch { throw new LibraryError(502, 'LitraLib returned an unreadable response.') }
  }
  return {
    origin: base,
    whoami: token => request(token, 'whoami'),
    papers: (token, search = '') => request(token, `papers?limit=30&search=${encodeURIComponent(String(search).slice(0, 300))}`),
    paper: (token, id) => { if (!paperId(id)) throw new LibraryError(400, 'Choose a valid paper.'); return request(token, `papers/${id}`) },
    maps: token => request(token, 'maps'),
    map: (token, id) => { if (!paperId(id)) throw new LibraryError(400, 'Choose a valid map.'); return request(token, `maps/${id}`) },
  }
}

// Metadata is plain text, never executable TeX supplied by a paper page.
export function texText(value) {
  const escapes = { '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', '%': '\\%', '&': '\\&', '#': '\\#', '_': '\\_', '$': '\\$', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}' }
  return String(value ?? '').replace(/[\\{}%&#_$~^]/g, char => escapes[char]).replace(/[\r\n\t]+/g, ' ')
}
export function paperBibtex(paper) {
  const fields = { title: paper.title, author: String(paper.authors || '').replace(/\s*;\s*/g, ' and '), year: paper.year, journal: paper.venue, doi: paper.doi }
  return `@article{${citationKey(paper.id)},\n${Object.entries(fields).filter(([, value]) => value).map(([name, value]) => `  ${name} = {${texText(value)}}`).join(',\n')}\n}`
}

export function researchBrief(map, origin) {
  if (!paperId(map?.id)) throw new LibraryError(502, 'LitraLib returned an invalid research map.')
  const lines = [`# ${map.question}`, '', `Source: ${origin}/research.html?id=${map.id}`, `Saved map revision: ${map.revision}`, '', 'These are research notes, not verified manuscript conclusions.', 'This snapshot is not automatically synchronized with LitraLib.', '']
  for (const node of map.canvas?.nodes || []) lines.push(`## ${node.type}: ${node.label}`, '', node.details || '', node.interpretation ? `Interpretation: ${node.interpretation}` : '', '')
  if (map.answer) lines.push('## Working answer', '', map.answer, '')
  for (const finding of map.findings || []) {
    const e = finding.evidence
    if (!e) continue
    lines.push(`## Evidence (${finding.position || 'unresolved'})`, '', `Source state: ${e.state || 'unknown'}`)
    if (e.state === 'current' && e.quote) lines.push('', ...e.quote.split('\n').map(line => `> ${line}`), '', `Source: ${e.source?.title || e.paperId}`, `Field: ${e.field}; source version: ${e.version}`, `Library paper: ${origin}/#paper=${e.paperId}`)
    else lines.push('Quote omitted because the source is restricted, missing, outdated, or unverified.')
    if (finding.note) lines.push('', `Interpretation: ${finding.note}`)
    lines.push('')
  }
  if (map.nextSteps) lines.push('## Next checks', '', map.nextSteps)
  return lines.join('\n')
}

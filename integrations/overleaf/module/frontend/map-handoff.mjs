// SPDX-License-Identifier: AGPL-3.0-only
// "Write from this map" in LitraLib opens /project/<id>?litralib-map=<map>: the LitraLib panel opens and its Maps
// section starts linking with that map chosen. The parameter is removed once handled, so a reload doesn't repeat it.
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
export function pendingMap(search = globalThis.location?.search || '') {
  const value = new URLSearchParams(search).get('litralib-map')
  return value && UUID.test(value) ? value.toLowerCase() : null
}
export function clearPendingMap(target = globalThis) {
  try {
    const url = new URL(target.location.href)
    if (!url.searchParams.has('litralib-map')) return
    url.searchParams.delete('litralib-map')
    target.history.replaceState(target.history.state, '', url.pathname + url.search + url.hash)
  } catch {}
}
// The project page loads the panel and the editor separately, so the outline may not be there yet when the handoff is
// first seen. Ask again until there is a value; a failed attempt counts as not ready. Null when the time runs out.
export async function whenReady(get, { ms = 15000, step = 250, now = () => Date.now(), wait = delay => new Promise(resolve => setTimeout(resolve, delay)) } = {}) {
  for (const end = now() + ms; ; await wait(step)) {
    try { const value = await get(); if (value) return value } catch {}
    if (now() >= end) return null
  }
}

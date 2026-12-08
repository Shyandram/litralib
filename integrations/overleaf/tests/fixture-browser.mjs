// SPDX-License-Identifier: AGPL-3.0-only
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { normalizePublicPath } from '../module/public-path.mjs'
// Signs the fixture editor in the way people do (a library session, then Writer's login hands over to it) and opens a
// fresh blank project, as the pre-sign-in fixture did with project-fixture.json and a saved password session.
// Needs the disposable library18319 (tests/sso-library-fixture.mjs) and Writer18320 (tests/sso-native-runtime.mjs).
export async function writingFixture(runtime) {
  const publicPath = normalizePublicPath(process.env.LITRALIB_WRITING_BASE_PATH)
  const baseUrl = 'http://127.0.0.1:18320' + publicPath
  const fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8'))
  const person = fixture.people.find(candidate => candidate.role === 'editor')
  const { request } = await import('../../../web/node_modules/playwright/index.mjs')
  const api = await request.newContext()
  try {
    assert.equal((await api.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: person.username, password: person.password } })).status(), 200)
    const list = await api.get(baseUrl + 'login')
    assert.equal(new URL(list.url()).pathname, publicPath + 'project', 'library sign-in reaches the project list')
    const csrf = (await list.text()).match(/name="ol-csrfToken" content="([^"]+)"/)[1]
    const created = await api.post(baseUrl + 'project/new', { headers: { 'X-CSRF-Token': csrf }, data: { projectName: 'LitraLib native integration example ' + Date.now() } })
    assert.equal(created.status(), 200)
    const storageState = path.join(runtime, 'sso-browser-state.json')
    await api.storageState({ path: storageState }); await fs.chmod(storageState, 0o600)
    return { url: baseUrl + 'project/' + (await created.json()).project_id, baseUrl, storageState }
  } finally { await api.dispose() }
}
export function auditMount(page, baseUrl) {
  const base = new URL(baseUrl), escaped = [], sockets = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (['http:', 'https:'].includes(url.protocol) && url.origin === base.origin && !url.pathname.startsWith(base.pathname)) escaped.push(url.pathname)
  })
  page.on('websocket', socket => {
    const url = new URL(socket.url())
    if (url.host === base.host) {
      if (!url.pathname.startsWith(base.pathname)) escaped.push(url.pathname)
      sockets.push(url.pathname)
    }
  })
  return { assertScoped: () => assert.deepEqual(escaped, [], 'Native browser requests must stay under Writer'), sockets }
}

// Open one of the tools that live in the Review place of the Lattice shell (the stock shell keeps them in the editor
// toolbar): 'checklist', 'bibliography' or 'outline'. Shows the Review place first when it is not showing.
export async function openReviewTool(page, tool) {
  const [row, toolbar] = { checklist: ['Open checklist', 'Submission checklist'], bibliography: ['Check bibliography', 'Check bibliography'], outline: ['Open outline', 'Whole-paper outline'] }[tool]
  const stock = page.locator('.ol-cm-toolbar').getByRole('button', { name: toolbar, exact: true })
  if (await stock.count()) return stock.first().click()
  const button = page.getByRole('region', { name: 'Review checks' }).getByRole('button', { name: row, exact: true })
  if (!(await button.isVisible())) {
    const tab = page.getByRole('tab', { name: 'Review', exact: true })
    if (!(await tab.isVisible())) await page.getByRole('navigation', { name: 'Writer view' }).getByRole('button', { name: 'Paper', exact: true }).click()
    await tab.click()
  }
  await button.click()
}

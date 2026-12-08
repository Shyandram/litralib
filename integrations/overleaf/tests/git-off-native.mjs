// The Git switch on the actual native18320 fixture: start Writer with LITRALIB_WRITING_GIT=off (native.mjs passes it
// through) and Git is gone: no "From Git..." or "Import from Overleaf..." in New project, no Git button in the editor, and every Git route answers
// 404 (posts carry the CSRF token, so the 404 is the missing route, not a CSRF refusal). Synthetic project only.
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { auditMount } from './fixture-browser.mjs'
const runtime = await fs.realpath(process.argv[2]), fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/'
assert.equal(fixture.origin, 'http://127.0.0.1:18319')
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
const step = message => console.log('· ' + message)
let context, audit, projectId, csrf
try {
  const pro = fixture.people.find(person => person.role === 'editor-pro')
  context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: pro.username, password: pro.password } })).status(), 200)
  const page = await context.newPage(), errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(20000)
  audit = auditMount(page, base)
  await page.goto(base + 'login'); await page.waitForURL(base + 'project', { timeout: 20000 })
  csrf = await page.locator('meta[name="ol-csrfToken"]').getAttribute('content')
  assert.equal(await page.locator('meta[name="ol-litralibGit"]').getAttribute('content'), 'off', 'Writer was started with LITRALIB_WRITING_GIT=off')

  await page.getByRole('button', { name: 'New project' }).first().click()
  await page.getByRole('menuitem', { name: 'From a template…' }).waitFor()
  assert.equal(await page.getByRole('menuitem', { name: 'From Git...' }).count(), 0, 'no From Git... entry')
  assert.equal(await page.getByRole('menuitem', { name: 'Import from Overleaf...' }).count(), 0, 'no Import from Overleaf... entry')
  await page.keyboard.press('Escape')
  step('New project: From a template… only, no From Git... or Import from Overleaf...')

  projectId = (await (await context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': csrf }, data: { projectName: 'Git off fixture', template: 'example' } })).json()).project_id
  assert.match(projectId, /^[0-9a-f]{24}$/)
  await page.goto(base + 'project/' + projectId)
  await page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  assert.equal(await page.locator('meta[name="ol-litralibGit"]').getAttribute('content'), 'off')
  const titlebar = page.getByRole('navigation', { name: 'Paper actions' })
  await titlebar.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menu', { name: 'More' }).getByRole('menuitem', { name: 'History', exact: true }).waitFor()
  assert.equal(await page.getByRole('menu', { name: 'More' }).getByRole('menuitem', { name: 'Git', exact: true }).count(), 0, 'no Git in More')
  assert.equal(await titlebar.getByRole('button', { name: 'Git', exact: true }).count(), 0, 'no Git button')
  await page.keyboard.press('Escape')
  step('the editor: no Git button in the titlebar')

  const headers = { 'X-CSRF-Token': csrf }
  const answers = {
    'GET litralib/git/credentials': await context.request.get(base + 'litralib/git/credentials', { maxRedirects: 0 }),
    'POST litralib/git/credentials': await context.request.post(base + 'litralib/git/credentials', { headers, data: { kind: 'overleaf', label: 'x', secret: 'abcdefghijklmnopqrstuvwxyz' }, maxRedirects: 0 }),
    'POST litralib/git/credentials/delete': await context.request.post(base + 'litralib/git/credentials/delete', { headers, data: { id: '00000000-0000-4000-8000-000000000000' }, maxRedirects: 0 }),
    'POST litralib/git/clone': await context.request.post(base + 'litralib/git/clone', { headers, data: { remote: 'git@github.com:o/n.git' }, maxRedirects: 0 }),
    'GET litralib/git/clone/:job': await context.request.get(base + 'litralib/git/clone/' + '0'.repeat(32), { maxRedirects: 0 }),
    'GET project/:id/litralib/git': await context.request.get(base + 'project/' + projectId + '/litralib/git', { maxRedirects: 0 }),
  }
  for (const action of ['connect', 'disconnect', 'pull', 'push']) answers['POST project/:id/litralib/git/' + action] = await context.request.post(base + 'project/' + projectId + '/litralib/git/' + action, { headers, data: {}, maxRedirects: 0 })
  for (const [route, response] of Object.entries(answers)) assert.equal(response.status(), 404, route + ' answers 404')
  step(`every Git route answers 404 (${Object.keys(answers).length} routes)`)

  assert.deepEqual(errors, [])
  console.log('\nGIT OFF NATIVE PASSED')
} finally {
  if (projectId) await context?.request.delete(base + 'project/' + projectId, { headers: { 'X-CSRF-Token': csrf } }).catch(() => {})
  await context?.close().catch(() => {}); await browser.close()
}
audit?.assertScoped()

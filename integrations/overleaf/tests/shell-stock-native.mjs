// The back-out switch on the actual native18320 fixture: start Writer with LITRALIB_WRITING_SHELL=stock (the runner
// passes it through native.mjs) and Overleaf's own layout returns: rail, no Lattice window, LitraLib still in the rail
// with a drawn icon. Synthetic project only.
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { auditMount } from './fixture-browser.mjs'
const runtime = await fs.realpath(process.argv[2]), fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/'
assert.equal(fixture.origin, 'http://127.0.0.1:18319')
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
let context, audit
try {
  const editor = fixture.people.find(person => person.role === 'editor')
  context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: editor.username, password: editor.password } })).status(), 200)
  const page = await context.newPage(), errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(20000)
  audit = auditMount(page, base)
  await page.goto(base + 'login'); await page.waitForURL(base + 'project', { timeout: 20000 })
  const csrf = await page.locator('meta[name="ol-csrfToken"]').getAttribute('content')
  const projectId = (await (await context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': csrf }, data: { projectName: 'Stock layout fixture', template: 'example' } })).json()).project_id
  await page.goto(base + 'project/' + projectId)
  await page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  // Release 5's short toolbar is the Writer shell's only: the stock toolbar keeps Insert link in its row.
  await page.getByRole('toolbar', { name: 'Editor tools' }).locator('.ol-toolbar-layout-left').getByRole('button', { name: 'Insert link', exact: true }).filter({ visible: true }).waitFor()
  // The slash menu is the Writer shell's only, too.
  await page.locator('.cm-line').last().click(); await page.keyboard.press('End'); await page.keyboard.press('Enter'); await page.keyboard.type('/')
  await page.waitForTimeout(300)
  assert.equal(await page.getByRole('listbox', { name: 'Insert' }).count(), 0, 'no slash menu in the stock shell')
  assert.equal(await page.locator('meta[name="ol-litralibShell"]').getAttribute('content'), 'stock')
  assert.equal(await page.locator('[data-litralib-shell]').count(), 0, 'no Lattice window')
  await page.locator('.ide-rail').waitFor()
  // The phone pane mark (set on html at phone width in either shell) does not hide Overleaf's Add comment tooltip here.
  const tooltip = await page.evaluate(() => {
    const root = document.documentElement, had = root.dataset.litralibPane, probe = document.createElement('div')
    root.dataset.litralibPane = 'editor'; probe.className = 'review-tooltip-menu-container'; document.body.append(probe)
    const display = getComputedStyle(probe).display
    probe.remove(); if (had === undefined) delete root.dataset.litralibPane; else root.dataset.litralibPane = had
    return display
  })
  assert.notEqual(tooltip, 'none', 'the stock shell keeps the Add comment tooltip')
  const tab = page.getByRole('tab', { name: 'LitraLib', exact: true })
  const icon = await tab.locator('.material-symbols').boundingBox()
  assert.ok(icon && icon.width <= 32, 'LitraLib rail icon is drawn as a glyph, not its name: ' + JSON.stringify(icon))
  await tab.click()
  await page.getByRole('region', { name: 'Library references' }).waitFor()
  // The stock shell keeps all five tools in the editor toolbar, and the library panel keeps the Argument section.
  for (const name of ['Submission checklist', 'Highlights', 'Whole-paper outline', 'Source reference', 'Check bibliography']) await page.locator('.ol-cm-toolbar').getByRole('button', { name, exact: true }).first().waitFor({ state: 'attached' })
  assert.equal(await page.getByRole('region', { name: 'How Writer works' }).count(), 0, 'no welcome card in the stock shell')
  await page.screenshot({ path: path.join(runtime, 'writing-shell-stock.png') })
  assert.deepEqual(errors, [])
  console.log('· stock layout: Overleaf rail and panels, LitraLib in the rail with its icon')
  console.log('\nSHELL STOCK NATIVE PASSED')
} finally { await context?.close().catch(() => {}); await browser.close() }
audit?.assertScoped()

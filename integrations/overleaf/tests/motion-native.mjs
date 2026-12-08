// Writer's motion, on the actual native18320 fixture (shell/motion.mjs, shell/motion.scss): the panels column slides
// away to its side and back; the More menu drops in under its button and lifts away; Overleaf's dropdowns (the
// menu bar, the project list) drop in; the leaving copy is inert, has no ids and is gone soon after. With reduced
// motion nothing moves. Every animation the page starts is recorded, so the check does not depend on timing.
// Synthetic project only.
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
const runtime = await fs.realpath(process.argv[2]), fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/'
assert.equal(fixture.origin, 'http://127.0.0.1:18319')
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
const record = () => {
  window.__motion = []
  const animate = Element.prototype.animate
  Element.prototype.animate = function (frames, options) {
    const list = Array.isArray(frames) ? frames : []
    const at = frame => frame?.translate ?? frame?.scale ?? frame?.transform ?? ''
    window.__motion.push({ id: this.dataset?.panelId || '', cls: String(this.className || ''), from: at(list[0]), to: at(list.at(-1)), ghost: this.classList.contains('motion-ghost') })
    return animate.call(this, frames, options)
  }
}
let projectId = ''
try {
  const editor = fixture.people.find(person => person.role === 'editor')
  for (const motion of ['no-preference', 'reduce']) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: motion })
    assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: editor.username, password: editor.password } })).status(), 200)
    await context.addInitScript(record)
    const page = await context.newPage(), errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.setDefaultTimeout(20000)
    const moves = async (settle = 80) => { await page.waitForTimeout(settle); return page.evaluate(() => window.__motion.splice(0)) }
    const still = async label => { const seen = await moves(); assert.deepEqual(seen, [], `${label}: nothing moves with reduced motion`) }

    await page.goto(base + 'login'); await page.waitForURL(base + 'project', { timeout: 20000 })
    await page.getByRole('button', { name: 'New project' }).first().waitFor()
    // Project list: the New project dropdown drops in.
    await moves()
    await page.getByRole('button', { name: 'New project' }).first().click()
    await page.locator('.dropdown-menu.show').first().waitFor()
    if (motion === 'reduce') await still('project list dropdown')
    else { const seen = await moves(); assert.ok(seen.some(item => /dropdown-menu/.test(item.cls) && item.from === '0 -6px'), `project list dropdown drops in ${JSON.stringify(seen)}`) }
    await page.keyboard.press('Escape')

    if (!projectId) {
      const csrf = await page.locator('meta[name="ol-csrfToken"]').getAttribute('content')
      projectId = (await (await context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': csrf }, data: { projectName: 'Motion fixture', template: 'example' } })).json()).project_id
    }
    await page.goto(base + 'project/' + projectId)
    await page.locator('.cm-content[contenteditable="true"]').first().waitFor()
    await page.locator('[data-panel-id="litralib-shell-left"]').waitFor()
    await page.waitForTimeout(500)
    await moves()

    // The panels column slides away to its side (left by default) and back.
    await page.locator('.lt-panels-toggle').click()
    await page.locator('[data-panel-id="litralib-shell-left"]').waitFor({ state: 'detached' })
    if (motion === 'reduce') await still('panels hide')
    else {
      const seen = await moves()
      assert.ok(seen.some(item => item.ghost && item.to === '-100% 0'), `panels slide out to the left ${JSON.stringify(seen)}`)
      const ghost = await page.evaluate(() => { const node = document.querySelector('.motion-ghost'); return node && { inert: node.inert, hidden: node.getAttribute('aria-hidden'), ids: node.querySelectorAll('[id]').length } })
      if (ghost) assert.deepEqual(ghost, { inert: true, hidden: 'true', ids: 0 })
      await page.waitForFunction(() => !document.querySelector('.motion-ghost'), null, { timeout: 3000 })
    }
    await page.locator('.lt-panels-toggle').click()
    await page.locator('[data-panel-id="litralib-shell-left"]').waitFor()
    if (motion === 'reduce') await still('panels show')
    else { const seen = await moves(); assert.ok(seen.some(item => item.id === 'litralib-shell-left' && item.from === '-100% 0'), `panels slide in from the left ${JSON.stringify(seen)}`) }

    // More drops in under its button and lifts away when closed.
    await page.getByRole('button', { name: 'More', exact: true }).first().click()
    await page.getByRole('menu', { name: 'More' }).waitFor()
    if (motion === 'reduce') await still('More opens')
    else { const seen = await moves(); assert.ok(seen.some(item => /lt-menu/.test(item.cls) && item.from === '0 -6px'), `More drops in ${JSON.stringify(seen)}`) }
    await page.keyboard.press('Escape')
    await page.getByRole('menu', { name: 'More' }).waitFor({ state: 'detached' })
    // The leaving copy is invisible to the page: no second menu for selectors to find, and it is inert and hidden.
    assert.equal(await page.evaluate(() => document.querySelectorAll('.lt-menu').length), 0, 'the copy is not part of the page')
    if (motion === 'reduce') await still('More closes')
    else {
      assert.equal(await page.evaluate(() => { const node = document.querySelector('.motion-ghost'); return Boolean(node?.inert && node.getAttribute('aria-hidden') === 'true') }), true, 'an inert, hidden copy plays the exit')
      const seen = await moves(); assert.ok(seen.some(item => item.ghost && item.to === '0 -6px'), `More lifts away ${JSON.stringify(seen)}`)
    }

    // Overleaf's menu bar dropdowns drop in too.
    await page.locator('.lt-menubar').getByRole('button', { name: 'File', exact: true }).first().click()
    await page.locator('.dropdown-menu.show').first().waitFor()
    if (motion === 'reduce') await still('File menu')
    else { const seen = await moves(); assert.ok(seen.some(item => /dropdown-menu/.test(item.cls) && item.from === '0 -6px'), `File menu drops in ${JSON.stringify(seen)}`) }
    await page.keyboard.press('Escape')
    assert.deepEqual(errors, [])
    console.log(`${motion}: ok`)
    await context.close()
  }
  console.log('MOTION NATIVE PASSED')
} finally {
  await browser.close()
}

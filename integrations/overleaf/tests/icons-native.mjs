// One icon set, on the actual native18320 fixture: in the editor (Lattice window), its menus and dialogs, and the
// project list, Overleaf's stock font icons are drawn as Phosphor glyphs in the same box; the browser-tab icons are
// LitraLib's, and the compile-status tab icon still follows a compile. Synthetic project only.
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { auditMount } from './fixture-browser.mjs'
const here = path.dirname(fileURLToPath(import.meta.url))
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
  // Font icons still on screen (by name), and how many glyphs replaced one.
  const icons = () => page.evaluate(() => ({
    stock: [...document.querySelectorAll('.material-symbols:not(.lt-stock-glyph)')].filter(el => el.getClientRects().length).map(el => el.textContent.trim()),
    drawn: [...document.querySelectorAll('.material-symbols.lt-stock-glyph > svg')].filter(el => el.getClientRects().length).length,
  }))
  const covered = [], left = []
  const surface = async (name, least = 1) => {
    const { stock, drawn } = await icons()
    left.push(...stock.map(icon => name + ': ' + icon))
    assert.ok(drawn >= least, `${name}: ${drawn} glyphs drawn, expected at least ${least}`)
    covered.push(`${name} (${drawn})`)
  }

  await page.goto(base + 'login'); await page.waitForURL(base + 'project', { timeout: 20000 })
  // Browser-tab icons: LitraLib's files, served under the Writer path.
  const links = await page.evaluate(() => [...document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"], link[rel="mask-icon"]')].map(link => link.href))
  assert.equal(links.length, 5)
  for (const href of links) {
    const name = href.split('/').pop(), response = await context.request.get(href)
    assert.equal(response.status(), 200, href)
    assert.ok((await response.body()).equals(await fs.readFile(path.join(here, '../brand', name))), name + ' is the LitraLib file')
  }
  await page.getByRole('button', { name: 'New project' }).first().waitFor()
  await surface('project list')

  const csrf = await page.locator('meta[name="ol-csrfToken"]').getAttribute('content')
  const projectId = (await (await context.request.post(base + 'project/new', { headers: { 'X-CSRF-Token': csrf }, data: { projectName: 'Icons fixture', template: 'example' } })).json()).project_id
  await page.goto(base + 'project/' + projectId)
  await page.locator('.cm-content[contenteditable="true"]').first().waitFor()
  await page.locator('[data-litralib-shell]').waitFor()
  await page.locator('.material-symbols.lt-stock-glyph > svg').first().waitFor()
  await surface('editor', 15)
  // The example project (what New project, Example project creates) is Writer's: no Overleaf in its text.
  const example = await page.evaluate(() => document.querySelector('.cm-content').cmView.view.state.doc.toString())
  assert.doesNotMatch(example, /Overleaf/i, 'the example project names Overleaf')
  assert.match(example, /We hope you find Writer useful!/)
  // The browser manifest is Writer's, under the Writer path, with the LitraLib mark.
  const manifestHref = await page.locator('link[rel="manifest"]').getAttribute('href')
  const manifestUrl = new URL(manifestHref, page.url())
  assert.ok(manifestUrl.pathname.startsWith('/writer/'), manifestUrl.pathname)
  const manifestResponse = await context.request.get(manifestUrl.href); assert.equal(manifestResponse.status(), 200)
  const manifestText = await manifestResponse.text(), manifest = JSON.parse(manifestText)
  assert.equal(manifest.name, 'LitraLib Writer'); assert.doesNotMatch(manifestText, /overleaf/i)
  for (const icon of manifest.icons) {
    const response = await context.request.get(new URL(icon.src, manifestUrl).href); assert.equal(response.status(), 200, icon.src)
    assert.ok((await response.body()).equals(await fs.readFile(path.join(here, '../brand', icon.src.split('/').pop()))), icon.src + ' is the LitraLib file')
  }
  // A swapped glyph fills the box of the font icon: square, and the size Overleaf's own rule gives it.
  const box = await page.locator('.ol-cm-toolbar .material-symbols.lt-stock-glyph').first().evaluate(el => { const span = el.getBoundingClientRect(), svg = el.firstElementChild.getBoundingClientRect(); return { w: span.width, h: span.height, sw: svg.width, sh: svg.height, size: parseFloat(getComputedStyle(el).fontSize) } })
  assert.ok(Math.abs(box.w - box.size) < 1 && Math.abs(box.h - box.size) < 1 && Math.abs(box.sw - box.size) < 1 && Math.abs(box.sh - box.size) < 1, JSON.stringify(box))

  // Overleaf's own rules still shape the icon as they shaped the font glyph: padding adds to the box, and the box stands one
  // line high with the glyph centred (its rail, menus and review panel rely on both).
  const shaped = await page.locator('.ol-cm-toolbar .material-symbols.lt-stock-glyph').first().evaluate(el => {
    const before = el.getAttribute('style'); el.style.lineHeight = '32px'; el.style.padding = '4px'
    const span = el.getBoundingClientRect(), svg = el.firstElementChild.getBoundingClientRect(), size = parseFloat(getComputedStyle(el).fontSize)
    const out = { w: span.width - size, h: span.height, offset: (svg.top + svg.bottom - span.top - span.bottom) / 2, sh: svg.height - size }
    if (before === null) el.removeAttribute('style'); else el.setAttribute('style', before)
    return out
  })
  assert.ok(Math.abs(shaped.w - 8) < 1 && Math.abs(shaped.h - 40) < 1 && Math.abs(shaped.offset) < 1 && Math.abs(shaped.sh) < 1, JSON.stringify(shaped))
  // The compile-status tab icon is LitraLib's too, with its status dot.
  await page.waitForFunction(() => document.querySelector('link[data-compile-status]')?.href.endsWith('favicon-compiled.svg'), null, { timeout: 120000 })
  const status = await (await context.request.get(await page.locator('link[data-compile-status]').evaluate(link => link.href))).text()
  assert.match(status, /aria-label="LitraLib Writer"/); assert.match(status, /fill="#2e7d32" data-status/)

  // Menus and a dialog.
  await page.locator('.cm-content').first().click({ button: 'right' }).catch(() => {})
  await page.keyboard.press('Escape')
  await page.getByRole('treeitem', { name: 'main.tex' }).first().click({ button: 'right' })
  await page.getByRole('menu').first().waitFor()
  await surface('file menu', 15)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Share', exact: true }).first().click()
  await page.getByRole('dialog').first().waitFor()
  await surface('share dialog', 15)
  await page.screenshot({ path: path.join(runtime, 'writing-icons.png') })
  await page.keyboard.press('Escape')

  // No Overleaf mark or name in the interface: the editor, its loading screen and empty panes, the project list (with a
  // project, the side navigation's logo) and the account pages; the AGPL source stays one link away.
  const marks = () => page.evaluate(() => {
    const shown = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
    const found = []
    // Text of the interface; a project's own LaTeX (the editor's lines, the PDF) is the writer's, not ours.
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement
      if (/overleaf/i.test(node.textContent) && el && shown(el) && !el.closest('.cm-content, .pdf-viewer, .pdfjs-viewer-inner, .lt-agent-turns')) found.push('text: ' + node.textContent.trim().slice(0, 80))
    }
    for (const el of document.querySelectorAll('[alt], [aria-label], [title]')) for (const name of ['alt', 'aria-label', 'title']) if (/overleaf/i.test(el.getAttribute(name) ?? '') && shown(el)) found.push(name + ': ' + el.getAttribute(name))
    const images = [...document.querySelectorAll('img')].filter(shown).map(img => img.currentSrc || img.src)
    const style = getComputedStyle(document.documentElement)
    for (const name of ['--loading-screen-ol-logo-empty-url', '--loading-screen-ol-logo-full-url']) { const url = style.getPropertyValue(name).match(/url\(["']?([^"')]+)/)?.[1]; if (url) images.push(new URL(url, location.href).href) }
    return { found, images }
  })
  const noMarks = async name => {
    const { found, images } = await marks()
    assert.deepEqual(found, [], name + ': Overleaf in the interface')
    for (const src of images) {
      if (!/ol-brand|overleaf|\.svg/i.test(src)) continue
      const body = src.startsWith('data:') ? decodeURIComponent(src.split(',')[1] ?? '') : await (await context.request.get(src)).text()
      if (/<svg/.test(body)) assert.match(body, /aria-label="LitraLib Writer"/, name + ': ' + src.slice(0, 120) + ' is a LitraLib mark')
    }
    return images.length
  }
  await noMarks('editor')
  // Settings says Writer: the PDF viewer choice, and the editor themes by label (stored values unchanged).
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('dialog').first(); await settings.waitFor(); await page.waitForTimeout(300)
  const options = await settings.evaluate(dialog => [...dialog.querySelectorAll('option')].map(option => [option.closest('select').id, option.value, option.textContent.trim()]))
  assert.deepEqual(options.filter(([, , text]) => /overleaf/i.test(text)), [], 'no Overleaf in Settings')
  assert.ok(options.some(([id, value, text]) => id === 'pdfViewer' && value === 'pdfjs' && text === 'Writer'), 'the PDF viewer offers Writer')
  assert.ok(options.some(([, value, text]) => value === 'overleaf' && text === 'classic light'), 'overleaf theme reads classic light')
  assert.ok(options.some(([, value, text]) => value === 'overleaf_dark' && text === 'writer dark'), 'overleaf_dark reads writer dark')
  assert.deepEqual((await marks()).found, [], 'Settings: Overleaf in the interface')
  await page.keyboard.press('Escape'); await settings.waitFor({ state: 'hidden' })
  for (const name of ['overleaf-o.svg', 'overleaf-o-grey.svg', 'overleaf-o-white.svg', 'overleaf-o-dark.svg']) {
    const response = await context.request.get(base + 'img/ol-brand/' + name)
    if (response.status() === 200) assert.match(await response.text(), /aria-label="LitraLib Writer"/, name + ' is the LitraLib mark')
  }
  await page.goto(base + 'project'); await page.getByRole('button', { name: 'New project' }).first().waitFor(); await page.waitForTimeout(500)
  assert.ok(await noMarks('project list') >= 1, 'the project list shows a logo, and it is LitraLib\'s')
  assert.equal(await page.getByText('Powered by Overleaf').count(), 0)
  await page.getByRole('link', { name: 'Source code (AGPL)' }).first().waitFor({ state: 'attached' })
  await page.goto(base + 'user/settings'); await page.waitForTimeout(800)
  await noMarks('account settings')
  console.log('· no Overleaf mark or name in the editor, the project list or the account settings')

  // Writer's own loading screen for each transition (docs/superpowers/specs/2026-11-21-writer-own-transitions-design.md):
  // the mark whole and still, a progress bar with its value, the interface font, Lattice's colours; none of
  // Overleaf's logo-fill animation, serif label or blinking dots. First the screen the server draws (scripts held back).
  const held = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  try {
    await held.addCookies(await context.cookies())
    const loading = await held.newPage()
    const screen = () => loading.evaluate(() => {
      const root = document.querySelector('.loading-screen'), mark = root?.querySelector('.lt-loading-mark'), bar = root?.querySelector('.lt-loading-bar'), label = root?.querySelector('.lt-loading-label')
      const box = mark?.getBoundingClientRect()
      return {
        fill: !!root?.querySelector('.loading-screen-brand, .loading-screen-ellip'), mark: box ? [Math.round(box.width), Math.round(box.height)] : null,
        image: mark ? getComputedStyle(mark).backgroundImage : '', role: bar?.getAttribute('role'), value: Number(bar?.getAttribute('aria-valuenow')),
        width: bar?.firstElementChild?.style.width, font: label ? getComputedStyle(label).fontFamily : '', background: root ? getComputedStyle(root).backgroundColor : '',
      }
    })
    await loading.route('**/js/pages/ide*', route => route.abort())
    await loading.goto(base + 'project/' + projectId, { waitUntil: 'domcontentloaded' })
    await loading.locator('.loading-screen').waitFor()
    const drawn = await screen()
    assert.equal(drawn.fill, false, 'no Overleaf fill animation or blinking dots')
    assert.deepEqual(drawn.mark, [56, 56], 'the LitraLib mark, whole')
    assert.match(drawn.image, /url\(/); assert.doesNotMatch(drawn.image, /overleaf|ol-brand/i)
    assert.equal(drawn.role, 'progressbar'); assert.equal(drawn.value, 20); assert.equal(drawn.width, '20%')
    assert.match(drawn.font, /^Inter/, 'the interface font, not Overleaf\'s serif')
    assert.equal(drawn.background, 'rgb(247, 247, 246)', 'Lattice window colour')
    // Before any script runs, a dark page is Lattice's dark, not Overleaf's navy: chosen dark, and System on a dark device.
    const dark = async (theme, scheme) => { await loading.emulateMedia({ colorScheme: scheme }); return loading.evaluate(theme => { const root = document.querySelector('.loading-screen'); root.className = 'loading-screen loading-screen-init-' + theme; const label = root.querySelector('.lt-loading-label'); return [getComputedStyle(root).backgroundColor, getComputedStyle(label).color] }, theme) }
    assert.deepEqual(await dark('dark', 'light'), ['rgb(23, 23, 24)', 'rgb(160, 160, 167)'])
    assert.deepEqual(await dark('system', 'dark'), ['rgb(23, 23, 24)', 'rgb(160, 160, 167)'])
    assert.deepEqual(await dark('system', 'light'), ['rgb(247, 247, 246)', 'rgb(95, 95, 100)'])
    await loading.screenshot({ path: path.join(runtime, 'writing-loading.png') })
    // Then the screen the editor draws while it connects (the real-time connection held back).
    await loading.unrouteAll(); await loading.emulateMedia({ colorScheme: 'light' })
    // Only the connection itself is held (its requests carry EIO=); the socket.io client script still loads.
    await loading.route(url => url.pathname.includes('/socket.io/') && url.searchParams.has('EIO'), () => {})
    await loading.goto(base + 'project/' + projectId, { waitUntil: 'domcontentloaded' })
    // Checked together, while the editor is still connecting (a held connection later turns into the error screen).
    await loading.waitForFunction(() => { const bar = document.querySelector('.loading-screen .lt-loading-bar'); return bar && bar.getAttribute('aria-valuenow') !== '20' && document.querySelector('.loading-screen .lt-loading-label > [aria-hidden="true"]')?.textContent === '…' }, null, { timeout: 30000 })
    const live = await screen()
    assert.equal(live.fill, false); assert.deepEqual(live.mark, [56, 56]); assert.equal(live.role, 'progressbar')
    assert.ok(live.value > 20 && live.value < 100, 'the editor\'s progress: ' + live.value); assert.equal(live.width, live.value + '%')
    // When the connection fails, the error replaces the progress: no bar is left announcing progress.
    await loading.unrouteAll(); await loading.route('**/socket.io/**', route => route.abort())
    await loading.goto(base + 'project/' + projectId, { waitUntil: 'domcontentloaded' })
    await loading.locator('.loading-screen .loading-screen-error').waitFor({ timeout: 60000 })
    assert.equal(await loading.locator('.loading-screen [role="progressbar"]').count(), 0)
    assert.deepEqual(await loading.locator('.loading-screen .lt-loading-mark').boundingBox().then(box => [box.width, box.height]), [56, 56])
    // The project list's loading screen (no prefetched list, its request held) is Writer's and centred in the window.
    await loading.unrouteAll()
    await loading.route(base + 'project', async route => { const response = await route.fetch(); route.fulfill({ response, body: (await response.text()).replace(/<meta name="ol-prefetchedProjectsBlob"[^>]*>/, '') }) })
    await loading.route('**/api/project', () => {})
    await loading.goto(base + 'project', { waitUntil: 'domcontentloaded' })
    await loading.locator('.loading-screen .lt-loading-mark').waitFor()
    const list = await loading.evaluate(() => { const box = document.querySelector('.lt-loading-mark').getBoundingClientRect(); return { x: box.left + box.width / 2 - innerWidth / 2, y: box.top + box.height / 2 - innerHeight / 2, fill: !!document.querySelector('.loading-screen-brand, .loading-screen-ellip') } })
    assert.equal(list.fill, false); assert.ok(Math.abs(list.x) < 2 && Math.abs(list.y) < 80, 'the project list loader is centred: ' + JSON.stringify(list))
    // The first paint of a page for a dark choice (or System on a dark device) is Lattice's dark, not Overleaf's navy.
    const firstPaint = async (theme, scheme) => { await loading.emulateMedia({ colorScheme: scheme }); return loading.evaluate(theme => { document.body.setAttribute('data-initial-theme', theme); const colour = getComputedStyle(document.body).backgroundColor; document.body.removeAttribute('data-initial-theme'); return colour }, theme) }
    assert.equal(await firstPaint('dark', 'light'), 'rgb(23, 23, 24)')
    assert.equal(await firstPaint('system', 'dark'), 'rgb(23, 23, 24)')
    await loading.emulateMedia({ colorScheme: 'light' })
  } finally { await held.close() }
  // A share link's "Join project" screen (the grant held in flight) is Writer's too.
  assert.equal((await context.request.post(base + `project/${projectId}/settings/admin`, { headers: { 'X-CSRF-Token': csrf }, data: { publicAccessLevel: 'tokenBased' } })).status(), 204)
  const tokens = await (await context.request.get(base + `project/${projectId}/tokens`)).json()
  const guest = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  try {
    const other = fixture.people.find(person => person.role === 'editor-pro')
    assert.equal((await guest.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: other.username, password: other.password } })).status(), 200)
    const join = await guest.newPage(); join.setDefaultTimeout(20000)
    await join.goto(base + 'login'); await join.waitForURL(base + 'project')
    await join.route('**/grant', () => {})
    await join.goto(base + 'read/' + tokens.readOnly)
    const confirm = join.getByRole('button', { name: /join project/i })
    await Promise.race([join.locator('.loading-screen').first().waitFor(), confirm.first().waitFor()])
    if (await confirm.count()) await confirm.first().click()
    await join.locator('.loading-screen').first().waitFor()
    const joining = await join.evaluate(() => ({ fill: !!document.querySelector('.loading-screen-brand, .loading-screen-ellip, h3.loading-screen-label'), mark: !!document.querySelector('.loading-screen .lt-loading-mark'), bar: document.querySelector('.loading-screen .lt-loading-bar')?.getAttribute('role'), label: document.querySelector('.loading-screen .lt-loading-label')?.textContent.trim() }))
    assert.match(joining.label, /^Join project…$/i)
    assert.deepEqual({ ...joining, label: undefined }, { fill: false, mark: true, bar: 'progressbar', label: undefined })
  } finally { await guest.close() }
  console.log('· every transition is Writer\'s loading screen: mark, progress bar, interface font, Lattice colours')

  assert.deepEqual(left, [], 'stock font icons left')
  assert.deepEqual(errors, [])
  console.log('· stock icons drawn as glyphs: ' + covered.join(', '))
  console.log('· browser-tab icons are LitraLib files, compile status kept')
  console.log('\nICONS NATIVE PASSED')
} finally { await context?.close().catch(() => {}); await browser.close() }
audit?.assertScoped()

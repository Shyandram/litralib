// Import from Overleaf from the library's Writing page, end to end, on the actual native18320 fixture + disposable
// library18319 (synthetic data only; nothing contacts git.overleaf.com and the Overleaf token is made up here). The
// fixture cannot reach Overleaf, so the import itself is of a local bare repository made here under the Git test root
// (<runtime>/git-test-root: Writer allows the file:// transport there, and the fixture library passes such an address
// on, sso-library-fixture.mjs writerGitTestRoot). The Writing page's own form accepts only Overleaf forms, so the page
// is driven for everything it does (Start from > Import from Overleaf, Add a token, a pasted Overleaf clone line filling
// in the name and branch) and the import is started with the page's own API calls. An Editor Pro, signed in to Writer:
// - adds a made-up token on the page: it is listed there and in Writer's own Git access, and is in no page markup and no
//   response afterwards;
// - imports the repository: the project opens in Writer with its files in their folders (the symbolic link listed as not
//   brought in), and Writer's Git dialog shows it linked, "Last synced … (clone)";
// - the same requestId again is the same import (one project);
// - with ?paper=<id>, the paper is in the new project's references.bib, once however often the state is asked.
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
const runtime = await fs.realpath(process.argv[2]), fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/', updater = 'http://127.0.0.1:18323'
assert.equal(fixture.origin, 'http://127.0.0.1:18319')
const testRoot = path.join(runtime, 'git-test-root')
assert.ok((await fs.stat(testRoot)).isDirectory(), 'the fixture runtime made the Git test root (sso-native-runtime.mjs)')
const tone = fixture.papers.find(paper => /Tone/.test(paper.title))
assert.ok(tone, 'the fixture has the Tone paper')
const require = createRequire(import.meta.url), source = await fs.realpath(new URL('../../../../overleaf-writing-upstream/', import.meta.url)); require(path.join(source, '.pnp.cjs')).setup()
const { MongoClient, ObjectId } = createRequire(path.join(source, 'services/web/package.json'))('mongodb-legacy'), mongo = new MongoClient('mongodb://127.0.0.1:18331/litralib_writing_fixture?replicaSet=litralib-writing', { serverSelectionTimeoutMS: 3000 })
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
const step = message => console.log('· ' + message)
const LABEL_PREFIX = 'Overleaf import fixture', LABEL = LABEL_PREFIX + ' token'
// A made-up Overleaf git token (never a real one): it must never reach a page or a response after it is sent.
const TOKEN = 'olp_' + crypto.randomBytes(30).toString('base64url')
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
const MAIN = '\\documentclass{article}\n\\begin{document}\nOVERLEAF_IMPORT_MAIN first line.\n\n\\input{sec/intro}\n\\end{document}\n'
const suffix = crypto.randomBytes(3).toString('hex')
const created = [], problems = []
let run, owner

const gitEnv = () => ({ PATH: '/usr/bin:/bin', HOME: run, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', LC_ALL: 'C' })
const git = (args, cwd = run) => execFileSync('/usr/bin/git', ['-c', 'user.name=Import Fixture', '-c', 'user.email=import-fixture@example.invalid', '-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', ...args], { cwd, env: gitEnv(), encoding: 'utf8' })
async function until(check, label, ms = 90000, every = 250) { for (const end = Date.now() + ms; Date.now() < end; await new Promise(resolve => setTimeout(resolve, every))) if (await check()) return; throw Error('Timed out: ' + label) }
const projectFrom = url => /\/writer\/project\/([a-f0-9]{24})/.exec(url)?.[1]
async function tree(projectId) {
  const project = await mongo.db().collection('projects').findOne({ _id: new ObjectId(projectId) })
  const paths = [], docs = {}
  const walk = (folder, prefix) => {
    for (const doc of folder.docs ?? []) { paths.push(prefix + doc.name); docs[prefix + doc.name] = String(doc._id) }
    for (const file of folder.fileRefs ?? []) paths.push(prefix + file.name)
    for (const child of folder.folders ?? []) walk(child, prefix + child.name + '/')
  }
  walk(project.rootFolder[0], '')
  return { project, paths: paths.sort(), docs }
}
const readDoc = async (projectId, docId) => (await (await fetch(`${updater}/project/${projectId}/doc/${docId}?fromVersion=-1`)).json()).lines.join('\n')
const writerCredentials = async session => (await (await session.context.request.get(base + 'litralib/git/credentials')).json()).credentials ?? []
async function dropFixtureCredentials(session) {
  for (const item of await writerCredentials(session)) if (String(item.label).startsWith(LABEL_PREFIX)) await session.context.request.post(base + 'litralib/git/credentials/delete', { headers: { 'X-CSRF-Token': session.csrf }, data: { id: item.id } })
  await mongo.db().collection('litralibGitCredentials').deleteMany({ label: { $regex: '^' + LABEL_PREFIX } })
}

// Signed in to the library and to Writer (so Writer has the account: the page offers Import only then).
async function signIn(person) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: person.username, password: person.password } })).status(), 200)
  const page = await context.newPage()
  page.setDefaultTimeout(20000)
  page.on('pageerror', error => problems.push(`${person.role} pageerror: ${error.message}`))
  await page.goto(base + 'login'); await page.waitForURL(base + 'project', { timeout: 20000 })
  const csrf = await page.locator('meta[name="ol-csrfToken"]').getAttribute('content')
  // Every library Writing and Writer Git response this page receives, to check that the token never comes back.
  const bodies = [], reading = []
  page.on('response', response => { const where = new URL(response.url()).pathname; if (where.startsWith('/api/writing') || where.includes('/litralib/git')) reading.push(response.text().then(text => bodies.push(where + ' ' + text), () => {})) })
  return { context, page, csrf, person, bodies: async () => { await Promise.all(reading); return bodies } }
}
// The Writing page's own API helper (writing.js api()): JSON in and out, the page's session and origin.
const api = (page, route, body) => page.evaluate(async ([route, body]) => {
  const response = await fetch(route, { credentials: 'same-origin', ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) } })
  const payload = await response.json().catch(() => ({}))
  return { status: response.status, data: payload.data, error: payload.error }
}, [route, body])
// Start an import and follow it as the page does (every 2 s) until it is no longer running.
async function importAndWait(page, body) {
  const started = await api(page, '/api/writing/overleaf/import', body)
  assert.equal(started.status, 202, JSON.stringify(started))
  assert.match(started.data.job, /^[A-Za-z0-9_-]{8,64}$/)
  let state
  await until(async () => { state = await api(page, '/api/writing/overleaf/import/' + started.data.job); return state.status === 200 && state.data.state !== 'running' }, 'the import finished', 120000, 2000)
  assert.equal(state.data.state, 'done', JSON.stringify(state))
  return { job: started.data.job, state: state.data }
}
async function openWritingPage(page, query = '') {
  await page.goto(fixture.origin + '/writing.html' + query)
  await page.locator('#writing-ready').waitFor({ state: 'visible', timeout: 20000 })
  if (await page.locator('#writing-new').isHidden()) await page.getByRole('button', { name: 'New project' }).click()
}

try {
  await mongo.connect()
  run = await fs.mkdtemp(path.join(testRoot, 'import-'))
  // The repository standing in for the Overleaf project: main.tex, sec/intro.tex, fig/a.png and a symbolic link.
  const bare = path.join(run, 'paper.git')
  git(['init', '-q', '--bare', '-b', 'main', bare])
  const seed = path.join(run, 'seed')
  git(['init', '-q', '-b', 'main', seed])
  await fs.mkdir(path.join(seed, 'sec')); await fs.mkdir(path.join(seed, 'fig'))
  await fs.writeFile(path.join(seed, 'main.tex'), MAIN)
  await fs.writeFile(path.join(seed, 'sec/intro.tex'), 'OVERLEAF_IMPORT_INTRO introduction.\n')
  await fs.writeFile(path.join(seed, 'fig/a.png'), PNG)
  await fs.symlink('main.tex', path.join(seed, 'link.tex'))
  git(['add', '-A'], seed); git(['commit', '-q', '-m', 'Fixture start'], seed)
  git(['push', '-q', '--', 'file://' + bare, 'main:refs/heads/main'], seed)
  const remote = 'file://' + bare

  const pro = fixture.people.find(person => person.role === 'editor-pro')
  owner = await signIn(pro)
  const page = owner.page
  assert.equal(await page.locator('meta[name="ol-litralibGit"]').getAttribute('content'), 'on', 'Git is on in this fixture')
  await dropFixtureCredentials(owner)

  // The Writing page: New project > Start from > Import from Overleaf.
  await openWritingPage(page)
  const start = page.locator('#writing-start')
  assert.ok(await start.locator('option', { hasText: 'Import from Overleaf' }).count() === 1, 'Start from offers Import from Overleaf')
  await start.selectOption('import')
  await page.locator('#writing-import').waitFor({ state: 'visible' })
  assert.equal(await page.locator('#writing-create').textContent(), 'Import')
  await page.getByText("Paste the project address, or the git clone line from Overleaf's Git menu.", { exact: true }).waitFor()
  step('Writing page: New project > Start from > “Import from Overleaf” shows the address, the token and Import')

  // A pasted Overleaf git clone line fills in the name and the branch; something else is said under the field.
  const ID = crypto.randomBytes(12).toString('hex')
  await page.getByLabel('Overleaf project address').fill(`git clone -b main https://git@git.overleaf.com/${ID} "Pasted ${suffix}"`)
  assert.equal(await page.getByLabel('Project name').inputValue(), `Pasted ${suffix}`, 'the folder name fills in the name')
  assert.equal(await page.locator('#writing-branch').inputValue(), 'main', 'the line\'s -b fills in the branch')
  assert.equal(await page.locator('#writing-remote-problem').isHidden(), true)
  await page.getByLabel('Overleaf project address').fill(`git clone https://git@git.overleaf.com/${ID}; rm -rf ~`)
  await page.locator('#writing-remote-problem').waitFor({ state: 'visible' })
  step('a pasted git clone line fills in the project name and the branch; one with shell syntax is refused under the field')

  // Add a token in the form: listed, saved in Writer's own Git access, and never shown again.
  const tokens = page.locator('#writing-token')
  await tokens.selectOption('add')
  await page.locator('#writing-token-add').waitFor({ state: 'visible' })
  await page.locator('#writing-token-label').fill(LABEL)
  await page.locator('#writing-token-secret').fill(TOKEN)
  await page.locator('#writing-token-save').click()
  await page.waitForFunction(() => document.querySelector('#writing-status')?.textContent === 'Token saved.', null, { timeout: 30000 })
  assert.equal(await page.locator('#writing-token-secret').inputValue(), '', 'the token field is cleared')
  const credentialId = await tokens.inputValue()
  assert.match(credentialId, /^[a-f0-9-]{36}$/)
  assert.equal(await tokens.locator('option:checked').textContent(), LABEL)
  const inWriter = (await writerCredentials(owner)).filter(item => item.label === LABEL)
  assert.deepEqual(inWriter.map(item => [item.id, item.kind]), [[credentialId, 'overleaf']], 'the same saved token is in Writer\'s Git access')
  step(`Add a token: “${LABEL}” is chosen on the page and listed in Writer's own Git access as an Overleaf token`)

  // Import the repository (the page's own calls; its form takes only Overleaf forms).
  const name = `${LABEL_PREFIX} ${suffix}`
  const requestId = crypto.randomUUID()
  const body = { remote, credentialId, name, requestId }
  const first = await importAndWait(page, body)
  const projectId = first.state.projectId
  assert.match(projectId, /^[a-f0-9]{24}$/); created.push(projectId)
  assert.deepEqual(first.state.skipped, [{ path: 'link.tex', reason: 'link' }], 'the symbolic link is listed as not brought in')
  assert.ok(first.state.url.startsWith(base + 'project/' + projectId), first.state.url)
  // The same requestId again: the same import, no second project.
  const again = await api(page, '/api/writing/overleaf/import', body)
  assert.equal(again.status, 202, JSON.stringify(again)); assert.equal(again.data.job, first.job, 'the same job')
  await page.waitForTimeout(2000)
  const owned = await mongo.db().collection('projects').countDocuments({ name, owner_ref: (await tree(projectId)).project.owner_ref })
  assert.equal(owned, 1, 'one project')
  step(`Import: Writer made “${name}” (link.tex listed as a symbolic link); the same requestId again is the same job and still one project`)

  // The project in Writer: its files in their folders, and linked.
  await page.goto(first.state.url)
  await page.waitForURL(url => projectFrom(String(url)) === projectId, { timeout: 30000 })
  await page.locator('.cm-content[contenteditable="true"]').first().waitFor({ timeout: 30000 })
  const made = await tree(projectId)
  assert.deepEqual(made.paths, ['fig/a.png', 'main.tex', 'sec/intro.tex'], 'folders kept, no symlink')
  assert.equal(made.project.name, name)
  await page.getByRole('treeitem', { name: 'sec' }).waitFor(); await page.getByRole('treeitem', { name: 'fig' }).waitFor()
  { await page.getByRole('navigation', { name: 'Paper actions' }).getByRole('button', { name: 'More', exact: true }).click(); await page.getByRole('menu', { name: 'More' }).getByRole('menuitem', { name: 'Git', exact: true }).click() }
  const dialog = page.getByRole('dialog', { name: 'Git', exact: true })
  await dialog.getByText('test/' + path.basename(run) + '/paper.git', { exact: true }).waitFor()
  await dialog.getByText(/^Last synced .+ \(clone\)$/).waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  step('the project opens in Writer with main.tex, sec/intro.tex and fig/a.png, and the Git dialog shows the repository and “Last synced … (clone)”')

  // With ?paper=: the paper goes into the imported project's references.bib, once.
  await openWritingPage(page, '?paper=' + tone.id)
  await page.locator('#writing-start').selectOption('import')
  await page.locator('#writing-import').waitFor({ state: 'visible' })
  assert.equal(await page.locator('#writing-token').inputValue(), credentialId, 'the saved token is offered')
  const paperName = `${LABEL_PREFIX} paper ${suffix}`
  const withPaper = await importAndWait(page, { remote, credentialId, name: paperName, requestId: crypto.randomUUID(), paper: tone.id })
  const paperProject = withPaper.state.projectId; created.push(paperProject)
  assert.ok(withPaper.state.reference, 'the paper was added: ' + JSON.stringify(withPaper.state))
  const asked = await api(page, '/api/writing/overleaf/import/' + withPaper.job)
  assert.equal(asked.data.state, 'done'); assert.deepEqual(asked.data.reference, withPaper.state.reference, 'asked again: the same answer')
  const files = await tree(paperProject)
  assert.ok(files.docs['references.bib'], 'references.bib: ' + files.paths.join(', '))
  const bib = await readDoc(paperProject, files.docs['references.bib'])
  assert.equal(bib.split(tone.title).length - 1, 1, 'the paper once:\n' + bib)
  assert.equal((bib.match(/^@\w+\{/gm) ?? []).length, 1)
  step(`?paper=: the import of “${paperName}” has the paper in references.bib once, however often its state is asked`)

  // The token is in no page markup and no response.
  const html = await page.content(), bodies = await owner.bodies()
  assert.ok(!html.includes(TOKEN), 'the page markup never contains the token')
  assert.ok(!bodies.some(text => text.includes(TOKEN)), 'no response contains the token')
  step(`the token is in no page markup and in none of ${bodies.length} Writing and Git responses`)

  assert.deepEqual(problems, [])
  console.log('\nOVERLEAF IMPORT NATIVE PASSED')
} catch (error) {
  if (owner) for (const page of owner.context.pages()) await page.screenshot({ path: path.join(runtime, 'overleaf-import-failure.png') }).catch(() => {})
  if (problems.length) console.log('problems:', problems)
  throw error
} finally {
  try {
    for (const id of created) await owner?.context.request.delete(base + 'project/' + id, { headers: { 'X-CSRF-Token': owner.csrf } }).catch(() => {})
    if (owner) await dropFixtureCredentials(owner).catch(() => {})
    if (run) await fs.rm(run, { recursive: true, force: true })
  } finally {
    await owner?.context.close().catch(() => {})
    await browser.close(); await mongo.close().catch(() => {})
  }
}

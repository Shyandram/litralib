// Git clone, pull and push (module/git) on the actual native18320 fixture + disposable library18319, against a local
// bare repository made here with the system git under the fixture's Git test root (<runtime>/git-test-root, which
// sso-native-runtime.mjs passes to Writer as LITRALIB_WRITING_GIT_TEST_ROOT; the file:// transport exists only there
// and only in a fixtures profile). The fixture runs as production does: GitHub is off (LITRALIB_WRITING_GIT_GITHUB is
// not set), so Git is Overleaf only. Synthetic data only; nothing contacts github.com or git.overleaf.com, and the
// Overleaf token is made up here. An Editor Pro:
// - sees New project > Import from Overleaf... (Overleaf is the only host) with the Overleaf address hint; only "Add Overleaf token" (no "Add SSH key"), and no
//   Git dialog says GitHub or SSH; a malformed token is refused; a made-up token is saved and listed (it is in no page
//   markup and no Git response); posting an SSH key directly is refused, and so is a clone of a GitHub address;
// - clones file://<bare repository>: the symlink is listed under "Not brought into Writer:", the project opens with
//   main.tex, sec/ and fig/;
// - pulls a commit made in the repository (the open editor shows it without a reload); types and pushes with a message
//   (the repository's tip has it, authored with the person's Writer name and email); changes the line the repository
//   also changed, gets "These files changed in both places:" with one row per file, chooses Writer for main.tex,
//   Continue, and the repository gets it;
// - a second person is refused as a non-member, then sees the repository and last sync read-only (no Pull or Push) and
//   is refused when posting; a post without the CSRF token is refused;
// - disconnects and connects again; a rewound repository history; replaces the repository's files with Writer's (a
//   repository-only file goes, the symlink stays) and then Writer's with the repository's (a Writer-only file goes);
//   phone width; link sharing shows links under Writer's base path.
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { chromium } from '../../../web/node_modules/playwright/index.mjs'
import { auditMount } from './fixture-browser.mjs'
const runtime = await fs.realpath(process.argv[2]), fixture = JSON.parse(await fs.readFile(path.join(runtime, 'sso-fixture.json'), 'utf8')), base = 'http://127.0.0.1:18320/writer/'
assert.equal(fixture.origin, 'http://127.0.0.1:18319')
const testRoot = path.join(runtime, 'git-test-root')
assert.ok((await fs.stat(testRoot)).isDirectory(), 'the fixture runtime made the Git test root (sso-native-runtime.mjs)')
const require = createRequire(import.meta.url), source = await fs.realpath(new URL('../../../../overleaf-writing-upstream/', import.meta.url)); require(path.join(source, '.pnp.cjs')).setup()
const { MongoClient, ObjectId } = createRequire(path.join(source, 'services/web/package.json'))('mongodb-legacy'), mongo = new MongoClient('mongodb://127.0.0.1:18331/litralib_writing_fixture?replicaSet=litralib-writing', { serverSelectionTimeoutMS: 3000 })
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] })
const step = message => console.log('· ' + message)
const LABEL = 'Git fixture token', LABEL_PREFIX = 'Git fixture'
const HINT = 'Overleaf: https://git.overleaf.com/<project id>, with a git token from your Overleaf account settings. You can paste the git clone line from Overleaf\'s Git menu.'
const TOKEN_HELP = 'Paste a git authentication token from Overleaf (Account settings > Git integration). It is stored encrypted and never shown again.'
const OVERLEAF_ONLY = 'Use an Overleaf repository address: https://git.overleaf.com/<project id>.'
// A made-up Overleaf git token (never a real one): it must never reach a page or a response.
const TOKEN = 'olp_' + crypto.randomBytes(30).toString('base64url')
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
const MAIN = '\\documentclass{article}\n\\begin{document}\nGIT_FIXTURE_MAIN first line.\n\n\\input{sec/intro}\n\\end{document}\n'
const contexts = [], audits = [], problems = [], created = []
let run, owner, other

// The system git, with its own identity and no user or system configuration.
const gitEnv = () => ({ PATH: '/usr/bin:/bin', HOME: run, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', LC_ALL: 'C' })
const git = (args, cwd = run) => execFileSync('/usr/bin/git', ['-c', 'user.name=Git Fixture', '-c', 'user.email=git-fixture@example.invalid', '-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', ...args], { cwd, env: gitEnv(), encoding: 'utf8' })
let bare
const remoteFile = name => git(['--git-dir', bare, 'show', 'refs/heads/main:' + name])
const remoteTip = () => git(['--git-dir', bare, 'rev-parse', 'refs/heads/main']).trim()
// A commit made in the repository through a temporary clone.
async function remoteCommit(change, message) {
  const dir = await fs.mkdtemp(path.join(run, 'work-'))
  git(['clone', '-q', '--', 'file://' + bare, dir])
  await change(dir)
  git(['add', '-A'], dir); git(['commit', '-q', '-m', message], dir); git(['push', '-q', 'origin', 'HEAD:refs/heads/main'], dir)
  await fs.rm(dir, { recursive: true, force: true })
}
// GitHub is off: no Git dialog names GitHub or SSH (textContent, so a closed <details> counts too). The run folder's
// random name is taken out first, in case it happens to spell either.
async function noGithub(locator, where) {
  const text = (await locator.evaluate(node => node.textContent)).split(path.basename(run)).join('')
  assert.ok(!/GitHub|SSH/.test(text), where + ' names GitHub or SSH: ' + text)
}

async function signIn(person, viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ viewport }); contexts.push(context)
  assert.equal((await context.request.post(fixture.origin + '/api/session', { headers: { Origin: fixture.origin }, data: { username: person.username, password: person.password } })).status(), 200)
  const page = await context.newPage()
  page.setDefaultTimeout(20000)
  page.on('pageerror', error => problems.push(`${person.role} pageerror: ${error.message}`))
  audits.push(auditMount(page, base))
  await page.goto(base + 'login'); await page.waitForURL(base + 'project', { timeout: 20000 })
  const csrf = await page.locator('meta[name="ol-csrfToken"]').getAttribute('content')
  // Every Git response body this page receives, to check that no secret comes back.
  const bodies = [], reading = []
  page.on('response', response => { if (new URL(response.url()).pathname.includes('/litralib/git')) reading.push(response.text().then(text => bodies.push(text), () => {})) })
  return { context, page, csrf, person, bodies: async () => { await Promise.all(reading); return bodies } }
}
const projectFrom = url => /\/writer\/project\/([a-f0-9]{24})/.exec(url)?.[1]
async function tree(projectId) {
  const project = await mongo.db().collection('projects').findOne({ _id: new ObjectId(projectId) })
  const paths = [], ids = {}
  const walk = (folder, prefix) => {
    for (const doc of folder.docs ?? []) { paths.push(prefix + doc.name); ids[String(doc._id)] = prefix + doc.name }
    for (const file of folder.fileRefs ?? []) paths.push(prefix + file.name)
    for (const child of folder.folders ?? []) walk(child, prefix + child.name + '/')
  }
  walk(project.rootFolder[0], '')
  return { project, paths: paths.sort(), main: ids[String(project.rootDoc_id)] ?? '' }
}
const serverText = async (session, projectId, name = 'main.tex') => {
  const response = await session.context.request.get(base + 'project/' + projectId + '/litralib/sources')
  assert.equal(response.status(), 200)
  return (await response.json()).documents.find(doc => doc.path === name)?.text ?? ''
}
async function untilServer(session, projectId, text) {
  for (let i = 0; i < 60 && !(await serverText(session, projectId)).includes(text); i++) await session.page.waitForTimeout(500)
  assert.ok((await serverText(session, projectId)).includes(text), 'the edit reached Writer: ' + text)
}
const credentials = async session => (await (await session.context.request.get(base + 'litralib/git/credentials')).json()).credentials ?? []
async function dropFixtureCredentials(session) {
  for (const item of await credentials(session)) if (item.label.startsWith(LABEL_PREFIX)) await session.context.request.post(base + 'litralib/git/credentials/delete', { headers: { 'X-CSRF-Token': session.csrf }, data: { id: item.id } })
  // Rows the route no longer lists (SSH keys from runs made while GitHub was on) still count toward the limit of ten.
  await mongo.db().collection('litralibGitCredentials').deleteMany({ label: { $regex: '^' + LABEL_PREFIX } })
}
const titlebar = page => page.getByRole('navigation', { name: 'Paper actions' })
const moreItem = (page, name) => page.getByRole('menu', { name: 'More' }).getByRole('menuitem', { name, exact: true })
// Git is in the titlebar's More menu.
async function openGit(page) {
  await titlebar(page).getByRole('button', { name: 'More', exact: true }).click()
  await moreItem(page, 'Git').click()
  const dialog = page.getByRole('dialog', { name: 'Git', exact: true })
  await dialog.waitFor()
  await dialog.getByText(/^(Loading\.\.\.)$/).waitFor({ state: 'detached' }).catch(() => {})
  return dialog
}
async function closeGit(page) {
  await page.keyboard.press('Escape')
  await page.getByRole('dialog', { name: 'Git', exact: true }).waitFor({ state: 'detached' })
}
async function selectLine(page, text) {
  const line = page.locator('.cm-line', { hasText: text }).first()
  await line.scrollIntoViewIfNeeded(); await line.click()
  await page.keyboard.press('Home'); await page.keyboard.press('Shift+End')
}

try {
  await mongo.connect()
  run = await fs.mkdtemp(path.join(testRoot, 'run-'))
  // The repository: main.tex, sec/intro.tex, fig/a.png and a symbolic link, on refs/heads/main.
  bare = path.join(run, 'paper.git')
  git(['init', '-q', '--bare', '-b', 'main', bare])
  const seed = path.join(run, 'seed')
  git(['init', '-q', '-b', 'main', seed])
  await fs.mkdir(path.join(seed, 'sec')); await fs.mkdir(path.join(seed, 'fig'))
  await fs.writeFile(path.join(seed, 'main.tex'), MAIN)
  await fs.writeFile(path.join(seed, 'sec/intro.tex'), 'GIT_FIXTURE_INTRO introduction.\n')
  await fs.writeFile(path.join(seed, 'fig/a.png'), PNG)
  await fs.symlink('main.tex', path.join(seed, 'link.tex'))
  git(['add', '-A'], seed); git(['commit', '-q', '-m', 'Fixture start'], seed)
  git(['push', '-q', '--', 'file://' + bare, 'main:refs/heads/main'], seed)
  assert.equal(git(['--git-dir', bare, 'symbolic-ref', 'HEAD']).trim(), 'refs/heads/main')
  assert.equal(git(['--git-dir', bare, 'cat-file', '-t', 'refs/heads/main:link.tex']).trim(), 'blob')

  const people = role => fixture.people.find(person => person.role === role)
  owner = await signIn(people('editor-pro'))
  const page = owner.page
  assert.equal(await page.locator('meta[name="ol-litralibGit"]').getAttribute('content'), 'on', 'Git is on in this fixture')
  await dropFixtureCredentials(owner)

  // New project > Import from Overleaf... (Overleaf is the only host, so not "From Git...").
  await page.getByRole('button', { name: 'New project' }).first().click()
  await page.getByRole('menuitem', { name: 'From a template…' }).waitFor()
  await page.getByRole('menuitem', { name: 'Import from Overleaf...', exact: true }).waitFor()
  assert.equal(await page.getByRole('menuitem', { name: 'From Git...', exact: true }).count(), 0, 'not "From Git..." while Overleaf is the only host')
  await page.getByRole('menuitem', { name: 'Import from Overleaf...', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Import from Overleaf' })
  await dialog.getByRole('heading', { name: 'Import from Overleaf' }).waitFor()
  await dialog.getByText(HINT, { exact: true }).waitFor()
  await dialog.getByRole('heading', { name: 'Git access' }).waitFor()
  await dialog.getByRole('button', { name: 'Add Overleaf token', exact: true }).waitFor()
  assert.equal(await dialog.getByRole('button', { name: 'Add SSH key', exact: true }).count(), 0, 'no Add SSH key')
  await noGithub(dialog, 'Import from Overleaf')
  const listing = await (await owner.context.request.get(base + 'litralib/git/credentials')).json()
  assert.deepEqual(listing.hosts, ['overleaf'], 'the server offers Overleaf only')
  assert.ok(listing.credentials.every(item => item.kind === 'overleaf'), 'no SSH key is offered')
  step('New project shows From a template… and Import from Overleaf...; it opens “Import from Overleaf” with the Overleaf address hint (and the clone-line sentence), Git access with only “Add Overleaf token”, and no GitHub or SSH')

  // Git access: a malformed token is refused; a made-up one is saved and listed, and never comes back.
  await dialog.getByRole('button', { name: 'Add Overleaf token', exact: true }).click()
  await dialog.getByText(TOKEN_HELP, { exact: true }).waitFor()
  await noGithub(dialog, 'Add Overleaf token')
  await dialog.getByLabel('Label', { exact: true }).fill(LABEL + ' malformed')
  await dialog.getByLabel('Git token', { exact: true }).fill('olp_not a token')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await dialog.getByText('This does not look like an Overleaf git token.', { exact: true }).waitFor()
  assert.equal((await credentials(owner)).some(item => item.label.startsWith(LABEL + ' malformed')), false, 'the malformed token was not saved')
  await dialog.getByLabel('Label', { exact: true }).fill(LABEL)
  await dialog.getByLabel('Git token', { exact: true }).fill(TOKEN)
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await dialog.getByText('Saved.', { exact: true }).waitFor()
  const saved = dialog.locator('.lt-git-credential', { hasText: LABEL })
  await saved.waitFor()
  assert.match(await saved.innerText(), /^Git fixture token · Overleaf token · Added .+/)
  await saved.getByRole('button', { name: 'Delete', exact: true }).waitFor()
  assert.equal(await dialog.getByLabel('Git token', { exact: true }).count(), 0, 'the token box is gone after the save')
  const html = await page.content(), bodies = await owner.bodies()
  assert.ok(!html.includes(TOKEN), 'the page markup never contains the token')
  assert.ok(!bodies.some(text => text.includes(TOKEN)), 'no Git response contains the token')
  const [stored] = (await credentials(owner)).filter(item => item.label === LABEL)
  assert.ok(stored && stored.kind === 'overleaf' && !('secret' in stored) && !('sealed' in stored))
  // Straight to the route: an SSH key is refused (GitHub is off), with the CSRF token.
  const keyPost = await owner.context.request.post(base + 'litralib/git/credentials', { headers: { 'X-CSRF-Token': owner.csrf }, data: { kind: 'ssh', label: LABEL + ' ssh', secret: 'not a key, never read' }, maxRedirects: 0 })
  assert.equal(keyPost.status(), 400); assert.deepEqual(await keyPost.json(), { error: 'SSH keys are not in use. Add an Overleaf git token.' })
  assert.equal((await credentials(owner)).some(item => item.label.startsWith(LABEL + ' ssh')), false)
  step(`Git access: a malformed token is refused (“This does not look like an Overleaf git token.”); “${LABEL}” is listed as an Overleaf token; no page markup or Git response (${bodies.length}) carries it; a posted SSH key is refused (400)`)

  // A pasted git clone line from Overleaf fills in the name and the branch (nothing is sent until Import).
  await dialog.getByLabel('Repository address', { exact: true }).fill('git clone -b draft https://git@git.overleaf.com/0123456789abcdef01234567 "Pasted paper"')
  assert.equal(await dialog.getByLabel('Project name', { exact: true }).inputValue(), 'Pasted paper', 'the line\'s folder name')
  assert.equal(await dialog.getByLabel('Branch (optional)', { exact: true }).inputValue(), 'draft', 'the line\'s -b')
  // Clone file://<bare>: the name is suggested, the symlink is listed, the project opens with its folders.
  await dialog.getByLabel('Repository address', { exact: true }).fill('file://' + bare)
  assert.equal(await dialog.getByLabel('Branch (optional)', { exact: true }).inputValue(), '', 'a branch the person did not type goes with the line')
  assert.equal(await dialog.getByLabel('Project name', { exact: true }).inputValue(), 'paper', 'the name is suggested from the address')
  await dialog.getByLabel('Project name', { exact: true }).fill('Git fixture project')
  assert.equal(await dialog.getByLabel('Access', { exact: true }).inputValue(), stored.id)
  await dialog.getByRole('button', { name: 'Import', exact: true }).click()
  await dialog.getByText('Not brought into Writer:', { exact: true }).waitFor({ timeout: 90000 })
  await dialog.getByText('link.tex (a symbolic link)', { exact: true }).waitFor()
  await dialog.getByRole('button', { name: 'Open the project', exact: true }).click()
  await page.waitForURL(url => Boolean(projectFrom(String(url))), { timeout: 60000 })
  const projectId = projectFrom(page.url()); created.push(projectId)
  await page.locator('.cm-content[contenteditable="true"]').first().waitFor({ timeout: 30000 })
  const made = await tree(projectId)
  assert.deepEqual(made.paths, ['fig/a.png', 'main.tex', 'sec/intro.tex'], 'folders kept, no symlink')
  assert.equal(made.main, 'main.tex'); assert.equal(made.project.name, 'Git fixture project')
  await page.getByRole('treeitem', { name: 'sec' }).waitFor(); await page.getByRole('treeitem', { name: 'fig' }).waitFor()
  step('a pasted git clone line fills in “Pasted paper” and branch draft; Import clones the repository: “Not brought into Writer:” lists link.tex (a symbolic link); “Git fixture project” opens with main.tex, sec/intro.tex and fig/a.png')

  // The Git dialog: repository, branch, last sync; Escape closes it and gives focus back to the button.
  let git1 = await openGit(page)
  await git1.getByText('test/' + path.basename(run) + '/paper.git', { exact: true }).waitFor()
  await git1.getByText('main', { exact: true }).waitFor()
  await git1.getByText(/^Last synced .+ \(clone\)$/).waitFor()
  assert.equal(await git1.getByRole('button', { name: 'Add SSH key', exact: true }).count(), 0, 'no Add SSH key in the editor\'s Git dialog')
  await noGithub(git1, 'the editor\'s Git dialog')
  await closeGit(page)
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('title')), 'More', 'focus returns to the More button (Git is in More)')
  step('the Git dialog shows the repository, the branch and “Last synced … (clone)”; Escape closes it and focus returns to the button')

  // Pull a commit made in the repository: the open editor shows it without a reload.
  await remoteCommit(dir => fs.writeFile(path.join(dir, 'main.tex'), MAIN.replace('GIT_FIXTURE_MAIN first line.\n', 'GIT_FIXTURE_MAIN first line.\nGIT_FIXTURE_PULLED from the repository.\n')), 'Fixture repository change')
  await page.evaluate(() => { window.__gitFixtureNoReload = true })
  git1 = await openGit(page)
  await git1.getByRole('button', { name: 'Pull', exact: true }).click()
  await git1.getByText('Pulled.', { exact: true }).waitFor({ timeout: 90000 })
  await git1.getByText('Changed in Writer:', { exact: true }).waitFor()
  await git1.locator('.lt-git-list li', { hasText: /^main\.tex$/ }).waitFor()
  await page.waitForFunction(() => document.querySelector('.cm-content')?.textContent.includes('GIT_FIXTURE_PULLED'), null, { timeout: 30000 })
  assert.equal(await page.evaluate(() => window.__gitFixtureNoReload), true, 'no reload')
  await page.waitForTimeout(1000)
  assert.equal(await page.getByText('Document Updated Externally').count(), 0, 'the person who pulled gets no "updated externally" notice')
  assert.equal(await page.getByRole('dialog').count(), 1, 'only the Git dialog is open')
  await git1.getByText(/^Last synced .+ \(pull\)$/).waitFor()
  await closeGit(page)
  step('Pull: “Pulled.”, “Changed in Writer:” main.tex; the open editor shows the repository’s line without a reload')

  // Type in the editor and Push with a message: the repository's tip has it, under the person's Writer name.
  const sheet = page.locator('.cm-content[contenteditable="true"]').first()
  await sheet.click(); await page.keyboard.press('Control+Home'); await page.keyboard.insertText('% GIT_FIXTURE_TYPED in Writer\n')
  await untilServer(owner, projectId, 'GIT_FIXTURE_TYPED')
  git1 = await openGit(page)
  await git1.getByPlaceholder('Update from Writer').fill('Fixture push message')
  await git1.getByRole('button', { name: 'Push', exact: true }).click()
  await git1.getByText('Pushed.', { exact: true }).waitFor({ timeout: 90000 })
  assert.ok(remoteFile('main.tex').includes('GIT_FIXTURE_TYPED'), 'the repository has the typed line')
  assert.ok(remoteFile('main.tex').includes('GIT_FIXTURE_PULLED'), 'and keeps its own')
  const user = await mongo.db().collection('users').findOne({ 'thirdPartyIdentifiers.accountId': people('editor-pro').accountId })
  const expectedName = [user.first_name, user.last_name].map(part => String(part ?? '').trim()).filter(Boolean).join(' ') || user.email.split('@')[0]
  const [authorName, authorEmail, subject] = git(['--git-dir', bare, 'log', '-1', '--format=%an%n%ae%n%s', 'refs/heads/main']).split('\n')
  assert.equal(authorName, expectedName); assert.equal(authorEmail, user.email); assert.equal(subject, 'Fixture push message')
  assert.equal(remoteFile('fig/a.png').length > 0, true)
  assert.equal(git(['--git-dir', bare, 'cat-file', '-t', 'refs/heads/main:link.tex']).trim(), 'blob', 'the symlink Writer never held stays in the repository')
  await closeGit(page)
  step(`Push “Fixture push message”: the repository’s tip has the typed line, authored by ${expectedName} <${user.email}>; the symlink is still there`)

  // Both sides change the same line: conflict, then Keep Writer's version.
  await remoteCommit(async dir => { const file = path.join(dir, 'main.tex'); await fs.writeFile(file, (await fs.readFile(file, 'utf8')).replace('GIT_FIXTURE_MAIN first line.', 'GIT_FIXTURE_MAIN repository line.')) }, 'Fixture same line')
  await selectLine(page, 'GIT_FIXTURE_MAIN first line.')
  await page.keyboard.insertText('GIT_FIXTURE_MAIN writer line.')
  await untilServer(owner, projectId, 'GIT_FIXTURE_MAIN writer line.')
  git1 = await openGit(page)
  await git1.getByPlaceholder('Update from Writer').fill('Fixture conflict push')
  await git1.getByRole('button', { name: 'Push', exact: true }).click()
  await git1.getByText('These files changed in both places:', { exact: true }).waitFor({ timeout: 90000 })
  assert.ok(remoteFile('main.tex').includes('GIT_FIXTURE_MAIN repository line.'), 'nothing pushed on a conflict')
  // One row per file, labelled by its path, nothing chosen; Continue waits until every row has a side.
  const row = git1.getByRole('radiogroup', { name: 'main.tex', exact: true })
  await row.waitFor()
  assert.equal(await git1.getByRole('radiogroup').count(), 1, 'one file in conflict')
  for (const side of ['Writer', 'Repository']) assert.equal(await row.getByRole('radio', { name: side, exact: true }).isChecked(), false, side + ' is not chosen at first')
  for (const name of ['Keep Writer\'s version', 'Take the repository\'s version']) assert.equal(await git1.getByRole('button', { name, exact: true }).count(), 0, 'the old global button is gone: ' + name)
  await git1.getByRole('button', { name: 'Use Writer\'s for all', exact: true }).waitFor()
  await git1.getByRole('button', { name: 'Use the repository\'s for all', exact: true }).waitFor()
  const proceed = git1.getByRole('button', { name: 'Continue', exact: true })
  assert.equal(await proceed.isDisabled(), true, 'Continue waits for a choice')
  // By keyboard: with the row's Writer button focused, Space chooses it.
  await row.getByRole('radio', { name: 'Writer', exact: true }).focus()
  await page.keyboard.press('Space')
  assert.equal(await row.getByRole('radio', { name: 'Writer', exact: true }).isChecked(), true)
  assert.equal(await proceed.isDisabled(), false)
  await proceed.click()
  await git1.getByText('Pushed.', { exact: true }).waitFor({ timeout: 90000 })
  assert.ok(remoteFile('main.tex').includes('GIT_FIXTURE_MAIN writer line.'), 'the repository gets Writer’s line')
  assert.ok(!remoteFile('main.tex').includes('GIT_FIXTURE_MAIN repository line.'))
  assert.ok((await serverText(owner, projectId)).includes('GIT_FIXTURE_MAIN writer line.'), 'Writer keeps its line')
  await closeGit(page)
  step('both sides changed the same line: “These files changed in both places:” lists main.tex as a row (Writer / Repository, nothing chosen; no old global buttons; Continue disabled until chosen); Writer for main.tex and Continue pushes Writer’s line')

  // A second person: refused as a non-member; read-only, they see the repository and last sync but no controls.
  other = await signIn(people('editor'))
  const tip = remoteTip()
  const outsiderStatus = await other.context.request.get(base + 'project/' + projectId + '/litralib/git', { maxRedirects: 0 })
  assert.notEqual(outsiderStatus.status(), 200, 'a non-member gets no Git status')
  assert.ok(!(await outsiderStatus.text()).includes('paper.git'))
  const outsiderPull = await other.context.request.post(base + 'project/' + projectId + '/litralib/git/pull', { headers: { 'X-CSRF-Token': other.csrf }, data: {}, maxRedirects: 0 })
  assert.notEqual(outsiderPull.status(), 200, 'a non-member cannot pull')
  const otherUser = await mongo.db().collection('users').findOne({ 'thirdPartyIdentifiers.accountId': people('editor').accountId }, { projection: { _id: 1 } })
  await mongo.db().collection('projects').updateOne({ _id: new ObjectId(projectId) }, { $addToSet: { readOnly_refs: otherUser._id } })
  await other.page.goto(base + 'project/' + projectId)
  await other.page.locator('.cm-content').first().waitFor()
  const readOnly = await openGit(other.page)
  await readOnly.getByText('test/' + path.basename(run) + '/paper.git', { exact: true }).waitFor()
  await readOnly.getByText(/^Last synced .+ by .+ \(push\)$/).waitFor()
  for (const name of ['Pull', 'Push', 'Disconnect', 'Add Overleaf token', 'Add SSH key']) assert.equal(await readOnly.getByRole('button', { name, exact: true }).count(), 0, 'no ' + name + ' for a read-only person')
  assert.equal(await readOnly.getByPlaceholder('Update from Writer').count(), 0)
  assert.equal(await readOnly.getByText('Replace one side', { exact: true }).count(), 0, 'no Replace one side for a read-only person')
  await noGithub(readOnly, 'the read-only Git dialog')
  await closeGit(other.page)
  const readerPush = await other.context.request.post(base + 'project/' + projectId + '/litralib/git/push', { headers: { 'X-CSRF-Token': other.csrf }, data: {}, maxRedirects: 0 })
  assert.equal(readerPush.status(), 403, 'a read-only person cannot push')
  const readerPreview = await other.context.request.post(base + 'project/' + projectId + '/litralib/git/replace/preview', { headers: { 'X-CSRF-Token': other.csrf }, data: { side: 'writer' }, maxRedirects: 0 })
  assert.equal(readerPreview.status(), 403, 'a read-only person cannot preview a replace')
  const readerReplace = await other.context.request.post(base + 'project/' + projectId + '/litralib/git/replace', { headers: { 'X-CSRF-Token': other.csrf }, data: { side: 'repository', confirm: { overwrite: 0, remove: 0 } }, maxRedirects: 0 })
  assert.equal(readerReplace.status(), 403, 'a read-only person cannot replace')
  const readerStatus = await (await other.context.request.get(base + 'project/' + projectId + '/litralib/git')).json()
  assert.equal(readerStatus.canWrite, false); assert.equal(readerStatus.credentials, undefined, 'a read-only person is offered no access')
  const noCsrf = await owner.context.request.post(base + 'project/' + projectId + '/litralib/git/pull', { data: {}, maxRedirects: 0 })
  assert.equal(noCsrf.status(), 403, 'no CSRF token, no pull')
  const noCsrfKey = await owner.context.request.post(base + 'litralib/git/credentials', { data: { kind: 'overleaf', label: LABEL + ' forged', secret: 'olp_' + crypto.randomBytes(30).toString('base64url') }, maxRedirects: 0 })
  assert.equal(noCsrfKey.status(), 403, 'no CSRF token, no saved token')
  // A clone of a GitHub address is refused (sent as the second person: the clone limit is five per ten minutes each).
  const githubClone = await other.context.request.post(base + 'litralib/git/clone', { headers: { 'X-CSRF-Token': other.csrf }, data: { remote: 'git@github.com:octo-cat/paper.git' }, maxRedirects: 0 })
  assert.equal(githubClone.status(), 400); assert.deepEqual(await githubClone.json(), { error: OVERLEAF_ONLY })
  await owner.page.waitForTimeout(1000)
  assert.equal(remoteTip(), tip, 'the refused requests changed nothing')
  step(`a non-member is refused (status ${outsiderStatus.status()}, pull ${outsiderPull.status()}); read-only: the repository and “Last synced … (push)” without Pull, Push, Disconnect or Replace one side, and a push, a replace and its preview are refused (403); posts without the CSRF token are refused (403); a GitHub address is refused (400, “Use an Overleaf repository address…”)`)

  // Disconnect (confirmed in the dialog), then Connect again.
  git1 = await openGit(page)
  await git1.getByRole('button', { name: 'Disconnect', exact: true }).click()
  await git1.getByText('Disconnect this paper from the repository? Files stay as they are in both places.', { exact: true }).waitFor()
  await git1.locator('.lt-git-confirm').getByRole('button', { name: 'Disconnect', exact: true }).click()
  await git1.getByText('This paper is not connected to a repository.', { exact: true }).waitFor()
  assert.ok((await tree(projectId)).paths.includes('sec/intro.tex'), 'the files stay')
  assert.ok(remoteFile('main.tex').includes('GIT_FIXTURE_MAIN writer line.'), 'the repository stays')
  await git1.getByRole('button', { name: 'Connect to a repository...', exact: true }).click()
  await git1.getByText(HINT, { exact: true }).waitFor()
  await noGithub(git1, 'the Connect form')
  await git1.getByLabel('Repository address', { exact: true }).fill('file://' + bare)
  assert.equal(await git1.getByLabel('Access', { exact: true }).inputValue(), stored.id)
  await git1.getByRole('button', { name: 'Connect', exact: true }).click()
  await git1.getByText('Connected.', { exact: true }).waitFor({ timeout: 60000 })
  await git1.getByText('Not synced yet', { exact: true }).waitFor()
  await git1.getByRole('button', { name: 'Pull', exact: true }).click()
  await git1.getByText(/^(Pulled\.|Already up to date\.)$/).waitFor({ timeout: 90000 })
  assert.equal(await git1.getByText('These files changed in both places:').count(), 0, 'identical files after a reconnect are no conflict')
  await closeGit(page)
  step('Disconnect asks first and leaves both sides as they are; Connect again links the repository and the first Pull joins them without a conflict')

  // The owner rewinds the branch to its first commit (a force-push): Pull stops and says so, changing nothing; continuing
  // lines Writer up with the new history, and the file that differs is listed to choose.
  const first = git(['--git-dir', bare, 'rev-list', '--max-parents=0', 'refs/heads/main']).trim()
  git(['--git-dir', bare, 'update-ref', 'refs/heads/main', first])
  git1 = await openGit(page)
  await git1.getByRole('button', { name: 'Pull', exact: true }).click()
  await git1.getByText('The repository\'s history was rewritten. Writer will line up with the new history; files that differ will be listed.', { exact: true }).waitFor({ timeout: 90000 })
  assert.ok((await serverText(owner, projectId)).includes('GIT_FIXTURE_MAIN writer line.'), 'nothing changed in Writer')
  await git1.getByRole('button', { name: 'Continue with the new history', exact: true }).click()
  const rewrittenRow = git1.getByRole('radiogroup', { name: 'main.tex', exact: true })
  await rewrittenRow.waitFor({ timeout: 90000 })
  await rewrittenRow.getByRole('radio', { name: 'Writer', exact: true }).check()
  await git1.getByRole('button', { name: 'Continue', exact: true }).click()
  await git1.getByText('Pulled.', { exact: true }).waitFor({ timeout: 90000 })
  assert.equal(remoteTip(), first, 'a pull pushes nothing')
  assert.ok((await serverText(owner, projectId)).includes('GIT_FIXTURE_MAIN writer line.'), 'Writer keeps its text')
  await closeGit(page)
  step('a rewound repository: Pull says the history was rewritten and changes nothing; “Continue with the new history” lists main.tex, Writer chosen for it, Continue')

  // Replace the repository's files with Writer's: a file only the repository has goes, main.tex takes Writer's text, the
  // symbolic link Writer cannot hold stays; one ordinary commit on the tip (no force).
  await remoteCommit(dir => fs.writeFile(path.join(dir, 'GIT_FIXTURE_REPO_ONLY.tex'), 'only in the repository\n'), 'Fixture repository-only file')
  const beforeReplace = remoteTip()
  git1 = await openGit(page)
  await git1.getByText('Replace one side', { exact: true }).click()
  await git1.getByRole('button', { name: 'Replace the repository\'s files with Writer\'s...', exact: true }).click()
  await git1.getByText('1 file in the repository will be overwritten and 1 removed; 0 added. Earlier versions stay in its Git history.', { exact: true }).waitFor({ timeout: 90000 })
  const confirmRepository = git1.locator('.lt-git-replace .lt-git-confirm')
  await confirmRepository.getByText('Overwritten:', { exact: true }).waitFor()
  await confirmRepository.locator('li', { hasText: /^main\.tex$/ }).waitFor()
  await confirmRepository.getByText('Removed:', { exact: true }).waitFor()
  await confirmRepository.locator('li', { hasText: /^GIT_FIXTURE_REPO_ONLY\.tex$/ }).waitFor()
  assert.equal(remoteTip(), beforeReplace, 'the preview changes nothing')
  await confirmRepository.getByRole('button', { name: 'Replace', exact: true }).click()
  await git1.getByText('The repository now matches Writer.', { exact: true }).waitFor({ timeout: 90000 })
  await git1.getByText(/^Last synced .+ \(replaced the repository's files\)$/).waitFor()
  assert.equal(git(['--git-dir', bare, 'merge-base', '--is-ancestor', beforeReplace, 'refs/heads/main']), '', 'the old tip is in the new history: never forced')
  assert.throws(() => git(['--git-dir', bare, 'cat-file', '-e', 'refs/heads/main:GIT_FIXTURE_REPO_ONLY.tex']), undefined, 'the repository-only file is removed')
  assert.ok(remoteFile('main.tex').includes('GIT_FIXTURE_MAIN writer line.') && remoteFile('main.tex').includes('GIT_FIXTURE_TYPED'), 'main.tex is Writer\'s text')
  assert.match(git(['--git-dir', bare, 'ls-tree', 'refs/heads/main', '--', 'link.tex']), /^120000 blob /, 'the symbolic link stays')
  await closeGit(page)
  step('Replace one side > “Replace the repository’s files with Writer’s...”: “1 file in the repository will be overwritten and 1 removed; 0 added. …” with main.tex under Overwritten: and the repository-only file under Removed:; Replace: “The repository now matches Writer.” and “Last synced … (replaced the repository’s files)”, the repository-only file is gone and the symlink is still there, no force')

  // Replace Writer's files with the repository's: a file only Writer has goes, a changed file and a new one arrive;
  // nothing is pushed.
  await remoteCommit(async dir => {
    await fs.rm(path.join(dir, 'fig/a.png'))
    await fs.writeFile(path.join(dir, 'sec/intro.tex'), 'GIT_FIXTURE_INTRO replaced from the repository.\n')
    await fs.writeFile(path.join(dir, 'notes.tex'), 'GIT_FIXTURE_NOTES from the repository.\n')
  }, 'Fixture changes for replace')
  const repositoryTip = remoteTip()
  git1 = await openGit(page)
  await git1.getByText('Replace one side', { exact: true }).click()
  await git1.getByRole('button', { name: 'Replace Writer\'s files with the repository\'s...', exact: true }).click()
  await git1.getByText('1 file in Writer will be overwritten and 1 removed; 1 added. Earlier versions stay in History.', { exact: true }).waitFor({ timeout: 90000 })
  const confirmWriter = git1.locator('.lt-git-replace .lt-git-confirm')
  await confirmWriter.locator('li', { hasText: /^sec\/intro\.tex$/ }).waitFor()
  await confirmWriter.locator('li', { hasText: /^fig\/a\.png$/ }).waitFor()
  assert.deepEqual((await tree(projectId)).paths, ['fig/a.png', 'main.tex', 'sec/intro.tex'], 'the preview changes nothing')
  await confirmWriter.getByRole('button', { name: 'Replace', exact: true }).click()
  await git1.getByText('Writer now matches the repository.', { exact: true }).waitFor({ timeout: 90000 })
  await git1.getByText(/^Last synced .+ \(replaced Writer's files\)$/).waitFor()
  assert.deepEqual((await tree(projectId)).paths, ['main.tex', 'notes.tex', 'sec/intro.tex'], 'Writer-only file removed, the new file added')
  assert.equal(await serverText(owner, projectId, 'sec/intro.tex'), 'GIT_FIXTURE_INTRO replaced from the repository.\n')
  assert.equal(remoteTip(), repositoryTip, 'nothing pushed')
  // Looking again: nothing to replace, and no Replace button.
  await git1.getByRole('button', { name: 'Replace Writer\'s files with the repository\'s...', exact: true }).click()
  await git1.getByText('Both sides already match.', { exact: true }).waitFor({ timeout: 90000 })
  assert.equal(await git1.locator('.lt-git-replace .lt-git-confirm').getByRole('button', { name: 'Replace', exact: true }).count(), 0, 'no Replace when both sides match')
  await git1.locator('.lt-git-replace .lt-git-confirm').getByRole('button', { name: 'Cancel', exact: true }).click()
  await git1.getByRole('button', { name: 'Pull', exact: true }).click()
  await git1.getByText('Already up to date.', { exact: true }).waitFor({ timeout: 90000 })
  await closeGit(page)
  step('“Replace Writer’s files with the repository’s...”: “1 file in Writer will be overwritten and 1 removed; 1 added. Earlier versions stay in History.”; Replace: “Writer now matches the repository.” and “Last synced … (replaced Writer’s files)”, fig/a.png removed, notes.tex added, nothing pushed; then “Both sides already match.” without Replace, and Pull is “Already up to date.”')

  // At phone width the Git button steps aside (the titlebar has no room).
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('navigation', { name: 'Writer view' }).waitFor()
  await titlebar(page).getByRole('button', { name: 'More', exact: true }).click()
  await moreItem(page, 'History').waitFor()
  assert.equal(await moreItem(page, 'Git').count(), 0, 'no Git in More on a phone')
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('navigation', { name: 'Writer view' }).waitFor({ state: 'hidden' })
  await titlebar(page).getByRole('button', { name: 'More', exact: true }).click()
  await moreItem(page, 'Git').waitFor()
  await page.keyboard.press('Escape')
  step('phone width: no Git in More; desktop again: it is back')

  // Link sharing as a non-admin owner: the links carry Writer's base path.
  await page.getByRole('button', { name: 'Share', exact: true }).first().click()
  const share = page.getByRole('dialog').first()
  await share.getByRole('button', { name: 'Turn on link sharing' }).click()
  const link = share.locator('.access-token code').first()
  await link.waitFor({ timeout: 20000 })
  // The tokens load after the switch: wait for a whole link (a token, then perhaps #<hash prefix>).
  await page.waitForFunction(() => /\/[A-Za-z0-9]{6,}(#[A-Za-z0-9]*)?$/.test(document.querySelector('.access-token code')?.textContent?.trim() ?? ''), null, { timeout: 20000 })
  const shown = (await link.innerText()).trim()
  // The site address is the profile's public origin plus the base path (native-settings.cjs siteUrl).
  const { publicOrigin } = JSON.parse(await fs.readFile(path.join(runtime, 'runtime-profile.json'), 'utf8'))
  const expected = (publicOrigin || new URL(base).origin).replace(/\/$/, '') + new URL(base).pathname
  assert.ok(shown.startsWith(expected), 'the share link starts with ' + expected + ': ' + shown)
  if (!shown.startsWith(base)) console.log('  (the profile origin differs from the test address: ' + expected + ')')
  await share.getByRole('button', { name: 'Turn off link sharing' }).click().catch(() => {})
  await page.keyboard.press('Escape')
  step('link sharing (non-admin owner) shows links under ' + expected)

  assert.deepEqual(problems, [])
  for (const audit of audits) audit.assertScoped()
  step('no page errors; every browser request stayed under Writer')
  console.log('\nGIT NATIVE PASSED')
} catch (error) {
  for (const [index, context] of contexts.entries()) for (const page of context.pages()) await page.screenshot({ path: path.join(runtime, `git-failure-${index}.png`) }).catch(() => {})
  if (problems.length) console.log('problems:', problems)
  throw error
} finally {
  try {
    for (const id of created) await owner?.context.request.delete(base + 'project/' + id, { headers: { 'X-CSRF-Token': owner.csrf } }).catch(() => {})
    if (owner) await dropFixtureCredentials(owner).catch(() => {})
    if (run) await fs.rm(run, { recursive: true, force: true })
  } finally {
    for (const context of contexts) await context.close().catch(() => {})
    await browser.close(); await mongo.close().catch(() => {})
  }
}

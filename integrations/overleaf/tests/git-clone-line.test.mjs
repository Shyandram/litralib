// A pasted `git clone` line (the one Overleaf's Git menu shows) read as a repository address: only `git clone`, options
// that take no value, -b/--branch <name>, an Overleaf address and an optional folder name; never run. Three copies must
// agree on every case: Writer's server (module/git/address.mjs), Writer's dialogs (module/frontend/git/git-text.mjs, no
// imports) and the library's Writing page (web/public/writing-import.js in the paper-hub worktree, compared when that
// file is present on this machine). The case table is the library's own (web/tests/writing-import.test.mjs).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { readCloneLine as serverRead } from '../module/git/address.mjs'
import { readCloneLine as dialogRead } from '../module/frontend/git/git-text.mjs'

const ID = '0123456789abcdef01234567', REMOTE = 'https://git.overleaf.com/' + ID
const url = `https://git@git.overleaf.com/${ID}`
// [text, name, branch]
const ACCEPTED = [
  [`https://www.overleaf.com/project/${ID}`], [`https://www.overleaf.com/project/${ID}/`], [`https://git.overleaf.com/${ID}`], [`https://git.overleaf.com/${ID}/`],
  [`https://git@git.overleaf.com/${ID}`], [`https://ana.lee@www.overleaf.com/project/${ID}`], [`  https://GIT.Overleaf.COM/${ID.toUpperCase()}  \n`],
  [`git clone https://git@git.overleaf.com/${ID}`], [`git clone https://git@git.overleaf.com/${ID} "My paper"`, 'My paper'], [`git clone https://git@git.overleaf.com/${ID} 'My paper'`, 'My paper'],
  [`git clone https://git.overleaf.com/${ID} my-paper`, 'my-paper'], [`git clone https://git.overleaf.com/${ID} "  Spaced   name  "`, 'Spaced   name'], [`git clone https://git.overleaf.com/${ID} ""`, ''],
  [`git clone https://git.overleaf.com/${ID} "Price $5 & more; ok"`, 'Price $5 & more; ok'], [`git clone https://www.overleaf.com/project/${ID}/ Draft`, 'Draft'],
  [`git clone -b main https://git@git.overleaf.com/${ID}`, '', 'main'], [`git clone --branch draft/v2 https://git@git.overleaf.com/${ID} "E3 IE"`, 'E3 IE', 'draft/v2'],
  [`git clone --branch=main https://git@git.overleaf.com/${ID}`, '', 'main'], [`git clone -b "release-1.0" https://git@git.overleaf.com/${ID}`, '', 'release-1.0'],
  [`git clone --quiet --single-branch -q https://git@git.overleaf.com/${ID}`], [`git clone -q -b main --single-branch https://git@git.overleaf.com/${ID} 'Thesis'`, 'Thesis', 'main'],
  [`git clone --verbose --progress --no-tags --no-single-branch -v https://git@git.overleaf.com/${ID}`], [`git   clone\thttps://git@git.overleaf.com/${ID}    paper`, 'paper'],
  [`git clone "https://git@git.overleaf.com/${ID}"`], [`git clone https://git@git.overleaf.com/${ID} "${'n'.repeat(200)}"`, 'n'.repeat(150)],
]
const REFUSED = [
  undefined, null, 5, {}, '', '   ', 'hello', ID, 'git clone', `git clone ${ID}`,
  'https://github.com/ana/paper', 'git clone https://github.com/ana/paper', 'git@github.com:ana/paper.git',
  `http://git.overleaf.com/${ID}`, `https://git.overleaf.com/${ID}.git`, `https://evil.example/git.overleaf.com/${ID}`, `https://git.overleaf.com.evil.example/${ID}`,
  `https://ana:secret@git.overleaf.com/${ID}`, `https://git.overleaf.com/${ID.slice(1)}`, `https://git.overleaf.com/${ID}0`, `https://www.overleaf.com/read/${ID}`,
  `https://git.overleaf.com/${ID}?x=1`, `https://git.overleaf.com/${ID}#x`, `https://overleaf.com/project/${ID}`, `ssh://git@git.overleaf.com/${ID}`,
  `git pull ${url}`, `git fetch ${url}`, `sudo git clone ${url}`, `Git clone ${url}`, `"git" clone ${url}`, `git "clone" ${url}`, `cd x; git clone ${url}`,
  `git clone ${url}; rm -rf ~`, `git clone ${url} && cd paper`, `git clone ${url}&`, `git clone ${url} | sh`, `git clone ${url} $(whoami)`, `git clone ${url} \`id\``,
  `git clone ${url} > out`, `git clone ${url} < in`, `git clone ${url} $HOME`, `git clone ${url} a\\ b`, `git clone ${url} a(b)`, `git clone ${url} *`, `git clone ${url} ~`,
  `git clone ${url} a b`, `git clone ${url} "My paper" extra`,
  `git clone --depth 1 ${url}`, `git clone --depth=1 ${url}`, `git clone -c core.sshCommand=x ${url}`, `git clone --config=x=y ${url}`, `git clone --upload-pack=x ${url}`,
  `git clone --template=x ${url}`, `git clone --recurse-submodules ${url}`, `git clone -- ${url}`, `git clone --bare ${url}`, `git clone -x ${url}`,
  `git clone -b ${url}`, 'git clone -b', `git clone --branch= ${url}`, `git clone -b ..bad ${url}`, `git clone -b -x ${url}`, `git clone -b main -b dev ${url}`,
  `git clone -b "a b" ${url}`, `git clone -b 'x;y' ${url}`, `git clone --branch=a..b ${url}`, `git clone -b main. ${url}`, `git clone -b main.lock ${url}`,
  `git clone ${url} --quiet`, `git clone ${url} -q`, `git clone ${url} "unterminated`, `git clone ${url} 'unterminated`, `git clone ${url} "a"b`, `git clone ${url} a"b"`,
  `git clone ${url}\nrm -rf ~`, `git clone ${url} "line\nbreak"`, `git clone ${url} "nul\u0000"`, `git clone ${url} ${'x'.repeat(2100)}`,
  // Writer's own extra forms are addresses, not lines the library reads: still refused here.
  `https://www.overleaf.com/git/${ID}`, 'file:///tmp/repo.git', 'git clone file:///tmp/repo.git',
]
const ALL = [...ACCEPTED.map(([text]) => text), ...REFUSED]

test('Writer\'s server reads every accepted form and refuses every other', () => {
  for (const [text, name = '', branch = ''] of ACCEPTED) assert.deepEqual(serverRead(text), { remote: REMOTE, name, branch }, JSON.stringify(text))
  for (const text of REFUSED) assert.equal(serverRead(text), null, JSON.stringify(text))
})

test('Writer\'s dialogs read exactly as Writer\'s server does', () => {
  for (const text of ALL) assert.deepEqual(dialogRead(text), serverRead(text), JSON.stringify(text))
})

// The library's copy: this repository's web/ (public layout) or LITRALIB_LIBRARY_SOURCE/web.
const LIBRARY = path.join(process.env.LITRALIB_LIBRARY_SOURCE || path.resolve(import.meta.dirname, '../../..'), 'web/public/writing-import.js')
test('the library\'s Writing page reads exactly as Writer does', { skip: fs.existsSync(LIBRARY) ? false : 'the library checkout is not on this machine' }, async () => {
  const { readCloneLine: libraryRead } = await import(LIBRARY)
  for (const text of ALL) assert.deepEqual(serverRead(text), libraryRead(text), JSON.stringify(text))
})

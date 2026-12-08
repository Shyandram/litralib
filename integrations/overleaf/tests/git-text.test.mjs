// The Git dialogs' wording and small decisions (module/frontend/git/git-text.mjs): result summaries for each status,
// skip reasons in plain words, the last-sync line, the project name a repository address suggests, which saved
// access fits an address, whose job is running, and the wording that depends on the hosts in use (GitHub only when the
// server says so).
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CONFLICT_TITLE, KEPT_TITLE, SKIPPED_TITLE, CHANGED_TITLE, REWRITTEN_TEXT, CONTINUE_REWRITTEN, WRITER_ONLY_TITLE, TOKEN_HELP, ADD_LABEL, addKinds, addressHint, canAddKind, cleanHosts,
  credentialLine, credentialsFor, defaultProjectName, fits, hostOf, pastedFields, newProjectWords,
  jobLine, lastSyncLine, moreLine, personName, reasonText, resultView, skippedItems, skippedLine,
  ALL_WRITER, ALL_REPOSITORY, CONTINUE, SIDE_LABEL, TOGETHER_TITLE, allChosen, chooseAll, choiceOf, choose, chooseRow, conflictRows, conflictsMoreLine, preferBody, rowChoice, rowLabel,
  REPLACE_TITLE, REPLACE_BUTTON, REPLACE_CONFIRM, MATCH_TEXT, OVERWRITTEN_TITLE, REMOVED_TITLE, REPLACED_LINE, bothMatch, replaceConfirm, replaceSamples, replaceSide, replaceSummary,
} from '../module/frontend/git/git-text.mjs'

const empty = { changed: [], kept: [], conflicts: [], skipped: [], pushed: false }

test('the list titles are the spec wording', () => {
  assert.equal(CONFLICT_TITLE, 'These files changed in both places:')
  assert.equal(KEPT_TITLE, 'Left as they are because they were edited meanwhile:')
  assert.equal(SKIPPED_TITLE, 'Not brought into Writer:')
  assert.equal(CHANGED_TITLE, 'Changed in Writer:')
})

test('a finished pull or push: its line and the lists that are not empty', () => {
  assert.deepEqual(resultView('pull', { ...empty, status: 'done' }), { line: 'Pulled.', conflicts: [], lists: [] })
  assert.deepEqual(resultView('push', { ...empty, status: 'done', pushed: true }), { line: 'Pushed.', conflicts: [], lists: [] })
  assert.deepEqual(resultView('push', { ...empty, status: 'done', pushed: false }).line, 'Nothing new to push.')
  const view = resultView('pull', { ...empty, status: 'done', changed: ['main.tex', 'sec/intro.tex'], kept: ['notes.tex'], skipped: [{ path: 'link.tex', reason: 'link' }] })
  assert.deepEqual(view.lists, [
    { title: 'Changed in Writer:', items: ['main.tex', 'sec/intro.tex'] },
    { title: 'Left as they are because they were edited meanwhile:', items: ['notes.tex'] },
    { title: 'Not brought into Writer:', items: ['link.tex (a symbolic link)'] },
  ])
})

test('up to date, retry and conflict', () => {
  assert.equal(resultView('pull', { ...empty, status: 'up-to-date' }).line, 'Already up to date.')
  assert.equal(resultView('push', { ...empty, status: 'up-to-date' }).line, 'Already up to date.')
  assert.equal(resultView('push', { ...empty, status: 'retry' }).line, 'The repository changed again. Try once more.')
  const conflict = resultView('push', { ...empty, status: 'conflict', conflicts: ['main.tex'] })
  assert.equal(conflict.line, 'These files changed in both places:')
  assert.deepEqual(conflict.conflicts, ['main.tex'])
  assert.deepEqual(conflict.lists, [])
  // Skipped paths are listed whatever the status.
  assert.deepEqual(resultView('pull', { ...empty, status: 'up-to-date', skipped: [{ path: 'm', reason: 'submodule' }] }).lists, [{ title: 'Not brought into Writer:', items: ['m (a submodule)'] }])
  // Missing fields do not throw.
  assert.deepEqual(resultView('pull', { status: 'done' }), { line: 'Pulled.', conflicts: [], lists: [] })
  assert.equal(resultView('pull', null).line, '')
})

test('a rewritten repository history: the explanation, the way on, and Writer\'s files the new history lacks', () => {
  assert.equal(REWRITTEN_TEXT, 'The repository\'s history was rewritten. Writer will line up with the new history; files that differ will be listed.')
  assert.equal(CONTINUE_REWRITTEN, 'Continue with the new history')
  assert.equal(WRITER_ONLY_TITLE, 'In Writer but not in the repository\'s new history:')
  assert.deepEqual(resultView('push', { ...empty, status: 'rewritten', writerOnly: ['oops.tex'] }), { line: REWRITTEN_TEXT, conflicts: [], lists: [{ title: WRITER_ONLY_TITLE, items: ['oops.tex'] }], rewritten: true })
  assert.deepEqual(resultView('pull', { ...empty, status: 'rewritten' }), { line: REWRITTEN_TEXT, conflicts: [], lists: [], rewritten: true })
  assert.equal(resultView('pull', { ...empty, status: 'done', writerOnly: ['x'] }).rewritten, undefined)
})

test('a long list ends with how many more there are', () => {
  assert.equal(moreLine(5), '...and 5 more')
  assert.deepEqual(resultView('pull', { ...empty, status: 'done', skipped: [{ path: 'a', reason: 'link' }], skippedMore: 3 }).lists, [{ title: 'Not brought into Writer:', items: ['a (a symbolic link)', '...and 3 more'] }])
  assert.deepEqual(resultView('push', { ...empty, status: 'rewritten', writerOnly: ['x'], writerOnlyMore: 2 }).lists, [{ title: WRITER_ONLY_TITLE, items: ['x', '...and 2 more'] }])
  assert.deepEqual(skippedItems([{ path: 'b', reason: 'name' }], 0), ['b (a name Writer cannot use)'])
  assert.deepEqual(skippedItems([{ path: 'b', reason: 'name' }], 'x'), ['b (a name Writer cannot use)'])
  assert.deepEqual(skippedItems(null, 7), ['...and 7 more'])
})

test('every skip reason in plain words', () => {
  assert.equal(reasonText('link'), 'a symbolic link')
  assert.equal(reasonText('submodule'), 'a submodule')
  assert.equal(reasonText('too large'), 'too large for Writer')
  assert.equal(reasonText('too many files'), 'over the 2000-file limit')
  assert.equal(reasonText('name'), 'a name Writer cannot use')
  assert.equal(reasonText('not written'), 'Writer could not save it')
  assert.equal(reasonText('something new'), 'not supported in Writer')
  assert.equal(skippedLine({ path: 'data/big.bin', reason: 'too large' }), 'data/big.bin (too large for Writer)')
})

test('the last-sync line', () => {
  const format = at => 'DATE(' + at + ')'
  assert.equal(lastSyncLine(null, format), 'Not synced yet')
  assert.equal(lastSyncLine(undefined), 'Not synced yet')
  assert.equal(lastSyncLine({ at: '2026-11-10T08:00:00.000Z', name: 'Ada Lovelace', action: 'pull', commit: 'abc' }, format), 'Last synced DATE(2026-11-10T08:00:00.000Z) by Ada Lovelace (pull)')
  assert.match(lastSyncLine({ at: '2026-11-10T08:00:00.000Z', name: 'Ada', action: 'clone' }), /^Last synced .+ by Ada \(clone\)$/)
  // A replace in words, not its action name; clone, pull and push stay as they are; anything else is a sync.
  const at = '2026-11-10T08:00:00.000Z'
  assert.equal(lastSyncLine({ at, name: 'Ada', action: 'replace-writer' }, format), `Last synced DATE(${at}) by Ada (replaced Writer's files)`)
  assert.equal(lastSyncLine({ at, name: 'Ada', action: 'replace-repository' }, format), `Last synced DATE(${at}) by Ada (replaced the repository's files)`)
  for (const action of ['clone', 'pull', 'push']) assert.equal(lastSyncLine({ at, name: 'Ada', action }, format), `Last synced DATE(${at}) by Ada (${action})`)
  for (const action of [undefined, '', 'replace-both', '__proto__', 'toString']) assert.equal(lastSyncLine({ at, name: 'Ada', action }, format), `Last synced DATE(${at}) by Ada (sync)`, String(action))
})

test('the project name a repository address suggests', () => {
  assert.equal(defaultProjectName('git@github.com:owner/my-paper.git'), 'my-paper')
  assert.equal(defaultProjectName('git@github.com:owner/my-paper'), 'my-paper')
  assert.equal(defaultProjectName('ssh://git@github.com/owner/thesis.git'), 'thesis')
  assert.equal(defaultProjectName('https://github.com/owner/thesis/'), 'thesis')
  assert.equal(defaultProjectName('  https://git.overleaf.com/0123456789abcdef01234567  '), '0123456789abcdef01234567')
  assert.equal(defaultProjectName('file:///tmp/root/run-1/paper.git'), 'paper')
  assert.equal(defaultProjectName(''), '')
  assert.equal(defaultProjectName('git@github.com:'), '')
  assert.equal(defaultProjectName('.git'), '')
  assert.equal(defaultProjectName('x/' + 'a'.repeat(300)).length, 150)
})

test('which host an address names, and which saved access fits it', () => {
  assert.equal(hostOf('git@github.com:o/n.git'), 'github')
  assert.equal(hostOf('ssh://git@github.com/o/n'), 'github')
  assert.equal(hostOf('https://github.com/o/n'), 'github')
  assert.equal(hostOf('https://git.overleaf.com/0123456789abcdef01234567'), 'overleaf')
  assert.equal(hostOf('https://git@git.overleaf.com/0123456789abcdef01234567'), 'overleaf')
  assert.equal(hostOf('https://www.overleaf.com/project/0123456789abcdef01234567'), 'overleaf')
  assert.equal(hostOf('file:///tmp/x.git'), 'test')
  assert.equal(hostOf('https://gitlab.com/o/n'), null)
  assert.equal(hostOf(''), null)
  // A pasted git clone line names Overleaf (the address in it).
  assert.equal(hostOf('git clone https://git@git.overleaf.com/0123456789abcdef01234567 "My paper"'), 'overleaf')
  assert.equal(hostOf('  git clone -b main https://git@git.overleaf.com/0123456789abcdef01234567'), 'overleaf')
  assert.equal(hostOf('git clone https://github.com/o/n'), null)
  assert.equal(fits('ssh', 'github'), true)
  assert.equal(fits('overleaf', 'github'), false)
  assert.equal(fits('overleaf', 'overleaf'), true)
  assert.equal(fits('ssh', 'overleaf'), false)
  assert.equal(fits('ssh', 'test'), true)
  assert.equal(fits('overleaf', 'test'), true)
  assert.equal(fits('ssh', null), true)
  const saved = [{ id: 'a', kind: 'ssh' }, { id: 'b', kind: 'overleaf' }]
  assert.deepEqual(credentialsFor(saved, 'git@github.com:o/n.git').map(item => item.id), ['a'])
  assert.deepEqual(credentialsFor(saved, 'https://git.overleaf.com/0123456789abcdef01234567').map(item => item.id), ['b'])
  assert.deepEqual(credentialsFor(saved, 'file:///tmp/x.git').map(item => item.id), ['a', 'b'])
  assert.deepEqual(credentialsFor(saved, '').map(item => item.id), ['a', 'b'])
  assert.deepEqual(credentialsFor(null, 'git@github.com:o/n'), [])
  assert.deepEqual(credentialsFor(saved, 'git clone https://git@git.overleaf.com/0123456789abcdef01234567').map(item => item.id), ['b'])
})

test('a saved access is shown as label, kind, fingerprint (keys) and date', () => {
  const format = at => 'D' + at.slice(0, 10)
  assert.equal(credentialLine({ label: 'Laptop', kind: 'ssh', fingerprint: 'SHA256:abc', createdAt: '2026-11-10T01:02:03Z' }, format), 'Laptop · SSH key · SHA256:abc · Added D2026-11-10')
  assert.equal(credentialLine({ label: 'Overleaf', kind: 'overleaf', fingerprint: 'SHA256:zzz', createdAt: '2026-11-10T01:02:03Z' }, format), 'Overleaf · Overleaf token · Added D2026-11-10')
  assert.equal(credentialLine({ label: 'K', kind: 'ssh', fingerprint: 'SHA256:abc' }, format), 'K · SSH key · SHA256:abc')
})

test('whose job is running: the same name the server records, and the server\'s word on whether it is mine', () => {
  assert.equal(personName({ first_name: 'Ada', last_name: 'Lovelace', email: 'ada@example.org' }), 'Ada Lovelace')
  assert.equal(personName({ first_name: ' Ada ', last_name: '', email: 'ada@example.org' }), 'Ada')
  assert.equal(personName({ email: 'ada@example.org' }), 'ada')
  assert.equal(personName(null), 'Writer')
  // Whose job it is comes from the server (mine), never from comparing display names: two people can share one.
  assert.equal(jobLine(null), '')
  assert.equal(jobLine({ state: 'done', by: 'Ada', mine: false }), '')
  assert.equal(jobLine({ state: 'running', by: 'Ada', mine: true }), 'Working...')
  assert.equal(jobLine({ state: 'running', mine: false }), 'Working...')
  assert.equal(jobLine({ state: 'running', by: 'Grace Hopper', mine: false }), 'Grace Hopper is syncing...')
  assert.equal(jobLine({ state: 'running', by: 'Ada', mine: false }), 'Ada is syncing...')
})

test('the hosts in use: Overleaf only unless the server names GitHub too', () => {
  assert.deepEqual(cleanHosts(['overleaf']), ['overleaf'])
  assert.deepEqual(cleanHosts(['github', 'overleaf']), ['github', 'overleaf'])
  assert.deepEqual(cleanHosts(['overleaf', 'github', 'gitlab', 'github']), ['github', 'overleaf'])
  for (const value of [undefined, null, 'github', {}, [], ['gitlab']]) assert.deepEqual(cleanHosts(value), ['overleaf'], JSON.stringify(value))
})

test('Overleaf only: the address hint, the one kind to add, and no GitHub or SSH anywhere', () => {
  const only = ['overleaf']
  assert.equal(addressHint(only), 'Overleaf: https://git.overleaf.com/<project id>, with a git token from your Overleaf account settings. You can paste the git clone line from Overleaf\'s Git menu.')
  assert.equal(canAddKind('overleaf', only), true)
  assert.equal(canAddKind('ssh', only), false)
  assert.deepEqual(addKinds(only), ['overleaf'])
  assert.deepEqual(addKinds(only).map(kind => ADD_LABEL[kind]), ['Add Overleaf token'])
  assert.equal(TOKEN_HELP, 'Paste a git authentication token from Overleaf (Account settings > Git integration). It is stored encrypted and never shown again.')
  for (const text of [addressHint(only), TOKEN_HELP, ...addKinds(only).map(kind => ADD_LABEL[kind])]) assert.ok(!/GitHub|SSH/.test(text), text)
  // Anything the server did not send is read as Overleaf only.
  for (const value of [undefined, null, 'github', []]) {
    assert.equal(addressHint(value), addressHint(only))
    assert.equal(canAddKind('ssh', value), false)
    assert.deepEqual(addKinds(value), ['overleaf'])
  }
  assert.equal(canAddKind('password', only), false)
})

test('GitHub on: everything as before', () => {
  const both = ['github', 'overleaf']
  assert.equal(addressHint(both), 'GitHub: git@github.com:owner/name.git with an SSH key. Overleaf: https://git.overleaf.com/<project id> with a git token.')
  assert.equal(canAddKind('ssh', both), true)
  assert.equal(canAddKind('overleaf', both), true)
  assert.deepEqual(addKinds(both).map(kind => ADD_LABEL[kind]), ['Add SSH key', 'Add Overleaf token'])
})

test('a choice per conflicted file: the wording, for-all, one row at a time, and what Continue sends', () => {
  assert.equal(ALL_WRITER, 'Use Writer\'s for all')
  assert.equal(ALL_REPOSITORY, 'Use the repository\'s for all')
  assert.equal(CONTINUE, 'Continue')
  assert.deepEqual(SIDE_LABEL, { writer: 'Writer', repository: 'Repository' })
  const files = ['main.tex', 'fig/a.png', '__proto__']
  // Nothing is chosen at first.
  assert.equal(choiceOf({}, 'main.tex'), '')
  assert.equal(choiceOf({}, '__proto__'), '')
  assert.equal(choiceOf(null, 'main.tex'), '')
  assert.equal(allChosen(files, {}), false)
  assert.equal(preferBody(files, {}), null)
  let choices = choose({}, 'main.tex', 'writer')
  assert.equal(choiceOf(choices, 'main.tex'), 'writer')
  assert.equal(allChosen(files, choices), false)
  choices = choose(choose(choices, 'fig/a.png', 'repository'), '__proto__', 'repository')
  assert.equal(allChosen(files, choices), true)
  assert.equal(JSON.stringify(preferBody(files, choices)), '{"main.tex":"writer","fig/a.png":"repository","__proto__":"repository"}')
  assert.equal(Object.keys(preferBody(files, choices)).length, 3)
  // A choice for a file that is no longer listed is not sent.
  assert.deepEqual(Object.keys(preferBody(['main.tex'], choices)), ['main.tex'])
  // For all: every listed file, replacing earlier choices.
  assert.equal(JSON.stringify(chooseAll(files, 'repository')), '{"main.tex":"repository","fig/a.png":"repository","__proto__":"repository"}')
  assert.equal(allChosen(files, chooseAll(files, 'writer')), true)
  // Not a side: ignored.
  assert.equal(choiceOf(choose({}, 'main.tex', 'mine'), 'main.tex'), '')
  assert.equal(allChosen([], {}), false)
})

test('a conflict view lists the files to choose for, whatever the action', () => {
  assert.deepEqual(resultView('push', { ...empty, status: 'conflict', conflicts: ['b.tex', 'a.tex'] }).conflicts, ['b.tex', 'a.tex'])
})

test('paths of one conflict are one row with one choice; the rest a row each, in the list\'s order', () => {
  assert.equal(TOGETHER_TITLE, 'These belong together (a file was renamed or moved):')
  const conflicts = ['a.tex', 'b.tex', 'c.tex', 'main.tex', 'z.tex'], groups = [['a.tex', 'c.tex', 'z.tex']]
  const view = resultView('pull', { ...empty, status: 'conflict', conflicts, groups })
  assert.deepEqual(view.groups, groups)
  assert.equal(resultView('pull', { ...empty, status: 'conflict', conflicts }).groups, undefined)
  assert.equal(resultView('pull', { ...empty, status: 'done', groups }).groups, undefined)
  const rows = conflictRows(view.conflicts, view.groups)
  assert.deepEqual(rows, [{ paths: ['a.tex', 'c.tex', 'z.tex'], together: true }, { paths: ['b.tex'], together: false }, { paths: ['main.tex'], together: false }])
  assert.deepEqual(rows.map(rowLabel), ['These belong together (a file was renamed or moved): a.tex, c.tex, z.tex', 'b.tex', 'main.tex'])
  // A group path the list does not have, a path in two groups, a one-path group, or no groups: never a lost or doubled row.
  assert.deepEqual(conflictRows(['a.tex', 'b.tex'], [['a.tex', 'gone.tex'], ['b.tex']]), [{ paths: ['a.tex'], together: false }, { paths: ['b.tex'], together: false }])
  assert.deepEqual(conflictRows(['a.tex', 'b.tex', 'c.tex'], [['b.tex', 'a.tex'], ['b.tex', 'c.tex']]), [{ paths: ['a.tex', 'b.tex'], together: true }, { paths: ['c.tex'], together: false }])
  assert.deepEqual(conflictRows(['a.tex'], 'nope'), [{ paths: ['a.tex'], together: false }])
  // One choice sets every path of the row; the row shows a side only when all its paths have it.
  let choices = chooseRow({}, rows[0], 'repository')
  assert.deepEqual(choices, { 'a.tex': 'repository', 'c.tex': 'repository', 'z.tex': 'repository' })
  assert.equal(rowChoice(choices, rows[0]), 'repository')
  assert.equal(rowChoice(choose(choices, 'c.tex', 'writer'), rows[0]), '')
  assert.equal(rowChoice(choices, rows[1]), '')
  choices = chooseRow(chooseRow(choices, rows[1], 'writer'), rows[2], 'writer')
  assert.equal(allChosen(conflicts, choices), true)
  assert.deepEqual(preferBody(conflicts, choices), { 'a.tex': 'repository', 'b.tex': 'writer', 'c.tex': 'repository', 'main.tex': 'writer', 'z.tex': 'repository' })
})

test('a conflict list cut short: how many more, the server\'s sentence, and Continue sends one side for all or nothing', () => {
  const files = ['a.tex', 'b.tex']
  const view = resultView('pull', { status: 'conflict', conflicts: files, conflictsMore: 7, message: 'Choose one side for all of them.', changed: [], kept: [], skipped: [] })
  assert.deepEqual(view, { line: CONFLICT_TITLE, conflicts: files, lists: [], conflictsMore: 7, note: 'Choose one side for all of them.' })
  assert.equal(conflictsMoreLine(7), '...and 7 more; choose one side for all, or Pull again after sorting these out.')
  // Every row the same side: the one-word form, which covers the files not listed too.
  assert.equal(preferBody(files, chooseAll(files, 'repository'), 7), 'repository')
  assert.equal(preferBody(files, chooseAll(files, 'writer'), 7), 'writer')
  // Mixed sides cannot be sent for a list that was cut.
  assert.equal(preferBody(files, { 'a.tex': 'writer', 'b.tex': 'repository' }, 7), null)
  assert.equal(preferBody(files, { 'a.tex': 'writer' }, 7), null)
  // A whole list keeps the per-file form, so a file that turned up since is asked about again.
  assert.deepEqual(preferBody(files, chooseAll(files, 'writer')), { 'a.tex': 'writer', 'b.tex': 'writer' })
  assert.deepEqual(preferBody(files, chooseAll(files, 'writer'), 0), { 'a.tex': 'writer', 'b.tex': 'writer' })
  // Not a conflict, or no count / no sentence: neither is there.
  assert.deepEqual(resultView('pull', { status: 'done', conflictsMore: 7, message: 'x', changed: [], kept: [], skipped: [] }), { line: 'Pulled.', conflicts: [], lists: [] })
  assert.deepEqual(resultView('pull', { status: 'conflict', conflicts: files, conflictsMore: -1, message: 5 }), { line: CONFLICT_TITLE, conflicts: files, lists: [] })
})

test('replace one side: the wording, the summary with its counts, and when both sides already match', () => {
  assert.equal(REPLACE_TITLE, 'Replace one side')
  assert.deepEqual(REPLACE_BUTTON, { writer: 'Replace Writer\'s files with the repository\'s...', repository: 'Replace the repository\'s files with Writer\'s...' })
  assert.equal(REPLACE_CONFIRM, 'Replace')
  assert.equal(OVERWRITTEN_TITLE, 'Overwritten:'); assert.equal(REMOVED_TITLE, 'Removed:')
  const preview = { status: 'ready', overwrite: 3, remove: 2, add: 4, sample: { overwrite: ['a', 'b', 'c'], remove: ['d', 'e'] } }
  assert.equal(replaceSummary('writer', preview), '3 files in Writer will be overwritten and 2 removed; 4 added. Earlier versions stay in History.')
  assert.equal(replaceSummary('repository', preview), '3 files in the repository will be overwritten and 2 removed; 4 added. Earlier versions stay in its Git history.')
  assert.equal(MATCH_TEXT, 'Both sides already match.')
  const none = { status: 'ready', overwrite: 0, remove: 0, add: 0, sample: { overwrite: [], remove: [] } }
  assert.equal(bothMatch(none), true); assert.equal(bothMatch(preview), false); assert.equal(bothMatch({ ...none, add: 1 }), false)
  for (const side of ['writer', 'repository']) assert.equal(replaceSummary(side, none), 'Both sides already match.')
  assert.equal(replaceSummary('writer', { overwrite: 0, remove: 0, add: 2 }), '0 files in Writer will be overwritten and 0 removed; 2 added. Earlier versions stay in History.')
  // One file is "1 file".
  assert.equal(replaceSummary('writer', { overwrite: 1, remove: 1, add: 1 }), '1 file in Writer will be overwritten and 1 removed; 1 added. Earlier versions stay in History.')
  assert.equal(replaceSummary('repository', { overwrite: 1, remove: 1, add: 0 }), '1 file in the repository will be overwritten and 1 removed; 0 added. Earlier versions stay in its Git history.')
  assert.equal(replaceSummary('repository', { overwrite: 2, remove: 1, add: 0 }), '2 files in the repository will be overwritten and 1 removed; 0 added. Earlier versions stay in its Git history.')
  // What Replace sends: the counts shown and the preview's check (which decides).
  assert.deepEqual(replaceConfirm({ ...preview, check: 'ab'.repeat(32) }), { overwrite: 3, remove: 2, add: 4, check: 'ab'.repeat(32) })
  assert.deepEqual(replaceConfirm(preview), { overwrite: 3, remove: 2, add: 4 }, 'no check from the server: none sent (the server refuses it)')
  assert.deepEqual(replaceConfirm({ overwrite: 'x', remove: -1 }), { overwrite: 0, remove: 0, add: 0 })
  assert.equal(replaceSummary('writer', null), 'Both sides already match.')
})

test('replace one side: the sample paths, with how many more there are', () => {
  assert.deepEqual(replaceSamples({ overwrite: 3, remove: 2, add: 0, sample: { overwrite: ['a', 'b', 'c'], remove: ['d', 'e'] } }), [{ title: 'Overwritten:', items: ['a', 'b', 'c'] }, { title: 'Removed:', items: ['d', 'e'] }])
  const twenty = Array.from({ length: 20 }, (_, n) => 'f' + n + '.tex')
  assert.deepEqual(replaceSamples({ overwrite: 25, remove: 0, add: 0, sample: { overwrite: twenty, remove: [] } }), [{ title: 'Overwritten:', items: [...twenty, '...and 5 more'] }])
  assert.deepEqual(replaceSamples({ overwrite: 0, remove: 21, add: 0, sample: { overwrite: [], remove: twenty } }), [{ title: 'Removed:', items: [...twenty, '...and 1 more'] }])
  assert.deepEqual(replaceSamples({ overwrite: 0, remove: 0, add: 7 }), [])
  assert.deepEqual(replaceSamples(null), [])
})

test('a finished replace: its line and the kept and skipped lists', () => {
  assert.equal(replaceSide('replace-writer'), 'writer'); assert.equal(replaceSide('replace-repository'), 'repository'); assert.equal(replaceSide('pull'), null)
  assert.deepEqual(REPLACED_LINE, { writer: 'Writer now matches the repository.', repository: 'The repository now matches Writer.' })
  const done = { ...empty, status: 'done', changed: ['a.tex', 'b.tex'], kept: ['main.tex'], skipped: [{ path: 'link.tex', reason: 'link' }], overwrite: 1, remove: 1, add: 0 }
  assert.deepEqual(resultView('replace-writer', done), { line: 'Writer now matches the repository.', conflicts: [], lists: [{ title: KEPT_TITLE, items: ['main.tex'] }, { title: SKIPPED_TITLE, items: ['link.tex (a symbolic link)'] }] })
  assert.deepEqual(resultView('replace-repository', { ...empty, status: 'done', pushed: true }), { line: 'The repository now matches Writer.', conflicts: [], lists: [] })
  assert.equal(resultView('replace-repository', { ...empty, status: 'retry' }).line, 'The repository changed again. Try once more.')
  assert.equal(resultView('replace-writer', { ...empty, status: 'rewritten', writerOnly: ['x'] }).rewritten, true)
})

test('what a pasted address fills in: the line\'s folder name and branch, else the name the address suggests', () => {
  const ID = '0123456789abcdef01234567'
  assert.deepEqual(pastedFields(`git clone -b draft https://git@git.overleaf.com/${ID} "My paper"`), { name: 'My paper', branch: 'draft' })
  assert.deepEqual(pastedFields(`git clone https://git@git.overleaf.com/${ID}`), { name: ID, branch: '' })
  assert.deepEqual(pastedFields(`git clone https://git@git.overleaf.com/${ID} ""`), { name: ID, branch: '' })
  assert.deepEqual(pastedFields('git@github.com:owner/my-paper.git'), { name: 'my-paper', branch: '' })
  assert.deepEqual(pastedFields('file:///tmp/root/paper.git'), { name: 'paper', branch: '' })
  // A line Writer does not read fills in nothing (the server says why).
  assert.deepEqual(pastedFields(`git clone https://git@git.overleaf.com/${ID}; rm -rf ~`), { name: '', branch: '' })
  assert.deepEqual(pastedFields(''), { name: '', branch: '' })
})

test('New project wording: Import from Overleaf while only Overleaf is in use (and until the hosts are known), From Git with GitHub', () => {
  const overleaf = { menu: 'Import from Overleaf...', title: 'Import from Overleaf', button: 'Import' }
  for (const hosts of [['overleaf'], undefined, null, [], ['gitlab']]) assert.deepEqual(newProjectWords(hosts), overleaf, JSON.stringify(hosts))
  assert.deepEqual(newProjectWords(['github', 'overleaf']), { menu: 'From Git...', title: 'New project from Git', button: 'Create' })
})

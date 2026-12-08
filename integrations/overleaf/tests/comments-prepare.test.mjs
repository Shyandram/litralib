// "@Agent" in comment threads (Agent Release 3): the reply box, the Agent badge and the Agent user's id reach the
// pinned review panel through patches that match exactly once, in the order prepare.mjs applies them, and a checkout
// prepared by the release before (no such patches) is upgraded in place instead of refused.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import commentsPatches from '../comments-patches.mjs'
import shellPatches from '../shell-patches.mjs'
import { REPLY_PLACEHOLDER } from '../module/frontend/comment-agent-text.mjs'

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..')
const upstream = path.join(root, '../../../overleaf-writing-upstream')
const pin = JSON.parse(await fs.readFile(path.join(root, 'upstream.json'), 'utf8')).commit
const show = file => execFileSync('git', ['show', `${pin}:${file}`], { cwd: upstream, encoding: 'utf8' })
const REPLY = 'services/web/frontend/js/features/review-panel/components/review-panel-comment-content.tsx'
const USER = 'services/web/frontend/js/features/review-panel/components/review-panel-entry-user.tsx'
const META = 'services/web/app/views/project/editor/_meta.pug'
const hunks = (patches, file) => patches.filter(([name]) => name === file).flatMap(([, replacements]) => replacements)
// The file as prepare.mjs leaves it: every hunk's anchor must be there exactly once when its turn comes.
function apply(file, replacements, text = show(file)) {
  for (const [before, after] of replacements) {
    assert.equal(text.split(before).length, 2, `${file}: ${before}`)
    text = text.replace(before, () => after)
  }
  return text
}

test('the reply box routes "@Agent" replies to the Agent and offers Ask or Suggest a fix', async () => {
  const replacements = hunks(commentsPatches, REPLY)
  assert.equal(replacements.length, 7)
  const patched = apply(REPLY, replacements)
  const imported = patched.match(/import \{ useCommentAgent, CommentAgentChoices \} from '((?:\.\.\/){5}modules\/litralib\/frontend\/comment-agent)'/)
  assert.ok(imported, 'the import')
  assert.ok((await fs.stat(path.join(root, 'module/frontend/comment-agent.jsx'))).isFile())
  assert.match(patched, /const agent = useCommentAgent\(comment\.op\.t, content\)/)
  assert.match(patched, /agent\.enabled && agent\.addressed \? agent\.submit\(value\) : onReply\(value\)/)
  assert.match(patched, /if \(posted !== false\) commentInputRef\.current\?\.clear\(\)/)
  assert.match(patched, /\[onReply, submitting, agent\]/)
  assert.match(patched, /placeholder=\{agent\.placeholder \?\? t\('reply'\)\}/)
  // The input reads its placeholder once, when it mounts: it is mounted again when the placeholder changes.
  assert.match(patched, /<MentionsInput\n {12}key=\{agent\.inputKey\}\n {12}ref=\{commentInputRef\}/)
  assert.match(patched, /disabled=\{submitting\}\n {10}\/>\n {8}\)\}\n {8}<CommentAgentChoices agent=\{agent\} \/>/)
  // Nothing else in the file moved.
  assert.equal(patched.split('\n').length - show(REPLY).split('\n').length, 4)
})

test('the placeholder that names @Agent is the shared text, and only the hook supplies it', async () => {
  const source = await fs.readFile(path.join(root, 'module/frontend/comment-agent.jsx'), 'utf8')
  assert.match(source, /import \{ REPLY_PLACEHOLDER, parseAgentMention, replyBoxKey \} from '\.\/comment-agent-text\.mjs'/)
  assert.match(source, /placeholder: enabled \? REPLY_PLACEHOLDER : undefined/)
  assert.equal(REPLY_PLACEHOLDER, 'Reply… (type @Agent to ask the Agent)')
})

test('the Agent user is badged by id, and the id reaches the page as a meta tag', () => {
  const user = apply(USER, hunks(commentsPatches, USER))
  assert.match(user, /import getMeta from '@\/utils\/meta'/)
  assert.match(user, /\{userName\}\n {6}\{Boolean\(user\?\.id\) && user\?\.id === getMeta\('ol-litralibAgentUser'\) && <span className="lt-agent-badge">Agent<\/span>\}/)
  const meta = apply(META, [...hunks(shellPatches, META), ...hunks(commentsPatches, META)])
  assert.match(meta, /meta\(name="ol-litralibAgentUser" content=\(settings\.litralibAgentUserId \|\| ''\)\)\n\n!= moduleIncludes\("editor:meta", locals\)/)
  assert.match(meta, /meta\(name="ol-litralibShell"/)
})

test('prepare.mjs upgrades a checkout prepared before these patches', async () => {
  const prepare = await fs.readFile(path.join(root, 'prepare.mjs'), 'utf8')
  assert.match(prepare, /\[\.\.\.transactionPatches, \.\.\.auditUiPatches, \.\.\.wordcountPatches, \.\.\.templatesPatches, \.\.\.iconsPatches, \.\.\.commentsPatches, \.\.\.gitPatches, \.\.\.phonePatches\]/)
  // What that loop accepts for _meta.pug: the file with this set's hunks taken back out, which is the shell-only
  // file the release before wrote.
  const shellOnly = apply(META, hunks(shellPatches, META))
  let old = apply(META, hunks(commentsPatches, META), shellOnly)
  for (const [before, after] of [...hunks(commentsPatches, META)].reverse()) old = old.replace(after, () => before)
  assert.equal(old, shellOnly)
  // The files only this set patches go back to the pinned text, which prepare.mjs always accepts.
  for (const file of new Set(commentsPatches.map(([name]) => name).filter(name => name !== META))) {
    let text = apply(file, hunks(commentsPatches, file))
    for (const [before, after] of [...hunks(commentsPatches, file)].reverse()) text = text.replace(after, () => before)
    assert.equal(text, show(file), file)
  }
})

test('the comment and Agent panel code never writes HTML', async () => {
  for (const file of ['comment-agent.jsx', 'agent-requests.mjs', 'shell/agent-panel.jsx']) {
    const source = await fs.readFile(path.join(root, 'module/frontend', file), 'utf8')
    assert.doesNotMatch(source, /dangerouslySetInnerHTML|innerHTML/, file)
  }
})

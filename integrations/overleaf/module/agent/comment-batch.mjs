// SPDX-License-Identifier: AGPL-3.0-only
// Handing tagged comments to the Agent in one go (docs/superpowers/specs/2026-11-14-agent-comment-batch-design.md).
// Which threads a person has tagged "@Agent" and the Agent has not yet answered, the prompt that carries several of
// them as T1, T2, ..., and the Agent's answer split back into one reply per thread. Pure, so it is unit-tested; the
// frontend counts with the same rule.
import { threadPrompt } from './comment.mjs'
import { parseAgentMention } from '../frontend/comment-agent-text.mjs'

export const BATCH_LIMIT = 20
const userOf = message => String(message?.user_id ?? message?.user?.id ?? '')
const time = message => Number(message?.timestamp ? new Date(message.timestamp) : 0) || Number(message?.timestamp) || 0

// Open threads (still anchored in the text and not resolved) whose latest message from a person is `userId`'s
// "@Agent ..." and has no reply from the Agent user after it; oldest tag first, at most BATCH_LIMIT.
export function taggedThreads({ threads, ranges, userId, agentUserId }) {
  const anchored = new Set()
  for (const doc of Array.isArray(ranges) ? ranges : []) for (const comment of doc.ranges?.comments || []) anchored.add(String(comment.op?.t))
  const found = []
  for (const [threadId, thread] of Object.entries(threads || {})) {
    if (!anchored.has(threadId) || thread?.resolved || !Array.isArray(thread.messages)) continue
    const messages = thread.messages
    let last = -1
    for (let index = messages.length - 1; index >= 0; index--) if (userOf(messages[index]) !== String(agentUserId)) { last = index; break }
    // The Agent has already answered after the latest person message.
    if (last === -1 || last < messages.length - 1) continue
    const tag = messages[last]
    if (userOf(tag) !== String(userId) || !parseAgentMention(String(tag.content ?? ''))) continue
    found.push({ threadId, taggedAt: time(tag) })
  }
  return found.sort((a, b) => a.taggedAt - b.taggedAt).slice(0, BATCH_LIMIT)
}

// The context for several threads: each one's passage and messages (threadPrompt, fenced), an equal share of the
// budget each.
export function batchPrompt(founds, budget) {
  const head = `There are ${founds.length} comment threads. Reply to each as [[T<n>]], one reply per thread.`
  const share = Math.floor((budget - head.length) / Math.max(1, founds.length)) - 12
  // A marker inside the material could pass for a reply to another thread.
  const plain = text => String(text ?? '').replace(/\[\[T/g, '[ [T')
  const clean = found => ({ ...found, passage: { ...found.passage, text: plain(found.passage.text) }, messages: found.messages.map(message => ({ ...message, author: plain(message.author), content: plain(message.content) })) })
  return head + founds.map((found, index) => `\n\nT${index + 1}:\n` + threadPrompt(clean(found), share)).join('')
}

// The answer's reply for each of `count` threads: the text after its [[Tn]] marker (at the start of a line) up to the
// next such marker. Missing replies are ''; text before the first marker and markers above `count` belong to no
// thread; a repeated marker's text is dropped (the first reply wins).
export function splitReplies(answer, count) {
  const replies = Array(count).fill(''), seen = new Set()
  const parts = String(answer ?? '').split(/^[ \t]*\[\[T(\d+)\]\]/m)
  for (let index = 1; index < parts.length; index += 2) {
    const n = Number(parts[index])
    if (n >= 1 && n <= count && !seen.has(n)) { seen.add(n); replies[n - 1] = parts[index + 1].trim() }
  }
  return replies
}

// SPDX-License-Identifier: AGPL-3.0-only
// Which comment replies are addressed to the Agent. No imports: the reply box and the server both use it, so they
// cannot disagree about what "starts with @Agent" means.
export const REPLY_PLACEHOLDER = 'Reply… (type @Agent to ask the Agent)'

// "@Agent" (any case, also the full-width at sign) at the very start, not followed by more of a name or address.
const MENTION = /^\s*[@＠]agent(?![\p{L}\p{N}_.@-])[\s:,]*/iu

// The reply box reads its placeholder once, when it is built, so it is rebuilt when the Agent becomes available or
// goes away, but only while it is empty: text being typed is never thrown away.
export const replyBoxKey = (previous, enabled, content) => (content === '' ? (enabled ? 'agent' : 'reply') : previous)

// The request after "@Agent", or null when the reply is not addressed to the Agent.
export function parseAgentMention(text) {
  if (typeof text !== 'string') return null
  const found = MENTION.exec(text)
  return found ? { request: text.slice(found[0].length).trim() } : null
}

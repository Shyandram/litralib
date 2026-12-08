// SPDX-License-Identifier: AGPL-3.0-only
// A person's Agent settings on Writer's server (Mongo litralibAgentSettings, one row per Writer user, for all of their
// projects): "When the Agent edits" (agent-edits.mjs). The default is kept as no row. Writer's server reads it when a
// request starts (Ask before changing) and when a change is applied (marks or none), so it holds whatever the
// browser sends.
import { AgentError } from './client.mjs'
import { isEditMode, normalizeEdits, DEFAULT_EDITS } from '../frontend/agent-edits.mjs'

export function createAgentSettings({ collection, clock = () => Date.now() }) {
  return {
    async edits(user) { return normalizeEdits((await collection.findOne({ _id: String(user) }))?.edits) },
    async setEdits(user, edits) {
      if (!isEditMode(edits)) throw new AgentError(400, 'Choose what the Agent does when it edits.')
      if (edits === DEFAULT_EDITS) await collection.deleteOne({ _id: String(user) })
      else await collection.updateOne({ _id: String(user) }, { $set: { edits, updatedAt: new Date(clock()) } }, { upsert: true })
      return edits
    },
  }
}

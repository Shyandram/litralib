// SPDX-License-Identifier: AGPL-3.0-only
// The Agent user: the one Writer account the Agent's comment replies are posted from, so a reply is never shown as
// written by the person who asked. It has no password and no LitraLib sign-in, is never a collaborator, and its
// address cannot receive mail. Writer marks it (litralibAgent) and only ever uses a marked account: a person who
// happens to hold the address is left alone, and comments then cannot ask the Agent.
import { randomUUID } from 'node:crypto'

export const AGENT_EMAIL = 'agent@writer.litralib.invalid'

// deps: collection (native users), createUser(attributes) -> { _id } (CE's creator; a taken address throws code 11000).
export async function ensureAgentUser({ collection, createUser, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  const find = () => collection.findOne({ email: AGENT_EMAIL }, { projection: { _id: 1, litralibAgent: 1 }, maxTimeMS: 5000 })
  let user = await find()
  if (!user) {
    try {
      const created = await createUser({ email: AGENT_EMAIL, first_name: 'Agent', last_name: '', holdingAccount: false, analyticsId: randomUUID() })
      // The marker is not in CE's user schema, so it is set directly.
      await collection.updateOne({ _id: created._id, email: AGENT_EMAIL }, { $set: { litralibAgent: true }, $unset: { hashedPassword: '' } }, { maxTimeMS: 5000 })
      return { id: String(created._id) }
    } catch (error) { if (error?.code !== 11000) throw error }
    // Another start-up created it at the same moment; its marker follows the insert.
    for (let attempt = 0; attempt < 10; attempt++) {
      user = await find()
      if (user?.litralibAgent === true) break
      await wait(200)
    }
  }
  if (user?.litralibAgent !== true) throw Error('The Agent address belongs to another user.')
  return { id: String(user._id) }
}

// The Agent user: one Writer account that only posts the Agent's comment replies. Created once, marked, never able to
// sign in, and never an existing person's account.
import test from 'node:test'
import assert from 'node:assert/strict'
import { ensureAgentUser, AGENT_EMAIL } from '../module/agent/agent-user.mjs'

function fake({ rows = [], duplicateAfter = Infinity } = {}) {
  const created = [], updates = []
  const collection = {
    findOne: async filter => rows.find(row => Object.entries(filter).every(([key, value]) => row[key] === value)) ?? null,
    updateOne: async (filter, update) => {
      updates.push([filter, update])
      const row = rows.find(item => Object.entries(filter).every(([key, value]) => item[key] === value))
      if (row) { Object.assign(row, update.$set); for (const key of Object.keys(update.$unset ?? {})) delete row[key] }
    },
  }
  const createUser = async attributes => {
    if (created.length >= duplicateAfter || rows.some(row => row.email === attributes.email)) throw Object.assign(Error('E11000 duplicate key'), { code: 11000 })
    created.push(attributes)
    const row = { _id: 'agent-' + created.length, email: attributes.email, hashedPassword: 'x' }
    rows.push(row)
    return row
  }
  return { collection, createUser, created, updates, rows, wait: async () => {} }
}

test('the Agent user is created once, marked, and has no password', async () => {
  const f = fake()
  const first = await ensureAgentUser(f)
  assert.equal(AGENT_EMAIL, 'agent@writer.litralib.invalid')
  assert.equal(f.created.length, 1)
  const { analyticsId, ...attributes } = f.created[0]
  assert.deepEqual(attributes, { email: AGENT_EMAIL, first_name: 'Agent', last_name: '', holdingAccount: false })
  assert.match(analyticsId, /^[a-f0-9-]{36}$/)
  assert.deepEqual(f.updates[0][1], { $set: { litralibAgent: true }, $unset: { hashedPassword: '' } })
  assert.equal(f.rows[0].litralibAgent, true); assert.equal('hashedPassword' in f.rows[0], false)
  const second = await ensureAgentUser(f)
  assert.equal(f.created.length, 1)
  assert.deepEqual(second, first); assert.deepEqual(first, { id: 'agent-1' })
})

test('two start-ups at once share one Agent user', async () => {
  const f = fake()
  const [a, b] = await Promise.all([ensureAgentUser(f), ensureAgentUser(f)])
  assert.equal(f.created.length, 1)
  assert.deepEqual(a, b)
})

test('a person who holds the Agent address is never taken over', async () => {
  const f = fake({ rows: [{ _id: 'human', email: AGENT_EMAIL, hashedPassword: 'theirs' }] })
  await assert.rejects(ensureAgentUser(f), /belongs to another user/)
  assert.equal(f.created.length, 0); assert.deepEqual(f.updates, [])
  assert.equal(f.rows[0].hashedPassword, 'theirs')
})

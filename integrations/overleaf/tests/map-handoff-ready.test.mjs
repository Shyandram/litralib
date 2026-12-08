// Opening a project from "Write from this map" races the editor: the outline may not exist yet when the Maps panel
// first loads. The handoff waits for it instead of giving up at once.
import test from 'node:test'
import assert from 'node:assert/strict'
import { whenReady } from '../module/frontend/map-handoff.mjs'

test('whenReady keeps asking until there is a value, and gives up with null after the time allowed', async () => {
  let asked = 0, now = 0
  const clock = { now: () => now, wait: async ms => { now += ms } }
  assert.equal(await whenReady(async () => (++asked >= 4 ? 'outline' : undefined), { ms: 15000, step: 250, ...clock }), 'outline')
  assert.equal(asked, 4)
  assert.equal(now, 750)
  asked = 0; now = 0
  assert.equal(await whenReady(() => { asked++; return null }, { ms: 1000, step: 250, ...clock }), null)
  assert.equal(asked, 5, 'asks once at the start, then once per step, including at the deadline')
})

test('whenReady treats a failed attempt as not ready yet', async () => {
  let asked = 0, now = 0
  const value = await whenReady(async () => { if (++asked < 3) throw new Error('editor not connected'); return { sections: [] } }, { ms: 5000, step: 100, now: () => now, wait: async ms => { now += ms } })
  assert.deepEqual(value, { sections: [] })
})

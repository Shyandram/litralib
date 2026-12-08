// SPDX-License-Identifier: AGPL-3.0-only
// Copy into the pinned checkout's services/web/scripts and run using native.mjs run.
// Uses upstream registration/collaborator operations, only on the fixture runtime.
import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomBytes } from 'node:crypto'
const runtime = process.env.LITRALIB_WRITING_RUNTIME
if (!runtime || !process.env.MONGO_URL?.includes('/litralib_writing_fixture?')) throw new Error('Fixture runtime required')
const upstream = relative => import(pathToFileURL(path.resolve(relative)).href)
const { default: registration } = await upstream('app/src/Features/User/UserRegistrationHandler.mjs')
const { default: collaborators } = await upstream('app/src/Features/Collaborators/CollaboratorsHandler.mjs')
const { Project } = await upstream('app/src/models/Project.mjs')
const file = path.join(runtime, 'collaborators-fixture.json')
try {
  const { url } = JSON.parse(await fs.readFile(path.join(runtime, 'project-fixture.json'), 'utf8'))
  const project = await Project.findById(new URL(url).pathname.split('/').at(-1)).exec()
  let state
  try { state = JSON.parse(await fs.readFile(file, 'utf8')) } catch (e) { if (e.code !== 'ENOENT') throw e }
  if (!state) {
    state = {}
    for (const role of ['reader', 'outsider']) {
      const email = `litralib-${role}-${randomBytes(5).toString('hex')}@example.test`
      const password = randomBytes(24).toString('base64url')
      const user = await registration.promises.registerNewUser({ email, password, analyticsId: randomBytes(16).toString('hex'), first_name: role, last_name: 'Fixture' })
      state[role] = { email, password, id: String(user._id) }
    }
    await fs.writeFile(file, JSON.stringify(state) + '\n', { mode: 0o600 })
  }
  await collaborators.promises.addUserIdToProject(project._id, project.owner_ref, state.reader.id, 'readOnly')
  await collaborators.promises.setCollaboratorPrivilegeLevel(project._id, state.reader.id, 'readOnly', {}, { initiatorId: project.owner_ref, ipAddress: '127.0.0.1' })
  console.log('Synthetic reader and outsider are ready; credentials remain in the private runtime file.')
  process.exit(0)
} catch (error) { console.error(error.message); process.exit(1) }

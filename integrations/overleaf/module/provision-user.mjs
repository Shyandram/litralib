// SPDX-License-Identifier: AGPL-3.0-only
// Operator CLI only. The private JSON input avoids passwords in argv or stdout.
import fs from 'node:fs/promises'
import {ssoEnabled} from './sso/config.mjs'
import { randomUUID } from 'node:crypto'
import { db } from '../../app/src/infrastructure/mongodb.mjs'
import Registration from '../../app/src/Features/User/UserRegistrationHandler.mjs'
const [input, flag] = process.argv.slice(2)
try {
  if(ssoEnabled()) throw Error('Use the linked library account; password provisioning is disabled')
  if (!input || (flag && flag !== '--first-admin')) throw Error('Provide a private account JSON file and optionally --first-admin')
  const stat = await fs.lstat(input)
  if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o077) || stat.nlink !== 1 || stat.size > 8192) throw Error('Account input must be an owned private regular file under8KiB')
  const data = JSON.parse(await fs.readFile(input,'utf8'))
  if (!data || typeof data.email !== 'string' || typeof data.password !== 'string' || Object.keys(data).some(key => !['email','password'].includes(key))) throw Error('Account input requires only email and password')
  if (flag && await db.users.findOne({ isAdmin: true }, { projection: { _id: 1 } })) throw Error('An administrator already exists; use the authenticated admin interface')
  const user = await Registration.promises.registerNewUser({ ...data, analyticsId: randomUUID() })
  if (flag) await db.users.updateOne({ _id: user._id }, { $set: { isAdmin: true } }, { writeConcern: { w:'majority',j:true } })
  console.log(flag ? 'First administrator created.' : 'Account created.')
  process.exit(0)
} catch {
  console.error('Account provisioning failed. Check private input permissions, account uniqueness, password requirements and database readiness.')
  process.exit(1)
}

// SPDX-License-Identifier: AGPL-3.0-only
import { createRequire } from 'node:module'
import path from 'node:path'
import runtimePorts from './runtime-ports.cjs'
import { verifyReplicaProfile } from './runtime-profile.mjs'
import contract from './runtime-contract.cjs'
const profile = contract.runtimeContract()
const ports = runtimePorts()
const require = createRequire(path.join(process.argv[2], 'services/web/package.json'))
const { MongoClient } = require('mongodb')
const client = new MongoClient(`mongodb://127.0.0.1:${ports.mongo}/?directConnection=true`, { serverSelectionTimeoutMS: 5000 })
try {
  await client.connect()
  const admin = client.db('admin')
  try { await admin.command({ replSetGetStatus: 1 }) }
  catch (error) {
    if (error.code !== 94) throw error
    await admin.command({ replSetInitiate: { _id: profile.replica, members: [{ _id: 0, host: `127.0.0.1:${ports.mongo}` }] } })
  }
  verifyReplicaProfile((await admin.command({ replSetGetConfig: 1 })).config, ports, profile.replica)
  const deadline = Date.now() + 30000
  while (!(await admin.command({ hello: 1 })).isWritablePrimary) {
    if (Date.now() > deadline) throw new Error('MongoDB primary election timed out')
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  console.log('Native Writer replica set is ready')
} finally { await client.close() }

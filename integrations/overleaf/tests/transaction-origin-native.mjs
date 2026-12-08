import {transactionRequestDigest} from '../module/audit/transaction-identity.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { createTransactionProtocol } from '../project-transaction/protocol.mjs'
const here=createRequire(import.meta.url),upstream=new URL('../../../../overleaf-writing-upstream/',import.meta.url)
here(new URL('.pnp.cjs',upstream).pathname).setup()
await import(new URL('.pnp.register.mjs',upstream))
const native=createRequire(new URL('services/document-updater/package.json',upstream)),Origin=native('overleaf-editor-core/lib/origin'),schemas=native('overleaf-editor-core/lib/schemas')
for(const originKind of ['litralib-audit','litralib-figure'])test('the signed '+originKind+' marker satisfies the actual strict native Origin schema and history round-trip',async()=>{
  const op=randomUUID(),projectId='a'.repeat(24),userId='b'.repeat(24),documentId='c'.repeat(24),receipts=new Map();let written
  const lease={verify:async()=>{},readReceipt:async id=>receipts.get(id)||null,writeReceipt:async(id,raw)=>receipts.set(id,raw)}
  const plan={operationId:op,userId,documentId,expectedVersion:1,newLines:['after'],beforeDocumentHash:'d'.repeat(64),afterDocumentHash:'e'.repeat(64),origin:{kind:'litralib-audit'}}
  const protocol=createTransactionProtocol({originKind,requestDigest:transactionRequestDigest,secret:'synthetic-native-proof-key-that-is-long-enough',validateRequest:()=>{},prepare:()=>plan,withProjectLock:async(_id,callback)=>callback(lease),drain:async()=>{},readManifest:async()=>({projectId,revision:'f'.repeat(64),documents:[],limited:[]}),readDocument:async()=>({text:'before',version:1}),evictDocument:async()=>{},writeDocument:async value=>{written=value.origin;throw Error('stop after capturing native origin')},flushDocument:async()=>{},readOperation:async()=>null})
  await protocol.transact(projectId,{operationId:op,userId,documentId,kind:'apply',manifestRevision:'f'.repeat(64),documents:[{id:documentId,version:1,hash:'d'.repeat(64)}],entry:{key:'key',from:0,before:'before',after:'after',variant:'metadata'}})
  assert.ok(written)
  assert.deepEqual(schemas.rawOrigin.parse(written),written)
  assert.deepEqual(Origin.fromRaw(written).toRaw(),written)
  assert.equal(written.kind,originKind);assert.match(written.historyClientId,/^[a-f0-9-]{36}$/)
})

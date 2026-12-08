import test from 'node:test'
import assert from 'node:assert/strict'
import {createProjectMetadataExpiry,createAgentUserDeletion} from '../module/project-metadata-expiry.mjs'
const project='a'.repeat(24),other='b'.repeat(24)
function fixture(){
  const data={litralibAgentTurns:[{_id:'t1',project,user:'u'},{_id:'t2',project:other,user:'u'}],litralibAgentChats:[{_id:'c1',project,user:'u'},{_id:'c2',project:other,user:'u'}],litralibAgentCurrent:[{_id:project+':u',project,user:'u'},{_id:other+':u',project:other,user:'u'}],litralibGitLinks:[{_id:project,projectId:project},{_id:other,projectId:other}],litralibMapLinks:[{_id:project+':abcd2345',project},{_id:other+':abcd2345',project:other}],litralibQuoteAnchors:[{_id:project+':abcd2345',project},{_id:other+':abcd2345',project:other}],litralibReferenceLinks:[{_id:project+':k',project},{_id:other+':k',project:other}],litralibFigureEdits:[{_id:'figure:'+project,project},{_id:'other:'+other,project:other}],litralibSubmissionChecklists:[{_id:project},{_id:other}],litralibAuditReports:[{_id:'one:'+project,project},{_id:'two:'+project,project},{_id:'one:'+other,project:other}]},calls=[];let fail=false
  const expire=createProjectMetadataExpiry({collection:async name=>({async deleteMany(filter,options){calls.push({name,filter,options});if(fail&&name==='litralibAuditReports')throw Error('database unavailable');const before=data[name].length;data[name]=data[name].filter(row=>!Object.entries(filter).every(([key,value])=>row[key]===value));return{acknowledged:true,deletedCount:before-data[name].length}}})})
  return{expire,data,calls,setFailure:value=>fail=value}
}
test('native final expiration removes shared and all private project rows, preserving other projects',async()=>{
  const f=fixture();await f.expire(project)
  assert.deepEqual(f.data.litralibFigureEdits,[{_id:'other:'+other,project:other}]);assert.deepEqual(f.data.litralibReferenceLinks,[{_id:other+':k',project:other}]);assert.deepEqual(f.data.litralibQuoteAnchors,[{_id:other+':abcd2345',project:other}]);assert.deepEqual(f.data.litralibMapLinks,[{_id:other+':abcd2345',project:other}]);assert.deepEqual(f.data.litralibGitLinks,[{_id:other,projectId:other}]);assert.deepEqual(f.data.litralibSubmissionChecklists,[{_id:other}]);assert.deepEqual(f.data.litralibAuditReports,[{_id:'one:'+other,project:other}])
  assert.deepEqual(f.calls.map(({name,filter})=>({name,filter})),[{name:'litralibSubmissionChecklists',filter:{_id:project}},{name:'litralibAuditReports',filter:{project}},{name:'litralibFigureEdits',filter:{project}},{name:'litralibReferenceLinks',filter:{project}},{name:'litralibQuoteAnchors',filter:{project}},{name:'litralibMapLinks',filter:{project}},{name:'litralibGitLinks',filter:{projectId:project}},{name:'litralibAgentTurns',filter:{project}},{name:'litralibAgentChats',filter:{project}},{name:'litralibAgentCurrent',filter:{project}}])
  for(const name of['litralibAgentTurns','litralibAgentChats','litralibAgentCurrent'])assert.deepEqual(f.data[name].map(row=>row.project),[other],name)
  assert.ok(f.calls.every(call=>call.options.writeConcern.w==='majority'&&call.options.writeConcern.j===true&&call.options.maxTimeMS===5000))
  await f.expire(project);assert.equal(f.data.litralibAuditReports.length,1)
})
test('native ObjectIds normalize but arbitrary objects, operators and invalid IDs never touch collections',async()=>{
  const f=fixture();for(const value of[undefined,null,{},{$ne:null},{toString:()=>project},'',project+'x','../'+project])await assert.rejects(f.expire(value),/project/i)
  assert.equal(f.calls.length,0);await f.expire({toHexString:()=>project.toUpperCase()});assert.equal(f.calls[0].filter._id,project)
})
test('a partial cleanup failure propagates and the same final-expire hook can retry safely',async()=>{
  const f=fixture();f.setFailure(true);await assert.rejects(f.expire(project),/database unavailable/)
  assert.equal(f.data.litralibFigureEdits.length,2);assert.deepEqual(f.data.litralibSubmissionChecklists,[{_id:other}]);assert.equal(f.data.litralibAuditReports.length,3)
  f.setFailure(false);await f.expire(project);assert.equal(f.data.litralibAuditReports.length,1)
})
test('an unacknowledged database deletion fails the final-expire hook',async()=>{
  const expire=createProjectMetadataExpiry({collection:async()=>({deleteMany:async()=>({acknowledged:false})})})
  await assert.rejects(expire(project),/not acknowledged/)
})
test('a deleted account takes its Agent turns, chats, current chat and settings with it, in every project',async()=>{
  const U1='1'.repeat(24),U2='2'.repeat(24)
  const data={litralibAgentTurns:[{user:U1},{user:U2}],litralibAgentChats:[{user:U1},{user:U1},{user:U2}],litralibAgentCurrent:[{user:U1},{user:U2}],litralibAgentSettings:[{_id:U1},{_id:U2}]},calls=[],logs=[]
  const remove=createAgentUserDeletion({collection:async name=>({async deleteMany(filter){calls.push({name,filter});data[name]=data[name].filter(row=>!Object.entries(filter).every(([key,value])=>row[key]===value));return{acknowledged:true}}}),log:(...args)=>logs.push(args)})
  await remove({toString:()=>U1})
  assert.deepEqual(calls,[{name:'litralibAgentTurns',filter:{user:U1}},{name:'litralibAgentChats',filter:{user:U1}},{name:'litralibAgentCurrent',filter:{user:U1}},{name:'litralibAgentSettings',filter:{_id:U1}}])
  assert.deepEqual(data.litralibAgentSettings,[{_id:U2}])
  for(const[name,rows]of Object.entries(data))if(name!=='litralibAgentSettings')assert.deepEqual(rows.map(row=>row.user),[U2],name)
  assert.deepEqual(logs,[])
})
test('the account deletion hook never stops an account deletion: a failure is logged without personal text',async()=>{
  const U1='1'.repeat(24),calls=[],logs=[]
  const remove=createAgentUserDeletion({collection:async name=>{
    if(name==='litralibAgentChats')throw Object.assign(new Error('chats down for '+U1),{name:'MongoNetworkError'})
    return{async deleteMany(filter){calls.push(name);return name==='litralibAgentCurrent'?{acknowledged:false}:{acknowledged:true}}}
  },log:(...args)=>logs.push(args)})
  await remove(U1)
  assert.deepEqual(calls,['litralibAgentTurns','litralibAgentCurrent','litralibAgentSettings'],'the other collections are still cleaned')
  assert.equal(logs.length,2)
  assert.ok(logs.every(entry=>!JSON.stringify(entry).includes(U1)&&!JSON.stringify(entry).includes('chats down')),JSON.stringify(logs))
  assert.deepEqual(logs.map(([fields])=>fields.collection),['litralibAgentChats','litralibAgentCurrent'])
  logs.length=0
  await remove('')
  assert.equal(logs.length,1,'an id that cannot be read is logged, not thrown')
})

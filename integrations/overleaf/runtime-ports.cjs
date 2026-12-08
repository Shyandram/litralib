// SPDX-License-Identifier: AGPL-3.0-only
// One isolated loopback range; this never changes bind addresses or public deployment.
module.exports = function runtimePorts(value = process.env.LITRALIB_WRITING_PORT_BASE ?? '18320') {
  const raw=String(value)
  if(!/^\d+$/.test(raw))throw new Error('Invalid Writer port base')
  const gateway=Number(raw)
  if(!Number.isSafeInteger(gateway)||gateway<1025||gateway>65520)throw new Error('Writer port base must leave an unprivileged 17-port range')
  const names=['web','realTime','documentupdater','clsi','filestore','docstore','chat','notifications','history']
  const internal=Object.freeze(Object.fromEntries(names.map((name,index)=>[name,gateway+index+1])))
  return Object.freeze({gateway,library:gateway-1,internal,historyV1:gateway+10,mongo:gateway+11,redis:gateway+12,output:gateway+13,clsiLoad:gateway+14,clsiLocal:gateway+15,
    origin:`http://127.0.0.1:${gateway}`,libraryOrigin:`http://127.0.0.1:${gateway-1}`,
    cookieName:gateway===18320?'litralib_writing.sid':`litralib_writing_${gateway}.sid`})
}

// SPDX-License-Identifier: AGPL-3.0-only
import {createHash} from 'node:crypto'
const digest=value=>createHash('sha256').update(value).digest('hex')
const path=value=>typeof value==='string'&&value.length>0&&value.length<=4096&&!/[\\\x00-\x1f\x7f]/.test(value)&&!value.split('/').some(part=>!part||part==='.'||part==='..')
export function wordcountFingerprint(body){
  const value=body?.compile
  if(!value||value.options?.syncType!=='full'||!path(value.rootResourcePath)||!Array.isArray(value.resources)||!value.resources.length||value.resources.length>2000)throw Error('A complete native word-count snapshot is required.')
  const seen=new Set();let bytes=0
  const resources=value.resources.map(resource=>{
    if(!path(resource?.path)||seen.has(resource.path))throw Error('The native word-count resource paths are invalid.')
    seen.add(resource.path)
    const content=typeof resource.content==='string',url=typeof resource.url==='string'
    if(content===url)throw Error('A native word-count resource must have exactly one content source.')
    if(content){bytes+=Buffer.byteLength(resource.content);if(bytes>256*1024*1024)throw Error('The native word-count snapshot is too large.');return[resource.path,'text',digest(resource.content)]}
    const parsed=new URL(resource.url);if(!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password||resource.url.length>8192)throw Error('The native word-count resource URL is invalid.')
    return[resource.path,'url',resource.url,resource.modified??null]
  }).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0)
  if(!seen.has(value.rootResourcePath)||!value.resources.some(resource=>resource.path===value.rootResourcePath&&typeof resource.content==='string'))throw Error('The native root document is unavailable.')
  return digest(JSON.stringify({version:1,root:value.rootResourcePath,image:value.options.imageName??null,resources}))
}

// SPDX-License-Identifier: AGPL-3.0-only
import {publicUrl} from './public-url.mjs'
const MAX_BYTES=8*1024*1024
const id=value=>typeof value==='string'&&/^[a-f0-9]{24}$/i.test(value)
export function nativeFigureUrl(projectId,asset){if(!id(projectId)||!id(asset?.id))throw Error('Choose a current project figure.');return publicUrl('/Project/'+projectId+(asset.kind==='doc'?'/doc/'+asset.id+'/download':'/file/'+asset.id))}
export async function loadFigureAsset({projectId,asset,signal,current,fetch:request=globalThis.fetch,crypto=globalThis.crypto}){
  const check=()=>{signal.throwIfAborted();if(!current())throw Error('The figure view, account or project changed.')}
  check()
  if(asset?.kind!=='file'||typeof asset.hash!=='string'||!/^[a-f0-9]{40}$/.test(asset.hash))throw Error('This figure has no verifiable native file version. Scan again.')
  const extension=asset.path.split('.').pop()?.toLowerCase()
  if(!['png','jpg','jpeg','webp'].includes(extension))throw Error('Raster preview is available for PNG, JPEG and WebP files.')
  const response=await request(nativeFigureUrl(projectId,asset)+'?figure='+asset.hash,{credentials:'same-origin',cache:'no-store',redirect:'error',signal,headers:{Accept:'application/octet-stream'}});check()
  if(!response.ok||response.redirected)throw Error('The figure is unavailable or access changed. Reopen the project.')
  const size=response.headers.get('Content-Length')
  if(size!==null&&(!/^\d+$/.test(size)||Number(size)>MAX_BYTES)){await response.body?.cancel();throw Error('Figure previews are limited to8 MiB.')}
  if(!response.body?.getReader)throw Error('The figure response cannot be read safely.')
  const reader=response.body.getReader(),chunks=[];let length=0
  try{while(true){const next=await reader.read();check();if(next.done)break;if(!(next.value instanceof Uint8Array)||length+next.value.byteLength>MAX_BYTES)throw Error('Figure previews are limited to8 MiB.');chunks.push(next.value);length+=next.value.byteLength}}
  catch(error){await reader.cancel().catch(()=>{});throw error}finally{reader.releaseLock()}
  const bytes=new Uint8Array(length);let at=0;for(const chunk of chunks){bytes.set(chunk,at);at+=chunk.length}
  // Native history-v1 uses the Git blob identity, not a hash of raw bytes alone.
  const prefix=new TextEncoder().encode('blob '+length+'\0'),payload=new Uint8Array(prefix.length+length);payload.set(prefix);payload.set(bytes,prefix.length)
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-1',payload)),byte=>byte.toString(16).padStart(2,'0')).join('');check()
  if(digest!==asset.hash)throw Error('The figure changed since this scan. Scan figures again.')
  const png=bytes.length>=24&&[137,80,78,71,13,10,26,10].every((byte,n)=>bytes[n]===byte),jpeg=bytes[0]===255&&bytes[1]===216&&bytes[2]===255,webp=String.fromCharCode(...bytes.slice(0,4))==='RIFF'&&String.fromCharCode(...bytes.slice(8,12))==='WEBP'
  const type=extension==='png'&&png?'image/png':['jpg','jpeg'].includes(extension)&&jpeg?'image/jpeg':extension==='webp'&&webp?'image/webp':null
  if(!type)throw Error('The figure bytes do not match the raster format.')
  return new Blob([bytes],{type})
}

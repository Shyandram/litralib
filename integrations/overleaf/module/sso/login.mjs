// SPDX-License-Identifier: AGPL-3.0-only
import {safeWriterNext} from './client.mjs'
export function ssoLoginPath(value,base='/writer/'){
  let next
  try{next=safeWriterNext(value?.startsWith(base)?value:value?.startsWith('/')?base+value.slice(1):undefined,base)}catch{next=base+'project'}
  return base+'litralib/signin?next='+encodeURIComponent(next)
}

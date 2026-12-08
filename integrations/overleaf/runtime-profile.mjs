// SPDX-License-Identifier: AGPL-3.0-only
import fs from 'node:fs/promises'
import path from 'node:path'
export async function claimRuntimeProfile(runtime,ports,{production=false}={}){
  const file=path.join(runtime,'runtime-profile.json')
  async function existing(){const saved=JSON.parse(await fs.readFile(file,'utf8'));if(saved.schema!==(production?2:1)||saved.portBase!==ports.gateway||(production&&saved.mode!=='production'))throw Error('Writer runtime profile mismatch; use a fresh runtime directory.')}
  try{await existing();return}catch(error){if(error.code!=='ENOENT')throw error}
  if(production||ports.gateway!==18320)for(const folder of ['data/mongo','data/redis']){
    const entries=await fs.readdir(path.join(runtime,folder)).catch(error=>{if(error.code==='ENOENT')return[];throw error})
    if(entries.length)throw Error('Custom port profiles require a fresh runtime; existing unmarked database data cannot be reused.')
  }
  try{await fs.writeFile(file,JSON.stringify(production?{schema:2,mode:'production',portBase:ports.gateway}:{schema:1,portBase:ports.gateway})+'\n',{flag:'wx',mode:0o600})}
  catch(error){if(error.code!=='EEXIST')throw error;await existing()}
}
export function verifyReplicaProfile(config,ports,replica='litralib-writing'){
  if(config?._id!==replica||!Array.isArray(config.members)||config.members.length!==1||config.members[0].host!==`127.0.0.1:${ports.mongo}`)throw Error('Writer replica configuration does not match its isolated port profile.')
}

// SPDX-License-Identifier: AGPL-3.0-only
export const record=value=>value&&typeof value==='object'&&!Array.isArray(value)
export const only=(value,keys)=>record(value)&&Object.keys(value).every(key=>keys.includes(key))
const invalid=()=>{throw Error('Choose valid template requirements (up to100 materials).')}
export function templateText(value,max,required=false){if(typeof value!=='string'||value.length>max||/[\x00-\x1f\x7f]/.test(value)||required&&!value.trim())invalid();return value.trim()}
export function templatePath(value){const path=templateText(value,1024,true);if(path.includes('\\')||/^[a-z]:/i.test(path)||path.split('/').some(part=>!part||part==='.'||part==='..'))invalid();return path}
export function requirementSource(value){
  // Requirement notes may contain newlines; controls and executable URL schemes may not.
  if(typeof value!=='string'||value.length>2048||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value))invalid()
  const source=value.trim();if(/^(?:javascript|data|vbscript|file|blob|about):/i.test(source))invalid()
  if(/^https?:/i.test(source)||/^[a-z][a-z0-9+.-]*:\/\//i.test(source)){let url;try{url=new URL(source)}catch{invalid()}if(!['http:','https:'].includes(url.protocol)||url.username||url.password)invalid()}
  return source
}
export function templateItems(value){
  if(!Array.isArray(value)||value.length<1||value.length>100)invalid()
  return value.map(line=>{if(!only(line,['title','file','source']))invalid();const result={title:templateText(line.title,160,true)};if(line.file)result.file=templatePath(line.file);else if(line.file!==undefined&&line.file!=='')invalid();if(line.source)result.source=requirementSource(line.source);else if(line.source!==undefined&&line.source!=='')invalid();return result})
}

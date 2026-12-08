// SPDX-License-Identifier: Apache-2.0
// Shared port of pinned citation_audit/identity.rs; preserves grouped organizations.
const marks=new Map(Object.entries({'`':'\u0300',"'":'\u0301','^':'\u0302','~':'\u0303','=':'\u0304',u:'\u0306','.':'\u0307','"':'\u0308',r:'\u030a',H:'\u030b',v:'\u030c',d:'\u0323',c:'\u0327',k:'\u0328',b:'\u0331'}))
export function decodeAccents(value: string){return value.replace(/\\([`'"^~=.uvHckrbd])(?:\s*\{\s*([A-Za-z])\s*\}|\s+([A-Za-z])|([A-Za-z]))/g,(all,accent,braced,spaced,bare)=>bare&&/[A-Za-z]/.test(accent)?all:(braced||spaced||bare)+marks.get(accent)).normalize('NFC')}
export const plainBibtex=(value: string)=>decodeAccents(value).replace(/\\textbackslash\{\}/g,'\\').replace(/\\textasciicircum\{\}/g,'^').replace(/\\textasciitilde\{\}/g,'~').replace(/\\([{}%&#_$])/g,'$1')
const normalize=(value: string)=>value.toLowerCase().replace(/\s+/gu,' ').trim()
export function authorNames(value: string){
  const decoded=plainBibtex(value),parts: string[]=[];let start=0,depth=0
  for(let at=0;at<decoded.length;at++){
    if(decoded[at]==='\\'){at++;continue}
    if(decoded[at]==='{')depth++;else if(decoded[at]==='}')depth--
    const match=depth===0&&/^\s+and\s+/i.exec(decoded.slice(at,at+20))
    if(match){parts.push(decoded.slice(start,at));at+=match[0].length-1;start=at+1}
  }
  parts.push(decoded.slice(start))
  return parts.map(part=>{const text=part.trim();if(/^\{[\s\S]*\}$/.test(text))return'organization:'+normalize(text.slice(1,-1));return normalize(text.replace(/[{}]/g,'')).split(/[^\p{L}\p{N}\p{M}\\]+/u).filter(Boolean).sort().join('\0')}).filter(Boolean)
}

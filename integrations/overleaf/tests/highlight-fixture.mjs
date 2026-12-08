import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {stripTypeScriptTypes} from 'node:module'
import {pathToFileURL} from 'node:url'
export async function loadHighlights(t){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'writer-highlight-unit-'));t.after(()=>fs.rm(root,{recursive:true,force:true}))
  for(const name of ['highlight-core','highlight-package-context','source-visibility','source-group-boundaries',...['latex-highlights','latex-edits','latex-protected'].map(n=>'lattice/highlights/'+n),...['latex-visible-source','latex-text','latex-symbols','localization','escape-regexp','bib-format'].map(n=>'lattice/context/'+n)]){
    const source=await fs.readFile(new URL('../module/frontend/'+name+'.ts',import.meta.url),'utf8'),code=stripTypeScriptTypes(source).replace(/(from\s+['"])(\.{1,2}\/[^'"]+)(['"])/g,(_all,prefix,name,suffix)=>prefix+name.replace(/\.ts$/,'')+'.mjs'+suffix)
    await fs.mkdir(path.dirname(path.join(root,name)),{recursive:true});await fs.writeFile(path.join(root,name+'.mjs'),code)
  }
  return{...await import(pathToFileURL(path.join(root,'highlight-core.mjs'))),...await import(pathToFileURL(path.join(root,'highlight-package-context.mjs')))}
}

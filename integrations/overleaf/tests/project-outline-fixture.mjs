import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {stripTypeScriptTypes} from 'node:module'
import {pathToFileURL} from 'node:url'
export async function loadOutline(t){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'writer-outline-unit-'));t.after(()=>fs.rm(root,{recursive:true,force:true}))
  const names=['figure-inventory','lattice/figures/figure-inventory','source-checks','lattice/checklist/todo-scavenger','highlight-package-context','project-outline','source-context','source-session','bibliography-fields','bibliography-review','source-visibility','source-group-boundaries','lattice/outline/latex-outline','lattice/latex-heading-title','lattice/latex-visible-source','lattice/context/latex-visible-source',...['latex-symbols','latex-text','escape-regexp','bib-format','localization'].map(n=>'lattice/context/'+n),...['local-validation','author-names','inline-references'].map(n=>'lattice/audit/'+n)]
  for(const name of names){const text=await fs.readFile(new URL('../module/frontend/'+name+'.ts',import.meta.url),'utf8'),compiled=stripTypeScriptTypes(text).replace(/(from\s+['"])(\.{1,2}\/[^'"]+)(['"])/g,(_all,prefix,name,suffix)=>prefix+name.replace(/\.ts$/,'')+'.mjs'+suffix);await fs.mkdir(path.dirname(path.join(root,name)),{recursive:true});await fs.writeFile(path.join(root,name+'.mjs'),compiled)}
  const load=name=>import(pathToFileURL(path.join(root,name+'.mjs')))
  return{...await load('figure-inventory'),...await load('lattice/figures/figure-inventory'),...await load('source-checks'),...await load('project-outline'),...await load('source-context'),...await load('source-session')}
}

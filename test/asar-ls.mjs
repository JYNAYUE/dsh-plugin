import fs from 'node:fs';
import path from 'node:path';
const dir = process.argv[2];
function walk(d, prefix, depth){
  if(depth>6) return;
  let entries; try{entries=fs.readdirSync(d,{withFileTypes:true})}catch(e){console.log('ERR '+e.message); return}
  for(const e of entries){
    if(e.name==='node_modules') continue;
    const p=path.join(d,e.name);
    if(e.isDirectory()){ console.log(prefix+e.name+'/'); if(depth<5) walk(p,prefix+'  ',depth+1); }
    else { let sz=0; try{sz=fs.statSync(p).size}catch{} console.log(prefix+e.name+'  '+sz); }
  }
}
walk(dir,'',0);
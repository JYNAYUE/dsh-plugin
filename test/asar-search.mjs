import fs from 'node:fs';
import path from 'node:path';
const root = process.argv[2];
const term = process.argv[3];
const exts = new Set(['.js','.mjs','.cjs','.ts','.tsx','.json','.yml','.yaml','.md','.mdx','.html','.css']);
let scanned=0, hits=0, files=0;
function walk(dir, depth){
  if(depth>12 || hits>=80) return;
  let entries; try{entries=fs.readdirSync(dir,{withFileTypes:true})}catch{return}
  for(const e of entries){
    if(hits>=80) return;
    const p=path.join(dir,e.name);
    if(e.isDirectory()){ if(e.name==='node_modules'||e.name==='.git') continue; walk(p,depth+1); }
    else if(e.isFile()){
      const ext=path.extname(e.name); if(!exts.has(ext)) continue;
      let st; try{st=fs.statSync(p)}catch{continue}
      if(st.size>3_000_000) continue;
      files++; let t; try{t=fs.readFileSync(p,'utf8')}catch{continue} scanned++;
      if(t.includes(term)){
        hits++; const lines=t.split(/\r?\n/);
        const idxs=[]; for(let i=0;i<lines.length;i++) if(lines[i].includes(term)) idxs.push(i);
        console.log('HIT '+p+' ('+idxs.length+')');
        for(const i of idxs.slice(0,6)) console.log('  '+(i+1)+': '+lines[i].slice(0,300));
      }
    }
  }
}
walk(root,0);
console.log('DONE files='+files+' scanned='+scanned+' hits='+hits);
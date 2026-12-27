import fs from 'node:fs';
import path from 'node:path';
const archive = process.argv[2];
const cmd = process.argv[3];
const arg = process.argv[4] || '';
const fd = fs.openSync(archive, 'r');
const first = Buffer.alloc(16); fs.readSync(fd, first, 0, 16, 0);
const headerSize = first.readUInt32LE(4);
const jsonSize = first.readUInt32LE(12);
const header = JSON.parse(fs.readFileSync(archive).subarray(16, 16 + jsonSize).toString('utf8'));
const base = 8 + headerSize;
function normalize(p){ return p.split('/').filter(Boolean); }
function getNode(p){ let n=header; for(const part of normalize(p)) n=n.files?.[part]; return n; }
if (cmd === 'extract') {
  const prefix=arg.replace(/^\/|\/$/g,''); const dest=process.argv[5]; let files=0;
  function walk(node, pre){ for(const [name,v] of Object.entries(node.files||{})){ const p=pre?pre+'/'+name:name; if(v.files){ walk(v,p); continue; } if(!p.startsWith(prefix)) continue; const out=path.join(dest,p.slice(prefix.length).replace(/^\/+/, '')); fs.mkdirSync(path.dirname(out),{recursive:true}); const data=Buffer.alloc(v.size); fs.readSync(fd,data,0,v.size,base+Number(v.offset)); fs.writeFileSync(out,data); files++; } }
  walk(header,''); console.log('EXTRACTED '+files+' -> '+dest);
} else if (cmd === 'list') {
  const re = arg ? new RegExp(arg, 'i') : null; const out=[];
  function walk(node, pre){ for(const [name,v] of Object.entries(node.files||{})){ const p=pre?pre+'/'+name:name; if(re && re.test(p)) out.push((v.files?'D ':'F ')+p+(v.size!==undefined?' '+v.size:'')); if(v.files) walk(v,p); } }
  walk(header,''); console.log(out.slice(0,1000).join('\n')); console.log('MATCHES '+out.length);
} else if (cmd === 'read') {
  const node=getNode(arg); if(!node||node.files) throw new Error('not a file: '+arg);
  const data=Buffer.alloc(node.size); fs.readSync(fd,data,0,node.size,base+Number(node.offset));
  const text=data.toString('utf8'); const lines=text.split(/\r?\n/); const start=Number(process.argv[5]||1), count=Number(process.argv[6]||200);
  console.log('PATH '+arg+' lines='+lines.length+' size='+node.size); for(let i=start-1;i<Math.min(lines.length,start-1+count);i++) console.log(String(i+1).padStart(4)+': '+lines[i]);
} else throw new Error('usage: list regex | read path [start] [count]');
fs.closeSync(fd);
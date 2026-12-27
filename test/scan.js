const fs = require('node:fs');
const path = require('node:path');
const root = process.env.SCAN_ROOT || '';
const needle = process.env.SCAN_NEEDLE || '';
const maxHits = Number(process.env.SCAN_MAX || 40);
const maxLen = 240;
function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) { walk(full); continue; }
    let text;
    try { text = fs.readFileSync(full, 'utf8'); } catch { continue; }
    if (!text.includes(needle)) continue;
    const lines = text.split(/\r?\n/);
    let hits = 0;
    for (let i = 0; i < lines.length && hits < maxHits; i++) {
      if (!lines[i].includes(needle)) continue;
      hits++;
      console.log(full.slice(root.length + 1) + ':' + (i + 1) + ': ' + lines[i].slice(0, maxLen));
    }
  }
}
walk(root);

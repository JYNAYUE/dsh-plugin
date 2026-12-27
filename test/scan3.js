const fs = require('node:fs');
const path = require('node:path');
const base = process.env.SCAN_ROOT || '';
const names = process.env.SCAN_NAMES ? process.env.SCAN_NAMES.split('|') : [];
const needle = process.env.SCAN_NEEDLE || '';
const maxLen = 220;
if (names.length === 0) {
  for (const name of fs.readdirSync(base)) console.log(name);
} else {
  for (const name of names) {
    const dir = path.join(base, name);
    if (!fs.existsSync(dir)) { console.log('MISSING ' + name); continue; }
    const stack = [dir];
    while (stack.length > 0) {
      const current = stack.pop();
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) { if (entry.name !== 'node_modules') stack.push(full); continue; }
        if (!/\.(js|ts|mjs|cjs|json|md|yaml|yml)$/.test(entry.name)) continue;
        const st = fs.statSync(full);
        if (st.size > 1500000) continue;
        let text;
        try { text = fs.readFileSync(full, 'utf8'); } catch { continue; }
        if (!text.includes(needle)) continue;
        const lines = text.split(/\r?\n/);
        let hits = 0;
        for (let i = 0; i < lines.length && hits < 6; i++) {
          if (!lines[i].includes(needle)) continue;
          hits++;
          console.log(name + '/' + full.slice(dir.length + 1) + ':' + (i + 1) + ': ' + lines[i].trim().slice(0, maxLen));
        }
      }
    }
  }
}

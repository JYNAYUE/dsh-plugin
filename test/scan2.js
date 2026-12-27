const fs = require('node:fs');
const root = process.env.SCAN_ROOT || '';
for (const name of fs.readdirSync(root).slice(0, 300)) {
  if (/chat|conversation|session|turn|command|prompt|agent/i.test(name)) console.log(name);
}

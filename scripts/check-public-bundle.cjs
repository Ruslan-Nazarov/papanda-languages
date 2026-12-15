// Scans a build (exported bundle or unzipped APK) for material that must not ship in it:
// no AI Hub app token, no gateway or proxy address, no personal study history in the dictionary.
// Usage: node scripts/check-public-bundle.cjs <export dir | unzipped APK dir | file>
// Prints rule names and counts only, never matched values.
const fs = require('fs');
const path = require('path');

const [target] = process.argv.slice(2);
if (!target) {
  console.error('Usage: node scripts/check-public-bundle.cjs <dir|file>');
  process.exit(2);
}

const rules = [
  { name: 'AI Hub app token', re: /fg_cloud_[A-Za-z0-9_\-]{20,}/g },
  { name: 'personal gateway or proxy address', re: /papanda-runaz\.workers\.dev|ai-hub-cloud\.|papanda-gemini-proxy/g },
  { name: 'study timestamps from the personal dictionary', re: /\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{6}/g },
  { name: 'personal dictionary fields', re: /"?(knowledge_stats|show_stats)"?\s*:\s*"\{/g },
];

const files = [];
const walk = file => {
  const stat = fs.statSync(file);
  if (stat.isDirectory()) fs.readdirSync(file).forEach(name => walk(path.join(file, name)));
  else if (/\.(js|hbc|bundle|json|map|html|txt|xml|config)$/i.test(file) || !path.extname(file)) files.push(file);
};
walk(path.resolve(target));

let failures = files.length ? 0 : 1;
if (!files.length) console.log('FAIL nothing to scan');
for (const rule of rules) {
  let hits = 0;
  const where = new Set();
  for (const file of files) {
    const text = fs.readFileSync(file).toString('latin1') + '\n' + fs.readFileSync(file).toString('utf8');
    const count = (text.match(rule.re) || []).length;
    if (count) {
      hits += count;
      where.add(path.relative(path.resolve(target), file) || path.basename(file));
    }
  }
  console.log(`${hits ? 'FAIL' : 'ok  '} ${rule.name}${hits ? `: ${hits} in ${[...where].slice(0, 5).join(', ')}` : ''}`);
  if (hits) failures += 1;
}
console.log(`${files.length} files scanned.`);
process.exit(failures ? 1 : 0);

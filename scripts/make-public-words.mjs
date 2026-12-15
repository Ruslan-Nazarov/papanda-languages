// Builds src/data/public/words.public.json from the author's dictionary.
// The original src/data/words.json is read only and never written.
// Kept fields: the dictionary itself (word, translations, meaning, frequencies).
// Dropped fields: the author's own study history (counts, shows, dates, "known"/"learned" marks).
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const PUBLIC_WORD_FIELDS = ['word', 'eng', 'ru', 'it', 'de', 'meaning', 'translations', 'freq'];
export const PERSONAL_WORD_FIELDS = ['count', 'last_shown', 'is_known_en', 'is_known_it', 'is_known_de', 'is_learned', 'knowledge_stats', 'show_stats'];

const source = fileURLToPath(new URL('../src/data/words.json', import.meta.url));
const targetDir = fileURLToPath(new URL('../src/data/public/', import.meta.url));
const target = targetDir + 'words.public.json';

export function toPublicWords(words) {
  return words.map(entry => Object.fromEntries(PUBLIC_WORD_FIELDS.filter(key => key in entry).map(key => [key, entry[key]])));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const raw = readFileSync(source);
  const before = createHash('sha256').update(raw).digest('hex');
  const words = JSON.parse(raw.toString('utf8'));
  const unknown = [...new Set(words.flatMap(entry => Object.keys(entry)))]
    .filter(key => !PUBLIC_WORD_FIELDS.includes(key) && !PERSONAL_WORD_FIELDS.includes(key));
  if (unknown.length) throw new Error('Unclassified word fields: ' + unknown.join(', '));
  mkdirSync(targetDir, { recursive: true });
  writeFileSync(target, JSON.stringify(toPublicWords(words)) + '\n');
  const after = createHash('sha256').update(readFileSync(source)).digest('hex');
  if (before !== after) throw new Error('Original dictionary changed');
  console.log(`words.public.json: ${words.length} entries; original SHA-256 ${before} unchanged`);
}

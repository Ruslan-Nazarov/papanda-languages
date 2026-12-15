import { it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(__dirname, '..');
const read = (file: string) => fs.readFileSync(path.join(root, file));

// SHA-256 of the author's dictionary as accepted in release 1.4.0. The public
// copy is generated from it; the original must never be rewritten.
const ORIGINAL_WORDS_SHA256 = '2736708325d5361b6373dade200b045a321a1bf5b8fd186e274de4a423380056';
// The public repository ships only the anonymized copy under the original name.
const publicRepository = fs.existsSync(path.join(root, 'PUBLIC_REPOSITORY'));
const PERSONAL_FIELDS = ['count', 'last_shown', 'is_known_en', 'is_known_it', 'is_known_de', 'is_learned', 'knowledge_stats', 'show_stats'];

it('keeps the original frequency dictionary byte for byte', { skip: publicRepository && 'public repository' }, () => {
  assert.equal(crypto.createHash('sha256').update(read('src/data/words.json')).digest('hex'), ORIGINAL_WORDS_SHA256);
});

it('public dictionary copy has every word and no personal study history', () => {
  if (publicRepository) {
    assert.deepEqual(read('src/data/words.json'), read('src/data/public/words.public.json'));
  }
  const original = JSON.parse(read('src/data/words.json').toString('utf8')) as Array<Record<string, unknown>>;
  const copy = JSON.parse(read('src/data/public/words.public.json').toString('utf8')) as Array<Record<string, unknown>>;
  assert.equal(copy.length, original.length);
  for (const [index, entry] of copy.entries()) {
    for (const field of PERSONAL_FIELDS) assert.equal(field in entry, false, `${field} in public entry ${index}`);
    assert.equal(entry.word, original[index].word);
    assert.equal(entry.translations, original[index].translations);
    assert.deepEqual(entry.freq, original[index].freq);
  }
  const text = read('src/data/public/words.public.json').toString('utf8');
  assert.doesNotMatch(text, /\d{4}-\d{2}-\d{2} \d{2}:\d{2}/, 'no study timestamps');
});

it('metro config always redirects words.json to the anonymized copy, and leaves grammar projections intact', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { PUBLIC_DATA_REDIRECTS } = require('../metro.config.js') as { PUBLIC_DATA_REDIRECTS: Map<string, string> };
  const pairs = [...PUBLIC_DATA_REDIRECTS].map(([from, to]) => [path.relative(root, from), path.relative(root, to)].map(p => p.replace(/\\/g, '/')));
  assert.deepEqual(pairs, [['src/data/words.json', 'src/data/public/words.public.json']]);
  assert.ok(fs.existsSync(path.join(root, 'src/data/public/words.public.json')));
  for (const name of ['forms', 'prompts', 'relations', 'sentences', 'topics']) {
    const filePath = path.join(root, `src/data/kazakh-grammar/${name}.json`);
    assert.ok(fs.existsSync(filePath), filePath);
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    assert.ok(Array.isArray(parsed) ? parsed.length > 0 : Object.keys(parsed).length > 0, `${name}.json must contain real projection data`);
  }
});

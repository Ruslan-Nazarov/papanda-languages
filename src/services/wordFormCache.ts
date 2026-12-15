import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'papanda-word-form-cache-v3';
const LEGACY_V1 = 'papanda-word-form-v1:';
const LEGACY_V2 = 'papanda-word-form-v2:';
const MAX_ENTRIES = 48;
// Bound the serialized value, including keys and JSON escaping.
const MAX_CHARACTERS = 64 * 1024;
type CacheEntry = [key: string, answer: string];
const fitsCache = (entry: CacheEntry) => JSON.stringify([entry]).length <= MAX_CHARACTERS;

let prepared: Promise<void> | undefined;
let pendingWrite = Promise.resolve();

async function readEntries(): Promise<CacheEntry[]> {
  const stored = await AsyncStorage.getItem(KEY);
  if (!stored || stored.length > MAX_CHARACTERS) return [];
  try {
    const entries: unknown = JSON.parse(stored);
    return Array.isArray(entries) ? entries.filter((entry): entry is CacheEntry =>
      Array.isArray(entry) && entry.length === 2 && entry.every(value => typeof value === 'string')) : [];
  } catch {
    return [];
  }
}

function serializeEntries(entries: CacheEntry[]) {
  const recent = Array.from(new Map(entries)).slice(-MAX_ENTRIES);
  let serialized = JSON.stringify(recent);
  while (serialized.length > MAX_CHARACTERS) {
    recent.shift();
    serialized = JSON.stringify(recent);
  }
  return serialized;
}

async function migrateLegacyEntries() {
  const keys = (await AsyncStorage.getAllKeys()).filter(key => key.startsWith(LEGACY_V1) || key.startsWith(LEGACY_V2));
  if (!keys.length) return;

  const candidates = keys.filter(key => key.startsWith(LEGACY_V2)).slice(-MAX_ENTRIES);
  const entries: CacheEntry[] = [];
  for (const key of candidates) {
    const answer = await AsyncStorage.getItem(key).catch(() => null);
    if (!answer?.trim()) continue;
    const entry: CacheEntry = [key.slice(LEGACY_V2.length), answer];
    if (fitsCache(entry)) entries.push(entry);
  }
  const stored = await readEntries();
  // Reclaim the old cache first, even if the database is already full.
  for (let start = 0; start < keys.length; start += 128) {
    await AsyncStorage.multiRemove(keys.slice(start, start + 128));
  }
  if (entries.length) await AsyncStorage.setItem(KEY, serializeEntries([...entries, ...stored]));
}

export function prepareWordFormCache() {
  return prepared ??= migrateLegacyEntries().catch(() => { prepared = undefined; });
}

export async function readWordFormCache(key: string) {
  await prepareWordFormCache();
  await pendingWrite;
  const entries = await readEntries().catch(() => []);
  return entries.find(([entryKey]) => entryKey === key)?.[1];
}

export function saveWordFormCache(key: string, answer: string) {
  const entry: CacheEntry = [key, answer];
  if (!fitsCache(entry)) return Promise.resolve();
  pendingWrite = pendingWrite.then(async () => {
    await prepareWordFormCache();
    const entries = (await readEntries()).filter(([entryKey]) => entryKey !== key);
    await AsyncStorage.setItem(KEY, serializeEntries([...entries, entry]));
  }).catch(() => {});
  return pendingWrite;
}

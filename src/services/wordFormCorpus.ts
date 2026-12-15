import type { Token } from '../models/types';
import { lookupKazLitCorpus, type CorpusSearchResult } from './corpusOrchestrator';
import type { CorpusLine } from './kazakhCorpusService';
import { contrastReading, grammarFor, localWordForm, wordFormChanges, type WordFormReading } from './wordFormGrammar';

export type WordCorpusMode = 'surface' | 'lemma' | 'construction';
export interface WordCorpusPlan {
  queries: string[];
  matches: (line: CorpusLine) => boolean;
}

const normalize = (text: string) => text.normalize('NFC').toLowerCase();
const phrase = (text: string) => normalize(text).match(/[\p{L}\p{M}]+/gu)?.join(' ') ?? '';
const hasPhrase = (text: string, target: string) => !!target && ` ${phrase(text)} `.includes(` ${target} `);

function hasConstruction(text: string, id: string, auxiliary: string): boolean {
  const words = text.trim().split(/\s+/u);
  return words.some((part, index) => {
    const next = words[index + 1];
    if (!next || !phrase(next).startsWith(auxiliary) || !/\p{L}$/u.test(part)) return false;
    const token: Token = { text: part, role: 'Predicate', label: 'Verb', translation: '', is_in_my_dict: false };
    return localWordForm({ token, sentence: text, language: 'kz', neighbours: { after: { ...token, text: next } } })
      .readings.some(reading => !reading.model && reading.constructionId === id);
  });
}

export function planWordFormCorpus(mode: WordCorpusMode, surface: string, reading?: WordFormReading): WordCorpusPlan | undefined {
  const form = phrase(surface);
  if (!form || form.length > 100) return undefined;
  if (mode === 'surface') return { queries: [form], matches: line => hasPhrase(line.kazakh, form) };
  if (!reading || reading.model) return undefined;
  const grammar = grammarFor('kz')!;
  if (mode === 'lemma') {
    if (!reading.lemma) return undefined;
    const contrast = contrastReading(grammar, reading);
    const forms = [...new Set([contrast?.text ?? '', ...wordFormChanges(grammar, reading).map(change => change.text)]
      .map(phrase).filter(candidate => candidate && candidate !== form))].slice(0, 3);
    if (!forms.length) return undefined;
    return { queries: forms, matches: line => !hasPhrase(line.kazakh, form) && forms.some(alternative => hasPhrase(line.kazakh, alternative)) };
  }
  const id = reading.constructionId;
  const auxiliary = phrase(reading.words[1]?.[0]?.text ?? '');
  if (!id || !auxiliary) return undefined;
  return { queries: [auxiliary], matches: line => !hasPhrase(line.kazakh, form) && hasConstruction(line.kazakh, id, auxiliary) };
}

export async function lookupWordFormCorpus(plan: WordCorpusPlan, signal?: AbortSignal): Promise<CorpusSearchResult> {
  const results = await Promise.all(plan.queries.map(query => lookupKazLitCorpus(query, 4, signal, plan.matches)));
  const examples = results.flatMap(result => result.examples);
  return {
    network: results.some(result => result.network === 'unavailable') ? 'unavailable' : 'available',
    examples: Array.from(new Map(examples.map(item => [`${item.sourceType}:${item.rowIndex}`, item])).values())
      .sort((a, b) => Number(b.sourceType === 'corpus_verified') - Number(a.sourceType === 'corpus_verified')).slice(0, 4),
  };
}

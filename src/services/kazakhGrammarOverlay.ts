import entries from '../data/kazakh-grammar/sentences.json';
import formData from '../data/kazakh-grammar/forms.json';
import topicData from '../data/kazakh-grammar/topics.json';
import relationDefinitions from '../data/kazakh-grammar/relations.json';
import type { Sentence, SyntaxLink, Token } from '../models/types';
import { isValidSyntaxLinks } from '../utils/syntaxLinks';

// Explicit shapes of the projection files. The public edition replaces them with
// empty stubs (metro.config.js), so the types must not be inferred from the data.
export interface KazakhTopic {
  id: string; language: string; version: string; kind: string; domain: string;
  titleRu: string; titleKk: string; origin: string; status: string;
  lexicalizedPolicies: string[];
  layers: { recognition: string; contrast: string; limits: string };
  illustration: { textKk: string; origin: string };
  sources: Array<{ sourceId: string; locator: string }>;
  relatedIds: string[]; constructionIds: string[]; legacyTermIds: string[];
}

export interface KazakhStandaloneForm {
  id: string; surface: string; lemma: string; reviewStatus: string; exampleKind: string;
  status: string; language: string; origin: string;
  layers: Array<{
    level: number; meaningRu?: string; segments?: Array<{ surface: string; functionRu: string }>;
    explanationRu?: string; knowledgeIds?: string[]; relatedFormIds?: string[];
    corpusExamples?: unknown[]; corpusStatus?: string;
  }>;
}

const topics = topicData as KazakhTopic[];
const forms = formData as KazakhStandaloneForm[];

interface FormSegment {
  surface: string;
  span: number[];
  function: string;
  knowledgeId?: string;
  underlying?: string[];
}

interface ContextCard {
  tokenId: string;
  sentenceId: string;
  surface: string;
  status: string;
  slotMatrix: Array<{ id: string; titleRu: string; state: string; parts: number[] }>;
  morphology: FormSegment[];
  formationAtSamePosition: Array<{
    surfaceAtStep: string; addedSurface: string; function: string; knowledgeId: string | null; underlying: string[] | null;
  }>;
  context: { roleRu: string | null; headText: string | null; sentenceNoteRu: string | null; alternativeRu?: string | null };
  whatThisFormTellsYou: { glossRu: string; notesRu: string[] };
  knowledgeIds: string[];
  compareTokenIds: string[];
}

export interface KazakhContextToken {
  index: number;
  span: number[];
  status: string;
  lemma: string;
  alternatives: Array<{ form: string; assessment: string; topicId: string }>;
  card: ContextCard;
}

export interface KazakhSentenceOverlay {
  id: string;
  text: string;
  textSha256: string;
  status: string;
  tokens: KazakhContextToken[];
  clauses: Array<{ head: number; relation?: string; predicateTokens: number[]; members: number[]; implicitSubject: string | null }>;
  graph: Array<{ index: number; head: number | null; rel: string; relation?: string }>;
  noteRu: string | null;
  alternativeRu: string | null;
  syntaxLinks: SyntaxLink[];
  sidecarOnly: number[];
}

const sentences = new Map((entries as KazakhSentenceOverlay[]).map(entry => [entry.id, entry]));
const tokens = new Map([...sentences.values()].flatMap(entry =>
  entry.tokens.map(token => [token.card.tokenId, { entry, token }] as const)));
const topicById = new Map(topics.map(topic => [topic.id, topic]));
export const kazakhRelations: Record<string, readonly (string | null)[]> = relationDefinitions;

export const kazakhStatusAllowed = (status: string) =>
  status === 'verified' || status === 'editorial_review';

export function getKazakhSentenceOverlay(sentence: Sentence): KazakhSentenceOverlay | undefined {
  if (sentence.language !== 'Қазақша' || (sentence.source && sentence.source !== 'seed')) return;
  const entry = sentences.get(sentence.id);
  // The importer verifies SHA-256 of this exact UTF-8 seed text. Comparing the
  // original string at runtime checks the same identity without Node crypto.
  if (!entry || !kazakhStatusAllowed(entry.status) || entry.text !== sentence.sentence ||
    entry.tokens.length !== sentence.words.length ||
    !entry.tokens.every((token, index) => token.index === index && token.card.surface === sentence.words[index].text) ||
    !isValidSyntaxLinks(entry.syntaxLinks, sentence.words)) return;
  return entry;
}

export function getKazakhContextToken(entry: KazakhSentenceOverlay | undefined, index: number) {
  if (!entry || !kazakhStatusAllowed(entry.status)) return;
  const token = entry.tokens[index];
  if (token && token.index === index && kazakhStatusAllowed(token.status) &&
    kazakhStatusAllowed(token.card.status)) return token;
}

export function kazakhTopic(id: string | null | undefined) {
  const topic = id ? topicById.get(id) : undefined;
  if (topic && kazakhStatusAllowed(topic.status)) return topic;
}

/** Preserve authored/proposed links and add overlay links only at new endpoints. */
export const linkEndpoint = (link: SyntaxLink) => link.head.join(',') + ':' + link.dependent.join(',');
export function explanationLinks(words: Token[], links?: SyntaxLink[], overlay?: KazakhSentenceOverlay) {
  const original = isValidSyntaxLinks(links, words) ? links : [];
  const existing = new Set(original.map(linkEndpoint));
  const imported = overlay?.syntaxLinks.filter(link => !existing.has(linkEndpoint(link))) ?? [];
  return { original, imported };
}

export function contextLayers(token: KazakhContextToken) {
  const topics = token.card.knowledgeIds.flatMap(id => kazakhTopic(id) ?? []);
  return { token, topics, get comparisons() { return kazakhComparisons(token); } };
}

export function kazakhComparisons(token: KazakhContextToken) {
  const contextual = token.card.compareTokenIds.flatMap(id => {
    const match = tokens.get(id);
    if (!match || !getKazakhContextToken(match.entry, match.token.index)) return [];
    return [{ id, origin: 'seed' as const, status: match.token.card.status, surface: match.token.card.surface, explanation: match.token.card.whatThisFormTellsYou.glossRu,
      context: match.entry.text }];
  });
  const standalone = forms.filter(form => form.lemma === token.lemma && form.surface !== token.card.surface &&
    kazakhStatusAllowed(form.status)).map(form => ({
    id: form.id, origin: 'illustration' as const, status: form.status, surface: form.surface, explanation: form.layers.find(layer => layer.meaningRu)?.meaningRu ?? '',
    context: form.layers.find(layer => layer.explanationRu)?.explanationRu ?? '',
  }));
  return [...contextual, ...standalone];
}

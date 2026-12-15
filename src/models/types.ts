import type { MarkerHint } from './study';
export interface WordReview {
  streak: number;
  lapses: number;
  answeredAt: string;
  dueAt: string;
}
export interface Word {
  id?: string;
  word?: string; // from mock
  meaning?: string; // from mock
  translations?: Record<string, string>; // from mock

  eng?: string;
  ru?: string;
  it?: string;
  es?: string;
  de?: string;
  fr?: string;
  count: number;
  is_learned: number;
  last_shown?: string; // ISO date string — most recent show in ANY language (legacy / fallback)
  last_shown_by_lang?: Record<string, string>; // ISO date string per language code
  knowledge_stats?: string | Record<string, boolean>; // JSON string from DB, parsed to object
  show_stats?: string | Record<string, number>; // JSON string from DB, parsed to object
  review_by_lang?: Record<string, WordReview>;
  snoozed_until_by_lang?: Record<string, string>; // ISO date string per language code
  personal_association?: string; // user's personal context/meaning
  is_favorite?: boolean;
  /** Source language of a custom word; the internal `eng` field remains its stable key. */
  source_language?: string;
  /** Zipf word frequency per language code (roughly 0..7.5). */
  freq?: Record<string, number>;
}

export type SyntaxRole =
  | 'Predicate'
  | 'Subject'
  | 'Attribute'
  | 'Attribute_Subject'
  | 'Object'
  | 'Attribute_Object'
  | 'Circumstance'
  | 'Adverbial'
  | 'Conjunction'
  | 'Preposition'
  | 'Particle'
  | 'Article'
  | 'Other';

export interface Token {
  text: string;
  label: string;
  role: SyntaxRole;
  parts?: string[]; // In new data parts is just an array of strings
  translation: string;
  is_in_my_dict: boolean;
  /** Existing dictionary reference; null means that this token is not yet in the user's dictionary. */
  dictionary_word?: string | null;
  /** Canonical lemma for adding the token to the dictionary, even when it is not there yet. */
  dictionary_form?: string;
  /** Explicit grammatical base; absent in legacy/manual data. */
  clauseIndex?: number;
  /** Contextual explanation on the first word of a multiword predicate. */
  predicateExplanation?: string;
}

export interface SyntaxLink {
  head: number[];
  dependent: number[];
  kind: 'subject' | 'object' | 'modifier' | 'circumstance' | 'clause' | 'coordination';
  question: string;
  evidence: string;
  status: 'authored' | 'proposed';
}

export interface Sentence {
  syntaxLinks?: SyntaxLink[];
  corpusSource?: { kind: 'dataset' | 'adapted' | 'local'; label: string; url?: string; rowIndex: number };
  markerHints?: MarkerHint[];
  id: string;
  language: string;
  sentence: string; // The original text is now in 'sentence' property
  words: Token[];   // Tokens are now in 'words' property
  source?: 'seed' | 'manual' | 'generated';
  /** Epoch ms when a generated sentence was created; used to surface fresh batches first. */
  createdAt?: number;
  literalTranslation?: string;
  learningGoal?: string;
  /** Local task key used to preserve batch order through validation/retries. */
  generationTaskId?: string;
  /** Shared by every sentence generated in one batch; used to reassemble growing series. */
  generationBatchId?: string;
  generationSource?: string;
  /** 0-based position inside a growing series (base, +attribute, +object, +circumstance). Absent for stand-alone cards. */
  chainStep?: number;
}

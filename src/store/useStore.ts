import type { StructureAttempt } from '../models/study';
import { abortError, cancelGenerations, checkAborted } from '../services/generationControl';
import { translateSentenceWord } from '../services/sentenceWordTranslation';
import { create } from 'zustand';
import { persist, createJSONStorage, type PersistStorage } from 'zustand/middleware';
import { MAIN_PROGRESS_KEY, progressStorage, registerBeforeFlush } from '../services/progressStorage';
import { Word, Sentence, Token } from '../models/types';
import { WorkoutSnapshot, calculateIMWIndex } from '../utils/statistics';
import { cleanDictionaryForm, getWordKey, getWordTranslation } from '../utils/words';
import { localDateKey } from '../utils/date';
import { sentenceFingerprint } from '../utils/sentenceValidation';
import { asManualSentence, prepareSentenceEdit } from '../utils/sentences';
import { trimGeneratedCache } from '../utils/sentenceQueue';
import { LANGUAGES } from '../constants/languages';
import { applyWordProgress, baseStaticWords, deriveCatalog, mergeSentences } from './catalog';
import { createDefaultProgress, pickMainProgress, PersistedProgress, UserWordProgress, WordAiVerification, type MainProgress } from './progressTypes';
import { parseProgress } from './progressValidation';
import { hydrateStudyTime, replaceStudyTime, useStudyTimeStore } from './studyTimeStore';
import { effectiveWordProgress, undoKnowledge, type KnowledgeUndo } from '../utils/wordProgress';
import { nextWordReview } from '../utils/wordStudy';
import { snapshotSentenceAnalysis } from '../utils/sentenceStatistics';
import { activeExperimentRun, EXPERIMENTS, type ExperimentId } from '../models/experiments';
import { SENTENCE_LESSON_EXPERIMENT, type ExerciseCheckpoint } from '../models/sentenceLessons';
import { advanceLesson, emptyLessonProgress, isExerciseCheckpoint, planSentenceLesson } from '../utils/sentenceLessons';
import { observeSentence } from '../services/studyObservation';
import { emptyStudyHistory, migrateLegacyHistory, outcomeOf, type CompletionKind } from './studyHistory';
import {
  hydrateStudyHistory, recordCompletedAnalysis, recordObservedAnswer, recordWordConsolidation, replaceStudyHistory,
  reviseCompletedAnalysesOf, retractWordConsolidation,
} from './studyHistoryStore';
export type { PersistedProgress, UserWordProgress, WordAiVerification, WordAiIssue } from './progressTypes';

interface TargetSentenceInfo {
  langCode: string;
  sentenceId?: string;
  sentenceIndex?: number;
  highlightWord?: string;
}

interface AppState extends MainProgress {
  /** The existing completion point. kind (UI-01E2) records how the analysis was completed. */
  recordSentenceAnalysis: (sentence: Sentence, presentationId: string, kind?: CompletionKind) => void;
  startSentenceLesson: (code: string, count?: 3 | 5) => void;
  updateSentenceLesson: (code: string, lessonId: string, position: number, checkpoint: ExerciseCheckpoint) => void;
  advanceSentenceLesson: (code: string, lessonId: string, position: number, skip?: boolean) => void;
  startExperiment: (id: ExperimentId) => void;
  stopExperiment: (id: ExperimentId) => void;
  setExperimentNote: (id: ExperimentId, note: string, runId?: string) => void;
  progressRevision: number;
  undoWordKnowledge: (wordKey: string, undo: KnowledgeUndo) => void;
  recordStructureAttempt: (attempt: StructureAttempt) => void;
  disputeStructureAttempt: (id: string) => void;
  words: Word[];
  sentences: Sentence[];
  targetSentenceInfo: TargetSentenceInfo | null;

  // Actions
  initializeStore: () => void;
  recordImwSnapshot: () => void;
  setLanguages: (langs: string[]) => void;
  setTargetSentenceInfo: (info: TargetSentenceInfo | null) => void;
  markWordKnown: (wordEng: string, lang: string, isKnown: boolean) => void;
  snoozeWord: (wordEng: string, lang: string, days: number) => void;
  incrementShowCount: (wordEng: string, lang: string) => void;
  incrementShowCounts: (wordEngs: string[], lang: string) => void;
  recordTripleCardShow: (wordEng: string) => void;
  markTripleKnown: (wordEng: string) => void;
  saveWordAssociation: (wordEng: string, assoc: string) => void;
  setWordAiVerification: (wordKey: string, verification: WordAiVerification) => void;
  addSentence: (sentence: Sentence) => void;
  addGeneratedSentences: (sentences: Sentence[]) => void;
  clearGeneratedSentences: (languageLabel?: string) => void;
  updateSentence: (id: string, sentence: Sentence) => void;
  updateWordDetails: (wordKey: string, details: { word?: string; ru?: string; translations?: Record<string, string>; personal_association?: string }) => void;
  addCustomWord: (word: Word) => void;
  deleteWord: (wordKey: string) => void;
  addWordFromSentenceToken: (token: Token, languageCode: string, sentence: string,
    options?: { translations?: Record<string, string>; signal?: AbortSignal }) => Promise<boolean>;
  resetStatistics: () => void;
  addWorkoutSnapshot: (snapshot: WorkoutSnapshot) => void;
  setWordTourSize: (count: number) => void;
  setSentenceWorkoutCount: (count: number) => void;
  setWorkoutWordCount: (count: number) => void;
  setWorkoutLearnedWordCount: (count: number) => void;
  setWorkoutFavoritesOnly: (onlyFavorites: boolean) => void;
  wordsFavoritesOnly: boolean;
  setWordsFavoritesOnly: (onlyFavorites: boolean) => void;
  setHasSeenSnoozeHint: (hasSeen: boolean) => void;
  toggleWordFavorite: (wordEng: string) => void;
  restoreWordProgress: (wordEng: string, previousProgress: UserWordProgress | null) => void;
  exportProgress: () => PersistedProgress;
  importProgress: (data: unknown) => { ok: boolean; error?: string };
}


// Hydration status lives outside persistence: reporting a read error must not
// overwrite the unread/corrupted on-device data with the default state.
export const useHydrationState = create<{ ready: boolean; error: string | null }>(() => ({ ready: false, error: null }));
const MAX_GENERATED = 80;
const normalize = (value: string) => value.trim().toLocaleLowerCase();
const baseStaticByKey = new Map<string, Word>(baseStaticWords.map(word => [getWordKey(word), word]));

const replaceUpdatedWords = (words: Word[], keySet: Set<string>, resolveWord: (key: string) => Word | undefined): Word[] => {
  if (!keySet.size) return words;
  const nextWords = words.slice();
  let remaining = keySet.size;
  for (let i = 0; i < nextWords.length && remaining > 0; i++) {
    const key = getWordKey(nextWords[i]);
    if (!keySet.has(key)) continue;
    const updated = resolveWord(key);
    if (updated) nextWords[i] = updated;
    remaining--;
  }
  return nextWords;
};

const legacyHistoryInput = (progress: MainProgress) => ({
  sentenceAnalyses: progress.sentenceAnalyses, structureAttempts: progress.structureAttempts,
  cards: deriveCatalog(progress).sentences, observe: observeSentence,
});

// Knowledge marks are the current consolidation criterion: record when a language's mark becomes true.
const knownLanguages = (progress?: UserWordProgress) =>
  new Set(Object.entries(progress?.knowledge_stats ?? {}).filter(([, known]) => known === true).map(([lang]) => lang));
function recordKnowledgeChange(key: string, before: UserWordProgress | undefined, after: UserWordProgress | undefined, undo = false) {
  const previous = knownLanguages(before), next = knownLanguages(after);
  for (const lang of next) if (!previous.has(lang)) recordWordConsolidation(lang, key);
  if (undo) for (const lang of previous) if (!next.has(lang)) retractWordConsolidation(lang, key, 0);
}

const PERSIST_DEBOUNCE_MS = 400;
const jsonStorage = createJSONStorage<MainProgress>(() => progressStorage)!;
let pendingPersist: { name: string; value: Parameters<typeof jsonStorage.setItem>[1] } | null = null;
let persistTimer: ReturnType<typeof setTimeout> | undefined;

const flushPendingPersist = () => {
  if (persistTimer !== undefined) {
    clearTimeout(persistTimer);
    persistTimer = undefined;
  }
  const pending = pendingPersist;
  if (!pending) return;
  pendingPersist = null;
  void jsonStorage.setItem(pending.name, pending.value);
};

registerBeforeFlush(MAIN_PROGRESS_KEY, flushPendingPersist);

const mainProgressStorage: PersistStorage<MainProgress> = {
  ...jsonStorage,
  async getItem(name) {
    flushPendingPersist();
    const saved = await jsonStorage.getItem(name);
    const { studyTime, ...progress } = saved ? parseProgress(saved.state) : createDefaultProgress();
    await hydrateStudyTime(studyTime);
    await hydrateStudyHistory(() => legacyHistoryInput(progress));
    return saved ? { ...saved, state: progress } : null;
  },
  // Defer JSON.stringify + AsyncStorage writes so rapid card swipes never block the JS thread.
  setItem(name, value) {
    pendingPersist = { name, value };
    if (persistTimer !== undefined) clearTimeout(persistTimer);
    persistTimer = setTimeout(flushPendingPersist, PERSIST_DEBOUNCE_MS);
  },
  removeItem(name) {
    if (persistTimer !== undefined) {
      clearTimeout(persistTimer);
      persistTimer = undefined;
    }
    pendingPersist = null;
    return jsonStorage.removeItem(name);
  },
};

export const useStore = create<AppState>()(persist<AppState, [], [], MainProgress>((set, get) => {
  const baseFor = (key: string) => get().customWords.find(word => getWordKey(word) === key)
    ?? baseStaticByKey.get(key);

  // Persisted overrides are authoritative; the same projection is used on edit,
  // undo, import and hydration. Custom words remain immutable base definitions.
  const updateProgress = (key: string, update: (progress: UserWordProgress) => UserWordProgress, undo = false) => {
    if (get().deletedWordKeys.includes(key)) return;
    set(state => {
      const base = baseFor(key);
      const before = effectiveWordProgress(base, state.userWordProgress[key]);
      const progress = update(before);
      recordKnowledgeChange(key, before, progress, undo);
      const words = base
        ? replaceUpdatedWords(state.words, new Set([key]), () => applyWordProgress(base, progress))
        : state.words;
      return {
        userWordProgress: { ...state.userWordProgress, [key]: progress },
        words,
      };
    });
  };

  const recordShows = (keys: string[], languages: string[]) => {
    if (!keys.length || !languages.length) return;
    const now = new Date().toISOString();
    const today = localDateKey();
    const uniqueKeys = [...new Set(keys.filter(key => key && !get().deletedWordKeys.includes(key) && baseFor(key)))];
    if (!uniqueKeys.length) return;

    set(state => {
      const userWordProgress = { ...state.userWordProgress };
      const keySet = new Set(uniqueKeys);
      for (const key of uniqueKeys) {
        const previous = effectiveWordProgress(baseFor(key), userWordProgress[key]);
        const showStats = { ...previous.show_stats };
        const lastShown = { ...previous.last_shown_by_lang };
        for (const lang of languages) {
          showStats[lang] = (showStats[lang] ?? 0) + 1;
          lastShown[lang] = now;
        }
        userWordProgress[key] = {
          ...previous,
          count: (previous.count ?? 0) + 1,
          show_stats: showStats,
          last_shown: now,
          last_shown_by_lang: lastShown,
        };
      }
      return {
        userWordProgress,
        words: replaceUpdatedWords(state.words, keySet, key => {
          const base = baseFor(key);
          return base ? applyWordProgress(base, userWordProgress[key]) : undefined;
        }),
        dailyShows: { ...state.dailyShows, [today]: (state.dailyShows[today] ?? 0) + uniqueKeys.length },
      };
    });
  };

  const defaults = pickMainProgress(createDefaultProgress());
  return {
    ...defaults, ...deriveCatalog(defaults), targetSentenceInfo: null, progressRevision: 0,
    recordSentenceAnalysis: (sentence, presentationId, kind = 'reveal') => set(state => {
      if (!sentence.words.length || state.sentenceAnalyses.some(item => item.id === presentationId)) return {};
      recordCompletedAnalysis(sentence, presentationId, kind);
      const key = sentenceFingerprint(sentence.language, sentence.sentence);
      return {
        sentenceAnalyses: [...state.sentenceAnalyses, snapshotSentenceAnalysis(sentence, presentationId)].slice(-500),
        studiedSentences: state.studiedSentences[key] ? state.studiedSentences : { ...state.studiedSentences, [key]: true },
      };
    }),
    undoWordKnowledge: (key, undo) => updateProgress(key, progress => undoKnowledge(progress, undo, get().activeLanguages), true),
    recordStructureAttempt: attempt => set(state => {
      const previous = state.structureAttempts.find(a => a.id === attempt.id);
      recordObservedAnswer(attempt, Date.parse(attempt.createdAt), previous && outcomeOf(previous));
      return { structureAttempts: [...state.structureAttempts.filter(a => a.id !== attempt.id), attempt].slice(-500) };
    }),
    disputeStructureAttempt: id => set(state => {
      const attempt = state.structureAttempts.find(a => a.id === id);
      // The answer stays where it happened; only its outcome moves to "disputed".
      if (attempt && attempt.result !== 'disputed') {
        recordObservedAnswer({ ...attempt, result: 'disputed' }, Date.parse(attempt.createdAt), outcomeOf(attempt));
      }
      return { structureAttempts: state.structureAttempts.map(a => a.id === id ? { ...a, result: 'disputed' as const } : a) };
    }),
    initializeStore: () => set(deriveCatalog(get())),
    recordImwSnapshot: () => set(state => {
      if (!state.words.length || !state.activeLanguages.length) return {};
      const { overall, byLanguage } = calculateIMWIndex(state.words, state.activeLanguages);
      const date = localDateKey();
      return { imwSnapshots: [...state.imwSnapshots.filter(item => item.date !== date), { date, imw: overall, byLang: byLanguage }].slice(-180) };
    }),
    setLanguages: langs => {
      const activeLanguages = [...new Set(langs)].filter(code => LANGUAGES.some(lang => lang.code === code));
      if (activeLanguages.length) { cancelGenerations(); set({ activeLanguages }); }
    },
    setTargetSentenceInfo: targetSentenceInfo => set({ targetSentenceInfo }),
    markWordKnown: (key, lang, known) => updateProgress(key, progress => {
      const knowledge = { ...progress.knowledge_stats, [lang]: known };
      return { ...progress, knowledge_stats: knowledge,
        review_by_lang: { ...progress.review_by_lang, [lang]: nextWordReview(progress.review_by_lang?.[lang], known) },
        is_learned: get().activeLanguages.every(code => knowledge[code] === true) ? 1 : 0 };
    }),
    snoozeWord: (key, lang, days) => {
      if (!Number.isFinite(days) || days < 0 || days > 3650) return;
      updateProgress(key, progress => ({ ...progress, snoozed_until_by_lang: {
        ...progress.snoozed_until_by_lang, [lang]: new Date(Date.now() + days * 86400000).toISOString(),
      } }));
    },
    incrementShowCount: (key, lang) => recordShows([key], [lang]),
    incrementShowCounts: (keys, lang) => recordShows(keys, [lang]),
    recordTripleCardShow: key => recordShows([key], get().activeLanguages),
    markTripleKnown: key => updateProgress(key, progress => ({
      ...progress, is_learned: 1, knowledge_stats: {
        ...progress.knowledge_stats, ...Object.fromEntries(get().activeLanguages.map(lang => [lang, true])),
      },
      review_by_lang: { ...progress.review_by_lang, ...Object.fromEntries(get().activeLanguages.map(lang =>
        [lang, nextWordReview(progress.review_by_lang?.[lang], true)])) },
    })),
    saveWordAssociation: (key, association) => updateProgress(key, progress => ({ ...progress, personal_association: association })),
    setWordAiVerification: (key, verification) => updateProgress(key, progress => ({ ...progress, ai_verification: verification })),
    updateWordDetails: (key, details) => updateProgress(key, progress => ({
      ...progress,
      custom_word: details.word ?? details.translations?.[baseFor(key)?.source_language || 'en'] ?? progress.custom_word,
      custom_ru: details.ru ?? details.translations?.ru ?? progress.custom_ru,
      ...(details.personal_association !== undefined ? { personal_association: details.personal_association } : {}),
      custom_translations: { ...progress.custom_translations, ...details.translations, ...(details.ru !== undefined ? { ru: details.ru } : {}) },
      // A changed translation invalidates a previous AI verdict.
      ...(details.word !== undefined || details.ru !== undefined || details.translations ? { ai_verification: undefined } : {}),
    })),
    toggleWordFavorite: key => updateProgress(key, progress => ({
      ...progress, is_favorite: !(progress.is_favorite ?? baseFor(key)?.is_favorite ?? false),
    })),
    restoreWordProgress: (key, previousProgress) => set(state => {
      if (state.deletedWordKeys.includes(key)) return state;
      recordKnowledgeChange(key, effectiveWordProgress(baseFor(key), state.userWordProgress[key]),
        effectiveWordProgress(baseFor(key), previousProgress ?? undefined), true);
      const userWordProgress = { ...state.userWordProgress };
      if (previousProgress) userWordProgress[key] = previousProgress;
      else delete userWordProgress[key];
      const base = baseFor(key);
      return { userWordProgress, words: state.words.map(word =>
        getWordKey(word) === key && base ? applyWordProgress(base, previousProgress ?? undefined) : word) };
    }),
    addCustomWord: word => set(state => {
      const key = getWordKey(word);
      if (!key || state.words.some(item => getWordKey(item) === key)) return {};
      return {
        customWords: [word, ...state.customWords.filter(item => getWordKey(item) !== key)],
        deletedWordKeys: state.deletedWordKeys.filter(deletedKey => deletedKey !== key),
        words: [word, ...state.words],
      };
    }),
    deleteWord: key => {
      const state = get();
      if (!key || !state.words.some(word => getWordKey(word) === key)) return;
      const userWordProgress = { ...state.userWordProgress };
      delete userWordProgress[key];
      set({
        userWordProgress,
        deletedWordKeys: [...state.deletedWordKeys, key],
        customWords: state.customWords.filter(word => getWordKey(word) !== key),
        words: state.words.filter(word => getWordKey(word) !== key),
      });
    },
    addWordFromSentenceToken: async (token, languageCode, sentence, options) => {
      const dictionaryForm = cleanDictionaryForm(token.dictionary_form || token.dictionary_word || token.text || '');
      if (!dictionaryForm || !LANGUAGES.some(({ code }) => code === languageCode)) {
        throw new Error('Не удалось определить словарную форму или язык слова.');
      }
      checkAborted(options?.signal);
      const normalized = normalize(dictionaryForm);
      const key = 'user:' + languageCode + ':' + normalized;
      const alreadyInDictionary = () => get().words.some(word => getWordKey(word) === key ||
        normalize(getWordTranslation(word, languageCode)) === normalized ||
        (word.source_language === languageCode && normalize(word.word || '') === normalized));
      if (alreadyInDictionary()) return false;

      const revision = get().progressRevision;
      const { ru, ...translations } = await translateSentenceWord(token, dictionaryForm, languageCode, sentence,
        options?.translations, options?.signal);
      checkAborted(options?.signal);
      if (get().progressRevision !== revision) throw abortError();
      if (alreadyInDictionary()) return false;
      get().addCustomWord({ id: key, eng: key, word: dictionaryForm, ru,
        translations, source_language: languageCode, count: 0, is_learned: 0, knowledge_stats: {}, show_stats: {},
        personal_association: '', is_favorite: false });
      return true;
    },
    addSentence: sentence => set(state => {
      const customSentences = [...state.customSentences.filter(item => item.id !== sentence.id), asManualSentence(sentence)];
      return { customSentences, sentences: mergeSentences(customSentences, state.generatedSentences) };
    }),
    updateSentence: (id, sentence) => set(state => {
      const edited = prepareSentenceEdit(state.sentences.find(item => item.id === id), sentence, id);
      // A corrected annotation of the same text refines recent projections; the facts stay.
      reviseCompletedAnalysesOf(edited);
      const customSentences = [...state.customSentences.filter(item => item.id !== id), edited];
      const generatedSentences = state.generatedSentences.filter(item => item.id !== id);
      return { customSentences, generatedSentences, sentences: mergeSentences(customSentences, generatedSentences) };
    }),
    addGeneratedSentences: incoming => set(state => {
      const fingerprints = new Set(state.sentences.map(sentence => sentenceFingerprint(sentence.language, sentence.sentence)));
      const ids = new Set(state.sentences.map(sentence => sentence.id));
      const chainSteps = new Map<string, Set<number>>();
      for (const sentence of state.generatedSentences) {
        if (sentence.generationBatchId && sentence.chainStep !== undefined) {
          const steps = chainSteps.get(sentence.generationBatchId) ?? new Set<number>();
          steps.add(sentence.chainStep);
          chainSteps.set(sentence.generationBatchId, steps);
        }
      }
      const unique = incoming.filter(sentence => {
        const fingerprint = sentenceFingerprint(sentence.language, sentence.sentence);
        if (fingerprints.has(fingerprint) || ids.has(sentence.id)) return false;
        const { generationBatchId, chainStep } = sentence;
        if (generationBatchId && chainStep !== undefined) {
          const steps = chainSteps.get(generationBatchId) ?? new Set<number>();
          if (steps.has(chainStep) || (chainStep > 0 && !steps.has(chainStep - 1))) return false;
          steps.add(chainStep);
          chainSteps.set(generationBatchId, steps);
        }
        fingerprints.add(fingerprint); ids.add(sentence.id); return true;
      }).map(sentence => ({ ...sentence, source: 'generated' as const }));
      if (!unique.length) return {};
      const generatedSentences = trimGeneratedCache([...state.generatedSentences, ...unique], MAX_GENERATED);
      return { generatedSentences, sentences: mergeSentences(state.customSentences, generatedSentences) };
    }),
    clearGeneratedSentences: language => set(state => {
      cancelGenerations(LANGUAGES.find(item => item.label === language)?.code);
      const generatedSentences = state.generatedSentences.filter(sentence => language && !sentence.language.toLowerCase().includes(language.toLowerCase()));
      return { generatedSentences, sentences: mergeSentences(state.customSentences, generatedSentences) };
    }),
    resetStatistics: () => {
      cancelGenerations();
      const state = get();
      const userWordProgress = Object.fromEntries(Object.entries(state.userWordProgress).map(([key, progress]) => [key, {
        custom_word: progress.custom_word, custom_ru: progress.custom_ru, custom_translations: progress.custom_translations,
        personal_association: progress.personal_association, is_favorite: progress.is_favorite, ai_verification: progress.ai_verification,
      }]));
      const customWords = state.customWords.map(word => ({ ...word, count: 0, is_learned: 0,
        knowledge_stats: {}, show_stats: {}, review_by_lang: undefined, last_shown: undefined, last_shown_by_lang: undefined, snoozed_until_by_lang: undefined }));
      const next = { ...state, sentenceAnalyses: [], studiedSentences: {}, structureAttempts: [], sentenceLessons: {}, userWordProgress, customWords,
        dailyShows: {}, workoutSnapshots: [], imwSnapshots: [] };
      void replaceStudyTime({});
      void replaceStudyHistory(emptyStudyHistory());
      set({ ...pickMainProgress(next), ...deriveCatalog(next), progressRevision: state.progressRevision + 1 });
    },
    addWorkoutSnapshot: snapshot => set(state => ({ workoutSnapshots: [...state.workoutSnapshots, snapshot].slice(-200) })),
    setWordTourSize: count => {
      if (!Number.isSafeInteger(count) || count < 1 || count > 100) return;
      set({ wordTourSize: count });
    },
    setSentenceWorkoutCount: count => {
      if (!Number.isSafeInteger(count) || count < 1 || count > 100) return;
      set({ sentenceWorkoutCount: count });
    },
    setWorkoutWordCount: count => {
      if (!Number.isSafeInteger(count) || count < 1 || count > 100) return;
      set(state => ({ workoutWordCount: count, workoutLearnedWordCount: Math.min(count, state.workoutLearnedWordCount) }));
    },
    setWorkoutLearnedWordCount: count => {
      if (!Number.isSafeInteger(count) || count < 0) return;
      set({ workoutLearnedWordCount: Math.min(count, get().workoutWordCount) });
    },
    setWorkoutFavoritesOnly: workoutFavoritesOnly => set({ workoutFavoritesOnly }),
    setWordsFavoritesOnly: wordsFavoritesOnly => set({ wordsFavoritesOnly }),
    setHasSeenSnoozeHint: hasSeenSnoozeHint => set({ hasSeenSnoozeHint }),
    startSentenceLesson: (code, count = 5) => set(state => {
      if (!activeExperimentRun(state.experiments[SENTENCE_LESSON_EXPERIMENT]) || !state.activeLanguages.includes(code) || ![3, 5].includes(count)) return state;
      const progress = state.sentenceLessons[code] ?? emptyLessonProgress();
      if (progress.current && !progress.current.completedAt) return state;
      const current = planSentenceLesson(code, state.sentences, progress, state.structureAttempts, count);
      return current ? { sentenceLessons: { ...state.sentenceLessons, [code]: { ...progress, current } } } : state;
    }),
    updateSentenceLesson: (code, lessonId, position, checkpoint) => set(state => {
      const progress = state.sentenceLessons[code], lesson = progress?.current;
      if (!activeExperimentRun(state.experiments[SENTENCE_LESSON_EXPERIMENT]) || !state.activeLanguages.includes(code) ||
        !lesson || lesson.id !== lessonId || lesson.position !== position || lesson.completedAt) return state;
      const item = lesson.items[position];
      if (checkpoint.id !== item.progress.id || !isExerciseCheckpoint(checkpoint, item.sentence, lesson.focus)) return state;
      const items = lesson.items.map((card, index) => index === position ? { ...card, progress: checkpoint } : card);
      return { sentenceLessons: { ...state.sentenceLessons, [code]: { ...progress, current: { ...lesson, items } } } };
    }),
    advanceSentenceLesson: (code, lessonId, position, skip = false) => set(state => {
      const progress = state.sentenceLessons[code], lesson = progress?.current;
      if (!activeExperimentRun(state.experiments[SENTENCE_LESSON_EXPERIMENT]) || !state.activeLanguages.includes(code) ||
        !lesson || lesson.id !== lessonId || lesson.position !== position || lesson.completedAt) return state;
      const next = advanceLesson(progress, skip);
      return next === progress ? state : { sentenceLessons: { ...state.sentenceLessons, [code]: next } };
    }),
    startExperiment: id => {
      if (!EXPERIMENTS.some(experiment => experiment.id === id)) return;
      set(state => {
        const experiment = state.experiments[id] ?? { note: '', runs: [] };
        if (activeExperimentRun(experiment)) return state;
        const lastStop = experiment.runs[experiment.runs.length - 1]?.stoppedAt;
        const now = new Date(Math.max(Date.now(), lastStop ? Date.parse(lastStop) : 0)).toISOString();
        const run = { id: `run-${Date.now()}-${Math.random().toString(36).slice(2)}`, startedAt: now, stoppedAt: null, note: '' };
        return { experiments: { ...state.experiments, [id]: { ...experiment, runs: [...experiment.runs, run] } } };
      });
    },
    stopExperiment: id => set(state => {
      const experiment = state.experiments[id];
      const active = activeExperimentRun(experiment);
      if (!active) return state;
      const stoppedAt = new Date(Math.max(Date.now(), Date.parse(active.startedAt))).toISOString();
      return { experiments: { ...state.experiments, [id]: { ...experiment,
        runs: experiment.runs.map(run => run.id === active.id ? { ...run, stoppedAt } : run),
      } } };
    }),
    setExperimentNote: (id, note, runId) => {
      if (!EXPERIMENTS.some(experiment => experiment.id === id)) return;
      set(state => {
        const experiment = state.experiments[id] ?? { note: '', runs: [] };
        if (runId !== undefined && !experiment.runs.some(run => run.id === runId)) return state;
        return { experiments: { ...state.experiments, [id]: runId === undefined ? { ...experiment, note } : {
          ...experiment, runs: experiment.runs.map(run => run.id === runId ? { ...run, note } : run),
        } } };
      });
    },
    exportProgress: () => JSON.parse(JSON.stringify({
      ...pickMainProgress(get()), studyTime: useStudyTimeStore.getState().history,
    })) as PersistedProgress,
    importProgress: data => {
      try {
        const { studyTime, ...progress } = parseProgress(data);
        const catalog = deriveCatalog(progress);
        cancelGenerations();
        void replaceStudyTime(studyTime);
        // A backup without the long-term history carries its own old window: rebuild from it, as for an old profile.
        void replaceStudyHistory(migrateLegacyHistory(legacyHistoryInput(progress)));
        set({ ...progress, ...catalog, targetSentenceInfo: null,
          languageNotes: progress.languageNotes ?? get().languageNotes,
          noteDrafts: progress.noteDrafts ?? get().noteDrafts,
          progressRevision: get().progressRevision + 1 });
        return { ok: true };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : 'Не удалось восстановить прогресс.' };
      }
    },
  };
}, {
  name: MAIN_PROGRESS_KEY,
  storage: mainProgressStorage,
  partialize: pickMainProgress,
  onRehydrateStorage: () => (state, error) => {
    if (error) {
      useHydrationState.setState({ ready: false, error: 'Не удалось прочитать сохранённый прогресс. Повторите загрузку.' });
      return;
    }
    state?.initializeStore();
    useHydrationState.setState({ ready: true, error: null });
  },
}));

import { generationContext, checkAborted, isAbortError, abortableDelay } from './generationControl';
import { planningHistory } from '../store/studyHistoryStore';
import { useStore } from '../store/useStore';
import { generateSentenceBatch, isSentenceGenerationConfigured, sentenceGenerationBatchSize } from './sentenceGeneration';
import { LANGUAGES } from '../constants/languages';

let isPrefetching = false;
let lastPrefetchTime = 0;
const MIN_PREFETCH_INTERVAL_MS = 25000; // at least 25 seconds between background prefetch checks
const PREFETCH_THRESHOLD = 6; // top up if fewer than this many unlearned generated sentences
const PREFETCH_BATCH_SIZE = 8;

export async function prefetchSentencesInBackground(): Promise<void> {
  if (isPrefetching) return;
  if (!isSentenceGenerationConfigured()) return;

  const now = Date.now();
  if (now - lastPrefetchTime < MIN_PREFETCH_INTERVAL_MS) return;

  const state = useStore.getState();
  const { activeLanguages, words, addGeneratedSentences } = state;
  if (!activeLanguages || activeLanguages.length === 0 || !words || words.length === 0) return;

  isPrefetching = true;
  lastPrefetchTime = now;

  try {
    for (const langCode of activeLanguages) {
      if (!useStore.getState().activeLanguages.includes(langCode)) continue;
      const langObj = LANGUAGES.find(l => l.code === langCode);
      if (!langObj) continue;

      const cachedCount = useStore.getState().generatedSentences.filter(s =>
        s.source === 'generated' && s.chainStep === undefined &&
        s.language &&
        s.language.toLowerCase().includes(langObj.label.toLowerCase())
      ).length;

      if (cachedCount < PREFETCH_THRESHOLD) {
        try {
          const context = generationContext(langCode);
          const freshState = useStore.getState();
          const freshWords = freshState.words;
          const batchSize = sentenceGenerationBatchSize(freshState.sentenceWorkoutCount ?? PREFETCH_BATCH_SIZE);
          const previous = freshState.sentences.filter(sentence => sentence.language === langObj.label).map(sentence => sentence.sentence);
          const batch = await generateSentenceBatch(langCode, freshWords, batchSize, undefined, previous,
            undefined, 'independent', undefined, planningHistory(freshState));
          checkAborted(context.signal);
          if (batch && batch.length > 0) {
            addGeneratedSentences(batch);
          }
          // Brief breath between languages
          await abortableDelay(2000, context.signal);
        } catch (err) {
          if (isAbortError(err)) break;
          console.warn(`[SentencePrefetch] error for ${langCode}:`, err);
        }
      }
    }
  } finally {
    isPrefetching = false;
  }
}

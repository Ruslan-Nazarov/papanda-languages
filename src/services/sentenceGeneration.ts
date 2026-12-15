import { generationContext, generationPhase, checkAborted, isAbortError, abortableDelay } from './generationControl';
import { Sentence, Word } from '../models/types';
import { formatAiSourceLabel, generateGeminiText, isGeminiConfigured } from './geminiClient';
import { analyzeSentence, preliminaryAnalyses } from './sentenceAnalysis';
import { getAiHubBaseUrl } from './aiHubClient';
import { buildSentenceGenerationPrompt, buildSentenceAnnotationPrompt, getAllDictionaryCandidates, getLanguagePrompt, SENTENCE_ARRAY_SCHEMA, DRAFT_ARRAY_SCHEMA, DictionaryCandidate } from './sentencePrompts';
import { parseSentenceDrafts, planSentenceBatch, SentenceBatchMode, SentenceDraft } from './sentenceCurriculum';
import { ADAPTIVE_PLAN_VERSION, adaptSentenceBatch, summarizeGrammarHistory, type SentencePlanningHistory } from './sentenceAdaptivePlan';
import { grammarOccurrences, grammarTargetIssue, type GrammarGoalId } from './sentenceGrammarGoals';
import { HUB_OUTPUT_TOKENS, buildSentenceQualityPrompt, parseQualityVerdicts, QUALITY_VERDICT_SCHEMA } from './sentenceQuality';
import { preservesSentenceBasis, sentenceFingerprint, validateGeneratedSentencesAsync } from '../utils/sentenceValidation';

const DEFAULT_BATCH_SIZE = 8;
// Composition, annotation, independent card audit; one bounded repair round.
const MAX_GENERATION_ROUNDS = 2;
export const sentenceGenerationBatchSize = (count: number, mode: SentenceBatchMode = 'independent') => {
  if (!getAiHubBaseUrl()) return Math.min(20, Math.max(5, count));
  // Retain the trainer's short/complex curriculum and keep one four-step series.
  return mode === 'development' ? 4 : Math.min(10, Math.max(5, count));
};
export const isSentenceGenerationConfigured = isGeminiConfigured;
export interface RequiredWord { lemma: string; translation?: string }

const parseJSON = (text: string): unknown => {
  try { return JSON.parse(text); } catch { return null; }
};

const generateBatch = async (code: string, candidates: DictionaryCandidate[], count: number, required: RequiredWord | undefined, avoid: string[], signal: AbortSignal,
  { tasks, recent }: ReturnType<typeof adaptSentenceBatch>,
  phase = (text: string) => generationPhase(code, signal, text), reportPartial?: (message: string) => void): Promise<Sentence[]> => {
  const viaHub = Boolean(getAiHubBaseUrl());
  const language = getLanguagePrompt(code);
  const dictionary = [...candidates];
  if (required?.lemma && !dictionary.some(entry => entry.lemma.toLocaleLowerCase() === required.lemma.trim().toLocaleLowerCase())) {
    dictionary.push({ lemma: required.lemma.trim(), translation: required.translation || '' });
  }
  const chainIds = new Set(tasks.filter(task => task.develops).flatMap(task => [task.id, task.develops!]));
  const accepted = new Map<string, Sentence>();
  const fingerprints = new Set(avoid.map(sentence => sentenceFingerprint(language.label, sentence)));
  let errors: string[] = [];
  let partialError: string | undefined;
  for (let round = 0; round < MAX_GENERATION_ROUNDS && accepted.size < count; round++) {
    // Keep useful partial batches without spending another pipeline on optional cards.
    if (round > 0 && !required?.lemma && chainIds.size > 0 && [...chainIds].every(id => accepted.has(id))) break;
    const previousChain = new Map<string, Sentence>();
    if (round > 0 && [...chainIds].some(id => !accepted.has(id))) {
      // A valid base can still be unsuitable for its planned expansion (e.g.
      // "sleeps" cannot acquire a direct object). Reconsider the whole chain.
      for (const id of chainIds) {
        const sentence = accepted.get(id);
        if (sentence) {
          previousChain.set(id, sentence);
          fingerprints.delete(sentenceFingerprint(sentence.language, sentence.sentence));
        }
        accepted.delete(id);
      }
      errors.unshift('Пересоставьте всю связанную серию вместе: выберите основу, которую можно естественно дополнить признаком, дополнением и обстоятельством.');
    }
    const pending = tasks.filter(task => !accepted.has(task.id));
    const context: SentenceDraft[] = [...accepted].map(([taskId, sentence]) => ({ taskId, sentence: sentence.sentence }));
    // This is a structure exercise. Random entries from the full dictionary
    // produced forced collocations; vocabulary is used for lookup afterward.
    const seeds: { lemma: string; translation: string }[] = [];
    if (required?.lemma) seeds.unshift({ lemma: required.lemma.trim(), translation: required.translation || '' });
    let draftSource: string | undefined;
    let auditSource: string | undefined;
    const annotationSources = new Map<string, string>();
    try {
      checkAborted(signal);
      phase(round ? 'Исправляем примеры…' : 'Составляем примеры…');
      const draftText = await generateGeminiText(buildSentenceGenerationPrompt(code, seeds, pending.length,
        [...avoid.slice(-100), ...context.map(item => item.sentence)], required?.lemma, pending, errors, context), {
        modelProfile: 'ai-fast',
        taskName: 'generateSentenceBatch:drafts',
        temperature: 0.8, topP: 0.92, maxOutputTokens: HUB_OUTPUT_TOKENS,
        responseMimeType: 'application/json', responseJsonSchema: DRAFT_ARRAY_SCHEMA,
        onSource: source => { draftSource = formatAiSourceLabel(source); },
      }, undefined, signal);
      const drafts = parseSentenceDrafts(parseJSON(draftText), pending);
      if (!drafts.length) { errors = ['Не получены тексты для заданий.']; continue; }
      phase('Разбираем структуру…');
      const analyses = preliminaryAnalyses(code, drafts);
      const annotations: unknown[] = [];
      for (const group of viaHub ? drafts.map(draft => [draft]) : [drafts]) {
        const groupIds = new Set(group.map(draft => draft.taskId));
        const annotationText = await generateGeminiText(buildSentenceAnnotationPrompt(code,
          viaHub ? pending.filter(task => groupIds.has(task.id)) : pending,
          group, viaHub ? [...context, ...drafts.filter(draft => !groupIds.has(draft.taskId))] : context, analyses), {
          modelProfile: 'ai-text',
          taskName: 'generateSentenceBatch:annotate',
          temperature: 0.2, maxOutputTokens: viaHub ? HUB_OUTPUT_TOKENS : 12288,
          responseMimeType: 'application/json', responseJsonSchema: SENTENCE_ARRAY_SCHEMA,
          onSource: source => {
            const label = formatAiSourceLabel(source);
            if (label) for (const draft of group) annotationSources.set(draft.taskId, label);
          },
        }, undefined, signal);
        const items = parseJSON(annotationText);
        if (Array.isArray(items)) {
          annotations.push(...items.filter(item => !viaHub || groupIds.has(item?.taskId)));
        }
      }
      const result = await validateGeneratedSentencesAsync(annotations, code, language.label, dictionary,
        { tasks: pending, drafts, requiredWord: required?.lemma, analyses, annotationSources }, signal);
      errors = result.errors;
      const proposed = new Map<string, Sentence>();
      // Task order is authoritative even if the model reverses its response.
      for (const task of pending) {
        const sentence = result.sentences.find(item => item.generationTaskId === task.id);
        if (!sentence) { errors.push(`${task.id}: составьте новый естественный пример и надёжный разбор.`); continue; }
        const basis = task.develops && (proposed.get(task.develops) || accepted.get(task.develops));
        if (task.develops && !basis) {
          errors.push(`${task.id}: сначала нужна принятая основа ${task.develops}.`); continue;
        }
        if (basis && !preservesSentenceBasis(basis, sentence)) {
          errors.push(`${task.id}: сохраните значение и форму сказуемого, подлежащее и уже добавленные детали из ${task.develops}.`); continue;
        }
        if (task.grammarTarget) {
          const inherited = basis ? grammarOccurrences(analyses.get(basis.generationTaskId!) ??
            analyzeSentence({ taskId: basis.generationTaskId!, sentence: basis.sentence }, basis)) : [];
          const issue = grammarTargetIssue(task.grammarTarget, grammarOccurrences(analyses.get(task.id)), recent.get(task.id), inherited);
          if (issue) { errors.unshift(`${task.id}: ${issue}`); continue; }
        }
        const fingerprint = sentenceFingerprint(sentence.language, sentence.sentence);
        const duplicatesFallback = !chainIds.has(task.id) && [...previousChain.values()].some(previous =>
          sentenceFingerprint(previous.language, previous.sentence) === fingerprint);
        if (fingerprints.has(fingerprint) || [...proposed.values()].some(item => sentenceFingerprint(item.language, item.sentence) === fingerprint) || duplicatesFallback) {
          errors.push(`${task.id}: повтор предложения.`); continue;
        }
        proposed.set(task.id, sentence);
      }
      if (proposed.size) {
        const candidates = tasks.flatMap(task => proposed.has(task.id) ? [proposed.get(task.id)!] : []);
        phase('Проверяем перевод и разбор…');
        const auditText = await generateGeminiText(buildSentenceQualityPrompt(code, pending, candidates, [...accepted.values()], analyses), {
          modelProfile: 'ai-fast',
          taskName: 'generateSentenceBatch:audit',
          temperature: 0.1, maxOutputTokens: HUB_OUTPUT_TOKENS,
          responseMimeType: 'application/json', responseJsonSchema: QUALITY_VERDICT_SCHEMA,
          onSource: source => { auditSource = formatAiSourceLabel(source); },
        }, undefined, signal);
        const verdicts = parseQualityVerdicts(parseJSON(auditText), pending.filter(t => proposed.has(t.id)));
        for (const task of pending) {
          const sentence = proposed.get(task.id);
          if (!sentence) continue;
          const verdict = verdicts.find(item => item.taskId === task.id)!;
          if (!verdict.passed) { errors.unshift(`${task.id}: ${verdict.reason}`); continue; }
          if (task.develops && !accepted.has(task.develops)) {
            errors.push(`${task.id}: после проверки отсутствует основа ${task.develops}.`); continue;
          }
          fingerprints.add(sentenceFingerprint(sentence.language, sentence.sentence));
          const sources = [
            ['Текст', draftSource], ['Разбор', annotationSources.get(task.id)], ['Аудит', auditSource],
          ].filter(([, label]) => label);
          const generationSource = new Set(sources.map(([, label]) => label)).size === 1
            ? sources[0][1] : sources.map(([stage, label]) => `${stage}: ${label}`).join(' · ');
          accepted.set(task.id, { ...sentence, ...(generationSource ? { generationSource } : {}) });
        }
        const protocol = verdicts.find(v => v.kind === 'protocol');
        if (protocol) {
          partialError = protocol.reason;
          errors.unshift(protocol.reason);
          break;
        }
      }
    } catch (error) {
      if (isAbortError(error)) throw error;
      // Partial background batches are useful, but targeted generation must never
      // succeed without its requested lexeme.
      if ((accepted.size || previousChain.size) && (!required?.lemma || accepted.has('task-1') || previousChain.has('task-1'))) {
        partialError = error instanceof Error ? error.message : 'Генерация прервана.';
        break;
      }
      throw error;
    } finally {
      // Replace a chain as a unit. A failed repair must not discard a longer
      // validated prefix or mix sentences from two different scenes.
      const repairedSize = [...chainIds].filter(id => accepted.has(id)).length;
      if (repairedSize < previousChain.size) {
        for (const id of chainIds) accepted.delete(id);
        for (const [id, sentence] of previousChain) accepted.set(id, sentence);
        fingerprints.clear();
        for (const text of avoid) fingerprints.add(sentenceFingerprint(language.label, text));
        for (const sentence of accepted.values()) fingerprints.add(sentenceFingerprint(sentence.language, sentence.sentence));
      }
    }
  }
  if (!accepted.size || (required?.lemma && !accepted.has('task-1'))) {
    throw new Error(errors[0] || 'ИИ вернул предложения, не прошедшие проверку.');
  }
  checkAborted(signal);
  if (accepted.size < count) {
    reportPartial?.(`Получено ${accepted.size} из ${count} новых предложений.${partialError ? ` ${partialError}` : ''}`);
  }
  const batchId = `batch_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const chainOrder = tasks.filter(task => chainIds.has(task.id)).map(task => task.id);
  return tasks.flatMap(task => accepted.has(task.id) ? [{
    ...accepted.get(task.id)!,
    generationBatchId: batchId,
    ...(chainIds.has(task.id) ? { chainStep: chainOrder.indexOf(task.id) } : {}),
  }] : []);
};

// Share identical work, including its dictionary projection and sentence history.
const pendingBatches = new Map<string, Promise<Sentence[]>>();
// Reservations belong to this language's current generation context. They are
// visible to other batches while work is in flight and never written to progress.
const reservedGoals = new WeakMap<AbortSignal, Set<GrammarGoalId>>();
export const generateSentenceBatch = (code: string, words: Word[], count = DEFAULT_BATCH_SIZE, required?: RequiredWord, previousSentences: string[] = [],
  task?: { signal: AbortSignal; phase: (text: string) => void }, mode: SentenceBatchMode = 'independent',
  reportPartial?: (message: string) => void, history?: SentencePlanningHistory): Promise<Sentence[]> => {
  if (!Number.isSafeInteger(count) || count < 1 || count > 20) return Promise.reject(new Error('Размер набора должен быть от 1 до 20.'));
  const context = generationContext(code);
  const avoid = [...new Set(previousSentences)];
  const dictionary = getAllDictionaryCandidates(words, code);
  const base = planSentenceBatch(count, Boolean(required?.lemma), mode, code);
  const evidence = code === 'kz' && history && !required?.lemma && !context.signal.aborted && !task?.signal.aborted
    ? summarizeGrammarHistory(history) : undefined;
  const initialPlan = adaptSentenceBatch(base, evidence);
  const reserve = () => {
    const used = reservedGoals.get(context.signal) ?? new Set<GrammarGoalId>();
    const plan = used.size ? adaptSentenceBatch(base, evidence, used) : initialPlan;
    const assigned = plan.tasks.flatMap(item => item.grammarTarget ? [item.grammarTarget.id] : []);
    for (const id of assigned) used.add(id);
    if (assigned.length) reservedGoals.set(context.signal, used);
    return { plan, release: () => { for (const id of assigned) used.delete(id); } };
  };
  // Explicit screen tasks own their transport. Cancelling one must not cancel
  // a coalesced trainer request in the same language.
  if (task) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    const signals = [context.signal, task.signal];
    signals.forEach(signal => signal.addEventListener('abort', abort, { once: true }));
    if (signals.some(signal => signal.aborted)) abort();
    const { plan, release } = reserve();
    return Promise.resolve()
      .then(() => { checkAborted(controller.signal); return generateBatch(code, dictionary, count, required, avoid, controller.signal, plan, task.phase, reportPartial); })
      .finally(() => { release(); signals.forEach(signal => signal.removeEventListener('abort', abort)); });
  }
  const key = JSON.stringify([context.version, ADAPTIVE_PLAN_VERSION, code, mode, count, required?.lemma?.trim().toLowerCase(), required?.translation, dictionary, avoid,
    initialPlan.tasks, [...initialPlan.recent].map(([id, { lemmas, frames }]) => [id, [...lemmas].sort(), [...frames].sort()])]);
  const pending = pendingBatches.get(key);
  if (pending) return pending;
  const { plan, release } = reserve();
  const batch = abortableDelay(0, context.signal)
    .then(() => generateBatch(code, dictionary, count, required, avoid, context.signal, plan, undefined, reportPartial))
    .finally(() => { release(); pendingBatches.delete(key); if (!context.signal.aborted) generationPhase(code, context.signal, ''); });
  pendingBatches.set(key, batch);
  return batch;
};

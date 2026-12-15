import { useIsFocused, useNavigation } from '@react-navigation/native';
import { planningHistory } from '../store/studyHistoryStore';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/types';
import { generationContext, checkAborted, isAbortError, cancelGenerations, useGenerationStatus } from '../services/generationControl';
import { useShallow } from 'zustand/react/shallow';
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Pressable, ScrollView, Modal, Platform, ActivityIndicator, Alert, PanResponder, Animated, LayoutAnimation, UIManager, InteractionManager, KeyboardAvoidingView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useStore } from '../store/useStore';
import { baseStaticWords } from '../store/catalog';
import { Sentence, Token, Word } from '../models/types';
import { LANGUAGES } from '../constants/languages';
import { Ionicons } from '@expo/vector-icons';
import SentenceExplanation from '../components/SentenceExplanation';
import SentenceDiscussion from '../components/SentenceDiscussion';
import { cardContext } from '../services/grammarExplanation';
import { explainSentenceWithAI } from '../services/aiService';
import { generateSentenceBatch, isSentenceGenerationConfigured, sentenceGenerationBatchSize, RequiredWord } from '../services/sentenceGeneration';
import { aiUnavailableMessage, getAiAvailability } from '../services/geminiClient';
import { useAiHubTokenVersion } from '../services/aiHubCredentials';
import SentenceEditorModal from '../components/SentenceEditorModal';
import { useCardTransition } from '../hooks/useCardTransition';
import { useReportStudyLanguage } from '../hooks/useStudyTimeTracking';
import { useSentenceEditor } from '../hooks/useSentenceEditor';
import { formatRoleLabel, getRoleColor, formatTokenTranslation } from '../constants/sentencePresentation';
import WordFormModal, { type WordStudySession } from '../components/WordFormModal';
import { TermText } from '../components/GrammarTerms';
import { roleTermId } from '../services/grammarTerms';
import SentenceSyntaxLinks from '../components/SentenceSyntaxLinks';
import SentenceThoughtModal from '../components/SentenceThought';
import SyntaxRelationsModal, { hasRelations, type RelationsMemory } from '../components/SyntaxRelations';
import { StudyButton } from '../components/StudyUI';
import TokenFormParts from '../components/TokenFormParts';
import type { WordFormContext } from '../services/wordFormExplanation';
import { getKazakhContextToken, getKazakhSentenceOverlay } from '../services/kazakhGrammarOverlay';
import { buildWordLookup, cleanDictionaryForm, getWordTranslation } from '../utils/words';
import { SESSION_START, sessionRefreshedLangs } from '../services/sentenceSession';
import { computeDashedFrames, computeSentenceExercisePlan, type ImplicitSubjectStep, tokenRevealIndices } from '../utils/sentenceGroups';
import { DashedUnitNote, describeDashedUnit } from '../utils/predicateForms';
import { sentenceFingerprint } from '../utils/sentenceValidation';
import { getTokenFormParts } from '../utils/tokenForms';
import { ACCENT, ACCENT_DARK, UI } from '../constants/theme';
import { createQueueOrder, selectTrainerQueue, selectWorkoutBatch, trainerPool } from '../utils/sentenceQueue';
import { computeAutoScrollY, resolveStepScrollBox, type ScrollBox } from '../utils/sentenceTrainerScroll';
import { activeExperimentRun } from '../models/experiments';
import { SENTENCE_LESSON_EXPERIMENT } from '../models/sentenceLessons';
import SentenceLessonsScreen from './SentenceLessonsScreen';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

const REVEAL_ANIMATION = LayoutAnimation.create(220, LayoutAnimation.Types.easeInEaseOut, LayoutAnimation.Properties.opacity);

// Top up when this few stand-alone cards remain. A batch of 8 yields only 4 stand-alone
// cards (the other 4 form the Workshop series), so the reserve must stay below 4,
// otherwise every finished batch would immediately trigger another one.
const GENERATION_RESERVE = 3;
const SWIPE_THRESHOLD = 48;
const SWIPE_EXIT_DISTANCE = 420;
const SWIPE_ENTRY_OFFSET = 48;

const isHorizontalSwipe = (dx: number, dy: number, threshold: number) =>
  Math.abs(dx) >= threshold && Math.abs(dx) > Math.abs(dy) * 1.4;
const isSwipeUp = (dx: number, dy: number, threshold: number) =>
  dy <= -threshold && Math.abs(dy) > Math.abs(dx) * 1.4;

export default function SentenceTrainerScreen({ onSentenceLessons }: { onSentenceLessons: (enabled: boolean) => void }) {
  useAiHubTokenVersion();
  const enabled = useStore(state => !!activeExperimentRun(state.experiments[SENTENCE_LESSON_EXPERIMENT]));
  const target = useStore(state => state.targetSentenceInfo);
  const [free, setFree] = useState(false);
  const [targetMode, setTargetMode] = useState(false);
  const showLessons = enabled && !free && !target && !targetMode;
  useEffect(() => { if (target) setTargetMode(true); }, [target]);
  useEffect(() => { if (!enabled) { setFree(false); setTargetMode(false); } }, [enabled]);
  useEffect(() => { onSentenceLessons(showLessons); }, [onSentenceLessons, showLessons]);
  if (!enabled) return <FreeSentenceTrainerScreen />;
  if (showLessons) return <SentenceLessonsScreen onFree={() => setFree(true)} />;
  return <FreeSentenceTrainerScreen onLessons={() => { setFree(false); setTargetMode(false); }} />;
}

/**
 * UI-01E1: the same trainer opened on one sentence chosen while reading. Only the queue,
 * generation and language switching are off; reveal, gestures, cards and the completion
 * event are the trainer's own.
 */
export interface TrainerFocus { sentence: Sentence; sourceLabel: string; onBack: () => void }
const focusLanguage = (sentence: Sentence) =>
  LANGUAGES.find(lang => sentence.language?.toLowerCase().includes(lang.label.toLowerCase()))?.code ?? 'kz';

export function FreeSentenceTrainerScreen({ onLessons, focus }: { onLessons?: () => void; focus?: TrainerFocus }) {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();
  const topPadding = Math.max(insets.top, Platform.OS === 'android' ? 24 : 16);
  const frozenWords = useRef<Word[] | null>(null);
  const frozenCustomWords = useRef<Word[] | null>(null);
  const customWords = useStore(state =>
    isFocused || !frozenCustomWords.current ? state.customWords : frozenCustomWords.current);
  frozenCustomWords.current = customWords;
  const { words, sentences, addGeneratedSentences, clearGeneratedSentences, addWordFromSentenceToken, activeLanguages, targetSentenceInfo, setTargetSentenceInfo, incrementShowCounts, sentenceWorkoutCount } = useStore(useShallow(state => ({
    // Avoid rebuilding the 2,600+ word lookup map in the background on every swipe in Wink/Words.
    words: isFocused || !frozenWords.current ? state.words : frozenWords.current,
    sentences: state.sentences,
    addGeneratedSentences: state.addGeneratedSentences,
    clearGeneratedSentences: state.clearGeneratedSentences,
    addWordFromSentenceToken: state.addWordFromSentenceToken,
    activeLanguages: state.activeLanguages,
    targetSentenceInfo: state.targetSentenceInfo,
    setTargetSentenceInfo: state.setTargetSentenceInfo,
    incrementShowCounts: state.incrementShowCounts,
    sentenceWorkoutCount: state.sentenceWorkoutCount,
  })));
  frozenWords.current = words;
  const [workoutOffset, setWorkoutOffset] = useState(0);
  const [workoutCompleteModalVisible, setWorkoutCompleteModalVisible] = useState(false);
  const [queuedSentenceId, setQueuedSentenceId] = useState<string | null>(null);
  const [targetSentenceId, setTargetSentenceId] = useState<string | null>(null);
  // null means fully revealed; otherwise each block can be opened independently.
  const [revealedTokens, setRevealedTokens] = useState<Set<number> | null>(new Set());
  const [revealedImplicitClauses, setRevealedImplicitClauses] = useState<Set<number>>(new Set());
  const [showTranslations, setShowTranslations] = useState(false);
  const [revealedTokenTranslations, setRevealedTokenTranslations] = useState<Set<number>>(new Set());
  const [isTableMode, setIsTableMode] = useState(false);
  const cachedSentences = useStore(state => state.generatedSentences);
  const [isMenuVisible, setIsMenuVisible] = useState(false);

  const [selectedLanguageCode, setSelectedLanguageCode] = useState(() => focus ? focusLanguage(focus.sentence) : activeLanguages[0] || 'it');
  const generationPhase = useGenerationStatus(state => state.phases[selectedLanguageCode]);
  useReportStudyLanguage(selectedLanguageCode, isFocused);
  const editor = useSentenceEditor(LANGUAGES.find(l => l.code === selectedLanguageCode)?.label || 'Unknown', setTargetSentenceId);

  // A token opens its contextual form explanation; editing is a separate action inside.
  const [editingWord, setEditingWord] = useState<Word | null>(null);
  const [isWordModalVisible, setIsWordModalVisible] = useState(false);
  const [isSentenceThoughtVisible, setIsSentenceThoughtVisible] = useState(false);
  /** UI-01D3: the relations card; [] opens it on the remembered (or default) centre. */
  const [relationsCentre, setRelationsCentre] = useState<number[]>();
  const relationsMemory = useRef(new Map<string, RelationsMemory>());
  const [wordFormContext, setWordFormContext] = useState<WordFormContext | null>(null);
  const wordStudySessions = useRef(new Map<string, WordStudySession>());
  const [wordFormIndex, setWordFormIndex] = useState(-1);
  const [wordFormUnit, setWordFormUnit] = useState<DashedUnitNote | null>(null);
  const [wordFormGroup, setWordFormGroup] = useState<number[]>();

  // AI state
  const [aiExplanation, setAiExplanation] = useState<string | null>(null);
  const [aiBookLanguage, setAiBookLanguage] = useState('en');
  const explanationRequest = useRef(0);
  const explanationController = useRef<AbortController | null>(null);
  const closeExplanation = () => {
    explanationRequest.current++;
    explanationController.current?.abort();
    setIsAiLoading(false);
    setShowAiModal(false);
  };
  useEffect(() => () => { explanationController.current?.abort(); }, []);
  const [isAiLoading, setIsAiLoading] = useState(false);
  const [showAiModal, setShowAiModal] = useState(false);
  const [busyLanguages, setBusyLanguages] = useState<Set<string>>(new Set());
  const isGenerating = busyLanguages.has(selectedLanguageCode) || Boolean(generationPhase);
  const [generationErrors, setGenerationErrors] = useState<Record<string, string>>({});
  const [addingTokenKeys, setAddingTokenKeys] = useState<Set<string>>(new Set());
  const generatingLanguages = useRef(new Map<string, Promise<void>>());
  const targetGenerationRequest = useRef(0);
  const queueOrder = useRef(createQueueOrder());
  const isMounted = useRef(true);
  useEffect(() => {
    isMounted.current = true;
    return () => { isMounted.current = false; };
  }, []);

  const selectedLanguageRef = useRef(selectedLanguageCode);
  selectedLanguageRef.current = selectedLanguageCode;
  const seenIdsByLang = useRef<Record<string, Set<string>>>({});
  const lockedWorkoutIds = useRef<string[] | null>(null);
  const generationBatchSize = sentenceGenerationBatchSize(sentenceWorkoutCount);
  useEffect(() => { lockedWorkoutIds.current = null; setTargetSentenceId(null); setWorkoutOffset(0); setWorkoutCompleteModalVisible(false); }, [selectedLanguageCode]);
  useEffect(() => { lockedWorkoutIds.current = null; setWorkoutOffset(0); setWorkoutCompleteModalVisible(false); }, [sentenceWorkoutCount]);

  // If the learner drops the currently-selected language in Settings, the old
  // language's sentences would keep showing (with no button to switch away).
  // Snap back to the first active language.
  useEffect(() => {
    if (focus) return;
    if (activeLanguages.length > 0 && !activeLanguages.includes(selectedLanguageCode)) {
      setSelectedLanguageCode(activeLanguages[0]);
      setCurrentFilteredIndex(0);
      setRevealedTokens(new Set());
      setShowTranslations(false);
      setRevealedTokenTranslations(new Set());
    }
  }, [activeLanguages, selectedLanguageCode]);

  // Saved/edited cards remain available alongside AI cards.
  const activeLangObj = useMemo(() => LANGUAGES.find(l => l.code === selectedLanguageCode), [selectedLanguageCode]);
  const allSentencesForLanguage = useMemo(() => {
    if (!activeLangObj) return [];
    const targetLabel = activeLangObj.label.toLowerCase();
    return sentences.filter(s => {
      if (!s.language) return false;
      return s.language.toLowerCase().includes(targetLabel);
    });
  }, [sentences, activeLangObj]);

  const { generatedSentences, sessionGenerated, filteredSentences, reserveSentences, showingGenerated } = useMemo(() => {
    const { generated, session, pool, reserve, showingGenerated } = trainerPool(allSentencesForLanguage, SESSION_START);
    const filtered = selectTrainerQueue(pool, queueOrder.current, Math.random, SESSION_START);
    return {
      generatedSentences: generated,
      sessionGenerated: session,
      filteredSentences: filtered,
      reserveSentences: reserve,
      showingGenerated,
    };
  }, [allSentencesForLanguage]);

  const workoutSentences = useMemo(() => {
    const seen = seenIdsByLang.current[selectedLanguageCode];
    const batch = selectWorkoutBatch(filteredSentences, sentenceWorkoutCount, workoutOffset, seen, {
      reserve: reserveSentences, lockedIds: lockedWorkoutIds.current,
    });
    const hasInteracted = showTranslations || revealedTokens === null || revealedTokens.size > 0 || revealedImplicitClauses.size > 0;
    const keptLocked = batch.some(sentence => lockedWorkoutIds.current?.includes(sentence.id));
    lockedWorkoutIds.current = batch.length && (hasInteracted || keptLocked) ? batch.map(sentence => sentence.id) : null;
    return batch;
  }, [filteredSentences, reserveSentences, sentenceWorkoutCount, workoutOffset, selectedLanguageCode, showTranslations, revealedTokens, revealedImplicitClauses]);

  // Keep the visible card by ID when cache eviction removes earlier entries.
  const currentFilteredIndex = Math.max(0, workoutSentences.findIndex(sentence => sentence.id === queuedSentenceId));
  const setCurrentFilteredIndex = (index: number) => setQueuedSentenceId(workoutSentences[index]?.id ?? null);
  useEffect(() => {
    if (workoutSentences[currentFilteredIndex]?.id !== queuedSentenceId) {
      setQueuedSentenceId(workoutSentences[currentFilteredIndex]?.id ?? null);
    }
  }, [workoutSentences, currentFilteredIndex, queuedSentenceId]);

  const generationError = generationErrors[selectedLanguageCode];
  const generatedCacheCount = generatedSentences.length;
  const languageCache = useMemo(() => cachedSentences.filter(sentence =>
    activeLangObj && sentence.language.toLowerCase().includes(activeLangObj.label.toLowerCase())
  ), [cachedSentences, activeLangObj]);
  const createdThisSession = languageCache.filter(sentence => (sentence.createdAt ?? 0) >= SESSION_START).length;

  const cancelGeneration = () => {
    targetGenerationRequest.current++;
    cancelGenerations(selectedLanguageCode);
    generatingLanguages.current.delete(selectedLanguageCode);
    setBusyLanguages(previous => { const next = new Set(previous); next.delete(selectedLanguageCode); return next; });
    setGenerationErrors(previous => ({ ...previous, [selectedLanguageCode]: 'Генерация отменена. Можно повторить позже.' }));
  };

  const generateSentences = async (languageCode = selectedLanguageCode, count = generationBatchSize, requiredWord?: RequiredWord) => {
    const language = LANGUAGES.find(item => item.code === languageCode);
    if (!language) return;
    const targetRequest = requiredWord ? ++targetGenerationRequest.current : undefined;
    // An explicit word request takes priority over the automatic batch.
    if (requiredWord) {
      cancelGenerations(languageCode);
      generatingLanguages.current.delete(languageCode);
    } else if (generatingLanguages.current.has(languageCode)) {
      return;
    }
    const context = generationContext(languageCode);
    if (context.signal.aborted) return;
    if (requiredWord && (targetRequest !== targetGenerationRequest.current || selectedLanguageRef.current !== languageCode)) return;

    setBusyLanguages(previous => new Set(previous).add(languageCode));
    setGenerationErrors(previous => {
      if (!previous[languageCode]) return previous;
      const updated = { ...previous };
      delete updated[languageCode];
      return updated;
    });

    const request = (async () => { try {
      const state = useStore.getState();
      const previous = state.sentences.filter(sentence => sentence.language === language.label).map(sentence => sentence.sentence);
      let partial: string | undefined;
      const generated = await generateSentenceBatch(languageCode, state.words, count, requiredWord, previous,
        undefined, 'independent', message => { partial = message; }, planningHistory(state));
      checkAborted(context.signal);
      addGeneratedSentences(generated);
      const savedIds = new Set(useStore.getState().generatedSentences.map(sentence => sentence.id));
      const saved = generated.filter(sentence => savedIds.has(sentence.id));
      if (!saved.length) throw new Error('Все полученные предложения уже есть в приложении.');
      if (partial && isMounted.current) {
        const warning = partial;
        setGenerationErrors(previous => ({ ...previous, [languageCode]: warning }));
      }
      if (requiredWord && targetRequest === targetGenerationRequest.current && languageCode === selectedLanguageRef.current) {
        const first = saved.find(sentence => sentence.generationTaskId === 'task-1');
        if (first && isMounted.current) {
          setTargetSentenceId(first.id);
          setRevealedTokens(null);
          setShowTranslations(true);
        }
      } else if (languageCode === selectedLanguageRef.current && generatedSentences.length === 0 && isMounted.current) {
        setCurrentFilteredIndex(0);
      }
    } catch (error) {
      if (isAbortError(error) || !isMounted.current) return;
      const detail = error instanceof Error ? error.message : 'Ошибка генерации.';
      const message = `Не удалось сгенерировать новые предложения. ${detail}`;
      setGenerationErrors(previous => ({ ...previous, [languageCode]: message }));
      if (requiredWord && targetRequest === targetGenerationRequest.current && languageCode === selectedLanguageRef.current) {
        Alert.alert('Не удалось создать предложение', `Слово «${requiredWord.lemma}». ${detail}`);
      }
    } })();
    generatingLanguages.current.set(languageCode, request);
    try { await request; } finally {
      // A cancelled transport can settle after a newer request has started.
      if (generatingLanguages.current.get(languageCode) === request) {
        generatingLanguages.current.delete(languageCode);
        if (isMounted.current) {
          setBusyLanguages(previous => { const next = new Set(previous); next.delete(languageCode); return next; });
        }
      }
    }
  };

  // Once per language per app launch: pull a fresh batch so each visit shows new
  // sentences. If it fails, the older cached batch keeps showing (fallback).
  useEffect(() => {
    if (focus || !isFocused || !isSentenceGenerationConfigured() || targetSentenceInfo) return;
    if (!sessionRefreshedLangs.has(selectedLanguageCode) && !generationErrors[selectedLanguageCode]) {
      // Give the tab/language transition and the first card time to paint.
      const timer = setTimeout(() => {
        sessionRefreshedLangs.add(selectedLanguageCode);
        void generateSentences(selectedLanguageCode, generationBatchSize);
      }, 500);
      return () => clearTimeout(timer);
    }
  }, [isFocused, selectedLanguageCode, targetSentenceInfo, generationBatchSize, generationError]);

  // Keep an endless queue: quietly top up while the learner still has cards left.
  useEffect(() => {
    if (focus || !isFocused || !isSentenceGenerationConfigured() || targetSentenceInfo) return;
    if (!showingGenerated || generationErrors[selectedLanguageCode]) return;
    const remainingInPlay = filteredSentences.length - currentFilteredIndex;
    if (remainingInPlay <= GENERATION_RESERVE) {
      const timer = setTimeout(() => void generateSentences(selectedLanguageCode, generationBatchSize), 500);
      return () => clearTimeout(timer);
    }
  }, [isFocused, selectedLanguageCode, currentFilteredIndex, generatedCacheCount, showingGenerated, targetSentenceInfo, generationBatchSize, generationError]);

  // Handle incoming target sentence from WordTriples or other screens
  useEffect(() => {
    // The focused copy never consumes a request meant for the Разбор tab.
    if (focus || !isFocused || !targetSentenceInfo) return;
    const { langCode, sentenceId, highlightWord } = targetSentenceInfo;

    // Wait for the language switch to actually take effect before doing
    // anything language-dependent below (sentence lookup, generation).
    if (langCode && langCode !== selectedLanguageCode) {
      setSelectedLanguageCode(langCode);
      return;
    }

    if (sentenceId) {
      const langObj = LANGUAGES.find(l => l.code === langCode);
      const sentencesForLang = sentences.filter(s =>
        s.language && langObj && s.language.toLowerCase().includes(langObj.label.toLowerCase())
      );
      if (sentencesForLang.some(s => s.id === sentenceId)) {
        setTargetSentenceId(sentenceId);
        setRevealedTokens(null);
        setShowTranslations(true);
      }
      setTargetSentenceInfo(null);
      return;
    }

    if (highlightWord) {
      setTargetSentenceInfo(null);
      const wordEntry = words.find(w => getWordTranslation(w, langCode) === highlightWord);
      void generateSentences(langCode, 1, { lemma: highlightWord, translation: wordEntry?.ru });
      return;
    }

    setTargetSentenceInfo(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFocused, targetSentenceInfo, sentences, selectedLanguageCode]);

  // When a fresh session batch replaces the cached view before the learner has
  // started interacting (or on any set change that leaves the index out of range),
  // jump back to the first sentence.
  const showingSessionBatch = sessionGenerated.length > 0;
  const prevShowingSessionBatch = useRef(showingSessionBatch);
  useEffect(() => {
    if ((showingSessionBatch && !prevShowingSessionBatch.current && !lockedWorkoutIds.current) || currentFilteredIndex >= workoutSentences.length) {
      setCurrentFilteredIndex(0);
    }
    prevShowingSessionBatch.current = showingSessionBatch;
  }, [showingSessionBatch, workoutSentences.length, currentFilteredIndex]);

  const safeIndex = currentFilteredIndex < workoutSentences.length ? currentFilteredIndex : 0;
  const currentSentence = focus ? focus.sentence : (targetSentenceId ? allSentencesForLanguage.find(sentence => sentence.id === targetSentenceId) : undefined) ?? workoutSentences[safeIndex];
  const kazakhOverlay = React.useMemo(() => selectedLanguageCode === 'kz' && currentSentence
    ? getKazakhSentenceOverlay(currentSentence) : undefined, [currentSentence, selectedLanguageCode]);
  const sentenceKey = currentSentence ? sentenceFingerprint(currentSentence.language, currentSentence.sentence) : '';
  const isStudied = useStore(state => state.studiedSentences[sentenceKey] === true);
  const analysisPresentation = useRef<{ sentence: Sentence; id: string } | null>(null);
  useEffect(() => { analysisPresentation.current = null; }, [currentSentence]);
  useEffect(() => { setIsSentenceThoughtVisible(false); setRelationsCentre(undefined); }, [currentSentence?.id]);
  const recordCompletedAnalysis = (kind: 'reveal' | 'translation' = 'reveal') => {
    if (!currentSentence) return;
    if (analysisPresentation.current?.sentence !== currentSentence) {
      analysisPresentation.current = { sentence: currentSentence, id: `analysis-${Date.now()}-${Math.random().toString(36).slice(2)}` };
    }
    useStore.getState().recordSentenceAnalysis(currentSentence, analysisPresentation.current.id, kind);
  };

  const transition = useCardTransition({
    enabled: !focus && isFocused && !showAiModal && !editor.isModalVisible && !isWordModalVisible && !isSentenceThoughtVisible && !relationsCentre && !isMenuVisible && !workoutCompleteModalVisible && !!currentSentence,
    scope: selectedLanguageCode, cardKey: currentSentence?.id || '',
    onSwipe: direction => direction === 'left' ? moveToNextSentence() : moveToPrevSentence(),
    distance: SWIPE_EXIT_DISTANCE, entryOffset: SWIPE_ENTRY_OFFSET, duration: 200,
  });
  const cardTranslateX = transition.translateX;
  const cardTranslateY = useRef(new Animated.Value(0)).current;
  const scrollViewRef = useRef<ScrollView>(null);
  const scrollMetricsRef = useRef({ offsetY: 0, contentHeight: 0, layoutHeight: 0 });
  const tokensContainerYRef = useRef(0);
  const frameLayoutsRef = useRef<Record<number, { y: number; height: number }>>({});
  const tokenLayoutsRef = useRef<Record<number, { y: number; height: number; frameStart?: number }>>({});
  const implicitLayoutsRef = useRef<Record<number, { y: number; height: number }>>({});
  const pendingScrollTargetRef = useRef<
    { kind: 'translation'; box: ScrollBox } | { kind: 'tokens'; indices: number[] } | { kind: 'implicit-subject'; clauseIndex: number } | null
  >(null);
  const scrollRafRef = useRef<number | null>(null);
  const [isScrollable, setIsScrollable] = useState(false);
  const isScrollableRef = useRef(false);
  const longPressedTokenRef = useRef<number | null>(null);
  const updateScrollable = () => {
    const { contentHeight, layoutHeight } = scrollMetricsRef.current;
    const next = layoutHeight > 0 && contentHeight > layoutHeight + 2;
    if (isScrollableRef.current !== next) {
      isScrollableRef.current = next;
      setIsScrollable(next);
    }
  };
  const tryScrollToPendingTarget = useCallback(() => {
    const target = pendingScrollTargetRef.current;
    if (!target) return;
    let box: ScrollBox | null = null;
    if (target.kind === 'translation') {
      box = target.box;
    } else if (target.kind === 'implicit-subject') {
      const layout = implicitLayoutsRef.current[target.clauseIndex];
      if (!layout) return;
      const top = tokensContainerYRef.current + layout.y;
      box = { top, bottom: top + layout.height };
    } else {
      const boxes: ScrollBox[] = [];
      for (const index of target.indices) {
        const layout = tokenLayoutsRef.current[index];
        if (!layout) return;
        const frameY = layout.frameStart !== undefined
          ? frameLayoutsRef.current[layout.frameStart]?.y
          : 0;
        if (layout.frameStart !== undefined && frameY === undefined) return;
        const top = tokensContainerYRef.current + (frameY ?? 0) + layout.y;
        boxes.push({ top, bottom: top + layout.height });
      }
      box = resolveStepScrollBox(boxes, scrollMetricsRef.current.layoutHeight);
    }
    if (!box) return;
    const nextY = computeAutoScrollY(box, scrollMetricsRef.current);
    if (nextY !== null) {
      scrollViewRef.current?.scrollTo({ y: nextY, animated: true });
    }
    pendingScrollTargetRef.current = null;
  }, []);
  const scheduleAutoScroll = useCallback(() => {
    if (!pendingScrollTargetRef.current) return;
    if (scrollRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(scrollRafRef.current);
    }
    if (typeof requestAnimationFrame === 'function') {
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = null;
        tryScrollToPendingTarget();
      });
    } else {
      tryScrollToPendingTarget();
    }
  }, [tryScrollToPendingTarget]);
  const canSwipeUpRef = useRef<() => boolean>(() => false);
  const revealTranslationsRef = useRef<() => void>(() => {});
  const resetCardTranslateY = () => {
    Animated.spring(cardTranslateY, { toValue: 0, useNativeDriver: true, bounciness: 6 }).start();
  };
  const [sentencePanResponder] = useState(() => {
    let initialDx = 0;
    let initialDy = 0;
    let multipleTouches = false;
    let gestureMode: 'horizontal' | 'vertical' = 'horizontal';
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_event, { dx, dy, numberActiveTouches }) => {
        if (numberActiveTouches !== 1) return false;
        if (isHorizontalSwipe(dx, dy, 10) && transition.beginAction()) {
          gestureMode = 'horizontal';
          // PanResponder resets dx/dy on grant. Keep the motion already traveled.
          initialDx = dx;
          initialDy = dy;
          multipleTouches = false;
          return true;
        }
        return false;
      },
      onMoveShouldSetPanResponder: (_event, { dx, dy, numberActiveTouches }) => {
        if (numberActiveTouches !== 1) return false;
        if (isSwipeUp(dx, dy, 10) && canSwipeUpRef.current()) {
          gestureMode = 'vertical';
          initialDx = dx;
          initialDy = dy;
          multipleTouches = false;
          return true;
        }
        return false;
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        if (gestureMode === 'horizontal') {
          cardTranslateX.setValue(initialDx);
        } else {
          scrollViewRef.current?.setNativeProps?.({ scrollEnabled: false });
          cardTranslateY.setValue(Math.max(-56, initialDy * 0.35));
        }
      },
      onPanResponderStart: (_event, { numberActiveTouches }) => {
        if (numberActiveTouches > 1) multipleTouches = true;
      },
      onPanResponderMove: (_event, { dx, dy }) => {
        if (multipleTouches) return;
        if (gestureMode === 'horizontal') {
          cardTranslateX.setValue(initialDx + dx);
        } else {
          cardTranslateY.setValue(Math.min(0, Math.max(-56, (initialDy + dy) * 0.35)));
        }
      },
      onPanResponderRelease: (_event, { dx, dy }) => {
        if (gestureMode === 'horizontal') {
          const distance = initialDx + dx;
          if (!multipleTouches && isHorizontalSwipe(distance, initialDy + dy, SWIPE_THRESHOLD)) {
            transition.animate(distance < 0 ? 'left' : 'right', 0, distance);
          } else {
            transition.reset();
          }
          return;
        }
        scrollViewRef.current?.setNativeProps?.({ scrollEnabled: isScrollableRef.current });
        resetCardTranslateY();
        if (!multipleTouches && isSwipeUp(initialDx + dx, initialDy + dy, SWIPE_THRESHOLD)) {
          revealTranslationsRef.current();
        }
      },
      onPanResponderTerminate: () => {
        if (gestureMode === 'horizontal') {
          transition.reset();
        } else {
          scrollViewRef.current?.setNativeProps?.({ scrollEnabled: isScrollableRef.current });
          resetCardTranslateY();
        }
      },
    });
  });

  // Edits keep the ID, but invalidate cached explanations and revealed answers too.
  useEffect(() => {
    explanationController.current?.abort();
    explanationRequest.current++;
    setAiExplanation(null);
    setIsAiLoading(false);
    setShowAiModal(false);
    setRevealedTokens(targetSentenceId ? null : new Set());
    setRevealedImplicitClauses(new Set());
    pendingScrollTargetRef.current = null;
    if (scrollRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = null;
    }
    frameLayoutsRef.current = {};
    tokenLayoutsRef.current = {};
    implicitLayoutsRef.current = {};
    scrollMetricsRef.current.offsetY = 0;
    scrollViewRef.current?.scrollTo({ y: 0, animated: false });
    cardTranslateY.setValue(0);
  }, [currentSentence, targetSentenceId, cardTranslateY]);

  useEffect(() => {
    if (pendingScrollTargetRef.current) {
      scheduleAutoScroll();
    }
  }, [revealedTokens, revealedImplicitClauses, scheduleAutoScroll]);

  useEffect(() => () => {
    if (scrollRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(scrollRafRef.current);
    }
  }, []);

  const startNextWorkout = () => {
    analysisPresentation.current = null;
    setWorkoutCompleteModalVisible(false);
    setTargetSentenceId(null);
    const previous = seenIdsByLang.current[selectedLanguageCode];
    const seen = new Set([...filteredSentences, ...reserveSentences].flatMap(sentence => previous?.has(sentence.id) ? [sentence.id] : []));
    for (const sentence of workoutSentences) seen.add(sentence.id);
    seenIdsByLang.current[selectedLanguageCode] = seen;
    lockedWorkoutIds.current = null;
    setWorkoutOffset(prev => prev + sentenceWorkoutCount);
    setQueuedSentenceId(null);
    setRevealedTokens(new Set());
    setShowTranslations(false);
    setRevealedTokenTranslations(new Set());
    setAiExplanation(null);
    if (isSentenceGenerationConfigured() && !generationError) {
      void generateSentences(selectedLanguageCode, generationBatchSize);
    }
  };

  const restartCurrentWorkout = () => {
    analysisPresentation.current = null;
    setWorkoutCompleteModalVisible(false);
    setTargetSentenceId(null);
    setCurrentFilteredIndex(0);
    setRevealedTokens(new Set());
    setShowTranslations(false);
    setRevealedTokenTranslations(new Set());
    setAiExplanation(null);
  };

  const moveToNextSentence = () => {
    if (!transition.beginAction()) return;
    analysisPresentation.current = null;
    if (!lockedWorkoutIds.current && workoutSentences.length > 0) {
      lockedWorkoutIds.current = workoutSentences.map(sentence => sentence.id);
    }
    setTargetSentenceId(null);
    if (workoutSentences.length <= 1) {
      setRevealedTokens(new Set());
      setShowTranslations(false);
      setRevealedTokenTranslations(new Set());
      setAiExplanation(null);
      setWorkoutCompleteModalVisible(true);
      return;
    }

    const position = workoutSentences.findIndex(sentence => sentence.id === currentSentence?.id);
    if (position >= workoutSentences.length - 1) {
      setWorkoutCompleteModalVisible(true);
      return;
    }

    const nextIdx = position + 1;
    setCurrentFilteredIndex(nextIdx);
    setRevealedTokens(new Set());
    setShowTranslations(false);
    setRevealedTokenTranslations(new Set());
    setAiExplanation(null);
  };

  const moveToPrevSentence = () => {
    if (!transition.beginAction()) return;
    analysisPresentation.current = null;
    setTargetSentenceId(null);
    if (workoutSentences.length <= 1) {
      setRevealedTokens(new Set());
      setShowTranslations(false);
      setRevealedTokenTranslations(new Set());
      setAiExplanation(null);
      return;
    }

    const position = workoutSentences.findIndex(sentence => sentence.id === currentSentence?.id);
    const prevIdx = Math.max(0, position - 1);
    setCurrentFilteredIndex(prevIdx);
    setRevealedTokens(new Set());
    setShowTranslations(false);
    setRevealedTokenTranslations(new Set());
    setAiExplanation(null);
  };


  // Memoized O(1) word lookup map by normalized dictionary forms.
  // Replaces linear O(N) full-dictionary scanning on every token render.
  const originalWords = useMemo(() => [...baseStaticWords, ...customWords], [customWords]);
  const wordLookupMap = useMemo(() => buildWordLookup(words, selectedLanguageCode, originalWords), [words, selectedLanguageCode, originalWords]);

  // Does a word matching this token already live in the user's dictionary?
  const findWordInStore = useCallback((token: Token): Word | undefined => {
    const rawForm = token.dictionary_form || token.dictionary_word || token.text;
    const cleanForm = cleanDictionaryForm(rawForm || '').toLowerCase();
    return cleanForm ? wordLookupMap.get(cleanForm) : undefined;
  }, [wordLookupMap]);

  // Progress updates rebuild the word lookup. Remember the displayed card before
  // writing, so that our own update cannot schedule another show indefinitely.
  // A mounted screen under another tab/stack screen is not a new presentation.
  const countedPresentation = useRef<string | null>(null);
  useEffect(() => {
    if (!isFocused) {
      countedPresentation.current = null;
      return;
    }
    if (!currentSentence?.words) {
      countedPresentation.current = null;
      return;
    }
    const presentation = JSON.stringify([currentSentence.id, selectedLanguageCode]);
    if (countedPresentation.current === presentation) return;
    const matchedKeys: string[] = [];
    currentSentence.words.forEach(token => {
      const match = findWordInStore(token);
      const key = match?.eng || match?.word || '';
      if (key && !matchedKeys.includes(key)) {
        matchedKeys.push(key);
      }
    });
    if (!matchedKeys.length) {
      countedPresentation.current = presentation;
      return;
    }

    const task = InteractionManager.runAfterInteractions(() => {
      if (isMounted.current) {
        countedPresentation.current = presentation;
        incrementShowCounts(matchedKeys, selectedLanguageCode);
      }
    });
    return () => task.cancel();
  }, [isFocused, currentSentence?.id, selectedLanguageCode, findWordInStore, incrementShowCounts]);

  useEffect(() => { setIsWordModalVisible(false); }, [currentSentence?.id, selectedLanguageCode, isFocused]);
  // UI-01E1: a word card left for the reading screen comes back when this screen does.
  const reopenWordCard = useRef(false);
  useEffect(() => {
    if (isFocused && reopenWordCard.current) {
      reopenWordCard.current = false;
      setIsWordModalVisible(true);
    }
  }, [isFocused]);

  const exercisePlan = React.useMemo(
    () => computeSentenceExercisePlan(currentSentence?.words, selectedLanguageCode),
    [currentSentence?.words, selectedLanguageCode]
  );
  const {
    orderedGroups,
    steps: exerciseSteps,
    implicitSubjectsByAnchor,
    tokenBadgeNumbers,
    tokenReferenceNumbers,
  } = exercisePlan;
  const dashedFrames = React.useMemo(
    () => computeDashedFrames(currentSentence?.words),
    [currentSentence]
  );

  const studyWord = (token: Token): Word | undefined => {
    const rawForm = token.dictionary_form || token.dictionary_word || token.text;
    const cleanForm = cleanDictionaryForm(rawForm || '');
    if (!cleanForm) return;

    return findWordInStore(token) ?? {
        id: `custom_${Date.now().toString()}`,
        eng: `user:${selectedLanguageCode}:${cleanForm.toLowerCase()}`,
        word: cleanForm,
        ru: token.translation?.trim() || '',
        translations: { [selectedLanguageCode]: cleanForm },
        source_language: selectedLanguageCode,
        count: 0,
        is_learned: 0,
        knowledge_stats: {},
        show_stats: {},
        personal_association: '',
        is_favorite: false
    };
  };
  /** Word card props for a token of the current sentence; shared by the trainer and the relations card (UI-01D3). */
  const cardAt = (index: number) => {
    const token = currentSentence?.words[index];
    const word = token && studyWord(token);
    if (!currentSentence || !token || !word) return undefined;
    const frame = dashedFrames.get(index);
    return {
      word, wordAt: studyWord, sessions: wordStudySessions.current,
      kazakhToken: getKazakhContextToken(kazakhOverlay, index),
      // The whole-predicate entry lives in the group card, never inside the dashed frame.
      unitGroup: frame?.kind === 'predicate' && selectedLanguageCode === 'kz' ? frame.indices : undefined,
      unitNote: frame ? describeDashedUnit(currentSentence.words, frame, selectedLanguageCode) ?? null : null,
      context: {
        tokens: currentSentence.words, index, evidence: cardContext(currentSentence),
        sentence: currentSentence.sentence,
        language: LANGUAGES.find(language => language.code === selectedLanguageCode)?.label || selectedLanguageCode,
        token: { ...token, parts: getTokenFormParts(token, selectedLanguageCode) },
        ...(selectedLanguageCode === 'kz' ? { neighbours: { before: currentSentence.words[index - 1], after: currentSentence.words[index + 1] } } : {}),
      } as WordFormContext,
    };
  };
  const handleTokenPress = (_token: Token, index: number) => {
    const card = cardAt(index);
    if (!card) return;
    setEditingWord(card.word);
    setWordFormIndex(index);
    setWordFormGroup(card.unitGroup);
    setWordFormUnit(card.unitNote);
    setWordFormContext(card.context);
    setIsWordModalVisible(true);
  };
  const sentenceHasRelations = useMemo(() => !!currentSentence && hasRelations(currentSentence, kazakhOverlay),
    [currentSentence, kazakhOverlay]);

  const isImplicitSubjectRevealed = (clauseIndex: number) =>
    revealedTokens === null || revealedImplicitClauses.has(clauseIndex);

  const allImplicitSubjectsRevealed = exerciseSteps.every(
    step => step.kind !== 'implicit-subject' || isImplicitSubjectRevealed(step.clauseIndex)
  );

  const totalExerciseSteps = exerciseSteps.length || (currentSentence?.words.length ?? 0);
  const revealedExerciseSteps = revealedTokens === null
    ? totalExerciseSteps
    : exerciseSteps.filter(step => (
      step.kind === 'implicit-subject'
        ? revealedImplicitClauses.has(step.clauseIndex)
        : step.tokenIndices.some(ti => revealedTokens.has(ti))
    )).length;

  const revealBlock = (index: number) => {
    if (!currentSentence) return;
    pendingScrollTargetRef.current = null;
    LayoutAnimation.configureNext(REVEAL_ANIMATION);
    const indices = tokenRevealIndices(currentSentence.words, index);
    const next = revealedTokens === null ? null : new Set([...revealedTokens, ...indices]);
    setRevealedTokens(next);
    if (next === null || (currentSentence.words.every((_, i) => next.has(i)) && allImplicitSubjectsRevealed)) {
      recordCompletedAnalysis();
    }
  };

  const revealTokenTranslation = (index: number) => {
    if (!currentSentence) return;
    const isAlreadyRevealed = revealedTokens === null || revealedTokens.has(index);
    const hasTranslation = showTranslations || revealedTokenTranslations.has(index);
    if (isAlreadyRevealed && hasTranslation) return;
    pendingScrollTargetRef.current = null;
    LayoutAnimation.configureNext(REVEAL_ANIMATION);
    if (!isAlreadyRevealed) {
      const indices = tokenRevealIndices(currentSentence.words, index);
      const next = revealedTokens === null ? null : new Set([...revealedTokens, ...indices]);
      setRevealedTokens(next);
      if (next === null || (currentSentence.words.every((_, i) => next.has(i)) && allImplicitSubjectsRevealed)) {
        recordCompletedAnalysis();
      }
    }
    if (!hasTranslation) {
      setRevealedTokenTranslations(prev => {
        if (prev.has(index)) return prev;
        const next = new Set(prev);
        next.add(index);
        return next;
      });
    }
  };

  const allBlocksRevealed = !!currentSentence?.words.length &&
    (revealedTokens === null || (currentSentence.words.every((_, index) => revealedTokens.has(index)) && allImplicitSubjectsRevealed));

  // Button and background taps share the sequence: role-groups, translation, restart.
  const handleReveal = () => {
    if (!currentSentence) return;
    LayoutAnimation.configureNext(REVEAL_ANIMATION);
    const nextStep = exerciseSteps.find(step => (
      step.kind === 'implicit-subject'
        ? !isImplicitSubjectRevealed(step.clauseIndex)
        : step.tokenIndices.some(index => !revealedTokens?.has(index))
    ));
    if (allBlocksRevealed) {
      if (!showTranslations) {
        recordCompletedAnalysis('translation');
        setShowTranslations(true);
      } else {
        analysisPresentation.current = null;
        pendingScrollTargetRef.current = null;
        setRevealedTokens(new Set());
        setRevealedImplicitClauses(new Set());
        setShowTranslations(false);
        setRevealedTokenTranslations(new Set());
        scrollViewRef.current?.scrollTo({ y: 0, animated: true });
      }
    } else if (nextStep) {
      if (nextStep.kind === 'implicit-subject') {
        pendingScrollTargetRef.current = { kind: 'implicit-subject', clauseIndex: nextStep.clauseIndex };
        const nextImplicit = new Set([...revealedImplicitClauses, nextStep.clauseIndex]);
        setRevealedImplicitClauses(nextImplicit);
        const allWordsDone = revealedTokens === null || currentSentence.words.every((_, i) => revealedTokens.has(i));
        const allImplicitDone = exerciseSteps.every(
          step => step.kind !== 'implicit-subject' || nextImplicit.has(step.clauseIndex)
        );
        if (allWordsDone && allImplicitDone) recordCompletedAnalysis();
      } else {
        pendingScrollTargetRef.current = { kind: 'tokens', indices: nextStep.tokenIndices };
        const next = new Set([...(revealedTokens ?? []), ...nextStep.tokenIndices]);
        setRevealedTokens(next);
        if (currentSentence.words.every((_, i) => next.has(i)) && allImplicitSubjectsRevealed) recordCompletedAnalysis();
      }
    }
  };

  canSwipeUpRef.current = () => {
    if (!isFocused || showAiModal || editor.isModalVisible || isWordModalVisible || isSentenceThoughtVisible || !!relationsCentre || isMenuVisible || workoutCompleteModalVisible) {
      return false;
    }
    if (!currentSentence || showTranslations) return false;
    const { offsetY, contentHeight, layoutHeight } = scrollMetricsRef.current;
    return layoutHeight === 0 || contentHeight <= layoutHeight + 2 || offsetY + layoutHeight >= contentHeight - 2;
  };
  revealTranslationsRef.current = () => {
    if (!currentSentence || showTranslations) return;
    LayoutAnimation.configureNext(REVEAL_ANIMATION);
    if (!allBlocksRevealed) setRevealedTokens(null);
    recordCompletedAnalysis('translation');
    setShowTranslations(true);
  };

  const handleExplainAI = async () => {
    if (!currentSentence) return;

    // Check if we already have an explanation to avoid refetching
    if (aiExplanation) {
      explanationController.current = new AbortController();
      setShowAiModal(true);
      return;
    }

    const sentenceText = currentSentence.sentence || currentSentence.words.map(w => w.text).join(' ');
    const nativeTranslation = currentSentence.literalTranslation || currentSentence.words.map(w => w.translation).filter(Boolean).join(' ');

    setIsAiLoading(true);
    setShowAiModal(true);
    const requestId = ++explanationRequest.current;
    try {
      explanationController.current?.abort();
      explanationController.current = new AbortController();
      const sourceLanguage = activeLangObj?.label || 'Unknown';
      setAiBookLanguage(sourceLanguage);
      const result = await explainSentenceWithAI(sentenceText, sourceLanguage, nativeTranslation, currentSentence.words, explanationController.current.signal, 'summary', cardContext(currentSentence));
      if (requestId === explanationRequest.current) setAiExplanation(result);
    } catch (error) {
      if (requestId !== explanationRequest.current) return;
      Alert.alert('Не удалось объяснить', error instanceof Error ? error.message : 'Попробуйте ещё раз.');
      setShowAiModal(false);
    } finally {
      if (requestId === explanationRequest.current) setIsAiLoading(false);
    }
  };

  const tokenKey = (token: Token) =>
    `${selectedLanguageCode}:${cleanDictionaryForm(token.dictionary_form || token.dictionary_word || token.text).toLocaleLowerCase()}`;

  const handleAddTokenToDictionary = async (token: Token) => {
    const key = tokenKey(token);
    if (!currentSentence || findWordInStore(token) || addingTokenKeys.has(key)) return;

    setAddingTokenKeys(previous => new Set([...previous, key]));
    try {
      const added = await addWordFromSentenceToken(token, selectedLanguageCode, currentSentence.sentence);
      if (!isMounted.current) return;
      Alert.alert(added ? 'Добавлено в словарь' : 'Уже в словаре', added
        ? 'Переводы на все языки сохранены.'
        : `Слово «${token.dictionary_form || token.text}» уже есть в словаре.`);
    } catch (error) {
      if (isMounted.current && !isAbortError(error)) {
        Alert.alert('Не удалось добавить слово', error instanceof Error ? error.message : 'Попробуйте ещё раз.');
      }
    } finally {
      if (isMounted.current) setAddingTokenKeys(previous => {
        const next = new Set(previous);
        next.delete(key);
        return next;
      });
    }
  };

  const renderDictionaryAction = (token: Token, inline = false) => {
    const added = Boolean(findWordInStore(token));
    const adding = addingTokenKeys.has(tokenKey(token));
    return (
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={`${adding ? 'Перевод слова' : added ? 'Слово уже в словаре' : 'Добавить в словарь'}: ${token.text}`}
        accessibilityState={{ busy: adding, disabled: added || adding }}
        style={[styles.addToDictionaryBtn, inline && styles.tableDictionaryButton, added && styles.addToDictionaryBtnAdded]}
        disabled={added || adding}
        onPress={(event) => {
          event.stopPropagation();
          void handleAddTokenToDictionary(token);
        }}
        hitSlop={{ top: 11, bottom: 11, left: 11, right: 11 }}
      >
        {adding ? <ActivityIndicator size="small" color={ACCENT_DARK} /> : <Text style={[styles.addToDictionaryText, added && styles.addToDictionaryTextAdded]}>
          {added ? '✓' : '+'}
        </Text>}
      </TouchableOpacity>
    );
  };

  // Both layouts share the same card and clause frame, so reveal behavior and
  // the method's visual cues cannot drift between cards and table rows.
  const renderTokenCard = (token: Token, index: number, compact = false) => {
    const groupIndex = orderedGroups.findIndex(g => g.tokenIndices.includes(index));
    const group = groupIndex >= 0 ? orderedGroups[groupIndex] : undefined;
    const isRevealed = revealedTokens === null || revealedTokens.has(index);
    const isTokenTranslationVisible = showTranslations || revealedTokenTranslations.has(index);
    // In a complex (multi-clause) sentence, wrap words of the 2nd+ clause in a
    // second colored frame so the clause boundary reads at a glance.
    // Keep the frame visible on hidden blocks too: it is part of the exercise.
    const clauseIndex = groupIndex >= 0 ? (orderedGroups[groupIndex]?.clauseIndex ?? 0) : 0;
    const secondaryClause = clauseIndex >= 1;
    const badgeNumber = tokenBadgeNumbers.get(index) ?? (groupIndex >= 0 ? groupIndex + 1 : 1);
    const effectiveRole = (token.role === 'Article' && group) ? group.role : token.role;
    const roleColor = getRoleColor(effectiveRole);

    // Hidden and revealed blocks share their measured content. Revealing a word
    // changes its visibility, never the surrounding layout or reading position.
    const card = (
      <TouchableOpacity
        testID={`trainer-block-${index}`}
        accessibilityRole="button"
        accessibilityLabel={isRevealed ? `Объяснить форму слова: ${token.text}` : `Раскрыть блок ${index + 1}`}
        accessibilityHint={isRevealed ? (isTokenTranslationVisible ? 'Нажмите, чтобы открыть разбор слова' : 'Нажмите — разбор слова; удержание — показать перевод') : 'Нажмите, чтобы раскрыть, или удерживайте для перевода'}
        activeOpacity={0.85}
        delayLongPress={350}
        onPressIn={() => { longPressedTokenRef.current = null; }}
        onPress={event => {
          event.stopPropagation();
          if (longPressedTokenRef.current === index) {
            longPressedTokenRef.current = null;
            return;
          }
          isRevealed ? handleTokenPress(token, index) : revealBlock(index);
        }}
        onLongPress={() => {
          // Keep onLongPress defined and guard onPress so releasing after a long press
          // only reveals the translation instead of immediately opening the word modal.
          longPressedTokenRef.current = index;
          if (!isTokenTranslationVisible) {
            revealTokenTranslation(index);
          }
        }}
        style={[styles.wordCard, { borderColor: isRevealed ? roleColor : UI.border },
          compact && styles.tableWordCard,
          !isRevealed && styles.hiddenCard]}
      >
        {isRevealed && <View style={[styles.orderBadge, { backgroundColor: roleColor }]}>
          <Text style={styles.orderBadgeText}>{badgeNumber}</Text>
        </View>}
        <View aria-hidden={!isRevealed} accessibilityElementsHidden={!isRevealed}
          importantForAccessibility={isRevealed ? 'auto' : 'no-hide-descendants'}
          pointerEvents={isRevealed && !compact ? 'box-none' : 'none'} style={{ maxWidth: '100%', opacity: isRevealed ? 1 : 0 }}>
            <Text style={styles.wordText}>
            <TokenFormParts token={token} languageCode={selectedLanguageCode} />
          </Text>
          {!compact && <>
            <Text aria-hidden={!isTokenTranslationVisible} numberOfLines={2} ellipsizeMode="tail" style={[styles.translationText, { opacity: isTokenTranslationVisible ? 1 : 0 }]}>{formatTokenTranslation(token)}</Text>
            {isRevealed ? <TermText style={[styles.roleText, { color: roleColor }]} termId={roleTermId(token.role)}>
              {formatRoleLabel(token.role, tokenReferenceNumbers.get(index))}
            </TermText> : <Text style={[styles.roleText, { color: roleColor }]}>{formatRoleLabel(token.role, tokenReferenceNumbers.get(index))}</Text>}
          </>}
        </View>
        {!isRevealed && <View style={styles.hiddenMark} />}
        {isRevealed && !compact && renderDictionaryAction(token)}
      </TouchableOpacity>
    );

    return secondaryClause ? (
      <View style={[styles.clauseFrame, { borderColor: isRevealed ? roleColor : '#94A3B8' }]}>{card}</View>
    ) : card;
  };

  const renderToken = (token: Token, index: number, frameStart?: number) => (
    <View
      key={`${index}-${token.text}`}
      onLayout={event => {
        const { y, height } = event.nativeEvent.layout;
        tokenLayoutsRef.current[index] = { y, height, frameStart };
      }}
      style={styles.tokenContainer}
    >
      {renderTokenCard(token, index)}
    </View>
  );

  const renderTokenTableMode = (token: Token, index: number, frameStart?: number) => {
    const isRevealed = revealedTokens === null || revealedTokens.has(index);
    const isTokenTranslationVisible = showTranslations || revealedTokenTranslations.has(index);
    const groupIndex = orderedGroups.findIndex(g => g.tokenIndices.includes(index));
    const group = groupIndex >= 0 ? orderedGroups[groupIndex] : undefined;
    const effectiveRole = (token.role === 'Article' && group) ? group.role : token.role;
    const roleColor = getRoleColor(effectiveRole);

    return (
      <View
        key={`${index}-${token.text}`}
        onLayout={event => {
          const { y, height } = event.nativeEvent.layout;
          tokenLayoutsRef.current[index] = { y, height, frameStart };
        }}
        style={styles.tableRow}
      >
        <View style={styles.tableColWord}>
          {renderTokenCard(token, index, true)}
        </View>

        <View style={styles.tableColTrans}>
          {isRevealed && isTokenTranslationVisible && (
            <Text style={[styles.translationText, { marginTop: 0 }]}>{formatTokenTranslation(token)}</Text>
          )}
        </View>

        <View style={styles.tableColRole}>
          {isRevealed && (
            <View testID={`trainer-role-${index}`} style={styles.tableRoleActions}>
              <TermText termId={roleTermId(token.role)} style={[styles.roleText, { color: roleColor, marginTop: 0, maxWidth: '100%', textAlign: 'right' }]}>
                {formatRoleLabel(token.role, tokenReferenceNumbers.get(index))}
              </TermText>
              {renderDictionaryAction(token, true)}
            </View>
          )}
        </View>
      </View>
    );
  };

  const renderImplicitSubject = (step: ImplicitSubjectStep) => {
    if (!isImplicitSubjectRevealed(step.clauseIndex)) return null;
    const subjectColor = getRoleColor('Subject');
    if (isTableMode) {
      return (
        <View
          key={`implicit-subject-${step.clauseIndex}`}
          testID={`trainer-implicit-subject-${step.clauseIndex}`}
          onLayout={event => {
            const { y, height } = event.nativeEvent.layout;
            implicitLayoutsRef.current[step.clauseIndex] = { y, height };
            if (
              pendingScrollTargetRef.current?.kind === 'implicit-subject'
              && pendingScrollTargetRef.current.clauseIndex === step.clauseIndex
            ) {
              scheduleAutoScroll();
            }
          }}
          style={[styles.tableRow, styles.implicitSubjectTableRow]}
        >
          <View style={styles.tableColWord}>
            <View style={[styles.wordCard, styles.implicitSubjectCard, styles.tableWordCard, { borderColor: subjectColor }]}>
              <View style={[styles.orderBadge, { backgroundColor: subjectColor }]}>
                <Text style={styles.orderBadgeText}>{step.badgeNumber}</Text>
              </View>
              <Text style={[styles.wordText, styles.implicitSubjectText]}>{step.text}</Text>
            </View>
          </View>
          <View style={styles.tableColTrans}>
            {showTranslations && (
              <Text style={[styles.translationText, { marginTop: 0 }]}>{step.translation}</Text>
            )}
          </View>
          <View style={styles.tableColRole}>
            <Text style={[styles.roleText, { color: subjectColor, marginTop: 0, maxWidth: '100%', textAlign: 'right' }]}>
              Подлежащее (опущено)
            </Text>
          </View>
        </View>
      );
    }

    const card = (
      <View
        testID={`trainer-implicit-subject-${step.clauseIndex}`}
        accessible
        accessibilityLabel={`Подлежащее опущено: ${step.text}`}
        style={[styles.wordCard, styles.implicitSubjectCard, { borderColor: subjectColor }]}
      >
        <View style={[styles.orderBadge, { backgroundColor: subjectColor }]}>
          <Text style={styles.orderBadgeText}>{step.badgeNumber}</Text>
        </View>
        <Text style={[styles.wordText, styles.implicitSubjectText]}>{step.text}</Text>
        <Text
          aria-hidden={!showTranslations}
          numberOfLines={2}
          ellipsizeMode="tail"
          style={[styles.translationText, { opacity: showTranslations ? 1 : 0 }]}
        >
          {step.translation}
        </Text>
        <Text style={[styles.roleText, { color: subjectColor }]}>Подлежащее (опущено)</Text>
      </View>
    );

    return (
      <View
        key={`implicit-subject-${step.clauseIndex}`}
        onLayout={event => {
          const { y, height } = event.nativeEvent.layout;
          implicitLayoutsRef.current[step.clauseIndex] = { y, height };
          if (
            pendingScrollTargetRef.current?.kind === 'implicit-subject'
            && pendingScrollTargetRef.current.clauseIndex === step.clauseIndex
          ) {
            scheduleAutoScroll();
          }
        }}
        style={styles.tokenContainer}
      >
        {step.clauseIndex >= 1 ? (
          <View style={[styles.clauseFrame, { borderColor: subjectColor }]}>{card}</View>
        ) : card}
      </View>
    );
  };

  const renderExerciseTokens = () => {
    if (!currentSentence) return null;
    const { words } = currentSentence;
    const renderCard = isTableMode ? renderTokenTableMode : renderToken;
    return words.map((token, index) => {
      const implicitSteps = implicitSubjectsByAnchor.get(index);
      const implicitNodes = implicitSteps?.map(renderImplicitSubject) ?? null;
      const frame = dashedFrames.get(index);
      if (!frame) {
        return (
          <React.Fragment key={`${index}-${token.text}`}>
            {implicitNodes}
            {renderCard(token, index)}
          </React.Fragment>
        );
      }
      if (dashedFrames.get(index - 1) === frame) return null;
      let end = index + 1;
      while (dashedFrames.get(end) === frame) end++;
      const isRevealed = revealedTokens === null || frame.indices.every(i => revealedTokens.has(i));
      const frameTestId = frame.kind === 'predicate' ? `trainer-predicate-${index}` : `trainer-article-${index}`;

      return (
        <React.Fragment key={`${frame.kind}-${index}`}>
          {implicitNodes}
          <View testID={frameTestId}
            onLayout={event => {
              const { y, height } = event.nativeEvent.layout;
              frameLayoutsRef.current[index] = { y, height };
            }}
            style={[styles.predicateFrame, isTableMode && styles.tablePredicateFrame,
              { borderColor: isRevealed ? getRoleColor(frame.role) : 'transparent' }]}>
            {words.slice(index, end).map((word, offset) => renderCard(word, index + offset, index))}
          </View>
        </React.Fragment>
      );
    });
  };

  return (
    <View style={[styles.container, { paddingTop: topPadding }]}>
      {onLessons && <TouchableOpacity accessibilityRole="button" onPress={onLessons} style={{ paddingVertical: 10 }}>
        <Text style={{ color: ACCENT_DARK, fontWeight: '600' }}>Вернуться к занятию</Text>
      </TouchableOpacity>}
      {focus && <TouchableOpacity testID="reading-study-back" accessibilityRole="button" accessibilityLabel="Назад к чтению"
        onPress={focus.onBack} style={styles.focusBack}>
        <Ionicons name="chevron-back" size={20} color={ACCENT_DARK} />
        <Text style={styles.focusBackText}>К чтению</Text>
      </TouchableOpacity>}
      <View style={styles.headingRow}>
        <Text style={styles.header}>{focus ? 'Разбор строки' : 'Разбор предложений'}</Text>
        {!focus && <TouchableOpacity
          testID="trainer-workshop-header"
          accessibilityRole="button"
          accessibilityLabel="Тренировка: от короткого к полному"
          style={styles.optionsButton}
          onPress={() => navigation.navigate('SentenceWorkshop', { language: selectedLanguageCode })}
        >
          <Ionicons name="layers-outline" size={21} color={ACCENT_DARK} />
        </TouchableOpacity>}
          <TouchableOpacity
            style={styles.optionsButton}
            testID="sentence-options" accessibilityLabel="Действия с предложением" accessibilityRole="button"
            onPress={() => setIsMenuVisible(true)}
          >
            <Ionicons name="ellipsis-vertical" size={20} color="#475569" />
          </TouchableOpacity>
      </View>

      {/* Language Selector */}
      {!focus && <View style={styles.languageToolbar}>
        <ScrollView style={{ flex: 1 }} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{alignItems: 'center'}}>
          {LANGUAGES.filter(lang => activeLanguages.includes(lang.code)).map(lang => (
            <TouchableOpacity
              key={lang.code}
              accessibilityRole="button"
              accessibilityState={{ selected: selectedLanguageCode === lang.code }}
              style={[
                styles.langSelectBtn,
                selectedLanguageCode === lang.code && styles.langSelectBtnActive
              ]}
              onPress={() => {
                setSelectedLanguageCode(lang.code);
                setCurrentFilteredIndex(0);
                setRevealedTokens(new Set());
                setShowTranslations(false);
                setRevealedTokenTranslations(new Set());
                setGenerationErrors(previous => {
                  if (!previous[lang.code]) return previous;
                  const updated = { ...previous };
                  delete updated[lang.code];
                  return updated;
                });
              }}
            >
              <Text style={[
                styles.langSelectText,
                selectedLanguageCode === lang.code && {color: ACCENT_DARK, fontWeight: '700'}
              ]}>
                {lang.label}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>}

      {focus || filteredSentences.length > 0 ? (
        <View style={styles.gestureSurface} {...sentencePanResponder.panHandlers}>
          <Animated.ScrollView
            ref={scrollViewRef}
            scrollEnabled={isScrollable}
            bounces={false}
            overScrollMode="never"
            onLayout={event => {
              scrollMetricsRef.current.layoutHeight = event.nativeEvent.layout.height;
              updateScrollable();
            }}
            onContentSizeChange={(_width, height) => {
              scrollMetricsRef.current.contentHeight = height;
              updateScrollable();
              if (pendingScrollTargetRef.current) {
                scheduleAutoScroll();
              }
            }}
            onScrollBeginDrag={() => {
              pendingScrollTargetRef.current = null;
            }}
            onScroll={event => {
              scrollMetricsRef.current.offsetY = event.nativeEvent.contentOffset.y;
            }}
            scrollEventThrottle={16}
            style={{
              flex: 1,
              ...(Platform.OS === 'web' ? { touchAction: isScrollable ? 'pan-y' : 'none' } : {}),
              transform: [{ translateX: cardTranslateX }, { translateY: cardTranslateY }],
              opacity: cardTranslateX.interpolate({
                inputRange: [-SWIPE_EXIT_DISTANCE, -SWIPE_EXIT_DISTANCE / 2, 0, SWIPE_EXIT_DISTANCE / 2, SWIPE_EXIT_DISTANCE],
                outputRange: [0.2, 0.85, 1, 0.85, 0.2],
                extrapolate: 'clamp',
              }),
            }}
            contentContainerStyle={styles.exerciseContent}
          >
            <Pressable testID="trainer-step-surface" accessible={false} style={styles.stepSurface} onPress={handleReveal}>
              <View style={styles.sentenceSurface}>
                <View style={styles.sentenceMeta}>
                  <Text testID="trainer-position" style={styles.positionText}>{focus ? 'Из чтения' : targetSentenceId
                    ? currentSentence?.source === 'generated' ? 'Новое предложение' : 'Из словаря'
                    : `${safeIndex + 1} / ${workoutSentences.length}`}</Text>
                  {currentSentence && <View
                    testID="trainer-study-status"
                    accessible
                    accessibilityRole="image"
                    accessibilityLabel={isStudied ? 'Предложение изучено' : 'Новое предложение'}
                    style={[styles.studyStatusDot, isStudied && styles.studyStatusDotStudied]}
                  />}
                </View>
                <Text testID="trainer-sentence-text" style={styles.sentenceText}>
                  {currentSentence?.sentence || currentSentence?.words.map(word => word.text).join(' ')}
                </Text>
                {currentSentence?.generationSource && <Text style={styles.positionText}>{currentSentence.generationSource}</Text>}
                {!focus && generationError && !isGenerating && <Text accessibilityLiveRegion="polite" style={styles.positionText}>{generationError}</Text>}
                {!focus && !isSentenceGenerationConfigured() && !generationError && <Text style={styles.positionText}>{getAiAvailability() === 'not-configured' ? 'Генерация ИИ недоступна в этой сборке.' : aiUnavailableMessage()}</Text>}
                {currentSentence?.corpusSource && <Text style={styles.positionText}>
                  {currentSentence.corpusSource.kind === 'dataset' ? 'Строка корпуса' :
                    currentSentence.corpusSource.kind === 'adapted' ? 'Адаптированный отрывок' : 'Встроенный отрывок'}
                  {' · '}{currentSentence.corpusSource.label}
                </Text>}
              </View>

              <View style={styles.exerciseHeading}>
                <Text style={styles.exerciseLabel}>Разбор по шагам</Text>
                <Text style={styles.exerciseProgress}>{revealedExerciseSteps} / {totalExerciseSteps}</Text>
              </View>
              <View
                onLayout={event => {
                  tokensContainerYRef.current = event.nativeEvent.layout.y;
                }}
                style={isTableMode ? styles.tableContainer : styles.sentenceWrapper}
              >
                {renderExerciseTokens()}
              </View>
              {showTranslations && currentSentence && (
                <Text testID="trainer-translation" accessibilityLiveRegion="polite" style={styles.fullTranslation}
                  onLayout={({ nativeEvent: { layout } }) => {
                    pendingScrollTargetRef.current = {
                      kind: 'translation', box: { top: layout.y, bottom: layout.y + layout.height },
                    };
                    scheduleAutoScroll();
                  }}>
                  {currentSentence.literalTranslation?.trim() || 'Перевод всей фразы не сохранён. См. переводы слов.'}
                </Text>
              )}
              <View style={styles.explanationRow}>
                {currentSentence && isSentenceGenerationConfigured() && (
                  <TouchableOpacity
                    testID="trainer-ai-explain" accessibilityRole="button" accessibilityLabel="Объяснить структуру"
                    onPress={handleExplainAI}
                    disabled={isAiLoading}
                    style={styles.aiButton}
                  >
                    {isAiLoading ? (
                      <ActivityIndicator size="small" color={ACCENT_DARK} />
                    ) : (
                      <>
                        <Ionicons name="sparkles" size={16} color="#EAB308" style={{marginRight: 8}} />
                        <Text style={styles.aiButtonText}>Объяснить структуру</Text>
                      </>
                    )}
                  </TouchableOpacity>
                )}

              </View>
            </Pressable>
            {currentSentence && revealedExerciseSteps >= totalExerciseSteps &&
              <SentenceSyntaxLinks key={currentSentence.id} sentence={currentSentence} kazakh={kazakhOverlay} />}
            {currentSentence && sentenceHasRelations && revealedExerciseSteps >= totalExerciseSteps &&
              <View style={styles.thoughtEntry}>
                <StudyButton compact title="Исследовать связи" testID="syntax-relations-open"
                  accessibilityLabel="Исследовать связи: выбрать центр и смотреть отношения в обе стороны"
                  onPress={() => setRelationsCentre([])} />
              </View>}
            {currentSentence && selectedLanguageCode === 'kz' && revealedExerciseSteps >= totalExerciseSteps &&
              <View style={styles.thoughtEntry}>
                <StudyButton compact title="Изменить предложение" testID="sentence-thought-open"
                  accessibilityLabel="Изменить предложение: лицо, время, отрицание" onPress={() => setIsSentenceThoughtVisible(true)} />
              </View>}
          </Animated.ScrollView>
        </View>
      ) : (
        <View style={{flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 24}}>
          {isGenerating ? (
            <>
              <ActivityIndicator size="large" color={ACCENT_DARK} />
            </>
          ) : (
            <>
              <Ionicons name="alert-circle-outline" size={44} color="#94A3B8" style={{ marginBottom: 12 }} />
              <Text style={styles.generationStatus}>
                {generationError || `Для языка «${activeLangObj?.label}» пока нет предложений.`}
              </Text>
              <TouchableOpacity
                style={styles.retryButton}
                onPress={() => void generateSentences(selectedLanguageCode, generationBatchSize)}
              >
                <Ionicons name="sparkles" size={18} color={UI.onAccent} style={{ marginRight: 8 }} />
                <Text style={styles.retryButtonText}>Сгенерировать предложения</Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      )}

      <View style={styles.controls}>
        {focus ? <View style={styles.focusSpacer} /> : <TouchableOpacity
          testID="trainer-previous"
          accessibilityRole="button"
          accessibilityLabel="Предыдущее предложение"
          disabled={workoutSentences.length < 2 || safeIndex === 0}
          onPress={moveToPrevSentence}
          style={[styles.navigationButton, (workoutSentences.length < 2 || safeIndex === 0) && styles.disabledButton]}
        >
          <Ionicons name="chevron-back" size={20} color={ACCENT_DARK} />
        </TouchableOpacity>}
        <TouchableOpacity
          testID="trainer-reveal"
          accessibilityRole="button"
          disabled={!currentSentence}
          style={styles.revealButton}
          onPress={handleReveal}
        >
          <Text style={[styles.buttonText, styles.revealButtonText]}>{allBlocksRevealed ? (showTranslations ? 'Повторить с 1 шага' : 'Перевод') : 'Разбор'}</Text>
        </TouchableOpacity>
        {focus ? <View style={styles.focusSpacer} /> : <TouchableOpacity
          testID="trainer-next"
          accessibilityRole="button"
          accessibilityLabel={safeIndex >= workoutSentences.length - 1 ? 'Завершить тренировку' : 'Следующее предложение'}
          disabled={workoutSentences.length === 0}
          onPress={moveToNextSentence}
          style={[styles.navigationButton, workoutSentences.length === 0 && styles.disabledButton]}
        >
          <Ionicons
            name={safeIndex >= workoutSentences.length - 1 ? 'checkmark-circle-outline' : 'chevron-forward'}
            size={20}
            color={ACCENT_DARK}
          />
        </TouchableOpacity>}
      </View>

      {/* Options Menu Modal */}
      <Modal visible={isMenuVisible} transparent={true} animationType="fade" onRequestClose={() => setIsMenuVisible(false)}>
        <TouchableOpacity style={styles.modalOverlay} activeOpacity={1} onPress={() => setIsMenuVisible(false)}>
          <TouchableOpacity activeOpacity={1} onPress={event => event.stopPropagation()} style={styles.menuCard}>
            <ScrollView>
            <Text style={styles.menuHeading}>Практика и материалы</Text>
            {!focus && <View testID="trainer-cache-stats" style={styles.menuStats}>
              <Text style={styles.menuStatsTitle}>{activeLangObj?.label} · предложения</Text>
              <Text style={styles.menuStatsText}>В кеше: {languageCache.length}</Text>
              <Text style={styles.menuStatsText}>Создано за сеанс: {createdThisSession}</Text>
              <Text style={styles.menuStatsText}>В очереди разбора: {filteredSentences.length}</Text>
              <Text style={styles.menuStatsText}>В тренировке: {workoutSentences.length}</Text>
              <Text style={styles.menuStatsText}>Кеш всех языков: {cachedSentences.length}</Text>
            </View>}
            {!focus && isGenerating && <View style={styles.menuStats}>
              <Text style={styles.menuStatsText}>{generationPhase || 'Подготавливаем новые предложения…'}</Text>
              <TouchableOpacity accessibilityRole="button" testID="trainer-cancel-generation" onPress={cancelGeneration} style={styles.menuItem}>
                <Text style={[styles.menuItemText, { color: '#DC2626' }]}>Отменить генерацию</Text>
              </TouchableOpacity>
            </View>}
            {!focus && !!generationError && !isGenerating && <View style={styles.menuStats}>
              <Text style={styles.menuStatsText}>{generationError}</Text>
            </View>}
            <TouchableOpacity
              accessibilityRole="button"
              style={styles.menuItem}
              onPress={() => { setIsTableMode(!isTableMode); setIsMenuVisible(false); }}
            >
              <Ionicons name="list" size={20} color="#475569" style={{marginRight: 10}} />
              <Text style={styles.menuItemText}>Режим: {isTableMode ? 'Карточки' : 'Таблица'}</Text>
            </TouchableOpacity>
            {!focus && isSentenceGenerationConfigured() && (
              <>
                <View style={{height: 1, backgroundColor: '#E2E8F0', marginVertical: 5}} />

                <TouchableOpacity
                  accessibilityRole="button" disabled={isGenerating}
                  style={styles.menuItem}
                  onPress={() => {
                    setIsMenuVisible(false);
                    void generateSentences(selectedLanguageCode, generationBatchSize);
                  }}
                >
                  <Ionicons name="sparkles" size={20} color={ACCENT_DARK} style={{marginRight: 10}} />
                  <Text style={styles.menuItemText}>Сгенерировать ещё (ИИ)</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.menuItem}
                  onPress={() => {
                    setIsMenuVisible(false);
                    Alert.alert(
                      'Очистить сгенерированные?',
                      `Удалить все предложения от ИИ для языка «${activeLangObj?.label}» и сгенерировать новую подборку.`,
                      [
                        { text: 'Отмена', style: 'cancel' },
                        {
                          text: 'Очистить',
                          style: 'destructive',
                          onPress: () => {
                            clearGeneratedSentences(activeLangObj?.label);
                            seenIdsByLang.current[selectedLanguageCode]?.clear();
                            lockedWorkoutIds.current = null;
                            setWorkoutOffset(0);
                            generatingLanguages.current.delete(selectedLanguageCode);
                            setCurrentFilteredIndex(0);
                            void generateSentences(selectedLanguageCode, generationBatchSize);
                          }
                        }
                      ]
                    );
                  }}
                >
                  <Ionicons name="refresh" size={20} color="#DC2626" style={{marginRight: 10}} />
                  <Text style={styles.menuItemText}>Очистить и сгенерировать заново</Text>
                </TouchableOpacity>
              </>
            )}

            {!focus && <><TouchableOpacity
              style={styles.menuItem}
              onPress={() => { setIsMenuVisible(false); editor.openEditModal(currentSentence); }}
            >
              <Ionicons name="pencil" size={20} color="#475569" style={{marginRight: 10}} />
              <Text style={styles.menuItemText}>Изменить</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => { setIsMenuVisible(false); editor.openAddModal(); }}
            >
              <Ionicons name="add" size={20} color="#475569" style={{marginRight: 10}} />
              <Text style={styles.menuItemText}>Добавить</Text>
            </TouchableOpacity></>}
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Закрыть меню" style={styles.menuItem} onPress={() => setIsMenuVisible(false)}>
              <Text style={styles.navigationText}>Закрыть</Text>
            </TouchableOpacity>
            </ScrollView>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      <SentenceEditorModal editor={editor} />

      {/* Workout Completion Modal */}
      <Modal visible={workoutCompleteModalVisible} transparent animationType="fade" onRequestClose={() => setWorkoutCompleteModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.workoutResultCard}>
            <Ionicons name="checkmark-circle" size={48} color={ACCENT_DARK} style={{ alignSelf: 'center', marginBottom: 12 }} />
            <Text style={styles.workoutResultTitle}>Тренировка завершена!</Text>
            <Text style={styles.workoutResultText}>Разобрано предложений: {workoutSentences.length}</Text>
            <TouchableOpacity testID="trainer-next-workout" accessibilityRole="button" style={styles.nextWorkoutButton} onPress={startNextWorkout}>
              <Text style={styles.buttonText}>Следующий тур</Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" style={[styles.secondaryButton, { marginTop: 8 }]} onPress={restartCurrentWorkout}>
              <Text style={styles.secondaryButtonText}>Повторить эту тренировку</Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" style={[styles.closeModalButton, { marginTop: 6 }]} onPress={() => setWorkoutCompleteModalVisible(false)}>
              <Text style={styles.closeModalButtonText}>Закрыть</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* AI Explanation Modal */}
      <Modal visible={showAiModal} animationType="fade" transparent={true} onRequestClose={closeExplanation}>
        <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View testID="sentence-explanation-modal" style={[styles.modalCard, {maxHeight: '80%'}]}>
            <View style={{flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 15}}>
              <View style={{flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0}}>
                <Text style={[styles.modalHeader, {marginBottom: 0, flexShrink: 1}]}>Как устроена фраза</Text>
              </View>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Закрыть объяснение" onPress={closeExplanation} style={{padding: 5}}>
                <Text style={{fontSize: 20, color: '#94A3B8'}}>✕</Text>
              </TouchableOpacity>
            </View>

            {showAiModal && <SentenceDiscussion key={`${currentSentence.id}:${aiExplanation}`} enabled={!isAiLoading && !!aiExplanation}
              context={{ sentence: currentSentence.sentence || currentSentence.words.map(w => w.text).join(' '),
                language: aiBookLanguage, translation: currentSentence.literalTranslation || currentSentence.words.map(w => w.translation).filter(Boolean).join(' '),
                tokens: currentSentence.words, evidence: cardContext(currentSentence), explanation: aiExplanation || '' }} markdownStyle={markdownStyles}>
              {isAiLoading ? (
                <View style={{padding: 40, alignItems: 'center'}}>
                  <ActivityIndicator size="large" color={ACCENT} />
                  <Text style={{marginTop: 15, color: '#64748B'}}>Разбираем фразу…</Text>
                </View>
              ) : (
                <>
                  <Text style={{ fontSize: 12, color: '#64748B', marginBottom: 8 }}>Пояснение ИИ</Text>
                  <SentenceExplanation key={aiExplanation} text={aiExplanation || ''} style={markdownStyles}
                    loadDetails={() => explainSentenceWithAI(
                      currentSentence.sentence || currentSentence.words.map(w => w.text).join(' '),
                      aiBookLanguage,
                      currentSentence.literalTranslation || currentSentence.words.map(w => w.translation).filter(Boolean).join(' '),
                      currentSentence.words, explanationController.current?.signal, 'details', cardContext(currentSentence)
                    )} onLinkPress={() => false} />
                </>
              )}
            </SentenceDiscussion>}

            <View style={{marginTop: 15, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#E2E8F0'}}>
              <Text style={{fontSize: 12, color: '#94A3B8', textAlign: 'center'}}>Сгенерировано нейросетью. Возможны неточности.</Text>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {isSentenceThoughtVisible && currentSentence && <SentenceThoughtModal sentence={currentSentence}
        onClose={() => setIsSentenceThoughtVisible(false)} />}
      {isWordModalVisible && wordFormContext && editingWord && <WordFormModal
        context={wordFormContext}
        unitNote={wordFormUnit}
        unitGroup={wordFormGroup}
        wordAt={studyWord}
        kazakhToken={getKazakhContextToken(kazakhOverlay, wordFormIndex)}
        sessions={wordStudySessions.current}
        onClose={() => setIsWordModalVisible(false)}
        onLeave={() => { reopenWordCard.current = true; setIsWordModalVisible(false); }}
        onRelations={sentenceHasRelations ? () => setRelationsCentre([wordFormIndex]) : undefined}
        word={editingWord}
      />}
      {relationsCentre && currentSentence && <SyntaxRelationsModal sentence={currentSentence} overlay={kazakhOverlay}
        cardFor={cardAt} sessions={wordStudySessions.current} memory={relationsMemory.current}
        initialCentre={relationsCentre.length ? relationsCentre : undefined}
        language={LANGUAGES.find(language => language.code === selectedLanguageCode)?.label || selectedLanguageCode}
        onClose={() => setRelationsCentre(undefined)} />}
    </View>
  );
}

const styles = StyleSheet.create({
  focusBack: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', minHeight: 44, paddingRight: 12 },
  focusBackText: { color: ACCENT_DARK, fontWeight: '600', fontSize: 15 },
  focusSpacer: { width: 44, minHeight: 44 },
  thoughtEntry: { flexDirection: 'row', marginTop: 8 },
  sentenceSurface: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E5E8EC', borderRadius: UI.radius, padding: 16 },
  sentenceMeta: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  studyStatusDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: ACCENT_DARK },
  studyStatusDotStudied: { backgroundColor: '#15803D' },
  headingRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 4 },
  gestureSurface: { flex: 1, overflow: 'hidden' },
  exerciseContent: { flexGrow: 1 },
  stepSurface: { flexGrow: 1, paddingBottom: 16 },
  fullTranslation: { ...UI.reading, color: UI.text, marginVertical: 8 },
  sentenceText: { fontSize: 22, lineHeight: 32, color: '#172033' },
  exerciseHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 16, gap: 8 },
  exerciseLabel: { fontSize: 16, fontWeight: '700', color: '#344054' },
  exerciseProgress: { fontSize: 12, color: '#697586' },
  explanationRow: { alignItems: 'flex-start', marginTop: 12 },
  menuHeading: { fontSize: 18, fontWeight: '700', color: '#172033', padding: 15 },
  container: { flex: 1, paddingHorizontal: 16, paddingBottom: 8, backgroundColor: UI.canvas },
  header: { flex: 1, minWidth: 0, ...UI.heading, color: UI.text },
  languageToolbar: { minHeight: 48, marginBottom: 10, flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: '#E4E7EC' },
  sentenceWrapper: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 4, rowGap: 10, paddingTop: 12, paddingBottom: 10 },
  tokenContainer: { maxWidth: '100%' },
  predicateFrame: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', alignSelf: 'flex-start', maxWidth: '100%', columnGap: 4, rowGap: 10, borderWidth: 1, borderStyle: 'dashed', borderRadius: 12, padding: 5 },
  hiddenCard: { backgroundColor: UI.subtle },
  hiddenMark: { position: 'absolute', alignSelf: 'center', top: '50%', width: 16, height: 3, borderRadius: 2, backgroundColor: '#AAB3BE' },
  wordCard: { minHeight: 68, justifyContent: 'center', backgroundColor: '#FFFFFF', paddingHorizontal: 12, paddingTop: 14, paddingBottom: 10, borderRadius: 10, borderWidth: 1, alignItems: 'flex-start', minWidth: 88, maxWidth: '100%' },
  implicitSubjectCard: { backgroundColor: '#EFF6FF', borderStyle: 'dashed' },
  implicitSubjectText: { color: '#1D4ED8', fontStyle: 'italic' },
  implicitSubjectTableRow: { backgroundColor: '#F8FAFC' },
  // Outer ring for words of a 2nd+ clause in a complex sentence — reads as a double frame.
  clauseFrame: { borderWidth: 2, borderRadius: 13, padding: 3, alignSelf: 'flex-start', maxWidth: '100%' },
  orderBadge: { position: 'absolute', top: -7, right: 8, width: 16, height: 16, borderRadius: 8, justifyContent: 'center', alignItems: 'center' },
  orderBadgeText: { color: '#FFF', fontSize: 10, fontWeight: '700' },
  wordText: { fontSize: 18, lineHeight: 26, fontWeight: '600', color: '#111827', flexShrink: 1 },
  translationText: { fontSize: 14, color: '#666', marginTop: 4, maxWidth: 200 },
  roleText: { fontSize: 13, lineHeight: 19, fontWeight: '500', marginTop: 5 },
  addToDictionaryBtn: { position: 'absolute', bottom: -6, right: 6, width: 22, height: 22, borderRadius: 11, backgroundColor: '#EFF6FF', borderColor: '#BFDBFE', borderWidth: 1, alignItems: 'center', justifyContent: 'center', zIndex: 5, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.2, shadowRadius: 1, elevation: 2 },
  addToDictionaryBtnAdded: { backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' },
  addToDictionaryText: { fontSize: 14, color: ACCENT_DARK, fontWeight: '800', lineHeight: 16 },
  addToDictionaryTextAdded: { color: '#15803D' },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 4, borderTopWidth: 1, borderTopColor: '#E7E9EC', gap: 8 },
  revealButton: { minWidth: 44, minHeight: 44, flexShrink: 1, backgroundColor: ACCENT, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  revealButtonText: { fontSize: 14 },
  nextWorkoutButton: { width: '100%', minHeight: 48, marginTop: 16, backgroundColor: ACCENT, padding: 12, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  navigationButton: { width: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center', backgroundColor: UI.subtle, borderRadius: 8 },
  navigationText: { color: ACCENT_DARK, fontSize: 14, fontWeight: '700' },
  positionText: { color: '#697586', fontSize: 12, fontWeight: '600' },
  disabledButton: { opacity: 0.4 },
  optionsButton: { marginLeft: 8, width: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
  buttonText: { color: UI.onAccent, fontWeight: '600', fontSize: 15, textAlign: 'center' },

  // Table Mode Styles
  tableContainer: { width: '100%', marginTop: 20, backgroundColor: '#FFF', borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: '#E2E8F0', paddingBottom: 10 },
  tableRow: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: '#E2E8F0', padding: 10 },
  // A wrapped flex column sizes its lines to their content instead of stretching the rows.
  tablePredicateFrame: { flexDirection: 'column', flexWrap: 'nowrap', alignItems: 'stretch', alignSelf: 'stretch', marginHorizontal: 6, marginVertical: 4, padding: 4, rowGap: 0 },
  tableColWord: { flex: 2.1, alignItems: 'flex-start' },
  tableWordCard: { minWidth: 0, paddingVertical: 8, paddingHorizontal: 10 },
  tableColTrans: { flex: 1.15, paddingHorizontal: 6 },
  tableColRole: { flex: 2.25, alignItems: 'flex-end' },
  tableRoleActions: { alignSelf: 'stretch', alignItems: 'flex-end' },
  tableDictionaryButton: { position: 'relative', bottom: 0, right: 0, marginTop: 8, width: 32, height: 32, borderRadius: 16 },

  modalHeader: { fontSize: 22, fontWeight: 'bold', marginBottom: 15, color: '#1E293B' },

  menuCard: { width: '100%', maxWidth: 360, maxHeight: '85%', backgroundColor: '#FFF', borderRadius: 16, padding: 8, shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.15, shadowRadius: 10, elevation: 6 },
  menuStats: { padding: 12, gap: 6, borderBottomWidth: 1, borderBottomColor: '#E2E8F0' },
  menuStatsTitle: { color: '#1E293B', fontSize: 16, fontWeight: '700', marginBottom: 4 },
  menuStatsText: { color: '#475569', fontSize: 14, lineHeight: 20 },
  menuItem: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 15 },
  menuItemText: { fontSize: 16, color: '#1E293B', fontWeight: '500' },




  langSelectBtn: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 12, borderBottomWidth: 2, borderBottomColor: 'transparent', marginRight: 8 },
  langSelectBtnActive: { borderBottomColor: ACCENT },
  langSelectText: { fontSize: 14, color: '#667085' },

  workoutResultCard: { width: '100%', maxWidth: 360, backgroundColor: '#FFF', borderRadius: 16, padding: 24, alignItems: 'center', shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.15, shadowRadius: 10, elevation: 6 },
  workoutResultTitle: { fontSize: 20, fontWeight: '700', color: '#172033', textAlign: 'center', marginBottom: 8 },
  workoutResultText: { fontSize: 15, color: '#475569', textAlign: 'center', marginBottom: 12 },
  secondaryButton: { minHeight: 48, width: '100%', backgroundColor: UI.subtle, padding: 12, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  secondaryButtonText: { color: ACCENT_DARK, fontWeight: '600', fontSize: 15, textAlign: 'center' },
  closeModalButton: { minHeight: 40, width: '100%', padding: 8, alignItems: 'center', justifyContent: 'center' },
  closeModalButtonText: { color: '#64748B', fontWeight: '500', fontSize: 14, textAlign: 'center' },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  modalCard: { width: '100%', backgroundColor: '#FFF', borderRadius: 16, padding: 20, shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.15, shadowRadius: 10, elevation: 6 },
  aiButton: { minHeight: 44, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4, paddingVertical: 8 },
  aiButtonText: { color: '#B45309', fontWeight: '600', fontSize: 14 },
  generationStatus: { color: '#64748B', textAlign: 'center', marginTop: 14, paddingHorizontal: 28, fontSize: 16, lineHeight: 23 },
  retryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: ACCENT,
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 12,
    marginTop: 20,
  },
  retryButtonText: {
    color: UI.onAccent,
    fontSize: 15,
    fontWeight: 'bold'
  },
});

const markdownStyles = StyleSheet.create({
  body: { ...UI.reading, color: UI.body },
  heading1: { fontSize: 20, fontWeight: 'bold', color: '#1E293B', marginVertical: 10 },
  heading2: { fontSize: 18, fontWeight: 'bold', color: '#1E293B', marginVertical: 8 },
  strong: { fontWeight: 'bold', color: '#0F172A' },
  em: { fontStyle: 'italic' },
  blockquote: { borderLeftWidth: 4, borderLeftColor: '#E2E8F0', paddingLeft: 10, marginVertical: 10, opacity: 0.8 },
  table: { borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 4, marginVertical: 10 },
  tr: { borderBottomWidth: 1, borderColor: '#E2E8F0', flexDirection: 'row' },
  th: { padding: 8, backgroundColor: '#F8FAFC', fontWeight: 'bold', flex: 1 },
  td: { padding: 8, flex: 1 }
});

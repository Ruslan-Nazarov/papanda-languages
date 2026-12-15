import { useShallow } from 'zustand/react/shallow';
import { useIsFocused } from '@react-navigation/native';
import React, { useState, useEffect, useMemo } from 'react';
import { View, Text, StyleSheet, KeyboardAvoidingView, ScrollView, Platform, PanResponder, Modal, Animated, ActivityIndicator, Alert, InteractionManager } from 'react-native';
import TouchableOpacity from '../components/PapandaAction';
import type { WordTriplesScreenProps } from '../navigation/types';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useStore } from '../store/useStore';
import { Word } from '../models/types';
import { LANGUAGES } from '../constants/languages';
import EditWordModal from '../components/EditWordModal';
import { FrequencyBadge } from '../components/FrequencyBadge';
import { getWordKey, getWordTranslation } from '../utils/words';
import { findCachedSentencesForWord } from '../utils/sentences';
import { readWordStats, calculateFullyLearned } from '../utils/statistics';
import { buildWordTour } from '../utils/wordCards';
import { canStudyWord } from '../utils/wordStudy';
import { captureKnowledgeUndo, type KnowledgeUndo } from '../utils/wordProgress';
import { auditNextWordInBackground, auditWordManually } from '../services/wordAuditService';
import { useCardTransition } from '../hooks/useCardTransition';
import { usePronunciation } from '../hooks/usePronunciation';
import PronunciationModal from '../components/PronunciationModal';
import { papanda } from '../design/papanda';
import PapandaIcon from '../components/PapandaIcon';


const SWIPE_THRESHOLD = 48;
const SWIPE_EXIT_DISTANCE = 180;
const SWIPE_ENTRY_OFFSET = 28;

const isHorizontalSwipe = (gesture: { dx: number; dy: number }) =>
  Math.abs(gesture.dx) > 8 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.4;

export default function WordTriplesScreen({ navigation }: WordTriplesScreenProps) {
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();
  const { generatedSentences, activeLanguages, wordTourSize, wordsFavoritesOnly, setWordsFavoritesOnly, markTripleKnown, recordTripleCardShow, undoWordKnowledge, toggleWordFavorite, setTargetSentenceInfo } = useStore(useShallow(state => ({
    generatedSentences: state.generatedSentences,
    activeLanguages: state.activeLanguages,
    wordTourSize: state.wordTourSize,
    wordsFavoritesOnly: state.wordsFavoritesOnly ?? false,
    setWordsFavoritesOnly: state.setWordsFavoritesOnly,
    markTripleKnown: state.markTripleKnown,
    recordTripleCardShow: state.recordTripleCardShow,
    undoWordKnowledge: state.undoWordKnowledge,
    toggleWordFavorite: state.toggleWordFavorite,
    setTargetSentenceInfo: state.setTargetSentenceInfo,
  })));
  const [selectedWord, setCurrentWord] = useState<Word | null>(null);
  const currentWordKey = selectedWord?.eng || selectedWord?.word || '';
  // Subscribe only to the visible word so updates to other words never re-render this screen.
  const latestCurrentWord = useStore(state =>
    currentWordKey ? state.words.find(w => (w.eng || w.word) === currentWordKey) : undefined);
  const currentProgress = useStore(state =>
    currentWordKey ? state.userWordProgress[currentWordKey] : undefined);
  const currentWord = latestCurrentWord ?? selectedWord;
  const [isModalVisible, setIsModalVisible] = useState(false);
  const [isStatsVisible, setIsStatsVisible] = useState(false);
  const [editingWord, setEditingWord] = useState<Word | null>(null);
  const [sessionCount, setSessionCount] = useState(0);
  const tourKeys = React.useRef<string[] | null>(null);
  const tourScope = JSON.stringify([activeLanguages, wordTourSize, wordsFavoritesOnly]);
  const previousScope = React.useRef(tourScope);
  const actionLocked = React.useRef(false);
  React.useLayoutEffect(() => { actionLocked.current = false; }, [sessionCount, currentWord?.eng, currentWord?.word, tourScope]);
  const [history, setHistory] = useState<{word: Word, undo?: KnowledgeUndo}[]>([]);
  const deletedWordKeys = useStore(state => state.deletedWordKeys);
  let previousIndex = history.length - 1;
  while (previousIndex >= 0 && deletedWordKeys.includes(getWordKey(history[previousIndex].word))) previousIndex--;
  const previousAction = history[previousIndex];
  const [isAuditingWord, setIsAuditingWord] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const manualAuditAbortRef = React.useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      manualAuditAbortRef.current?.abort();
    };
  }, []);

  const isTourComplete = sessionCount >= wordTourSize || (sessionCount > 0 && !currentWord);
  const { isPronunciationModalVisible, setIsPronunciationModalVisible, pronunciationExplanation,
    setPronunciationExplanation, isPronunciationLoading, handlePronunciation,
    pronunciationMode, changePronunciationMode, pronunciationError, retryPronunciation } = usePronunciation();

  // Avoid stale closures in PanResponder
  const callbacks = React.useRef({
    handleSwipe: (_direction: 'left' | 'right', _vx?: number, _dx?: number) => {},
    resetCardPosition: () => {},
    canDrag: (() => false) as () => boolean,
  });
  const transition = useCardTransition({
    enabled: isFocused && !isModalVisible && !isStatsVisible && !isPronunciationModalVisible && !isTourComplete && !!currentWord,
    scope: tourScope, cardKey: currentWord?.eng || currentWord?.word || '',
    onSwipe: direction => direction === 'left' ? handleNext() : handlePrev(),
    canSwipe: direction => direction === 'left' ? !!currentWord && !isTourComplete : !!previousAction,
    distance: SWIPE_EXIT_DISTANCE, entryOffset: SWIPE_ENTRY_OFFSET, duration: 175,
  });
  const cardTranslateX = transition.translateX;
  const isSwipeAnimating = transition.busy;

  const panResponder = React.useRef((() => {
    let initialDx = 0;
    const shouldCapture = (gestureState: { dx: number; dy: number; numberActiveTouches: number }) =>
      gestureState.numberActiveTouches === 1 && isHorizontalSwipe(gestureState) && callbacks.current.canDrag();
    return PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_evt, gestureState) => shouldCapture(gestureState),
      // Claim horizontal drags before a word's sentence button can treat them as taps.
      onMoveShouldSetPanResponderCapture: (_evt, gestureState) => {
        if (!shouldCapture(gestureState)) return false;
        initialDx = gestureState.dx;
        return true;
      },
      onPanResponderGrant: () => {
        cardTranslateX.setValue(initialDx);
      },
      onPanResponderMove: (_evt, gestureState) => {
        if (!isSwipeAnimating.current) {
          cardTranslateX.setValue(initialDx + gestureState.dx);
        }
      },
      onPanResponderRelease: (_evt, gestureState) => {
        const totalDx = initialDx + gestureState.dx;
        initialDx = 0;
        const isLeft = totalDx < -SWIPE_THRESHOLD || (totalDx < -24 && gestureState.vx < -0.35);
        const isRight = totalDx > SWIPE_THRESHOLD || (totalDx > 24 && gestureState.vx > 0.35);
        if (isLeft) {
          callbacks.current.handleSwipe('left', gestureState.vx, totalDx);
        } else if (isRight) {
          callbacks.current.handleSwipe('right', gestureState.vx, totalDx);
        } else {
          callbacks.current.resetCardPosition();
        }
      },
      onPanResponderTerminate: () => {
        initialDx = 0;
        callbacks.current.resetCardPosition();
      },
    });
  })()).current;

  const showTourWord = (index: number) => {
    manualAuditAbortRef.current?.abort();
    setIsAuditingWord(false);
    setAuditError(null);
    const { words, activeLanguages } = useStore.getState();
    let chosen: Word | undefined;
    // Remove unavailable pending cards without rebuilding or revisiting the tour.
    while (tourKeys.current && index < tourKeys.current.length) {
      chosen = words.find(word => getWordKey(word) === tourKeys.current![index]);
      if (chosen && canStudyWord(chosen, activeLanguages) && (!wordsFavoritesOnly || chosen.is_favorite)) break;
      tourKeys.current.splice(index, 1);
      chosen = undefined;
    }
    if (!chosen) {
      setCurrentWord(null);
      return;
    }

    const chosenKey = chosen.eng || chosen.word || '';
    setCurrentWord(chosen);
    setPronunciationExplanation(null);
    InteractionManager.runAfterInteractions(() => {
      recordTripleCardShow(chosenKey);
    });
  };

  const resetTour = () => {
    const state = useStore.getState();
    tourKeys.current = buildWordTour(state.words, state.activeLanguages, state.wordTourSize, { favoritesOnly: state.wordsFavoritesOnly }).map(getWordKey);
    setHistory([]);
    setSessionCount(0);
    showTourWord(0);
  };

  // Sync currentWord with any edits made in the modal/store. The store replaces
  // word objects on every change, so a reference check is enough — no deep compare.
  useEffect(() => {
    if (previousScope.current !== tourScope) {
      previousScope.current = tourScope;
      tourKeys.current = null;
      setHistory([]);
      setSessionCount(0);
      if (isFocused) resetTour();
      else setCurrentWord(null);
      return;
    }
    if (!isFocused || isTourComplete) return;
    if (!tourKeys.current) {
      resetTour();
      return;
    }
    if (!selectedWord) return;
    if (!latestCurrentWord || !canStudyWord(latestCurrentWord, activeLanguages)) {
      showTourWord(sessionCount);
    }
  }, [latestCurrentWord, selectedWord, tourScope, isFocused, isTourComplete]);

  const advanceTour = () => {
    manualAuditAbortRef.current?.abort();
    setIsAuditingWord(false);
    setAuditError(null);
    const nextCount = sessionCount + 1;
    setSessionCount(nextCount);
    if (nextCount >= wordTourSize) {
      setCurrentWord(null);
      setPronunciationExplanation(null);
    } else {
      showTourWord(nextCount);
    }
  };

  const startNewTour = () => {
    if (!isTourComplete && currentWord && !transition.beginAction()) return;
    manualAuditAbortRef.current?.abort();
    setIsAuditingWord(false);
    setAuditError(null);
    transition.cancel();
    resetTour();
  };

  const handleNext = () => {
    if (actionLocked.current || !transition.beginAction()) return;
    if (!currentWord || isTourComplete) return;
    actionLocked.current = true;

    if (currentWord) {
      setHistory(prev => [...prev, { word: currentWord }].slice(-100));
    }

    advanceTour();
  };

  const handleMarkLearned = () => {
    if (actionLocked.current || !transition.beginAction()) return;
    if (currentWord && !isTourComplete) {
      actionLocked.current = true;
      const wordKey = currentWord.eng || currentWord.word || '';
      const undo = captureKnowledgeUndo(currentWord, activeLanguages, true);
      markTripleKnown(wordKey);
      undo.reviewsApplied = useStore.getState().userWordProgress[wordKey]?.review_by_lang;
      setHistory(prev => [...prev, { word: currentWord, undo }].slice(-100));
      advanceTour();
    }
  };

  const handlePrev = () => {
    if (!previousAction || actionLocked.current) return;
    if (!isTourComplete && currentWord && !transition.beginAction()) return;
    if (isTourComplete || !currentWord) transition.cancel();
    manualAuditAbortRef.current?.abort();
    setIsAuditingWord(false);
    setAuditError(null);
    actionLocked.current = true;
    const wordKey = getWordKey(previousAction.word);

    if (previousAction.undo) undoWordKnowledge(wordKey, previousAction.undo);
    InteractionManager.runAfterInteractions(() => {
      recordTripleCardShow(wordKey);
    });

    setSessionCount(previousIndex);
    setHistory(prev => prev.slice(0, previousIndex));

    const latestWord = useStore.getState().words.find(word => getWordKey(word) === wordKey);
    setCurrentWord(latestWord ?? null);
    setPronunciationExplanation(null);
  };

  const runManualAudit = async () => {
    if (!currentWord || isAuditingWord) return;
    manualAuditAbortRef.current?.abort();
    const controller = new AbortController();
    manualAuditAbortRef.current = controller;
    setIsAuditingWord(true);
    setAuditError(null);

    try {
      await auditWordManually(currentWord, activeLanguages, controller.signal);
    } catch (err) {
      if (!controller.signal.aborted) {
        const message = err instanceof Error ? err.message : 'Не удалось проверить слово.';
        setAuditError(message);
      }
    } finally {
      if (!controller.signal.aborted) {
        setIsAuditingWord(false);
      }
    }
  };

  const handleAuditButtonPress = () => {
    if (isAuditingWord) return;
    const aiStatus = currentProgress?.ai_verification?.status;
    if (aiStatus === 'flagged') {
      setEditingWord(currentWord);
      setIsModalVisible(true);
      return;
    }
    if (aiStatus === 'verified') {
      Alert.alert(
        'Слово проверено',
        'ИИ проверил написание и перевод — ошибок не обнаружено.\n\nЗапустить проверку повторно?',
        [
          { text: 'Отмена', style: 'cancel' },
          { text: 'Проверить снова', onPress: () => void runManualAudit() },
        ]
      );
      return;
    }
    void runManualAudit();
  };

  const resetCardPosition = transition.reset;
  const handleSwipe = transition.animate;

  // Only the visible word screen audits words. The trainer owns sentence top-ups.
  useEffect(() => {
    if (!isFocused || isTourComplete) return;
    const timer = setTimeout(() => {
      void auditNextWordInBackground();
    }, 1500);
    return () => clearTimeout(timer);
  }, [isFocused, currentWord?.eng, currentWord?.word, sessionCount, activeLanguages.length, isTourComplete]);

  const topPadding = Math.max(insets.top, Platform.OS === 'android' ? 24 : 16);

  const isFavorite = currentProgress?.is_favorite ?? currentWord?.is_favorite ?? false;
  const knowledgeStats = {
    ...readWordStats(currentWord?.knowledge_stats),
    ...(currentProgress?.knowledge_stats || {}),
  } as Record<string, boolean>;
  const showStats = {
    ...readWordStats(currentWord?.show_stats),
    ...(currentProgress?.show_stats || {}),
  } as Record<string, number>;
  const totalShows = currentProgress?.count ?? currentWord?.count ?? 0;
  const lastShown = currentProgress?.last_shown ?? currentWord?.last_shown;

  callbacks.current.handleSwipe = handleSwipe;
  callbacks.current.resetCardPosition = resetCardPosition;
  callbacks.current.canDrag = transition.canDrag;

  const cachedTranslationsKey = currentWord
    ? activeLanguages.map(lang => getWordTranslation(currentWord, lang)).join('\u0000')
    : '';
  const cachedMatchesByLang = useMemo(() => {
    if (!currentWord) return {} as Record<string, ReturnType<typeof findCachedSentencesForWord>>;
    const result: Record<string, ReturnType<typeof findCachedSentencesForWord>> = {};
    for (const lang of activeLanguages) {
      const translation = getWordTranslation(currentWord, lang);
      result[lang] = translation ? findCachedSentencesForWord(generatedSentences, lang, translation) : [];
    }
    return result;
  }, [generatedSentences, cachedTranslationsKey, activeLanguages]);

  const previousWordButton = previousAction ? (
    <TouchableOpacity
      testID="word-undo"
      style={styles.undoButton}
      onPress={handlePrev}
      accessibilityRole="button"
    >
      <Text style={styles.undoButtonText}>
        {previousAction.undo ? '↶ Отменить «Выучено»' : '← Предыдущее слово'}
      </Text>
    </TouchableOpacity>
  ) : null;

  if (activeLanguages.length === 0) {
    return (
      <View style={[styles.centerContainer, { paddingTop: topPadding }]}>
        <Text style={styles.info}>Пожалуйста, выберите активные языки в Настройках.</Text>
      </View>
    );
  }

  if (isTourComplete) {
    const learnedInTour = history.filter(item => Boolean(item.undo)).length;
    const unlearnedInTour = Math.max(0, sessionCount - learnedInTour);
    const totalLearned = calculateFullyLearned(useStore.getState().words, activeLanguages);

    return (
      <View style={[styles.centerContainer, { paddingTop: topPadding }]} testID="word-tour-complete">
        <View style={[styles.topHeader, { width: '100%', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }]}>
          <View>
            <Text style={styles.headerTitle}>Слова</Text>
          </View>
          <View style={styles.headerRight}>
            <TouchableOpacity
              testID="words-favorite-toggle"
              style={[styles.favoriteToggleBtn, wordsFavoritesOnly && styles.favoriteToggleBtnActive]}
              onPress={() => setWordsFavoritesOnly(!wordsFavoritesOnly)}
              accessibilityRole="button"
            >
              <Text style={[styles.favoriteToggleText, wordsFavoritesOnly && styles.favoriteToggleTextActive]}>
                {wordsFavoritesOnly ? '★ Избранные' : '☆ Все слова'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.dictionaryBtn} accessibilityLabel="Открыть словарь" accessibilityRole="button"
              onPress={() => navigation.navigate('Dictionary')}
            >
              <PapandaIcon name="read" size={24} />
            </TouchableOpacity>
          </View>
        </View>
        <Text style={styles.headerTitle}>Тур завершён</Text>
        <View style={styles.tourSummaryContainer}>
          <Text style={styles.info}>Пройдено карточек: {sessionCount}</Text>
          <Text style={[styles.info, styles.tourLearnedInfo]}>
            Выучено за тур: <Text style={styles.tourLearnedCount}>{learnedInTour}</Text>
          </Text>
          {unlearnedInTour > 0 ? (
            <Text style={styles.tourUnlearnedInfo}>Не выучено: {unlearnedInTour}</Text>
          ) : null}
          <Text style={styles.tourTotalInfo}>Всего выучено: {totalLearned}</Text>
        </View>
        {previousWordButton}
        <TouchableOpacity style={[styles.button, styles.btnKnown, styles.tourStartButton]} onPress={startNewTour} accessibilityRole="button">
          <Text style={styles.buttonText}>Следующий тур</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (!currentWord) {
    return (
      <View style={[styles.centerContainer, { paddingTop: topPadding }]}>
        <View style={[styles.topHeader, { width: '100%', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }]}>
          <View>
            <Text style={styles.headerTitle}>Слова</Text>
          </View>
          <View style={styles.headerRight}>
            <TouchableOpacity
              testID="words-favorite-toggle"
              style={[styles.favoriteToggleBtn, wordsFavoritesOnly && styles.favoriteToggleBtnActive]}
              onPress={() => setWordsFavoritesOnly(!wordsFavoritesOnly)}
              accessibilityRole="button"
            >
              <Text style={[styles.favoriteToggleText, wordsFavoritesOnly && styles.favoriteToggleTextActive]}>
                {wordsFavoritesOnly ? '★ Избранные' : '☆ Все слова'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.dictionaryBtn} accessibilityLabel="Открыть словарь" accessibilityRole="button"
              onPress={() => navigation.navigate('Dictionary')}
            >
              <PapandaIcon name="read" size={24} />
            </TouchableOpacity>
          </View>
        </View>
        <Text style={styles.info}>
          {wordsFavoritesOnly
            ? 'В избранном пока нет доступных слов.\nОтметьте слова звёздочкой ☆ в словаре или переключите на «Все слова».'
            : 'Нет доступных слов для выбранной комбинации языков!'}
        </Text>
        {previousWordButton}
        <TouchableOpacity style={[styles.button, styles.btnKnown, styles.tourStartButton]} onPress={startNewTour} accessibilityRole="button">
          <Text style={styles.buttonText}>Проверить снова</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      {...panResponder.panHandlers}
    >
      <ScrollView testID="words-scroll" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={[styles.innerWrapper, { paddingTop: topPadding }]}>
        {/* Header with comfortable breathing space */}
        <View style={[styles.topHeader, { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }]}>
          <View>
            <Text style={styles.headerTitle}>Слова</Text>
            <Text testID="word-tour-progress" style={styles.sessionCountText}>Пройдено: {sessionCount} / {tourKeys.current?.length ?? wordTourSize}</Text>
          </View>
          <View style={styles.headerRight}>
            <TouchableOpacity
              testID="words-favorite-toggle"
              style={[styles.favoriteToggleBtn, wordsFavoritesOnly && styles.favoriteToggleBtnActive]}
              onPress={() => setWordsFavoritesOnly(!wordsFavoritesOnly)}
              accessibilityRole="button"
              accessibilityLabel={wordsFavoritesOnly ? 'Показывать все слова' : 'Показывать только избранные'}
            >
              <Text style={[styles.favoriteToggleText, wordsFavoritesOnly && styles.favoriteToggleTextActive]}>
                {wordsFavoritesOnly ? '★ Избранные' : '☆ Все слова'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.dictionaryBtn} accessibilityLabel="Открыть словарь" accessibilityRole="button"
              onPress={() => navigation.navigate('Dictionary')}
            >
              <PapandaIcon name="read" size={24} />
            </TouchableOpacity>
          </View>
        </View>

        {/* Main Card */}
        <Animated.View
          testID="word-study-card"
          style={[
            styles.card,
            { transform: [{ translateX: cardTranslateX }], opacity: transition.opacity },
          ]}
        >
          <View style={styles.cardActions}>
            <View
              testID="word-show-count"
              accessibilityLabel={`Показов слова: ${totalShows}`}
              style={styles.showCount}
            >
              <PapandaIcon name="eye" size={16} color={papanda.color.textSecondary} />
              <Text style={styles.metaText}>{totalShows}</Text>
            </View>
            <TouchableOpacity
              accessibilityRole="button" accessibilityLabel="Изменить отметку избранного" style={styles.favCardBtn}
              accessibilityState={{ selected: isFavorite }}
              onPress={() => {
                const wordKey = currentWord.eng || currentWord.word || '';
                toggleWordFavorite(wordKey);
              }}
            >
              <PapandaIcon name="star" color={isFavorite ? papanda.color.accentHover : papanda.color.textSecondary} />
              {isFavorite && <View style={styles.favoriteMark}><Text style={styles.favoriteMarkText}>✓</Text></View>}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.statsCardBtn}
              accessibilityRole="button" accessibilityLabel="Статистика слова"
              onPress={() => setIsStatsVisible(true)}
            >
              <PapandaIcon name="chart" size={16} />
              <Text style={styles.statsCardBtnText}>Статистика</Text>
            </TouchableOpacity>

            <TouchableOpacity
              testID="word-request-audit"
              style={[
                styles.statsCardBtn,
                currentProgress?.ai_verification?.status === 'verified' && styles.auditCardBtnVerified,
                currentProgress?.ai_verification?.status === 'flagged' && styles.auditCardBtnFlagged,
              ]}
              accessibilityRole="button"
              accessibilityLabel={
                currentProgress?.ai_verification?.status === 'verified'
                  ? 'Слово проверено ИИ: ошибок не найдено'
                  : currentProgress?.ai_verification?.status === 'flagged'
                  ? 'Обнаружена возможная неточность перевода'
                  : 'Запросить проверку написания и перевода'
              }
              disabled={isAuditingWord}
              onPress={handleAuditButtonPress}
            >
              {isAuditingWord ? (
                <ActivityIndicator size="small" color={papanda.color.accentText} />
              ) : (
                <PapandaIcon
                  name={currentProgress?.ai_verification?.status === 'flagged' ? 'warning' : 'verify'}
                  size={16}
                  color={
                    currentProgress?.ai_verification?.status === 'verified'
                      ? '#059669'
                      : currentProgress?.ai_verification?.status === 'flagged'
                      ? papanda.color.errorText
                      : papanda.color.textSecondary
                  }
                />
              )}
              <Text
                style={[
                  styles.statsCardBtnText,
                  currentProgress?.ai_verification?.status === 'verified' && styles.auditCardBtnTextVerified,
                  currentProgress?.ai_verification?.status === 'flagged' && styles.auditCardBtnTextFlagged,
                ]}
              >
                {isAuditingWord
                  ? 'Проверка...'
                  : currentProgress?.ai_verification?.status === 'verified'
                  ? 'Проверено'
                  : currentProgress?.ai_verification?.status === 'flagged'
                  ? 'Неточность'
                  : 'Проверить'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              accessibilityRole="button" accessibilityLabel="Редактировать слово" style={styles.editCardBtn}
              onPress={() => {
                setEditingWord(currentWord);
                setIsModalVisible(true);
              }}
            >
              <PapandaIcon name="edit" />
            </TouchableOpacity>
          </View>

          <Text style={styles.nativeWord}>{currentWord.ru}</Text>

          {isAuditingWord && (
            <View style={styles.aiCheckingBanner} testID="word-audit-loading">
              <ActivityIndicator size="small" color={papanda.color.accentText} />
              <Text style={styles.aiCheckingText}>ИИ проверяет написание и перевод...</Text>
            </View>
          )}

          {Boolean(auditError) && !isAuditingWord && (
            <View style={styles.aiErrorBanner} testID="word-audit-error">
              <PapandaIcon name="warning" color={papanda.color.errorText} size={16} />
              <View style={{ flex: 1 }}>
                <Text style={styles.aiErrorText}>{auditError}</Text>
              </View>
              <TouchableOpacity onPress={() => void runManualAudit()}>
                <Text style={styles.aiRetryText}>Повторить</Text>
              </TouchableOpacity>
            </View>
          )}

          {currentProgress?.ai_verification?.status === 'verified' && !isAuditingWord && (
            <View style={styles.aiVerifiedBanner} testID="word-audit-verified">
              <PapandaIcon name="verify" color="#059669" size={16} />
              <Text style={styles.aiVerifiedText}>Проверено ИИ: написание и перевод точны</Text>
            </View>
          )}

          {currentProgress?.ai_verification?.status === 'flagged' && !isAuditingWord && (
            <TouchableOpacity
              style={styles.aiWarningBanner}
              activeOpacity={0.8}
              onPress={() => {
                setEditingWord(currentWord);
                setIsModalVisible(true);
              }}
            >
              <PapandaIcon name="warning" color={papanda.color.errorText} />
              <View style={{ flex: 1 }}>
                <Text style={styles.aiWarningTitle}>Возможна неточность перевода (ИИ)</Text>
                {currentProgress.ai_verification.issues?.map((iss, i) => (
                  <Text key={i} style={styles.aiWarningIssue}>
                    • {iss.lang.toUpperCase()}: {iss.issue} {iss.suggestion ? `(совет: ${iss.suggestion})` : ''}
                  </Text>
                ))}
              </View>
              <PapandaIcon name="edit" size={16} />
            </TouchableOpacity>
          )}

          <View style={styles.divider} />

          <View style={styles.langsContainer}>
            {activeLanguages.map(lang => {
              const translation = getWordTranslation(currentWord, lang);
              const langFlag = LANGUAGES.find(l => l.code === lang)?.flag || '';
              const cachedMatches = cachedMatchesByLang[lang] || [];
              const composeSentence = () => {
                if (!transition.beginAction()) return;
                setTargetSentenceInfo({ langCode: lang, highlightWord: translation });
                navigation.navigate('Sentence Trainer');
              };
              const openCachedSentence = (sentenceId: string) => {
                if (!transition.beginAction()) return;
                setTargetSentenceInfo({ langCode: lang, sentenceId });
                navigation.navigate('Sentence Trainer');
              };

              return (
                <View key={lang} style={styles.langBlock}>
                  <View style={styles.langContent}>
                    <View style={styles.sideColumn}>
                      <View style={styles.sideBadge}>
                        <Text style={styles.sideFlag}>{langFlag}</Text>
                        <Text style={styles.sideLangCode}>{lang.toUpperCase()}</Text>
                      </View>
                      {translation ? (
                        <FrequencyBadge
                          word={currentWord}
                          langCode={lang}
                          displayText={translation}
                          variant="pill"
                        />
                      ) : null}
                    </View>

                    <TouchableOpacity
                      testID={`word-sentence-${lang}`}
                      accessibilityRole="button"
                      accessibilityLabel={`Предложение со словом ${translation}`}
                      style={styles.translationButton}
                      activeOpacity={translation ? 0.6 : 1}
                      disabled={!translation}
                      onPress={composeSentence}
                    >
                      <Text style={styles.langTranslation}>{translation || '—'}</Text>
                    </TouchableOpacity>
                  </View>

                  {translation && (
                    <View style={styles.langActions}>
                      <TouchableOpacity
                        testID={`word-compose-${lang}`}
                        accessibilityRole="button"
                        accessibilityLabel={`Составить предложение со словом ${translation}`}
                        style={styles.langActionBtn}
                        activeOpacity={0.7}
                        onPress={composeSentence}
                      >
                        <PapandaIcon name="language" />
                      </TouchableOpacity>

                      <TouchableOpacity
                        accessibilityLabel="Разбор произношения"
                        accessibilityRole="button"
                        style={styles.langActionBtn}
                        activeOpacity={0.7}
                        onPress={() => handlePronunciation(translation, lang, currentWord?.ru || currentWord?.meaning || '')}
                      >
                        <PapandaIcon name="microphone" />
                      </TouchableOpacity>
                    </View>
                  )}

                  {cachedMatches.length > 0 && (
                    <View testID={`word-cached-sentences-${lang}`} style={styles.cachedSentencesContainer}>
                      <Text style={styles.cachedSentencesHeader}>
                        {cachedMatches.length > 1
                          ? `В кэше (${cachedMatches.length}):`
                          : 'В кэше:'}
                      </Text>
                      {cachedMatches.slice(0, 2).map(sentence => (
                        <TouchableOpacity
                          key={sentence.id}
                          style={styles.cachedSentenceItem}
                          activeOpacity={0.7}
                          accessibilityRole="button"
                          accessibilityLabel={`Открыть предложение из кэша: ${sentence.sentence}`}
                          onPress={() => openCachedSentence(sentence.id)}
                        >
                          <Text style={styles.cachedSentenceText} numberOfLines={2}>
                            {sentence.sentence}
                          </Text>
                        </TouchableOpacity>
                      ))}
                      {cachedMatches.length > 2 && (
                        <Text style={styles.cachedSentencesMore}>
                          + ещё {cachedMatches.length - 2}
                        </Text>
                      )}
                    </View>
                  )}
                </View>
              );
            })}
          </View>

        </Animated.View>

        {/* Bottom Actions */}
        <View style={styles.controls}>
          <TouchableOpacity
            testID="word-mark-learned"
            accessibilityRole="button"
            accessibilityLabel="Выучено"
            accessibilityHint="Отметить переводы как выученные и перейти к следующему слову"
            style={styles.learnedButton}
            activeOpacity={0.7}
            onPress={handleMarkLearned}
          >
            <PapandaIcon name="check" size={24} color={papanda.color.textBody} />
          </TouchableOpacity>
        </View>
        {previousWordButton}
      </ScrollView>

      <EditWordModal
        visible={isModalVisible}
        onClose={() => setIsModalVisible(false)}
        wordToEdit={editingWord}
      />

      <Modal
        visible={isStatsVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setIsStatsVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.statsModalCard}>
            <Text style={styles.statsModalTitle}>Статистика слова</Text>
            <Text style={styles.statsModalWord}>{currentWord.ru}</Text>

            <View style={styles.statsSummaryRow}>
              <View style={styles.statsSummaryItem}>
                <Text style={styles.statsSummaryValue}>{totalShows}</Text>
                <Text style={styles.statsSummaryLabel}>показов</Text>
              </View>
              <View style={styles.statsSummaryDivider} />
              <View style={styles.statsSummaryItem}>
                <Text style={styles.statsSummaryValue}>{lastShown ? new Date(lastShown).toLocaleDateString('ru-RU') : '—'}</Text>
                <Text style={styles.statsSummaryLabel}>последний показ</Text>
              </View>
            </View>

            <Text style={styles.statsLanguagesTitle}>Активные языки</Text>
            <View style={styles.statsLanguagesList}>
              {activeLanguages.map(lang => {
                const language = LANGUAGES.find(item => item.code === lang);
                const learned = knowledgeStats[lang] === true;

                return (
                  <View key={lang} style={styles.statsLanguageRow}>
                    <Text style={styles.statsLanguageName}>{language?.flag} {language?.label || lang.toUpperCase()}</Text>
                    <Text style={[styles.statsLanguageStatus, learned ? styles.statsLanguageStatusLearned : styles.statsLanguageStatusPending]}>
                      {learned ? '✓ Выучено' : '○ В процессе'} · {showStats[lang] || 0} пок.
                    </Text>
                  </View>
                );
              })}
            </View>

            <TouchableOpacity style={styles.statsCloseBtn} onPress={() => setIsStatsVisible(false)}>
              <Text style={styles.statsCloseBtnText}>Закрыть</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
      <PronunciationModal
        visible={isPronunciationModalVisible}
        onClose={() => setIsPronunciationModalVisible(false)}
        loading={isPronunciationLoading}
        explanation={pronunciationExplanation}
        mode={pronunciationMode}
        onModeChange={changePronunciationMode}
        error={pronunciationError}
        onRetry={retryPronunciation}
      />

    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: papanda.color.canvas,
  },
  innerWrapper: {
    flexGrow: 1,
    width: '100%',
    maxWidth: papanda.learningColumnWidth,
    alignSelf: 'center',
    paddingHorizontal: 16,
    paddingBottom: 24,
    gap: 16,
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
    backgroundColor: papanda.color.canvas,
  },
  tourStartButton: {
    flex: 0,
    paddingHorizontal: 24,
    marginTop: 16,
  },
  topHeader: {
    alignItems: 'center',
    paddingVertical: 8,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  favoriteToggleBtn: {
    backgroundColor: papanda.color.surface,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: papanda.color.borderSubtle,
  },
  favoriteToggleBtnActive: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  favoriteToggleText: {
    fontSize: 12,
    lineHeight: 16,
    color: papanda.color.textSecondary,
    fontWeight: '600',
  },
  favoriteToggleTextActive: {
    color: papanda.color.accentHover,
    fontWeight: '600',
  },
  headerTitle: {
    fontSize: 22,
    lineHeight: 30,
    fontWeight: '600',
    color: papanda.color.text,
  },
  sessionCountText: {
    fontSize: 14,
    color: papanda.color.textSecondary,
    marginTop: 4,
  },
  info: {
    fontSize: 16,
    color: papanda.color.textBody,
    textAlign: 'center',
    maxWidth: papanda.learningColumnWidth,
    lineHeight: 24,
  },
  tourSummaryContainer: {
    marginVertical: 12,
    alignItems: 'center',
  },
  tourLearnedInfo: {
    marginTop: 4,
  },
  tourLearnedCount: {
    fontWeight: '700',
    color: '#059669',
  },
  tourUnlearnedInfo: {
    fontSize: 14,
    color: papanda.color.textSecondary,
    textAlign: 'center',
    marginTop: 2,
  },
  tourTotalInfo: {
    fontSize: 14,
    color: papanda.color.textSecondary,
    textAlign: 'center',
    marginTop: 8,
  },
  card: {
    backgroundColor: papanda.color.surface,
    padding: 16,
    borderRadius: papanda.radius.surface,
    borderWidth: 1,
    borderColor: papanda.color.borderSubtle,
    position: 'relative',
  },
  cardActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 4,
    rowGap: 8,
    marginBottom: 2,
  },
  editCardBtn: {
    minWidth: 44, minHeight: 44,
    alignItems: 'center', justifyContent: 'center',
    borderRadius: papanda.radius.control,
  },
  favCardBtn: {
    minWidth: 44, minHeight: 44,
    alignItems: 'center', justifyContent: 'center',
    borderRadius: papanda.radius.control,
  },
  favoriteMark: { position: 'absolute', right: 2, bottom: 4, backgroundColor: papanda.color.surface, borderRadius: 4 },
  favoriteMarkText: { fontSize: 12, lineHeight: 14, color: papanda.color.accentText },
  statsCardBtn: {
    flexDirection: 'row', gap: 4,
    alignItems: 'center', justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: 8,
    borderRadius: papanda.radius.control,
  },
  statsCardBtnText: {
    color: papanda.color.accentText,
    fontSize: 12,
    fontWeight: '600',
  },
  nativeWord: {
    fontSize: 24,
    lineHeight: 32,
    fontWeight: '600',
    textAlign: 'center',
    color: papanda.color.text,
    marginVertical: 12,
  },
  showCount: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    marginRight: 'auto',
    flexShrink: 0,
    minWidth: 40,
  },
  metaText: { fontSize: 12, color: papanda.color.textSecondary },
  langContent: {
    flexDirection: 'row',
    alignItems: 'center',
    flexGrow: 1,
    maxWidth: '100%',
    columnGap: 8,
  },
  translationButton: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    minHeight: 44,
    justifyContent: 'center',
  },
  langActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    marginStart: 'auto',
  },
  langActionBtn: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: papanda.radius.control,
  },
  pronunciationBtn: {
    minWidth: 40,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: papanda.radius.control,
  },
  divider: {
    height: 1,
    backgroundColor: papanda.color.borderSubtle,
    marginVertical: 12,
  },
  langsContainer: {
    flexDirection: 'column',
    gap: 8,
  },
  langBlock: {
    backgroundColor: papanda.color.surface,
    minHeight: 64,
    paddingVertical: 8,
    paddingHorizontal: 4,
    borderRadius: papanda.radius.control,
    borderWidth: 1,
    borderColor: '#E9ECEF',
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 4,
    alignItems: 'center',
    position: 'relative',
  },
  cachedSentencesContainer: {
    width: '100%',
    marginTop: 6,
    paddingTop: 6,
    paddingHorizontal: 8,
    borderTopWidth: 1,
    borderTopColor: papanda.color.borderSubtle,
    gap: 4,
  },
  cachedSentencesHeader: {
    fontSize: 11,
    fontWeight: '600',
    color: papanda.color.textSecondary,
  },
  cachedSentenceItem: {
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: papanda.radius.small,
    backgroundColor: papanda.color.surfaceSubtle,
  },
  cachedSentenceText: {
    fontSize: 14,
    lineHeight: 20,
    color: papanda.color.textBody,
  },
  cachedSentencesMore: {
    fontSize: 12,
    color: papanda.color.textSecondary,
    paddingHorizontal: 4,
  },
  aiWarningBanner: {
    minHeight: 44,
    backgroundColor: '#FEF3C7',
    borderColor: '#F59E0B',
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  aiWarningTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#92400E',
    marginBottom: 2,
  },
  aiWarningIssue: {
    fontSize: 14,
    color: '#78350F',
    marginTop: 1,
  },
  auditCardBtnVerified: {
    backgroundColor: '#ECFDF5',
  },
  auditCardBtnFlagged: {
    backgroundColor: '#FEF3C7',
  },
  auditCardBtnTextVerified: {
    color: '#059669',
    fontWeight: '700',
  },
  auditCardBtnTextFlagged: {
    color: '#B45309',
    fontWeight: '700',
  },
  aiVerifiedBanner: {
    minHeight: 40,
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  aiVerifiedText: {
    fontSize: 13,
    color: '#065F46',
    fontWeight: '600',
    flex: 1,
  },
  aiCheckingBanner: {
    minHeight: 40,
    backgroundColor: '#F8FAFC',
    borderColor: '#E2E8F0',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  aiCheckingText: {
    fontSize: 13,
    color: papanda.color.textSecondary,
    flex: 1,
  },
  aiErrorBanner: {
    minHeight: 40,
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  aiErrorText: {
    fontSize: 13,
    color: '#991B1B',
    flex: 1,
  },
  aiRetryText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#B91C1C',
    textDecorationLine: 'underline',
  },
  sideColumn: {
    alignItems: 'center',
    gap: 3,
  },
  sideBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: papanda.color.surfaceSubtle,
    minWidth: 46,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: papanda.radius.small,
  },
  freqPill: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 6,
    backgroundColor: '#F1F5F9',
  },
  freqPillCore: {
    backgroundColor: '#ECFDF5',
  },
  freqPillCommon: {
    backgroundColor: '#EFF6FF',
  },
  freqPillRare: {
    backgroundColor: '#F8FAFC',
  },
  freqPillText: {
    fontSize: 10,
    fontWeight: '600',
    color: '#64748B',
  },
  freqPillTextCore: {
    color: '#059669',
  },
  freqPillTextCommon: {
    color: '#2563EB',
  },
  sideFlag: {
    fontSize: 12,
  },
  sideLangCode: {
    fontSize: 12,
    fontWeight: '700',
    color: '#64748B',
  },

  langTranslation: {
    fontSize: 22,
    lineHeight: 30,
    color: papanda.color.text,
    fontWeight: '600',
    textAlign: 'left',
  },
  assocHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap', gap: 8,
    marginBottom: 8,
  },
  assocTitle: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  assocLabel: {
    fontSize: 14,
    fontWeight: '500',
    color: papanda.color.textBody,
  },
  assocSavedBadge: {
    fontSize: 12,
    fontWeight: '500',
    color: papanda.color.successText,
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  input: {
    borderWidth: 1,
    borderColor: papanda.color.border,
    borderRadius: papanda.radius.control,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 80,
    textAlignVertical: 'top',
    fontSize: 16,
    lineHeight: 24,
    backgroundColor: papanda.color.surface,
    color: papanda.color.text,
  },
  inputWithContent: {
    backgroundColor: papanda.color.surface,
    borderColor: papanda.color.border,
  },
  inputFocused: { borderColor: papanda.focus.color, borderWidth: 2, paddingHorizontal: 11, paddingVertical: 7 },
  controls: {
    flexDirection: 'row',
    justifyContent: 'center',
    marginTop: 8,
  },
  learnedButton: {
    width: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: papanda.radius.control,
  },
  undoButton: {
    minHeight: 44,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  undoButtonText: {
    color: '#475569',
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
  },
  button: {
    flex: 1,
    paddingVertical: 15,
    minHeight: papanda.control.minHeightPx,
    borderRadius: papanda.radius.control,
    alignItems: 'center',
  },
  dictionaryBtn: {
    minWidth: 44, minHeight: 44,
    alignItems: 'center', justifyContent: 'center',
    padding: 8,
    backgroundColor: 'rgba(255,255,255,0.8)',
    borderRadius: papanda.radius.control,
  },
  btnPrev: {
    backgroundColor: '#94A3B8'
  },
  btnNext: {
    backgroundColor: '#64748B'
  },
  btnKnown: {
    backgroundColor: papanda.color.accent,
  },
  buttonText: {
    color: papanda.color.onAccent,
    fontSize: 16,
    fontWeight: '600',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  statsModalCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: '#FFF',
    borderRadius: 12,
    padding: 16,
  },
  statsModalTitle: {
    fontSize: 18,
    fontWeight: '500',
    color: papanda.color.text,
    textAlign: 'center',
  },
  statsModalWord: {
    fontSize: 24,
    fontWeight: 'bold',
    color: papanda.color.accentText,
    textAlign: 'center',
    marginTop: 6,
    marginBottom: 18,
  },
  statsSummaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    paddingVertical: 12,
    marginBottom: 20,
  },
  statsSummaryItem: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 8,
  },
  statsSummaryValue: {
    color: '#1E293B',
    fontSize: 17,
    fontWeight: 'bold',
    textAlign: 'center',
  },
  statsSummaryLabel: {
    color: '#64748B',
    fontSize: 13,
    lineHeight: 19,
    marginTop: 3,
    textAlign: 'center',
  },
  statsSummaryDivider: {
    width: 1,
    height: 38,
    backgroundColor: '#E2E8F0',
  },
  statsLanguagesTitle: {
    color: '#475569',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 8,
  },
  statsLanguagesList: {
    gap: 8,
  },
  statsLanguageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  statsLanguageName: {
    flexShrink: 1,
    color: '#334155',
    fontSize: 13,
    fontWeight: '600',
  },
  statsLanguageStatus: {
    fontSize: 12,
    fontWeight: '700',
  },
  statsLanguageStatusLearned: {
    color: '#16A34A',
  },
  statsLanguageStatusPending: {
    color: '#64748B',
  },
  statsCloseBtn: {
    backgroundColor: papanda.color.accent,
    borderRadius: papanda.radius.control,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 20,
  },
  statsCloseBtnText: {
    color: papanda.color.onAccent,
    fontSize: 16,
    fontWeight: 'bold',
  },
});

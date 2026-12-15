import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackNavigationProp, NativeStackScreenProps } from '@react-navigation/native-stack';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { MainTabParamList, RootStackParamList } from '../navigation/types';
import type { Sentence } from '../models/types';
import { useStore } from '../store/useStore';
import { useReadingStore } from '../store/readingStore';
import { readingBookmarkId } from '../store/readingProgress';
import { useStudyTask } from '../hooks/useStudyTask';
import { aiUnavailableMessage, getAiAvailability, isGeminiConfigured } from '../services/geminiClient';
import { useAiHubTokenVersion } from '../services/aiHubCredentials';
import { explainSentenceWithAI } from '../services/aiService';
import { sentenceFingerprint } from '../utils/sentenceValidation';
import {
  annotateCorpusLines,
  corpusAnalysisKey,
  corpusExplanationKey,
  fetchKazakhCorpusPassage,
  getOfflineCorpusPassage,
  readCorpusAnalysisCache,
  readCorpusExplanationCache,
  readCorpusOffset,
  verifyCorpusPassage,
  writeCorpusAnalysisCache,
  writeCorpusExplanationCache,
  writeCorpusOffset,
  type CorpusLine,
  type CorpusPassage,
  type CorpusPassageCheck,
} from '../services/kazakhCorpusService';
import SentenceExplanation from '../components/SentenceExplanation';
import SentenceDiscussion from '../components/SentenceDiscussion';
import { StudyButton, studyStyles as s } from '../components/StudyUI';
import { ACCENT, ACCENT_DARK, ACCENT_LIGHT, UI } from '../constants/theme';

const markdownStyles = {
  body: { fontSize: 15, lineHeight: 23, color: '#1E293B' },
  heading1: { fontSize: 18, fontWeight: '700' as const, color: '#0F172A', marginTop: 10, marginBottom: 6 },
  heading2: { fontSize: 16, fontWeight: '700' as const, color: '#0F172A', marginTop: 10, marginBottom: 4 },
  heading3: { fontSize: 15, fontWeight: '700' as const, color: '#1E293B', marginTop: 8, marginBottom: 4 },
  strong: { fontWeight: '700' as const, color: '#0F172A' },
  bullet_list: { marginVertical: 4 },
  list_item: { marginVertical: 2 },
};

const SOURCE_NOTICE: Record<Exclude<CorpusPassageCheck, 'same'>, string> = {
  changed: 'Текст в источнике изменился. Показан сохранённый фрагмент, без подмены.',
  missing: 'Источник больше не содержит эту строку. Показан сохранённый фрагмент, без подмены.',
  unavailable: 'Источник сейчас недоступен. Показан сохранённый фрагмент.',
};

type ReadingProps = NativeStackScreenProps<RootStackParamList, 'KazakhReading'>
  | BottomTabScreenProps<MainTabParamList, 'Reading'>;

const lineIndex = (passage: CorpusPassage, rowIndex?: number) =>
  Math.max(0, rowIndex === undefined ? 0 : passage.lines.findIndex(line => line.rowIndex === rowIndex));

/**
 * UI-01E1 «Читать»: the text first, translation on request, a chosen line opens the real
 * trainer (ReadingStudy). Free reading keeps its exact place across Back, tabs and restarts;
 * a passage opened from a word context leaves the reader's own place alone.
 */
export default function KazakhReadingScreen({ route }: ReadingProps) {
  useAiHubTokenVersion();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const storedSentences = useStore(state => state.sentences);
  const studiedSentences = useStore(state => state.studiedSentences);
  const addGeneratedSentences = useStore(state => state.addGeneratedSentences);
  const bookmarks = useReadingStore(state => state.bookmarks);
  const rememberPlace = useReadingStore(state => state.rememberPlace);
  const toggleBookmark = useReadingStore(state => state.toggleBookmark);
  const removeBookmark = useReadingStore(state => state.removeBookmark);
  const scroll = useRef<ScrollView>(null);

  const requested = route.params;
  const free = !requested;
  const inStack = route.name === 'KazakhReading';
  // Read once: later writes are this screen's own.
  const [initialPlace] = useState(() => (free ? useReadingStore.getState().lastPlace : undefined));
  const [passage, setPassage] = useState<CorpusPassage>(() =>
    requested?.passage ?? initialPlace?.passage ?? getOfflineCorpusPassage(0));
  const [selectedIndex, setSelectedIndex] = useState(() =>
    requested ? lineIndex(requested.passage, requested.rowIndex) : initialPlace ? lineIndex(initialPlace.passage, initialPlace.rowIndex) : 0);
  const [showTranslation, setShowTranslation] = useState(initialPlace?.showTranslation ?? false);
  const [sourceCheck, setSourceCheck] = useState<CorpusPassageCheck>();
  const [showBookmarks, setShowBookmarks] = useState(false);
  const [unknownAudit, setUnknownAudit] = useState(new Set<string>());
  const [analyzedBySentence, setAnalyzedBySentence] = useState<Record<string, Sentence>>({});
  const [explanationBySentence, setExplanationBySentence] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState('');

  const task = useStudyTask(passage.id);
  const abortFetchRef = useRef<AbortController | null>(null);
  const checkRef = useRef<AbortController | null>(null);
  const [loadingPassage, setLoadingPassage] = useState(false);
  const scrollY = useRef(initialPlace?.scrollY ?? 0);
  const pendingScroll = useRef<{ y: number } | { row: number } | null>(initialPlace ? { y: initialPlace.scrollY } : null);
  const lineLayouts = useRef<Record<number, number>>({});
  const linesTop = useRef(0);
  const scrollSave = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let mounted = true;
    void Promise.all([readCorpusAnalysisCache(), readCorpusExplanationCache()]).then(([analysis, explanations]) => {
      if (!mounted) return;
      setUnknownAudit(analysis.unknown);
      setAnalyzedBySentence(prev => ({ ...analysis.verified, ...prev }));
      if (Object.keys(explanations).length) setExplanationBySentence(prev => ({ ...explanations, ...prev }));
    });
    return () => {
      mounted = false;
      abortFetchRef.current?.abort();
      checkRef.current?.abort();
      if (scrollSave.current) clearTimeout(scrollSave.current);
    };
  }, []);

  /** The saved text stays on screen; the source is only asked whether it still holds it. */
  const checkSource = useCallback((target: CorpusPassage) => {
    checkRef.current?.abort();
    const controller = new AbortController();
    checkRef.current = controller;
    setSourceCheck(undefined);
    void verifyCorpusPassage(target, controller.signal).then(result => {
      if (!controller.signal.aborted) setSourceCheck(result);
    }).catch(() => {});
  }, []);

  const loadPassage = useCallback(async (offset?: number) => {
    abortFetchRef.current?.abort();
    checkRef.current?.abort();
    const controller = new AbortController();
    abortFetchRef.current = controller;
    setLoadingPassage(true);
    try {
      const next = await fetchKazakhCorpusPassage({ offset, signal: controller.signal });
      if (controller.signal.aborted) return;
      setPassage(next);
      setSourceCheck(undefined);
      if (!next.isOfflineFallback) void writeCorpusOffset(next.offset);
      setSelectedIndex(0);
      setShowTranslation(false);
      setNotice('');
      scrollY.current = 0;
      scroll.current?.scrollTo({ y: 0, animated: false });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return;
    } finally {
      if (abortFetchRef.current === controller) setLoadingPassage(false);
    }
  }, []);

  // A first visit starts where the corpus offset was left; a saved place is shown as saved.
  useEffect(() => {
    if (requested) return;
    if (initialPlace) {
      checkSource(initialPlace.passage);
      return;
    }
    let active = true;
    void readCorpusOffset().then(savedOffset => {
      if (active) void loadPassage(savedOffset ?? 0);
    });
    return () => { active = false; };
  }, [checkSource, initialPlace, loadPassage, requested]);

  const activeLine = passage.lines[Math.min(selectedIndex, Math.max(0, passage.lines.length - 1))];
  const passageKey = activeLine && corpusAnalysisKey(passage, activeLine);
  const activeSentence = activeLine ? analyzedBySentence[passageKey] : undefined;
  const evidence = { passageKey, syntaxLinks: activeSentence?.syntaxLinks };
  const summaryKey = activeLine && corpusExplanationKey(passage, activeLine, activeSentence);
  const activeExplanation = activeLine ? explanationBySentence[summaryKey] : undefined;
  const isBusy = loadingPassage || Boolean(task.phase);
  const aiAvailable = isGeminiConfigured();
  const bookmarkId = activeLine ? readingBookmarkId(passage, activeLine.rowIndex) : '';
  const isBookmarked = bookmarks.some(bookmark => bookmark.id === bookmarkId);
  const fullRussianText = useMemo(() => passage.lines.map(line => line.russian).join(' '), [passage.lines]);
  const corpusSource = activeLine && {
    kind: passage.origin ?? (passage.isOfflineFallback ? 'local' as const : 'dataset' as const),
    label: passage.sourceLabel, url: passage.sourceUrl, rowIndex: activeLine.rowIndex,
  };

  // Free reading remembers the exact place: passage, line, translation switch, scroll.
  useEffect(() => {
    if (!free || !activeLine) return;
    rememberPlace({ passage, rowIndex: activeLine.rowIndex, showTranslation, scrollY: scrollY.current });
  }, [free, passage, activeLine, showTranslation, rememberPlace]);

  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollY.current = event.nativeEvent.contentOffset.y;
    if (!free || !activeLine) return;
    if (scrollSave.current) clearTimeout(scrollSave.current);
    scrollSave.current = setTimeout(() => rememberPlace({
      passage, rowIndex: activeLine.rowIndex, showTranslation, scrollY: scrollY.current,
    }), 400);
  };

  const applyPendingScroll = () => {
    const target = pendingScroll.current;
    if (!target) return;
    if ('y' in target) {
      pendingScroll.current = null;
      scroll.current?.scrollTo({ y: target.y, animated: false });
      return;
    }
    const lineY = lineLayouts.current[target.row];
    if (lineY === undefined) return;
    pendingScroll.current = null;
    scroll.current?.scrollTo({ y: Math.max(0, linesTop.current + lineY - 24), animated: false });
  };

  const isSavedToTrainer = useMemo(() => !!activeSentence &&
    storedSentences.some(item => item.sentence === activeSentence.sentence && item.language === activeSentence.language),
  [activeSentence, storedSentences]);

  const openInTrainer = (sentence: Sentence) => {
    if (!corpusSource) return;
    navigation.navigate('ReadingStudy', { sentence: { ...sentence, corpusSource }, sourceLabel: passage.sourceLabel });
  };

  const runAnnotation = (lines: CorpusLine[], label: string, openLine?: CorpusLine) => {
    if (!aiAvailable || isBusy || !lines.length) return;
    const target = passage;
    void task.run(
      async (signal, phase) => {
        phase(label);
        return annotateCorpusLines(lines, useStore.getState().words, signal);
      },
      ({ sentences, errors }) => {
        if (!sentences.length) {
          task.setError(errors[0]
            ? `Не удалось разметить: ${errors[0]}. Текст и перевод остаются доступны.`
            : 'Не удалось разметить эти строки. Текст и перевод остаются доступны.');
          return;
        }
        // AUDIT can accept a subset, and two lines may have the same text.
        const accepted: Record<string, Sentence> = {};
        let opened: Sentence | undefined;
        for (const item of sentences) {
          const line = lines[Number(item.generationTaskId?.match(/^corpus-(\d+)$/u)?.[1]) - 1];
          if (line?.kazakh !== item.sentence) continue;
          accepted[corpusAnalysisKey(target, line)] = item;
          if (line === openLine) opened = item;
        }
        setAnalyzedBySentence(prev => {
          const next = { ...prev, ...accepted };
          void writeCorpusAnalysisCache(next);
          return next;
        });
        if (sentences.length < lines.length && errors[0]) {
          task.setError(`Размечено ${sentences.length} из ${lines.length}. ${errors[0]}`);
        }
        if (opened) openInTrainer(opened);
      },
    );
  };

  const handleAnalyse = () => {
    if (!activeLine) return;
    setNotice('');
    if (activeSentence) return openInTrainer(activeSentence);
    if (!aiAvailable) {
      setNotice('Для этой строки нет проверенного разбора, а ИИ не подключён. Текст и перевод доступны.');
      return;
    }
    runAnnotation([activeLine], 'Разбираем и проверяем выбранное предложение…', activeLine);
  };

  const handleExplainActive = () => {
    if (!activeLine || !aiAvailable || isBusy) return;
    void task.run(
      async (signal, phase) => {
        phase('Готовим диалектический разбор предложения…');
        return explainSentenceWithAI(activeLine.kazakh, 'Казахский',
          activeSentence?.literalTranslation || activeLine.russian, activeSentence?.words, signal, 'summary', evidence);
      },
      explanation => {
        setExplanationBySentence(prev => {
          const next = { ...prev, [summaryKey]: explanation };
          void writeCorpusExplanationCache(next);
          return next;
        });
      },
    );
  };

  const openBookmark = (target: CorpusPassage, rowIndex: number) => {
    abortFetchRef.current?.abort();
    setLoadingPassage(false);
    setShowBookmarks(false);
    setNotice('');
    setPassage(target);
    setSelectedIndex(lineIndex(target, rowIndex));
    pendingScroll.current = { row: rowIndex };
    lineLayouts.current = {};
    checkSource(target);
  };

  const sourceNotice = sourceCheck && sourceCheck !== 'same' ? SOURCE_NOTICE[sourceCheck] : '';

  return (
    <View testID="kazakh-reading-screen" style={[styles.screen, { paddingTop: Math.max(insets.top, 16) }]}>
      <View style={styles.topBar}>
        {inStack && <StudyButton title="Назад" onPress={() => navigation.goBack()} />}
        <View style={styles.titleBlock}>
          <Text accessibilityRole="header" style={styles.heading}>Читать</Text>
          <Text style={styles.badge}>{passage.isOfflineFallback ? 'Оффлайн-отрывок' : 'Корпус'}</Text>
        </View>
        <TouchableOpacity testID="reading-bookmark-toggle" accessibilityRole="button"
          accessibilityState={{ selected: isBookmarked }} aria-pressed={isBookmarked}
          accessibilityLabel={isBookmarked ? `Снять закладку со строки ${selectedIndex + 1}` : `Закладка на строку ${selectedIndex + 1}`}
          disabled={!activeLine} onPress={() => activeLine && toggleBookmark(passage, activeLine.rowIndex)} style={styles.iconButton}>
          <Ionicons name={isBookmarked ? 'bookmark' : 'bookmark-outline'} size={22} color={ACCENT_DARK} />
        </TouchableOpacity>
        <TouchableOpacity testID="reading-bookmarks-open" accessibilityRole="button"
          accessibilityState={{ expanded: showBookmarks }} aria-expanded={showBookmarks} accessibilityLabel={`Закладки: ${bookmarks.length}`}
          onPress={() => setShowBookmarks(value => !value)} style={styles.iconButton}>
          <Ionicons name="list-outline" size={22} color={ACCENT_DARK} />
          {bookmarks.length > 0 && <Text style={styles.count}>{bookmarks.length}</Text>}
        </TouchableOpacity>
      </View>

      <ScrollView
        ref={scroll}
        testID="reading-scroll"
        contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, 16) + 24 }]}
        keyboardShouldPersistTaps="handled"
        onScroll={onScroll}
        scrollEventThrottle={64}
        onContentSizeChange={applyPendingScroll}
      >
        {showBookmarks && (
          <View testID="reading-bookmarks" style={s.card}>
            <Text style={s.title}>Закладки</Text>
            {!bookmarks.length && <Text style={s.small}>Закладок нет. Выберите строку и нажмите значок закладки.</Text>}
            {[...bookmarks].reverse().map((bookmark, index) => {
              const line = bookmark.passage.lines.find(item => item.rowIndex === bookmark.rowIndex);
              return (
                <View key={bookmark.id} testID={`reading-bookmark-${index}`} style={styles.bookmarkRow}>
                  <Text numberOfLines={2} style={s.text}>{line?.kazakh}</Text>
                  <Text style={s.small}>{bookmark.passage.sourceLabel}</Text>
                  <View style={s.row}>
                    <StudyButton compact title="Продолжить" testID={`reading-bookmark-open-${index}`}
                      onPress={() => openBookmark(bookmark.passage, bookmark.rowIndex)} />
                    <StudyButton compact title="Снять" testID={`reading-bookmark-remove-${index}`}
                      onPress={() => removeBookmark(bookmark.id)} />
                  </View>
                </View>
              );
            })}
          </View>
        )}

        <View style={s.card}>
          {passage.sourceUrl ? (
            <Text accessibilityRole="link" style={[s.small, { color: ACCENT_DARK }]}
              onPress={() => { if (passage.sourceUrl) void Linking.openURL(passage.sourceUrl).catch(() => {}); }}>
              {passage.sourceLabel}
            </Text>
          ) : <Text style={s.small}>{passage.sourceLabel}</Text>}
          {!!sourceNotice && <Text testID="reading-source-notice" accessibilityLiveRegion="polite" style={s.warning}>{sourceNotice}</Text>}

          <View onLayout={(event: LayoutChangeEvent) => { linesTop.current = event.nativeEvent.layout.y; }} style={styles.lines}>
            {passage.lines.map((line, index) => {
              const selected = index === selectedIndex;
              const key = corpusAnalysisKey(passage, line);
              const analysed = analyzedBySentence[key];
              const studied = analysed && studiedSentences[sentenceFingerprint(analysed.language, analysed.sentence)];
              const marked = bookmarks.some(bookmark => bookmark.id === readingBookmarkId(passage, line.rowIndex));
              return (
                <TouchableOpacity
                  key={`${line.rowIndex}-${index}`}
                  testID={`reading-line-${index}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  aria-selected={selected}
                  onLayout={event => {
                    lineLayouts.current[line.rowIndex] = event.nativeEvent.layout.y;
                    applyPendingScroll();
                  }}
                  onPress={() => { setSelectedIndex(index); setNotice(''); }}
                  style={[styles.line, selected && styles.lineSelected]}
                >
                  <Text style={styles.lineText}>{line.kazakh}</Text>
                  {showTranslation && <Text style={styles.lineTranslation}>{line.russian}</Text>}
                  {(analysed || marked || unknownAudit.has(line.kazakh)) && <View style={styles.tags}>
                    {marked && <Ionicons name="bookmark" size={12} color={ACCENT_DARK} accessibilityLabel="Закладка" />}
                    {analysed && <Text style={styles.tag}>{studied ? 'Разбор пройден' : 'Размечено (в кэше)'}</Text>}
                    {!analysed && unknownAudit.has(line.kazakh) && <Text style={styles.tag}>Старый разбор · проверка неизвестна</Text>}
                  </View>}
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={s.row}>
            <StudyButton title="Разобрать предложение" testID="reading-analyse" selected
              accessibilityLabel={`Разобрать строку ${selectedIndex + 1} в тренажёре`}
              disabled={!activeLine || isBusy} onPress={handleAnalyse} />
            <StudyButton title={showTranslation ? 'Скрыть перевод' : 'Показать перевод'} testID="reading-translation-toggle"
              onPress={() => setShowTranslation(value => !value)} />
          </View>
          {!!notice && <Text accessibilityRole="alert" style={s.warning}>{notice}</Text>}
          {showTranslation && (
            <View style={styles.translationBox}>
              <Text style={s.small}>Литературный перевод из корпуса</Text>
              <Text style={s.text}>{fullRussianText}</Text>
            </View>
          )}
        </View>

        {task.phase ? (
          <View style={s.card}>
            <Text accessibilityLiveRegion="polite" style={s.text}>{task.phase}</Text>
            <StudyButton title="Отменить запрос" onPress={task.cancel} />
          </View>
        ) : null}
        {!!task.error && <Text accessibilityRole="alert" style={s.warning}>{task.error}</Text>}

        <View style={s.row}>
          <StudyButton title={loadingPassage ? 'Загружаем…' : 'Случайный отрывок'} testID="reading-random"
            disabled={isBusy} onPress={() => void loadPassage()} />
          <StudyButton title="Дальше по тексту" testID="reading-next" disabled={isBusy} onPress={() => {
            const lastRow = passage.lines[passage.lines.length - 1]?.rowIndex;
            void loadPassage(typeof lastRow === 'number' ? lastRow + 1 : passage.offset + Math.max(4, passage.lines.length));
          }} />
        </View>

        {!aiAvailable && (
          <Text style={s.warning}>
            {getAiAvailability() === 'not-configured' ? 'ИИ не подключён.' : aiUnavailableMessage()} Чтение, перевод и проверенные разборы из кэша работают, новая разметка недоступна.
          </Text>
        )}

        {activeLine && (
          <View style={s.card}>
            <Text style={s.title}>Строка {selectedIndex + 1}</Text>
            <View style={s.row}>
              <StudyButton compact title="Разметить отрывок (ИИ)" disabled={!aiAvailable || isBusy}
                onPress={() => runAnnotation(passage.lines, 'Разбираем и проверяем отрывок по членам предложения…')} />
              {activeSentence && corpusSource && <StudyButton
                compact
                title={isSavedToTrainer ? 'Сохранено в тренажёр' : 'Добавить в тренажёр предложений'}
                disabled={isSavedToTrainer}
                onPress={() => addGeneratedSentences([{ ...activeSentence, corpusSource }])}
              />}
            </View>
            <StudyButton compact title="Диалектический разбор предложения (ИИ)" disabled={!aiAvailable || isBusy}
              onPress={handleExplainActive} />
            {!!activeExplanation && (
              <View style={styles.translationBox}>
                <SentenceDiscussion
                  key={`${summaryKey}:${activeExplanation}`}
                  enabled={!isBusy && Boolean(activeExplanation)}
                  context={{
                    sentence: activeLine.kazakh, language: 'Казахский',
                    translation: activeSentence?.literalTranslation || activeLine.russian,
                    tokens: activeSentence?.words ?? [], evidence, explanation: activeExplanation,
                  }}
                  markdownStyle={markdownStyles}
                >
                  <SentenceExplanation
                    key={activeExplanation}
                    text={activeExplanation}
                    style={markdownStyles}
                    loadDetails={signal => explainSentenceWithAI(activeLine.kazakh, 'Казахский',
                      activeSentence?.literalTranslation || activeLine.russian, activeSentence?.words, signal, 'details', evidence)}
                    onLinkPress={() => false}
                  />
                </SentenceDiscussion>
              </View>
            )}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: UI.canvas },
  topBar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingBottom: 8 },
  titleBlock: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 },
  heading: { fontSize: 26, fontWeight: '700', color: '#172033' },
  badge: {
    fontSize: 12, fontWeight: '600', color: ACCENT_DARK, backgroundColor: ACCENT_LIGHT,
    paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, overflow: 'hidden',
  },
  iconButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', flexDirection: 'row' },
  count: { fontSize: 12, fontWeight: '700', color: ACCENT_DARK, marginLeft: 2 },
  content: { padding: 16, gap: 12, maxWidth: 850, width: '100%', alignSelf: 'center' },
  lines: { gap: 4 },
  line: { paddingVertical: 8, paddingHorizontal: 10, borderRadius: 8, borderLeftWidth: 3, borderLeftColor: 'transparent', minHeight: 44 },
  lineSelected: { backgroundColor: ACCENT_LIGHT, borderLeftColor: ACCENT },
  lineText: { fontSize: 19, lineHeight: 30, color: '#172033', fontWeight: '500' },
  lineTranslation: { ...UI.reading, color: '#475569', marginTop: 4 },
  tags: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4, flexWrap: 'wrap' },
  tag: { fontSize: 12, fontWeight: '600', color: ACCENT_DARK },
  translationBox: { backgroundColor: '#F8FAFC', borderRadius: 12, padding: 12, borderWidth: 1, borderColor: '#E2E8F0', gap: 4 },
  bookmarkRow: { gap: 4, paddingVertical: 8, borderTopWidth: 1, borderTopColor: '#E2E8F0' },
});

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Modal, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { ACCENT, UI } from '../constants/theme';
import { formatTokenTranslation, ROLE_TRANSLATIONS } from '../constants/sentencePresentation';
import type { Token, Word } from '../models/types';
import { discussWordForm, explainStructuredWordForm, explainWordForm, type WordFormContext } from '../services/wordFormExplanation';
import { explanationKey, readingExplanation, readingId } from '../services/grammarExplanation';
import { constructionComponent, constructionMeaning, constructionStudy, formationFrames, projectWordStudy, selectWordReading, wordContextAt, wordStudyKey, wordStudySpan } from '../services/wordCardStudy';
import { variantConditions, type StructuredWordForm, type WordFormChange, type WordFormReading } from '../services/wordFormGrammar';
import { markerStudy } from '../services/grammarMarkers';
import { contextLayers, type KazakhContextToken } from '../services/kazakhGrammarOverlay';
import { grammarTerm, roleTermId, termSpans } from '../services/grammarTerms';
import { DISCUSSION_QUESTION_LIMIT, type DiscussionMessage } from '../services/sentenceDiscussion';
import { getAiSourceForText, isGeminiConfigured } from '../services/geminiClient';
import { useStore } from '../store/useStore';
import { resolveLanguageCode } from '../services/aiPrompt';
import type { DashedUnitNote } from '../utils/predicateForms';
import { getWordTranslation } from '../utils/words';
import EditWordModal from './EditWordModal';
import GrammarStudyCard, { type StudySection } from './GrammarStudyCard';
import GrammarMarkerCard from './GrammarMarkerCard';
import { GrammarMarkdown, GrammarTerms, TermHelp, TermText, useGrammarTerms } from './GrammarTerms';
import { AiSourceBadge, StudyButton, studyStyles } from './StudyUI';
import WordFormCorpus from './WordFormCorpus';
import WordStudyMatrix, { overlayCells, readingCells, type MatrixCell } from './WordStudyMatrix';
import WordSynthesis from './WordSynthesis';
import { useWordThought, WordThoughtBar, WordThoughtIntro, WordThoughtResults } from './WordThought';
import { wordThoughtSubject } from '../services/wordThought';
import TokenFormParts from './TokenFormParts';

interface Conversation {
  draft: string;
  messages: DiscussionMessage[];
}
export interface WordStudySession {
  reading?: string;
  /** UI-01E1: the section left for the reading screen; reopened once on return. */
  leftSection?: string;
  conversations: Map<string, Conversation>;
}
const emptyConversation: Conversation = { draft: '', messages: [] };

const sections: StudySection[] = [
  { id: 'formation', title: 'Как образуется форма' },
  { id: 'rules', title: 'Почему именно эти окончания?' },
  { id: 'compare', title: 'Сравнить и изменить' },
  { id: 'discussion', title: 'Пояснение и обсуждение' },
  { id: 'examples', title: 'Другие примеры употребления' },
  { id: 'sources', title: 'Источники' },
];

interface Props {
  context: WordFormContext;
  unitNote?: DashedUnitNote | null;
  kazakhToken?: KazakhContextToken;
  sessions: Map<string, WordStudySession>;
  word?: Word;
  wordAt?: (token: Token) => Word | undefined;
  group?: number[];
  /** Indices of the dashed predicate group the tapped word belongs to; offers the whole construction. */
  unitGroup?: number[];
  /** UI-01D3: open the relations of the sentence with this word as centre. */
  onRelations?: () => void;
  /** UI-01E1: the card is left for the reading screen; the host hides it and reopens it on return. */
  onLeave?: () => void;
  onClose: () => void;
}

interface Answer {
  key: string;
  explanation?: string;
  structured?: StructuredWordForm;
  error?: string;
}

export default function WordFormModal({ context, onClose, ...props }: Props) {
  const back = useRef<(() => void) | null>(null);
  return <Modal visible transparent animationType="fade" onRequestClose={() => (back.current ?? onClose)()}>
    <View style={styles.overlay}>
      <StudyFrame key={wordStudyKey(context)} {...props} context={context} onClose={onClose} back={back} />
    </View>
  </Modal>;
}

interface FrameProps extends Props {
  back: React.RefObject<(() => void) | null>;
  component?: { reading?: WordFormReading; offset: number; whole: string };
  nested?: boolean;
  backTitle?: string;
}

function StudyFrame(props: FrameProps) {
  const { context, group, component } = props;
  const projected = useMemo(() => projectWordStudy(context), [context]);
  const construction = useMemo(() => component ? undefined : constructionStudy(context, projected, group),
    [context, projected, group, component]);
  const initial = useMemo(() => component ? constructionComponent(context, projected, component.reading, component.offset)
    : projected, [context, projected, component]);
  const identity = construction?.context ?? context;
  const key = wordStudyKey(identity) + JSON.stringify(construction?.components.map(item => item.span) ?? null);
  return <WordStudy key={key} {...props} context={identity} initial={initial} construction={construction} studyKey={key} />;
}

function WordStudy({ context, unitNote, unitGroup, kazakhToken, sessions, word, wordAt, onClose, studyKey, back, component, initial, construction, nested, backTitle, onRelations, onLeave }:
  FrameProps & { studyKey: string; initial: ReturnType<typeof projectWordStudy>; construction: ReturnType<typeof constructionStudy> }) {
  const [session] = useState(() => {
    const existing = sessions.get(studyKey);
    if (existing) return existing;
    const created: WordStudySession = { conversations: new Map() };
    sessions.set(studyKey, created);
    return created;
  });
  const [readingKey, setReadingKey] = useState(session.reading);
  const [activeId, setActiveId] = useState<string | undefined>(() => {
    const left = session.leftSection;
    session.leftSection = undefined;
    return left;
  });
  const [cell, setCell] = useState<MatrixCell>();
  const [child, setChild] = useState<Pick<FrameProps, 'context' | 'word' | 'component' | 'group' | 'backTitle'>>();
  const [step, setStep] = useState(0);
  const [expanded, setExpanded] = useState<string>();
  const [change, setChange] = useState<WordFormChange>();
  const [showContrast, setShowContrast] = useState(false);
  const [editingWord, setEditingWord] = useState<Word | null>(null);
  const [answer, setAnswer] = useState<Answer>();
  const [loadingKey, setLoadingKey] = useState<string>();
  const [pendingKey, setPendingKey] = useState<string>();
  const [discussionError, setDiscussionError] = useState<Answer>();
  const [, renderConversation] = useState(0);
  const previousSection = useRef<string | undefined>(undefined);
  const explanation = useRef<AbortController | null>(null);
  const discussion = useRef<AbortController | null>(null);
  const { width, height, fontScale } = useWindowDimensions();
  const narrow = width <= 360 || fontScale >= 1.35;
  const compact = height < 550 || fontScale >= 1.35;

  const configured = isGeminiConfigured();
  const grammar = initial?.grammar;
  const baseKey = explanationKey('word-card', context.language, context);
  const visibleAnswer = answer?.key === baseKey ? answer.structured : undefined;
  const baseForm = construction?.form ?? visibleAnswer ?? initial?.form;
  const options = baseForm?.readings ?? [];
  const reading = options.find(option => readingId(option) === readingKey) ?? options[0];
  const chosen = useMemo(() => selectWordReading(context, reading?.model ? undefined : reading), [context, reading]);
  const projection = useMemo(() => chosen === context ? initial : projectWordStudy(chosen), [chosen, context, initial]);
  const occurrence = projection?.occurrence;
  const key = chosen === context && !reading?.model ? baseKey :
    explanationKey('word-card', context.language, { context: chosen, suggested: reading?.model ? readingId(reading) : undefined });
  const matchingAnswer = answer?.key === key ? answer : answer?.key === baseKey && reading?.model ? answer : undefined;
  const form = matchingAnswer?.structured ?? baseForm;
  const overlay = !construction && (occurrence?.overlay?.token ?? kazakhToken);
  const hasCustomChoice = !!readingKey && options.length > 1;
  const overlayForReading = overlay && !reading?.constructionId && (!hasCustomChoice ||
    (!occurrence?.conflict && overlay.card.morphology.map(part => part.surface.toLowerCase()).join('|') ===
      reading?.words.flat().filter(part => part.text).map(part => part.text).join('|'))) ? overlay : undefined;
  const projectedReading = overlayForReading && occurrence?.conflict ? undefined : reading;
  const info = useMemo(() => grammar && projectedReading ? readingExplanation(grammar, projectedReading) : undefined,
    [grammar, projectedReading]);
  // UI-01D1: the semantic constructor works on the selected reading of a single word, never on a construction.
  const thought = useMemo(() => grammar && !construction && projectedReading
    ? wordThoughtSubject(grammar, projectedReading, (overlayForReading?.card.surface ?? form?.text ?? context.token.text).replace(/[^\p{L}\p{M}-]+$/u, ''),
      { token: context.token, tokens: context.tokens, index: context.index, sentence: context.sentence }) : undefined,
  [grammar, construction, projectedReading, overlayForReading, form, context]);
  const thoughtView = useWordThought(thought, grammar);
  const supplement = overlayForReading ? contextLayers(overlayForReading) : undefined;
  const surface = overlayForReading?.card.surface ?? form?.text ?? context.token.text;
  const cells = useMemo(() => overlayForReading ? overlayCells(overlayForReading, projectedReading)
    : grammar && reading ? readingCells(grammar, reading) : construction?.components.map(() => []) ?? [],
    [grammar, reading, overlayForReading, projectedReading, construction]);
  const frames = useMemo(() => form && grammar ? formationFrames(form, grammar, projectedReading,
    construction ? undefined : component ? initial?.occurrence : occurrence, overlayForReading || undefined) : [],
    [form, grammar, projectedReading, occurrence, overlayForReading, construction, component, initial]);
  const conversation = session.conversations.get(key) ?? emptyConversation;
  const updateConversation = (next: Conversation) => {
    session.conversations.set(key, next);
    renderConversation(value => value + 1);
  };
  const words = useStore(state => state.words);
  const currentWord = word && (words.find(candidate => (candidate.eng || candidate.word) === (word.eng || word.word))
    || (word.source_language ? words.find(candidate => getWordTranslation(candidate, word.source_language!).toLowerCase()
      === getWordTranslation(word, word.source_language!).toLowerCase()) : undefined) || word);

  const requestExplanation = (requestContext: WordFormContext, requestKey: string) => {
    explanation.current?.abort();
    const request = new AbortController();
    explanation.current = request;
    setLoadingKey(requestKey);
    setAnswer(undefined);
    const result = grammar ? explainStructuredWordForm(requestContext, request.signal) : explainWordForm(requestContext, request.signal);
    void result.then(value => {
      if (request.signal.aborted) return;
      setAnswer(typeof value === 'string' ? { key: requestKey, explanation: value } :
        { key: requestKey, structured: value, error: value.translationError });
    }).catch(cause => {
      if (!request.signal.aborted) setAnswer({ key: requestKey,
        error: cause instanceof Error ? cause.message : 'Не удалось объяснить форму слова.' });
    }).finally(() => {
      if (!request.signal.aborted) setLoadingKey(undefined);
    });
  };

  useEffect(() => {
    if (configured && !construction && !component && !kazakhToken && !initial?.occurrence?.overlay &&
      (!initial?.form.readings.length || !initial.form.translation)) requestExplanation(context, baseKey);
    return () => { explanation.current?.abort(); discussion.current?.abort(); };
    // Only reproduce the legacy fetch when this occurrence first opens.
    // Section and reading changes do not initiate a request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectReading = (id: string) => {
    if (id === readingKey) return;
    explanation.current?.abort();
    discussion.current?.abort();
    discussion.current = null;
    setLoadingKey(undefined);
    setPendingKey(undefined);
    setDiscussionError(undefined);
    session.reading = id;
    setReadingKey(id);
    setCell(undefined);
    setStep(0);
    setExpanded(undefined);
    setChange(undefined);
    setShowContrast(false);
    if (activeId === 'marker') setActiveId(previousSection.current);
  };

  const send = async () => {
    const question = conversation.draft.trim();
    if (!question || discussion.current || !configured) return;
    const request = new AbortController();
    discussion.current = request;
    setPendingKey(key);
    setDiscussionError(undefined);
    try {
      const response = await discussWordForm({ ...chosen, explanation: matchingAnswer?.explanation, structured: form },
        conversation.messages, question, request.signal);
      if (!request.signal.aborted) updateConversation({ draft: '', messages: [...conversation.messages,
        { role: 'user', text: question }, { role: 'assistant', text: response }] });
    } catch (cause) {
      if (!request.signal.aborted) setDiscussionError({ key,
        error: cause instanceof Error ? cause.message : 'Не удалось получить ответ.' });
    } finally {
      if (discussion.current === request) { discussion.current = null; setPendingKey(undefined); }
    }
  };

  const chooseSection = (id?: string) => {
    setActiveId(!id && activeId === 'marker' ? previousSection.current : id);
    if (id === 'formation') setStep(0);
  };
  const chooseCell = (next: MatrixCell) => {
    if (activeId !== 'marker') previousSection.current = activeId;
    setCell(next);
    setActiveId('marker');
  };
  const openChild = (index: number, group?: number[]) => {
    const childContext = wordContextAt(context, index);
    const offset = construction?.components.findIndex(item => item.index === index) ?? -1;
    setChild({ context: childContext, group, word: wordAt?.(childContext.token),
      backTitle: construction ? 'Назад к конструкции' : 'Назад к слову',
      component: group || offset < 0 ? undefined : { reading, offset, whole: surface } });
  };
  const wholeGroup = !construction && !component && !nested && unitGroup && unitGroup.length > 1 && context.tokens ? unitGroup : undefined;
  // The whole never borrows the gloss of one component (UI-01C2 acceptance fix).
  const wholeMeaning = useMemo(() => construction && constructionMeaning(context, construction), [context, construction]);
  const translation = construction ? wholeMeaning?.text
    : overlayForReading?.card.whatThisFormTellsYou.glossRu || form?.translation || formatTokenTranslation(context.token);
  const span = occurrence && occurrence.start !== undefined && occurrence.end !== undefined
    ? [occurrence.start, occurrence.end] : wordStudySpan(context);
  const spans = construction?.components.map(item => item.span) ?? (span ? [span] : []);
  const sentence = <Text style={studyStyles.small} selectable testID="word-study-sentence">
    {spans.map(([start, end], i) => <React.Fragment key={start}>
      {context.sentence.slice(spans[i - 1]?.[1] ?? 0, start)}<Text style={styles.focus}>{context.sentence.slice(start, end)}</Text>
    </React.Fragment>)}{context.sentence.slice(spans.at(-1)?.[1] ?? 0)}
  </Text>;
  const role = ROLE_TRANSLATIONS[context.token.role];
  const index = context.index;
  const links = construction?.relations ?? occurrence?.relations ?? context.evidence?.syntaxLinks?.filter(link =>
    index !== undefined && (link.head.includes(index) || link.dependent.includes(index))) ?? [];
  const endpoints = (indices: number[]) => indices.map(i => context.tokens?.[i]?.text).filter(Boolean).join(' ');
  const glossary = <View style={styles.summary}>
    {!!translation && <Text style={styles.translation} testID={construction ? 'construction-meaning' : undefined}>{translation}</Text>}
    {wholeMeaning && ('basis' in wholeMeaning ? <Text style={studyStyles.small} testID="construction-meaning-basis">
      {wholeMeaning.basis === 'authored' ? 'Значение целого · из пояснения к этому предложению'
        : wholeMeaning.basis === 'rule' ? `Значение целого · выведено из перевода действия, правило: ${wholeMeaning.rule}`
          : 'Значение целого · по правилу конструкции из локального индекса'}</Text>
      : <View testID="construction-meaning-boundary">
        <Text style={studyStyles.text}>{wholeMeaning.boundary}</Text>
        {wholeMeaning.components.map(item => <Text key={item.text} style={studyStyles.small}>
          {item.gloss ? `${item.text} · только этот компонент: «${item.gloss}»` : `${item.text} · перевода компонента нет`}</Text>)}
      </View>)}
    {!!(reading?.lemma || overlayForReading?.lemma) && <Text style={studyStyles.small}>Словарная форма · {reading?.lemma || overlayForReading?.lemma}</Text>}
    {role && !component && !construction && <View style={styles.row}><Text style={studyStyles.small}>В предложении</Text>
      <TermText style={studyStyles.small} termId={roleTermId(context.token.role)}>{role}</TermText></View>}
    {!!info?.term && <TermText style={studyStyles.small} termId={info.term.id}>{info.term.title}</TermText>}
    {!!info?.meaning && <TermText style={studyStyles.small}>{info.meaning}</TermText>}
    {construction && <>
      <TermText style={studyStyles.text} termId={roleTermId('Predicate')}>Составное сказуемое</TermText>
      {construction.components.map((item, offset) => <TermText key={item.index} style={studyStyles.small}>
        {info?.construction ? `${item.text} · ${offset ? 'вспомогательный глагол' : 'основное действие, выраженное деепричастием'}` : item.text}
      </TermText>)}
      {!info?.construction && <Text style={studyStyles.small}>В разметке это одна группа. Локальное правило для целого пока недоступно.</Text>}
    </>}
    {component && <TermText style={studyStyles.small}>{`Компонент сказуемого «${component.whole}»`}</TermText>}
    {!!overlayForReading?.card.context.roleRu && <TermText style={studyStyles.small}>{overlayForReading.card.context.roleRu}</TermText>}
    {links.map((link, position) => <TermText key={position} style={studyStyles.small}>
      {`${link.question} ${endpoints(link.head)} → ${endpoints(link.dependent)}${link.status === 'proposed' ? ' · возможная связь' : ''}`}
    </TermText>)}
    {!!form?.uncertainty && <TermText style={studyStyles.small}>{form.uncertainty}</TermText>}
    {overlayForReading?.card.status === 'editorial_review' && <Text style={studyStyles.small}>Объяснение уточняется.</Text>}
  </View>;
  const marker = cell?.part && grammar && !reading?.model ? markerStudy(grammar, cell.part) : undefined;
  const markerParts = cell?.position && reading?.words[cell.position.word];
  const markerToken = cell?.position && (construction?.components[cell.position.word]?.text ?? surface);
  const markerStem = cell?.position && markerParts?.slice(0, cell.position.part).map(part => part.text).join('');
  const markerLength = cell?.part?.text.length ?? 0;
  const markerStart = typeof markerStem === 'string' && markerToken &&
    markerToken.toLowerCase().startsWith(markerStem + (cell?.part?.text ?? '')) ? markerStem.length : undefined;
  const markerFormation = cell?.position && info?.formation[cell.position.word]?.[cell.position.part];

  const renderRule = (part: MatrixCell['part'], id: string) => {
    const rule = grammar?.rules.get(part?.ruleId ?? '');
    const rows = rule && grammar?.paradigms.get(rule.paradigmId)?.rows;
    if (!part || !rows?.length || part.variant === undefined || !rows[part.variant]) return null;
    const variant = part.variant;
    const visible = expanded === id ? rows.map((_, i) => i) : [variant];
    return <View style={styles.group}>
      {visible.map(i => <View key={i} style={[styles.variant, i === variant && styles.chosenVariant]}
        testID={i === variant ? 'grammar-current-variant' : undefined}>
        <Text style={styles.ending}>{rows[i].form ? `-${rows[i].form}` : '∅'}</Text>
        <View style={styles.variantDetails}>
          {variantConditions(rows[i]).map(condition => <TermText key={condition} style={studyStyles.small}>{condition}</TermText>)}
          {!!rows[i].example && <Text style={studyStyles.small}>{rows[i].example}</Text>}
        </View>
      </View>)}
      {rows.length > 1 && <StudyButton compact title={expanded === id ? 'Скрыть остальные' : 'Все варианты'}
        onPress={() => setExpanded(expanded === id ? undefined : id)} />}
    </View>;
  };

  const termIds = [...new Set([info?.term?.id, ...cells.flat().map(entry => entry.termId)].filter((id): id is string => !!id))];
  const localSources = [...new Set([...(info?.rule?.sourceIds ?? []), ...frames.flatMap(frame => frame.sourceIds),
    ...(info?.notes.flatMap(note => note.sourceIds) ?? []), ...(info?.construction?.sourceIds ?? [])])];
  const error = matchingAnswer?.error ?? (answer?.key === baseKey && !hasCustomChoice ? answer.error : undefined);
  const renderedAnswer = matchingAnswer?.explanation ?? (answer?.key === baseKey && !hasCustomChoice ? answer.explanation : undefined);
  const pending = pendingKey === key;
  const configuredSections = grammar ? sections : sections.filter(section => section.id === 'discussion');
  const richMarker = activeId === 'marker' && grammar && marker && markerToken && markerStart !== undefined;
  const active = activeId === 'marker' && cell && !richMarker ? { id: 'marker', title: `${cell.surface} · ${cell.title}` }
    : configuredSections.find(section => section.id === (richMarker ? previousSection.current : activeId));

  const body = (text: string, id?: string) => <TermText style={studyStyles.text} termId={id}>{text}</TermText>;
  let content: React.ReactNode;
  switch (active?.id) {
    case 'marker':
      content = cell && <View testID={overlayForReading ? 'kazakh-morpheme-detail' : 'grammar-detail'} style={styles.group}>
        {cell.termId && body(grammarTerm(cell.termId, reading)?.title ?? cell.title, cell.termId)}
        {cell.details.map(detail => <React.Fragment key={detail}>{body(detail)}</React.Fragment>)}
        {renderRule(cell.part, cell.id)}
        {!cell.details.length && !cell.termId && <Text style={studyStyles.small}>Для этого фрагмента пока нет пояснения.</Text>}
        <StudyButton compact title="Свернуть" testID="grammar-detail-close" onPress={() => chooseSection()} />
      </View>;
      break;
    case 'formation':
      content = <WordSynthesis frames={frames} index={step} onChange={setStep} />;
      break;
    case 'rules':
      content = <>
        {!!info?.definition && body(info.definition)}
        {!!info?.rule?.note && body(info.rule.note)}
        {!!form?.supplement?.choice && body(form.supplement.choice)}
        {construction && info?.construction && body(info.meaning ?? 'Компоненты образуют единое сказуемое.')}
        {construction?.nested.map(nested => <StudyButton key={readingId(nested)} compact
          title={`Открыть конструкцию «${context.tokens!.slice(nested.first, nested.first + nested.words.length).map(token => token.text).join(' ')}»`}
          onPress={() => openChild(nested.first, nested.words.map((_, offset) => nested.first + offset))} />)}
        {info?.formation.flat().filter(item => item.part.ruleId).map((item, i) => <View key={i} style={styles.group}>
          {item.title && body(item.title, item.part.termId)}
          {item.conditions.map(condition => <TermText key={condition} style={studyStyles.small}>{condition}</TermText>)}
          {renderRule(item.part, `rule-${i}`)}
        </View>)}
        {info?.notes.map(note => <View key={note.id} style={styles.group}>
          <TermText style={studyStyles.title}>{note.title}</TermText>
          {body(note.summary)}{!!note.detail && body(note.detail)}
          {note.exampleIds.flatMap(id => grammar?.examples.get(id) ?? []).map(example =>
            <Text key={example.id} style={studyStyles.small}>{example.text} · {example.translation}</Text>)}
        </View>)}
        {supplement?.topics.map(topic => <View style={styles.group} key={topic.id}>
          {body(topic.titleRu, topic.id)}{body(topic.layers.recognition)}
        </View>)}
        {!info && !supplement && !form?.supplement?.choice && body('Пока нет проверенного правила для этой позиции.')}
      </>;
      break;
    case 'compare':
      content = <>
        {thoughtView && <View style={styles.group} testID="word-thought-section">
          <WordThoughtResults key={readingId(thoughtView.subject.original.reading)} thought={thoughtView} />
          <TermText style={studyStyles.title}>Прямое сравнение по категориям</TermText>
        </View>}
        {!!info?.contrast && <View style={styles.group} testID="grammar-contrast-toggle">
          <StudyButton compact title={showContrast ? 'Скрыть сравнение' : 'Показать близкую форму'} onPress={() => setShowContrast(value => !value)} />
          {showContrast && body(`${info.contrast.text} · ${info.contrast.note}`)}
        </View>}
        {info?.changes.map(item => {
          const titleTerm = item.reading.ruleId && grammarTerm(item.reading.ruleId, item.reading);
          const axisTerm = termSpans(item.axis)[0];
          return <View key={item.axis + item.title} style={styles.row}>
            <StudyButton compact title={item.title} selected={item.axis === change?.axis && item.title === change.title}
              onPress={() => setChange(item)} />
            {titleTerm ? <TermHelp id={titleTerm.id} title={titleTerm.title} /> :
              axisTerm && <TermHelp id={axisTerm.id} title={axisTerm.text} />}
          </View>;
        })}
        {change && <View testID="word-study-comparison">{body(`${surface} → ${change.text}`)}{body(change.note)}</View>}
        {supplement?.comparisons.map(item => <View key={item.id} style={styles.group}>
          {body(item.surface + (item.explanation ? ` · ${item.explanation}` : ''))}{body(item.context)}
        </View>)}
        {overlayForReading?.alternatives.flatMap(alternative => {
          const term = grammarTerm(alternative.topicId);
          return term?.definition ? [<View key={alternative.topicId} style={styles.group}>
            {body(term.title, term.id)}{body(term.definition)}
          </View>] : [];
        })}
        {!!overlayForReading?.card.context.alternativeRu && body(overlayForReading.card.context.alternativeRu)}
        {!!form?.supplement?.alternative && body(form.supplement.alternative)}
        {!info?.contrast && !info?.changes.length && !supplement?.comparisons.length && !form?.supplement?.alternative &&
          body('Для этого чтения пока нет подтверждённого сравнения.')}
      </>;
      break;
    case 'discussion':
      content = <View style={styles.group} testID="word-study-discussion">
        {sentence}
        {glossary}
        {unitNote && <View testID="word-form-unit-note">{body(unitNote.title)}{body(unitNote.explanation)}</View>}
        {!!renderedAnswer && <GrammarMarkdown onLinkPress={() => false} style={{ body: studyStyles.text }}>{renderedAnswer}</GrammarMarkdown>}
        {!configured && body('Для диалога нужно подключение ИИ. Локальный разбор доступен.')}
        {conversation.messages.map((message, i) => <View key={i} style={styles.message}>
          <Text style={studyStyles.small}>{message.role === 'user' ? 'Вы' : getAiSourceForText(message.text)?.label ?? 'ИИ'}</Text>
          {message.role === 'user' ? <Text style={studyStyles.text}>{message.text}</Text> :
            <GrammarMarkdown onLinkPress={() => false} style={{ body: studyStyles.text }}>{message.text}</GrammarMarkdown>}
        </View>)}
        {pending && <ActivityIndicator color={ACCENT} accessibilityLabel="ИИ готовит ответ" />}
        {!!discussionError?.error && discussionError.key === key &&
          <Text accessibilityRole="alert" style={studyStyles.warning}>{discussionError.error}</Text>}
        {configured && <>
          {!info?.meaning && !renderedAnswer && !error && !loadingKey && <StudyButton compact title="Уточнить форму с ИИ"
            onPress={() => requestExplanation(chosen, key)} />}
          <TextInput testID="word-study-question" accessibilityLabel="Вопрос о форме слова"
            placeholder="Что осталось непонятным?" style={studyStyles.input} value={conversation.draft}
            onChangeText={draft => updateConversation({ ...conversation, draft })} multiline editable={!pending}
            maxLength={DISCUSSION_QUESTION_LIMIT} />
          <StudyButton compact title={pending ? 'Отвечаем…' : 'Отправить вопрос'} disabled={pending || !conversation.draft.trim()}
            onPress={() => void send()} />
        </>}
      </View>;
      break;
    case 'examples':
      content = <WordFormCorpus key={key} surface={surface} reading={projectedReading}
        onClose={onLeave ? () => { session.leftSection = 'examples'; onLeave(); } : onClose} />;
      break;
    case 'sources':
      content = <>
        {localSources.map(id => <Text key={id} style={studyStyles.text}>{grammar?.sources.get(id)?.title ?? id}</Text>)}
        {supplement?.topics.map(topic => <View key={topic.id} style={styles.group}>
          {body(topic.titleRu, topic.id)}
          <Text style={studyStyles.small}>{topic.sources.map(source => [source.sourceId, source.locator].filter(Boolean).join(' · ')).join('\n')}</Text>
        </View>)}
        {!!context.evidence?.corpusSource?.label && <Text style={studyStyles.text}>{context.evidence.corpusSource.label}</Text>}
        {termIds.map(id => {
          const term = grammarTerm(id, reading);
          return term && <TermText termId={id} style={studyStyles.small} key={id}>{term.title}</TermText>;
        })}
        {!localSources.length && !supplement?.topics.length && !context.evidence?.corpusSource &&
          body('Отдельный источник для этой формы пока не указан.')}
      </>;
      break;
  }

  const closeSection = () => {
    if (!activeId) return false;
    chooseSection();
    return true;
  };
  const readings = options.length > 1 && <View style={styles.row} testID="word-study-readings">
    {options.map((option, i) => {
      const optionKey = readingId(option);
      const term = option.termId && grammarTerm(option.termId, option);
      const title = option.ruleId && grammarTerm(option.ruleId, option) || term;
      return <View style={styles.row} key={optionKey}>
        <StudyButton compact title={`${i + 1}. ${title ? title.title : 'Вариант ИИ'}`}
          testID={`word-study-reading-${i}`} selected={option === reading} onPress={() => selectReading(optionKey)} />
        {title && <TermHelp id={title.id} title={title.title} />}
      </View>;
    })}
  </View>;
  const inScroll = compact || options.length > 2;
  return <>
    {child && <StudyFrame nested key={wordStudyKey(child.context)} {...child} unitNote={child.group ? unitNote : undefined}
      sessions={sessions} wordAt={wordAt} back={back} onLeave={onLeave} onClose={() => setChild(undefined)} />}
    {editingWord && <EditWordModal visible wordToEdit={editingWord} sentenceSource={chosen} onClose={() => setEditingWord(null)} />}
    <GrammarTerms embedded reading={projectedReading} subject={surface} language={context.language}>
    <CardPanel hidden={!!child || !!editingWord} back={back} onClose={onClose} closeSection={closeSection}>
      <View style={styles.header}>
        <Text style={[studyStyles.title, styles.title]}>{richMarker ? narrow ? 'Маркер' : 'Грамматический маркер' :
          construction ? narrow ? 'Конструкция' : 'Карточка конструкции' : narrow ? 'Словоформа' : 'Почему такая форма?'}</Text>
        <AiSourceBadge source={matchingAnswer?.structured?.source ?? getAiSourceForText(renderedAnswer ?? '')} />
      </View>
      {richMarker && <GrammarMarkerCard key={cell?.id} marker={marker} grammar={grammar} token={markerToken}
        span={[markerStart, markerStart + markerLength]} conditions={markerFormation?.conditions ?? []}
        context={context.sentence}
        contextOrigin={context.evidence?.corpusSource?.label ??
          (context.evidence?.source === 'generated' ? 'Предложение тренажёра, созданное ИИ' :
            context.evidence?.source === 'manual' ? 'Предложение из редактора' : 'Текущий учебный контекст')}
        note={cell?.part?.note} onBack={() => chooseSection()}
        testID={overlayForReading ? 'kazakh-morpheme-detail' : 'grammar-detail'} />}
      <View style={[styles.inner, richMarker && styles.hidden]} aria-hidden={!!richMarker}
        testID={overlayForReading ? 'kazakh-context-form' : construction ? 'construction-study' : undefined}>
        <GrammarStudyCard context={sentence} summary={<>{glossary}
          {unitNote && !info?.construction && <View style={styles.summary} testID="word-form-unit-note">{body(unitNote.title)}{body(unitNote.explanation)}
            {wholeGroup && <StudyButton compact title="Открыть сказуемое целиком" testID="word-study-construction"
              onPress={() => openChild(wholeGroup[0], wholeGroup)} />}</View>}
          {!grammar && renderedAnswer && <GrammarMarkdown onLinkPress={() => false} style={{ body: studyStyles.text }}>{renderedAnswer}</GrammarMarkdown>}
          {loadingKey && <Text accessibilityLiveRegion="polite" style={studyStyles.small}>Разбираем форму…</Text>}
        </>} sections={configuredSections} active={active} onChange={chooseSection}
          insideContext={compact} toolbar={inScroll ? readings : undefined}
          pinned={active?.id === 'compare' && thoughtView ? {
            intro: <View style={styles.group}><TermText style={studyStyles.title}>Изменить смысл</TermText>
              <WordThoughtIntro thought={thoughtView} source={sentence} /></View>,
            bar: <WordThoughtBar thought={thoughtView} />,
          } : undefined}
          header={<>
            <Text selectable style={[styles.word, (compact || narrow) && styles.compactWord]} testID="grammar-word">{grammar ? surface :
              <TokenFormParts token={context.token} languageCode={resolveLanguageCode(context.language) ?? ''} />}</Text>
            {grammar && <WordStudyMatrix words={cells} selected={activeId === 'marker' ? cell?.id : undefined}
              onSelect={chooseCell} overlay={!!overlayForReading} components={construction?.components.map(item => ({
                label: item.text, onPress: () => openChild(item.index),
              }))} />}
            {!inScroll && readings}
          </>}>
          {content}
        </GrammarStudyCard>
      </View>
      {!richMarker && !!error && <View style={styles.group}>
        <Text accessibilityRole="alert" style={studyStyles.warning}>{error}</Text>
        <StudyButton compact title="Повторить объяснение" onPress={() => requestExplanation(chosen, key)} />
      </View>}
      <View style={styles.row}>
        {!richMarker && currentWord && <StudyButton compact title={narrow ? 'Редактировать' : 'Редактировать слово'}
          accessibilityLabel="Редактировать слово" onPress={() => setEditingWord(currentWord)} />}
        {!richMarker && !nested && onRelations && <StudyButton compact title={narrow ? 'Связи' : 'Связи в предложении'}
          accessibilityLabel="Связи в предложении" testID="word-study-relations" onPress={onRelations} />}
        {!richMarker && <StudyButton compact title={nested ? backTitle ?? 'Назад к конструкции' : 'Закрыть'} onPress={onClose} />}
      </View>
    </CardPanel>
    </GrammarTerms>
  </>;
}

function CardPanel({ onClose, closeSection, children, hidden, back }: React.PropsWithChildren<{
  onClose: () => void; closeSection: () => boolean; hidden: boolean;
  back: React.RefObject<(() => void) | null>;
}>) {
  const terms = useGrammarTerms();
  useLayoutEffect(() => {
    if (hidden) return;
    const handle = () => { if (!terms?.back() && !closeSection()) onClose(); };
    back.current = handle;
    return () => { if (back.current === handle) back.current = null; };
  }, [hidden, onClose, closeSection, terms, back]);
  return <View style={[styles.card, hidden && styles.hidden]} aria-hidden={hidden}
    accessibilityViewIsModal={!hidden} testID={hidden ? undefined : 'word-form-modal'}>{children}{terms?.layer}</View>;
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(23,32,51,0.48)', justifyContent: 'center', padding: 10 },
  card: { width: '100%', height: '94%', maxWidth: 510, alignSelf: 'center', backgroundColor: UI.surface,
    borderRadius: 14, padding: 12, gap: 6 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { flex: 1 },
  inner: { flex: 1, minHeight: 0 },
  hidden: { display: 'none' },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 5 },
  group: { gap: 5 },
  summary: { gap: 4, paddingVertical: 6 },
  word: { fontSize: 29, fontWeight: '700', color: UI.text, lineHeight: 38 },
  compactWord: { fontSize: 21, lineHeight: 28 },
  translation: { fontSize: 17, fontWeight: '600', color: UI.text },
  focus: { fontWeight: '700', color: UI.text, backgroundColor: '#FFE9CB' },
  variant: { flexDirection: 'row', gap: 8, backgroundColor: UI.subtle, padding: 8, borderRadius: 7 },
  chosenVariant: { backgroundColor: '#FFF4E6' },
  ending: { fontWeight: '700', color: UI.text, minWidth: 42 },
  variantDetails: { flex: 1, gap: 3 },
  message: { backgroundColor: UI.subtle, borderRadius: 8, padding: 8, gap: 3 },
});

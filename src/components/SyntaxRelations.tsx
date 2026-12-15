import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { Sentence } from '../models/types';
import { ACCENT, UI } from '../constants/theme';
import { ROLE_TRANSLATIONS } from '../constants/sentencePresentation';
import type { KazakhSentenceOverlay } from '../services/kazakhGrammarOverlay';
import { knowledgeLimit } from '../services/knowledgeLimits';
import { readingId } from '../services/grammarExplanation';
import { constructionStudy, projectWordStudy, wordStudyKey } from '../services/wordCardStudy';
import type { WordFormContext } from '../services/wordFormExplanation';
import type { WordFormReading } from '../services/wordFormGrammar';
import {
  clauseOf, defaultCentre, projectRelations, relationGroups, sentenceRelations, type RelationView, type SyntaxRelation,
} from '../services/syntaxRelations';
import CompactAction from './CompactAction';
import { GrammarTerms, TermText, useGrammarTerms } from './GrammarTerms';
import { StudyButton, studyStyles } from './StudyUI';
import WordFormModal, { type WordStudySession } from './WordFormModal';

/** Kept by the trainer per sentence, so a return finds the same centre and path. */
export interface RelationsMemory { centre: number[]; history: number[][] }

export type CardFor = (index: number) => Omit<React.ComponentProps<typeof WordFormModal>, 'onClose' | 'onRelations'> | undefined;

/** The reading of a word chosen in its card in this session, else the first local reading. */
export function chosenReading(context: WordFormContext, sessions: Map<string, WordStudySession>, group?: number[]): WordFormReading | undefined {
  const projected = projectWordStudy(context);
  if (!projected) return;
  const construction = constructionStudy(context, projected, group);
  const identity = construction?.context ?? context;
  const key = wordStudyKey(identity) + JSON.stringify(construction?.components.map(item => item.span) ?? null);
  const options = ((construction?.form ?? projected.form)?.readings ?? []).filter(reading => !reading.model);
  const selected = sessions.get(key)?.reading;
  return options.find(reading => readingId(reading) === selected) ?? options[0];
}

/** Relations exist for this sentence (card links or the Kazakh overlay). */
export const hasRelations = (sentence: Sentence, overlay?: KazakhSentenceOverlay) =>
  sentenceRelations(sentence, overlay).some(relation => relation.level !== 'internal');

const DIRECTION_HINT: Record<RelationView['direction'], string> = {
  toDependent: 'зависимое слово', toHead: 'главное слово', inside: 'внутри конструкции',
};
const ORIGIN: Record<string, string> = {
  authored: 'Вопрос записан автором карточки.',
  data: 'Вопрос взят из описания типа связи в локальной разметке.',
  template: 'Вопрос составлен по редакционному шаблону типа связи с формой сказуемого из этого предложения.',
};

function Panel({ sentence, overlay, cardFor, sessions, memory, initialCentre, onClose, back }: {
  sentence: Sentence; overlay?: KazakhSentenceOverlay; cardFor: CardFor; sessions: Map<string, WordStudySession>;
  memory: Map<string, RelationsMemory>; initialCentre?: number[]; onClose: () => void; back: React.RefObject<(() => void) | null>;
}) {
  const terms = useGrammarTerms();
  const tokens = sentence.words;
  const readingAt = useCallback((index: number) => {
    const props = cardFor(index);
    return props ? chosenReading(props.context, sessions, props.group) : undefined;
  }, [cardFor, sessions]);
  const relations = useMemo(() => sentenceRelations(sentence, overlay, readingAt), [sentence, overlay, readingAt]);
  const groups = useMemo(() => relationGroups(relations), [relations]);
  const [state, setState] = useState<RelationsMemory>(() => {
    const saved = memory.get(sentence.id);
    if (initialCentre) return { centre: initialCentre, history: saved && saved.centre.join() !== initialCentre.join() ? [saved.centre] : [] };
    return saved ?? { centre: defaultCentre(relations, overlay) ?? [0], history: [] };
  });
  const [details, setDetails] = useState(false);
  const [card, setCard] = useState<number>();
  // A card visit or a reading choice inside it re-projects the relations on return.
  const [revision, setRevision] = useState(0);
  const remember = (next: RelationsMemory) => { memory.set(sentence.id, next); setState(next); };
  const move = (centre: number[]) => {
    if (centre.join() === state.centre.join()) return;
    remember({ centre, history: [...state.history, state.centre] });
  };
  const goBack = () => remember({ centre: state.history.at(-1)!, history: state.history.slice(0, -1) });
  memory.set(sentence.id, state);
  const views = useMemo(() => projectRelations(relations, state.centre, sentence, overlay, readingAt),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [relations, state.centre, sentence, overlay, readingAt, revision]);
  const clause = clauseOf(overlay, state.centre);
  useLayoutEffect(() => {
    const handle = () => {
      if (terms?.back()) return;
      if (details) setDetails(false);
      else if (state.history.length) goBack();
      else onClose();
    };
    back.current = handle;
    return () => { if (back.current === handle) back.current = null; };
  });

  const text = (span: number[]) => span.map(index => tokens[index].text.replace(/[.,!?;:]/gu, '')).join(' ');
  // F-D3-4 (UI-01F): a span of several words gets only the glosses of its words; the meaning of the whole is not
  // established here (C2: the whole never inherits a component's meaning), so the text says it is word by word.
  const translation = (span: number[]) => {
    const glosses = span.map(index => tokens[index].translation?.trim()).filter(Boolean);
    return !glosses.length ? '' : span.length > 1 ? `пословно: ${glosses.join(' + ')}` : glosses[0]!;
  };
  const single = state.centre.length === 1 ? state.centre[0] : undefined;
  const limits = [...new Set([...views.flatMap(view => view.limitIds),
    ...(views.length ? ['relation-alternatives'] : []), ...(state.centre.length > 1 ? ['construction-meaning'] : [])])]
    .map(id => knowledgeLimit(id)).filter(Boolean);
  const clauseRelation = clause && (clause.clause.relation === 'root' ? 'главная часть'
    : `${clause.clause.relation?.startsWith('coordinate') ? 'сочинённая часть' : 'зависимая часть'}: ${relationTitle(clause.clause.relation ?? '') ?? 'связь с главной частью'}`);
  const cardProps = card === undefined ? undefined : cardFor(card);

  return <>
    <View style={styles.card} testID="syntax-relations" accessibilityViewIsModal>
      <TermText style={studyStyles.title}>Связи в предложении</TermText>
      {/* UI-01F (F-D3-3): the centre (child 1) stays in view while the relations below it scroll. The token rows
          are one child, so the index is the same on native (toArray) and web (Children.map). */}
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" testID="syntax-relations-scroll"
        stickyHeaderIndices={[1]}>
        <View style={styles.tokenRows}>
        <View style={styles.tokens} testID="syntax-tokens">
          {tokens.map((token, index) => <CompactAction key={index} testID={`syntax-token-${index}`} aria-pressed={single === index}
            accessibilityLabel={`Сделать центром «${token.text}»`} accessibilityState={{ selected: single === index }}
            onPress={() => move([index])}
            surfaceStyle={[styles.token, state.centre.includes(index) && styles.tokenInCentre, single === index && styles.tokenCentre]}>
            <Text style={[styles.tokenText, single === index && styles.tokenCentreText]}>{token.text.replace(/[.,!?;:]/gu, '')}</Text>
          </CompactAction>)}
        </View>
        {!!groups.length && <View style={styles.tokens}>
          <Text style={studyStyles.small}>Конструкции:</Text>
          {groups.map(group => <StudyButton key={group.join()} compact wrap testID={`syntax-group-${group.join('-')}`}
            selected={group.join() === state.centre.join()} title={text(group)} onPress={() => move(group)} />)}
        </View>}
        </View>

        <View style={styles.centre} testID="syntax-centre">
          <Text style={studyStyles.small}>{state.centre.length > 1 ? 'Центр · конструкция' : 'Центр'}</Text>
          <Text style={styles.centreWord} testID="syntax-centre-word">{text(state.centre)}</Text>
          {!!translation(state.centre) && <Text style={studyStyles.text} testID="syntax-centre-translation">{translation(state.centre)}</Text>}
          {state.centre.length > 1 && <Text style={studyStyles.small} testID="syntax-centre-whole">
            Значение целой конструкции здесь не устанавливается; оно — в карточке конструкции, если подтверждено источником.</Text>}
          {single !== undefined && <Text style={studyStyles.small}>{ROLE_TRANSLATIONS[tokens[single].role]}</Text>}
          {clause && <Text style={studyStyles.small} testID="syntax-clause">
            {`Часть ${clause.index + 1} из ${clause.count} · ${clauseRelation}`}</Text>}
          <View style={styles.row}>
            {single !== undefined && cardFor(single) && <StudyButton compact title="Карточка слова" testID="syntax-centre-card"
              onPress={() => setCard(single)} />}
            {!!state.history.length && <StudyButton compact wrap testID="syntax-back"
              title={`Назад к «${text(state.history.at(-1)!)}»`} onPress={goBack} />}
          </View>
        </View>

        {views.length ? views.map(view => <RelationItem key={view.relation.id + view.direction} view={view} centre={text(state.centre)}
          partner={text(view.partner)} partnerRu={translation(view.partner)} through={view.through && text(view.through)}
          onMove={() => move(view.partner)} onCard={view.partner.length === 1 && cardFor(view.partner[0]) ? () => setCard(view.partner[0]) : undefined} />)
          : <Text style={styles.limit} testID="syntax-none">
            {`Для «${text(state.centre)}» в данных разбора нет непосредственных связей. Связь не придумывается.`}</Text>}

        <StudyButton compact title={details ? 'Скрыть основания' : 'Основания и ограничения'} selected={details}
          testID="syntax-details-toggle" onPress={() => setDetails(value => !value)} />
        {details && <View style={styles.details} testID="syntax-details">
          {views.map(view => <View key={view.relation.id + view.direction} style={styles.detail}>
            <Text style={studyStyles.small}>{`«${text(view.relation.head)}» → «${text(view.relation.dependent)}» · направление в данных: от главного к зависимому`}</Text>
            {!!view.relation.evidence && <Text style={studyStyles.small}>{`Основание: ${view.relation.evidence}`}</Text>}
            {view.topic && <TermText style={studyStyles.small}>{`Тема грамматики: ${view.topic.title}`}</TermText>}
            {view.questionOrigin && <Text style={studyStyles.small}>{ORIGIN[view.questionOrigin]}</Text>}
            <Text style={studyStyles.small}>{view.certainty}</Text>
          </View>)}
          {limits.map(limit => <Text key={limit!.id} style={studyStyles.small} testID={`syntax-registry-${limit!.id}`}>
            {`Реестр ограничений · ${limit!.title}. ${limit!.statement}`}</Text>)}
          <Text style={studyStyles.small}>Исходное предложение, разбор, прогресс и словарь не изменяются.</Text>
        </View>}
      </ScrollView>
      <View style={styles.row}>
        <StudyButton compact title="Закрыть" testID="syntax-close" onPress={onClose} />
      </View>
      {terms?.layer}
    </View>
    {cardProps && <WordFormModal {...cardProps}
      onClose={() => { setCard(undefined); setRevision(value => value + 1); }}
      onRelations={() => { const index = card!; setCard(undefined); setRevision(value => value + 1); move([index]); }} />}
  </>;
}

const relationTitle = (relation: string) => ({
  cause: 'причина', condition: 'условие', temporal_clause: 'время', concession: 'уступка', relative: 'определительная',
  coordinate_additive: 'сочинение', coordinate_contrast: 'противопоставление', coordinate_result: 'следствие',
  preceding_converb: 'предшествующее действие', simultaneous_or_resulting_state: 'сопутствующее действие',
  reported_content: 'передаваемая речь',
} as Record<string, string>)[relation];

function RelationItem({ view, centre, partner, partnerRu, through, onMove, onCard }: {
  view: RelationView; centre: string; partner: string; partnerRu: string; through?: string; onMove: () => void; onCard?: () => void;
}) {
  const id = view.relation.id;
  return <View style={[styles.relation, view.relation.level === 'clause' && styles.clauseRelation]} testID={`syntax-relation-${id}`}
    aria-label={`${view.direction} ${id}`}>
    <Text style={studyStyles.small}>{`${view.relation.level === 'clause' ? 'Связь частей предложения' : view.relation.level === 'internal'
      ? 'Внутри конструкции' : 'Связь слов'} · ${DIRECTION_HINT[view.direction]}${through ? ` · через конструкцию «${through}»` : ''}`}</Text>
    <View style={styles.flow}>
      <Text style={styles.flowWord}>{through ?? centre}</Text>
      <Text style={styles.arrow}>→</Text>
      {view.question ? <Text style={styles.question} testID={`syntax-question-${id}`}>{view.question}</Text>
        : <Text style={studyStyles.small} testID={`syntax-no-question-${id}`}>{view.conflict ? 'связь не подтверждается' : 'вопрос не задаётся'}</Text>}
      <Text style={styles.arrow}>→</Text>
      <StudyButton compact wrap testID={`syntax-partner-${id}`} title={partnerRu ? `${partner} · ${partnerRu}` : partner} onPress={onMove} />
    </View>
    {view.conflict ? <Text style={styles.limit} testID={`syntax-conflict-${id}`}>{view.conflict}</Text> : null}
    {!view.question && !view.conflict && <Text style={studyStyles.small}>{view.description}</Text>}
    <TermText style={studyStyles.small}>{`Содержание: ${view.meaning}`}</TermText>
    <TermText style={studyStyles.small}>{`Синтаксическая связь: ${view.syntax}`}</TermText>
    {view.expression.length ? view.expression.map(item => <TermText key={item.text} style={studyStyles.small} termId={undefined}>
      {`Выражение: ${item.text}`}</TermText>) : <Text style={studyStyles.small}>Выражение: в данных не размечено</Text>}
    <Text style={[studyStyles.small, view.relation.status === 'proposed' && styles.proposed]} testID={`syntax-certainty-${id}`}>
      {view.relation.status === 'proposed' ? `Предложено · ${view.certainty}` : view.certainty}</Text>
    {onCard && <StudyButton compact wrap testID={`syntax-partner-card-${id}`} title={`Карточка «${partner}»`} onPress={onCard} />}
  </View>;
}

/** UI-01D3: two-way relations around a chosen centre. The data direction, the source sentence and progress stay unchanged. */
export default function SyntaxRelationsModal(props: {
  sentence: Sentence; overlay?: KazakhSentenceOverlay; cardFor: CardFor; sessions: Map<string, WordStudySession>;
  memory: Map<string, RelationsMemory>; initialCentre?: number[]; language: string; onClose: () => void;
}) {
  const back = useRef<(() => void) | null>(null);
  return <Modal visible transparent animationType="fade" onRequestClose={() => (back.current ?? props.onClose)()}>
    <View style={styles.overlay}>
      <GrammarTerms embedded language={props.language} subject="Связи в предложении">
        <Panel key={props.sentence.id} {...props} back={back} />
      </GrammarTerms>
    </View>
  </Modal>;
}

export type { SyntaxRelation };

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(23,32,51,0.48)', justifyContent: 'center', padding: 10 },
  card: { width: '100%', height: '94%', maxWidth: 510, alignSelf: 'center', backgroundColor: UI.surface, borderRadius: 14, padding: 12, gap: 6 },
  scroll: { flex: 1, minHeight: 0 },
  content: { gap: 8, paddingBottom: 12 },
  tokenRows: { gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 6 },
  tokens: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 6 },
  token: { borderRadius: 8, borderWidth: 1, borderColor: UI.border, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: UI.surface },
  tokenInCentre: { borderColor: ACCENT },
  tokenCentre: { backgroundColor: ACCENT, borderColor: ACCENT },
  tokenText: { fontSize: 16, lineHeight: 22, color: UI.text, fontWeight: '600' },
  tokenCentreText: { color: UI.onAccent },
  centre: { gap: 2, padding: 10, borderRadius: 10, backgroundColor: UI.subtle },
  centreWord: { fontSize: 20, lineHeight: 26, fontWeight: '700', color: UI.text },
  relation: { gap: 3, paddingVertical: 8, borderTopWidth: 1, borderTopColor: UI.border },
  clauseRelation: { borderLeftWidth: 3, borderLeftColor: UI.border, paddingLeft: 8 },
  flow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 6 },
  flowWord: { fontSize: 15, lineHeight: 21, fontWeight: '600', color: UI.text },
  arrow: { fontSize: 15, lineHeight: 21, color: UI.muted },
  question: { fontSize: 16, lineHeight: 22, fontWeight: '700', color: UI.text, flexShrink: 1 },
  proposed: { fontStyle: 'italic' },
  limit: { fontSize: 13, lineHeight: 19, color: UI.text, backgroundColor: UI.subtle, padding: 8, borderRadius: 8 },
  details: { gap: 6, padding: 8, borderRadius: 8, backgroundColor: UI.subtle },
  detail: { gap: 2 },
});

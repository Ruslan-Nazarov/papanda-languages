import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { UI } from '../constants/theme';
import type { Sentence } from '../models/types';
import { knowledgeLimit, SENTENCE_SCOPE_LIMITS } from '../services/knowledgeLimits';
import {
  applyAlternative, applySlot, realizeSentence, selectedSlot, sentenceSlot, sentenceThoughtSubject,
  type SentenceResult, type SentenceState, type SentenceSubject,
} from '../services/sentenceThought';
import CompactAction from './CompactAction';
import { GrammarTerms, TermText, useGrammarTerms } from './GrammarTerms';
import { StudyButton, studyStyles } from './StudyUI';
import { BeforeAfter } from './WordThought';
import WordStudyMatrix, { readingCells, type MatrixCell } from './WordStudyMatrix';

/** Boundaries stay in the main view; routine verification is in the details. */
const BOUNDARY: Partial<Record<SentenceResult['status'], string>> = {
  insufficient: 'Недостаточно знания для этого изменения. Новое предложение не выдаётся.',
  incompatible: 'Выбранное сочетание несовместимо с другими словами предложения. Новое предложение не выдаётся.',
};
const VERIFIED: Record<SentenceResult['status'], string> = {
  supported: 'Каждая изменённая форма построена движком D1 и прочитана анализатором обратно в новом предложении.',
  alternatives: 'Формы построены и прочитаны обратно. Значение одного слова неоднозначно: можно выбрать другое прочтение.',
  insufficient: 'Изменение не выдано как проверенное: в базе нет нужного правила или формы.',
  incompatible: 'Изменение не выдано: сочетание противоречит другим словам предложения.',
};
const CONTENT_GAP = 6;
const KIND_TERMS: Record<string, string | undefined> = { subject: 'person', predicate: 'person', auxiliary: 'actualPresent', possessive: 'possessive', genitive: 'genitive' };

export function useSentenceThought(sentence: Sentence) {
  const subject = useMemo(() => sentenceThoughtSubject(sentence), [sentence]);
  const [state, setState] = useState<SentenceState | undefined>(subject?.initial);
  const [open, setOpen] = useState<string>();
  const [lastSlot, setLastSlot] = useState<string>();
  const current = state ?? subject?.initial;
  const result = useMemo(() => subject && current ? realizeSentence(subject, current) : undefined, [subject, current]);
  return {
    subject, state: current, result, open, setOpen, lastSlot,
    choose: (slot: string, value: string) => { if (current) { setState(applySlot(current, slot, value)); setLastSlot(slot); } },
    apply: (alternative: SentenceResult['alternatives'][number]) => { if (current) { setState(applyAlternative(current, alternative.apply)); setOpen(undefined); } },
    reset: () => { setState(subject?.initial); setOpen(undefined); setLastSlot(undefined); },
  };
}
type Controller = ReturnType<typeof useSentenceThought>;

/** The new sentence with every changed word marked by its new range (K10). */
function MarkedSentence({ text, ranges, testID }: { text: string; ranges: [number, number][]; testID?: string }) {
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  [...ranges].sort((a, b) => a[0] - b[0]).forEach(([start, end], i) => {
    if (start > cursor) parts.push(text.slice(cursor, start));
    parts.push(<Text key={i} style={styles.changed}>{text.slice(start, end)}</Text>);
    cursor = end;
  });
  parts.push(text.slice(cursor));
  return <Text style={styles.kazakh} testID={testID}>{parts}</Text>;
}

function SourceBox({ subject }: { subject: SentenceSubject }) {
  return <View style={styles.sourceBox} testID="sentence-thought-source">
    <Text style={styles.boxLabel}>Исходное предложение · не меняется</Text>
    <Text style={styles.kazakh} selectable testID="sentence-thought-original">{subject.sentence.sentence}</Text>
    {!!subject.sentence.literalTranslation?.trim() && <Text style={studyStyles.small} testID="sentence-thought-original-translation">
      {subject.sentence.literalTranslation.trim()}</Text>}
  </View>;
}

/** The Russian thought; every changeable part is a chip that opens the single selector. Pinned while the results scroll. */
function ThoughtBar({ thought }: { thought: Controller }) {
  const { subject, result, open, setOpen, lastSlot } = thought;
  if (!subject || !result) return null;
  return <View style={styles.bar} testID="sentence-thought-bar">
    {/* While the selector is open the prompt gives way to it; reset returns with the prompt. */}
    {!open && <View style={styles.headerRow}>
      <Text style={[studyStyles.small, styles.prompt]}>Нажмите на часть мысли, которую хотите изменить</Text>
      <StudyButton compact title="Сбросить" disabled={result.pristine} onPress={thought.reset} testID="sentence-thought-reset" />
    </View>}
    <View style={styles.thought} testID="sentence-thought-phrase" accessibilityRole="text">
      {result.thought.map((fragment, index) => fragment.slot
        ? <CompactAction key={index} testID={`sentence-thought-slot-${fragment.slot}`}
          accessibilityLabel={`${sentenceSlot(subject, fragment.slot).title}: ${fragment.text}`}
          aria-expanded={open === fragment.slot} accessibilityState={{ expanded: open === fragment.slot }}
          onPress={() => setOpen(open === fragment.slot ? undefined : fragment.slot)}
          surfaceStyle={[styles.chip, open === fragment.slot && styles.chipOpen, lastSlot === fragment.slot && styles.chipChanged]}>
          <Text style={styles.chipText}>{fragment.text} ▾</Text>
        </CompactAction>
        : <Text key={index} style={styles.chipText}>{fragment.text}</Text>)}
    </View>
  </View>;
}

/**
 * The single selector sits at the bottom of the card, outside the scrolled results, and scrolls itself:
 * with large text it never pushes the pinned thought or its own «Готово» out of reach.
 */
function Selector({ thought }: { thought: Controller }) {
  const { subject, state, open, setOpen } = thought;
  if (!subject || !state || !open) return null;
  const choice = sentenceSlot(subject, open);
  const selected = selectedSlot(state, open);
  const groups = [...new Set(choice.options.map(option => option.group ?? ''))];
  return <View style={styles.selector} testID="sentence-thought-selector">
    <View style={styles.selectorHead}>
      <Text style={styles.selectorTitle}>{choice.title}</Text>
      <StudyButton compact title="Готово" onPress={() => setOpen(undefined)} testID="sentence-thought-selector-close" />
    </View>
    <ScrollView style={styles.selectorScroll} contentContainerStyle={styles.selectorContent} keyboardShouldPersistTaps="handled">
      {groups.map(group => <View key={group} style={styles.optionGroup}>
        {!!group && <Text style={studyStyles.small}>{group}</Text>}
        <View style={styles.options}>
          {choice.options.filter(option => (option.group ?? '') === group).map(option => <StudyButton key={option.value} compact wrap
            title={option.label} testID={`sentence-thought-option-${option.value}`} selected={selected.includes(option.value)}
            onPress={() => thought.choose(open, option.value)} />)}
        </View>
      </View>)}
      {choice.boundaries.map(boundary => <Text key={boundary} style={styles.limit} testID="sentence-thought-boundary">
        {`Граница знания: ${boundary}`}</Text>)}
    </ScrollView>
  </View>;
}

function Results({ thought }: { thought: Controller }) {
  const { result } = thought;
  const [details, setDetails] = useState(false);
  const [cell, setCell] = useState<{ index: number; cell: MatrixCell }>();
  // A new result replaces the forms: an opened morpheme of the previous one is closed.
  useEffect(() => setCell(undefined), [result]);
  if (!result) return null;
  return <View style={styles.result} testID="sentence-thought-result">
    {result.pristine && <Text style={studyStyles.small} testID="sentence-thought-hint">
      Измените лицо, время или отрицание в мысли выше. Ниже появится новое предложение и цепочка зависимых изменений.</Text>}
    {BOUNDARY[result.status] && <Text style={styles.limit} testID="sentence-thought-status">{BOUNDARY[result.status]}</Text>}
    {!result.pristine && result.text && <View style={styles.newBox} testID="sentence-thought-new">
      <Text style={styles.boxLabel}>Новое предложение · учебный эксперимент, не из текста</Text>
      <MarkedSentence text={result.text} ranges={result.changes.map(change => change.newRange)} testID="sentence-thought-new-text" />
      {result.translation && <Text style={studyStyles.text} testID="sentence-thought-translation">{result.translation.text}</Text>}
      {result.translation && !result.translation.complete && <Text style={studyStyles.small}>
        Перевод неполный: часть слов не согласована, в квадратных скобках — казахская форма.</Text>}
    </View>}
    {!result.pristine && !!result.text && !!result.changes.length && <View style={styles.group} testID="sentence-thought-changes">
      <Text style={styles.heading}>Что изменилось и почему</Text>
      {result.changes.map(change => <View key={change.index} style={styles.change} testID={`sentence-thought-change-${change.index}`}>
        <TermText style={styles.changeTitle} termId={KIND_TERMS[change.kind]}>{change.title}</TermText>
        <BeforeAfter before={change.before} after={change.after} />
        {change.reading && <WordStudyMatrix words={readingCells(thought.subject!.grammar, change.reading)}
          selected={cell?.index === change.index ? cell.cell.id : undefined}
          onSelect={selectedCell => setCell(cell?.index === change.index && cell.cell.id === selectedCell.id ? undefined : { index: change.index, cell: selectedCell })} />}
        {cell?.index === change.index && <View style={styles.cell} testID="sentence-thought-cell">
          <TermText style={studyStyles.text} termId={cell.cell.termId}>{cell.cell.title}</TermText>
          {cell.cell.details.map(detail => <TermText key={detail} style={studyStyles.small}>{detail}</TermText>)}
        </View>}
        <Text style={studyStyles.small} testID="sentence-thought-chain">{change.chain.join(' → ')}</Text>
        {change.reasons.map((reason, i) => <View key={i} style={[styles.reason, reason.dependent && styles.dependent]}
          testID={reason.dependent ? 'sentence-thought-dependent' : 'sentence-thought-reason'}>
          <TermText style={studyStyles.small}>{`${reason.dependent ? 'Следствие · ' : ''}${reason.text}`}</TermText>
          {reason.conditions.map(condition => <TermText key={condition} style={studyStyles.small}>{condition}</TermText>)}
        </View>)}
      </View>)}
    </View>}
    {!result.pristine && !!result.text && !!result.unchanged.length && <View style={styles.group} testID="sentence-thought-unchanged">
      <Text style={styles.heading}>Что не изменилось</Text>
      {result.unchanged.map(note => <Text key={note} style={studyStyles.small}>{note}</Text>)}
    </View>}
    {result.limits.map(limit => <Text key={limit} style={styles.limit} testID="sentence-thought-limit">{limit}</Text>)}
    {result.alternatives.map(alternative => <View key={alternative.label} style={styles.change} testID="sentence-thought-alternative">
      <Text style={styles.changeTitle}>{`Другое прочтение: ${alternative.label}`}</Text>
      <Text style={studyStyles.small}>{alternative.note}</Text>
      <StudyButton compact title={`Выбрать: ${alternative.label}`} onPress={() => thought.apply(alternative)} />
    </View>)}
    {!result.pristine && <StudyButton compact title={details ? 'Скрыть проверку и основание' : 'Проверка и основание'} selected={details}
      onPress={() => setDetails(value => !value)} testID="sentence-thought-details-toggle" />}
    {details && !result.pristine && <View style={styles.details} testID="sentence-thought-details">
      <Text style={studyStyles.small} testID="sentence-thought-verification">{VERIFIED[result.status]}</Text>
      {result.checks.map(check => <Text key={check.index} style={studyStyles.small} testID="sentence-thought-check">
        {`${check.ok ? '✓' : '✗'} «${check.text}»: ${check.how}`}</Text>)}
      {result.changes.map(change => <Text key={change.index} style={studyStyles.small} testID="sentence-thought-range">
        {`«${change.before}» [${change.oldRange.join('–')}] → «${change.after}» [${change.newRange.join('–')}]`}</Text>)}
      {result.translation && <Text style={studyStyles.small}>{`Перевод: ${result.translation.origin}`}</Text>}
      <Text style={studyStyles.small}>Прогресс, словарь и исходное предложение не изменяются.</Text>
      {result.limitIds.map(id => knowledgeLimit(id)).filter(Boolean).map(limit => <Text key={limit!.id} style={studyStyles.small}
        testID={`sentence-thought-registry-${limit!.id}`}>{`Реестр ограничений · ${limit!.title}. ${limit!.statement}`}</Text>)}
      <Text style={studyStyles.small} testID="sentence-thought-scope">{`Граница конструктора: не строятся ${SENTENCE_SCOPE_LIMITS
        .map(id => SCOPE_TEXT[id]).join('; ')}. Записи реестра: ${SENTENCE_SCOPE_LIMITS.map(id => knowledgeLimit(id)!.title).join(', ')}.`}</Text>
    </View>}
  </View>;
}

/** What the sentence constructor does not change, by registry entry. */
const SCOPE_TEXT: Record<typeof SENTENCE_SCOPE_LIMITS[number], string> = {
  'tense-coverage': 'времена, кроме настояще-будущего и прошедшего категорического (в том числе собственно-настоящее)',
  'sentence-number': 'изменения числа слов предложения',
  'sentence-relation': 'изменения отношения (падежа по управлению глагола)',
  'compound-predicate': 'время, отрицание и состав составного сказуемого',
  'anaphora': 'зависимые изменения в других частях сложного предложения',
};

function Panel({ sentence, onClose, back }: { sentence: Sentence; onClose: () => void; back: React.RefObject<(() => void) | null> }) {
  const thought = useSentenceThought(sentence);
  const terms = useGrammarTerms();
  const { open, setOpen } = thought;
  // When the selector opens below, keep the whole thought bar inside the shrunken scroll area.
  const scroll = useRef<ScrollView>(null);
  const offset = useRef(0);
  const [area, setArea] = useState(0);
  const [bar, setBar] = useState({ top: 0, height: 0 });
  useEffect(() => {
    if (!open || !area || !bar.height) return;
    // Pin the bar at the top of the results instead of leaving it cut off at the bottom edge.
    const frame = requestAnimationFrame(() => {
      if (Math.max(offset.current, bar.top) + bar.height > offset.current + area) scroll.current?.scrollTo({ y: bar.top, animated: false });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, area, bar]);
  useLayoutEffect(() => {
    const handle = () => { if (terms?.back()) return; if (open) setOpen(undefined); else onClose(); };
    back.current = handle;
    return () => { if (back.current === handle) back.current = null; };
  }, [terms, open, setOpen, onClose, back]);
  return <View style={styles.card} testID="sentence-thought" accessibilityViewIsModal>
    <TermText style={studyStyles.title}>Изменить предложение</TermText>
    {thought.subject ? <ScrollView ref={scroll} style={styles.scroll} keyboardShouldPersistTaps="handled" stickyHeaderIndices={[1]}
      onLayout={event => setArea(event.nativeEvent.layout.height)} scrollEventThrottle={32}
      onScroll={event => { offset.current = event.nativeEvent.contentOffset.y; }}
      contentContainerStyle={styles.content} testID="sentence-thought-scroll">
      {/* The sticky bar is wrapped on web, so its natural top is measured from the intro above it. */}
      <View style={styles.intro} onLayout={({ nativeEvent: { layout } }) => {
        const top = layout.y + layout.height + CONTENT_GAP;
        if (top !== bar.top) setBar(current => ({ ...current, top }));
      }}><SourceBox subject={thought.subject} /></View>
      <View style={styles.pinned} testID="sentence-thought-pinned" onLayout={({ nativeEvent: { layout } }) => {
        if (layout.height !== bar.height) setBar(current => ({ ...current, height: layout.height }));
      }}><ThoughtBar thought={thought} /></View>
      <View><Results thought={thought} /></View>
    </ScrollView> : <Text style={styles.limit} testID="sentence-thought-status">
      Для этого предложения нет локального разбора. Преобразование не выполняется.</Text>}
    <Selector thought={thought} />
    <View style={styles.row}>
      <StudyButton compact title="Закрыть" onPress={onClose} testID="sentence-thought-close" />
    </View>
    {terms?.layer}
  </View>;
}

/** UI-01D2: change the whole thought of a sentence. The source sentence, progress and dictionary stay unchanged. */
export default function SentenceThoughtModal({ sentence, onClose }: { sentence: Sentence; onClose: () => void }) {
  const back = useRef<(() => void) | null>(null);
  return <Modal visible transparent animationType="fade" onRequestClose={() => (back.current ?? onClose)()}>
    <View style={styles.overlay}>
      <GrammarTerms embedded language="kz" subject="Изменить предложение">
        <Panel key={sentence.id} sentence={sentence} onClose={onClose} back={back} />
      </GrammarTerms>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(23,32,51,0.48)', justifyContent: 'center', padding: 10 },
  card: { width: '100%', height: '94%', maxWidth: 510, alignSelf: 'center', backgroundColor: UI.surface, borderRadius: 14, padding: 12, gap: 6 },
  scroll: { flex: 1, minHeight: 0 },
  content: { gap: CONTENT_GAP, paddingBottom: 12 },
  intro: { paddingTop: 2 },
  pinned: { backgroundColor: UI.surface, zIndex: 2 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 5 },
  group: { gap: 6 },
  bar: { gap: 6, paddingVertical: 6, backgroundColor: UI.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: UI.border },
  headerRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 6 },
  prompt: { flexShrink: 1 },
  sourceBox: { gap: 4, padding: 8, borderRadius: 8, borderLeftWidth: 3, borderLeftColor: '#F59E0B', backgroundColor: UI.subtle },
  newBox: { gap: 4, padding: 8, borderRadius: 8, borderWidth: 1, borderStyle: 'dashed', borderColor: UI.muted },
  boxLabel: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: UI.muted },
  kazakh: { fontSize: 18, lineHeight: 26, color: UI.text },
  thought: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 4 },
  chip: { paddingHorizontal: 8, borderRadius: 8, backgroundColor: UI.subtle, borderWidth: 1, borderColor: UI.border },
  chipOpen: { borderColor: '#F59E0B', backgroundColor: '#FFF4E6' },
  chipChanged: { borderColor: '#F59E0B' },
  chipText: { fontSize: 17, lineHeight: 24, color: UI.text },
  selector: { maxHeight: '42%', flexShrink: 0, gap: 2, padding: 8, borderRadius: 10, backgroundColor: UI.subtle,
    borderTopWidth: 2, borderTopColor: '#F59E0B' },
  selectorHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 6 },
  selectorScroll: { flexShrink: 1, minHeight: 0 },
  selectorContent: { gap: 4 },
  selectorTitle: { flexShrink: 1, fontSize: 14, lineHeight: 20, fontWeight: '600', color: UI.text },
  optionGroup: { gap: 2 },
  options: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 6 },
  result: { gap: 8, paddingTop: 6 },
  heading: { fontSize: 16, lineHeight: 22, fontWeight: '700', color: UI.text },
  change: { gap: 4, paddingVertical: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: UI.border },
  changeTitle: { fontSize: 15, lineHeight: 22, fontWeight: '600', color: UI.text },
  reason: { gap: 2, paddingLeft: 8, borderLeftWidth: 2, borderLeftColor: UI.border },
  dependent: { borderLeftColor: '#F59E0B' },
  changed: { fontWeight: '700', backgroundColor: '#FFE9CB', textDecorationLine: 'underline' },
  limit: { color: '#9A3412', fontSize: 14, lineHeight: 21 },
  cell: { gap: 3, padding: 8, borderRadius: 8, backgroundColor: '#FFF4E6' },
  details: { gap: 4, padding: 8, borderRadius: 8, backgroundColor: UI.subtle },
});

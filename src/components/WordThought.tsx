import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { UI } from '../constants/theme';
import type { Grammar } from '../services/wordFormGrammar';
import { knowledgeLimit } from '../services/knowledgeLimits';
import {
  applyOption, realizeThought, selectedOption, slotOptions,
  type NominalThought, type Slot, type ThoughtResult, type ThoughtSubject,
} from '../services/wordThought';
import CompactAction from './CompactAction';
import { TermText } from './GrammarTerms';
import { StudyButton, studyStyles } from './StudyUI';
import WordStudyMatrix, { readingCells, type MatrixCell } from './WordStudyMatrix';

export const SLOT_TITLES: Record<Slot, string> = {
  actor: 'Кто действует', relation: 'Действие и отношение', possessor: 'Чей предмет', count: 'Сколько предметов',
  polarity: 'Утверждение или отрицание', time: 'Время',
};
/** Boundaries stay in the main view; the routine verification note lives in the details. */
const BOUNDARY: Partial<Record<ThoughtResult['status'], string>> = {
  insufficient: 'Недостаточно знания для этой комбинации.',
  incompatible: 'Это сочетание несовместимо с выбранным словом.',
};
const VERIFIED: Record<ThoughtResult['status'], string> = {
  supported: 'Форма построена движком и прочитана анализатором обратно с той же последовательностью правил.',
  alternatives: 'Форма построена движком и прочитана анализатором обратно. В этом контексте есть допустимая альтернатива.',
  insufficient: 'Форма не выдана: построить и проверить её по локальным правилам нельзя.',
  incompatible: 'Форма не выдана.',
};

/** Highlights the part of `after` that differs from `before`. */
export function changedRange(before: string, after: string): [number, number] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = after.length;
  let old = before.length;
  while (end > start && old > start && before[old - 1] === after[end - 1]) { end--; old--; }
  return [start, end];
}

export function Marked({ text, against, testID, style }: { text: string; against: string; testID?: string; style?: object }) {
  const [start, end] = changedRange(against, text);
  return <Text style={[styles.form, style]} testID={testID}>{text.slice(0, start)}
    {end > start && <Text style={styles.changed}>{text.slice(start, end)}</Text>}{text.slice(end)}</Text>;
}

/** «Было → Стало» as two full-width rows: long Kazakh forms keep their width and do not break inside a word. */
export function BeforeAfter({ before, after, testID, formTestID }: { before: string; after: string; testID?: string; formTestID?: string }) {
  return <View style={styles.compare} testID={testID}>
    <View style={styles.compareRow}><Text style={styles.compareLabel}>Было</Text>
      <Text style={styles.form}>{before}</Text></View>
    <View style={styles.compareRow}><Text style={styles.compareLabel}>Стало</Text>
      <Marked text={after} against={before} testID={formTestID} /></View>
  </View>;
}

export interface ThoughtController {
  subject: ThoughtSubject;
  grammar: Grammar;
  state: NominalThought;
  open?: Slot;
  setOpen: (slot?: Slot) => void;
  lastSlot?: Slot;
  result: ThoughtResult;
  cell?: MatrixCell;
  setCell: (cell?: MatrixCell) => void;
  choose: (slot: Slot, value: string) => void;
  apply: (patch: Partial<NominalThought>) => void;
  reset: () => void;
  pristine: boolean;
}

/** State of the experiment, shared by the pinned thought bar and the scrolled results. */
export function useWordThought(subject: ThoughtSubject | undefined, grammar: Grammar | undefined): ThoughtController | undefined {
  const [state, setState] = useState<NominalThought | undefined>(subject?.initial);
  const [open, setOpen] = useState<Slot>();
  const [cell, setCell] = useState<MatrixCell>();
  const [lastSlot, setLastSlot] = useState<Slot>();
  const [owner, setOwner] = useState(subject);
  // Another reading or word starts a new experiment; the source is never touched.
  if (owner !== subject) { setOwner(subject); setState(subject?.initial); setOpen(undefined); setCell(undefined); setLastSlot(undefined); }
  const current = owner === subject ? state : subject?.initial;
  const result = useMemo(() => subject && current ? realizeThought(subject, current) : undefined, [subject, current]);
  if (!subject || !grammar || !current || !result) return undefined;
  return {
    subject, grammar, state: current, open, setOpen, lastSlot, result, cell, setCell,
    choose: (slot, value) => { setState(applyOption(current, slot, value)); setLastSlot(slot); setCell(undefined); setOpen(undefined); },
    apply: patch => { setState({ ...current, ...patch }); setOpen(undefined); setCell(undefined); },
    reset: () => { setState(subject.initial); setOpen(undefined); setCell(undefined); setLastSlot(undefined); },
    pristine: JSON.stringify(current) === JSON.stringify(subject.initial),
  };
}

/** Unchanged source above the experiment. */
export function WordThoughtIntro({ thought, source }: { thought: ThoughtController; source?: React.ReactNode }) {
  return <View style={styles.group} testID="word-thought-intro">
    <View style={styles.sourceBox} testID="word-thought-source">
      <Text style={styles.boxLabel}>Исходное предложение · не меняется</Text>
      {source}
      <Text style={studyStyles.small}>Исходная форма · <Text style={styles.source} testID="word-thought-original">{thought.subject.original.text}</Text></Text>
    </View>
  </View>;
}

/** Clickable thought with reset and the single selector; pinned while the results scroll. */
export function WordThoughtBar({ thought }: { thought: ThoughtController }) {
  const { result, open, setOpen, lastSlot, subject, state } = thought;
  return <View style={styles.bar} testID="word-thought">
    <View style={styles.headerRow}>
      <Text style={[studyStyles.small, styles.prompt]}>Нажмите на то, что хотите изменить</Text>
      <StudyButton compact title="Сбросить" disabled={thought.pristine} onPress={thought.reset} testID="word-thought-reset" />
    </View>
    <View style={styles.thought} testID="word-thought-phrase" accessibilityRole="text">
      {result.thought.map((fragment, index) => fragment.slot
        ? <CompactAction key={index} testID={`word-thought-slot-${fragment.slot}`} accessibilityLabel={`${SLOT_TITLES[fragment.slot]}: ${fragment.text}`}
          aria-expanded={open === fragment.slot} accessibilityState={{ expanded: open === fragment.slot }}
          onPress={() => setOpen(open === fragment.slot ? undefined : fragment.slot)}
          surfaceStyle={[styles.chip, fragment.placeholder && styles.placeholder, open === fragment.slot && styles.chipOpen,
            lastSlot === fragment.slot && styles.chipChanged]}>
          <Text style={[styles.chipText, fragment.placeholder && styles.placeholderText]}>{fragment.text} ▾</Text>
        </CompactAction>
        : <Text key={index} style={styles.chipText}>{fragment.text}</Text>)}
    </View>
    {open && <View style={styles.selector} testID="word-thought-selector">
      <Text style={studyStyles.small}>{SLOT_TITLES[open]}</Text>
      <View style={styles.options}>
        {slotOptions(subject, open).map(option => <StudyButton key={option.value} compact title={option.label}
          testID={`word-thought-option-${option.value}`} selected={selectedOption(state, open) === option.value}
          onPress={() => thought.choose(open, option.value)} />)}
      </View>
    </View>}
  </View>;
}

/** Learning phrase, form, matrix, causes, limits; verification and basis in the collapsed details. */
export function WordThoughtResults({ thought }: { thought: ThoughtController }) {
  const { result, grammar, subject, cell, setCell } = thought;
  const [details, setDetails] = useState(false);
  const cells = useMemo(() => result.form ? readingCells(grammar, result.form.reading) : [], [grammar, result.form]);
  const original = subject.original.text.toLocaleLowerCase();
  return <View style={styles.result} testID="word-thought-result">
    {BOUNDARY[result.status] && <Text style={styles.limit} testID="word-thought-status">{BOUNDARY[result.status]}</Text>}
    {result.kazakh && <View style={styles.phraseBox} testID="word-thought-learning">
      <Text style={styles.boxLabel}>Учебная фраза · эксперимент, не из текста</Text>
      <Text style={styles.kazakh} testID="word-thought-kazakh">
        {result.kazakh.words.map((word, index) => <React.Fragment key={index}>{index ? ' ' : ''}
          {index === result.kazakh!.focus ? <Text style={styles.focus}>{word}</Text> : word}</React.Fragment>)}
      </Text>
    </View>}
    {result.form && result.form.text !== original &&
      <BeforeAfter before={original} after={result.form.text} testID="word-thought-comparison" formTestID="word-thought-form" />}
    {!!cells.length && <WordStudyMatrix words={cells} selected={cell?.id} onSelect={setCell} />}
    {cell && <View style={styles.cell} testID="word-thought-cell">
      <TermText style={studyStyles.text} termId={cell.termId}>{cell.title}</TermText>
      {cell.details.map(detail => <TermText key={detail} style={studyStyles.small}>{detail}</TermText>)}
    </View>}
    {result.changes.map(change => <View key={change.slot} style={styles.change} testID={`word-thought-change-${change.slot}`}>
      <View style={styles.changeHead}>
        <TermText style={styles.changeTitle} termId={change.termId}>{change.title}</TermText>
        {!!(change.before || change.after) && <Text style={studyStyles.small}>{change.before ? `${change.before} → ` : ''}{change.after}</Text>}
      </View>
      <TermText style={studyStyles.small}>{change.cause}</TermText>
      {change.conditions.map(condition => <TermText key={condition} style={studyStyles.small}>{condition}</TermText>)}
    </View>)}
    {result.limits.map(limit => <Text key={limit} style={styles.limit} testID="word-thought-limit">{limit}</Text>)}
    {result.alternatives.map(alternative => <View key={alternative.label} style={styles.change} testID="word-thought-alternative">
      <Text style={styles.changeTitle}>{alternative.text ? `${alternative.label} · ${alternative.text}` : `Выбрать: ${alternative.label}`}</Text>
      <Text style={studyStyles.small}>{alternative.note}</Text>
      {alternative.apply && <StudyButton compact title={`Перейти: ${alternative.label}`}
        onPress={() => thought.apply(alternative.apply!)} />}
    </View>)}
    <StudyButton compact title={details ? 'Скрыть проверку и основание' : 'Проверка и основание'} selected={details}
      onPress={() => setDetails(value => !value)} testID="word-thought-details-toggle" />
    {details && <View style={styles.details} testID="word-thought-details">
      <Text style={studyStyles.small} testID="word-thought-verification">{VERIFIED[result.status]}</Text>
      {!!result.relation && <Text style={studyStyles.small} testID="word-thought-evidence">
        {`Основание отношения: ${result.evidence.map(item => item.kind === 'seed' ? `пример базы «${item.ref}»`
          : item.kind === 'grammar' ? `локальная грамматика (${item.note ?? item.ref})` : `редакционное правило (${item.note ?? item.ref})`).join('; ')}`}
      </Text>}
      {result.limitIds.map(id => knowledgeLimit(id)).filter(Boolean).map(limit => <Text key={limit!.id} style={studyStyles.small}
        testID={`word-thought-registry-${limit!.id}`}>{`Реестр ограничений · ${limit!.title}. ${limit!.statement}`}</Text>)}
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  group: { gap: 8 },
  bar: { gap: 6, paddingVertical: 6, backgroundColor: UI.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: UI.border },
  headerRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 6 },
  prompt: { flexShrink: 1 },
  sourceBox: { gap: 4, padding: 8, borderRadius: 8, borderLeftWidth: 3, borderLeftColor: '#F59E0B', backgroundColor: UI.subtle },
  phraseBox: { gap: 2, padding: 8, borderRadius: 8, borderWidth: 1, borderStyle: 'dashed', borderColor: UI.muted },
  boxLabel: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: UI.muted },
  source: { fontWeight: '700', color: UI.text },
  thought: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 4 },
  chip: { paddingHorizontal: 8, borderRadius: 8, backgroundColor: UI.subtle, borderWidth: 1, borderColor: UI.border },
  chipOpen: { borderColor: '#F59E0B', backgroundColor: '#FFF4E6' },
  chipChanged: { borderColor: '#F59E0B' },
  placeholder: { borderStyle: 'dashed', backgroundColor: UI.surface },
  chipText: { fontSize: 17, lineHeight: 24, color: UI.text },
  placeholderText: { color: UI.muted },
  selector: { gap: 4, padding: 8, borderRadius: 10, backgroundColor: UI.subtle },
  options: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 6 },
  result: { gap: 6 },
  kazakh: { fontSize: 18, lineHeight: 26, color: UI.text },
  focus: { fontWeight: '700', backgroundColor: '#FFE9CB' },
  compare: { gap: 4, padding: 8, borderRadius: 8, backgroundColor: UI.subtle },
  compareRow: { flexDirection: 'row', alignItems: 'baseline', columnGap: 8 },
  compareLabel: { width: 46, fontSize: 13, lineHeight: 18, color: UI.muted },
  form: { fontSize: 18, lineHeight: 25, fontWeight: '700', color: UI.text, flexShrink: 1 },
  changed: { backgroundColor: '#FFE9CB', textDecorationLine: 'underline' },
  cell: { gap: 3, padding: 8, borderRadius: 8, backgroundColor: '#FFF4E6' },
  change: { gap: 2, paddingVertical: 4, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: UI.border },
  changeHead: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'baseline' },
  changeTitle: { fontSize: 15, lineHeight: 22, fontWeight: '600', color: UI.text },
  limit: { color: '#9A3412', fontSize: 14, lineHeight: 21 },
  details: { gap: 4, padding: 8, borderRadius: 8, backgroundColor: UI.subtle },
});

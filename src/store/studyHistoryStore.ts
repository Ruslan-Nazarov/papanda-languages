import { create } from 'zustand';
import type { StructureAttempt } from '../models/study';
import type { Sentence, SyntaxRole } from '../models/types';
import { progressStorage, registerBeforeFlush } from '../services/progressStorage';
import { observeSentence } from '../services/studyObservation';
import {
  compactStudyHistory, emptyStudyHistory, fingerprintHash, languageCode, migrateLegacyHistory, outcomeOf, parseStudyHistory, recordAnalysisFact,
  recordConsolidation, recordOutcome, retractConsolidation, reviseAnalysisFact,
  type CompletionKind, type EventOrigin, type LegacyInput, type Outcome, type StudyHistory,
} from './studyHistory';

/** Separate key: the long-term history is never mixed into the main progress snapshot. */
export const STUDY_HISTORY_STORAGE_KEY = 'papanda-study-history';
const WRITE_DELAY_MS = 400;

export const useStudyHistoryStore = create<{ history: StudyHistory }>(() => ({ history: emptyStudyHistory() }));

let pending = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const write = () => {
  if (timer !== undefined) { clearTimeout(timer); timer = undefined; }
  if (!pending) return;
  pending = false;
  void progressStorage.setItem(STUDY_HISTORY_STORAGE_KEY, JSON.stringify(useStudyHistoryStore.getState().history));
};
registerBeforeFlush(STUDY_HISTORY_STORAGE_KEY, write);

function update(change: (history: StudyHistory) => StudyHistory) {
  const previous = useStudyHistoryStore.getState().history;
  const next = change(previous);
  if (next === previous) return;
  useStudyHistoryStore.setState({ history: next });
  pending = true;
  if (timer !== undefined) clearTimeout(timer);
  timer = setTimeout(write, WRITE_DELAY_MS);
}

/** Replace the whole history (import, restore point, reset) and write it at once. */
export function replaceStudyHistory(history: StudyHistory) {
  if (timer !== undefined) { clearTimeout(timer); timer = undefined; }
  pending = false;
  useStudyHistoryStore.setState({ history });
  return progressStorage.setItem(STUDY_HISTORY_STORAGE_KEY, JSON.stringify(history));
}

/** S11: the planner reads the current long-term history next to the existing progress fields. */
export const planningHistory = <T extends object>(state: T): T & { studyHistory: StudyHistory } =>
  ({ ...state, studyHistory: useStudyHistoryStore.getState().history });

export const exportStudyHistory = () => parseStudyHistory(useStudyHistoryStore.getState().history);

/** Load the stored history; an old profile without it is migrated once, with the precision it has. */
export async function hydrateStudyHistory(legacy: () => LegacyInput, now = Date.now()) {
  const stored = await progressStorage.getItem(STUDY_HISTORY_STORAGE_KEY);
  if (stored !== null) {
    const history = compactStudyHistory(parseStudyHistory(JSON.parse(stored)), now);
    useStudyHistoryStore.setState({ history });
    return;
  }
  await replaceStudyHistory(migrateLegacyHistory(legacy(), now));
}

export const completionOrigin = (sentence: Sentence): EventOrigin =>
  sentence.corpusSource ? 'reading' : sentence.source ?? 'seed';

/** Called from the existing completion point (recordSentenceAnalysis), once per presentation ID. */
export function recordCompletedAnalysis(sentence: Sentence, id: string, kind: CompletionKind, time = Date.now()) {
  update(history => compactStudyHistory(recordAnalysisFact(history, {
    id, language: sentence.language, text: sentence.sentence, time, kind, origin: completionOrigin(sentence),
    observation: observeSentence(sentence),
  }), time));
}

/** A card's annotation was corrected: revise the projection of its recent analyses of the same text, never their count. */
export function reviseCompletedAnalysesOf(sentence: Sentence) {
  const { history } = useStudyHistoryStore.getState();
  const fp = history.tables.fp.indexOf(fingerprintHash(sentence.language, sentence.sentence));
  const lang = languageCode(sentence.language);
  const ids = fp < 0 ? [] : history.recent.filter(event => event.fp === fp && event.lang === lang).map(event => event.id);
  if (!ids.length) return;
  const observation = observeSentence(sentence);
  if (observation.status !== 'projected') return;
  update(current => ids.reduce((next, id) => reviseAnalysisFact(next, id, observation), current));
}

export function recordObservedAnswer(attempt: Pick<StructureAttempt, 'language' | 'role' | 'result' | 'hintLevel'>,
  time = Date.now(), previous?: Outcome) {
  update(history => recordOutcome(history, attempt.language, attempt.role, outcomeOf(attempt), time, previous));
}

export function recordSkippedAnswer(language: string, role: SyntaxRole, time = Date.now()) {
  update(history => recordOutcome(history, language, role, 'skipped', time));
}

export function recordWordConsolidation(language: string, key: string, time = Date.now()) {
  update(history => recordConsolidation(history, language, key, time));
}

export function retractWordConsolidation(language: string, key: string, after: number) {
  update(history => retractConsolidation(history, language, key, after));
}

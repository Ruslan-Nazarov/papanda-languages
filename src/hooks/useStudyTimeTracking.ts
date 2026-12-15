import { useCallback, useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import type { StudyActivity } from '../models/studyTime';
import type { MainTabParamList, ProgressStackParamList, RootStackParamList } from '../navigation/types';
import { createStudyTimer, STUDY_CHECKPOINT_MS } from '../services/studyTimer';
import { studyTimeLanguage } from '../utils/studyTime';
import { MAIN_PROGRESS_KEY, progressStorage } from '../services/progressStorage';
import { useStore } from '../store/useStore';
import { hydrateStudyTime, recordStudyTime, setStudyLanguage, STUDY_TIME_STORAGE_KEY, useStudyLanguage } from '../store/studyTimeStore';

const routeActivities = {
  'Word Triples': 'words',
  'Sentence Trainer': 'sentences',
  'Brain Workout': 'wink',
  SentenceWorkshop: 'workshop',
  Dictionary: 'dictionary',
  KazakhReading: 'sentences',
  ReadingStudy: 'sentences',
  Reading: 'sentences',
  Summary: 'other',
  StatisticsDetails: 'other',
  Statistics: 'other',
  Settings: 'other',
  Experiments: 'other',
  MainTabs: 'other',
} satisfies Record<keyof (MainTabParamList & RootStackParamList & ProgressStackParamList), StudyActivity>;

export function useStudyTimeTracking() {
  const route = useRef<string | undefined>(undefined);
  const sentenceActivity = useRef<StudyActivity>('sentences');
  const updateActivity = useRef<() => void>(() => {});

  useEffect(() => {
    // The language of the running interval; a change closes the interval first.
    let language = 'none';
    const timer = createStudyTimer((activity, start, end) => recordStudyTime(activity, start, end, language));
    let foreground = AppState.currentState === 'active';
    let pageAvailable = true;
    let interval: ReturnType<typeof setInterval> | undefined;
    const sync = () => {
      const name = route.current;
      const activity = name === 'Sentence Trainer'
        ? sentenceActivity.current
        : name && Object.prototype.hasOwnProperty.call(routeActivities, name) ? routeActivities[name as keyof typeof routeActivities] : null;
      const tracking = foreground && pageAvailable && activity !== null;
      const nextLanguage = studyTimeLanguage(name, activity, useStudyLanguage.getState().language, useStore.getState().activeLanguages);
      if (nextLanguage !== language) {
        timer.checkpoint();
        language = nextLanguage;
      }
      timer.setActivity(tracking ? activity : null);
      if (tracking && interval === undefined) interval = setInterval(timer.checkpoint, STUDY_CHECKPOINT_MS);
      if (!tracking) {
        clearInterval(interval);
        interval = undefined;
      }
    };

    updateActivity.current = sync;
    const subscription = AppState.addEventListener('change', state => {
      foreground = state === 'active';
      sync();
      if (!foreground) void progressStorage.flush(MAIN_PROGRESS_KEY).catch(() => {});
    });
    // Import and reset replace the clock history. Drop time pending before that boundary.
    const unsubscribe = useStore.subscribe((state, previous) => {
      if (state.progressRevision !== previous.progressRevision) timer.restart();
      if (state.activeLanguages !== previous.activeLanguages) sync();
    });
    const unsubscribeLanguage = useStudyLanguage.subscribe(sync);
    const hidePage = () => {
      pageAvailable = false;
      sync();
      void progressStorage.flush(MAIN_PROGRESS_KEY).catch(() => {});
    };
    const showPage = () => {
      pageAvailable = true;
      foreground = AppState.currentState === 'active';
      sync();
    };
    const web = Platform.OS === 'web' && typeof window !== 'undefined';
    const syncOtherTab = (event: StorageEvent) => {
      if (event.key === STUDY_TIME_STORAGE_KEY) void hydrateStudyTime().catch(() => {});
    };
    if (web) {
      window.addEventListener('pagehide', hidePage);
      window.addEventListener('pageshow', showPage);
      window.addEventListener('storage', syncOtherTab);
    }
    sync();
    return () => {
      updateActivity.current = () => {};
      timer.setActivity(null);
      clearInterval(interval);
      subscription?.remove();
      unsubscribe();
      unsubscribeLanguage();
      if (web) {
        window.removeEventListener('pagehide', hidePage);
        window.removeEventListener('pageshow', showPage);
        window.removeEventListener('storage', syncOtherTab);
      }
    };
  }, []);

  return {
    setRoute: useCallback((name: string | undefined) => {
      route.current = name;
      updateActivity.current();
    }, []),
    setSentenceLessons: useCallback((enabled: boolean) => {
      sentenceActivity.current = enabled ? 'lessons' : 'sentences';
      updateActivity.current();
    }, []),
  };
}

/** A study screen reports the language it currently shows, while it is focused. */
export function useReportStudyLanguage(language: string | undefined, active: boolean) {
  useEffect(() => {
    if (!active || !language) return;
    setStudyLanguage(language);
    return () => { if (useStudyLanguage.getState().language === language) setStudyLanguage(undefined); };
  }, [language, active]);
}

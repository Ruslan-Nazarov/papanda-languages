export const STUDY_ACTIVITIES = [
  'words', 'sentences', 'lessons', 'wink', 'workshop', 'book', 'dictionary', 'notes', 'other',
] as const;

export type StudyActivity = typeof STUDY_ACTIVITIES[number];

/** Milliseconds by activity in each local four-hour slot, e.g. 2026-11-21T08. */
export type StudyTime = Record<string, Partial<Record<StudyActivity, number>>>;

/** Milliseconds by language code ('multi': several languages on one screen, 'none': outside study) in each hourly slot. */
export type StudyTimeByLanguage = Record<string, Record<string, number>>;

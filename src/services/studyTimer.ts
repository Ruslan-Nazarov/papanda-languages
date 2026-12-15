import type { StudyActivity } from '../models/studyTime';

export const STUDY_CHECKPOINT_MS = 15_000;

export function createStudyTimer(
  record: (activity: StudyActivity, start: number, end: number) => void,
  now = Date.now,
) {
  let activity: StudyActivity | null = null;
  let startedAt = now();

  const checkpoint = () => {
    const start = startedAt;
    startedAt = now();
    // Discard clock jumps and long gaps from suspension without a lifecycle event.
    if (activity && startedAt > start && startedAt - start <= 2 * STUDY_CHECKPOINT_MS) {
      record(activity, start, startedAt);
    }
  };
  return {
    checkpoint,
    setActivity(next: StudyActivity | null) {
      if (activity === next) return;
      checkpoint();
      activity = next;
    },
    restart() { startedAt = now(); },
  };
}

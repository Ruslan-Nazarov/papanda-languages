import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createQueuedStorage } from './queuedStorage';

export const MAIN_PROGRESS_KEY = 'papanda-storage';

// Never persist the error status: doing so would itself attempt another write.
export const useStorageStatus = create<{ failedKeys: string[] }>(() => ({ failedKeys: [] }));
const queued = createQueuedStorage(AsyncStorage, failedKeys => {
  const previous = useStorageStatus.getState().failedKeys;
  if (previous.join('|') !== failedKeys.join('|')) useStorageStatus.setState({ failedKeys });
});

const beforeFlushHandlers = new Map<string, () => void>();

export function registerBeforeFlush(key: string, handler: () => void) {
  beforeFlushHandlers.set(key, handler);
}

export const progressStorage = {
  ...queued,
  flush: async (key?: string) => {
    if (key === undefined) {
      for (const handler of beforeFlushHandlers.values()) handler();
    } else {
      beforeFlushHandlers.get(key)?.();
    }
    return queued.flush(key);
  },
};

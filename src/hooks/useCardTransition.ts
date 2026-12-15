import { useLayoutEffect, useRef, useState } from 'react';
import { Animated, Easing } from 'react-native';

export type SwipeDirection = 'left' | 'right';

/** An animated answer belongs to the visible card and its current session.
 * Resetting an animated value can invoke its completion callback, so invalidate
 * the callback first. Direct buttons share the same lock.
 */
export function useCardTransition(options: {
  enabled: boolean;
  scope: string;
  cardKey: string;
  onSwipe: (direction: SwipeDirection) => void;
  canSwipe?: (direction: SwipeDirection) => boolean;
  distance: number;
  entryOffset: number;
  duration: number;
}) {
  const translateX = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(1)).current;
  const busy = useRef(false);
  const entering = useRef(false);
  const committing = useRef(false);
  const revision = useRef(0);
  const [entry, setEntry] = useState<{ revision: number; offset: number } | null>(null);
  const current = useRef(options);
  current.current = options;

  const cancel = () => {
    revision.current++;
    busy.current = false;
    entering.current = false;
    translateX.setValue(0);
    opacity.setValue(1);
  };
  const hasCard = Boolean(options.cardKey);
  useLayoutEffect(() => {
    cancel();
    return cancel;
  }, [options.enabled, options.scope, hasCard]);

  useLayoutEffect(() => {
    if (!entry || entry.revision !== revision.current) return;
    // Keep the old content hidden until React has committed the next card.
    translateX.setValue(entry.offset);
    const timing = { duration: 180, easing: Easing.out(Easing.cubic), useNativeDriver: true };
    entering.current = true;
    Animated.timing(translateX, { ...timing, toValue: 0 }).start();
    Animated.timing(opacity, { ...timing, toValue: 1 }).start(() => {
      if (entry.revision === revision.current) entering.current = false;
    });
    busy.current = false;
  }, [entry, opacity, translateX]);

  const reset = () => {
    if (busy.current || !current.current.enabled) return;
    Animated.spring(translateX, { toValue: 0, useNativeDriver: true, speed: 26, bounciness: 4 }).start();
  };
  const animate = (direction: SwipeDirection, vx = 0, currentX = 0) => {
    const start = current.current;
    if (busy.current || !start.enabled) return;
    if (start.canSwipe && !start.canSwipe(direction)) { reset(); return; }
    const id = ++revision.current;
    busy.current = true;
    entering.current = false;
    const sign = direction === 'left' ? -1 : 1;
    const exitX = sign * Math.max(start.distance, sign * currentX + start.entryOffset);
    const remaining = Math.max(0.2, Math.min(1, Math.abs(exitX - currentX) / start.distance));
    const speedFactor = Math.abs(vx) > 0.35
      ? Math.max(0.5, 1 - Math.min(0.5, (Math.abs(vx) - 0.35) * 0.35))
      : 1;
    const timing = {
      duration: Math.max(75, Math.round(start.duration * remaining * speedFactor)),
      easing: Math.abs(vx) > 0.35 ? Easing.linear : Easing.out(Easing.quad),
      useNativeDriver: true,
    };

    Animated.parallel([
      Animated.timing(translateX, { ...timing, toValue: exitX }),
      Animated.timing(opacity, { ...timing, toValue: 0 }),
    ]).start(({ finished }) => {
      if (id !== revision.current) return;
      const latest = current.current;
      if (!finished || !latest.enabled || latest.scope !== start.scope || latest.cardKey !== start.cardKey) {
        cancel(); return;
      }
      committing.current = true;
      try {
        latest.onSwipe(direction);
      } finally {
        committing.current = false;
      }
      setEntry({ revision: id, offset: -sign * start.entryOffset });
    });
  };
  const beginAction = () => {
    if (!current.current.enabled) return false;
    if (committing.current) return true;
    if (busy.current) return false;
    if (entering.current) cancel();
    return true;
  };
  const canDrag = () => current.current.enabled && !busy.current;
  return { translateX, opacity, busy, animate, reset, beginAction, canDrag, cancel };
}

export interface ScrollBox {
  top: number;
  bottom: number;
}

export interface AutoScrollViewport {
  offsetY: number;
  layoutHeight: number;
  contentHeight: number;
}

/**
 * Picks the target bounding box for a multi-part step.
 * Uses the combined span if it fits inside the viewport, otherwise falls back to the first part.
 */
export function resolveStepScrollBox(
  boxes: ScrollBox[],
  layoutHeight: number,
  margin = 16
): ScrollBox | null {
  if (boxes.length === 0) return null;
  let top = boxes[0].top;
  let bottom = boxes[0].bottom;
  for (let i = 1; i < boxes.length; i++) {
    if (boxes[i].top < top) top = boxes[i].top;
    if (boxes[i].bottom > bottom) bottom = boxes[i].bottom;
  }
  if (layoutHeight > 0 && bottom - top > Math.max(0, layoutHeight - margin * 2)) {
    return boxes[0];
  }
  return { top, bottom };
}

/**
 * Computes the vertical scroll offset needed to bring `target` into view,
 * or `null` if the target is already comfortably visible or scrolling is unnecessary.
 */
export function computeAutoScrollY(
  target: ScrollBox,
  viewport: AutoScrollViewport,
  margin = 16
): number | null {
  const { offsetY, layoutHeight, contentHeight } = viewport;
  if (layoutHeight <= 0 || contentHeight <= layoutHeight + 2) return null;
  if (target.bottom <= target.top) return null;

  const maxScrollY = Math.max(0, contentHeight - layoutHeight);
  const targetHeight = target.bottom - target.top;
  const effectiveMargin = targetHeight >= layoutHeight
    ? 0
    : Math.min(margin, Math.max(0, (layoutHeight - targetHeight) / 2));

  const visibleTop = offsetY + effectiveMargin;
  const visibleBottom = offsetY + layoutHeight - effectiveMargin;

  if (target.top >= visibleTop && target.bottom <= visibleBottom) {
    return null;
  }

  let nextY: number;
  if (target.top < visibleTop) {
    nextY = target.top - effectiveMargin;
  } else if (targetHeight <= layoutHeight - 2 * effectiveMargin) {
    nextY = target.bottom - layoutHeight + effectiveMargin;
  } else {
    nextY = target.top - effectiveMargin;
  }

  const clamped = Math.max(0, Math.min(maxScrollY, nextY));
  if (Math.abs(clamped - offsetY) < 2) return null;
  return clamped;
}

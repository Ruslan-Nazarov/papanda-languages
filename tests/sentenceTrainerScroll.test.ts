import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeAutoScrollY, resolveStepScrollBox } from '../src/utils/sentenceTrainerScroll';

describe('computeAutoScrollY', () => {
  const viewport = { offsetY: 0, layoutHeight: 500, contentHeight: 1100 };

  it('returns null when content fits in viewport without scrolling', () => {
    assert.equal(computeAutoScrollY({ top: 100, bottom: 200 }, { offsetY: 0, layoutHeight: 500, contentHeight: 500 }), null);
    assert.equal(computeAutoScrollY({ top: 100, bottom: 200 }, { offsetY: 0, layoutHeight: 0, contentHeight: 1000 }), null);
  });

  it('returns null when target is already comfortably visible', () => {
    assert.equal(computeAutoScrollY({ top: 100, bottom: 200 }, viewport), null);
    assert.equal(computeAutoScrollY({ top: 16, bottom: 484 }, viewport), null);
  });

  it('scrolls down when predicate opens below the viewport', () => {
    const nextY = computeAutoScrollY({ top: 800, bottom: 880 }, viewport);
    assert.equal(nextY, 396);
  });

  it('scrolls up when subject opens above the current scroll position', () => {
    const nextY = computeAutoScrollY({ top: 180, bottom: 260 }, { offsetY: 396, layoutHeight: 500, contentHeight: 1100 });
    assert.equal(nextY, 164);
  });

  it('clamps scroll offset to [0, contentHeight - layoutHeight]', () => {
    assert.equal(computeAutoScrollY({ top: 5, bottom: 65 }, { offsetY: 300, layoutHeight: 500, contentHeight: 1100 }), 0);
    assert.equal(computeAutoScrollY({ top: 1050, bottom: 1100 }, viewport), 600);
  });

  it('aligns top when a single target is taller than the viewport', () => {
    const nextY = computeAutoScrollY({ top: 600, bottom: 1150 }, { offsetY: 0, layoutHeight: 500, contentHeight: 1200 });
    assert.equal(nextY, 600);
  });
});

describe('resolveStepScrollBox', () => {
  it('combines multiple parts when they fit within the viewport', () => {
    assert.deepEqual(
      resolveStepScrollBox([{ top: 200, bottom: 260 }, { top: 380, bottom: 440 }], 500),
      { top: 200, bottom: 440 }
    );
  });

  it('falls back to the first part when combined parts exceed viewport height', () => {
    assert.deepEqual(
      resolveStepScrollBox([{ top: 700, bottom: 760 }, { top: 150, bottom: 210 }], 500),
      { top: 700, bottom: 760 }
    );
  });
});

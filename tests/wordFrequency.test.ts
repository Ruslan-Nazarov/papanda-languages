import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Word } from '../src/models/types';
import {
  formatZipfOneInN,
  formatZipfPerMillion,
  formatZipfScore,
  resolveWordFrequency,
} from '../src/utils/words';

const baseWord: Word = {
  eng: 'didactic',
  count: 0,
  is_learned: 0,
  freq: {
    en: 2.74,
    it: 3.67,
    es: 3.34,
    de: 2.85,
    fr: 3.36,
    ru: 2.56,
    kz: 0,
    la: 0,
  },
};

describe('resolveWordFrequency', () => {
  it('returns exact frequency when language has a positive Zipf score', () => {
    const resolved = resolveWordFrequency(baseWord, 'it');
    assert.ok(resolved);
    assert.equal(resolved.zipf, 3.67);
    assert.equal(resolved.isEstimated, false);
    assert.equal(resolved.band.tier, 'medium');
    assert.equal(formatZipfScore(resolved.zipf, resolved.isEstimated), '3.7');
  });

  it('falls back to cross-language average when kz or la has 0', () => {
    const resolved = resolveWordFrequency(baseWord, 'kz');
    assert.ok(resolved);
    assert.equal(resolved.isEstimated, true);
    assert.equal(resolved.zipf, 3.1);
    assert.equal(resolved.band.tier, 'medium');
    assert.equal(formatZipfScore(resolved.zipf, resolved.isEstimated), '~3.1');
  });

  it('returns null when word has no frequency data at all', () => {
    const custom: Word = { eng: 'custom', count: 0, is_learned: 0 };
    assert.equal(resolveWordFrequency(custom, 'en'), null);
    assert.equal(resolveWordFrequency({ ...custom, freq: { kz: 0, la: 0 } }, 'kz'), null);
  });
});

describe('Zipf human-readable formatters', () => {
  it('formats per-million and 1-in-N frequencies clearly', () => {
    assert.equal(formatZipfPerMillion(5.0), '~100 на 1 млн слов');
    assert.equal(formatZipfOneInN(5.0), '~1 из 10 тыс. слов');
    assert.equal(formatZipfPerMillion(4.0), '~10 на 1 млн слов');
    assert.equal(formatZipfOneInN(4.0), '~1 из 100 тыс. слов');
    assert.equal(formatZipfPerMillion(3.0), '~1 на 1 млн слов');
    assert.equal(formatZipfOneInN(3.0), '~1 из 1 млн слов');
  });
});

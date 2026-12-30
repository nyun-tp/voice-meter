import { describe, expect, it } from 'vitest';
import { fullnessOf, score, subRange, valueAt, zoneOf } from './scoring';
import { describe as inWords } from './ui/words';

describe('score', () => {
  it.each([
    ['pitch', 60, 0], ['pitch', 85, 0], ['pitch', 145, 40], ['pitch', 160, 50], ['pitch', 175, 60], ['pitch', 235, 100], ['pitch', 400, 100],
    ['resonance', 900, 0], ['resonance', 955, 0], ['resonance', 1092.5, 50], ['resonance', 1230, 100], ['resonance', 1300, 100],
    ['intonation', 1, 0], ['intonation', 6, 60], ['intonation', 9.5, 80], ['intonation', 13, 100],
    ['weight', -3, 0], ['weight', 2, 0], ['weight', 3.5, 20], ['weight', 5, 40], ['weight', 7, 50], ['weight', 9, 60], ['weight', 13.5, 80], ['weight', 18, 100], ['weight', 25, 100],
  ] as const)('%s %d scores %d', (measure, value, expected) => {
    expect(score(measure, value)).toBeCloseTo(expected);
  });
});

describe('zoneOf', () => {
  it('places zone edges', () => {
    expect([39.9, 40, 60, 60.1].map((s) => zoneOf(s))).toEqual(['masculine', 'androgynous', 'androgynous', 'feminine']);
  });
});

describe('vocal weight words', () => {
  it.each([[2, 'heavy'], [4, 'heavy'], [5, 'medium'], [9, 'medium'], [10, 'light']] as const)('%d dB reads %s', (db, word) => {
    expect(inWords('weight', db, true)).toEqual([`${db} dB`, word]);
  });
});

describe('words for the number shown', () => {
  it.each([
    [4.4, '4 dB', 'heavy'], [4.6, '5 dB', 'medium'], [9.4, '9 dB', 'medium'], [9.6, '10 dB', 'light'],
  ] as const)('%d dB shows as %s, %s', (db, shown, word) => {
    expect(inWords('weight', db, true)).toEqual([shown, word]);
  });
});

describe('subRange', () => {
  it('places sub-range edges', () => {
    expect([99, 100, 125, 160, 210].map((hz) => subRange(hz))).toEqual(['bass', 'baritone', 'tenor', 'alto', 'soprano']);
  });
});

describe('valueAt', () => {
  it.each([
    ['pitch', 40, 145],
    ['pitch', 60, 175],
    ['resonance', 40, 1065],
    ['intonation', 40, 13 / 3],
    ['intonation', 60, 6],
    ['weight', 40, 5],
    ['weight', 60, 9],
  ] as const)('%s scores %d at %d', (measure, at, expected) => {
    expect(valueAt(measure, at)).toBeCloseTo(expected);
  });
});

describe('fullnessOf', () => {
  it.each([
    [22, 25, 'Full'], [50, 50, 'Full'], [77, 77, 'Full'],
    [20, 77, 'Overfull'], [10, 50, 'Overfull'], [48, 92, 'Overfull'],
    [77, 20, 'Underfull'], [50, 10, 'Underfull'], [90, 50, 'Underfull'],
  ] as const)('size %d, weight %d is %s', (size, weight, word) => {
    expect(fullnessOf(size, weight)).toBe(word);
  });

  it('keeps both diagonal borders full', () => {
    const off = (by: number) => fullnessOf(50 - by / 2, 50 + by / 2);
    expect([20.2, 20, -20, -20.2].map(off)).toEqual(['Overfull', 'Full', 'Full', 'Underfull']);
  });
});

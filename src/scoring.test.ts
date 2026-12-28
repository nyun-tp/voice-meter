import { describe, expect, it } from 'vitest';
import { score, subRange, valueAt, zoneOf } from './scoring';

describe('score', () => {
  it.each([
    ['pitch', 60, 0], ['pitch', 85, 0], ['pitch', 145, 40], ['pitch', 160, 50], ['pitch', 175, 60], ['pitch', 235, 100], ['pitch', 400, 100],
    ['resonance', 950, 0], ['resonance', 1090, 50], ['resonance', 1230, 100],
    ['intonation', 1, 0], ['intonation', 6, 50], ['intonation', 11, 100],
    ['weight', -10, 0], ['weight', -18, 50], ['weight', -26, 100],
  ] as const)('%s %d scores %d', (measure, value, expected) => {
    expect(score(measure, value)).toBeCloseTo(expected);
  });
});

describe('zoneOf', () => {
  it('places zone edges', () => {
    expect([39.9, 40, 60, 60.1].map((s) => zoneOf(s))).toEqual(['masculine', 'androgynous', 'androgynous', 'feminine']);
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
    ['resonance', 40, 1062],
    ['intonation', 60, 7],
    ['weight', 40, -16.4],
    ['weight', 60, -19.6],
  ] as const)('%s scores %d at %d', (measure, at, expected) => {
    expect(valueAt(measure, at)).toBeCloseTo(expected);
  });
});

import { describe, expect, it } from 'vitest';
import { score, subRange, valueAt, zoneOf } from './scoring';

describe('score', () => {
  it.each([
    ['pitch', 60, 0], ['pitch', 85, 0], ['pitch', 145, 40], ['pitch', 160, 50], ['pitch', 175, 60], ['pitch', 235, 100], ['pitch', 400, 100],
    ['resonance', 955, 0], ['resonance', 1117.5, 50], ['resonance', 1280, 100],
    ['intonation', 1, 0], ['intonation', 6, 60], ['intonation', 9.5, 80], ['intonation', 13, 100],
    ['weight', -3, 0], ['weight', 3, 50], ['weight', 10.5, 75], ['weight', 18, 100],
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
    ['resonance', 40, 1085],
    ['intonation', 40, 13 / 3],
    ['intonation', 60, 6],
    ['weight', 40, 1.8],
    ['weight', 60, 6],
  ] as const)('%s scores %d at %d', (measure, at, expected) => {
    expect(valueAt(measure, at)).toBeCloseTo(expected);
  });
});

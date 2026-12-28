import { describe, expect, it } from 'vitest';
import { synthVoice, tube } from '../../test/synth';
import { findFormants, RESONANCE_WINDOW_S } from './resonance';
import { h1h2 } from './weight';

const RATE = 48000;
const PITCHES = [110, 210];
// F1 to F5. Only the vowel differs: the source is the same.
const OPEN_VOWELS = {
  ah: [730, 1090, 2440, 3400, 4500],
  a: [660, 1720, 2410, 3500, 4500],
  aw: [570, 840, 2410, 3400, 4500],
  schwa: tube(1090),
};
const VOWELS = { ...OPEN_VOWELS, ee: [270, 2290, 3010, 3600, 4500], oo: [300, 870, 2240, 3400, 4500] };

type Voice = Partial<Parameters<typeof synthVoice>[0]> & { f0: number; formants: number[] };

// Every overlapping window that gives a reading, each read as the analyzer reads one.
const readings = (voice: Voice): number[] => {
  const samples = synthVoice({ seconds: 1, sampleRate: RATE, glideSemitones: 2, ...voice });
  const length = RESONANCE_WINDOW_S * RATE;
  const values: number[] = [];
  for (let at = 0; at + length <= samples.length; at += length / 2) {
    const window = samples.subarray(at, at + length);
    const value = h1h2(window, RATE, voice.f0, findFormants(window, RATE));
    if (value !== null) values.push(value);
  }
  return values;
};

const weight = (voice: Voice): number => {
  const values = readings(voice).sort((a, b) => a - b);
  return values.length ? values[values.length >> 1] : NaN;
};

// The vowels whose F1 is at least 2.5 times the pitch; the rest give no reading, on purpose.
const read = (f0: number) => Object.values(VOWELS).filter(([f1]) => f1 >= 2.5 * f0);

// A breathy glottis has a strong first harmonic and a steep slope, a pressed one the reverse.
const BREATHY = { h1Db: 4, tiltDbPerOctave: -15 };
const PRESSED = { h1Db: -4, tiltDbPerOctave: -9 };

describe('h1h2', () => {
  it.each([
    ...PITCHES.flatMap((f0) =>
      Object.keys(OPEN_VOWELS)
        // The schwa's F1, 545 Hz, is measured just under the 525 Hz limit at 210 Hz.
        .filter((vowel) => !(f0 === 210 && vowel === 'schwa'))
        .map((vowel) => [f0, vowel as keyof typeof VOWELS] as const),
    ),
    [110, 'oo'] as const,
  ])('at %i Hz, %s: a breathy source reads lighter and a pressed one heavier', (f0, vowel) => {
    const voice = { f0, formants: VOWELS[vowel] };
    const middle = weight(voice);
    expect(weight({ ...voice, ...BREATHY }) - middle).toBeGreaterThan(4); // 33 points
    expect(middle - weight({ ...voice, ...PRESSED })).toBeGreaterThan(4);
  });

  it.each(['ee', 'oo'] as const)('gives no reading for "%s" at 210 Hz, however the source is set', (vowel) => {
    for (const source of [{}, BREATHY, PRESSED]) {
      expect(readings({ f0: 210, formants: VOWELS[vowel], ...source })).toEqual([]);
    }
  });

  it.each(PITCHES)('at %i Hz, the vowel moves it far less than the source does', (f0) => {
    const byVowel = read(f0).map((formants) => weight({ f0, formants }));
    const source = weight({ f0, formants: VOWELS.a, ...BREATHY }) - weight({ f0, formants: VOWELS.a, ...PRESSED });
    expect(Math.max(...byVowel) - Math.min(...byVowel)).toBeLessThan(source / 3);
  });

    it('a treble tilt of 3 dB per octave typically moves it under 2 points, and at most 5', () => {
    const moves = PITCHES.flatMap((f0) =>
      read(f0).flatMap((formants) => {
        const flat = weight({ f0, formants });
        return [-3, 3].map((trebleDbPerOctave) => Math.abs(weight({ f0, formants, trebleDbPerOctave }) - flat));
      }),
    ).sort((a, b) => a - b);
    expect(moves[moves.length >> 1]).toBeLessThan(0.24);
    expect(moves.at(-1)).toBeLessThan(0.6);
  }, 30_000);

  const window = synthVoice({ f0: 120, formants: tube(1090), seconds: RESONANCE_WINDOW_S, sampleRate: RATE });

  it('gives no reading when F1 is under 2.5 times the pitch', () => {
    expect(h1h2(window, RATE, 120, [300, 1635])).not.toBeNull();
    expect(h1h2(window, RATE, 120, [299, 1635])).toBeNull();
  });

  it('needs a pitch and two formants, and does not guess', () => {
    expect(h1h2(window, RATE, 120, [545, 1635])).not.toBeNull();
    expect(h1h2(window, RATE, null, [545, 1635])).toBeNull();
    expect(h1h2(window, RATE, 120, [545])).toBeNull();
    expect(h1h2(window, RATE, 120, [])).toBeNull();
  });

  it('silence gives null', () => {
    expect(h1h2(new Float32Array(2400), RATE, 120, [545, 1635])).toBeNull();
  });
});

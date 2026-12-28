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

// Median over overlapping windows, each read as the analyzer reads one.
const weight = (voice: Voice): number => {
  const samples = synthVoice({ seconds: 1, sampleRate: RATE, glideSemitones: 2, ...voice });
  const length = RESONANCE_WINDOW_S * RATE;
  const values: number[] = [];
  for (let at = 0; at + length <= samples.length; at += length / 2) {
    const window = samples.subarray(at, at + length);
    values.push(h1h2(window, RATE, voice.f0, findFormants(window, RATE))!);
  }
  return values.sort((a, b) => a - b)[values.length >> 1];
};

// A breathy glottis has a strong first harmonic and a steep slope, a pressed one the reverse.
const BREATHY = { h1Db: 4, tiltDbPerOctave: -15 };
const PRESSED = { h1Db: -4, tiltDbPerOctave: -9 };

describe('h1h2', () => {
  // High vowels at a high pitch are left out: F1 sits between the two harmonics and the reading fails there.
  it.each([
    ...PITCHES.flatMap((f0) => Object.keys(OPEN_VOWELS).map((vowel) => [f0, vowel as keyof typeof VOWELS] as const)),
    [110, 'ee'] as const,
    [110, 'oo'] as const,
  ])('at %i Hz, %s: a breathy source reads lighter and a pressed one heavier', (f0, vowel) => {
    const voice = { f0, formants: VOWELS[vowel] };
    const middle = weight(voice);
    expect(weight({ ...voice, ...BREATHY }) - middle).toBeGreaterThan(4); // 33 points
    expect(middle - weight({ ...voice, ...PRESSED })).toBeGreaterThan(4);
  });

  it.each(PITCHES)('at %i Hz, the vowel moves it far less than the source does', (f0) => {
    const byVowel = Object.values(VOWELS).map((formants) => weight({ f0, formants }));
    const source = weight({ f0, formants: tube(1090), ...BREATHY }) - weight({ f0, formants: tube(1090), ...PRESSED });
    expect(Math.max(...byVowel) - Math.min(...byVowel)).toBeLessThan(source / 3);
  });

  // The worst case is 1.2 dB: at 210 Hz the schwa's F1 falls between harmonics and its estimate moves.
  it('a treble tilt of 3 dB per octave typically moves it under 2 points, and at most 10', () => {
    const moves = PITCHES.flatMap((f0) =>
      Object.values(VOWELS).flatMap((formants) => {
        const flat = weight({ f0, formants });
        return [-3, 3].map((trebleDbPerOctave) => Math.abs(weight({ f0, formants, trebleDbPerOctave }) - flat));
      }),
    ).sort((a, b) => a - b);
    expect(moves[moves.length >> 1]).toBeLessThan(0.24);
    expect(moves.at(-1)).toBeLessThan(1.2);
  });

  const window = synthVoice({ f0: 120, formants: tube(1090), seconds: RESONANCE_WINDOW_S, sampleRate: RATE });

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

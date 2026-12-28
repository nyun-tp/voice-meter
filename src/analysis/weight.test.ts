import { describe, expect, it } from 'vitest';
import { synthVoice, tube } from '../../test/synth';
import { bandBalance } from './weight';

const WINDOW_S = 0.05;

// Median over consecutive 50 ms windows: one window of noise scatters by more than the tolerance.
const medianBalance = (samples: Float32Array, sampleRate: number): number => {
  const length = Math.round(WINDOW_S * sampleRate);
  const values: number[] = [];
  for (let at = 0; at + length <= samples.length; at += length) {
    values.push(bandBalance(samples.subarray(at, at + length), sampleRate)!);
  }
  return values.sort((a, b) => a - b)[values.length >> 1];
};

// Seeded, so a failure repeats.
const white = (length: number): Float32Array => {
  let seed = 1;
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  return Float32Array.from({ length }, () => next() * 2 - 1);
};

describe('bandBalance', () => {
  it.each([11025, 16000, 44100, 48000])('white noise at %i Hz is 6.2 dB, within 0.5', (rate) => {
    expect(Math.abs(medianBalance(white(5 * rate), rate) - 10 * Math.log10(4000 / 950))).toBeLessThanOrEqual(0.5);
  });

  it('a steeper source gives a lower balance', () => {
    const [steep, middle, shallow] = [-18, -12, -6].map((tiltDbPerOctave) =>
      medianBalance(synthVoice({ f0: 120, formants: tube(1090), seconds: 1, sampleRate: 48000, tiltDbPerOctave }), 48000),
    );
    expect(steep).toBeLessThan(middle);
    expect(middle).toBeLessThan(shallow);
  });

  it('silence gives null', () => {
    expect(bandBalance(new Float32Array(2400), 48000)).toBeNull();
  });

  it('a rate too low to hold 5 kHz gives null', () => {
    expect(bandBalance(white(400), 8000)).toBeNull();
  });

  it('does not carry samples over from a longer window', () => {
    const short = white(600);
    const before = bandBalance(short, 16000);
    bandBalance(white(1000), 16000);
    expect(bandBalance(short, 16000)).toBe(before);
  });
});

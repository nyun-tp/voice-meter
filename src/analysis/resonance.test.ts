/// <reference types="node" />
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { synthVoice, tube } from '../../test/synth';
import { readWav, writeWav } from '../../test/wav';
import { findFormants, formantSpacing, RESONANCE_WINDOW_S } from './resonance';

const STEP_S = 0.025;
const MAX_VOICED_FRAMES = 3 / STEP_S;
const TOLERANCE = 0.03;

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

// Our spacing for the window centred on each time, skipping windows that give none.
const spacingsAt = (samples: Float32Array, sampleRate: number, times: number[]): number[] => {
  const length = Math.round(RESONANCE_WINDOW_S * sampleRate);
  return times.flatMap((time) => {
    const start = Math.round(time * sampleRate - length / 2);
    if (start < 0 || start + length > samples.length) return [];
    return formantSpacing(findFormants(samples.subarray(start, start + length), sampleRate)) ?? [];
  });
};

const check = (label: string, expected: number, spacings: number[]): void => {
  const measured = median(spacings);
  const error = measured / expected - 1;
  console.log(
    `${label}: expected ${expected.toFixed(1)}, measured ${measured.toFixed(1)}, ` +
      `error ${(100 * error).toFixed(2)}%, windows ${spacings.length}`,
  );
  expect(Math.abs(error)).toBeLessThanOrEqual(TOLERANCE);
};

describe('formantSpacing', () => {
  it('fits spacing from ideal formants', () => {
    expect(formantSpacing([500, 1500, 2500, 3500])).toBeCloseTo(1000);
  });
  it('fits three formants', () => {
    expect(formantSpacing([500, 1500, 2500])).toBeCloseTo(1000);
  });
  it('needs at least F1 to F3', () => {
    expect(formantSpacing([500, 1500])).toBeNull();
  });
  it('rejects a window whose F3 and F4 disagree by more than 20%', () => {
    expect(formantSpacing([500, 1500, 2500, 5000])).toBeNull();
  });
});

describe('findFormants', () => {
  it('returns no NaN for silence', () => {
    expect(findFormants(new Float32Array(2400), 48000)).toEqual([]);
  });
});

describe('generated vowels', () => {
  it.each([[120, 1000], [120, 1090], [120, 1180], [220, 1000], [220, 1090], [220, 1180]])(
    'pitch %i Hz, spacing %i Hz: median within 3 percent',
    (f0, spacing) => {
      const sampleRate = 48000;
      const samples = synthVoice({ f0, formants: tube(spacing), seconds: 3, sampleRate, glideSemitones: 4 });
      const times = Array.from({ length: 3 / STEP_S }, (_, i) => i * STEP_S);
      check(`${f0} Hz / ${spacing}`, spacing, spacingsAt(samples, sampleRate, times));
    },
    20_000,
  );
});

describe('a darkened or brightened voice', () => {
  // Every formant the finder's band can hold, or a long tract would be missing its upper ones.
  const median5 = (f0: number, spacing: number): number => {
    const formants = Array.from({ length: 7 }, (_, i) => (i + 0.5) * spacing);
    const samples = synthVoice({ f0, formants, seconds: 2, sampleRate: 48000, glideSemitones: 4 });
    return median(spacingsAt(samples, 48000, Array.from({ length: 2 / STEP_S }, (_, i) => i * STEP_S)));
  };

  it.each([['long', 110, 1000], ['short', 210, 1180]])(
    '%s tract (%i Hz, %i Hz spacing): moves by the factor the formants moved, within 3 percent',
    (_tract, f0, spacing) => {
      const base = median5(f0, spacing);
      for (const factor of [0.85, 0.92, 1.08, 1.15]) {
        expect(Math.abs(median5(f0, spacing * factor) / base / factor - 1)).toBeLessThanOrEqual(TOLERANCE);
      }
    },
    30_000,
  );
});

describe('sample rate', () => {
  const vowel = (spacing: number, sampleRate: number) =>
    synthVoice({ f0: 120, formants: tube(spacing), seconds: 3, sampleRate, glideSemitones: 4 });

  it('reports nothing below the minimum rate', () => {
    const window = vowel(1000, 8000).subarray(0, 8000 * RESONANCE_WINDOW_S);
    expect(findFormants(window, 8000)).toEqual([]);
  });

  it.each([1000, 1090, 1180])('16 kHz, spacing %i Hz: median within 3 percent', (spacing) => {
    const times = Array.from({ length: 3 / STEP_S }, (_, i) => i * STEP_S);
    check(`16 kHz / ${spacing}`, spacing, spacingsAt(vowel(spacing, 16000), 16000, times));
  });
});

describe('speech clips against Praat', () => {
  const root = fileURLToPath(new URL('../../test/fixtures/', import.meta.url));
  const clips = ['bdl', 'rms', 'slt', 'clb'].flatMap((voice) =>
    readdirSync(join(root, voice))
      .filter((file) => file.endsWith('.wav'))
      .map((file) => `${voice}/${file}`),
  );

  it('has two clips per voice', () => expect(clips).toHaveLength(8));

  it.each(clips)('%s: median spacing within 3 percent of Praat', (clip) => {
    const { samples, sampleRate } = readWav(join(root, clip));
    const praat: { t: number; f0: number | null; formants: (number | null)[] }[] = JSON.parse(
      readFileSync(join(root, clip.replace(/\.wav$/, '.praat.json')), 'utf8'),
    );
    const voiced = praat.filter((frame) => frame.f0 !== null).slice(0, MAX_VOICED_FRAMES);
    const expected = median(voiced.flatMap((f) => formantSpacing(f.formants.filter((v) => v !== null)) ?? []));
    check(`${clip} (${(voiced.length * STEP_S).toFixed(2)} s voiced)`, expected, spacingsAt(samples, sampleRate, voiced.map((f) => f.t)));
  });
});

describe('WAV helpers', () => {
  it('round-trips samples and rate', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wav-'));
    const samples = new Float32Array([0, 0.5, -0.5, 0.25]);
    writeWav(join(dir, 'a.wav'), samples, 44100);
    const back = readWav(join(dir, 'a.wav'));
    rmSync(dir, { recursive: true });
    expect(back.sampleRate).toBe(44100);
    back.samples.forEach((v, i) => expect(v).toBeCloseTo(samples[i], 3));
  });
});

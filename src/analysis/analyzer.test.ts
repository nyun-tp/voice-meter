import { describe, expect, it } from 'vitest';
import { synthVoice, tube } from '../../test/synth';
import { Meter } from '../meter';
import type { Frame } from '../types';
import { liveValue, runs } from '../ui/markers';
import { Analyzer } from './analyzer';
import { PitchTracker } from './pitch';

const voice = (sampleRate: number, seconds: number, f0 = 200, spacing = 1090): Float32Array =>
  synthVoice({ f0, formants: tube(spacing), seconds, sampleRate });

const join = (...parts: Float32Array[]): Float32Array => {
  const out = new Float32Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

const analyze = (samples: Float32Array, sampleRate: number, batch = 512): Frame[] => {
  const analyzer = new Analyzer(sampleRate);
  const frames: Frame[] = [];
  for (let at = 0; at < samples.length; at += batch) frames.push(...analyzer.push(samples.subarray(at, at + batch)));
  return frames;
};

const median = (values: number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1];
const within = (measured: number, expected: number, share: number): void =>
  expect(Math.abs(measured / expected - 1)).toBeLessThanOrEqual(share);
const nulls = { voiced: false, pitch: null, resonance: null, intonation: null, weight: null };

describe('Analyzer', () => {
  it('emits 40 frames a second whatever the batch size', () => {
    const samples = voice(48000, 3);
    const frames = analyze(samples, 48000, 128);
    expect(analyze(samples, 48000, 512)).toEqual(frames);
    expect(analyze(samples, 48000, 5000)).toEqual(frames);
    expect(frames.length).toBeGreaterThanOrEqual(118);
    expect(frames.length).toBeLessThanOrEqual(120);
    frames.slice(1).forEach((frame, i) => expect(frame.t - frames[i].t).toBeCloseTo(0.025, 9));
  });

  it('does not drift at 44.1 kHz, where the hop is not a whole number', () => {
    const frames = analyze(new Float32Array(60 * 44100), 44100);
    expect(frames).toHaveLength(2398);
    expect(frames.at(-1)!.t).toBeCloseTo(0.025 + 2397 * 0.025, 9);
  });

  it.each([16000, 24000, 44100, 48000])('agrees at %i Hz', (rate) => {
    const frames = analyze(voice(rate, 3), rate);
    within(median(frames.flatMap((f) => f.pitch ?? [])), 200, 0.01);
    within(frames.at(-1)!.resonance!, 1090, 0.03);
  });

  it('reports no resonance when the mic hears less than the context rate says', () => {
    const samples = voice(48000, 2);
    const narrow = new Analyzer(48000, 8000).push(samples);
    const full = analyze(samples, 48000);
    expect(narrow.every((f) => f.resonance === null)).toBe(true);
    expect(narrow).toEqual(full.map((f) => ({ ...f, resonance: null })));
    expect(new Analyzer(48000, 10500).push(samples)).toEqual(full);
    expect(new Analyzer(48000, 10499).push(samples)).toEqual(narrow);
  });

  it('reports medians from the 5th voiced frame and intonation from the 40th', () => {
    const frames = analyze(voice(48000, 2), 48000);
    expect(frames.slice(0, 40).every((f) => f.voiced)).toBe(true);
    expect(frames.findIndex((f) => f.resonance !== null)).toBe(4);
    expect(frames.findIndex((f) => f.weight !== null)).toBe(4);
    expect(frames.findIndex((f) => f.intonation !== null)).toBe(39);
  });

  it('flips a median half of its 2 s window after the voice changes', () => {
    const frames = analyze(join(voice(48000, 3, 200, 1000), voice(48000, 2, 200, 1180)), 48000);
    const at = (t: number): Frame => frames.find((f) => f.t >= t)!;
    within(at(3.85).resonance!, 1000, 0.03); // a 1 s window has flipped by now
    within(at(4.15).resonance!, 1180, 0.03); // a 3 s window has not
  });

  it('drops a one-frame octave jump, and the edge frame left beside it', () => {
    const rate = 48000;
    // 200 Hz, with 400 Hz filling the pitch window of frame 20 and silence after frame 21.
    const samples = voice(rate, 1);
    samples.set(voice(rate, 0.03, 400), 0.51 * rate);
    samples.fill(0, 0.561 * rate);
    const tracker = new PitchTracker(rate);
    const raw = Array.from({ length: 23 }, (_, i) => {
      const start = (0.01 + i * 0.025) * rate;
      return tracker.read(samples.subarray(Math.round(start), Math.round(start) + tracker.windowSize));
    });
    within(raw[19]!, 200, 0.03);
    within(raw[20]!, 400, 0.03);
    within(raw[21]!, 200, 0.03);
    expect(raw[22]).toBeNull();

    const frames = analyze(samples, rate);
    expect(frames[20].voiced).toBe(false);
    // Silence follows, so its one neighbor is the raw 400 Hz.
    expect(frames[21].voiced).toBe(false);
    expect(frames[19].voiced).toBe(true);
  });

  it('takes medians over the last 2 s and intonation over the last 10 s', () => {
    const frames = analyze(join(voice(48000, 2, 150, 1000), voice(48000, 12, 200, 1180)), 48000);
    const at = (t: number): Frame => frames.find((f) => f.t >= t)!;
    within(at(1.9).resonance!, 1000, 0.03);
    within(at(4.1).resonance!, 1180, 0.03);
    expect(at(10.5).intonation).toBeGreaterThan(4); // 150 to 200 Hz is 5 semitones
    expect(at(12.5).intonation).toBeLessThan(0.5);
  });

  it('gives pure zeros unvoiced frames with no NaN', () => {
    const frames = analyze(new Float32Array(2 * 48000), 48000);
    expect(frames).toHaveLength(78);
    for (const frame of frames) expect(frame).toEqual({ t: frame.t, ...nulls });
  });

  it('leaves a gap for a pause', () => {
    const frames = analyze(join(voice(48000, 1), new Float32Array(24000), voice(48000, 1)), 48000);
    for (const frame of frames) {
      if (frame.t > 1.03 && frame.t < 1.47) expect(frame).toEqual({ t: frame.t, ...nulls });
      else if (frame.t < 0.97 || frame.t > 1.53) expect(frame.voiced).toBe(true);
    }
  });

  it('keeps nothing from a frame that clean-up drops', () => {
    const rate = 48000;
    // One 30 ms burst filling the pitch window of frame 8, then 0.4 s of silence and a voice.
    const start = 0.21 * rate;
    const lead = new Float32Array(0.625 * rate);
    lead.set(voice(rate, 0.03), start);
    const tracker = new PitchTracker(rate);
    const raw = (at: number) => tracker.read(lead.subarray(at, at + tracker.windowSize));
    expect(raw(start - 0.025 * rate)).toBeNull();
    expect(raw(start)).not.toBeNull();
    expect(raw(start + 0.025 * rate)).toBeNull();

    const frames = analyze(join(lead, voice(rate, 1)), rate);
    expect(frames.filter((f) => f.t < 0.6).some((f) => f.voiced)).toBe(false);
    const first = frames.findIndex((f) => f.voiced);
    expect(frames.findIndex((f) => f.resonance !== null)).toBe(first + 4);
    expect(frames.findIndex((f) => f.weight !== null)).toBe(first + 4);
  });

  it('averages resonance and weight over voice, not time, so a long pause changes neither', () => {
    const frames = analyze(join(voice(48000, 3, 150, 1000), new Float32Array(3 * 48000), voice(48000, 2, 150, 1180)), 48000);
    const before = frames.filter((f) => f.t < 2.9).at(-1)!;
    const after = frames.filter((f) => f.t > 3.5 && f.voiced);
    // The first frames back repeat the voice from before the pause: no restart on a handful of onsets.
    for (const frame of after.slice(0, 10)) {
      within(frame.resonance!, before.resonance!, 0.01);
      expect(Math.abs(frame.weight! - before.weight!)).toBeLessThan(0.5);
    }
    // Then they move to the new voice without leaving the range between the two.
    for (const frame of after) {
      expect(frame.resonance).toBeGreaterThan(0.97 * 1000);
      expect(frame.resonance).toBeLessThan(1.03 * 1180);
    }
    within(after.at(-1)!.resonance!, 1180, 0.03);
  });

  it('stays steady for a steady voice with pauses', () => {
    const phrase = join(voice(48000, 1.5), new Float32Array(48000));
    const frames = analyze(join(phrase, phrase, phrase, phrase, phrase, phrase), 48000);
    const settled = frames.filter((f) => f.t > 2 && f.voiced);
    for (const measure of ['resonance', 'weight', 'intonation'] as const) {
      expect(settled.every((f) => f[measure] !== null)).toBe(true);
    }
    const spread = (values: number[]): number => Math.max(...values) - Math.min(...values);
    expect(spread(settled.map((f) => f.resonance!))).toBeLessThan(11); // 3 points
    expect(spread(settled.map((f) => f.weight!))).toBeLessThan(0.6); // 5 points
    expect(Math.max(...settled.map((f) => f.intonation!))).toBeLessThan(0.5);
  });

  it('reads a breathy voice well above a pressed one, and a neutral one near its known weight', () => {
    const weightOf = (h1Db: number): number => {
      const samples = synthVoice({ f0: 120, formants: tube(1090), seconds: 2, sampleRate: 48000, h1Db });
      return analyze(samples, 48000).at(-1)!.weight!;
    };
    // The source falls 12 dB per octave and the lips give 6 back: 6 dB from the first harmonic to the second.
    expect(Math.abs(weightOf(0) - 6)).toBeLessThan(1.2);
    expect(weightOf(4) - weightOf(-4)).toBeGreaterThan(4);
  });

  const DARK = () => voice(16000, 3, 150, 1000);
  const BRIGHT = () => voice(16000, 3, 150, 1180);

  it('forgets the old voice after a long silence, and waits for 20 readings of the new one', () => {
    const frames = analyze(join(DARK(), new Float32Array(60 * 16000), BRIGHT()), 16000);
    const after = frames.filter((f) => f.t > 4 && f.voiced);
    for (const measure of ['resonance', 'weight'] as const) {
      const first = after.findIndex((f) => f[measure] !== null);
      expect(first).toBeGreaterThanOrEqual(19);
      expect(first).toBeLessThan(30);
    }
    for (const frame of after) if (frame.resonance !== null) within(frame.resonance, 1180, 0.03);
  });

  it('keeps the old voice through a 3 s pause', () => {
    const frames = analyze(join(DARK(), new Float32Array(3 * 16000), BRIGHT()), 16000);
    const first = frames.find((f) => f.t > 4 && f.voiced)!;
    within(first.resonance!, 1000, 0.03);
    expect(first.weight).not.toBeNull();
  });

  it('shows its first reading as early when a long silence comes before it', () => {
    // 75 ms of voice is too short to show anything.
    const frames = analyze(join(voice(16000, 0.1), new Float32Array(8 * 16000), BRIGHT()), 16000);
    const voiced = frames.filter((f) => f.t > 4 && f.voiced);
    expect(voiced.findIndex((f) => f.resonance !== null)).toBe(4);
    expect(voiced.findIndex((f) => f.weight !== null)).toBe(4);
  });

  it('drops weight from the chart and the meter while "ee" is held at a high pitch', () => {
    const vowel = (formants: number[], seconds: number): Float32Array =>
      synthVoice({ f0: 230, formants, seconds, sampleRate: 16000 });
    const speech = vowel([730, 1090, 2440, 3400, 4500], 4);
    const frames = analyze(join(speech, vowel([270, 2290, 3010, 3600, 4500], 10)), 16000);
    const meter = new Meter();
    const seen = frames.map((frame) => {
      meter.push(frame);
      const now = frame.t;
      return { t: now, chart: liveValue(runs(frames, 'weight', 0, now), now), marker: meter.read().markers.weight };
    });
    const speaking = seen.filter((s) => s.t < 3.9).at(-1)!;
    expect(speaking.chart).not.toBeNull();
    expect(speaking.marker).toBeDefined();
    // The medians hold 2 s of voice and the meter 3 s more.
    for (const s of seen.filter((s) => s.t > 6.5)) expect(s.chart).toBeNull();
    for (const s of seen.filter((s) => s.t > 9.5)) expect(s.marker).toBeUndefined();
    expect(meter.read().markers.resonance).toBeDefined();
  });

  it('brings weight back after a long silence to a voice that rarely has a usable one', () => {
    const vowel = (formants: number[], seconds: number): Float32Array =>
      synthVoice({ f0: 230, formants, seconds, sampleRate: 16000 });
    // 0.3 s of "ah" to 1.7 s of "ee": weight is usable in under a quarter of the frames.
    const two = join(vowel([730, 1090, 2440, 3400, 4500], 0.3), vowel([270, 2290, 3010, 3600, 4500], 1.7));
    const speech = join(two, two, two, two);
    const frames = analyze(join(speech, new Float32Array(6 * 16000), speech), 16000);
    const usable = (from: number, to: number) => frames.filter((f) => f.t > from && f.t < to && f.weight !== null);
    expect(usable(0, 8).length).toBeGreaterThan(0);
    expect(usable(16, 22).length).toBeGreaterThan(0);
  });

  it('keeps bounded history over 30 minutes', () => {
    const rate = 16000;
    const analyzer = new Analyzer(rate);
    // 10 s: speech with a pause, so that both voiced and unvoiced paths run.
    const loop = join(voice(rate, 2), new Float32Array(8 * rate));
    let last: Frame | undefined;
    for (let i = 0; i < 180; i++) last = analyzer.push(loop).at(-1);
    expect(last!.t).toBeCloseTo(1800, 0);

    const seen = new Set<object>();
    const check = (value: unknown): void => {
      if (typeof value !== 'object' || value === null || seen.has(value)) return;
      seen.add(value);
      // Sample buffers may hold 10 s of samples, per-frame records 10 s of frames, plain number
      // arrays little more than pitchy's 2048-entry FFT table.
      if (ArrayBuffer.isView(value)) expect((value as Float32Array).length).toBeLessThanOrEqual(10 * rate);
      else {
        if (Array.isArray(value)) expect(value.length).toBeLessThanOrEqual(typeof value[0] === 'object' ? 400 : 4096);
        expect(value instanceof Map || value instanceof Set).toBe(false);
        Object.values(value).forEach(check);
      }
    };
    check(analyzer);
    expect(seen.size).toBeGreaterThan(3);
  }, 120_000);
});
